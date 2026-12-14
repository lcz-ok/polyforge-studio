import electron from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SOURCE_LANGUAGES,
  UserError,
  appSlug,
  isEntryCandidate,
  languageForFile,
  normalizeProjectPath,
} from './util.js';
import { extractZipEntry as extractEntry, readZipEntries as readEntries } from './zip.js';

const { dialog } = electron;

export const MANIFEST_NAME = 'polyforge-package.json';
export const MAX_PACKAGE_BYTES = 256 * 1024 * 1024;
export const MAX_PACKAGE_TOTAL_BYTES = 256 * 1024 * 1024;
export const MAX_PACKAGE_ENTRIES = 5000;

const PACKAGE_ERROR_CODES = {
  ZIP_INVALID: 'PACKAGE_INVALID',
  ZIP_UNSAFE: 'PACKAGE_UNSAFE',
  ZIP_UNSUPPORTED: 'PACKAGE_UNSUPPORTED',
};

function packageError(error) {
  if (error instanceof UserError && PACKAGE_ERROR_CODES[error.code]) {
    return new UserError(PACKAGE_ERROR_CODES[error.code], error.message);
  }
  return error;
}

export function readZipEntries(buffer) {
  try {
    const entries = readEntries(buffer);
    if (entries.length > MAX_PACKAGE_ENTRIES) {
      throw new UserError('PACKAGE_INVALID', `The archive contains more than ${MAX_PACKAGE_ENTRIES} entries.`);
    }
    return entries;
  } catch (error) {
    throw packageError(error);
  }
}

export function extractZipEntry(buffer, entry) {
  try {
    return extractEntry(buffer, entry);
  } catch (error) {
    throw packageError(error);
  }
}

export function parsePackageManifest(text) {
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw new UserError('PACKAGE_INVALID', `${MANIFEST_NAME} is not valid JSON.`);
  }
  if (manifest?.format !== 'polyforge-package' || manifest?.version !== 1) {
    throw new UserError('PACKAGE_INVALID', `${MANIFEST_NAME} does not describe a PolyForge build package.`);
  }
  const name = String(manifest.name || '').trim().slice(0, 80) || 'polyforge-package';
  let entry = '';
  try {
    entry = normalizeProjectPath(String(manifest.entry || ''));
  } catch {
    throw new UserError('PACKAGE_ENTRY', 'The package does not declare a startup file that PolyForge can build.');
  }
  const language = languageForFile(entry);
  if (!SOURCE_LANGUAGES.has(language) || !isEntryCandidate(entry, language)) {
    throw new UserError('PACKAGE_ENTRY', 'The package startup file must be a Python, C, C++, HTML, Go, Rust, or C# file.');
  }
  return { name, entry, language };
}

export async function readPackageManifest(root) {
  try {
    const text = await fs.readFile(path.join(root, MANIFEST_NAME), 'utf8');
    return parsePackageManifest(text);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    if (error instanceof UserError) return null;
    throw error;
  }
}

export async function extractPackage(buffer, parentDirectory) {
  const entries = readZipEntries(buffer);
  const manifestEntry = entries.find((entry) => entry.path === MANIFEST_NAME);
  if (!manifestEntry) {
    throw new UserError('PACKAGE_INVALID', `This archive does not contain ${MANIFEST_NAME}.`);
  }
  const manifest = parsePackageManifest(extractZipEntry(buffer, manifestEntry).toString('utf8'));
  if (!entries.some((entry) => entry.path === manifest.entry)) {
    throw new UserError('PACKAGE_ENTRY', 'The startup file declared by the package is missing from the archive.');
  }
  const totalBytes = entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
  if (totalBytes > MAX_PACKAGE_TOTAL_BYTES) {
    throw new UserError('PACKAGE_UNSAFE', 'The archive expands beyond the 256 MiB import limit.');
  }
  const root = path.resolve(parentDirectory, appSlug(manifest.name));
  try {
    await fs.mkdir(root);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new UserError('PROJECT_EXISTS', 'A folder with this application name already exists. Choose another location.');
    }
    throw error;
  }
  try {
    for (const entry of entries) {
      const destination = path.resolve(root, ...entry.path.split('/'));
      if (!destination.startsWith(root + path.sep)) {
        throw new UserError('PACKAGE_UNSAFE', `The archive contains an unsafe path: ${entry.path}`);
      }
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, extractZipEntry(buffer, entry), { flag: 'wx' });
    }
  } catch (error) {
    await fs.rm(root, { recursive: true, force: true });
    throw error;
  }
  return { root, entry: manifest.entry, name: manifest.name };
}

export async function importPackage(window) {
  const selected = await dialog.showOpenDialog(window, {
    title: 'Import a PolyForge build package',
    properties: ['openFile'],
    filters: [{ name: 'PolyForge build package', extensions: ['zip'] }, { name: 'All files', extensions: ['*'] }],
  });
  if (selected.canceled || !selected.filePaths[0]) return null;
  const archive = selected.filePaths[0];
  const stat = await fs.stat(archive);
  if (stat.size > MAX_PACKAGE_BYTES) {
    throw new UserError('PACKAGE_INVALID', 'This archive is larger than the 256 MiB import limit.');
  }
  const buffer = await fs.readFile(archive);
  const parent = await dialog.showOpenDialog(window, {
    title: 'Choose a parent folder for the imported package',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (parent.canceled || !parent.filePaths[0]) return null;
  return extractPackage(buffer, parent.filePaths[0]);
}
