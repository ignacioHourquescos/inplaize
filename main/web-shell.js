'use strict';

const path = require('path');
const { app, BrowserWindow, BrowserView, session, screen } = require('electron');
const { webMapKey } = require('./web-map-key');
const { partitionFromSessionId } = require('./session-partition');
const {
  broadcastOpenWebWindowKeys,
  broadcastShortcutTitleBadge,
  setShellChromeWindow,
} = require('./dock-window-bridge');
const { loadShortcuts } = require('./shortcuts-store');
const { forceWindowForeground } = require('./window-focus');
const { lockWindowZoom } = require('./lock-window-zoom');
const { setEmbeddedPageBackground } = require('./embedded-page-background');
const { loadWebContentsUrl } = require('./load-web-url');
const { APP_NAME, appIconFile, brandWindow } = require('./app-identity');
const {
  navSnapshot,
  goBack,
  goForward,
  attachWindowHistoryNav,
  attachViewHistoryNav,
  attachPageHistoryNav,
} = require('./page-history-nav');

/** Altura de la franja superior (accesos + botones ventana). Debe coincidir con --ud-chrome-strip-h. */
const SHELL_CHROME_HEIGHT = 58;
/** Hueco bajo la franja mientras se arrastra un acceso hacia el tachito. */
let stripDropInset = 0;

