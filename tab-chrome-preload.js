'use strict';

/**
 * Pinta data-tab-layout y data-tab-shape antes del primer frame.
 * Lo requieren los preload de la ventana principal y de cada acceso.
 */
const { ipcRenderer } = require('electron');

function paintTabChrome(prefs) {
  const root = document.documentElement;
  if (!root || !prefs) return false;
  root.setAttribute('data-tab-layout', prefs.tabBarLayout === 'stack' ? 'stack' : 'side');
  root.setAttribute('data-tab-shape', prefs.tabShape === 'rounded' ? 'rounded' : 'square');
  return true;
}

function installTabChromePrefs() {
  let prefs = null;
  try {
    prefs = ipcRenderer.sendSync('tab-chrome-prefs-sync');
  } catch {
    prefs = null;
  }
  if (!prefs) return;
  if (paintTabChrome(prefs)) return;
  const obs = new MutationObserver(() => {
    if (paintTabChrome(prefs)) obs.disconnect();
  });
  try {
    obs.observe(document, { childList: true, subtree: true });
  } catch {
    /* el documento todavía no se puede observar */
  }
}

installTabChromePrefs();
