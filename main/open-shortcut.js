'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { shell, BrowserWindow, session, app, webContents } = require('electron');
const { isProcessRunning, focusWindowByProcess } = require('./process-utils');
const { partitionFromSessionId, sanitizeSessionId } = require('./session-partition');
const { webMapKey, normalizeUrlKey } = require('./web-map-key');
const {
  broadcastShortcutTitleBadge,
  broadcastOpenWebWindowKeys,
} = require('./dock-window-bridge');
const { focusAppWindow } = require('./window-focus');

/**
 * Ruta absoluta a un icono en disco para `BrowserWindow.setIcon` (PNG/ICO…), o null.
 * @param {import('./shortcuts-store').Shortcut | Record<string, unknown>} shortcut
 * @returns {string | null}
 */
function resolveShortcutIconPathForWindow(shortcut) {
  if (!shortcut || typeof shortcut !== 'object') return null;
  const icon = typeof shortcut.icon === 'string' ? shortcut.icon.trim() : '';
  if (!icon || /^https?:\/\//i.test(icon) || icon.startsWith('data:')) return null;
  let root;
  try {
    root = app.getAppPath();
  } catch {
    root = path.join(__dirname, '..');
  }
  const normalized = icon.replace(/\\/g, '/');
  const abs = path.isAbsolute(icon) ? icon : path.join(root, normalized.replace(/^\//, ''));
  try {
    if (fs.existsSync(abs) && /\.(png|ico|jpe?g|gif|webp)$/i.test(abs)) return abs;
  } catch {
    return null;
  }
  return null;
}

/** Solo depuración: volcado en toasts nativos + archivo (ver buildWebNotificationPatchScript). */
const DEBUG_DUMP_WEB_NOTIFICATION_IN_TOAST = false;

/**
 * @param {boolean} custom true = notificación amigable en el panel, sin toast de Windows
 * @param {boolean} debug volcado técnico en toasts nativos (si custom es false)
 */
function buildWebNotificationPatchScript(custom, debug) {
  const C = custom ? 'true' : 'false';
  const D = debug ? 'true' : 'false';
  return `(function(){
try{
  var Native=window.Notification;
  if(!Native||typeof Native!=='function')return;
  if(!window.__usualDeskNativeNotification)window.__usualDeskNativeNotification=Native;
  var VER=6;
  if(window.__usualDeskNotifyPatch&&window.__usualDeskNotifyVer===VER)return;
  if(window.__usualDeskNotifyPatch){
    try{window.Notification=window.__usualDeskNativeNotification;}catch(e){}
    delete window.__usualDeskNotifyPatch;
    delete window.__usualDeskNotifyVer;
  }
  window.__usualDeskNotifyPatch=true;
  window.__usualDeskNotifyVer=VER;
  var N=Native;
  var CUSTOM=${C};
  var DEBUG=${D};
  function onNativeClick(){
    try{
      if(typeof window.__usualDeskOnNotificationClick==='function')window.__usualDeskOnNotificationClick();
    }catch(e){}
  }
  function ser(title,opts){
    opts=opts||{};
    var lines=['title: '+String(title)];
    var done=Object.create(null);
    function add(k,v){
      if(v===undefined)return;
      done[k]=1;
      try{
        if(k==='actions'&&Array.isArray(v)){
          v=v.map(function(a){return{action:a.action,title:a.title,icon:a.icon};});
        }
        lines.push(k+': '+(typeof v==='object'?JSON.stringify(v):String(v)));
      }catch(e){lines.push(k+': [...]');}
    }
    var std=['body','icon','badge','image','tag','silent','requireInteraction','timestamp','dir','lang','renotify','vibrate'];
    for(var si=0;si<std.length;si++){
      var sk=std[si];
      if(Object.prototype.hasOwnProperty.call(opts,sk))add(sk,opts[sk]);
    }
    if(Object.prototype.hasOwnProperty.call(opts,'data'))add('data',opts.data);
    for(var p in opts){
      if(done[p])continue;
      try{add(p,opts[p]);}catch(e){}
    }
    return lines.join('\\n');
  }
  function splitDump(full){
    var maxC=420;
    var maxParts=32;
    var parts=[];
    var i=0;
    while(i<full.length&&parts.length<maxParts){
      var end=Math.min(i+maxC,full.length);
      if(end<full.length){
        var br=full.lastIndexOf('\\n',end);
        var sp=full.lastIndexOf(' ',end);
        if(br>i+30)end=br+1;
        else if(sp>i+40)end=sp+1;
      }
      parts.push(full.slice(i,end));
      i=end;
    }
    if(i<full.length&&parts.length){
      parts[parts.length-1]+='\\n… (+'+(full.length-i)+' chars → last-web-notification-dump.txt)';
    }
    return parts;
  }
  function makeInAppMock(title,opts){
    opts=opts||{};
    var listeners={};
    function addL(t,fn){
      if(!listeners[t])listeners[t]=[];
      listeners[t].push(fn);
    }
    function fire(t){
      var arr=listeners[t]||[];
      for(var i=0;i<arr.length;i++){
        try{arr[i].call(mock,{preventDefault:function(){}});}catch(e){}
      }
      if(t==='click'&&typeof mock.onclick==='function'){
        try{mock.onclick();}catch(e){}
      }
    }
    var id='udn-'+Date.now()+'-'+Math.floor(Math.random()*1e9);
    var mock={
      onclick:null,
      title:String(title),
      body:opts.body!=null?String(opts.body):'',
      tag:opts.tag!=null?String(opts.tag):'',
      icon:opts.icon||'',
      data:opts.data,
      addEventListener:function(t,fn){addL(t,fn);},
      removeEventListener:function(t,fn){
        var a=listeners[t];
        if(!a)return;
        var j=a.indexOf(fn);
        if(j>=0)a.splice(j,1);
      },
      close:function(){
        try{
          if(typeof window.__usualDeskDismissInAppNotification==='function')
            window.__usualDeskDismissInAppNotification(id);
        }catch(e){}
      },
      dispatchEvent:function(ev){
        if(ev&&ev.type==='click')fire('click');
        return true;
      }
    };
    try{
      if(typeof window.__usualDeskEmitInAppNotification==='function'){
        window.__usualDeskEmitInAppNotification(id,{
          title:mock.title,
          body:mock.body,
          icon:mock.icon,
          image:opts.image||'',
          tag:mock.tag,
          data:opts.data,
          silent:!!opts.silent,
          requireInteraction:!!opts.requireInteraction
        });
      }
    }catch(e){}
    return mock;
  }
  function W(title,opts){
    opts=opts||{};
    if(CUSTOM)return makeInAppMock(title,opts);
    if(!DEBUG){
      var n=new N(title,opts);
      n.addEventListener('click',onNativeClick);
      return n;
    }
    var full='[Volcado íntegro: last-web-notification-dump.txt]\\n\\n'+ser(title,opts);
    try{
      if(typeof window.__usualDeskSaveNotificationDump==='function'){
        window.__usualDeskSaveNotificationDump(full);
      }
    }catch(e1){}
    var parts=splitDump(full);
    if(parts.length===0)parts=['(vacío)'];
    var tagBase='udbg'+Date.now()+'-';
    var first=null;
    function optsForChunk(bodyPart,idx,total){
      var o={body:bodyPart,tag:tagBase+idx,requireInteraction:idx===total-1};
      if(opts.silent===true)o.silent=true;
      if(opts.icon)o.icon=opts.icon;
      if(opts.image)o.image=opts.image;
      if(opts.badge)o.badge=opts.badge;
      return o;
    }
    function makeOne(idx){
      var total=parts.length;
      var t=String(title)+(total>1?' ('+(idx+1)+'/'+total+')':'');
      var nn=new N(t,optsForChunk(parts[idx],idx,total));
      nn.addEventListener('click',onNativeClick);
      if(idx===0)first=nn;
    }
    for(var jj=0;jj<parts.length;jj++){
      if(jj===0)makeOne(0);
      else{(function(ix){setTimeout(function(){makeOne(ix);},ix*220);})(jj);}
    }
    return first;
  }
  W.permission=N.permission;
  W.requestPermission=N.requestPermission.bind(N);
  window.Notification=W;
}catch(e){}
})();`;
}

function runWebNotificationInject(webContents) {
  const custom = false;
  const script = buildWebNotificationPatchScript(custom, DEBUG_DUMP_WEB_NOTIFICATION_IN_TOAST);
  return webContents.executeJavaScript(script).catch(() => {});
}

/**
 * @param {Electron.WebContents} webContents
 */
function attachWebNotificationClickFocus(webContents) {
  if (webContents.__usualDeskNotifyInjectBound) {
    runWebNotificationInject(webContents);
    return;
  }
  webContents.__usualDeskNotifyInjectBound = true;
  const run = () => runWebNotificationInject(webContents);
  webContents.on('dom-ready', run);
  webContents.on('did-finish-load', run);
}

function refreshWebNotificationPatches() {
  for (const win of webWindowsByUrlKey.values()) {
    if (win.isDestroyed()) continue;
    const wc = getHostedWebContents(win) || win.webContents;
    runWebNotificationInject(wc);
  }
}

/**
 * Primera aparición de (número) en el título; usado por Gmail, WhatsApp Web, etc.
 * @param {string} title
 * @returns {number | null}
 */
function parseParenCount(title) {
  const m = String(title).match(/\((\d+)\)/);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return n;
}

/**
 * @param {Electron.BrowserWindow} win
 * @param {string} shortcutId
 */
function pushTitleBadgeFromWindow(win, shortcutId) {
  if (win.isDestroyed()) return;
  const wc = getHostedWebContents(win);
  let title = '';
  try {
    title = wc && !wc.isDestroyed() ? wc.getTitle() : win.getTitle();
  } catch {
    title = '';
  }
  broadcastShortcutTitleBadge(shortcutId, parseParenCount(title));
}

/**
 * @param {Electron.WebContents} webContents
 * @param {string} shortcutId
 */
function attachWebContentsTitleBadge(webContents, shortcutId) {
  if (webContents.__usualDeskTitleBadgeAttached) return;
  webContents.__usualDeskTitleBadgeAttached = true;

  webContents.on('page-title-updated', (_event, title) => {
    const count = parseParenCount(title);
    broadcastShortcutTitleBadge(shortcutId, count);
  });

  webContents.once('did-finish-load', () => {
    if (webContents.isDestroyed()) return;
    try {
      broadcastShortcutTitleBadge(shortcutId, parseParenCount(webContents.getTitle()));
    } catch {
      broadcastShortcutTitleBadge(shortcutId, null);
    }
  });
}

/**
 * Escucha cambios de título de la ventana web y actualiza el badge en el dock.
 * @param {Electron.BrowserWindow} win
 * @param {string} shortcutId
 */
function attachWebWindowTitleBadge(win, shortcutId) {
  const wc = getHostedWebContents(win) || win.webContents;
  attachWebContentsTitleBadge(wc, shortcutId);
}

/**
 * Web embebido en la ventana shell (BrowserView).
 * @param {Electron.WebContents} webContents
 * @param {{ id?: string, name?: string, url?: string, sessionId?: string }} shortcut
 * @param {string} mapKey
 */
function attachWebShortcutEmbeddedWebContents(webContents, shortcut, mapKey) {
  webContents.__usualDeskWebMapKey = mapKey;
  attachWebNotificationClickFocus(webContents);
  webContents.setWindowOpenHandler((details) => {
    const { url, disposition } = details;
    if (!url || /^chrome[-:]/i.test(url) || url.startsWith('about:blank')) {
      return { action: 'deny' };
    }
    // Popups del servicio → sub-pestaña en su propia ventana (misma partition,
    // así comparten sesión/autenticación). Respondemos `allow` + `createWindow`
    // para que la página reciba un WindowProxy válido y no crea que hay un
    // bloqueador de popups. Fallbacks: loose-nav (modo shell) o navegador externo.
    const host = webWindowsByUrlKey.get(mapKey);
    if (host && !host.isDestroyed() && host.__usualDeskDetachedChromeHost) {
      try {
        return require('./detached-web-frame').subTabWindowOpenResponse(host, details);
      } catch {
        /* cae al fallback de abajo */
      }
    }
    const background =
      disposition === 'background-tab' ||
      disposition === 'save-to-disk' ||
      disposition === 'other';
    setImmediate(() => {
      try {
        require('./loose-nav-window')
          .openTabFromUrl(url, { background, partition: partitionFromSessionId(shortcut.sessionId) })
          .catch(() => {
            try {
              shell.openExternal(url);
            } catch {
              /* noop */
            }
          });
      } catch {
        try {
          shell.openExternal(url);
        } catch {
          /* noop */
        }
      }
    });
    return { action: 'deny' };
  });
  attachWebContentsTitleBadge(webContents, shortcut.id);
}

/**
 * WhatsApp Web rechaza el UA por defecto de Electron. Usamos la misma versión
 * de Chromium que el binario para que coincida con las capacidades reales.
 */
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

/** @type {Map<string, Electron.BrowserWindow>} */
const webWindowsByUrlKey = new Map();

/** Última ventana web enfocada (Ctrl+Alt+D la trae al frente sin abrir el panel del dock). */
/** @type {string | null} */
let lastFocusedWebMapKey = null;

/**
 * La home (panel del dock) cuenta como una ventana más.
 * `web` = última superficie fue una ventana web; `shell` = el contenedor; `home` = la home.
 * @type {'home' | 'web' | 'shell' | null}
 */
let lastFocusedSurfaceKind = null;

/** Hasta esta marca, un focus espurio (minimizar el mail, etc.) no pisa la home. */
let ignoreSurfaceUntil = 0;
/** Acceso que el usuario acaba de abrir. El focus de la otra ventana no lo pisa. */
let explicitWebMapKey = '';
let explicitWebMapKeyUntil = 0;

function pinExplicitWebMapKey(mapKey) {
  if (!mapKey || typeof mapKey !== 'string') return;
  explicitWebMapKey = mapKey;
  explicitWebMapKeyUntil = Date.now() + 700;
}

function getLastFocusedChromeWindow() {
  if (!lastFocusedWebMapKey) return null;
  const win = webWindowsByUrlKey.get(lastFocusedWebMapKey);
  if (!win || win.isDestroyed() || !win.__usualDeskDetachedChromeHost) return null;
  return win;
}

function setLastFocusedWebMapKey(mapKey) {
  if (!mapKey || typeof mapKey !== 'string') return;
  if (Date.now() < ignoreSurfaceUntil) return;
  if (explicitWebMapKey && Date.now() < explicitWebMapKeyUntil && mapKey !== explicitWebMapKey) return;
  const changed = lastFocusedWebMapKey !== mapKey;
  lastFocusedWebMapKey = mapKey;
  lastFocusedSurfaceKind = 'web';
  // Solo reenviar al dock si esta clave es una ventana suelta conocida.
  // Si el shell es dueño de la franja, él ya manda keys + activeKey.
  if (changed && webWindowsByUrlKey.has(mapKey)) syncOpenWebKeysToDock();
}

/**
 * La ventana web que tiene el foco ahora, si es de inplaize.
 * @returns {string | null}
 */
function focusedWebMapKey() {
  let focusedWc = null;
  try {
    focusedWc = webContents.getFocusedWebContents();
  } catch {
    focusedWc = null;
  }
  if (focusedWc && !focusedWc.isDestroyed()) {
    for (const [mapKey, win] of webWindowsByUrlKey) {
      if (!win || win.isDestroyed()) continue;
      try {
        if (win.webContents === focusedWc) return mapKey;
      } catch {
        /* noop */
      }
      if (getHostedWebContents(win) === focusedWc) return mapKey;
    }
  }
  let focusedWin = null;
  try {
    focusedWin = BrowserWindow.getFocusedWindow();
  } catch {
    focusedWin = null;
  }
  if (focusedWin && !focusedWin.isDestroyed()) {
    for (const [mapKey, win] of webWindowsByUrlKey) {
      if (win === focusedWin) return mapKey;
    }
  }
  for (const [mapKey, win] of webWindowsByUrlKey) {
    if (!win || win.isDestroyed()) continue;
    try {
      if (win.isFocused()) return mapKey;
    } catch {
      /* noop */
    }
    const wc = getHostedWebContents(win) || win.webContents;
    try {
      if (wc && !wc.isDestroyed() && wc.isFocused()) return mapKey;
    } catch {
      /* noop */
    }
  }
  return null;
}

/**
 * Foto de lo que el usuario está mirando, tomada al pulsar el atajo
 * (antes de que minimizar mueva el foco).
 * @param {Electron.BrowserWindow | null | undefined} dockWin
 * @param {boolean} homeExpanded
 * @returns {{ kind: 'web', mapKey: string } | { kind: 'home' } | null}
 */
function captureFrontInplaizeSurface(dockWin, homeExpanded) {
  const mapKey = focusedWebMapKey();
  if (mapKey) return { kind: 'web', mapKey };
  if (!homeExpanded || !dockWin || dockWin.isDestroyed()) return null;
  return { kind: 'home' };
}

/**
 * El atajo acaba de ocultar esta ventana web: queda como la que hay que
 * restaurar, y el foco que cae en la home al minimizar no la pisa.
 * @param {string} mapKey
 * @param {{ holdMs?: number }} [opts]
 */
function pinWebSurface(mapKey, opts) {
  if (!mapKey || typeof mapKey !== 'string') return;
  lastFocusedWebMapKey = mapKey;
  lastFocusedSurfaceKind = 'web';
  const holdMs = opts && typeof opts.holdMs === 'number' ? opts.holdMs : 0;
  if (holdMs > 0) ignoreSurfaceUntil = Date.now() + holdMs;
}

function surfaceFocusIsFrozen() {
  return Date.now() < ignoreSurfaceUntil;
}

/**
 * @param {{ holdMs?: number }} [opts] holdMs bloquea que otra ventana pise esta elección al ocultar.
 */
function markHomeAsLastFocusedSurface(opts) {
  const holdMs = opts && typeof opts.holdMs === 'number' ? opts.holdMs : 0;
  // Un focus de la home disparado al minimizar el mail no puede borrar la ventana fijada.
  if (holdMs <= 0 && Date.now() < ignoreSurfaceUntil) return;
  lastFocusedSurfaceKind = 'home';
  if (holdMs > 0) ignoreSurfaceUntil = Date.now() + holdMs;
}

function markShellAsLastFocusedSurface() {
  if (Date.now() < ignoreSurfaceUntil) return;
  lastFocusedSurfaceKind = 'shell';
}

function lastFocusedSurfaceIsHome() {
  return lastFocusedSurfaceKind === 'home';
}

/**
 * @param {Electron.BrowserWindow} win
 * @param {string} mapKey
 */
function wireWebWindowFocusTracking(win, mapKey) {
  if (!win || win.isDestroyed() || win.__usualDeskFocusTrackingWire) return;
  win.__usualDeskFocusTrackingWire = true;
  const bump = () => setLastFocusedWebMapKey(mapKey);
  win.on('focus', bump);
  try {
    win.webContents.on('focus', bump);
  } catch {
    /* noop */
  }
  function wireHosted() {
    const h = getHostedWebContents(win);
    if (h && !h.isDestroyed() && !h.__usualDeskLastFocusBump) {
      h.__usualDeskLastFocusBump = true;
      h.on('focus', bump);
    }
  }
  wireHosted();
  win.on('show', wireHosted);
}

/**
 * Atajo global: enfoca la última ventana web de inplaize (o cualquiera abierta como respaldo).
 * @returns {boolean}
 */
function focusLastWebWindowFromHotkey() {
  const tryKey = (k) => {
    if (!k || typeof k !== 'string') return false;
    if (!webWindowsByUrlKey.has(k)) return false;
    return focusWebWindowByMapKey(k);
  };
  if (tryKey(lastFocusedWebMapKey)) return true;
  const keys = [...webWindowsByUrlKey.keys()];
  for (let i = keys.length - 1; i >= 0; i--) {
    if (tryKey(keys[i])) return true;
  }
  return false;
}

/**
 * ¿Alguna ventana web (o su contenido hospedado) tiene foco ahora mismo?
 * @returns {boolean}
 */
function anyWebWindowFocused() {
  for (const win of webWindowsByUrlKey.values()) {
    if (!win || win.isDestroyed()) continue;
    try {
      if (win.isFocused()) return true;
    } catch {
      /* noop */
    }
    const wc = getHostedWebContents(win) || win.webContents;
    try {
      if (wc && !wc.isDestroyed() && wc.isFocused()) return true;
    } catch {
      /* noop */
    }
  }
  return false;
}

/**
 * Minimiza todas las ventanas web abiertas (simula minimizar la aplicación entera).
 * @returns {boolean} true si minimizó al menos una
 */
function minimizeAllWebWindows() {
  let any = false;
  for (const win of webWindowsByUrlKey.values()) {
    if (!win || win.isDestroyed()) continue;
    try {
      if (!win.isMinimized()) {
        win.minimize();
        any = true;
      }
    } catch {
      /* noop */
    }
  }
  return any;
}

/**
 * Contenido web real cuando la ventana usa marco + BrowserView (franja de iconos).
 * @param {Electron.BrowserWindow} win
 * @returns {Electron.WebContents | null}
 */
function getHostedWebContents(win) {
  if (!win || win.isDestroyed()) return null;
  const h = win.__usualDeskHostedWebContents;
  if (h && !h.isDestroyed()) return h;
  return null;
}

/** Particiones en las que ya instalamos comprobación de permiso `notifications`. */
const webPartitionsWithNotificationHandlers = new Set();

/**
 * Deniega permisos de notificación del navegador cuando el acceso tiene notificaciones apagadas.
 * @param {string} partition
 */
function installWebNotificationPermissionHandlers(partition) {
  try {
    require('./downloads-manager').registerDownloadsForPartition(partition);
  } catch {
    /* descargas centralizadas: no crítico */
  }
  if (webPartitionsWithNotificationHandlers.has(partition)) return;
  webPartitionsWithNotificationHandlers.add(partition);
  const ses = session.fromPartition(partition);
  require('./chrome-identity').applyChromeIdentity(ses);

  function notificationsMutedForContents(webContents) {
    if (!webContents || webContents.isDestroyed()) return false;
    if (webContents.__usualDeskNotificationsMuted === true) return true;
    const win = BrowserWindow.fromWebContents(webContents);
    if (!win || win.isDestroyed()) return false;
    return win.__usualDeskNotificationsMuted === true;
  }

  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'notifications' && notificationsMutedForContents(webContents)) {
      callback(false);
      return;
    }
    callback(true);
  });
}