function parseParenCount(title) {
  const m = String(title).match(/\((\d+)\)/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return n;
}

/** @type {Electron.BrowserWindow | null} */
let shellWin = null;

/** @type {Map<string, { view: Electron.BrowserView, shortcutId: string, name: string, icon: string }>} */
const tabs = new Map();

/** @type {string | null} */
let activeMapKey = null;

function appRoot() {
  try {
    return app.getAppPath();
  } catch {
    return path.join(__dirname, '..');
  }
}

function chromeLikeUserAgent() {
  const chrome = process.versions.chrome;
  if (process.platform === 'win32') {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
  }
  if (process.platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
  }
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
}

function isWhatsAppWeb(url) {
  try {
    return new URL(url).hostname === 'web.whatsapp.com';
  } catch {
    return false;
  }
}

/** @param {unknown} shortcut */
function workspaceChromeItem(shortcut) {
  const members = (Array.isArray(shortcut.members) ? shortcut.members : []).map((member) => ({
    id: String(member.id),
    type: member.type || 'web',
    name: (member.name && String(member.name)) || '',
    icon: iconFromShortcut(member),
    iconInverted: member.iconInverted === true,
    url: typeof member.url === 'string' ? member.url : '',
    sessionId: typeof member.sessionId === 'string' ? member.sessionId : '',
  }));
  const workspaceKey = `workspace:${shortcut.id}`;
  let isOpen = false;
  let isActive = false;
  try {
    const openShortcutApi = require('./open-shortcut');
    isOpen = openShortcutApi.getOpenWebWindowKeys().includes(workspaceKey);
    isActive = openShortcutApi.focusedWebMapKey() === workspaceKey;
  } catch {
    /* el estado abierto se pinta en el próximo refresh */
  }
  return {
    id: String(shortcut.id),
    type: 'workspace',
    name: (shortcut.name && String(shortcut.name)) || 'Workspace',
    icon: '',
    iconInverted: false,
    members,
    mapKey: workspaceKey,
    isOpen,
    isActive,
    isFocusMember: false,
  };
}

function iconFromShortcut(shortcut) {
  if (!shortcut || typeof shortcut !== 'object') return '';
  const icon = /** @type {{ icon?: string }} */ (shortcut).icon;
  return typeof icon === 'string' ? icon.trim() : '';
}

function syncKeysToDock() {
  broadcastOpenWebWindowKeys([...tabs.keys()], activeMapKey);
}

function buildChromePayload() {
  let focusState = { active: false, members: [] };
  try {
    focusState = require('./focus-mode').getState();
  } catch {
    /* noop */
  }
  const memberSet = new Set(focusState.members);
  const shortcuts = loadShortcuts();
  const items = shortcuts.map((s) => {
    const name = (s.name && String(s.name)) || '';
    const icon = iconFromShortcut(s);
    if (s.type === 'workspace') {
      return workspaceChromeItem(s);
    }
    if (s.type === 'web') {
      const mk = webMapKey(s);
      return {
        id: String(s.id),
        type: 'web',
        name,
        icon,
        iconInverted: s.iconInverted === true,
        mapKey: mk,
        isOpen: tabs.has(mk),
        isActive: mk === activeMapKey,
        isFocusMember: memberSet.has(mk),
      };
    }
    return {
      id: String(s.id),
      type: 'app',
      name,
      icon,
      iconInverted: s.iconInverted === true,
      mapKey: null,
      isOpen: false,
      isActive: false,
      isFocusMember: false,
    };
  });
  return { items, focusMode: focusState };
}

function broadcastChromeIfOpen() {
  if (!shellWin || shellWin.isDestroyed()) return;
  try {
    broadcastChromeToRenderer();
  } catch {
    /* noop */
  }
}

function activeShellWebContents() {
  if (!activeMapKey) return null;
  const tab = tabs.get(activeMapKey);
  if (!tab || !tab.view) return null;
  const wc = tab.view.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

function sendShellNav() {
  if (!shellWin || shellWin.isDestroyed()) return;
  try {
    shellWin.webContents.send('shell-nav', navSnapshot(activeShellWebContents()));
  } catch {
    /* noop */
  }
}

function navigateShell(dir) {
  const wc = activeShellWebContents();
  const ok = dir === 'back' ? goBack(wc) : goForward(wc);
  if (ok && wc && !wc.isDestroyed()) {
    try {
      wc.focus();
    } catch {
      /* noop */
    }
  }
  return ok;
}

function broadcastChromeToRenderer() {
  if (!shellWin || shellWin.isDestroyed()) return;
  shellWin.webContents.send('shell-chrome', buildChromePayload());
  sendShellNav();
}

let urlPromptOpen = false;

function setUrlPromptOpen(open) {
  urlPromptOpen = open === true;
  if (urlPromptOpen) detachAllBrowserViews();
  else attachActiveViewOnly();
}

function layoutActiveView() {
  if (urlPromptOpen) return;
  if (!shellWin || shellWin.isDestroyed() || !activeMapKey) return;
  const tab = tabs.get(activeMapKey);
  if (!tab) return;
  const [w, h] = shellWin.getContentSize();
  const top = SHELL_CHROME_HEIGHT + stripDropInset;
  tab.view.setBounds({
    x: 0,
    y: top,
    width: Math.max(0, w),
    height: Math.max(0, h - top),
  });
  try {
    require('./menu-overlay').raise(shellWin);
  } catch {
    /* el menú sigue usable aunque la vista de la página no esté */
  }
}

function detachAllBrowserViews() {
  if (!shellWin || shellWin.isDestroyed()) return;
  for (const { view } of tabs.values()) {
    try {
      shellWin.removeBrowserView(view);
    } catch {
      /* noop */
    }
  }
}

function attachActiveViewOnly() {
  detachAllBrowserViews();
  if (urlPromptOpen) return;
  if (!shellWin || shellWin.isDestroyed() || !activeMapKey) return;
  const tab = tabs.get(activeMapKey);
  if (!tab) return;
  try {
    shellWin.addBrowserView(tab.view);
  } catch {
    return;
  }
  layoutActiveView();
}

function destroyTabView(mapKey) {
  const tab = tabs.get(mapKey);
  if (!tab) return;
  try {
    if (shellWin && !shellWin.isDestroyed()) {
      shellWin.removeBrowserView(tab.view);
    }
  } catch {
    /* noop */
  }
  const wc = tab.view.webContents;
  try {
    if (wc && !wc.isDestroyed() && typeof wc.destroy === 'function') {
      wc.destroy();
    }
  } catch {
    /* noop */
  }
  broadcastShortcutTitleBadge(tab.shortcutId, null);
  tabs.delete(mapKey);
}

function noteShellSurface() {
  try {
    require('./open-shortcut').markShellAsLastFocusedSurface();
  } catch {
    /* noop */
  }
}

function ensureShellWindow() {
  if (typeof BrowserView !== 'function') {
    throw new Error('BrowserView no está disponible en esta versión de Electron');
  }
  if (shellWin && !shellWin.isDestroyed()) return shellWin;

  const root = appRoot();
  const wa = screen.getPrimaryDisplay().workArea;
  const useFramelessChrome = process.platform === 'win32' || process.platform === 'linux';

  shellWin = new BrowserWindow({
    x: wa.x,
    y: wa.y,
    width: wa.width,
    height: wa.height,
    show: false,
    title: APP_NAME,
    icon: appIconFile(),
    frame: !useFramelessChrome,
    backgroundColor: '#1e1e24',
    webPreferences: {
      preload: path.join(root, 'web-shell-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  function sendShellMaximizedState() {
    if (!shellWin || shellWin.isDestroyed()) return;
    try {
      shellWin.webContents.send('shell-window-maximized', shellWin.isMaximized());
    } catch {
      /* noop */
    }
  }

  brandWindow(shellWin);
  attachWindowHistoryNav(shellWin, activeShellWebContents);

  shellWin.on('maximize', sendShellMaximizedState);
  shellWin.on('unmaximize', sendShellMaximizedState);

  try {
    shellWin.removeMenu();
  } catch {
    try {
      shellWin.setMenu(null);
    } catch {
      /* noop */
    }
  }

  shellWin.on('focus', noteShellSurface);
  try {
    shellWin.webContents.on('focus', noteShellSurface);
  } catch {
    /* noop */
  }

  shellWin.on('resize', () => {
    layoutActiveView();
  });

  shellWin.on('closed', () => {
    setShellChromeWindow(null);
    const keys = [...tabs.keys()];
    for (const mk of keys) {
      destroyTabView(mk);
    }
    activeMapKey = null;
    shellWin = null;
    broadcastOpenWebWindowKeys([]);
  });

  setShellChromeWindow(shellWin);

  shellWin.loadFile(path.join(root, 'web-shell.html'));
  lockWindowZoom(shellWin.webContents);
  try {
    require('./strip-chrome-lock-inject').attachStripChromeLock(shellWin.webContents);
  } catch {
    /* noop */
  }

  shellWin.webContents.once('did-finish-load', () => {
    broadcastChromeToRenderer();
  });

  shellWin.once('ready-to-show', () => {
    if (shellWin && !shellWin.isDestroyed()) {
      shellWin.show();
      sendShellMaximizedState();
    }
  });

  return shellWin;
}

/**
 * @param {import('./shortcuts-store').Shortcut | Record<string, unknown>} shortcut
 */
async function openOrFocusTab(shortcut) {
  const {
    installWebNotificationPermissionHandlers,
    attachWebShortcutEmbeddedWebContents,
  } = require('./open-shortcut');

  const partition = partitionFromSessionId(shortcut.sessionId);
  const mapKey = webMapKey(shortcut);
  const focusOverride = (() => {
    try {
      return require('./focus-mode').getRuntimeOverride(mapKey);
    } catch {
      return null;
    }
  })();
  const desiredNotificationsMuted = focusOverride
    ? focusOverride.notificationsMuted
    : shortcut.notificationsMuted === true;
  const desiredAudioMuted = focusOverride
    ? focusOverride.audioMuted
    : !!shortcut.audioMuted;

  installWebNotificationPermissionHandlers(partition);

  if (isWhatsAppWeb(shortcut.url)) {
    session.fromPartition(partition).setUserAgent(chromeLikeUserAgent());
  }

  const crmJustLoaded = await require('./whatsapp-crm-extension').ensureCrmExtension(shortcut, partition);

  if (tabs.has(mapKey)) {
    const entry = tabs.get(mapKey);
    if (entry) {
      entry.name = shortcut.name || entry.name;
      entry.icon = iconFromShortcut(shortcut);
      const wc = entry.view.webContents;
      if (!wc.isDestroyed()) {
        wc.__usualDeskNotificationsMuted = desiredNotificationsMuted;
        wc.setAudioMuted(desiredAudioMuted);
        if (crmJustLoaded) wc.reload();
      }
    }
    activeMapKey = mapKey;
    const w = ensureShellWindow();
    attachActiveViewOnly();
    try {
      const wc = entry.view.webContents;
      if (!wc.isDestroyed()) {
        broadcastShortcutTitleBadge(shortcut.id, parseParenCount(wc.getTitle()));
      }
    } catch {
      /* noop */
    }
    broadcastChromeToRenderer();
    syncKeysToDock();
    forceWindowForeground(w);
    noteShellSurface();
    return;
  }

  const win = ensureShellWindow();
  const WEB_NOTIFICATION_FOCUS_PRELOAD = path.join(__dirname, 'web-notification-focus-preload.js');

  const view = new BrowserView({
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      partition,
      preload: WEB_NOTIFICATION_FOCUS_PRELOAD,
      /** Acceso en segundo plano: Chromium frena timers y animaciones para no gastar CPU. */
      backgroundThrottling: true,
    },
  });
  setEmbeddedPageBackground(view);

  const wc = view.webContents;
  wc.__usualDeskWebMapKey = mapKey;
  wc.__usualDeskNotificationsMuted = desiredNotificationsMuted;
  wc.on('focus', noteShellSurface);

  attachViewHistoryNav(view, win);
  attachPageHistoryNav(wc, win, {
    isActive: () => activeMapKey === mapKey,
    onChange: () => {
      if (activeMapKey === mapKey) sendShellNav();
    },
  });

  attachWebShortcutEmbeddedWebContents(wc, shortcut, mapKey);
  try {
    require('./session-router').attachLoginSessionOffer(wc, partition, () => shellWin);
  } catch {
    /* el login sigue mostrándose si el aviso de usuario no se pudo enganchar */
  }

  wc.setAudioMuted(desiredAudioMuted);

  tabs.set(mapKey, {
    view,
    shortcutId: String(shortcut.id || ''),
    name: shortcut.name || 'Web',
    icon: iconFromShortcut(shortcut),
  });
  activeMapKey = mapKey;

  attachActiveViewOnly();
  broadcastChromeToRenderer();
  syncKeysToDock();

  wc.once('did-finish-load', () => {
    if (!wc.isDestroyed()) wc.setAudioMuted(desiredAudioMuted);
  });

  await loadWebContentsUrl(wc, shortcut.url || 'about:blank');

  if (win && !win.isDestroyed()) {
    forceWindowForeground(win);
  }
  noteShellSurface();
}

function selectTabByMapKey(mapKey) {
  if (!mapKey || !tabs.has(mapKey)) return false;
  activeMapKey = mapKey;
  attachActiveViewOnly();
  broadcastChromeToRenderer();
  syncKeysToDock();
  if (shellWin && !shellWin.isDestroyed()) {
    forceWindowForeground(shellWin);
  }
  noteShellSurface();
  return true;
}

function closeTabByMapKey(mapKey) {
  if (!mapKey) return false;
  if (!tabs.has(mapKey)) {
    try {
      require('./open-shortcut').closeWebWindowByMapKey(mapKey);
    } catch {
      /* la carpeta puede vivir en otra ventana */
    }
    return false;
  }
  destroyTabView(mapKey);

  if (activeMapKey === mapKey) {
    activeMapKey = tabs.size ? [...tabs.keys()][0] : null;
  }

  if (tabs.size === 0) {
    if (shellWin && !shellWin.isDestroyed()) {
      shellWin.close();
    }
    shellWin = null;
    activeMapKey = null;
    syncKeysToDock();
    return true;
  }

  attachActiveViewOnly();
  broadcastChromeToRenderer();
  syncKeysToDock();
  return true;
}

function focusTabByMapKey(mapKey) {
  if (!mapKey || typeof mapKey !== 'string') return false;
  if (!tabs.has(mapKey)) return false;
  activeMapKey = mapKey;
  const w = ensureShellWindow();
  attachActiveViewOnly();
  broadcastChromeToRenderer();
  syncKeysToDock();
  if (w && !w.isDestroyed()) {
    forceWindowForeground(w);
  }
  noteShellSurface();
  return true;
}

function getOpenMapKeys() {
  return [...tabs.keys()];
}

/** @param {(wc: Electron.WebContents) => void} fn */
function forEachTabWebContents(fn) {
  for (const { view } of tabs.values()) {
    const wc = view.webContents;
    if (wc && !wc.isDestroyed()) fn(wc);
  }
}

function getWebContentsForMapKey(mapKey) {
  const tab = tabs.get(mapKey);
  if (!tab) return null;
  const wc = tab.view.webContents;
  return wc && !wc.isDestroyed() ? wc : null;
}

function setTabAudioMuted(mapKey, muted) {
  const tab = tabs.get(mapKey);
  if (!tab) return;
  const wc = tab.view.webContents;
  if (wc && !wc.isDestroyed()) wc.setAudioMuted(!!muted);
}

function setTabNotificationsMuted(mapKey, muted) {
  const tab = tabs.get(mapKey);
  if (!tab) return;
  const wc = tab.view.webContents;
  if (wc && !wc.isDestroyed()) wc.__usualDeskNotificationsMuted = !!muted;
}

/**
 * Con BrowserView, el foco suele estar en el webContents de la pestaña, no en la ventana;
 * entonces isFocused() del BrowserWindow da false y Ctrl+Alt+D no minimizaba de forma fiable.
 */
function shellWindowOrContentsHasFocus() {
  if (!shellWin || shellWin.isDestroyed()) return false;
  try {
    if (shellWin.isFocused()) return true;
  } catch {
    return false;
  }
  try {
    const top = shellWin.webContents;
    if (top && !top.isDestroyed() && top.isFocused()) return true;
  } catch {
    /* noop */
  }
  for (const { view } of tabs.values()) {
    try {
      const wc = view.webContents;
      if (wc && !wc.isDestroyed() && wc.isFocused()) return true;
    } catch {
      /* noop */
    }
  }
  return false;
}

/**
 * Solo para el atajo global: siempre restaura y trae el contenedor al frente (no minimiza).
 */
function raiseShellFromGlobalHotkey() {
  if (!shellWin || shellWin.isDestroyed()) {
    ensureShellWindow();
  }
  if (!shellWin || shellWin.isDestroyed()) return;

  if (shellWin.isMinimized()) {
    shellWin.restore();
  }

  forceWindowForeground(shellWin);
  broadcastChromeToRenderer();
}

/** Oculta el contenedor sin traerlo al frente (la home está al frente y el atajo esconde todo). */
function minimizeShellFromHotkey() {
  if (!shellWin || shellWin.isDestroyed()) return;
  try {
    if (!shellWin.isMinimized()) shellWin.minimize();
  } catch {
    /* noop */
  }
}

/** Panel lateral / botón: minimiza el shell si ya tiene el foco (pestaña o barra). */
function showOrToggleShellFromHotkey() {
  if (!shellWin || shellWin.isDestroyed()) {
    ensureShellWindow();
  }
  if (!shellWin || shellWin.isDestroyed()) return;

  if (shellWin.isMinimized()) {
    shellWin.restore();
  }

  const visible = shellWin.isVisible();
  const shellInUse = shellWindowOrContentsHasFocus();

  if (visible && !shellWin.isMinimized() && shellInUse) {
    shellWin.minimize();
    return;
  }

  forceWindowForeground(shellWin);
  broadcastChromeToRenderer();
}

function closeAndClearAll() {
  if (shellWin && !shellWin.isDestroyed()) {
    shellWin.close();
  }
  shellWin = null;
  tabs.clear();
  activeMapKey = null;
  broadcastOpenWebWindowKeys([]);
}

function registerShellIpc(ipcMain) {
  for (const ch of [
    'shell-get-chrome',
    'shell-activate-shortcut',
    'shell-close-tab',
    'shell-window-minimize',
    'shell-window-toggle-maximize',
    'shell-window-close',
    'shell-nav-back',
    'shell-nav-forward',
    'shell-nav-state',
  ]) {
    try {
      ipcMain.removeHandler(ch);
    } catch {
      /* noop */
    }
  }

  ipcMain.handle('shell-get-chrome', () => buildChromePayload());

  ipcMain.handle('shell-activate-shortcut', async (_event, id) => {
    if (id == null) return false;
    const list = loadShortcuts();
    const { findShortcutById } = require('./shortcuts-store');
    const s = findShortcutById(list, id);
    if (!s) return false;
    const { openShortcut } = require('./open-shortcut');
    await openShortcut(s);
    return true;
  });

  ipcMain.handle('shell-close-tab', (_event, mapKey) => closeTabByMapKey(String(mapKey || '')));

  ipcMain.handle('shell-window-minimize', () => {
    if (shellWin && !shellWin.isDestroyed()) shellWin.minimize();
    return true;
  });

  ipcMain.handle('shell-window-toggle-maximize', () => {
    if (!shellWin || shellWin.isDestroyed()) return false;
    if (shellWin.isMaximized()) shellWin.unmaximize();
    else shellWin.maximize();
    return shellWin.isMaximized();
  });

  ipcMain.handle('shell-window-close', () => {
    if (shellWin && !shellWin.isDestroyed()) shellWin.close();
    return true;
  });

  ipcMain.handle('shell-menu-drawer-state', (event, payload) => {
    const { BrowserWindow } = require('electron');
    const host = BrowserWindow.fromWebContents(event.sender);
    const open = payload === true || !!(payload && payload.open === true);
    const editMode = !!(payload && payload.editMode === true);
    if (host && !host.isDestroyed()) {
      require('./menu-overlay').setOpen(host, open, { editMode, source: 'host' });
    }
    return true;
  });

  ipcMain.handle('shell-nav-back', () => navigateShell('back'));
  ipcMain.handle('shell-nav-forward', () => navigateShell('forward'));
  ipcMain.handle('shell-nav-state', () => navSnapshot(activeShellWebContents()));
}

/** Id del acceso web de la pestaña activa en el contenedor shell (para abrir el editor en el dock). */
function getActiveShortcutId() {
  if (!activeMapKey) return null;
  const tab = tabs.get(activeMapKey);
  return tab && tab.shortcutId ? String(tab.shortcutId) : null;
}

function getShellWindow() {
  return shellWin && !shellWin.isDestroyed() ? shellWin : null;
}

/** Baja la página para que el tachito, dibujado en el HTML, no quede tapado. */
function setStripDropInset(px) {
  const next = Math.max(0, Math.round(Number(px) || 0));
  if (next === stripDropInset) return;
  stripDropInset = next;
  layoutActiveView();
}

module.exports = {
  openOrFocusTab,
  focusTabByMapKey,
  getOpenMapKeys,
  forEachTabWebContents,
  getWebContentsForMapKey,
  setTabAudioMuted,
  setTabNotificationsMuted,
  closeAndClearAll,
  registerShellIpc,
  showOrToggleShellFromHotkey,
  minimizeShellFromHotkey,
  shellWindowOrContentsHasFocus,
  raiseShellFromGlobalHotkey,
  broadcastChromeIfOpen,
  closeTabByMapKey,
  getActiveShortcutId,
  getShellWindow,
  setUrlPromptOpen,
  setStripDropInset,
};
