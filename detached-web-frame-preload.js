const { contextBridge, ipcRenderer, webUtils } = require('electron');

// El sandbox del preload no resuelve require relativo. Misma lógica que tab-chrome-preload.js.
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

contextBridge.exposeInMainWorld('usualDeskDetached', {
  frameAction: (action, arg) => ipcRenderer.invoke('detached-frame-action', action, arg ?? null),
  goBack: () => ipcRenderer.invoke('detached-frame-action', 'nav-back'),
  goForward: () => ipcRenderer.invoke('detached-frame-action', 'nav-forward'),
  getNavState: () => ipcRenderer.invoke('detached-frame-action', 'nav-state'),
  onNavState: (cb) => {
    ipcRenderer.on('detached-nav', (_e, state) => cb(state));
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
  openAddShortcutForPage: (page) => ipcRenderer.invoke('chrome-open-add-shortcut-for-page', page || {}),
  pinTabAsShortcut: (page) => ipcRenderer.invoke('pin-tab-as-shortcut', page || {}),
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
    ipcRenderer.invoke('detached-frame-action', 'menu-drawer', {
      open: open === true,
      editMode: editMode === true,
    }),
  onMenuOverlayApply: (callback) => {
    ipcRenderer.on('menu-overlay-apply', (_event, open) => callback(open === true));
  },
  requestShortcutEditor: () => ipcRenderer.invoke('detached-request-shortcut-editor'),
  requestExitShortcutEditMode: () => ipcRenderer.invoke('chrome-request-exit-shortcut-edit-mode'),
  onShortcutsEditModeSync: (cb) => {
    ipcRenderer.on('shortcuts-edit-mode-sync', (_e, on) => cb(on === true));
  },
  onChrome: (cb) => {
    ipcRenderer.on('detached-chrome', (_e, payload) => cb(payload));
  },
  openPageMenu: (x, y) => ipcRenderer.invoke('detached-frame-action', 'page-menu', { x, y }),
  findInPage: (text, opts) =>
    ipcRenderer.invoke('detached-frame-action', 'find', {
      text: String(text || ''),
      forward: !(opts && opts.forward === false),
      newSearch: !!(opts && opts.newSearch === true),
    }),
  stopFindInPage: () => ipcRenderer.invoke('detached-frame-action', 'find-stop'),
  onPageCommand: (cb) => {
    ipcRenderer.on('detached-page-command', (_e, msg) => cb(msg));
  },
  onTabs: (cb) => {
    ipcRenderer.on('detached-tabs', (_e, payload) => cb(payload));
  },
  onFocusSearchBar: (cb) => {
    ipcRenderer.on('focus-search-bar', () => cb());
  },
  onUrlBarHidden: (cb) => {
    ipcRenderer.on('detached-url-bar', (_e, hidden) => cb(hidden === true));
  },
  onTitleBadge: (cb) => {
    ipcRenderer.on('detached-title-badge', (_e, payload) => cb(payload));
  },
  onWindowMaximized: (cb) => {
    ipcRenderer.on('detached-window-maximized', (_e, maximized) => cb(maximized === true));
  },
  onShortcutsChanged: (cb) => {
    ipcRenderer.on('shortcuts-changed', () => cb());
  },
  getFocusModeState: () => ipcRenderer.invoke('focus-mode-get-state'),
  toggleFocusModeMember: (shortcutId) =>
    ipcRenderer.invoke('focus-mode-toggle-member', { shortcutId }),
  exitFocusMode: () => ipcRenderer.invoke('focus-mode-exit'),
  onFocusModeChanged: (cb) => {
    ipcRenderer.on('focus-mode-changed', (_event, state) => cb(state));
  },
  framelessChrome: process.platform === 'win32' || process.platform === 'linux',
  getAppSettings: () => ipcRenderer.invoke('get-app-settings'),
  onAppSettingsChanged: (callback) => {
    ipcRenderer.on('app-settings-changed', (_event, settings) => callback(settings));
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