function syncOpenWebKeysToDock() {
  broadcastOpenWebWindowKeys([...webWindowsByUrlKey.keys()], lastFocusedWebMapKey);
  try {
    require('./detached-web-frame').broadcastChromeToAllDetachedHosts();
  } catch {
    /* noop */
  }
}

/**
 * Silencio de audio/notificaciones que corresponde ahora (el Modo Foco pisa lo guardado).
 * @param {{ audioMuted?: boolean, notificationsMuted?: boolean }} shortcut
 * @param {string} mapKey
 * @returns {{ audioMuted: boolean, notificationsMuted: boolean }}
 */
function desiredWebMuteState(shortcut, mapKey) {
  let focusOverride = null;
  try {
    focusOverride = require('./focus-mode').getRuntimeOverride(mapKey);
  } catch {
    focusOverride = null;
  }
  return {
    notificationsMuted: focusOverride
      ? focusOverride.notificationsMuted
      : shortcut.notificationsMuted === true,
    audioMuted: focusOverride ? focusOverride.audioMuted : !!shortcut.audioMuted,
  };
}

/**
 * Registra la ventana web antes de terminar de cargar (para la franja de iconos y el dock).
 * @param {string} mapKey
 * @param {Electron.BrowserWindow} win
 */
function setWebWindowForMapKey(mapKey, win) {
  webWindowsByUrlKey.set(mapKey, win);
  syncOpenWebKeysToDock();
}

