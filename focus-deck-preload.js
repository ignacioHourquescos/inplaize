const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('focusDeck', {
  getShortcuts: () => ipcRenderer.invoke('get-shortcuts'),
  openShortcut: (shortcut) => ipcRenderer.invoke('open-shortcut', shortcut),
  close: () => ipcRenderer.invoke('focus-deck-close'),
  setExpanded: (expanded) => ipcRenderer.invoke('focus-deck-set-expanded', expanded),
  getUiState: () => ipcRenderer.invoke('focus-deck-get-ui-state'),
  getTitleBadges: () => ipcRenderer.invoke('get-title-badges'),
  onShortcutsChanged: (callback) => {
    ipcRenderer.on('shortcuts-changed', () => callback());
  },
  onShortcutTitleBadge: (callback) => {
    ipcRenderer.on('shortcut-title-badge', (_event, payload) => callback(payload));
  },
  onExpandedState: (callback) => {
    ipcRenderer.on('focus-deck-expanded-state', (_event, expanded) => callback(expanded));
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
