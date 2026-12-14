'use strict';

require('./configure-user-data');

const fs = require('fs');
const path = require('path');
const { app, screen, BrowserWindow, shell, powerMonitor } = require('electron');
const { log } = require('./logger');
const { APP_ID, shellIconPath, installWindowsTaskbarShortcut } = require('./app-identity');

/** Nombre fijo antes de ready: si no, Windows muestra el del ejecutable (Electron) o uno viejo. */
app.setName('inplaize');
/** Windows: nombre/icono correctos en toasts y mejor correlación ventana ↔ notificación (mismo appId que electron-builder). */
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_ID);
  /**
   * Si Chromium marca la ventana como tapada, a veces no la vuelve a pintar
   * al regresar desde otra app: desaparecen la barra y la página (WhatsApp)
   * hasta cerrar y abrir de nuevo.
   */
  const occlusion = 'CalculateNativeWinOcclusion';
  const current = app.commandLine.getSwitchValue('disable-features');
  const parts = current
    ? current
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
    : [];
  if (!parts.includes(occlusion)) parts.push(occlusion);
  app.commandLine.appendSwitch('disable-features', parts.join(','));
}
/**
 * Chromium no comparte la carpeta de datos entre procesos: dos inplaize sobre
 * la misma se pisan la caché, las cookies y el service worker storage. El
 * candado va atado al userData, así que `--user-data-dir` sigue permitiendo
 * levantar una instancia aparte a propósito.
 */
if (!app.requestSingleInstanceLock()) {
  app.exit(0);
  return;
}
const analytics = require('./analytics');
analytics.initAnalytics();
const { createDockWindow } = require('./dock-window');
const { registerIpcHandlers } = require('./ipc-handlers');
const { registerDockGlobalShortcut, unregisterDockGlobalShortcut } = require('./global-hotkey');

const state = {
  mainWindow: null,
  isExpanded: false,
};

function createWindow() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  createDockWindow(display, state);
}

/**
 * Inicio con Windows: un .lnk en la carpeta Inicio es más fiable que solo el registro Run.
 * En modo desarrollo, el ejecutable es electron.exe y hay que pasar la ruta del proyecto.
 */
function enableAutoStart() {
  try {
    if (process.platform === 'win32' && app.isPackaged) {
      try {
        app.setLoginItemSettings({ openAtLogin: false });
      } catch {
        /* evita doble inicio si quedó una entrada vieja en el registro */
      }
      const startupDir = path.join(
        process.env.APPDATA,
        'Microsoft',
        'Windows',
        'Start Menu',
        'Programs',
        'Startup',
      );
      const shortcutPath = path.join(startupDir, 'inplaize.lnk');
      const exe = process.execPath;
      const options = {
        target: exe,
        cwd: path.dirname(exe),
        description: 'inplaize',
        icon: shellIconPath(),
        iconIndex: 0,
        appUserModelId: APP_ID,
      };
      const op = fs.existsSync(shortcutPath) ? 'update' : 'create';
      const ok = shell.writeShortcutLink(shortcutPath, op, options);
      log(`Inicio automático (Windows): acceso directo ${op} → ${shortcutPath} (ok=${ok})`);
      return;
    }

    const settings = {
      openAtLogin: true,
      name: 'inplaize',
      path: process.execPath,
      args: app.isPackaged ? [] : [path.resolve(__dirname, '..')],
    };
    app.setLoginItemSettings(settings);
    const st = app.getLoginItemSettings();
    log(
      `Inicio automático: openAtLogin=${st.openAtLogin} ejecutable=${st.executablePath || '(n/d)'}`,
    );
  } catch (err) {
    log(`No se pudo configurar el inicio automático: ${err?.message || err}`);
  }
}

function launchedForOnboarding(argv) {
  return Array.isArray(argv) && argv.some((arg) => arg === '--onboarding');
}

/** Abrir inplaize de nuevo trae al frente el que ya está corriendo. */
app.on('second-instance', (_event, argv) => {
  const win = state.mainWindow;
  const onboarding = launchedForOnboarding(argv);
  if (onboarding) state.pendingOnboarding = true;
  if (!win || win.isDestroyed()) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (!onboarding) return;
  const send = () => {
    if (!win.isDestroyed()) win.webContents.send('start-onboarding');
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
  else send();
});

app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
  let allow = false;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    allow =
      host === 'localhost' ||
      host === '::1' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      /^127\.\d+\.\d+\.\d+$/.test(host);
  } catch {
    allow = false;
  }
  if (allow) {
    event.preventDefault();
    callback(true);
    return;
  }
  callback(false);
});