/**
 * @param {string} mapKey
 */
function deleteWebWindowForMapKey(mapKey) {
  webWindowsByUrlKey.delete(mapKey);
  if (lastFocusedWebMapKey === mapKey) {
    lastFocusedWebMapKey = null;
    const remaining = [...webWindowsByUrlKey.keys()];
    if (remaining.length) lastFocusedWebMapKey = remaining[remaining.length - 1];
  }
  syncOpenWebKeysToDock();
}

function getOpenWebWindowKeys() {
  return [...webWindowsByUrlKey.keys()];
}

/**
 * Silencia o activa audio de la ventana web abierta para este acceso (si existe).
 * @param {{ type?: string, sessionId?: string, url?: string }} shortcut
 * @param {boolean} muted
 */
function setWebShortcutAudioMuted(shortcut, muted) {
  if (!shortcut || shortcut.type !== 'web') return;
  const mapKey = webMapKey(shortcut);
  const win = webWindowsByUrlKey.get(mapKey);
  if (win && !win.isDestroyed()) {
    const wc = getHostedWebContents(win) || win.webContents;
    wc.setAudioMuted(!!muted);
  }
}

/**
 * Actualiza el flag en la ventana abierta (los handlers de permiso lo leen al pedir/comprobar notificaciones).
 * @param {{ type?: string, sessionId?: string, url?: string }} shortcut
 * @param {boolean} muted true = notificaciones del sitio desactivadas
 */
