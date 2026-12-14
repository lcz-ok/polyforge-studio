import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyProjectChanges,
  clearProject,
  createFromCode,
  createProject,
  deleteProjectFile,
  getPublicProject,
  importFile,
  importFolder,
  makeProject,
  readProjectFile,
  saveProjectFile,
  setEntry,
  getProject,
} from './project.js';
import { importPackage } from './package.js';
import { importSources, saveRecoveredSources } from './sources.js';
import { analyzeBinaryFile } from './binary.js';
import { analyzeProjectSources } from './detect.js';
import { buildEvents, cancelBuild, getBuild, startBuild } from './build.js';
import { detectToolchain } from './tools.js';
import { githubStatus, publishEvents, publishToGitHub } from './publish.js';
import { generateAiChanges, getAiSettings, saveAiSettings } from './ai.js';

const directory = path.dirname(fileURLToPath(import.meta.url));
let mainWindow;
let lastAnalyzedPath = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1540,
    height: 980,
    minWidth: 1100,
    minHeight: 740,
    show: false,
    backgroundColor: '#090b16',
    title: 'PolyForge 1.0',
    icon: path.join(directory, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(directory, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadFile(path.join(directory, '..', 'renderer', 'index.html'));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow.webContents.getURL()) event.preventDefault();
  });
}

function handle(channel, callback) {
  ipcMain.handle(channel, async (_event, payload) => {
    try {
      return { ok: true, value: await callback(payload) };
    } catch (error) {
      return {
        ok: false,
        error: {
          code: error.code || 'UNEXPECTED_ERROR',
          message: error.message || 'Unknown error',
        },
      };
    }
  });
}

app.whenReady().then(() => {
  handle('project:import-file', () => importFile(mainWindow));
  handle('project:import-folder', () => importFolder(mainWindow));
  handle('project:import-package', async () => {
    const imported = await importPackage(mainWindow);
    return imported ? makeProject(imported.root, 'folder', path.join(imported.root, imported.entry)) : null;
  });
  handle('project:import-sources', () => importSources(mainWindow));
  handle('project:detect', () => {
    const project = getProject();
    return project ? analyzeProjectSources(project.root, project.files) : null;
  });
  handle('binary:analyze', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a file to analyze',
      properties: ['openFile'],
      filters: [
        {
          name: 'Applications and libraries',
          extensions: ['exe', 'dll', 'sys', 'ocx', 'scr', 'drv', 'efi', 'mun', 'apk', 'dex', 'jar', 'class', 'so', 'dylib', 'msi', 'deb', 'rpm', 'appimage', 'wasm', 'zip'],
        },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const report = await analyzeBinaryFile(result.filePaths[0]);
    lastAnalyzedPath = result.filePaths[0];
    return report;
  });
  handle('project:save-recovered', () => (lastAnalyzedPath ? saveRecoveredSources(mainWindow, lastAnalyzedPath) : null));
  handle('project:create', (payload) => createProject(mainWindow, payload));
  handle('project:create-code', (payload) => createFromCode(mainWindow, payload));
  handle('project:get', () => getPublicProject());
  handle('project:set-entry', (entry) => setEntry(entry));
  handle('project:read-file', (entry) => readProjectFile(entry));
  handle('project:save-file', (payload) => saveProjectFile(payload));
  handle('project:delete-file', (entry) => deleteProjectFile(entry));
  handle('project:apply-changes', (changes) => applyProjectChanges(changes));
  handle('project:clear', () => clearProject());
  handle('tools:check', (target) => detectToolchain(getProject(), target));
  handle('build:start', (payload) => startBuild(payload));
  handle('build:cancel', (id) => cancelBuild(id));
  handle('build:get', (id) => getBuild(id));
  handle('artifact:reveal', (id) => {
    const build = getBuild(id);
    if (!build?.artifact) return false;
    shell.showItemInFolder(build.artifact.path);
    return true;
  });
  handle('ai:get-settings', () => getAiSettings());
  handle('ai:save-settings', (payload) => saveAiSettings(payload));
  handle('ai:generate', (payload) => generateAiChanges(payload));
  handle('github:status', () => githubStatus());
  handle('github:publish', (payload) => publishToGitHub(payload));
  handle('github:login-help', () => shell.openExternal('https://cli.github.com/manual/gh_auth_login'));

  buildEvents.on('log', (payload) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('build:log', payload);
  });
  buildEvents.on('update', (payload) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('build:update', payload);
  });
  publishEvents.on('log', (payload) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send('github:log', payload);
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
