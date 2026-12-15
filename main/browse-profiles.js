'use strict';

/**
 * Perfiles de la navegación suelta = cuentas de Google. Cada cuenta vive en
 * una partition (la de navegación suelta, la de algún acceso web o una
 * importada desde un perfil de Google Chrome); si el mismo mail está iniciado
 * en varias, se muestra una sola vez. Las pestañas nuevas arrancan en
 * "Sin sesión" (incógnito) salvo que el usuario elija otra predeterminada.
 */

const fs = require('fs');
const path = require('path');
const { app, Menu, nativeImage } = require('electron');
const { showAppMessageBox } = require('./window-focus');
const { LOOSE_NAV_SESSION_ID } = require('./constants');
const { partitionFromSessionId, sessionIdFromName } = require('./session-partition');
const { loadShortcuts } = require('./shortcuts-store');
const { circleIcon, loadAccountPhoto, cachePhotoFromFile } = require('./account-avatar');
const { log } = require('./logger');

const NO_SESSION_LABEL = 'Sin sesión';
const NEW_ACCOUNT_LABEL = 'Cuenta nueva';
const ADD_ACCOUNT_URL = 'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fmyaccount.google.com%2F';
/** Misma consulta que usa Chrome para saber qué cuentas hay iniciadas (POST con cuerpo vacío). */
const LIST_ACCOUNTS_URL = 'https://accounts.google.com/ListAccounts?json=standard&source=ChromiumBrowser';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;

/**
 * @typedef {{ email: string, name: string, photo: string }} GoogleAccount
 * @typedef {{ partition: string, email: string, name: string, photo: string, label: string, kind: 'loose' | 'session' | 'chrome' | 'custom', avatar?: string }} BrowseProfile
 * @typedef {{ partition: string, label: string, email: string, directory: string }} ChromeImport
 * @typedef {{
 *   chrome: ChromeImport[],
 *   chosenDefault: string,
 *   accounts: Record<string, GoogleAccount[]>,
 *   custom: string[],
 *   hidden: string[],
 *   hiddenChrome: string[],
 *   order: string[],
 *   railShown: string[] | null,
 * }} Store
 */

/** @param {unknown} raw */
function stringList(raw) {
  return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string' && x) : [];
}

function loosePartition() {
  return partitionFromSessionId(LOOSE_NAV_SESSION_ID);
}

/** Sesión limpia para "Sin sesión": no se le buscan cuentas aunque alguien se loguee ahí. */
function guestPartition() {
  return partitionFromSessionId('browse-guest');
}

function storePath() {
  return path.join(app.getPath('userData'), 'browse-profiles.json');
}

/** @param {unknown} raw */
function normalizeAccounts(raw) {
  /** @type {Record<string, GoogleAccount[]>} */
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [partition, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    const accounts = list
      .map((a) => (typeof a === 'string' ? { email: a, name: '', photo: '' } : a))
      .filter((a) => a && typeof a.email === 'string' && a.email)
      .map((a) => ({ email: a.email, name: String(a.name || ''), photo: String(a.photo || '') }));
    if (accounts.length) out[partition] = accounts;
  }
  return out;
}

/** @type {Store | null} */
let storeCache = null;

/** @returns {Store} */
function loadStore() {
  if (storeCache) return storeCache;
  /** @type {Store} */
  let store = {
    chrome: [],
    chosenDefault: '',
    accounts: {},
    custom: [],
    hidden: [],
    hiddenChrome: [],
    order: [],
    railShown: null,
  };
  try {
    const raw = JSON.parse(fs.readFileSync(storePath(), 'utf-8'));
    store = {
      chrome: Array.isArray(raw && raw.chrome)
        ? raw.chrome.filter((c) => c && typeof c.partition === 'string' && c.partition)
        : [],
      // `defaultPartition` (la última cuenta usada) se descarta: ahora el predeterminado se elige a mano.
      chosenDefault: typeof raw.chosenDefault === 'string' ? raw.chosenDefault : '',
      accounts: normalizeAccounts(raw.accounts),
      custom: stringList(raw.custom),
      hidden: stringList(raw.hidden),
      hiddenChrome: stringList(raw.hiddenChrome),
      order: stringList(raw.order),
      railShown: Array.isArray(raw.railShown) ? stringList(raw.railShown) : null,
    };
  } catch {
    /* primer uso */
  }
  storeCache = store;
  return store;
}