function setWebShortcutNotificationsMuted(shortcut, muted) {
  if (!shortcut || shortcut.type !== 'web') return;
  const mapKey = webMapKey(shortcut);
  const win = webWindowsByUrlKey.get(mapKey);
  if (win && !win.isDestroyed()) {
    win.__usualDeskNotificationsMuted = !!muted;
  }
}

/**
 * Misma URL (sin hash, sin barra final) → reutiliza la ventana y la enfoca.
 */
async function openWebShortcut(shortcut) {
  const partition = partitionFromSessionId(shortcut.sessionId);
  const mapKey = webMapKey(shortcut);
  const { notificationsMuted: desiredNotificationsMuted, audioMuted: desiredAudioMuted } =
    desiredWebMuteState(shortcut, mapKey);
  let win = webWindowsByUrlKey.get(mapKey);
  if (win && !win.isDestroyed()) {
    try {
      require('./embed-app-host').suspendOnHost(win);
    } catch {
      /* seguir a la página aunque el embebido no esté cargado */
    }
    installWebNotificationPermissionHandlers(partition);
    win.__usualDeskWebMapKey = mapKey;
    win.__usualDeskShortcutLabel = shortcut.name || 'Web';
    win.__usualDeskShortcut = shortcut;
    const frame = require('./detached-web-frame');
    // #region agent log
    try{const h=getHostedWebContents(win);fetch('http://127.0.0.1:7829/ingest/7f36440f-6e30-4c05-83b0-0a8588df02f2',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'86c515'},body:JSON.stringify({sessionId:'86c515',runId:'post-fix',hypothesisId:'C',location:'main/open-shortcut.js:775',message:'reabrir acceso: ventana reutilizada',data:{mapKey:String(mapKey||''),paginaViva:!!h,minutosDeVida:win.__usualDeskDebugPageBornAt?Math.round((Date.now()-win.__usualDeskDebugPageBornAt)/60000):null,visible:win.isVisible(),minimizada:win.isMinimized()},timestamp:Date.now()})}).catch(()=>{});}catch(e){}
    // #endregion
    if (win.isFullScreen()) win.setFullScreen(false);
    pinExplicitWebMapKey(mapKey);
    focusAppWindow(win);
    try {
      frame.nudgeDetachedHost(win);
    } catch {
      /* la ventana igual queda adelante */
    }
    win.__usualDeskNotificationsMuted = desiredNotificationsMuted;
    const hosted = getHostedWebContents(win);
    if (hosted) hosted.setAudioMuted(desiredAudioMuted);
    else win.webContents.setAudioMuted(desiredAudioMuted);
    pushTitleBadgeFromWindow(win, shortcut.id);
    wireWebWindowFocusTracking(win, mapKey);
    setLastFocusedWebMapKey(mapKey);
    syncOpenWebKeysToDock();
    return;
  }

  installWebNotificationPermissionHandlers(partition);

  if (isWhatsAppWeb(shortcut.url)) {
    session.fromPartition(partition).setUserAgent(chromeLikeUserAgent());
  }

  pinExplicitWebMapKey(mapKey);
  win = await require('./detached-web-frame').createDetachedWebHostWindow(shortcut, mapKey, partition);

  win.__usualDeskNotificationsMuted = desiredNotificationsMuted;
  win.__usualDeskWebMapKey = mapKey;
  win.__usualDeskShortcutLabel = shortcut.name || 'Web';
  try {
    const hosted = getHostedWebContents(win);
    if (hosted) hosted.setAudioMuted(desiredAudioMuted);
    else win.webContents.setAudioMuted(desiredAudioMuted);
  } catch {
    /* noop */
  }

  win.on('closed', () => {
    deleteWebWindowForMapKey(mapKey);
    broadcastShortcutTitleBadge(shortcut.id, null);
  });

  wireWebWindowFocusTracking(win, mapKey);
  setLastFocusedWebMapKey(mapKey);
}

