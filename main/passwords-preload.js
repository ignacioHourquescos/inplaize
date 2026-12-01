'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('passwords', {
  get: () => ipcRenderer.invoke('passwords-get'),
  reveal: (id) => ipcRenderer.invoke('passwords-reveal', String(id || '')),
  copyPassword: (id) => ipcRenderer.invoke('passwords-copy', { field: 'password', id: String(id || '') }),
  copyText: (text) => ipcRenderer.invoke('passwords-copy', { field: 'text', text: String(text || '') }),
  save: (entry) => ipcRenderer.invoke('passwords-manager-save', entry),
  remove: (id) => ipcRenderer.invoke('passwords-delete', String(id || '')),
  removeNeverSave: (origin) => ipcRenderer.invoke('passwords-never-remove', String(origin || '')),
  setSettings: (patch) => ipcRenderer.invoke('passwords-settings', patch),
  onChanged: (callback) => {
    ipcRenderer.on('passwords-changed', () => callback());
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
