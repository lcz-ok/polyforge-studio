// Imports decompiled or exported sources (decompiler JSON, source ZIP, or loose files) as a new
// project folder, and writes the source stubs recovered by the binary lab as a project.

import electron from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { UserError, appSlug, assertInside, normalizeProjectPath } from './util.js';
import { looksTextual } from './magic.js';
import { MAX_ARCHIVE_BYTES, extractZipEntry, readZipEntries } from './zip.js';
import { recoverSourceFiles } from './binary.js';
import { makeProject } from './project.js';

const { dialog } = electron;

export const MAX_SOURCE_FILES = 5000;
export const MAX_SOURCE_FILE_BYTES = 2_000_000;
const MAX_SOURCE_TOTAL_BYTES = 256 * 1024 * 1024;

function invalid(message = 'This file is not a decompiler export that PolyForge can read.') {
  return new UserError('SOURCES_INVALID', message);
}

function decodeText(data) {
  if (!looksTextual(data)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    return null;
  }
}

function uniquePaths(files) {
  const seen = new Set();
  for (const file of files) {
    if (seen.has(file.path)) throw invalid(`The export contains a duplicate path: ${file.path}`);
    seen.add(file.path);
  }
  return files;
}

/** Reads the JSON produced by decompiler helpers: {"files":[{"path","code"|"content"}]}. */
export function parseSourceBundle(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw invalid();
  }
  const list = Array.isArray(parsed) ? parsed : parsed?.files;
  if (!Array.isArray(list) || !list.length) throw invalid();
  if (list.length > MAX_SOURCE_FILES) throw invalid(`The export contains more than ${MAX_SOURCE_FILES} files.`);
  const files = list.map((file) => {
    const code = typeof file?.code === 'string' ? file.code : file?.content;
    if (typeof code !== 'string') throw invalid();
    if (code.length > MAX_SOURCE_FILE_BYTES) throw new UserError('SOURCES_TOO_LARGE', 'Each source file is limited to 2 MB.');
    let filePath;
    try {
      filePath = normalizeProjectPath(String(file?.path || ''));
    } catch {
      throw invalid('The export contains a path that cannot be written into a project.');
    }
    return { path: filePath, code };
  });
  return { name: String(parsed?.name || '').trim().slice(0, 80), files: uniquePaths(files) };
}

/** Collects every text entry of a source archive; binary entries are skipped. */
export function collectArchiveSources(buffer) {
  const entries = readZipEntries(buffer);
  if (entries.length > MAX_SOURCE_FILES) throw invalid(`The archive contains more than ${MAX_SOURCE_FILES} files.`);
  const files = [];
  for (const entry of entries) {
    if (!entry.uncompressedSize || entry.uncompressedSize > MAX_SOURCE_FILE_BYTES) continue;
    const code = decodeText(extractZipEntry(buffer, entry));
    if (code !== null) files.push({ path: entry.path, code });
  }
  if (!files.length) throw new UserError('SOURCES_NO_TEXT', 'No readable source files were found.');
  return files;
}

async function writeSources(root, files) {
  const total = files.reduce((sum, file) => sum + Buffer.byteLength(file.code, 'utf8'), 0);
  if (total > MAX_SOURCE_TOTAL_BYTES) {
    throw new UserError('SOURCES_TOO_LARGE', 'The sources exceed the 256 MiB import limit.');
  }
  try {
    await fs.mkdir(root);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new UserError('PROJECT_EXISTS', 'A folder with this application name already exists. Choose another location.');
    }
    throw error;
  }
  try {
    for (const file of files) {
      const destination = assertInside(root, file.path);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, file.code, { encoding: 'utf8', flag: 'wx' });
    }
  } catch (error) {
    await fs.rm(root, { recursive: true, force: true });
    throw error;
  }
}

async function chooseParent(window) {
  const parent = await dialog.showOpenDialog(window, {
    title: 'Choose a parent folder for the imported sources',
    properties: ['openDirectory', 'createDirectory'],
  });
  return parent.canceled ? null : parent.filePaths[0];
}

function baseName(filePath) {
  return path.basename(filePath).replace(/\.[^.]+$/, '');
}

async function readSelected(paths) {
  if (paths.length === 1 && /\.json$/i.test(paths[0])) {
    const stat = await fs.stat(paths[0]);
    if (stat.size > MAX_SOURCE_TOTAL_BYTES) throw new UserError('SOURCES_TOO_LARGE', 'The export exceeds the 256 MiB import limit.');
    const bundle = parseSourceBundle(await fs.readFile(paths[0], 'utf8'));
    return { name: bundle.name || baseName(paths[0]), files: bundle.files };
  }
  if (paths.length === 1 && /\.zip$/i.test(paths[0])) {
    const stat = await fs.stat(paths[0]);
    if (stat.size > MAX_ARCHIVE_BYTES) throw new UserError('SOURCES_TOO_LARGE', 'The archive exceeds the 256 MiB import limit.');
    return { name: baseName(paths[0]), files: collectArchiveSources(await fs.readFile(paths[0])) };
  }
  if (paths.length > MAX_SOURCE_FILES) throw invalid(`Select no more than ${MAX_SOURCE_FILES} files.`);
  const files = [];
  for (const filePath of paths) {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) continue;
    if (stat.size > MAX_SOURCE_FILE_BYTES) throw new UserError('SOURCES_TOO_LARGE', 'Each source file is limited to 2 MB.');
    const code = decodeText(await fs.readFile(filePath));
    if (code !== null) files.push({ path: path.basename(filePath), code });
  }
  if (!files.length) throw new UserError('SOURCES_NO_TEXT', 'No readable source files were found.');
  return { name: path.basename(path.dirname(paths[0])), files: uniquePaths(files) };
}

export async function importSources(window) {
  const selected = await dialog.showOpenDialog(window, {
    title: 'Choose decompiled sources',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Decompiler export', extensions: ['zip', 'json'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (selected.canceled || !selected.filePaths.length) return null;
  const imported = await readSelected(selected.filePaths);
  const parent = await chooseParent(window);
  if (!parent) return null;
  const root = path.resolve(parent, appSlug(imported.name));
  await writeSources(root, imported.files);
  return makeProject(root, 'folder', null, null, { allowEditOnly: true });
}

/** Writes the source stubs recovered from an analyzed binary into a new project folder. */
export async function saveRecoveredSources(window, filePath) {
  const recovered = await recoverSourceFiles(filePath);
  if (!recovered.files.length) {
    throw new UserError('SOURCES_NO_TEXT', 'No source stubs could be recovered from this file.');
  }
  const parent = await chooseParent(window);
  if (!parent) return null;
  const root = path.resolve(parent, appSlug(`${recovered.name}-recovered`));
  await writeSources(root, recovered.files);
  return makeProject(root, 'folder', null, null, { allowEditOnly: true });
}