const workspaceOpenInflight = new Map();

function workspaceWindowKey(id) {
  return `workspace:${String(id || '')}`;
}

function tabCoversWorkspaceMember(tab, member, hostPartition) {
  const wantUrl = normalizeUrlKey(member.url || '');
  if (!wantUrl) return false;
  const wantPart = partitionFromSessionId(member.sessionId);
  const tabPart = (tab && tab.partition) || hostPartition;
  if (tabPart !== wantPart) return false;
  const pinned = tab && tab.workspaceUrl ? normalizeUrlKey(tab.workspaceUrl) : '';
  if (pinned === wantUrl) return true;
  return normalizeUrlKey((tab && tab.url) || '') === wantUrl;
}

function stampWorkspaceTab(tab, member) {
  if (!tab || !member) return;
  tab.workspaceUrl = member.url;
  tab.partition = partitionFromSessionId(member.sessionId);
  if (tab.sleeping && member.name) tab.title = String(member.name);
}

/**
 * Un toque en la carpeta abre cada página del workspace como pestaña
 * de una sola ventana. Las apps de escritorio se lanzan aparte.
 * @param {import('./shortcuts-store').Shortcut | Record<string, unknown>} workspace
 */
async function openWorkspaceTabs(workspace) {
  const key = workspaceWindowKey(workspace && workspace.id);
  const inflight = workspaceOpenInflight.get(key);
  if (inflight) {
    await inflight.catch(() => {});
    return openWorkspaceTabs(workspace);
  }
  const job = openWorkspaceTabsNow(workspace, key);
  workspaceOpenInflight.set(key, job);
  try {
    await job;
  } finally {
    if (workspaceOpenInflight.get(key) === job) workspaceOpenInflight.delete(key);
  }
}

