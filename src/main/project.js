import electron from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SOURCE_LANGUAGES,
  UserError,
  appSlug,
  assertInside,
  isEntryCandidate,
  languageForFile,
  normalizeProjectPath,
  publicProject,
  suggestEntry,
  toPosix,
} from './util.js';
import { readPackageManifest } from './package.js';

const IGNORED_DIRECTORIES = new Set([
  '.git', '.forge', '.idea', '.vscode', 'node_modules', '__pycache__',
  '.gradle', '.cxx', 'cmake-build-debug', 'cmake-build-release', 'target', 'bin', 'obj',
]);
const MAX_FILES = 20000;
const MAX_CODE_LENGTH = 2_000_000;
const { dialog } = electron;

let currentProject = null;

async function scanDirectory(root) {
  const files = [];
  async function visit(directory) {
    if (files.length >= MAX_FILES) return;
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of entries) {
      if (files.length >= MAX_FILES) break;
      if (item.name.startsWith('.') && item.isDirectory()) continue;
      if (item.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(item.name)) await visit(path.join(directory, item.name));
      } else if (item.isFile()) {
        files.push(toPosix(path.relative(root, path.join(directory, item.name))));
      }
    }
  }
  await visit(root);
  return files;
}

async function fileExists(filePath) {
  try {
    return (await fs.stat(filePath)).isFile();
  } catch {
    return false;
  }
}

export async function makeProject(root, sourceKind, selectedEntry = null, files = null, options = {}) {
  const scannedFiles = files || await scanDirectory(root);
  const initialEntry = selectedEntry ? toPosix(path.relative(root, selectedEntry)) : null;
  const language = initialEntry ? languageForFile(initialEntry) : detectLanguage(scannedFiles);
  if (!language || !SOURCE_LANGUAGES.has(language)) {
    if (!options.allowEditOnly || !scannedFiles.length) {
      throw new UserError('UNSUPPORTED_LANGUAGE', 'No buildable Python, C, C++, Web, Go, Rust, or C# startup file was found. Other text files remain editable inside a project.');
    }
    // Edit-only project: an empty entry means no buildable startup file, so builds stay unavailable.
    currentProject = {
      root,
      name: path.basename(root),
      language: 'text',
      entry: '',
      files: scannedFiles,
      sourceKind,
      hasCMake: false,
      hasRequirements: false,
    };
    return publicProject(currentProject);
  }
  const entry = initialEntry || suggestEntry(scannedFiles, language);
  if (!entry) throw new UserError('NO_ENTRY', `No startup file was found for ${language}.`);
  const resolvedEntry = assertInside(root, entry);
  if (!(await fileExists(resolvedEntry))) {
    throw new UserError('INVALID_ENTRY', 'The selected startup file does not exist.');
  }
  currentProject = {
    root,
    name: sourceKind === 'folder' ? path.basename(root) : path.basename(entry, path.extname(entry)),
    language,
    entry,
    files: scannedFiles,
    sourceKind,
    hasCMake: await fileExists(path.join(root, 'CMakeLists.txt')),
    hasRequirements: await fileExists(path.join(root, 'requirements.txt')),
  };
  return publicProject(currentProject);
}

function detectLanguage(files) {
  if (files.some((file) => file === 'CMakeLists.txt')) {
    if (suggestEntry(files, 'cpp')) return 'cpp';
    if (suggestEntry(files, 'c')) return 'c';
  }
  for (const language of ['python', 'cpp', 'c', 'go', 'rust', 'csharp', 'web']) {
    if (suggestEntry(files, language)) return language;
  }
  return null;
}

