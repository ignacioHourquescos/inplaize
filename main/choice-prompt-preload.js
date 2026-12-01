'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('choicePrompt', {
  ready() {
    ipcRenderer.send('choice-prompt-ready');
  },
  onData(cb) {
    ipcRenderer.on('choice-prompt-data', (_event, data) => cb(data));
  },
  resize(width, height) {
    ipcRenderer.send('choice-prompt-resize', { width, height });
  },
  choose(choiceId, remember) {
    ipcRenderer.send('choice-prompt-result', { choiceId, remember });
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
