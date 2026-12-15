const { contextBridge, ipcRenderer, webUtils } = require('electron');

/** Windows/Linux: ventana sin marco y controles en la página (coincide con main/web-shell.js). */
const framelessChrome = process.platform === 'win32' || process.platform === 'linux';

contextBridge.exposeInMainWorld('usualDeskShell', {
  framelessChrome,
  getChromeState: () => ipcRenderer.invoke('shell-get-chrome'),
  activateShortcut: (id) => ipcRenderer.invoke('shell-activate-shortcut', id),
  closeTab: (mapKey) => ipcRenderer.invoke('shell-close-tab', mapKey),
  windowMinimize: () => ipcRenderer.invoke('shell-window-minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('shell-window-toggle-maximize'),
  windowClose: () => ipcRenderer.invoke('shell-window-close'),
  goBack: () => ipcRenderer.invoke('shell-nav-back'),
  goForward: () => ipcRenderer.invoke('shell-nav-forward'),
  getNavState: () => ipcRenderer.invoke('shell-nav-state'),
  onNavState: (callback) => {
    ipcRenderer.on('shell-nav', (_event, state) => callback(state));
  },
  openDockWelcomeHome: (view) =>
    ipcRenderer.invoke('dock-open-welcome-home', view === 'downloads' ? 'downloads' : 'todos'),
  openPastedUrl: (url) => ipcRenderer.invoke('open-pasted-url', url),
  showUrlPrompt: () => ipcRenderer.invoke('url-prompt-show'),
  openAppBrowser: () => ipcRenderer.invoke('app-browser-open'),
  looseNavGetState: () => ipcRenderer.invoke('loose-nav-get-state'),
  looseNavNewTab: (url, profile) =>
    ipcRenderer.invoke('loose-nav-new-tab', {
      ...(url ? { url } : {}),
      ...(profile && profile.partition ? { partition: String(profile.partition) } : {}),
      ...(profile && profile.nextToActive ? { nextToActive: true } : {}),
      ...(profile && profile.slideIn ? { slideIn: true } : {}),
    }),
  looseNavUseAccount: (payload) => ipcRenderer.invoke('loose-nav-use-account', payload || {}),
  looseNavSetDefaultProfile: (target) =>
    ipcRenderer.invoke('loose-nav-set-default-profile', {
      partition: target && target.partition ? String(target.partition) : '',
      chromeDirectory: target && target.chromeDirectory ? String(target.chromeDirectory) : '',
    }),
  looseNavReorderProfiles: (partitions) =>
    ipcRenderer.invoke(
      'loose-nav-reorder-profiles',
      Array.isArray(partitions) ? partitions.map(String) : [],
    ),
  looseNavSetRailShown: (keys) =>
    ipcRenderer.invoke('loose-nav-set-rail-shown', Array.isArray(keys) ? keys.map(String) : null),
  popupProfileRail: (payload) => ipcRenderer.invoke('profile-rail-popup', payload || {}),
  popupStripSearch: (payload) => ipcRenderer.invoke('strip-search-popup', payload || {}),
  onLooseNavState: (callback) => {
    ipcRenderer.on('loose-nav-state', (_event, payload) => callback(payload));
  },
  setUrlPromptOpen: (open) => ipcRenderer.invoke('url-prompt-open', open === true),
  openAddShortcut: () => ipcRenderer.invoke('chrome-open-add-shortcut'),
  openAppearance: () => ipcRenderer.invoke('chrome-open-appearance'),
  enterShortcutsEditMode: () => ipcRenderer.invoke('chrome-enter-shortcuts-edit-mode'),
  reorderShortcuts: (ids) =>
    ipcRenderer.invoke('reorder-shortcuts', Array.isArray(ids) ? ids.map(String) : []),
  deleteShortcut: (id) => ipcRenderer.invoke('delete-shortcut', id == null ? '' : String(id)),
  setStripDropInset: (px) => ipcRenderer.invoke('set-strip-drop-inset', Math.max(0, Math.round(Number(px) || 0))),
  collapseDockSidebar: () => ipcRenderer.invoke('collapse-sidebar'),
  closeApp: () => ipcRenderer.invoke('close-app'),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  notifyShellMenuDrawer: (open, editMode) =>
    ipcRenderer.invoke('shell-menu-drawer-state', {
      open: open === true,
      editMode: editMode === true,
    }),
  onMenuOverlayApply: (callback) => {
    ipcRenderer.on('menu-overlay-apply', (_event, open) => callback(open === true));
  },
  requestShortcutEditor: () => ipcRenderer.invoke('shell-request-shortcut-editor'),
  requestExitShortcutEditMode: () => ipcRenderer.invoke('chrome-request-exit-shortcut-edit-mode'),
  onShortcutsEditModeSync: (callback) => {
    ipcRenderer.on('shortcuts-edit-mode-sync', (_event, on) => callback(on === true));
  },
  onChrome: (callback) => {
    ipcRenderer.on('shell-chrome', (_event, payload) => callback(payload));
  },
  onShortcutsChanged: (callback) => {
    ipcRenderer.on('shortcuts-changed', () => callback());
  },
  onWindowMaximized: (callback) => {
    ipcRenderer.on('shell-window-maximized', (_event, maximized) => callback(maximized === true));
  },
  onTitleBadge: (callback) => {
    ipcRenderer.on('shell-title-badge', (_event, payload) => callback(payload));
  },
  getFocusModeState: () => ipcRenderer.invoke('focus-mode-get-state'),
  toggleFocusModeMember: (shortcutId) =>
    ipcRenderer.invoke('focus-mode-toggle-member', { shortcutId }),
  exitFocusMode: () => ipcRenderer.invoke('focus-mode-exit'),
  onFocusModeChanged: (callback) => {
    ipcRenderer.on('focus-mode-changed', (_event, state) => callback(state));
  },
  ingestDroppedFiles: (paths) => ipcRenderer.invoke('downloads-ingest-dropped-files', paths),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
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