export async function importFile(window) {
  const result = await dialog.showOpenDialog(window, {
    title: 'Import a source file',
    properties: ['openFile'],
    filters: [
      { name: 'Buildable source', extensions: ['py', 'pyw', 'c', 'cc', 'cpp', 'cxx', 'html', 'htm', 'go', 'rs', 'cs'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const selected = result.filePaths[0];
  const language = languageForFile(selected);
  if (!SOURCE_LANGUAGES.has(language) || !isEntryCandidate(selected, language)) {
    throw new UserError('UNSUPPORTED_LANGUAGE', 'Choose a Python, C, C++, HTML, Go, Rust, or C# startup file. Import a folder to edit other languages.');
  }
  return makeProject(path.dirname(selected), 'file', selected, [path.basename(selected)]);
}

export async function importFolder(window) {
  const result = await dialog.showOpenDialog(window, {
    title: 'Import a project folder',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const root = result.filePaths[0];
  const manifest = await readPackageManifest(root);
  const declared = manifest ? path.join(root, manifest.entry) : null;
  return makeProject(root, 'folder', declared && await fileExists(declared) ? declared : null, null, { allowEditOnly: true });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function projectTemplate(language, appName) {
  const name = appSlug(appName);
  const quoted = JSON.stringify(appName);
  const templates = {
    python: { entry: 'main.py', files: { 'main.py': `def main():\n    print(${quoted})\n\nif __name__ == "__main__":\n    main()\n` } },
    c: { entry: 'main.c', files: { 'main.c': `#include <stdio.h>\n\nint main(void) {\n    puts(${quoted});\n    return 0;\n}\n` } },
    cpp: { entry: 'main.cpp', files: { 'main.cpp': `#include <iostream>\n\nint main() {\n    std::cout << ${quoted} << std::endl;\n    return 0;\n}\n` } },
    go: { entry: 'main.go', files: { 'go.mod': `module example.com/${name}\n\ngo 1.22\n`, 'main.go': `package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println(${quoted})\n}\n` } },
    rust: { entry: 'src/main.rs', files: { 'Cargo.toml': `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n`, 'src/main.rs': `fn main() {\n    println!(${quoted});\n}\n` } },
    csharp: { entry: 'Program.cs', files: { 'app.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n', 'Program.cs': `Console.WriteLine(${quoted});\n` } },
    web: { entry: 'index.html', files: {
      'index.html': `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${escapeHtml(appName)}</title>\n  <link rel="stylesheet" href="styles.css">\n</head>\n<body>\n  <main><p class="eyebrow">POLYFORGE 1.0</p><h1>${escapeHtml(appName)}</h1><p id="message">Your new app is ready.</p><button id="action">Launch</button></main>\n  <script src="app.js"></script>\n</body>\n</html>\n`,
      'styles.css': ':root { color-scheme: dark; font-family: system-ui; background: #090b16; color: #f4f5ff; }\nbody { min-height: 100vh; margin: 0; display: grid; place-items: center; background: radial-gradient(circle at top, #272052, #090b16 60%); }\nmain { text-align: center; padding: 48px; }\n.eyebrow { color: #62e8ff; letter-spacing: .2em; }\nbutton { padding: 12px 24px; border: 0; border-radius: 10px; color: #090b16; background: #a8ff60; font-weight: 700; cursor: pointer; }\n',
      'app.js': "document.querySelector('#action').addEventListener('click', () => {\n  document.querySelector('#message').textContent = 'Built with PolyForge 1.0';\n});\n",
    } },
  };
  return templates[language];
}

export async function createProject(window, payload) {
  const language = String(payload?.language || 'web');
  const appName = String(payload?.appName || 'My PolyForge App').trim().slice(0, 80) || 'My PolyForge App';
  const template = projectTemplate(language, appName);
  if (!template) throw new UserError('UNSUPPORTED_LANGUAGE', 'Choose a supported project template.');
  const result = await dialog.showOpenDialog(window, {
    title: 'Choose a parent folder for the new project',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const root = path.join(result.filePaths[0], appSlug(appName));
  try {
    await fs.mkdir(root);
  } catch (error) {
    if (error.code === 'EEXIST') throw new UserError('PROJECT_EXISTS', 'A folder with this application name already exists. Choose another name.');
    throw error;
  }
  try {
    for (const [relative, content] of Object.entries(template.files)) {
      const destination = assertInside(root, relative);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, content, { encoding: 'utf8', flag: 'wx' });
    }
  } catch (error) {
    await fs.rm(root, { recursive: true, force: true });
    throw error;
  }
  return makeProject(root, 'folder', path.join(root, template.entry));
}

export async function createFromCode(window, payload) {
  const fileName = path.basename(String(payload?.fileName || ''));
  const code = String(payload?.code || '');
  const language = languageForFile(fileName);
  if (!fileName || !SOURCE_LANGUAGES.has(language) || !isEntryCandidate(fileName, language)) {
    throw new UserError('INVALID_FILENAME', 'Use a supported Python, C, C++, HTML, Go, Rust, or C# startup file name.');
  }
  if (!code.trim()) throw new UserError('EMPTY_CODE', 'Enter source code before continuing.');
  if (code.length > MAX_CODE_LENGTH) throw new UserError('CODE_TOO_LARGE', 'Source input is limited to 2 MB.');
  const result = await dialog.showSaveDialog(window, { title: 'Save the new source file', defaultPath: fileName });
  if (result.canceled || !result.filePath) return null;
  await fs.writeFile(result.filePath, code, 'utf8');
  return makeProject(path.dirname(result.filePath), 'code', result.filePath, [path.basename(result.filePath)]);
}

export async function setEntry(relativePath) {
  if (!currentProject) throw new UserError('NO_PROJECT', 'Open a project first.');
  let normalized;
  try {
    normalized = normalizeProjectPath(relativePath);
  } catch {
    throw new UserError('INVALID_ENTRY', 'Choose a supported startup file inside the current project.');
  }
  const language = languageForFile(normalized);
  if (!currentProject.files.includes(normalized) || !SOURCE_LANGUAGES.has(language) || !isEntryCandidate(normalized, language)) {
    throw new UserError('INVALID_ENTRY', 'Choose a supported Python, C, C++, HTML, Go, Rust, or C# startup file.');
  }
  const absolute = assertInside(currentProject.root, normalized);
  if (!(await fileExists(absolute))) throw new UserError('INVALID_ENTRY', 'The startup file no longer exists.');
  currentProject.entry = normalized;
  currentProject.language = language;
  return publicProject(currentProject);
}

function requireProject() {
  if (!currentProject) throw new UserError('NO_PROJECT', 'Open a project first.');
  return currentProject;
}

async function assertRealPathInside(root, target) {
  const realRoot = await fs.realpath(root);
  let ancestor = target;
  while (!(await fs.stat(ancestor).then(() => true).catch(() => false))) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  const realAncestor = await fs.realpath(ancestor);
  const relative = path.relative(realRoot, realAncestor);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new UserError('INVALID_PATH', 'Project files cannot resolve through links outside the project.');
  }
  if (await fileExists(target)) {
    const realTarget = await fs.realpath(target);
    const targetRelative = path.relative(realRoot, realTarget);
    if (targetRelative.startsWith('..') || path.isAbsolute(targetRelative)) {
      throw new UserError('INVALID_PATH', 'Project files cannot resolve outside the project.');
    }
  }
}

async function resolveEditableFile(relativePath, allowNew = false) {
  const project = requireProject();
  const normalized = normalizeProjectPath(relativePath);
  if (normalized.split('/').some((segment) => segment === '.forge' || segment === '.git')) {
    throw new UserError('INVALID_PATH', 'Generated and version-control directories are protected.');
  }
  const exists = project.files.includes(normalized);
  if (!exists && (!allowNew || project.sourceKind !== 'folder')) {
    throw new UserError('FILE_NOT_LISTED', 'Only files in the current project can be edited. Import a folder to add files.');
  }
  const absolute = assertInside(project.root, normalized);
  await assertRealPathInside(project.root, absolute);
  return { project, normalized, absolute, exists };
}

function validateCode(content) {
  if (typeof content !== 'string') throw new UserError('INVALID_CODE', 'File content must be text.');
  if (content.length > MAX_CODE_LENGTH) throw new UserError('CODE_TOO_LARGE', 'Each text file is limited to 2 MB.');
  return content;
}

export async function readProjectFile(relativePath) {
  const { normalized, absolute } = await resolveEditableFile(relativePath);
  const stat = await fs.stat(absolute);
  if (stat.size > MAX_CODE_LENGTH) throw new UserError('CODE_TOO_LARGE', 'Each editable text file is limited to 2 MB.');
  const content = await fs.readFile(absolute, 'utf8');
  if (content.includes('\0')) throw new UserError('BINARY_FILE', 'Binary files cannot be edited as text.');
  return { path: normalized, content, language: languageForFile(normalized) || 'text' };
}

export async function saveProjectFile(payload) {
  const content = validateCode(payload?.content);
  const { project, normalized, absolute, exists } = await resolveEditableFile(payload?.path, true);
  if (!exists && await fileExists(absolute)) throw new UserError('FILE_EXISTS', 'An unlisted file already exists at this path.');
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, content, { encoding: 'utf8', flag: exists ? 'w' : 'wx' });
  if (!exists) project.files = [...project.files, normalized].sort((a, b) => a.localeCompare(b));
  return publicProject(project);
}

export async function deleteProjectFile(relativePath) {
  const { project, normalized, absolute } = await resolveEditableFile(relativePath);
  if (project.sourceKind !== 'folder') throw new UserError('FILE_DELETE_DISABLED', 'A single-file project cannot delete its only source file.');
  if (normalized === project.entry) throw new UserError('ENTRY_DELETE', 'Choose another startup file before deleting this one.');
  await fs.unlink(absolute);
  project.files = project.files.filter((file) => file !== normalized);
  return publicProject(project);
}

export async function applyProjectChanges(changes) {
  requireProject();
  if (!Array.isArray(changes) || !changes.length || changes.length > 20) {
    throw new UserError('INVALID_AI_CHANGES', 'Apply between 1 and 20 reviewed file changes.');
  }
  const validated = changes.map((change) => ({
    path: normalizeProjectPath(change?.path),
    content: validateCode(change?.content),
  }));
  let project;
  for (const change of validated) project = await saveProjectFile(change);
  return project;
}

export function getProject() {
  return currentProject;
}

export function getPublicProject() {
  return publicProject(currentProject);
}

export function clearProject() {
  currentProject = null;
}
