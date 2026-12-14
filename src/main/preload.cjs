const { contextBridge, ipcRenderer } = require('electron');

function invoke(channel, payload) {
  return ipcRenderer.invoke(channel, payload).then((result) => {
    if (!result?.ok) {
      const error = new Error(result?.error?.message || 'Unknown error');
      error.code = result?.error?.code || 'UNEXPECTED_ERROR';
      throw error;
    }
    return result.value;
  });
}

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('polyforge', {
  importFile: () => invoke('project:import-file'),
  importFolder: () => invoke('project:import-folder'),
  importPackage: () => invoke('project:import-package'),
  importSources: () => invoke('project:import-sources'),
  detectProject: () => invoke('project:detect'),
  analyzeBinary: () => invoke('binary:analyze'),
  saveRecovered: () => invoke('project:save-recovered'),
  createProject: (payload) => invoke('project:create', payload),
  createFromCode: (payload) => invoke('project:create-code', payload),
  getProject: () => invoke('project:get'),
  setEntry: (entry) => invoke('project:set-entry', entry),
  readFile: (entry) => invoke('project:read-file', entry),
  saveFile: (payload) => invoke('project:save-file', payload),
  deleteFile: (entry) => invoke('project:delete-file', entry),
  applyChanges: (changes) => invoke('project:apply-changes', changes),
  clearProject: () => invoke('project:clear'),
  checkTools: (target) => invoke('tools:check', target),
  startBuild: (payload) => invoke('build:start', payload),
  cancelBuild: (id) => invoke('build:cancel', id),
  getBuild: (id) => invoke('build:get', id),
  revealArtifact: (id) => invoke('artifact:reveal', id),
  getAiSettings: () => invoke('ai:get-settings'),
  saveAiSettings: (payload) => invoke('ai:save-settings', payload),
  generateAiChanges: (payload) => invoke('ai:generate', payload),
  githubStatus: () => invoke('github:status'),
  publishToGitHub: (payload) => invoke('github:publish', payload),
  openGitHubLoginHelp: () => invoke('github:login-help'),
  onBuildLog: (callback) => subscribe('build:log', callback),
  onBuildUpdate: (callback) => subscribe('build:update', callback),
  onGitHubLog: (callback) => subscribe('github:log', callback),
});