/** @param {Store} store */
function saveStore(store) {
  storeCache = store;
  try {
    fs.writeFileSync(storePath(), JSON.stringify(store, null, 2), 'utf-8');
  } catch {
    /* noop */
  }
}

/**
 * Partitions donde puede haber una cuenta de Google, en orden de preferencia
 * para cuando el mismo mail está en varias.
 * @returns {Array<{ partition: string, kind: BrowseProfile['kind'], names: string[] }>}
 */
function candidatePartitions() {
  const store = loadStore();
  const out = [{ partition: loosePartition(), kind: /** @type {const} */ ('loose'), names: ['Navegación suelta'] }];
  const index = new Map([[out[0].partition, out[0]]]);
  for (const c of store.chrome) {
    if (index.has(c.partition)) continue;
    const entry = { partition: c.partition, kind: /** @type {const} */ ('chrome'), names: [c.label || c.directory] };
    index.set(c.partition, entry);
    out.push(entry);
  }
  for (const partition of store.custom) {
    if (index.has(partition)) continue;
    const entry = { partition, kind: /** @type {const} */ ('custom'), names: [NEW_ACCOUNT_LABEL] };
    index.set(partition, entry);
    out.push(entry);
  }
  let shortcuts = [];
  try {
    shortcuts = loadShortcuts();
  } catch {
    shortcuts = [];
  }
  for (const s of shortcuts) {
    if (!s || s.type !== 'web') continue;
    const partition = partitionFromSessionId(s.sessionId);
    let entry = index.get(partition);
    if (!entry) {
      entry = { partition, kind: /** @type {const} */ ('session'), names: [] };
      index.set(partition, entry);
      out.push(entry);
    }
    const name = (s.name && String(s.name).trim()) || '';
    if (name && entry.kind === 'session') entry.names.push(name);
  }
  return out;
}

/** @type {Map<string, string>} partition → data URL de la foto redonda */
const avatarDataUrls = new Map();

/**
 * "Sin sesión" siempre primero; después una entrada por mail.
 * @returns {BrowseProfile[]}
 */
function listProfiles() {
  const store = loadStore();
  const candidates = candidatePartitions();
  const preferred = store.chosenDefault;
  const ordered = preferred
    ? [...candidates.filter((c) => c.partition === preferred), ...candidates.filter((c) => c.partition !== preferred)]
    : candidates;

  /** @type {Map<string, BrowseProfile>} */
  const byEmail = new Map();
  const hidden = new Set(store.hidden);
  for (const c of ordered) {
    if (hidden.has(c.partition)) continue;
    const account = (store.accounts[c.partition] || [])[0];
    if (!account) continue;
    const key = account.email.toLowerCase();
    if (byEmail.has(key)) continue;
    byEmail.set(key, {
      partition: c.partition,
      email: account.email,
      name: account.name,
      photo: account.photo,
      label: account.email,
      kind: c.kind,
      avatar: avatarDataUrls.get(c.partition),
    });
  }
  const accounts = [...byEmail.values()].sort((a, b) => a.email.localeCompare(b.email));
  return [
    {
      partition: guestPartition(),
      email: '',
      name: '',
      photo: '',
      label: NO_SESSION_LABEL,
      kind: 'loose',
      avatar: avatarFor(guestPartition()),
    },
    ...accounts,
  ];
}

/** Perfil predeterminado: el elegido por el usuario o, si no hay, "Sin sesión". */
function defaultPartition() {
  const chosen = loadStore().chosenDefault;
  if (
    chosen &&
    (listProfiles().some((p) => p.partition === chosen) ||
      candidatePartitions().some((c) => c.partition === chosen))
  ) {
    return chosen;
  }
  return guestPartition();
}

