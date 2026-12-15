'use strict';



const fs = require('fs');
const path = require('path');
const { ipcMain, BrowserWindow, dialog, app, shell, webContents } = require('electron');

const {

  loadShortcuts,

  saveShortcuts,

  broadcastShortcutsChanged,

  pushUndoBeforeChange,

  walkShortcuts,

  findShortcutById,

} = require('./shortcuts-store');

const {
  loadStickyNotes,
  saveStickyNotes,
  broadcastStickyNotesChanged,
} = require('./sticky-notes-store');

const {
  loadTodos,
  saveTodos,
  broadcastTodosChanged,
} = require('./todos-store');

const { loadAppSettings, saveAppSettings } = require('./app-settings-store');
const { acceleratorFromHotkey } = require('./hotkey-accelerator');
const { reregisterDockGlobalShortcut } = require('./global-hotkey');

const { getAppVersionPayload } = require('./app-version');
const analytics = require('./analytics');
const { describeShortcut } = require('./usage-snapshot');

const {
  openShortcut,
  openPastedUrl,
  getOpenWebWindowKeys,
  setWebShortcutAudioMuted,
  setWebShortcutNotificationsMuted,
  focusWebWindowByMapKey,
  focusWebWindowFromNotification,
  refreshWebNotificationPatches,
  focusLastWebWindowFromHotkey,
  minimizeAllWebWindows,
  closeWebWindowByMapKey,
  markHomeAsLastFocusedSurface,
  lastFocusedSurfaceIsHome,
  pinWebSurface,
  focusedWebMapKey,
} = require('./open-shortcut');
const { webMapKey } = require('./web-map-key');
const focusMode = require('./focus-mode');
const { applyDockWindowBounds } = require('./window-bounds');
const { syncDockSwitcherPresence } = require('./dock-window');
const { raiseAlwaysOnTopWindow, showAppMessageBox } = require('./window-focus');
const { registerShellIpc } = require('./web-shell');
const { registerDetachedFrameIpc } = require('./detached-web-frame');
const {
  registerLooseNavIpc,
  configureHooks: configureLooseNavHooks,
} = require('./loose-nav-window');
const browserImport = require('./browser-import');
const profileImport = require('./profile-import');
const historyStore = require('./history-store');
const bookmarksStore = require('./bookmarks-store');
const passwordsStore = require('./passwords-store');


/**

 * @param {{ mainWindow: BrowserWindow | null, isExpanded: boolean }} state

 */

const IPC_CHANNELS = [

  'collapse-sidebar',

  'expand-sidebar',

  'set-ignore-mouse',

  'get-shortcuts',

  'save-shortcuts',

  'reorder-shortcuts',

  'delete-shortcut',

  'set-strip-drop-inset',

  'pick-app-or-shortcut',

  'open-shortcut',

  'open-pasted-url',

  'url-prompt-open',

  'url-prompt-show',

  'app-browser-open',

  'close-app',

  'get-user-data-path',

  'get-app-version',

  'open-user-data-folder',

  'list-builtin-icons',

  'fetch-web-favicon',

  'get-app-settings',

  'set-app-settings',

  'get-open-web-window-keys',

  'set-web-shortcut-muted',

  'set-web-shortcut-notifications-muted',

  'save-web-notification-dump',

  'focus-web-window-by-map-key',

  'dismiss-dock-in-app-notification',

  'shell-get-chrome',

  'shell-activate-shortcut',

  'shell-close-tab',

  'shell-window-minimize',

  'shell-window-toggle-maximize',

  'shell-window-close',

  'shell-nav-back',

  'shell-nav-forward',

  'shell-nav-state',

  'shell-menu-drawer-state',

  'menu-overlay-ready',

  'menu-overlay-set-open',

  'menu-overlay-hide',

  'shell-request-shortcut-editor',

  'detached-request-shortcut-editor',

  'peek-suggested-shortcut-editor-target',

  'notify-shortcuts-edit-mode',

  'chrome-request-exit-shortcut-edit-mode',

  'chrome-open-add-shortcut',

  'pin-tab-as-shortcut',

  'chrome-open-appearance',

  'chrome-enter-shortcuts-edit-mode',

  'dock-window-minimize',

  'dock-window-toggle-maximize',

  'dock-open-welcome-home',

  'detached-frame-action',

  'loose-nav-open',

  'loose-nav-close',

  'loose-nav-select-tab',

  'loose-nav-close-tab',

  'loose-nav-new-tab',

  'loose-nav-navigate',

  'loose-nav-back',

  'loose-nav-forward',

  'loose-nav-reload',

  'loose-nav-open-external',

  'loose-nav-get-state',

  'loose-nav-set-viewport-bounds',

  'loose-nav-pick-profile',

  'loose-nav-use-account',

  'focus-mode-toggle-member',

  'focus-mode-exit',

  'focus-mode-get-state',

  'close-web-window-by-map-key',

  'browser-import-list-profiles',

  'browser-import-run',

  'history-suggest',

  'history-record',

  'history-list',

  'history-remove',

  'history-clear',

  'bookmarks-list',

  'bookmarks-add',

  'bookmarks-remove',

  'bookmarks-has',

  'passwords-for-host',

  'passwords-save',

  'passwords-list',

  'passwords-remove',

  'get-sticky-notes',

  'save-sticky-notes',

  'get-todos',

  'save-todos',

  'hold-dock-blur',

  'export-document-pdf',

  'gesture-coach-close',

  'set-onboarding-active',

  'set-onboarding-hotkey-trial',

  'onboarding-move-cursor',

  'consume-onboarding-launch',

  'onboarding-previous-shortcuts',

  'downloads-get-history',

  'downloads-open-file',

  'downloads-mark-opened',

  'downloads-show-in-folder',

  'downloads-remove',

  'downloads-clear',

  'downloads-cancel',

  'downloads-save-image-edit',

  'magic-transform',

];



function trackCountChange(before, after, addedEvent, removedEvent) {
  if (after > before && addedEvent) analytics.track(addedEvent);
  else if (after < before && removedEvent) analytics.track(removedEvent);
}

function pinTabTitle(raw, url) {
  const title = String(raw || '').trim();
  if (title && !/^(pestaña|cargando…|cargando\.\.\.|web)$/i.test(title)) return title.slice(0, 60);
  try {
    return new URL(url).hostname.replace(/^www\./i, '').slice(0, 60) || 'Web';
  } catch {
    return 'Web';
  }
}

function pinUniqueName(list, base) {
  const name = (base || 'Web').trim().slice(0, 60) || 'Web';
  let candidate = name;
  let i = 2;
  const taken = (value) => list.some(
    (item) => String((item && item.name) || '').trim().toLowerCase() === value.toLowerCase(),
  );
  while (taken(candidate)) {
    const suffix = ` (${i})`;
    candidate = `${name.slice(0, Math.max(1, 60 - suffix.length))}${suffix}`;
    i += 1;
  }
  return candidate;
}

function pinSessionsMatch(pinSession, shortcutSession) {
  const { sanitizeSessionId } = require('./session-partition');
  const a = sanitizeSessionId(pinSession);
  const b = sanitizeSessionId(shortcutSession);
  if (a === b) return true;
  const blank = (value) => !value || value === 'dock-default';
  return blank(a) && blank(b);
}

function isGoogleHomepageHost(host) {
  return /^google\.[a-z]{2,}(?:\.[a-z]{2})?$/.test(String(host || '').replace(/^www\./, ''));
}

function googleSurfacePath(pathname) {
  const path = String(pathname || '').replace(/\/+$/, '').toLowerCase() || '/';
  return path === '/webhp' ? '/' : path;
}

function isGoogleSearchPath(pathname) {
  const path = googleSurfacePath(pathname);
  return path === '/search' || path.startsWith('/search/');
}

function pinUrlsMatch(liveUrl, savedUrl, normalizeUrlKey) {
  const live = normalizeUrlKey(liveUrl);
  const saved = normalizeUrlKey(savedUrl);
  if (!live || !saved) return false;
  if (live === saved) return true;
  try {
    const a = new URL(live);
    const b = new URL(saved);
    const hostA = a.hostname.replace(/^www\./, '');
    const hostB = b.hostname.replace(/^www\./, '');
    if (hostA === hostB && isGoogleHomepageHost(hostA)) {
      const pathA = googleSurfacePath(a.pathname);
      const pathB = googleSurfacePath(b.pathname);
      if (isGoogleSearchPath(a.pathname) || isGoogleSearchPath(b.pathname)) return false;
      if (pathA !== pathB && (pathA === '/' || pathB === '/')) return false;
    }
  } catch {
    /* sigue la comparación de texto */
  }
  if (live.startsWith(`${saved}/`) || saved.startsWith(`${live}/`)) return true;
  try {
    const a = new URL(live);
    const b = new URL(saved);
    const hostA = a.hostname.replace(/^www\./, '');
    const hostB = b.hostname.replace(/^www\./, '');
    if (hostA !== hostB) return false;
    const pathA = a.pathname.replace(/\/+$/, '') || '/';
    const pathB = b.pathname.replace(/\/+$/, '') || '/';
    return pathA === pathB || pathA.startsWith(`${pathB}/`) || pathB.startsWith(`${pathA}/`);
  } catch {
    return false;
  }
}

