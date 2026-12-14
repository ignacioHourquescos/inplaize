'use strict';

const path = require('path');
const { BrowserWindow, app, webContents } = require('electron');
const { log } = require('./logger');
const { dockWindowBoundsForWorkArea, applyDockWindowBounds } = require('./window-bounds');
const { setDockWindow } = require('./dock-window-bridge');
const { lockWindowZoom } = require('./lock-window-zoom');
const { APP_NAME, appIconFile, brandWindow } = require('./app-identity');

/**
 * Raíz de la app (donde está package.json): preload e index.html siempre aquí,
 * no depender solo de __dirname por si el entry es main/index.js o hay empaquetado.
 */
function appRoot() {
  try {
    return app.getAppPath();
  } catch {
    return path.join(__dirname, '..');
  }
}

/** @type {WeakMap<Electron.BrowserWindow, boolean>} */
const switcherPresence = new WeakMap();

/**
 * La home figura en Alt+Tab y en la barra de tareas solo mientras está abierta.
 * Cerrada es una ventana transparente del tamaño de la pantalla: listada, se ve
 * como una entrada vacía y elegirla no muestra nada.
 * @param {Electron.BrowserWindow | null | undefined} win
 * @param {boolean} listed
 */
function syncDockSwitcherPresence(win, listed) {
  if (!win || win.isDestroyed()) return;
  const on = listed === true;
  if (switcherPresence.get(win) === on) return;
  switcherPresence.set(win, on);
  // setSkipTaskbar saca el botón de la barra, pero Alt+Tab se guía por el estilo de la ventana.
  const applyStyle = () => {
    if (process.platform !== 'win32') return;
    try {
      const win32 = require('./win32-window');
      const hwnd = win32.hwndFromBrowserWindow(win);
      if (on) win32.showInTaskbar(hwnd);
      else win32.hideFromTaskbar(hwnd);
    } catch {
      /* sin user32 queda solo skipTaskbar */
    }
  };
  // Al listar, el estilo va primero: la barra lo lee al agregar el botón.
  if (on) applyStyle();
  try {
    win.setSkipTaskbar(!on);
  } catch {
    /* noop */
  }
  if (!on) applyStyle();
}

/**
 * @param {Electron.Display} display
 * @param {{ mainWindow: BrowserWindow | null, isExpanded: boolean }} state
 */