/**
 * @param {import('./shortcuts-store').Shortcut | Record<string, unknown>} workspace
 * @param {string} mapKey
 */
async function openWorkspaceTabsNow(workspace, mapKey) {
  const members = Array.isArray(workspace.members) ? workspace.members : [];
  const webs = members.filter(
    (member) =>
      member &&
      member.type !== 'app' &&
      member.type !== 'workspace' &&
      typeof member.url === 'string' &&
      /^https?:\/\//i.test(member.url.trim()),
  );
  const apps = members.filter((member) => member && member.type === 'app');

  for (const app of apps) {
    try {
      await openShortcut(app);
    } catch {
      /* una app que no arranca no impide abrir el resto */
    }
  }
  if (!webs.length) return;

  const first = webs[0];
  const partition = partitionFromSessionId(first.sessionId);
  const frame = require('./detached-web-frame');
  let win = webWindowsByUrlKey.get(mapKey);

  if (!win || win.isDestroyed()) {
    const hostShortcut = {
      id: first.id,
      type: 'web',
      name: first.name || workspace.name || 'Web',
      url: first.url.trim(),
      sessionId: first.sessionId || '',
      audioMuted: first.audioMuted === true,
      notificationsMuted: first.notificationsMuted === true,
    };
    win = await frame.createDetachedWebHostWindow(hostShortcut, mapKey, partition);
    win.__usualDeskShortcutLabel = workspace.name || hostShortcut.name || 'Workspace';
    const state = win.__usualDeskTabState;
    const main = state && state.tabs.get(state.mainId);
    stampWorkspaceTab(main, first);
    win.on('closed', () => {
      deleteWebWindowForMapKey(mapKey);
    });
    wireWebWindowFocusTracking(win, mapKey);
  }

  win.__usualDeskWorkspace = true;
  const state = win.__usualDeskTabState;
  const openings = [];
  for (const member of webs) {
    if (!state) break;
    let covered = false;
    for (const tab of state.tabs.values()) {
      if (!tabCoversWorkspaceMember(tab, member, state.partition)) continue;
      stampWorkspaceTab(tab, member);
      covered = true;
      break;
    }
    if (covered) continue;
    openings.push(
      frame
        .openSubTabInHost(win, member.url.trim(), {
          background: true,
          asleep: true,
          title: member.name || '',
          partition: partitionFromSessionId(member.sessionId),
        })
        .then((tabId) => {
          stampWorkspaceTab(state.tabs.get(tabId), member);
        }),
    );
  }
  await Promise.all(openings);

  try {
    require('./embed-app-host').suspendOnHost(win);
  } catch {
    /* la ventana igual se enfoca si no hay una app embebida */
  }
  focusWebWindowByMapKey(mapKey);
  setLastFocusedWebMapKey(mapKey);
  syncOpenWebKeysToDock();
}

async function openShortcut(shortcut) {
  if (shortcut && shortcut.type === 'workspace') {
    await openWorkspaceTabs(shortcut);
    return;
  }

  if (shortcut.type === 'app') {
    if (process.platform === 'win32') {
      try {
        const embedded = await require('./embed-app-host').openEmbeddedApp(shortcut);
        if (embedded) return;
      } catch (err) {
        const { log } = require('./logger');
        log(`[embed-app] no se pudo embeber, se abre aparte: ${err && err.message ? err.message : err}`);
      }
    }

    const targetPath = shortcut.url;
    if (path.extname(targetPath).toLowerCase() === '.lnk') {
      await shell.openPath(targetPath);
      return;
    }

    const exeName = path.basename(targetPath);
    const processName = path.parse(exeName).name;

    const running = await isProcessRunning(exeName);
    if (running) {
      focusWindowByProcess(processName);
      return;
    }

    const appDir = path.dirname(targetPath);
    try {
      spawn(targetPath, [], { detached: true, stdio: 'ignore', cwd: appDir }).unref();
    } catch {
      await shell.openPath(targetPath);
    }
    return;
  }

  if (shortcut.type === 'loose') {
    await require('./loose-nav-window').enterLooseNavMode();
    return;
  }

  await openWebShortcut(shortcut);
}