/** Icono automático (favicon). Un emoji o un archivo elegido a mano no se pisa. */
function autoSiteIcon(icon) {
  const value = String(icon || '').trim();
  if (!value) return true;
  if (value.startsWith('data:image/')) return true;
  return /^https?:\/\//i.test(value);
}

function resolvePinFavicon(id, url, hint, replace) {
  Promise.resolve()
    .then(async () => {
      const { resolveWebFavicon } = require('./web-favicon');
      const dataUrl = await resolveWebFavicon(url, hint);
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return;
      const next = loadShortcuts();
      const item = findShortcutById(next, id);
      if (!item) return;
      if (item.icon && !replace) return;
      if (item.icon === dataUrl) return;
      if (replace && item.icon) pushUndoBeforeChange();
      item.icon = dataUrl;
      saveShortcuts(next);
      broadcastShortcutsChanged();
    })
    .catch(() => {});
}

function findMatchingPinnedPage(list, url, sessionId) {
  const { normalizeUrlKey } = require('./web-map-key');
  return walkShortcuts(list, (item) => (
    item.type === 'web'
    && pinSessionsMatch(sessionId, item.sessionId)
    && pinUrlsMatch(url, item.url, normalizeUrlKey)
  ));
}

function detachShortcut(list, id) {
  const key = String(id || '');
  if (!key) return null;
  const top = list.findIndex((item) => item && String(item.id) === key);
  if (top >= 0) return list.splice(top, 1)[0];
  for (const item of list) {
    if (!item || item.type !== 'workspace' || !Array.isArray(item.members)) continue;
    const index = item.members.findIndex((member) => member && String(member.id) === key);
    if (index >= 0) return item.members.splice(index, 1)[0];
  }
  return null;
}

/**
 * Soltar sobre un icono: las dos piezas pasan a un workspace (carpeta).
 * Si el destino ya es un workspace, la página entra ahí.
 * No muta `list` cuando no hay nada que agrupar.
 */
function stackPageOnto(list, targetId, pageEntry) {
  const target = list.find((item) => item && String(item.id) === String(targetId));
  if (!target || !pageEntry) return null;
  const existing = findMatchingPinnedPage(list, pageEntry.url, pageEntry.sessionId);
  if (existing && String(existing.id) === String(target.id)) {
    return { ok: false, reason: 'exists', id: String(target.id) };
  }
  const incoming = existing
    ? JSON.parse(JSON.stringify(existing))
    : pageEntry;

  if (target.type === 'workspace') {
    const members = Array.isArray(target.members) ? target.members : [];
    if (members.some((member) => member && String(member.id) === String(incoming.id))) {
      return { ok: false, reason: 'exists', id: String(target.id) };
    }
    if (existing) detachShortcut(list, existing.id);
    const live = list.find((item) => item && String(item.id) === String(target.id));
    if (!live) return null;
    live.members = [...(Array.isArray(live.members) ? live.members : []), incoming];
    unwrapThinWorkspaces(list);
    return { ok: true, id: String(live.id), createdPage: !existing };
  }

  const targetIndex = list.findIndex((item) => item && String(item.id) === String(target.id));
  const targetCopy = JSON.parse(JSON.stringify(target));
  detachShortcut(list, target.id);
  if (existing) detachShortcut(list, existing.id);
  const names = [];
  walkShortcuts(list, (item) => {
    names.push(item);
    return false;
  });
  const workspace = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    type: 'workspace',
    name: pinUniqueName(names, 'Workspace'),
    members: [targetCopy, incoming],
  };
  list.splice(Math.max(0, Math.min(list.length, targetIndex)), 0, workspace);
  unwrapThinWorkspaces(list);
  const placed = list.find((item) => item && item.type === 'workspace' && String(item.id) === workspace.id);
  return { ok: true, id: placed ? placed.id : workspace.id, createdPage: !existing };
}

function unwrapThinWorkspaces(list) {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const item = list[i];
    if (!item || item.type !== 'workspace' || !Array.isArray(item.members)) continue;
    if (item.members.length === 1) list.splice(i, 1, item.members[0]);
    else if (!item.members.length) list.splice(i, 1);
  }
}

/** Notas ya contadas como editadas en esta sesión: el renderer guarda en cada tecla. */
const editedNoteIds = new Set();

/**
 * Al arrugar, la nota pasa a `crumpled`; al restaurarla vuelve como nota nueva
 * (otro id), así que se empareja por cantidad y no por id.
 */
function trackStickyNoteChanges(before, after) {
  const beforeNotes = new Map(before.notes.map((n) => [n.id, n]));
  const afterNoteIds = new Set(after.notes.map((n) => n.id));
  const beforeCrumpledIds = new Set(before.crumpled.map((c) => c.id));
  const afterCrumpledIds = new Set(after.crumpled.map((c) => c.id));

  let restorable = before.crumpled.filter((c) => !afterCrumpledIds.has(c.id)).length;
  let crumpledNew = after.crumpled.filter((c) => !beforeCrumpledIds.has(c.id)).length;

  for (const note of after.notes) {
    const prev = beforeNotes.get(note.id);
    if (!prev) {
      if (restorable > 0) {
        restorable -= 1;
        analytics.track('sticky_note_restored');
      } else {
        analytics.track('sticky_note_created');
      }
    } else if (prev.text !== note.text && note.text.trim() && !editedNoteIds.has(note.id)) {
      editedNoteIds.add(note.id);
      analytics.track('sticky_note_edited');
    }
  }
  for (const note of before.notes) {
    if (afterNoteIds.has(note.id)) continue;
    if (crumpledNew > 0) {
      crumpledNew -= 1;
      analytics.track('sticky_note_crumpled');
    } else {
      analytics.track('sticky_note_deleted');
    }
  }
}

function countTodoBlocks(payload) {
  const pages = payload && Array.isArray(payload.pages) && payload.pages.length
    ? payload.pages
    : [{ columns: payload && payload.columns }];
  let n = 0;
  for (const page of pages) {
    const columns = page && Array.isArray(page.columns) ? page.columns : [];
    for (const col of columns) {
      const blocks = col && Array.isArray(col.blocks) ? col.blocks : [];
      for (const b of blocks) if (b && b.type === 'todo') n += 1;
    }
  }
  return n;
}