/** @param {string} partition */
function setDefaultPartition(partition) {
  if (!partition) return;
  saveStore({ ...loadStore(), chosenDefault: partition === guestPartition() ? '' : partition });
}

/**
 * Nombre para mostrar de cualquier partition, aunque no tenga cuenta de Google
 * (pestañas abiertas desde un acceso sin Google).
 * @param {string} partition
 */
function labelFor(partition) {
  if (partition === guestPartition()) return NO_SESSION_LABEL;
  const account = (loadStore().accounts[partition] || [])[0];
  if (account) return account.email;
  const c = candidatePartitions().find((x) => x.partition === partition);
  if (c && c.names.length) return c.names.slice(0, 2).join(' · ');
  return NO_SESSION_LABEL;
}

/** @param {string} partition */
function avatarFor(partition) {
  if (partition === guestPartition()) {
    if (!avatarDataUrls.has(partition)) avatarDataUrls.set(partition, circleIcon(null, '').toDataURL());
  }
  return avatarDataUrls.get(partition) || '';
}

/** @param {string} partition */
function profileFor(partition) {
  const p = listProfiles().find((x) => x.partition === partition);
  return p || { partition, email: '', name: '', photo: '', label: labelFor(partition), kind: 'session' };
}

/**
 * @param {unknown} node
 * @param {GoogleAccount[]} out
 * @param {number} depth
 */
function collectAccounts(node, out, depth) {
  if (!Array.isArray(node) || depth > 6) return;
  // Fila de ListAccounts: [_, _, nombre, mail, foto, ...]
  if (typeof node[3] === 'string' && EMAIL_RE.test(node[3])) {
    if (!out.some((a) => a.email.toLowerCase() === node[3].toLowerCase())) {
      out.push({
        email: node[3],
        name: typeof node[2] === 'string' ? node[2] : '',
        photo: typeof node[4] === 'string' && /^https:\/\//i.test(node[4]) ? node[4] : '',
      });
    }
    return;
  }
  for (const child of node) collectAccounts(child, out, depth + 1);
}

/**
 * @param {string} partition
 * @returns {Promise<GoogleAccount[]>}
 */
async function fetchAccountsList(partition) {
  const ses = require('electron').session.fromPartition(partition);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await ses.fetch(LIST_ACCOUNTS_URL, {
      method: 'POST',
      body: ' ',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      credentials: 'include',
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) log(`ListAccounts ${partition}: HTTP ${res.status}`);
    return res.ok ? text : '';
  } catch (err) {
    log(`ListAccounts ${partition}: ${err && err.message ? err.message : err}`);
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function detectAccounts(partition) {
  const router = require('./session-router');
  /** @type {GoogleAccount[]} */
  const found = [];
  const body = await fetchAccountsList(partition);
  if (body) {
    const raw = body.replace(/^\)\]\}'\s*/, '').trim();
    try {
      collectAccounts(JSON.parse(raw), found, 0);
    } catch {
      /* formato inesperado: se prueba con el feed de Gmail */
    }
  }
  if (found.length === 0) {
    const emails = await router.googleEmailsForPartition(partition);
    for (const email of emails) found.push({ email, name: '', photo: '' });
  }
  return found;
}

async function warmAvatars() {
  const { accounts } = loadStore();
  await Promise.all(
    Object.entries(accounts).map(async ([partition, list]) => {
      const a = list[0];
      if (!a) return;
      const photo = await loadAccountPhoto(a.email, a.photo, partition);
      avatarDataUrls.set(partition, circleIcon(photo, a.email).toDataURL());
    })
  );
}

let refreshing = null;

/**
 * Relee qué cuenta de Google está iniciada en cada partition. Solo sale a la
 * red donde hay cookies de login de Google.
 * @returns {Promise<void>}
 */