/**
 * @param {string} mapKey
 * @returns {boolean}
 */
function focusWebWindowByMapKey(mapKey, opts = {}) {
  if (!mapKey || typeof mapKey !== 'string') return false;
  const win = webWindowsByUrlKey.get(mapKey);
  if (!win || win.isDestroyed()) return false;
  const frame = require('./detached-web-frame');
  // #region agent log
  try{const h=getHostedWebContents(win);fetch('http://127.0.0.1:7829/ingest/7f36440f-6e30-4c05-83b0-0a8588df02f2',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'86c515'},body:JSON.stringify({sessionId:'86c515',runId:'post-fix',hypothesisId:'B',location:'main/open-shortcut.js:1016',message:'reabrir desde el dock',data:{mapKey:String(mapKey||''),paginaViva:!!h,minutosDeVida:win.__usualDeskDebugPageBornAt?Math.round((Date.now()-win.__usualDeskDebugPageBornAt)/60000):null,visible:win.isVisible(),minimizada:win.isMinimized()},timestamp:Date.now()})}).catch(()=>{});}catch(e){}
  // #endregion
  // #region agent log
  try { global.__dbg17201a && global.__dbg17201a('A,C,D', 'open-shortcut.js:focusWebWindowByMapKey', 'click acceso (ventana existente)', { id: win.id, mapKey, vis: win.isVisible(), min: win.isMinimized(), max: win.isMaximized(), transparent: !!win.__usualDeskTransparentChrome, b: win.getBounds(), opts }); } catch (e) {}
  // #endregion
  if (win.isMinimized()) win.restore();
  if (win.isFullScreen()) win.setFullScreen(false);
  // Una ventana transparente maximizada en Windows se rellena del color del marco.
  if (!win.__usualDeskTransparentChrome && !win.isMaximized()) win.maximize();
  pinExplicitWebMapKey(mapKey);
  focusAppWindow(win);
  try {
    frame.nudgeDetachedHost(win);
  } catch {
    /* la ventana igual queda adelante */
  }
  const hosted = getHostedWebContents(win);
  if (opts && opts.searchBar) {
    const focusShell = () => {
      if (!win || win.isDestroyed()) return;
      try {
        win.webContents.focus();
      } catch {
        /* noop */
      }
      try {
        win.webContents.send('focus-search-bar');
      } catch {
        /* noop */
      }
    };
    focusShell();
    setTimeout(focusShell, 60);
  } else if (hosted && !hosted.isDestroyed()) {
    try {
      hosted.focus();
    } catch {
      /* noop */
    }
  }
  setLastFocusedWebMapKey(mapKey);
  return true;
}

/**
 * Cierra la ventana web asociada a una clave (p. ej. mantener pulsado en la franja).
 * @param {string} mapKey
 */
function closeWebWindowByMapKey(mapKey) {
  if (!mapKey || typeof mapKey !== 'string') return;
  const win = webWindowsByUrlKey.get(mapKey);
  if (win && !win.isDestroyed()) win.close();
}

/**
 * @param {Electron.WebContents} webContents
 * @param {{ title?: string, body?: string, tag?: string, data?: unknown }} [notification]
 * @returns {Promise<boolean>}
 */
async function tryOpenWebNotificationTarget(webContents, notification) {
  if (!webContents || webContents.isDestroyed()) return false;
  if (!notification || typeof notification !== 'object') return false;

  const n = notification;
  const title = typeof n.title === 'string' ? n.title.trim() : '';
  const data = n.data && typeof n.data === 'object' ? n.data : null;
  const directUrl =
    (data && typeof data.url === 'string' && data.url) ||
    (data && typeof data.href === 'string' && data.href) ||
    (data && typeof data.link === 'string' && data.link) ||
    '';

  if (directUrl) {
    try {
      await webContents.loadURL(directUrl);
      return true;
    } catch {
      /* fallback below */
    }
  }

  let currentUrl = '';
  try {
    currentUrl = webContents.getURL();
  } catch {
    return false;
  }

  let host = '';
  try {
    host = new URL(currentUrl).hostname;
  } catch {
    return false;
  }

  if (host !== 'web.whatsapp.com' || !title) return false;

  const titleJson = JSON.stringify(title);
  const script = `(function(){
  return (async function(){
    const target = ${titleJson};
    const norm = function(s){
      return String(s == null ? '' : s).replace(/\\s+/g, ' ').trim().toLowerCase();
    };
    const nt = norm(target);
    if (!nt) return false;

    const sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };

    function rowFromEl(el){
      if (!el) return null;
      return (
        el.closest('[data-testid="cell-frame-container"]') ||
        el.closest('[role="listitem"]') ||
        el.closest('[role="row"]') ||
        el.closest('div[tabindex="0"]') ||
        el.closest('div[tabindex="-1"]')
      );
    }

    function scoreLabel(a, b){
      if (a === b) return 3;
      if (a.indexOf(b) >= 0 || b.indexOf(a) >= 0) return 2;
      return 0;
    }

    function findBestRow(){
      var best = null;
      var bestScore = 0;

      var cells = Array.prototype.slice.call(document.querySelectorAll('[data-testid="cell-frame-container"]'));
      for (var i = 0; i < cells.length; i++){
        var cell = cells[i];
        var titleSpan = cell.querySelector('[data-testid="cell-frame-title"] span[title]') ||
          cell.querySelector('[data-testid="cell-frame-title"] span') ||
          cell.querySelector('span[title]');
        var raw = titleSpan ? (titleSpan.getAttribute('title') || titleSpan.textContent || '') : '';
        var t = norm(raw);
        var sc = scoreLabel(t, nt);
        if (sc > bestScore){
          bestScore = sc;
          best = cell;
        }
      }

      if (bestScore >= 2) return best;

      var spans = Array.prototype.slice.call(document.querySelectorAll('span[title], span[dir="auto"]'));
      for (var j = 0; j < spans.length; j++){
        var el = spans[j];
        var lab = norm(el.getAttribute('title') || el.textContent || '');
        var sc2 = scoreLabel(lab, nt);
        if (sc2 > bestScore){
          var rowEl = rowFromEl(el);
          if (rowEl){
            bestScore = sc2;
            best = rowEl;
          }
        }
      }

      return bestScore >= 2 ? best : null;
    }

    function trySearchBox(){
      var box = document.querySelector('#side div[contenteditable="true"]') ||
        document.querySelector('[data-testid="chat-list-search"] div[contenteditable="true"]') ||
        document.querySelector('div[role="textbox"][contenteditable="true"]');
      if (!box) return false;
      box.focus();
      try {
        document.execCommand('selectAll', false, null);
      } catch (e1) {}
      try {
        document.execCommand('insertText', false, target);
      } catch (e2) {}
      return true;
    }

    for (var attempt = 0; attempt < 6; attempt++){
      var row = findBestRow();
      if (row){
        row.click();
        return true;
      }
      await sleep(100 + attempt * 80);
    }

    if (trySearchBox()){
      await sleep(280);
      for (var k = 0; k < 5; k++){
        var row2 = findBestRow();
        if (row2){
          row2.click();
          return true;
        }
        await sleep(120);
      }
    }

    return false;
  })();
})();`;
  try {
    const ok = await webContents.executeJavaScript(script, true);
    return ok === true;
  } catch {
    return false;
  }
}

