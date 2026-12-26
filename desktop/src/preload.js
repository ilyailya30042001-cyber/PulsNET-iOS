'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = channel => cb => {
  const h = (_e, ...a) => cb(...a);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('sail', {
  platform: process.platform,
  get: key => ipcRenderer.invoke('store:get', key),
  set: (key, value) => ipcRenderer.invoke('store:set', key, value),
  info: () => ipcRenderer.invoke('app:info'),
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    download: file => ipcRenderer.invoke('update:download', file),
    cancel: () => ipcRenderer.invoke('update:cancel'),
    install: p => ipcRenderer.invoke('update:install', p),
  },
  blockedInfo: id => ipcRenderer.invoke('tab:blockedInfo', id),
  tabThumb: id => ipcRenderer.invoke('tab:thumb', id),
  favicon: (id, list, pageUrl) => ipcRenderer.invoke('tab:favicon', id, list, pageUrl),
  setupSession: partition => ipcRenderer.invoke('session:setup', partition),
  openPath: p => ipcRenderer.invoke('shell:open', p),
  showItem: p => ipcRenderer.invoke('shell:showItem', p),
  copy: t => ipcRenderer.invoke('clipboard:write', t),
  paste: () => ipcRenderer.invoke('clipboard:read'),
  clearData: () => ipcRenderer.invoke('data:clear'),
  fetch: url => ipcRenderer.invoke('net:fetch', url),
  setPin: pin => ipcRenderer.invoke('pin:set', pin),
  checkPin: pin => ipcRenderer.invoke('pin:check', pin),
  protect: on => ipcRenderer.send('privacy:protect', on),
  answerPermission: (id, ok) => ipcRenderer.send('permission:answer', id, ok),
  widgets: {
    weather: (lat, lon) => ipcRenderer.invoke('widgets:weather', lat, lon),
    rates: () => ipcRenderer.invoke('widgets:rates'),
    traffic: (lat, lon) => ipcRenderer.invoke('widgets:traffic', lat, lon),
    cities: q => ipcRenderer.invoke('widgets:cities', q),
  },
  livewall: {
    pick: () => ipcRenderer.invoke('livewall:pick'),
    get: () => ipcRenderer.invoke('livewall:get'),
    clearFile: () => ipcRenderer.invoke('livewall:clearFile'),
  },
  wallpaper: {
    pick: () => ipcRenderer.invoke('wallpaper:pick'),
    get: () => ipcRenderer.invoke('wallpaper:get'),
    clear: () => ipcRenderer.invoke('wallpaper:clear'),
  },
  gpu: () => ipcRenderer.invoke('app:gpu'),
  relaunch: () => ipcRenderer.send('app:relaunch'),
  lock: {
    state: () => ipcRenderer.invoke('lock:state'),
    unlock: pw => ipcRenderer.invoke('lock:unlock', pw),
    lock: () => ipcRenderer.invoke('lock:lock'),
    configure: op => ipcRenderer.invoke('lock:configure', op),
  },
  vpn: {
    state: () => ipcRenderer.invoke('vpn:state'),
    connect: () => ipcRenderer.invoke('vpn:connect'),
    disconnect: () => ipcRenderer.invoke('vpn:disconnect'),
    select: id => ipcRenderer.invoke('vpn:select', id),
    import: text => ipcRenderer.invoke('vpn:import', text),
    deleteProfile: id => ipcRenderer.invoke('vpn:deleteProfile', id),
    deleteSub: id => ipcRenderer.invoke('vpn:deleteSub', id),
    refreshSub: id => ipcRenderer.invoke('vpn:refreshSub', id),
    ping: id => ipcRenderer.invoke('vpn:ping', id),
    log: () => ipcRenderer.invoke('vpn:log'),
  },
  term: {
    run: line => ipcRenderer.send('term:run', line),
    answer: (id, text) => ipcRenderer.send('term:answer', id, text),
    interrupt: () => ipcRenderer.send('term:interrupt'),
    key: k => ipcRenderer.send('term:key', k),
    disconnect: () => ipcRenderer.send('term:disconnect'),
    state: () => ipcRenderer.invoke('term:state'),
  },
  on: {
    vpnState: on('vpn:state'),
    openTab: on('open-tab'),
    blocked: on('tab:blocked'),
    download: on('download'),
    key: on('key'),
    search: on('search'),
    toast: on('toast'),
    theme: on('theme'),
    accent: on('accent'),
    privateLock: on('private-lock'),
    appLock: on('app-lock'),
    permissionAsk: on('permission:ask'),
    termEvent: on('term:event'),
    termAsk: on('term:ask'),
    updateProgress: on('update:progress'),
  },
});