function refreshAccounts() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const router = require('./session-router');
    const previous = loadStore().accounts;
    /** @type {Record<string, GoogleAccount[]>} */
    const accounts = {};
    await Promise.all(
      candidatePartitions().map(async (c) => {
        try {
          if (!(await router.partitionHasLoginForDomain(c.partition, 'google.com'))) return;
          const found = await detectAccounts(c.partition);
          if (found.length) accounts[c.partition] = found;
          else if (previous[c.partition]) accounts[c.partition] = previous[c.partition];
        } catch {
          /* esa partition queda sin cuenta */
        }
      })
    );
    saveStore({ ...loadStore(), accounts });
    await warmAvatars();
    refreshChromeRail();
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

const IMPORT_ERRORS = {
  CHROME_RUNNING: 'Cerrá Google Chrome por completo y volvé a intentarlo: mientras está abierto no se pueden leer sus sesiones.',
  CHROME_CLOSE_FAILED: 'No se pudo cerrar Google Chrome. Cerralo a mano y volvé a intentarlo.',
  CHROME_NOT_FOUND: 'No se encontró Google Chrome instalado.',
  CHROME_PROFILE_DIR_NOT_FOUND: 'No se encontró la carpeta de perfiles de Google Chrome.',
  PROFILE_COOKIES_NOT_FOUND: 'Ese perfil de Chrome no tiene una sesión guardada para traer.',
  NOT_SUPPORTED_PLATFORM: 'Importar perfiles de Chrome solo está disponible en Windows.',
};

/**
 * Deja el perfil importado en el store (riel + cuentas) con su partition propia.
 * @param {{
 *   partition: string,
 *   directory: string,
 *   name?: string,
 *   userName?: string,
 *   picturePath?: string,
 *   refresh?: boolean,
 * }} opts
 * @returns {Promise<string>} partition
 */
async function registerImportedChromeProfile(opts) {
  const partition = String((opts && opts.partition) || '');
  const directory = String((opts && opts.directory) || 'Default');
  if (!partition) return '';
  const name = String((opts && opts.name) || directory);
  const userName = String((opts && opts.userName) || '');
  const picturePath = String((opts && opts.picturePath) || '');
  if (userName && picturePath) {
    cachePhotoFromFile(userName, picturePath);
  }
  const store = loadStore();
  saveStore({
    ...store,
    chrome: [
      ...store.chrome.filter((c) => c.partition !== partition),
      {
        partition,
        label: name,
        email: userName,
        directory,
      },
    ],
  });
  if (opts && opts.refresh !== false) {
    await refreshAccounts();
  }
  const after = loadStore();
  if (!after.accounts[partition] && userName) {
    saveStore({
      ...after,
      accounts: {
        ...after.accounts,
        [partition]: [{ email: userName, name, photo: '' }],
      },
    });
    if (opts && opts.refresh !== false) {
      await warmAvatars();
    }
  }
  return partition;
}

/**
 * Importa las cookies de un perfil de Chrome a una partition propia.
 * @param {Electron.BrowserWindow | null} host
 * @param {{ directory: string, name: string, userName: string, picturePath?: string }} chromeProfile
 * @returns {Promise<string | null>} partition creada
 */
async function importChromeProfile(host, chromeProfile) {
  const sessionId = sessionIdFromName(`chrome-${chromeProfile.directory}`) || 'chrome-default';
  const partition = partitionFromSessionId(sessionId);
  if (!(await require('./chrome-cookie-import').confirmChromeCloseForImport(host))) return null;
  try {
    await require('./chrome-cookie-import').importGoogleCookiesFromChrome({
      profileDirectory: chromeProfile.directory,
      targetPartition: partition,
      autoCloseChrome: true,
    });
  } catch (err) {
    const code = err && typeof err.message === 'string' ? err.message : '';
    const opts = {
      type: /** @type {const} */ ('warning'),
      message: 'No se pudo traer la cuenta desde Chrome',
      detail: IMPORT_ERRORS[code] || `Error: ${code || 'desconocido'}`,
      buttons: ['Entendido'],
    };
    await showAppMessageBox(host, opts);
    return null;
  }
  require('./chrome-identity').applyChromeIdentityToPartition(partition);
  await registerImportedChromeProfile({
    partition,
    directory: chromeProfile.directory,
    name: chromeProfile.name,
    userName: chromeProfile.userName,
    picturePath: chromeProfile.picturePath,
  });
  return partition;
}

