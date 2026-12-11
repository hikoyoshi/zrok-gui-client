const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zrokDesktop', {
  version: () => ipcRenderer.invoke('zrok:version'),
  overview: () => ipcRenderer.invoke('zrok:overview'),
  enable: (token) => ipcRenderer.invoke('zrok:enable', token),
  listNames: () => ipcRenderer.invoke('zrok:listNames'),
  createName: (name) => ipcRenderer.invoke('zrok:createName', name),
  deleteName: (name) => ipcRenderer.invoke('zrok:deleteName', name),
  listShares: () => ipcRenderer.invoke('zrok:listShares'),

  getState: () => ipcRenderer.invoke('app:getState'),
  checkForUpdates: () => ipcRenderer.invoke('app:checkForUpdates'),
  installUpdate: (version) => ipcRenderer.invoke('app:installUpdate', version),
  openUpdatePage: () => ipcRenderer.invoke('app:openUpdatePage'),
  saveProfile: (profile) => ipcRenderer.invoke('profile:save', profile),
  deleteProfile: (id) => ipcRenderer.invoke('profile:delete', id),
  startProfile: (id) => ipcRenderer.invoke('share:startProfile', id),
  stopProfile: (id) => ipcRenderer.invoke('share:stopProfile', id),
  stopAll: () => ipcRenderer.invoke('share:stopAll'),
  openPublicShare: (profileId) => ipcRenderer.invoke('share:open-public', profileId),
  updateSettings: (settings) => ipcRenderer.invoke('settings:update', settings),
  selectZrokBinary: () => ipcRenderer.invoke('settings:selectZrokBinary'),

  getLogs: (revision) => ipcRenderer.invoke('app:logs', revision),
  keepWindow: (keep) => ipcRenderer.send('app:keep-window', keep),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('app:state', listener);
    return () => ipcRenderer.removeListener('app:state', listener);
  }
});