function registerIpcHandlers(state) {

  /** IDs activos de avisos in-app; mientras exista alguno, el dock ocupa toda la pantalla. */
  const activeDockNotificationIds = new Set();

  function syncDockBoundsForInAppNotifications() {

    const dock = state.mainWindow;

    if (!dock || dock.isDestroyed()) return;

    if (state.isExpanded) return;

    const hasToasts = activeDockNotificationIds.size > 0;

    applyDockWindowBounds(dock, hasToasts);

    // Con avisos visibles debemos capturar el clic aunque la app esté en segundo plano.
    dock.setIgnoreMouseEvents(!hasToasts, hasToasts ? undefined : { forward: true });

  }

  for (const ch of IPC_CHANNELS) {

    try {

      ipcMain.removeHandler(ch);

    } catch {

      /* no registrado */

    }

  }

  registerShellIpc(ipcMain);
  registerDetachedFrameIpc();
  registerLooseNavIpc();
  require('./menu-overlay').registerMenuOverlayIpc();

  function expandDockSidebar() {
    const dock = state.mainWindow;
    if (!dock || dock.isDestroyed()) return;
    state.reopenHomeOnFocus = false;
    // El foco viene de la ventana web: un blur espurio cerraría el panel al toque.
    state.dockBlurIgnoreUntil = Date.now() + 500;
    if (state.isExpanded) {
      dock.webContents.send('sidebar-state', true);
      raiseAlwaysOnTopWindow(dock);
      return;
    }
    state.isExpanded = true;
    syncDockSwitcherPresence(dock, true);
    analytics.track('home_viewed');
    applyDockWindowBounds(dock, true);
    try {
      dock.setIgnoreMouseEvents(false);
    } catch {
      /* noop */
    }
    dock.webContents.send('sidebar-state', true);
    raiseAlwaysOnTopWindow(dock);
  }

  state.expandDock = expandDockSidebar;

  function collapseDockSidebar() {
    state.isExpanded = false;

    const dock = state.mainWindow;

    if (dock && !dock.isDestroyed()) {
      syncDockSwitcherPresence(dock, false);

      applyDockWindowBounds(dock, false);

      dock.setIgnoreMouseEvents(true, { forward: true });

      dock.webContents.send('sidebar-state', false);
    }
  }

  /**
   * Expande el dock y pide al renderer activar modo edición (y opcionalmente abrir un acceso).
   * @param {string | null | undefined} shortcutId
   */
  function openShortcutEditorOnDock(shortcutId) {
    expandDockSidebar();
    const dock = state.mainWindow;
    if (!dock || dock.isDestroyed()) return;
    const sid =
      shortcutId != null && String(shortcutId).trim() !== '' ? String(shortcutId).trim() : '';
    dock.webContents.send('open-shortcut-editor', { shortcutId: sid });
  }

  /**
   * Sincroniza el interruptor "modo edición" en ventanas chrome (shell / detached).
   * @param {boolean} on
   */
  function broadcastShortcutsEditModeToChromeHosts(on) {
    const v = on === true;
    let menuOverlay = null;
    try {
      menuOverlay = require('./menu-overlay');
    } catch {
      menuOverlay = null;
    }
    try {
      const ws = require('./web-shell');
      const sw = ws.getShellWindow && ws.getShellWindow();
      if (sw && !sw.isDestroyed()) {
        sw.webContents.send('shortcuts-edit-mode-sync', v);
        if (menuOverlay) menuOverlay.setEditMode(sw, v);
      }
    } catch {
      /* noop */
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win || win.isDestroyed() || !win.__usualDeskDetachedChromeHost) continue;
      try {
        win.webContents.send('shortcuts-edit-mode-sync', v);
        if (menuOverlay) menuOverlay.setEditMode(win, v);
      } catch {
        /* noop */
      }
    }
  }

  try {
    configureLooseNavHooks({
      expandDock: () => expandDockSidebar(),
      collapseDock: () => collapseDockSidebar(),
    });
  } catch {
    /* noop */
  }

  ipcMain.removeAllListeners('web-window-notification-click');

  ipcMain.on('web-window-notification-click', (event) => {

    collapseDockSidebar();

    const win = BrowserWindow.fromWebContents(event.sender);

    if (!win || win.isDestroyed()) return;

    if (win.isMinimized()) win.restore();

    if (win.isFullScreen()) win.setFullScreen(false);

    if (!win.__usualDeskTransparentChrome && !win.isMaximized()) win.maximize();

    win.show();

    win.focus();

  });

  ipcMain.removeAllListeners('in-app-notification-show');

  ipcMain.on('in-app-notification-show', (event, payload) => {

    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed() && win.__usualDeskNotificationsMuted === true) return;

    const dock = state.mainWindow;

    if (!dock || dock.isDestroyed()) return;

    const p = payload && typeof payload === 'object' ? payload : {};

    const id = p.id == null ? '' : String(p.id);

    if (id) activeDockNotificationIds.add(id);

    syncDockBoundsForInAppNotifications();

    const webMapKey = win && !win.isDestroyed() ? win.__usualDeskWebMapKey : '';

    const sourceName = win && !win.isDestroyed() ? win.__usualDeskShortcutLabel || 'Web' : 'Web';

    dock.webContents.send('dock-in-app-notification', {

      id: p.id,

      title: p.title != null ? String(p.title) : '',

      body: p.body != null ? String(p.body) : '',

      icon: p.icon != null ? String(p.icon) : '',

      image: p.image != null ? String(p.image) : '',

      tag: p.tag != null ? String(p.tag) : '',

      data: p.data ?? null,

      silent: !!p.silent,

      requireInteraction: !!p.requireInteraction,

      webMapKey: webMapKey || '',

      sourceName,

    });

  });

  ipcMain.removeAllListeners('in-app-notification-dismiss');

  ipcMain.on('in-app-notification-dismiss', (_event, id) => {

    const dock = state.mainWindow;

    if (!dock || dock.isDestroyed()) return;

    const k = id == null ? '' : String(id);

    if (k) activeDockNotificationIds.delete(k);

    syncDockBoundsForInAppNotifications();

    dock.webContents.send('dock-in-app-notification-dismiss', id);

  });



  /**
   * Ciclos de abrir y volver a cerrar con el atajo antes de explicar cómo
   * apagar una ventana y cómo dejarla en foco. El popup sale al traer la app
   * al frente, no en el momento en que el usuario acaba de esconderla.
   */
  const GESTURE_COACH_CYCLES = 10;

  function hotkeyUseShouldCount() {
    if (state.onboardingActive || state.gestureCoachOpen) return false;
    const settings = loadAppSettings();
    if (settings.gestureCoachShown) return false;
    if (settings.onboardingCompleted) return true;
    try {
      const list = loadShortcuts();
      return Array.isArray(list) && list.length > 0;
    } catch {
      return false;
    }
  }

  /** La ventana del dock tiene que cubrir la pantalla para que el popup se lea. */
  function holdGestureCoachSurface() {
    const dock = state.mainWindow;
    if (!dock || dock.isDestroyed()) return;
    applyDockWindowBounds(dock, true);
    try {
      dock.setIgnoreMouseEvents(false);
    } catch {
      /* noop */
    }
  }

  function releaseGestureCoachSurface() {
    state.gestureCoachOpen = false;
    const dock = state.mainWindow;
    if (!dock || dock.isDestroyed()) return;
    applyDockWindowBounds(dock, state.isExpanded === true);
    try {
      if (state.isExpanded) dock.setIgnoreMouseEvents(false);
      else dock.setIgnoreMouseEvents(true, { forward: true });
    } catch {
      /* noop */
    }
  }

  function presentGestureCoach() {
    if (state.gestureCoachOpen) return;
    const settings = loadAppSettings();
    if (settings.gestureCoachShown) return;
    if ((Number(settings.hotkeyToggleCount) || 0) < GESTURE_COACH_CYCLES) return;
    const dock = state.mainWindow;
    if (!dock || dock.isDestroyed()) return;
    state.gestureCoachOpen = true;
    holdGestureCoachSurface();
    try {
      raiseAlwaysOnTopWindow(dock);
    } catch {
      /* noop */
    }
    const send = () => {
      if (!state.gestureCoachOpen) return;
      const live = state.mainWindow;
      if (!live || live.isDestroyed()) return;
      try {
        live.webContents.send('gesture-coach-show');
      } catch {
        /* noop */
      }
    };
    send();
    setTimeout(send, 600);
  }

  function recordHotkeyToggle(revealed) {
    if (state.gestureCoachOpen) {
      holdGestureCoachSurface();
      return;
    }
    if (!hotkeyUseShouldCount()) return;
    const settings = loadAppSettings();
    let cycles = Math.floor(Number(settings.hotkeyToggleCount) || 0);
    let awaitingHide = settings.hotkeyCoachAwaitingHide === true;
    if (revealed) {
      awaitingHide = true;
    } else if (awaitingHide) {
      awaitingHide = false;
      cycles += 1;
    }
    saveAppSettings({
      hotkeyToggleCount: cycles,
      hotkeyCoachAwaitingHide: awaitingHide,
    });
    if (revealed && cycles >= GESTURE_COACH_CYCLES) presentGestureCoach();
  }

  /**
   * Atajo global (Ctrl+Alt+D o el que haya elegido).
   * La home cuenta como una ventana: si está al frente, se oculta igual que el mail.
   * Si no hay nada de inplaize al frente, vuelve la última superficie (home o ventana web).
   * `front` es la foto tomada al pulsar, antes de que el foco se mueva.
   * Sin ventanas, abre o cierra el panel.
   * @param {{ kind: 'web', mapKey: string } | { kind: 'home' } | null} [front]
   */
  function raiseAppFromGlobalHotkey(front) {
    // Durante el onboarding el atajo no abre ni esconde inplaize: si no, el
    // panel se va y no se puede seguir el tour. En el paso del atajo solo
    // avisamos para contar la prueba.
    if (state.onboardingActive || state.onboardingHotkeyTrial) {
      if (state.onboardingHotkeyTrial) {
        const dock = state.mainWindow;
        if (dock && !dock.isDestroyed()) dock.webContents.send('onboarding-hotkey-press');
      }
      return;
    }

    let revealed = false;
    /** Qué quedó al frente al mostrar: 'home' o 'web'. */
    let surface = '';

    const dockWin = state.mainWindow;
    if (!dockWin || dockWin.isDestroyed()) return;

    const rememberedWebKey = front && front.kind === 'web' && typeof front.mapKey === 'string' ? front.mapKey : '';
    const webKey = rememberedWebKey || focusedWebMapKey() || '';
    const homeShowing = state.isExpanded === true;
    const homeInFront = !webKey && (homeShowing || (front && front.kind === 'home'));
    if (webKey || homeInFront) {
      // Se guarda la ventana en la que el usuario está parado, no la que reciba el foco al ocultar.
      if (webKey) pinWebSurface(webKey, { holdMs: 700 });
      else markHomeAsLastFocusedSurface({ holdMs: 700 });
      state.reopenHomeOnFocus = false;
      state.suppressHomeReopenUntil = Date.now() + 700;
      minimizeAllWebWindows();
      if (homeShowing) collapseDockSidebar();
    } else if (lastFocusedSurfaceIsHome()) {
      state.reopenHomeOnFocus = false;
      expandDockSidebar();
      revealed = true;
      surface = 'home';
    } else {
      state.reopenHomeOnFocus = false;
      state.suppressHomeReopenUntil = Date.now() + 700;
      if (state.isExpanded) collapseDockSidebar();
      const focusedWeb = focusLastWebWindowFromHotkey();
      if (focusedWeb) {
        revealed = true;
        surface = 'web';
      } else {
        state.isExpanded = !state.isExpanded;
        syncDockSwitcherPresence(dockWin, state.isExpanded);
        applyDockWindowBounds(dockWin, state.isExpanded);
        try {
          if (state.isExpanded) {
            dockWin.setIgnoreMouseEvents(false);
          } else {
            dockWin.setIgnoreMouseEvents(true, { forward: true });
          }
        } catch {
          /* noop */
        }
        dockWin.webContents.send('sidebar-state', state.isExpanded);
        if (state.isExpanded) {
          state.dockBlurIgnoreUntil = Date.now() + 500;
          raiseAlwaysOnTopWindow(dockWin);
        }
        revealed = state.isExpanded === true;
        if (revealed) surface = 'home';
      }
    }

    analytics.track('hotkey_used', revealed
      ? { result: 'shown', surface: surface || 'unknown' }
      : { result: 'hidden' });

    if (revealed && surface === 'home') {
      setTimeout(() => {
        if (!dockWin || dockWin.isDestroyed()) return;
        try { dockWin.focus(); } catch { /* noop */ }
        try { dockWin.webContents.focus(); } catch { /* noop */ }
      }, 80);
    }

    recordHotkeyToggle(revealed);
  }

  ipcMain.handle('collapse-sidebar', () => {

    collapseDockSidebar();

    return true;

  });

  ipcMain.handle('dock-window-minimize', () => {
    const dock = state.mainWindow;
    if (dock && !dock.isDestroyed()) dock.minimize();
    return true;
  });

  ipcMain.handle('dock-window-toggle-maximize', () => {
    const dock = state.mainWindow;
    if (!dock || dock.isDestroyed()) return false;
    if (dock.isMaximized()) dock.unmaximize();
    else dock.maximize();
    return dock.isMaximized();
  });

  ipcMain.handle('expand-sidebar', () => {
    expandDockSidebar();
    return true;
  });

  ipcMain.handle('dock-open-welcome-home', (_event, view) => {
    try {
      require('./loose-nav-window').exitLooseNavMode({ collapseDock: false });
    } catch {
      /* el inicio igual se abre */
    }
    const dock = state.mainWindow;
    const next = view === 'downloads' ? 'downloads' : 'todos';
    // Antes de expandir: si no, el dock retoma el último perfil al volver a abrirse.
    if (dock && !dock.isDestroyed()) {
      dock.webContents.send('dock-open-welcome-home', next);
    }
    expandDockSidebar();
    return true;
  });

  ipcMain.handle('shell-request-shortcut-editor', () => {
    try {
      const ws = require('./web-shell');
      const id = ws.getActiveShortcutId();
      openShortcutEditorOnDock(id);
    } catch {
      openShortcutEditorOnDock(null);
    }
    return true;
  });

  ipcMain.handle('detached-request-shortcut-editor', (event) => {
    let sid = null;
    try {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win && !win.isDestroyed() && win.__usualDeskDetachedChromeHost) {
        const mk = win.__usualDeskDetachedOwnMapKey;
        if (mk) {
          const { shortcutIdForHostMapKey } = require('./detached-web-frame');
          sid = shortcutIdForHostMapKey(mk);
        }
      }
    } catch {
      /* noop */
    }
    openShortcutEditorOnDock(sid);
    return true;
  });

  ipcMain.handle('peek-suggested-shortcut-editor-target', () => {
    try {
      const ws = require('./web-shell');
      const a = ws.getActiveShortcutId();
      if (a) return a;
    } catch {
      /* noop */
    }
    try {
      const { getFocusedDetachedHostShortcutId } = require('./detached-web-frame');
      const b = getFocusedDetachedHostShortcutId();
      if (b) return b;
    } catch {
      /* noop */
    }
    return null;
  });

  ipcMain.handle('notify-shortcuts-edit-mode', (event, on) => {
    const dock = state.mainWindow;
    const sender = BrowserWindow.fromWebContents(event.sender);
    if (!dock || dock.isDestroyed() || !sender || sender.id !== dock.id) return false;
    broadcastShortcutsEditModeToChromeHosts(on === true);
    try {
      require('./menu-overlay').setEditMode(dock, on === true);
    } catch {
      /* noop */
    }
    return true;
  });

  ipcMain.handle('chrome-request-exit-shortcut-edit-mode', () => {
    const dock = state.mainWindow;
    if (!dock || dock.isDestroyed()) return false;
    dock.webContents.send('exit-shortcut-edit-mode');
    return true;
  });

  ipcMain.handle('chrome-open-add-shortcut', () => {
    expandDockSidebar();
    const dock = state.mainWindow;
    if (dock && !dock.isDestroyed()) {
      dock.webContents.send('open-add-shortcut-modal');
    }
    return true;
  });

  ipcMain.handle('chrome-open-add-shortcut-for-page', (_e, page) => {
    const url = page && typeof page.url === 'string' ? page.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) return false;
    expandDockSidebar();
    const dock = state.mainWindow;
    if (dock && !dock.isDestroyed()) {
      dock.webContents.send('open-add-shortcut-for-page', {
        url,
        title: page && typeof page.title === 'string' ? page.title.slice(0, 60) : '',
        sessionId: page && typeof page.sessionId === 'string' ? page.sessionId : '',
        favicon: page && typeof page.favicon === 'string' ? page.favicon : '',
      });
    }
    return true;
  });

  ipcMain.handle('pin-tab-as-shortcut', async (_event, page) => {
    const url = page && typeof page.url === 'string' ? page.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) return { ok: false, reason: 'url' };
    const { sanitizeSessionId, sessionIdFromName } = require('./session-partition');
    const list = loadShortcuts().map((item) => (item && typeof item === 'object' ? { ...item } : item));
    const requestedSession = sanitizeSessionId(page && page.sessionId);
    const title = pinTabTitle(page && page.title, url);
    const sessionId = requestedSession || sessionIdFromName(title) || sanitizeSessionId(`id-${Date.now()}`);
    const existing = findMatchingPinnedPage(list, url, sessionId);
    const ontoId = page && page.ontoId != null ? String(page.ontoId) : '';
    const target = ontoId ? list.find((item) => item && String(item.id) === ontoId) : null;
    const { sameSiteIconHint } = require('./web-favicon');
    const hint = sameSiteIconHint(url, page && page.favicon);

    const visibleId = (match) => {
      if (!match) return '';
      if (list.some((item) => item && String(item.id) === String(match.id))) return String(match.id);
      const folder = list.find((item) => (
        item
        && item.type === 'workspace'
        && Array.isArray(item.members)
        && item.members.some((member) => member && String(member.id) === String(match.id))
      ));
      return folder ? String(folder.id) : String(match.id);
    };

    if (!target) {
      if (existing) {
        if (autoSiteIcon(existing.icon)) resolvePinFavicon(existing.id, url, hint, true);
        return { ok: false, reason: 'exists', id: visibleId(existing) };
      }
      const name = pinUniqueName(list, title);
      const id = Date.now().toString();
      const entry = {
        id,
        name,
        type: 'web',
        url,
        sessionId: requestedSession || sessionIdFromName(name) || sanitizeSessionId(`id-${id}`),
      };
      const index = typeof page.index === 'number' && Number.isFinite(page.index) ? page.index : list.length;
      const at = Math.max(0, Math.min(list.length, Math.round(index)));
      const before = list.length;
      pushUndoBeforeChange();
      list.splice(at, 0, entry);
      saveShortcuts(list);
      trackCountChange(before, list.length, 'shortcut_created', 'shortcut_deleted');
      broadcastShortcutsChanged();
      resolvePinFavicon(id, url, hint, false);
      return { ok: true, id };
    }

    const names = [];
    walkShortcuts(list, (item) => {
      names.push(item);
      return false;
    });
    const entry = existing || {
      id: Date.now().toString(),
      name: pinUniqueName(names, title),
      type: 'web',
      url,
      sessionId,
    };
    const stacked = stackPageOnto(list, ontoId, entry);
    if (!stacked || !stacked.ok) {
      return stacked || { ok: false, reason: 'exists', id: visibleId(existing) || ontoId };
    }
    pushUndoBeforeChange();
    saveShortcuts(list);
    if (stacked.createdPage) analytics.track('shortcut_created');
    broadcastShortcutsChanged();
    if (stacked.createdPage) {
      resolvePinFavicon(entry.id, url, hint, false);
    } else if (existing && autoSiteIcon(existing.icon)) {
      resolvePinFavicon(existing.id, url, hint, true);
    }
    return { ok: true, id: stacked.id };
  });

  ipcMain.handle('chrome-open-appearance', () => {
    expandDockSidebar();
    const dock = state.mainWindow;
    if (dock && !dock.isDestroyed()) {
      dock.webContents.send('open-appearance-modal');
    }
    return true;
  });

  ipcMain.handle('chrome-enter-shortcuts-edit-mode', () => {
    openShortcutEditorOnDock(null);
    return true;
  });



  ipcMain.handle('set-ignore-mouse', (event, ignore) => {

    if (state.gestureCoachOpen && ignore) return;

    try {
      if (require('./downloads-manager').isPassthroughFrozen()) return;
    } catch {
      /* noop */
    }

    const win = BrowserWindow.fromWebContents(event.sender);

    if (!win || win.isDestroyed()) return;

    win.setIgnoreMouseEvents(ignore, ignore ? { forward: true } : undefined);

  });



  ipcMain.handle('get-shortcuts', () => loadShortcuts());



  ipcMain.handle('save-shortcuts', (_event, shortcuts) => {

    pushUndoBeforeChange();

    const before = loadShortcuts().length;

    saveShortcuts(shortcuts);

    trackCountChange(before, loadShortcuts().length, 'shortcut_created', 'shortcut_deleted');

    broadcastShortcutsChanged();

    return true;

  });

  ipcMain.handle('reorder-shortcuts', (_event, ids) => {
    if (!Array.isArray(ids)) return false;
    const list = loadShortcuts();
    const byId = new Map(list.map((item) => [String(item && item.id), item]));
    const next = [];
    const seen = new Set();
    for (const id of ids) {
      const item = byId.get(String(id));
      if (!item || seen.has(item)) continue;
      seen.add(item);
      next.push(item);
    }
    for (const item of list) {
      if (!seen.has(item)) next.push(item);
    }
    if (next.length !== list.length) return false;
    const changed = next.some((item, index) => item !== list[index]);
    if (!changed) return false;
    pushUndoBeforeChange();
    saveShortcuts(next);
    broadcastShortcutsChanged();
    return true;
  });

  ipcMain.handle('delete-shortcut', (_event, id) => {
    const sid = String(id ?? '');
    if (!sid) return false;
    const list = loadShortcuts();
    if (!list.some((item) => item && String(item.id) === sid)) return false;
    const before = list.length;
    pushUndoBeforeChange();
    saveShortcuts(list.filter((item) => !item || String(item.id) !== sid));
    trackCountChange(before, loadShortcuts().length, 'shortcut_created', 'shortcut_deleted');
    broadcastShortcutsChanged();
    return true;
  });

  ipcMain.handle('set-strip-drop-inset', (event, px) => {
    const n = Math.max(0, Math.round(Number(px) || 0));
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return false;
    try {
      const shellApi = require('./web-shell');
      if (shellApi.getShellWindow && shellApi.getShellWindow() === win && shellApi.setStripDropInset) {
        shellApi.setStripDropInset(n);
        return true;
      }
    } catch {
      /* noop */
    }
    try {
      const detachedApi = require('./detached-web-frame');
      if (win.__usualDeskDetachedChromeHost && detachedApi.setStripDropInset) {
        detachedApi.setStripDropInset(win, n);
        return true;
      }
    } catch {
      /* noop */
    }
    return false;
  });



  ipcMain.handle('pick-app-or-shortcut', async () => {

    const parent =

      BrowserWindow.getFocusedWindow() || state.mainWindow || BrowserWindow.getAllWindows()[0];

    const filters =

      process.platform === 'win32'

        ? [

            { name: 'Programa o acceso directo', extensions: ['exe', 'lnk'] },

            { name: 'Ejecutable (.exe)', extensions: ['exe'] },

            { name: 'Acceso directo (.lnk)', extensions: ['lnk'] },

          ]

        : [{ name: 'Aplicación', extensions: ['exe', 'app', 'App'] }];

    const { canceled, filePaths } = await dialog.showOpenDialog(parent || undefined, {

      title: 'Elegir programa o acceso directo',

      filters,

      properties: ['openFile'],

    });

    if (canceled || !filePaths?.[0]) return null;

    return filePaths[0];

  });



  ipcMain.on('dock-suppress-expand', () => {
    state.suppressExpandOnFocusUntil = Date.now() + 600;
    state.expandOnFocusToken = 0;
    state.reopenHomeOnFocus = false;
  });

  ipcMain.handle('open-shortcut', async (_event, shortcut) => {

    state.suppressExpandOnFocusUntil = Date.now() + 600;
    state.expandOnFocusToken = 0;
    state.reopenHomeOnFocus = false;

    if (shortcut && typeof shortcut === 'object') {
      analytics.track('shortcut_opened', describeShortcut(shortcut));
    }

    await openShortcut(shortcut);

  });

  ipcMain.handle('analytics-track', (_event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload : {};
    analytics.trackFromRenderer(String(raw.name || ''), raw.props);
    return true;
  });

  ipcMain.handle('open-pasted-url', async (_event, raw) => {
    analytics.track('pasted_url_opened');
    try {
      return await openPastedUrl(raw);
    } catch {
      return { ok: false, error: 'No se pudo abrir el enlace' };
    }
  });

  ipcMain.handle('url-prompt-show', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    require('./url-prompt').showUrlPrompt(win && !win.isDestroyed() ? win : null);
    return true;
  });

  ipcMain.handle('app-browser-open', async () => {
    analytics.track('app_browser_opened');
    await require('./loose-nav-window').enterLooseNavMode();
    return true;
  });

  ipcMain.handle('url-prompt-open', (event, open) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const show = open === true;
    if (win && !win.isDestroyed() && win.__usualDeskDetachedChromeHost) {
      require('./detached-web-frame').setHostUrlPromptOpen(win, show);
      return true;
    }
    try {
      const shell = require('./web-shell');
      if (win && shell.getShellWindow() === win) {
        shell.setUrlPromptOpen(show);
        return true;
      }
    } catch {
      /* noop */
    }
    try {
      require('./loose-nav-window').setUrlPromptOpen(show);
    } catch {
      /* noop */
    }
    return true;
  });



  ipcMain.handle('get-open-web-window-keys', () => getOpenWebWindowKeys());



  ipcMain.handle('set-web-shortcut-muted', (_event, payload) => {

    const shortcut = payload && typeof payload === 'object' ? payload.shortcut : null;

    const muted = !!(payload && payload.muted);

    if (!shortcut || shortcut.type !== 'web') return false;

    setWebShortcutAudioMuted(shortcut, muted);

    return true;

  });



  ipcMain.handle('set-web-shortcut-notifications-muted', (_event, payload) => {

    const shortcut = payload && typeof payload === 'object' ? payload.shortcut : null;

    const muted = !!(payload && payload.muted);

    if (!shortcut || shortcut.type !== 'web') return false;

    setWebShortcutNotificationsMuted(shortcut, muted);

    return true;

  });



  ipcMain.handle('save-web-notification-dump', (_event, text) => {

    const p = path.join(app.getPath('userData'), 'last-web-notification-dump.txt');

    fs.writeFileSync(p, String(text ?? ''), 'utf-8');

    return p;

  });



  ipcMain.handle('close-app', () => {

    app.quit();

  });



  ipcMain.handle('get-user-data-path', () => app.getPath('userData'));



  ipcMain.handle('get-app-version', () => getAppVersionPayload());



  ipcMain.handle('open-user-data-folder', async () => {

    const p = app.getPath('userData');

    const err = await shell.openPath(p);

    if (err) throw new Error(err);

    return true;

  });



  ipcMain.handle('list-builtin-icons', () => {

    const dir = path.join(app.getAppPath(), 'assets', 'icons');

    if (!fs.existsSync(dir)) return [];

    return fs

      .readdirSync(dir)

      .filter((f) => /\.(png|jpe?g|svg|webp|gif|ico)$/i.test(f))

      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))

      .map((file) => {

        const base = path.basename(file, path.extname(file));

        return {

          file,

          relPath: `assets/icons/${file}`.replace(/\\/g, '/'),

          title: base.replace(/[-_]/g, ' '),

        };

      });

  });



  ipcMain.handle('fetch-web-favicon', async (_event, pageUrl, iconUrlHint) => {
    try {
      const { resolveWebFavicon } = require('./web-favicon');
      const dataUrl = await resolveWebFavicon(pageUrl, iconUrlHint);
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
      return { dataUrl };
    } catch {
      return null;
    }
  });

  ipcMain.handle('get-app-settings', () => loadAppSettings());



  ipcMain.handle('set-app-settings', (_event, partial) => {

    const p = partial && typeof partial === 'object' ? partial : {};

    const prev = loadAppSettings();

    if (Object.prototype.hasOwnProperty.call(p, 'dockHotkey') && !acceleratorFromHotkey(p.dockHotkey)) {
      return Object.assign({}, prev, { dockHotkeyRejected: true });
    }

    const next = saveAppSettings(p);

    if (Object.prototype.hasOwnProperty.call(p, 'analyticsEnabled')) {
      if (prev.analyticsEnabled && !next.analyticsEnabled) analytics.track('analytics_disabled');
      analytics.setAnalyticsEnabled(next.analyticsEnabled);
    }
    if (!prev.onboardingCompleted && next.onboardingCompleted) {
      analytics.track('onboarding_completed');
    }
    if (Object.prototype.hasOwnProperty.call(p, 'dockHotkey')) {
      analytics.track('hotkey_changed');
    }
    if (Object.prototype.hasOwnProperty.call(p, 'dockHotkey')) {
      const registered = reregisterDockGlobalShortcut();
      if (!registered) {
        const reverted = saveAppSettings({ dockHotkey: prev.dockHotkey });
        reregisterDockGlobalShortcut();
        return Object.assign({}, reverted, { dockHotkeyRejected: true });
      }
    }

    if (Object.prototype.hasOwnProperty.call(p, 'inAppWebNotifications')) {

      refreshWebNotificationPatches();

    }

    const win = state.mainWindow;

    if (win && !win.isDestroyed()) {

      applyDockWindowBounds(win, state.isExpanded);

    }

    for (const contents of webContents.getAllWebContents()) {
      if (!contents || contents.isDestroyed()) continue;
      try {
        contents.send('app-settings-changed', next);
      } catch {
        /* la ventana se está cerrando */
      }
    }

    if (
      Object.prototype.hasOwnProperty.call(p, 'tabBarLayout')
      || Object.prototype.hasOwnProperty.call(p, 'tabShape')
    ) {
      try {
        require('./detached-web-frame').setTabChromePrefs(next);
      } catch {
        /* sin ventanas de accesos */
      }
    }

    return next;

  });



  ipcMain.handle('focus-web-window-by-map-key', async (_event, payload) => {

    collapseDockSidebar();

    const mapKey =
      payload && typeof payload === 'object'
        ? (typeof payload.mapKey === 'string' ? payload.mapKey : '')
        : (typeof payload === 'string' ? payload : '');

    if (!mapKey) return false;

    const notification =
      payload && typeof payload === 'object' && payload.notification && typeof payload.notification === 'object'
        ? payload.notification
        : null;

    if (notification) {
      return focusWebWindowFromNotification(mapKey, notification);
    }
    return focusWebWindowByMapKey(mapKey);

  });



  ipcMain.handle('close-web-window-by-map-key', (_event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload : {};
    const mapKey = typeof raw.mapKey === 'string' ? raw.mapKey : String(payload || '');
    if (!mapKey) return false;
    try {
      closeWebWindowByMapKey(mapKey);
    } catch {
      /* noop */
    }
    return true;
  });

  ipcMain.handle('focus-mode-get-state', () => focusMode.getState());

  ipcMain.handle('focus-mode-exit', () => {
    focusMode.exitFocusMode();
    return focusMode.getState();
  });

  ipcMain.handle('focus-mode-toggle-member', async (_event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload : {};
    const shortcutId = raw.shortcutId == null ? '' : String(raw.shortcutId);
    if (!shortcutId) return focusMode.getState();
    const list = loadShortcuts();
    const shortcut = list.find((s) => String(s.id) === shortcutId);
    if (!shortcut || shortcut.type !== 'web') return focusMode.getState();
    const mk = webMapKey(shortcut);
    if (!mk) return focusMode.getState();
    focusMode.toggleMember(mk);
    analytics.track('focus_mode_toggled', { member: focusMode.isMember(mk) });
    // Si tras alternar el shortcut quedó DENTRO de la colección y aún no
    // estaba abierto, lo abrimos para que reciba sonido/notifs acorde.
    if (focusMode.isMember(mk)) {
      const keys = new Set(getOpenWebWindowKeys());
      if (!keys.has(mk)) {
        try {
          await openShortcut(shortcut);
        } catch {
          /* noop */
        }
      }
    }
    return focusMode.getState();
  });

  ipcMain.handle('dismiss-dock-in-app-notification', (_event, id) => {

    const k = id == null ? '' : String(id);

    if (k) activeDockNotificationIds.delete(k);

    syncDockBoundsForInAppNotifications();

    return true;

  });

  {
    const downloads = require('./downloads-manager');
    // Zona de archivos = espejo de Descargas y del Escritorio: el watcher
    // incorpora también lo que dejen otros programas.
    downloads.watchDownloadsFolder();
    ipcMain.handle('downloads-get-history', () => downloads.getHistory());
    ipcMain.handle('downloads-open-file', (_event, id) => downloads.openFile(String(id)));
    ipcMain.handle('downloads-mark-opened', (_event, id) => downloads.markOpened(String(id)));
    ipcMain.handle('downloads-show-in-folder', (_event, id) => downloads.showInFolder(String(id)));
    ipcMain.handle('downloads-remove', (_event, id) => downloads.removeItem(String(id)));
    ipcMain.handle('downloads-clear', () => downloads.clear());
    ipcMain.handle('downloads-cancel', (_event, id) => downloads.cancelDownload(String(id)));
    ipcMain.handle('downloads-save-image-edit', (_event, id, dataUrl) =>
      downloads.saveImageEdit(String(id), String(dataUrl || ''))
    );
    ipcMain.handle('downloads-ingest-dropped-files', (_event, paths) => {
      analytics.track('files_dropped', { count: Array.isArray(paths) ? paths.length : 0 });
      return downloads.ingestDroppedPaths(paths);
    });
    // Miniatura de documentos (PDF/Excel/CSV) generada por la app, no por el
    // shell del sistema. Devuelve una URL file:// a la miniatura cacheada.
    const thumbnails = require('./thumbnail-service');
    ipcMain.handle('downloads-get-thumbnail', async (_event, id) => {
      try {
        const savePath = downloads.getSavePath(String(id));
        if (!savePath) return { ok: false };
        const url = await thumbnails.getThumbnail(savePath);
        return url ? { ok: true, url } : { ok: false };
      } catch {
        return { ok: false };
      }
    });
    // Icono del sistema (exe, zip, docx…) para los archivos sin miniatura propia.
    // getFileIcon en Windows llega a 32px como mucho; el thumbnail del shell
    // devuelve el icono grande (jumbo) del archivo.
    const fileIconCache = new Map();
    ipcMain.handle('downloads-get-file-icon', async (_event, id) => {
      try {
        const savePath = downloads.getSavePath(String(id));
        if (!savePath) return { ok: false };
        if (fileIconCache.has(savePath)) return { ok: true, url: fileIconCache.get(savePath) };
        const { nativeImage } = require('electron');
        let img = null;
        try {
          img = await nativeImage.createThumbnailFromPath(savePath, { width: 128, height: 128 });
        } catch {
          img = null;
        }
        if (!img || img.isEmpty()) img = await app.getFileIcon(savePath, { size: 'large' });
        if (!img || img.isEmpty()) return { ok: false };
        const url = img.toDataURL();
        fileIconCache.set(savePath, url);
        return { ok: true, url };
      } catch {
        return { ok: false };
      }
    });
    // Drag nativo: el renderer avisa con send (no invoke) y startDrag tiene que
    // correr en ese mismo turno, con el botón del mouse todavía abajo.
    ipcMain.on('downloads-drag-start', (event, payload) => {
      const body = payload && typeof payload === 'object' ? payload : { id: payload };
      try {
        downloads.startNativeDrag(event.sender, String(body.id || ''), body.anchor);
      } catch {
        /* noop */
      }
    });
    downloads.setNativeDragEndHandler((win) => {
      if (!win || win.isDestroyed() || win.isFocused()) return;
      collapseDockSidebar();
    });

    // Cajón mágico: comprimir/convertir archivos con ffmpeg. El resultado
    // entra al mismo historial de descargas (progreso y toasts incluidos).
    const magicDrawer = require('./magic-drawer');
    ipcMain.handle('magic-transform', (_event, payload) => {
      const p = payload || {};
      analytics.track('magic_transform', {
        action: String(p.action || ''),
        target: String(p.target || ''),
      });
      return magicDrawer.transformFile(p);
    });
  }

  {
    // Recibir archivos desde el teléfono (QR en el panel de descargas).
    const phoneUpload = require('./phone-upload-server');
    phoneUpload.startPhoneUploadServer().catch(() => {});
    ipcMain.handle('phone-upload-get-info', () => {
      analytics.track('phone_upload_opened');
      return phoneUpload.getConnectInfo();
    });
  }

  ipcMain.handle('get-sticky-notes', () => loadStickyNotes());

  ipcMain.handle('save-sticky-notes', (event, payload) => {
    const before = loadStickyNotes();
    const saved = saveStickyNotes(payload);
    trackStickyNoteChanges(before, saved);
    broadcastStickyNotesChanged(event.sender);
    return saved;
  });

  ipcMain.removeAllListeners('doc-modal-open');
  ipcMain.on('doc-modal-open', (event, open) => {
    const dock = state.mainWindow;
    if (!dock || dock.isDestroyed() || event.sender !== dock.webContents) return;
    state.docModalOpen = open === true;
    try {
      if (state.docModalOpen) dock.setAlwaysOnTop(false);
      else if (state.isExpanded && dock.isFocused()) raiseAlwaysOnTopWindow(dock);
    } catch {
      /* noop */
    }
  });

  ipcMain.handle('get-todos', () => loadTodos());

  ipcMain.handle('save-todos', (event, payload) => {
    const before = countTodoBlocks(loadTodos());
    const saved = saveTodos(payload);
    trackCountChange(before, countTodoBlocks(saved), 'todo_created', null);
    broadcastTodosChanged(event.sender);
    return saved;
  });

  ipcMain.handle('export-document-pdf', async (event, payload) => {
    const body = payload && typeof payload === 'object' ? payload : {};
    const html = typeof body.html === 'string' ? body.html : '';
    if (!html || html.length > 80 * 1024 * 1024) return { ok: false, error: 'EMPTY' };
    analytics.track('document_pdf_exported');
    const baseName = String(body.title || '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120) || 'Documento';

    const parent = BrowserWindow.fromWebContents(event.sender);
    // El diálogo le quita el foco al dock: sin esto el panel se cierra con el modal abierto.
    state.dockBlurIgnoreUntil = Date.now() + 120000;
    let target = '';
    try {
      const { canceled, filePath } = await dialog.showSaveDialog(parent || undefined, {
        title: 'Exportar como PDF',
        defaultPath: path.join(app.getPath('documents'), `${baseName}.pdf`),
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      target = filePath;
    } finally {
      state.dockBlurIgnoreUntil = Date.now() + 500;
    }

    const tmpHtml = path.join(app.getPath('temp'), `inplaize-doc-${process.pid}-${Date.now()}.html`);
    let printer = null;
    try {
      fs.writeFileSync(tmpHtml, html, 'utf8');
      printer = new BrowserWindow({
        show: false,
        width: 900,
        height: 1200,
        webPreferences: {
          javascript: false,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      await printer.loadFile(tmpHtml);
      const pdf = await printer.webContents.printToPDF({
        pageSize: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
      });
      fs.writeFileSync(target, pdf);
      return { ok: true, path: target };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    } finally {
      if (printer && !printer.isDestroyed()) printer.destroy();
      fs.rm(tmpHtml, { force: true }, () => {});
    }
  });

  ipcMain.handle('hold-dock-blur', (_event, ms) => {
    const n = Math.max(0, Math.min(60000, Math.round(Number(ms) || 0)));
    state.dockBlurIgnoreUntil = Date.now() + n;
    return true;
  });

  ipcMain.handle('consume-onboarding-launch', () => {
    const pending = state.pendingOnboarding === true;
    state.pendingOnboarding = false;
    return pending;
  });

  // El instalador abre el tour también al actualizar: si quedaron accesos de
  // una instalación anterior, el usuario decide si los conserva. Cerrar la
  // tarjeta sin elegir los conserva.
  ipcMain.handle('onboarding-previous-shortcuts', async () => {
    const list = loadShortcuts();
    if (!Array.isArray(list) || list.length === 0) return 'none';
    const { askChoice } = require('./choice-prompt');
    const count = list.length;
    const { choiceId } = await askChoice({
      hostWindow: state.mainWindow && !state.mainWindow.isDestroyed() ? state.mainWindow : null,
      message: 'Encontramos accesos de una instalación anterior',
      detail: count === 1 ? 'Hay 1 acceso guardado en la barra.' : `Hay ${count} accesos guardados en la barra.`,
      choices: [
        { id: 'keep', label: 'Conservarlos', hint: 'La barra queda como estaba' },
        { id: 'fresh', label: 'Empezar de cero', hint: 'Se vacía la barra de accesos' },
      ],
      cancelLabel: 'Decidir después',
    });
    if (choiceId !== 'fresh') return 'keep';
    pushUndoBeforeChange();
    saveShortcuts([]);
    broadcastShortcutsChanged();
    return 'fresh';
  });

  ipcMain.handle('set-onboarding-active', (_event, on) => {
    state.onboardingActive = on === true;
    if (!state.onboardingActive) {
      state.onboardingHotkeyTrial = false;
      return true;
    }
    // El tour necesita el panel abierto y al frente. Lo aseguramos desde acá
    // además de desde el renderer: en el primer arranque de una instalación
    // nueva cualquier ventana de Windows puede habernos robado el foco antes.
    expandDockSidebar();
    return true;
  });

  /** Paso del atajo del onboarding: el atajo global solo avisa, no toca el dock ni las ventanas. */
  ipcMain.handle('set-onboarding-hotkey-trial', (_event, on) => {
    state.onboardingHotkeyTrial = on === true && state.onboardingActive === true;
    return true;
  });

  /**
   * Onboarding: lleva el mouse real hasta un punto de la ventana (coordenadas
   * del contenido, en px CSS). Solo Windows y mientras dura el onboarding. No pide
   * foco: la ventana del onboarding puede estar a la vista sin tenerlo.
   */
  ipcMain.handle('onboarding-move-cursor', (event, point) => {
    if (process.platform !== 'win32' || !state.onboardingActive) return false;
    try {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed() || !win.isVisible()) return false;
      const x = Number(point && point.x);
      const y = Number(point && point.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      const { screen } = require('electron');
      const zoom = event.sender.getZoomFactor() || 1;
      const bounds = win.getContentBounds();
      const target = screen.dipToScreenPoint({
        x: bounds.x + x * zoom,
        y: bounds.y + y * zoom,
      });
      require('./win32-window').glideCursorTo(target.x, target.y, point && point.ms);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('gesture-coach-close', (_event, opts) => {
    const defer = !!(opts && opts.defer);
    if (!defer) saveAppSettings({ gestureCoachShown: true });
    releaseGestureCoachSurface();
    return true;
  });

  /* ---- Importar perfil completo de otro navegador (estilo Comet) ---- */

  ipcMain.handle('browser-import-list-profiles', async () => {
    try {
      const { nativeImage } = require('electron');
      const profiles = browserImport.listAllProfiles().map((p) => {
        let pictureDataUrl = '';
        if (p.picturePath) {
          try {
            const img = nativeImage.createFromPath(p.picturePath);
            if (!img.isEmpty()) pictureDataUrl = img.resize({ width: 64, height: 64 }).toDataURL();
          } catch {
            pictureDataUrl = '';
          }
        }
        return { ...p, pictureDataUrl };
      });
      const running = {};
      for (const b of browserImport.listInstalledBrowsers()) {
        running[b.id] = await browserImport.isBrowserRunning(browserImport.BROWSERS[b.id].processName);
      }
      return {
        platformSupported: process.platform === 'win32',
        vaultAvailable: passwordsStore.available(),
        browsers: browserImport.listInstalledBrowsers(),
        running,
        profiles,
      };
    } catch {
      return {
        platformSupported: process.platform === 'win32',
        vaultAvailable: false,
        browsers: [],
        running: {},
        profiles: [],
      };
    }
  });

  ipcMain.handle('browser-import-run', async (_event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload : {};
    const browser = String(raw.browser || 'chrome');
    // Puede venir un perfil o varios del mismo navegador.
    const directories = (Array.isArray(raw.directory) ? raw.directory : [raw.directory])
      .map((d) => String(d || '').trim())
      .filter(Boolean);
    if (directories.length === 0) directories.push('Default');
    const parts = raw.parts && typeof raw.parts === 'object' ? raw.parts : undefined;
    const wantsCookies = !parts || parts.cookies !== false;

    const def = browserImport.browserDef(browser);
    if (!def) return { ok: false, error: 'BROWSER_NOT_FOUND' };
    analytics.track('browser_import', { browser });

    // Las cookies obligan a cerrar el navegador; pedimos permiso una vez. Si el
    // usuario no quiere cerrarlo, seguimos sin cookies (historial/marcadores/
    // contraseñas se leen con el navegador abierto).
    let importCookies = wantsCookies;
    const host = state.mainWindow && !state.mainWindow.isDestroyed() ? state.mainWindow : undefined;
    if (wantsCookies && (await browserImport.isBrowserRunning(def.processName))) {
      const { response } = await showAppMessageBox(host, {
        type: 'question',
        title: 'inplaize',
        message: `Hay que cerrar ${def.name} un momento`,
        detail:
          `Para traer las cookies necesitamos leer la sesión de ${def.name}, y eso solo se puede con `
          + `${def.name} cerrado. Lo cerramos y lo reabrimos con tus pestañas apenas termine.`,
        buttons: [`Cerrar ${def.name} y continuar`, 'Continuar sin cookies', 'Cancelar'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      });
      if (response === 2) return { ok: false, error: 'CANCELLED' };
      if (response === 1) importCookies = false;
    }

    // Una sola vez para todos los perfiles. Cada perfil levanta su propio
    // navegador headless (también se llama chrome.exe): reabrirlo entre
    // perfiles obliga a cerrarlo de nuevo y la app parece trabada.
    let reopenBrowser = false;
    if (importCookies && (await browserImport.isBrowserRunning(def.processName))) {
      if (!(await browserImport.closeBrowserForImport(def.processName))) {
        return { ok: false, error: 'BROWSER_CLOSE_FAILED' };
      }
      reopenBrowser = true;
    }

    const totals = {
      cookies: 0,
      cookiesSkipped: 0,
      cookiesRejected: 0,
      history: 0,
      bookmarks: 0,
      passwords: 0,
      passwordsSkipped: 0,
      passwordsVaultAvailable: true,
      partitions: [],
    };
    let lastError = '';
    let anyDone = false;
    let defaultPartition = '';
    /** @type {Map<string, { name: string, userName: string, picturePath: string }>} */
    const metaByDir = new Map();
    try {
      for (const p of browserImport.listProfiles(browser)) {
        if (p && p.directory) {
          metaByDir.set(String(p.directory), {
            name: String(p.name || p.directory),
            userName: String(p.userName || ''),
            picturePath: String(p.picturePath || ''),
          });
        }
      }
    } catch {
      /* sin meta: igual se importa con el nombre de la carpeta */
    }
    const browseProfiles = require('./browse-profiles');
    try {
      for (let i = 0; i < directories.length; i += 1) {
        const directory = directories[i];
        const partition = profileImport.partitionForBrowserProfile(directory);
        let summary = null;
        try {
          summary = await profileImport.importFullProfile({
            browser,
            directory,
            partition,
            autoClose: true,
            relaunch: false,
            parts: parts ? { ...parts, cookies: importCookies } : { cookies: importCookies },
          });
        } catch (err) {
          lastError = (err && err.message) || 'IMPORT_FAILED';
          continue;
        }
        anyDone = true;
        if (summary.closedBrowser) reopenBrowser = true;
        totals.partition = summary.partition;
        totals.partitions.push(summary.partition);
        totals.cookies += summary.cookies || 0;
        totals.cookiesSkipped += summary.cookiesSkipped || 0;
        totals.cookiesRejected += summary.cookiesRejected || 0;
        totals.history += summary.history || 0;
        totals.bookmarks += summary.bookmarks || 0;
        totals.passwords += summary.passwords || 0;
        totals.passwordsSkipped += summary.passwordsSkipped || 0;
        if (summary.cookiesError) totals.cookiesError = summary.cookiesError;
        if (summary.passwordsVaultAvailable === false) totals.passwordsVaultAvailable = false;

        const meta = metaByDir.get(directory) || { name: directory, userName: '', picturePath: '' };
        try {
          await browseProfiles.registerImportedChromeProfile({
            partition: summary.partition,
            directory,
            name: meta.name,
            userName: meta.userName,
            picturePath: meta.picturePath,
            refresh: false,
          });
        } catch {
          /* el perfil igual quedó con cookies en su partition */
        }
        if (!defaultPartition && summary.partition && (summary.cookies > 0 || !summary.cookiesError)) {
          defaultPartition = summary.partition;
        }
      }
    } finally {
      if (reopenBrowser) browserImport.relaunchBrowser(browser);
    }

    if (!anyDone) return { ok: false, error: lastError || 'IMPORT_FAILED' };
    try {
      if (defaultPartition) browseProfiles.setDefaultPartition(defaultPartition);
      await browseProfiles.refreshAccounts();
      browseProfiles.hideChromeProfilesExcept(browser === 'chrome' ? directories : []);
    } catch {
      /* noop */
    }
    return { ok: true, ...totals };
  });

  ipcMain.handle('history-suggest', (_event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload : {};
    try {
      return historyStore.suggest(String(raw.query || ''), Number(raw.limit) || 8);
    } catch {
      return [];
    }
  });

  ipcMain.handle('history-record', (_event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload : {};
    try {
      historyStore.record(String(raw.url || ''), String(raw.title || ''));
    } catch {
      /* noop */
    }
    return true;
  });

  ipcMain.handle('history-list', (_event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload : {};
    try {
      return historyStore.search(String(raw.query || ''), Number(raw.limit) || 300, Number(raw.offset) || 0);
    } catch {
      return [];
    }
  });

  ipcMain.handle('history-remove', (_event, url) => {
    try {
      return historyStore.remove(Array.isArray(url) ? url.map((u) => String(u || '')) : String(url || ''));
    } catch {
      return false;
    }
  });

  ipcMain.handle('history-clear', () => {
    try {
      historyStore.clear();
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('bookmarks-list', () => {
    try {
      return bookmarksStore.list();
    } catch {
      return [];
    }
  });

  ipcMain.handle('bookmarks-add', (_event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload : {};
    try {
      return bookmarksStore.add({ url: String(raw.url || ''), title: String(raw.title || '') });
    } catch {
      return null;
    }
  });

  ipcMain.handle('bookmarks-remove', (_event, id) => {
    try {
      return bookmarksStore.remove(String(id || ''));
    } catch {
      return false;
    }
  });

  ipcMain.handle('bookmarks-has', (_event, url) => {
    try {
      return bookmarksStore.has(String(url || ''));
    } catch {
      return false;
    }
  });

  ipcMain.handle('passwords-for-host', (_event, url) => {
    try {
      return passwordsStore.forHost(String(url || ''));
    } catch {
      return [];
    }
  });

  ipcMain.handle('passwords-save', (_event, payload) => {
    const raw = payload && typeof payload === 'object' ? payload : {};
    try {
      return passwordsStore.upsert({
        origin: String(raw.origin || raw.url || ''),
        username: String(raw.username || ''),
        password: String(raw.password || ''),
      });
    } catch {
      return null;
    }
  });

  ipcMain.handle('passwords-list', () => {
    try {
      return { available: passwordsStore.available(), items: passwordsStore.listForDisplay() };
    } catch {
      return { available: false, items: [] };
    }
  });

  ipcMain.handle('passwords-remove', (_event, id) => {
    try {
      return passwordsStore.remove(String(id || ''));
    } catch {
      return false;
    }
  });

  return { raiseAppFromGlobalHotkey };

}



module.exports = { registerIpcHandlers };

