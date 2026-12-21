const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('soroboxDesktop', {
  platform: process.platform,
  sandboxed: process.sandboxed === true,
  installUpdate: () => ipcRenderer.invoke('sorobox:install-update'),
  getDiagnostics: () => ipcRenderer.invoke('sorobox:diagnostics'),
  importProject: () => ipcRenderer.invoke('sorobox:import-project'),
  exportProject: (projectId, includeReports) =>
    ipcRenderer.invoke('sorobox:export-project', { projectId, includeReports: includeReports === true }),
  copyText: (text) => ipcRenderer.invoke('sorobox:copy-text', String(text)),
  grantFolder: () => ipcRenderer.invoke('sorobox:grant-folder'),
  listGrants: () => ipcRenderer.invoke('sorobox:list-grants'),
  approveGrant: (grantId, reviewedConfigDigest) =>
    ipcRenderer.invoke('sorobox:approve-grant', { grantId, reviewedConfigDigest }),
  revokeGrant: (grantId) => ipcRenderer.invoke('sorobox:revoke-grant', { grantId }),
  forgetGrant: (grantId) => ipcRenderer.invoke('sorobox:forget-grant', { grantId }),
  readGrantSource: (grantId, relativePath) =>
    ipcRenderer.invoke('sorobox:read-grant-source', { grantId, relativePath }),
  buildRust: (payload) => ipcRenderer.invoke('sorobox:build-rust', payload),
  cancelBuild: () => ipcRenderer.invoke('sorobox:cancel-build'),
  startWatch: (grantId, intervalMs) => ipcRenderer.invoke('sorobox:watch-start', { grantId, intervalMs }),
  stopWatch: () => ipcRenderer.invoke('sorobox:watch-stop'),
  onWorkspaceChanged: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('sorobox:workspace-changed', listener);
    return () => ipcRenderer.removeListener('sorobox:workspace-changed', listener);
  },
});