state.pendingOnboarding = launchedForOnboarding(process.argv);

app.whenReady().then(() => {
  if (process.platform === 'win32' && !app.isPackaged) {
    const ok = installWindowsTaskbarShortcut();
    log(`Acceso de barra de tareas (inplaize): ok=${ok}`);
  }
  const { raiseAppFromGlobalHotkey } = registerIpcHandlers(state);
  log(`App started — userData: ${app.getPath('userData')}`);
  analytics.track('app_started', { platform: process.platform });
  enableAutoStart();

  createWindow();
  try {
    const { attachStripChromeLock } = require('./strip-chrome-lock-inject');
    // #region agent log
    global.__dbgDock17201a = () => { try { const d = require('./dock-window-bridge').getDockWindow(); if (!d || d.isDestroyed()) return null; return { id: d.id, aot: d.isAlwaysOnTop(), vis: d.isVisible(), min: d.isMinimized(), b: d.getBounds() }; } catch (e) { return 'err'; } };
    global.__dbg17201a = (hyp, loc, msg, data) => { fetch('http://127.0.0.1:7829/ingest/7f36440f-6e30-4c05-83b0-0a8588df02f2',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'17201a'},body:JSON.stringify({sessionId:'17201a',runId:'run3',hypothesisId:hyp,location:loc,message:msg,data:{...data,dock:global.__dbgDock17201a()},timestamp:Date.now()})}).catch(()=>{}); };
    const dbgWatch17201a = (win) => { try { const rep = (ev) => { try { if (win.isDestroyed()) return; const dk = require('./dock-window-bridge').getDockWindow(); if (dk === win) { global.__dbg17201a('A,B', 'index.js:win-event', 'DOCK ' + ev, {}); return; } global.__dbg17201a('A,B,C,D', 'index.js:win-event', 'ventana ' + ev, { id: win.id, url: win.webContents && !win.webContents.isDestroyed() ? win.webContents.getURL().slice(-40) : '', key: String(win.__usualDeskWebMapKey || win.__usualDeskShortcutLabel || ''), b: win.getBounds(), vis: win.isVisible(), aot: win.isAlwaysOnTop(), max: win.isMaximized(), focused: win.isFocused() }); } catch (e) {} }; for (const ev of ['show', 'hide', 'minimize', 'restore', 'maximize', 'unmaximize', 'focus', 'blur', 'always-on-top-changed', 'resized', 'moved']) win.on(ev, () => rep(ev)); } catch (e) {} };
    // #endregion
    app.on('browser-window-created', (_e, win) => {
      // #region agent log
      dbgWatch17201a(win);
      // #endregion
      if (win && !win.isDestroyed()) attachStripChromeLock(win.webContents);
    });
    BrowserWindow.getAllWindows().forEach((win) => {
      // #region agent log
      dbgWatch17201a(win);
      // #endregion
      if (win && !win.isDestroyed()) attachStripChromeLock(win.webContents);
    });
  } catch {
    /* noop */
  }
  // #region agent log
  fetch('http://127.0.0.1:7829/ingest/7f36440f-6e30-4c05-83b0-0a8588df02f2',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'86c515'},body:JSON.stringify({sessionId:'86c515',runId:'post-fix',hypothesisId:'A',location:'main/index.js:179',message:'arranque sin barrido de reposo',data:{barridoDeReposo:(()=>{try{require.resolve('./web-hibernation');return true;}catch(e){return false;}})()},timestamp:Date.now()})}).catch(()=>{});
  // #endregion
  require('./process-report').startProcessReports();
  require('./usage-snapshot').startUsageSnapshots();

  registerDockGlobalShortcut(state, raiseAppFromGlobalHotkey, createWindow);

  try {
    powerMonitor.on('resume', () => {
      registerDockGlobalShortcut(state, raiseAppFromGlobalHotkey, createWindow);
      try {
        require('./detached-web-frame').repaintHostsAfterOcclusion();
      } catch {
        /* la ventana se vuelve a pintar al enfocarla */
      }
    });
  } catch {
    /* powerMonitor no disponible en algunos entornos */
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  unregisterDockGlobalShortcut();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
