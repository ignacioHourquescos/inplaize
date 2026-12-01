'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('menuOverlay', {
  ready: () => ipcRenderer.invoke('menu-overlay-ready'),
  reportOpen: (open) => ipcRenderer.send('menu-overlay-report', open === true),
  onState: (callback) => {
    ipcRenderer.on('menu-overlay-state', (_event, state) => callback(state || {}));
  },
  openAddShortcut: () => ipcRenderer.invoke('chrome-open-add-shortcut'),
  openAppearance: () => ipcRenderer.invoke('chrome-open-appearance'),
  enterShortcutsEditMode: () => ipcRenderer.invoke('chrome-enter-shortcuts-edit-mode'),
  exitShortcutsEditMode: () => ipcRenderer.invoke('chrome-request-exit-shortcut-edit-mode'),
  quitApp: () => ipcRenderer.invoke('close-app'),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  onShortcutsEditModeSync: (callback) => {
    ipcRenderer.on('shortcuts-edit-mode-sync', (_event, on) => callback(on === true));
  },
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