function createDockWindow(display, state) {
  const wa = display.workArea;
  const initial = dockWindowBoundsForWorkArea(wa);
  const root = appRoot();
  log(
    `Dock window: ${initial.width}x${initial.height} at (${initial.x},${initial.y}) displayId=${display.id}`,
  );

  const win = new BrowserWindow({
    x: initial.x,
    y: initial.y,
    width: initial.width,
    height: initial.height,
    title: APP_NAME,
    icon: appIconFile(),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(root, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      // Vista previa de PDFs en el panel de inicio: el visor integrado de
      // Chromium no funciona en <iframe> dentro de Electron, así que se usa
      // un <webview> (requiere webviewTag) con plugins habilitados.
      plugins: true,
      webviewTag: true,
    },
  });

  brandWindow(win);
  // Arranca cerrada: entra en la barra y en Alt+Tab recién cuando se abre la home.
  syncDockSwitcherPresence(win, false);

  if (process.platform === 'win32') {
    try {
      win.setAlwaysOnTop(true, 'screen-saver');
    } catch {
      win.setAlwaysOnTop(true);
    }
  }
  win.moveTop();

  win.loadFile(path.join(root, 'index.html'));
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  lockWindowZoom(win.webContents);
  try {
    require('./strip-chrome-lock-inject').attachStripChromeLock(win.webContents);
  } catch {
    /* noop */
  }

  win.webContents.once('did-finish-load', () => {
    if (!win.isDestroyed()) win.setBackgroundColor('#00000000');
  });

  win.setIgnoreMouseEvents(true, { forward: true });

  function rememberHomeIfShowing() {
    if (!state.isExpanded) return;
    try {
      require('./open-shortcut').markHomeAsLastFocusedSurface();
    } catch {
      /* noop */
    }
  }
  /**
   * Un iframe de la página (Google, un anuncio) es otro WebContents.
   * `isFocused()` del BrowserView da false y, si no lo contamos, el dock
   * se cierra solo: desaparece la barra y queda la home de Descargas.
   * @param {Electron.BrowserWindow} target
   * @param {Electron.WebContents | null | undefined} wc
   */
  function webContentsOwnedBy(target, wc) {
    let current = wc;
    const seen = new Set();
    while (current && !seen.has(current)) {
      seen.add(current);
      try {
        if (current.isDestroyed()) return false;
      } catch {
        return false;
      }
      try {
        if (BrowserWindow.fromWebContents(current) === target) return true;
      } catch {
        /* sigue por el host */
      }
      let host = null;
      try {
        host = current.hostWebContents || null;
      } catch {
        host = null;
      }
      current = host || null;
    }
    return false;
  }

  /**
   * Con el navegador embebido, apretar un icono de la franja mueve el foco
   * entre el BrowserView y la barra. Eso dispara `blur` aunque el cursor
   * siga sobre el dock. Si cerramos en ese instante, mantener apretado el
   * globo apaga la página: la ventana se achica antes del mouseup y el click
   * ya no cae en el botón.
   * @param {Electron.BrowserWindow} target
   */
  function dockSurfaceHasFocus(target) {
    if (!target || target.isDestroyed()) return false;
    try {
      const focused = BrowserWindow.getFocusedWindow();
      if (focused && focused !== target) return false;
      if (focused === target) return true;
    } catch {
      /* noop */
    }
    try {
      if (target.isFocused()) return true;
    } catch {
      /* noop */
    }
    try {
      const top = target.webContents;
      if (top && !top.isDestroyed() && top.isFocused()) return true;
    } catch {
      /* noop */
    }
    try {
      const views = typeof target.getBrowserViews === 'function' ? target.getBrowserViews() : [];
      for (const view of views) {
        const wc = view && view.webContents;
        if (wc && !wc.isDestroyed() && wc.isFocused()) return true;
      }
    } catch {
      /* noop */
    }
    try {
      const focusedWc = webContents.getFocusedWebContents();
      if (focusedWc && webContentsOwnedBy(target, focusedWc)) return true;
    } catch {
      /* noop */
    }
    return false;
  }

  let blurCollapseTimer = null;
  function cancelBlurCollapse() {
    if (!blurCollapseTimer) return;
    clearTimeout(blurCollapseTimer);
    blurCollapseTimer = null;
  }

  function restoreDockLayer() {
    try {
      if (require('./window-focus').systemDialogOpen()) return;
    } catch {
      /* noop */
    }
    if (!win || win.isDestroyed() || !state.isExpanded || state.docModalOpen) return;
    try {
      if (process.platform === 'win32') win.setAlwaysOnTop(true, 'screen-saver');
      else win.setAlwaysOnTop(true);
    } catch {
      try {
        win.setAlwaysOnTop(true);
      } catch {
        /* noop */
      }
    }
  }

  function onDockFocus() {
    cancelBlurCollapse();
    if (state.reopenHomeOnFocus && Date.now() < (state.reopenHomeAfter || 0)) return;
    const reopen = state.reopenHomeOnFocus === true;
    state.reopenHomeOnFocus = false;
    if (reopen && !state.isExpanded && typeof state.expandDock === 'function') {
      // Al minimizar el mail el dock recibe el foco. Eso no es volver a la home.
      let frozenWeb = false;
      try {
        const surfaces = require('./open-shortcut');
        frozenWeb = surfaces.surfaceFocusIsFrozen() && !surfaces.lastFocusedSurfaceIsHome();
      } catch {
        frozenWeb = false;
      }
      if (frozenWeb) {
        state.reopenHomeOnFocus = false;
      } else {
        // Un clic en un acceso enfoca el dock un instante. Si abrimos ya,
        // se ven las pestañas del perfil de Chrome antes de volver a la ventana.
        const token = Date.now();
        state.expandOnFocusToken = token;
        setTimeout(() => {
          if (state.expandOnFocusToken !== token) return;
          if (state.suppressExpandOnFocusUntil && Date.now() < state.suppressExpandOnFocusUntil) return;
          if (!win || win.isDestroyed() || state.isExpanded) return;
          state.expandDock();
        }, 140);
      }
      return;
    }
    rememberHomeIfShowing();
    restoreDockLayer();
  }

  win.on('focus', onDockFocus);
  try {
    win.webContents.on('focus', onDockFocus);
  } catch {
    /* noop */
  }

  win.on('blur', () => {
    try {
      if (require('./window-focus').systemDialogOpen()) return;
    } catch {
      /* noop */
    }
    // El tour de primera vez vive dentro de esta ventana. En un equipo recién
    // instalado el primer arranque se come el foco con el aviso de firewall de
    // Windows: si acá bajamos la ventana de capa o la colapsamos, el tour se va
    // detrás del resto y el usuario nunca lo ve.
    if (state.onboardingActive) return;
    // Durante el drag nativo de un archivo, soltar sobre WhatsApp/mail enfoca
    // esa ventana. Si cerramos el panel acá, el HWND fullscreen se reacomoda
    // en medio de DoDragDrop y el drop se pierde.
    try {
      if (require('./downloads-manager').isNativeDragActive()) return;
    } catch {
      /* noop */
    }
    if (state.gestureCoachOpen) return;
    // El atajo acaba de abrir la home: Windows devuelve el foco a la app de
    // adelante y este blur no tiene que hundir la ventana ni cerrarla.
    if (state.dockBlurIgnoreUntil && Date.now() < state.dockBlurIgnoreUntil) {
      if (state.isExpanded) restoreDockLayer();
      return;
    }
    // La ventana ocupa toda la pantalla y es transparente. Con always-on-top,
    // el modal de un documento queda pintado encima de las otras apps.
    if (state.isExpanded || state.docModalOpen) {
      try {
        win.setAlwaysOnTop(false);
      } catch {
        /* noop */
      }
    }
    if (!state.isExpanded) return;
    cancelBlurCollapse();
    blurCollapseTimer = setTimeout(() => {
      blurCollapseTimer = null;
      if (!win || win.isDestroyed() || !state.isExpanded) return;
      try {
        if (require('./downloads-manager').isNativeDragActive()) return;
      } catch {
        /* noop */
      }
      if (state.onboardingActive) return;
      if (state.gestureCoachOpen) return;
      if (state.dockBlurIgnoreUntil && Date.now() < state.dockBlurIgnoreUntil) return;
      if (dockSurfaceHasFocus(win)) return;
      const suppressReopen = state.suppressHomeReopenUntil && Date.now() < state.suppressHomeReopenUntil;
      if (suppressReopen) {
        state.reopenHomeOnFocus = false;
      } else {
        state.reopenHomeOnFocus = true;
        state.reopenHomeAfter = Date.now() + 280;
      }
      state.isExpanded = false;
      syncDockSwitcherPresence(win, false);
      applyDockWindowBounds(win, false);
      try {
        win.setIgnoreMouseEvents(true, { forward: true });
      } catch {
        /* noop */
      }
      // El blur la bajó de capa para que el panel abierto no tape otras apps.
      // Cerrada queda solo la franja: sin always-on-top, la ventana web maximizada la tapa.
      if (!state.docModalOpen) {
        try {
          if (process.platform === 'win32') win.setAlwaysOnTop(true, 'screen-saver');
          else win.setAlwaysOnTop(true);
        } catch {
          /* noop */
        }
      }
      try {
        win.webContents.send('sidebar-state', false);
      } catch {
        /* noop */
      }
    }, 180);
  });

  state.mainWindow = win;
  setDockWindow(win);

  return win;
}

module.exports = { createDockWindow, syncDockSwitcherPresence };