/**
 * @param {string} mapKey
 * @param {{ title?: string, body?: string, tag?: string, data?: unknown }} [notification]
 * @returns {Promise<boolean>}
 */
async function focusWebWindowFromNotification(mapKey, notification) {
  const focused = focusWebWindowByMapKey(mapKey);
  if (!focused) return false;
  let wc = null;
  const win = webWindowsByUrlKey.get(mapKey);
  if (win && !win.isDestroyed()) wc = getHostedWebContents(win) || win.webContents;
  if (!wc || wc.isDestroyed()) return false;
  await new Promise((r) => setTimeout(r, 150));
  await tryOpenWebNotificationTarget(wc, notification);
  return true;
}

/**
 * Texto pegado → URL http(s). Una frase o un token sin punto se busca en Google.
 * @param {unknown} raw
 * @returns {string | null}
 */
function resolvePastedWebUrl(raw) {
  let target = String(raw || '').trim();
  if (!target || target.length > 8000) return null;
  if (/^(javascript|data|file|blob|chrome|edge|about):/i.test(target)) return null;
  const hadScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(target);
  if (!hadScheme) {
    // localhost, 127.0.0.1 y ::1 van a esa dirección (http), nunca a Google.
    const local =
      /^(localhost|\[::1\]|(\d{1,3}\.){3}\d{1,3})(:\d+)?([/?#].*)?$/i.test(target) ||
      /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(local|localhost)(:\d+)?([/?#].*)?$/i.test(target);
    const publicHost = /^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(target);
    if (local) target = `http://${target}`;
    else if (publicHost) target = `https://${target}`;
    else target = `https://www.google.com/search?q=${encodeURIComponent(target)}`;
  }
  let url;
  try {
    url = new URL(target);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;
  return url.href;
}

/** Sesión propia por sitio, para no mezclar cookies con los accesos guardados. */
function pastedSessionId(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\./g, '-');
  return sanitizeSessionId(`paste-${host}`) || 'paste-web';
}

function pastedShortcutId(href) {
  const s = normalizeUrlKey(href);
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `paste-${(h >>> 0).toString(36)}`;
}

/**
 * Abre un enlace pegado. Si ya hay un acceso con esa URL, reutiliza su ventana y sesión.
 * @param {unknown} raw
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
async function openPastedUrl(raw) {
  const href = resolvePastedWebUrl(raw);
  if (!href) return { ok: false, error: 'Ese enlace no se puede abrir' };

  const key = normalizeUrlKey(href);
  let existing = null;
  try {
    const { loadShortcuts } = require('./shortcuts-store');
    const list = loadShortcuts();
    existing =
      (Array.isArray(list) ? list : []).find(
        (s) => s && s.type === 'web' && normalizeUrlKey(s.url || '') === key,
      ) || null;
  } catch {
    existing = null;
  }
  if (existing) {
    await openShortcut(existing);
    return { ok: true };
  }

  let host = '';
  try {
    host = new URL(href).hostname;
  } catch {
    host = '';
  }
  const label = host.replace(/^www\./i, '') || 'Web';
  await openWebShortcut({
    id: pastedShortcutId(href),
    name: label,
    type: 'web',
    url: href,
    sessionId: pastedSessionId(host),
  });
  return { ok: true };
}

module.exports = {
  openShortcut,
  openPastedUrl,
  getOpenWebWindowKeys,
  setWebShortcutAudioMuted,
  setWebShortcutNotificationsMuted,
  focusWebWindowByMapKey,
  focusWebWindowFromNotification,
  refreshWebNotificationPatches,
  installWebNotificationPermissionHandlers,
  attachWebShortcutEmbeddedWebContents,
  closeWebWindowByMapKey,
  setWebWindowForMapKey,
  deleteWebWindowForMapKey,
  desiredWebMuteState,
  focusLastWebWindowFromHotkey,
  getLastFocusedChromeWindow,
  anyWebWindowFocused,
  minimizeAllWebWindows,
  markHomeAsLastFocusedSurface,
  markShellAsLastFocusedSurface,
  lastFocusedSurfaceIsHome,
  captureFrontInplaizeSurface,
  pinWebSurface,
  surfaceFocusIsFrozen,
  focusedWebMapKey,
};
