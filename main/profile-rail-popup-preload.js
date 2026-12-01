'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('profileRailPopup', {
  onData: (cb) => {
    ipcRenderer.on('profile-rail-popup-data', (_e, data) => {
      if (typeof cb === 'function') cb(data);
    });
  },
  choose: (id) => ipcRenderer.send('profile-rail-popup-result', id),
  reorder: (keys) =>
    ipcRenderer.send(
      'profile-rail-popup-reorder',
      Array.isArray(keys) ? keys.map((key) => String(key || '')).filter(Boolean) : [],
    ),
  hold: () => ipcRenderer.send('profile-rail-popup-hold'),
  cancel: () => ipcRenderer.send('profile-rail-popup-result', null),
  ready: () => ipcRenderer.send('profile-rail-popup-ready'),
  reportHeight: (height) => ipcRenderer.send('profile-rail-popup-height', height),
});

(function installInplaizeShape() {
  const paint = (prefs) => {
    const root = document.documentElement;
    if (!root || !prefs) return false;
    root.setAttribute('data-tab-shape', prefs.tabShape === 'rounded' ? 'rounded' : 'square');
    if (prefs.tabBarLayout === 'stack' || prefs.tabBarLayout === 'side') {
      root.setAttribute('data-tab-layout', prefs.tabBarLayout);
    }
    return true;
  };
  let prefs = null;
  try {
    prefs = ipcRenderer.sendSync('tab-chrome-prefs-sync');
  } catch {
    prefs = null;
  }
  if (!paint(prefs)) {
    const obs = new MutationObserver(() => {
      if (paint(prefs)) obs.disconnect();
    });
    try {
      obs.observe(document, { childList: true, subtree: true });
    } catch {
      /* el documento todavía no se puede observar */
    }
  }
  ipcRenderer.on('app-settings-changed', (_event, settings) => {
    if (settings) prefs = settings;
    paint(prefs);
  });
})();