/** @param {string} filePath */
function imageFromFile(filePath) {
  if (!filePath) return null;
  try {
    const img = nativeImage.createFromPath(filePath);
    return img.isEmpty() ? null : img;
  } catch {
    return null;
  }
}

/** @type {Array<{ directory: string, name: string, email: string, avatar: string }>} */
let chromeRail = [];

/** Normaliza un mail para comparar sin importar espacios ni mayúsculas. */
function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

/** Mails con sesión en alguna partition de la app, también los de perfiles quitados del riel. */
function knownEmails() {
  const out = new Set();
  for (const list of Object.values(loadStore().accounts)) {
    for (const a of list) {
      const email = normalizeEmail(a.email);
      if (email) out.add(email);
    }
  }
  return out;
}

/** Perfiles de Chrome que se pueden traer: su mail no está en la app y no se quitaron del riel. */
function importableChromeProfiles() {
  const known = knownEmails();
  const hiddenChrome = new Set(loadStore().hiddenChrome);
  let list = [];
  try {
    list = require('./chrome-cookie-import').listChromeProfiles();
  } catch {
    list = [];
  }
  return list.filter(
    (c) => !hiddenChrome.has(c.directory) && (!c.userName || !known.has(normalizeEmail(c.userName)))
  );
}

function refreshChromeRail() {
  chromeRail = importableChromeProfiles()
    .map((c) => {
      const photo = imageFromFile(c.picturePath);
      return {
        directory: c.directory,
        name: c.name,
        email: c.userName || '',
        avatar: photo ? circleIcon(photo, c.userName || c.name).toDataURL() : '',
      };
    });
}

/**
 * Riel vertical de la navegación suelta: "Sin sesión", las cuentas de la app
 * y, aparte, las de Chrome que se pueden traer.
 */
function railEntries() {
  const accounts = listProfiles().map((p) =>
    p.email
      ? { partition: p.partition, email: p.email, name: p.name, avatar: avatarFor(p.partition) }
      : { partition: p.partition, email: '', name: p.label, avatar: '', incognito: true }
  );
  // Un mismo mail no puede salir dos veces en el riel: si ya está como cuenta
  // de la app no se ofrece además como "traer desde Chrome", y entre perfiles
  // de Chrome tampoco repetimos el mismo mail (chromeRail puede venir viejo).
  const seen = new Set(accounts.map((a) => normalizeEmail(a.email)).filter(Boolean));
  const chrome = [];
  for (const c of chromeRail) {
    const email = normalizeEmail(c.email);
    if (email && seen.has(email)) continue;
    if (email) seen.add(email);
    chrome.push({ ...c });
  }
  return { accounts, chrome };
}

/**
 * @param {Electron.BrowserWindow | null} host
 * @param {string} directory carpeta del perfil de Chrome
 * @returns {Promise<string | null>} partition donde quedó la cuenta
 */
async function importChromeByDirectory(host, directory) {
  let profile = null;
  try {
    profile = require('./chrome-cookie-import').listChromeProfiles().find((c) => c.directory === directory) || null;
  } catch {
    profile = null;
  }
  if (!profile) return null;
  const partition = await importChromeProfile(host, profile);
  refreshChromeRail();
  return partition;
}

/**
 * Menú nativo (se dibuja por encima de las páginas embebidas): "Sin sesión",
 * las cuentas de la app y, debajo, las de Chrome que todavía no están.
 * Elegir una la deja como predeterminada.
 * @param {Electron.BrowserWindow | null} host
 * @returns {Promise<string | null>} partition elegida o null si se cerró sin elegir
 */
