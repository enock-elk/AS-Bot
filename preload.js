const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('asBot', {
  getStatus: () => ipcRenderer.invoke('get-status'),
  getLogs: () => ipcRenderer.invoke('get-logs'),
  clearLogs: () => ipcRenderer.invoke('clear-logs'),
  setTargetUrl: (targetUrl) => ipcRenderer.invoke('set-target-url', targetUrl),
  listProfiles: () => ipcRenderer.invoke('list-profiles'),
  setProfile: (profileId) => ipcRenderer.invoke('set-profile', profileId),
  cloneProfile: () => ipcRenderer.invoke('clone-profile'),
  openWebsite: () => ipcRenderer.invoke('open-website'),
  closeWebsite: () => ipcRenderer.invoke('close-website'),
  startSaveLogin: () => ipcRenderer.invoke('start-save-login'),
  confirmSaveLogin: () => ipcRenderer.invoke('confirm-save-login'),
  cancelSaveLogin: () => ipcRenderer.invoke('cancel-save-login'),
  runTests: (options) => ipcRenderer.invoke('run-tests', options),
  runActivity: (options) => ipcRenderer.invoke('run-activity', options),
  startTrain: (options) => ipcRenderer.invoke('start-train', options),
  renameRecording: (id, name) => ipcRenderer.invoke('rename-recording', id, name),
  selectRecording: (id) => ipcRenderer.invoke('select-recording', id),
  saveSequence: (spec) => ipcRenderer.invoke('save-sequence', spec),
  captureClick: () => ipcRenderer.invoke('capture-click'),
  stopTests: () => ipcRenderer.invoke('stop-tests'),
  openScreenshots: () => ipcRenderer.invoke('open-screenshots'),
  openSessionFile: () => ipcRenderer.invoke('open-session-file'),
  onLog: (handler) => {
    const listener = (_event, entry) => handler(entry);
    ipcRenderer.on('log', listener);
    return () => ipcRenderer.removeListener('log', listener);
  },
  onStatus: (handler) => {
    const listener = (_event, status) => handler(status);
    ipcRenderer.on('status', listener);
    return () => ipcRenderer.removeListener('status', listener);
  },
  onLogsCleared: (handler) => {
    const listener = () => handler();
    ipcRenderer.on('logs-cleared', listener);
    return () => ipcRenderer.removeListener('logs-cleared', listener);
  },
});
