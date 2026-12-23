const { contextBridge, ipcRenderer, webUtils } = require('electron');

const IN = ['cursor', 'key', 'wheel', 'agent', 'mood', 'emote', 'fly', 'drag-begin', 'island-reminder', 'dock', 'island-docked', 'peek', 'island-now', 'reminder', 'pomodoro', 'settings', 'drag-ended', 'media', 'friend', 'friends', 'friends-info', 'island', 'island-env', 'island-msg', 'island-open', 'island-away', 'island-usage', 'island-ask', 'island-dictation', 'island-drag', 'moment', 'moment-hide', 'island-moment', 'card', 'card-hide'];
const OUT = ['set-ignore', 'drag-start', 'drag-end', 'reminder-done', 'open-menu', 'pomodoro', 'open-link', 'quit', 'moment-ready', 'moment-done', 'update-install', 'card-done', 'card-action'];

contextBridge.exposeInMainWorld('pet', {
  on: (channel, cb) => {
    if (IN.includes(channel)) ipcRenderer.on(channel, (_e, ...args) => cb(...args));
  },
  send: (channel, ...args) => {
    if (OUT.includes(channel)) ipcRenderer.send(channel, ...args);
  },
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (patch) => ipcRenderer.invoke('save-settings', patch),
  pomodoro: (action) => ipcRenderer.send('pomodoro', action),
  friends: (action, ...args) => ipcRenderer.invoke('friends', action, ...args),
  island: (action, ...args) => ipcRenderer.invoke('island', action, ...args),
  pathFor: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch (e) { return ''; } },   // a dropped file's path
});