async function pickProfile(host) {
  try {
    await refreshAccounts();
  } catch {
    /* se muestran las cuentas conocidas */
  }
  const profiles = listProfiles();
  const currentDefault = defaultPartition();
  const chromeProfiles = importableChromeProfiles();

  /** @type {Map<string, Electron.NativeImage>} */
  const icons = new Map();
  await Promise.all(
    profiles.map(async (p) => {
      if (!p.email) return;
      const photo = await loadAccountPhoto(p.email, p.photo, p.partition);
      icons.set(p.partition, circleIcon(photo, p.email));
    })
  );

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const choose = (partition) => {
      setDefaultPartition(partition);
      finish(partition);
    };

    /** @type {Electron.MenuItemConstructorOptions[]} */
    const template = profiles.map((p) => ({
      label: p.partition === currentDefault ? `${p.label}   ✓` : p.label,
      icon: icons.get(p.partition) || circleIcon(null, p.email),
      click: () => choose(p.partition),
    }));

    if (chromeProfiles.length) {
      template.push({ type: 'separator' });
      for (const c of chromeProfiles) {
        template.push({
          label: `${c.userName || c.name}   · desde Chrome`,
          icon: circleIcon(imageFromFile(c.picturePath), c.userName || c.name),
          click: () => {
            settled = true;
            importChromeProfile(host, c).then(
              (partition) => {
                if (partition) setDefaultPartition(partition);
                resolve(partition);
              },
              () => resolve(null)
            );
          },
        });
      }
    }

    const menu = Menu.buildFromTemplate(template);
    menu.popup({
      window: host && !host.isDestroyed() ? host : undefined,
      callback: () => setTimeout(() => finish(null), 150),
    });
  });
}

/** Orden del riel elegido a mano (partitions); vacío = el de siempre. */
function profileOrder() {
  return [...loadStore().order];
}

/** @param {string[]} partitions */
function setProfileOrder(partitions) {
  saveStore({ ...loadStore(), order: stringList(partitions) });
}

/** Perfiles a la vista en la franja (iguales en todas las ventanas); null = los primeros por orden. */
function railShown() {
  const shown = loadStore().railShown;
  return Array.isArray(shown) ? [...shown] : null;
}

/** @param {string[] | null} keys */
function setRailShown(keys) {
  saveStore({ ...loadStore(), railShown: Array.isArray(keys) ? stringList(keys) : null });
}

/**
 * Sesión vacía para iniciar sesión con otra cuenta de Google.
 * @returns {{ partition: string, url: string }}
 */
function createAccountPartition() {
  const partition = partitionFromSessionId(sessionIdFromName(`profile-${Date.now().toString(36)}`));
  const store = loadStore();
  saveStore({ ...store, custom: [...store.custom.filter((p) => p !== partition), partition] });
  return { partition, url: ADD_ACCOUNT_URL };
}

/** @param {Electron.BrowserWindow | null} host @param {Electron.MessageBoxOptions} opts */
async function ask(host, opts) {
  const res = await showAppMessageBox(host, opts);
  return res.response;
}

/**
 * Quita un perfil del riel. Los que creó la app (cuenta nueva o traída de
 * Chrome) se borran con su sesión; los que vienen de un acceso o de la
 * navegación suelta solo se ocultan, porque esa sesión la sigue usando el acceso.
 * @param {Electron.BrowserWindow | null} host
 * @param {string} partition
 * @returns {Promise<boolean>}
 */
