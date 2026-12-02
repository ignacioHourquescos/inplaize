'use strict';

const { BrowserWindow } = require('electron');
const { loadAppSettings } = require('./app-settings-store');
const { log } = require('./logger');

const CHECK_EVERY_MS = 60 * 1000;
/** Las pestañas de navegación ocultas no se ven ni avisan: se duermen antes. */
const LOOSE_TAB_MAX_IDLE_MS = 10 * 60 * 1000;

/** @type {NodeJS.Timeout | null} */
let timer = null;

/**
 * Páginas con renderer todavía vivo. Las pestañas en reposo no cuentan:
 * no tienen proceso ni trabajo sin guardar.
 * @param {{ tabs?: Map<string, { view?: unknown, sleeping?: boolean }> } | null | undefined} state
 */
function countLiveTabs(state) {
  if (!state || !state.tabs) return 0;
  let n = 0;
  for (const tab of state.tabs.values()) {
    if (tab && tab.view && !tab.sleeping) n += 1;
  }
  return n;
}

/**
 * Solo se duerme una página que nadie mira ni escucha.
 * Las pestañas ocultas ya descargadas no impiden el reposo.
 * Una página con avisos sigue cargada mientras la ventana está en pantalla;
 * minimizada, también se suelta: al volver se recarga.
 * @param {Electron.BrowserWindow} host
 * @param {number} idleMs
 * @param {number} now
 */
function canHibernate(host, idleMs, now) {
  if (!host || host.isDestroyed() || !host.__usualDeskDetachedChromeHost) return false;
  if (host.__usualDeskHibernated || host.__usualDeskHibernating) return false;
  if (host.__usualDeskEmbeddedDesktop || host.__usualDeskUrlPromptOpen) return false;
  if (host.isFocused()) return false;

  const lastActive = Number(host.__usualDeskLastActiveAt) || 0;
  if (now - lastActive < idleMs) return false;

  const state = host.__usualDeskTabState;
  if (!state || countLiveTabs(state) !== 1) return false;

  const wc = host.__usualDeskHostedWebContents;
  if (!wc || wc.isDestroyed()) return false;
  try {
    if (wc.isFocused() || wc.isCurrentlyAudible()) return false;
  } catch {
    return false;
  }

  if (host.__usualDeskPageNotifies && host.__usualDeskNotificationsMuted !== true) {
    let minimized = false;
    try {
      minimized = host.isMinimized();
    } catch {
      minimized = false;
    }
    if (!minimized) return false;
  }
  return true;
}

async function sweep() {
  const minutes = loadAppSettings().webIdleHibernateMinutes;
  if (!minutes) return;
  const idleMs = minutes * 60 * 1000;
  const now = Date.now();
  try {
    const slept = require('./loose-nav-window').sleepIdleTabs(Math.min(idleMs, LOOSE_TAB_MAX_IDLE_MS));
    if (slept) log(`Pestañas de navegación en reposo: ${slept}`);
  } catch (err) {
    log(`No se pudieron poner en reposo pestañas de navegación: ${err && err.message ? err.message : err}`);
  }
  const { hibernateHost, sleepIdleHostTabs } = require('./detached-web-frame');
  let hiddenTabs = 0;
  for (const host of BrowserWindow.getAllWindows()) {
    try {
      hiddenTabs += sleepIdleHostTabs(host, idleMs) || 0;
    } catch (err) {
      log(`No se pudo poner en reposo una pestaña oculta: ${err && err.message ? err.message : err}`);
    }
  }
  if (hiddenTabs) log(`Pestañas ocultas en reposo: ${hiddenTabs}`);
  for (const host of BrowserWindow.getAllWindows()) {
    if (!canHibernate(host, idleMs, now)) continue;
    try {
      if (await hibernateHost(host)) {
        log(`Ventana web en reposo tras ${minutes} min sin uso: ${host.__usualDeskDetachedOwnMapKey || ''}`);
      }
    } catch (err) {
      log(`No se pudo poner en reposo una ventana web: ${err && err.message ? err.message : err}`);
    }
  }
}

function startWebHibernation() {
  if (timer) return;
  timer = setInterval(() => {
    sweep().catch(() => {});
  }, CHECK_EVERY_MS);
  if (typeof timer.unref === 'function') timer.unref();
}

module.exports = { startWebHibernation };