async function removeProfile(host, partition) {
  if (!partition || partition === guestPartition()) return false;
  const store = loadStore();
  const candidate = candidatePartitions().find((c) => c.partition === partition);
  const owned = !!candidate && (candidate.kind === 'chrome' || candidate.kind === 'custom');
  const label = labelFor(partition);
  const choice = await ask(host, {
    type: 'question',
    message: `¿Quitar el perfil ${label}?`,
    detail: owned
      ? 'Se cierra la sesión de Google de este perfil en inplaize y se cierran sus pestañas.'
      : 'Se oculta de la navegación libre y se cierran sus pestañas. La sesión sigue disponible para tus accesos directos; podés volver a mostrarlo con el botón +.',
    buttons: ['Quitar', 'Cancelar'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (choice !== 0) return false;

  const chromeEntry = store.chrome.find((c) => c.partition === partition);
  const accounts = { ...store.accounts };
  if (owned) delete accounts[partition];
  saveStore({
    ...store,
    chrome: store.chrome.filter((c) => c.partition !== partition),
    custom: store.custom.filter((p) => p !== partition),
    accounts,
    hidden: owned ? store.hidden : [...store.hidden.filter((p) => p !== partition), partition],
    hiddenChrome: chromeEntry
      ? [...store.hiddenChrome.filter((d) => d !== chromeEntry.directory), chromeEntry.directory]
      : store.hiddenChrome,
    order: store.order.filter((p) => p !== partition),
    chosenDefault: store.chosenDefault === partition ? '' : store.chosenDefault,
  });
  avatarDataUrls.delete(partition);
  if (owned) {
    require('electron')
      .session.fromPartition(partition)
      .clearStorageData()
      .catch(() => {});
  }
  refreshChromeRail();
  return true;
}

/** @param {string} directory perfil de Chrome que deja de ofrecerse en el riel */
function hideChromeProfile(directory) {
  if (!directory) return;
  const store = loadStore();
  saveStore({ ...store, hiddenChrome: [...store.hiddenChrome.filter((d) => d !== directory), directory] });
  refreshChromeRail();
}

/**
 * Después de importar, los perfiles de Chrome que el usuario no eligió dejan de
 * ofrecerse en el riel. Siguen disponibles desde el + (hiddenChromeProfiles).
 * @param {string[]} keepDirectories carpetas de Chrome que sí se importaron
 */
function hideChromeProfilesExcept(keepDirectories) {
  const keep = new Set((keepDirectories || []).map((d) => String(d || '')));
  const toHide = importableChromeProfiles()
    .map((c) => c.directory)
    .filter((d) => d && !keep.has(d));
  if (!toHide.length) return;
  const store = loadStore();
  const hidden = new Set(store.hiddenChrome);
  for (const d of toHide) hidden.add(d);
  saveStore({ ...store, hiddenChrome: [...hidden] });
  refreshChromeRail();
}

/** @param {string} partition */
function isHiddenPartition(partition) {
  return !!partition && loadStore().hidden.includes(partition);
}

/** Perfiles ocultos que se pueden volver a mostrar. */
function hiddenProfiles() {
  const store = loadStore();
  return store.hidden
    .filter((p) => (store.accounts[p] || []).length)
    .map((partition) => ({ partition, label: labelFor(partition) }));
}

/** @param {string} partition */
function unhideProfile(partition) {
  const store = loadStore();
  saveStore({ ...store, hidden: store.hidden.filter((p) => p !== partition) });
  refreshChromeRail();
}

/** @param {string} directory */
function unhideChromeProfile(directory) {
  const store = loadStore();
  saveStore({ ...store, hiddenChrome: store.hiddenChrome.filter((d) => d !== directory) });
}

/** Perfiles de Chrome quitados del riel: se pueden volver a traer desde el +. */
function hiddenChromeProfiles() {
  const hiddenChrome = new Set(loadStore().hiddenChrome);
  let list = [];
  try {
    list = require('./chrome-cookie-import').listChromeProfiles();
  } catch {
    list = [];
  }
  return list
    .filter((c) => hiddenChrome.has(c.directory))
    .map((c) => ({ directory: c.directory, label: c.userName || c.name }));
}

module.exports = {
  loosePartition,
  guestPartition,
  listProfiles,
  profileFor,
  labelFor,
  avatarFor,
  defaultPartition,
  setDefaultPartition,
  refreshAccounts,
  pickProfile,
  railEntries,
  importChromeByDirectory,
  importableChromeProfiles,
  registerImportedChromeProfile,
  profileOrder,
  setProfileOrder,
  railShown,
  setRailShown,
  createAccountPartition,
  removeProfile,
  hideChromeProfile,
  hideChromeProfilesExcept,
  hiddenProfiles,
  isHiddenPartition,
  unhideProfile,
  unhideChromeProfile,
  hiddenChromeProfiles,
};
