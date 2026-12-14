'use strict';

/**
 * Router de sesiones por dominio: cuando una ventana abre un link hacia un
 * sitio para el que el usuario ya tiene sesión en otro acceso (otra partition),
 * la sub-pestaña se abre con esa partition para reutilizar la autenticación.
 * Si hay varias sesiones candidatas, se pregunta cuál usar (con opción de
 * recordar la elección por dominio).
 */

const fs = require('fs');
const path = require('path');
const { app, session } = require('electron');
const { loadShortcuts } = require('./shortcuts-store');
const { partitionFromSessionId } = require('./session-partition');
const { withScheme } = require('./load-web-url');

/** TLDs de dos niveles más comunes para aproximar el dominio registrable. */
const TWO_LEVEL_TLDS = new Set([
  'com.ar', 'com.br', 'com.mx', 'com.co', 'com.pe', 'com.uy', 'com.cl',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au',
  'co.jp', 'co.kr', 'co.in', 'co.nz', 'co.za',
  'gob.ar', 'gov.ar', 'org.ar', 'net.ar', 'edu.ar',
]);

/**
 * Dominio base (registrable) aproximado de una URL: `www.linkedin.com` → `linkedin.com`,
 * `mail.google.com` → `google.com`, `algo.com.ar` → `algo.com.ar`.
 * @param {string} url
 * @returns {string} dominio en minúsculas, o '' si la URL no es http(s) válida
 */
function baseDomainOf(url) {
  let host = '';
  try {
    // Accesos guardados sin esquema ("www.figma.com") también tienen dominio.
    const u = new URL(withScheme(String(url || '')));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    host = u.hostname.toLowerCase();
  } catch {
    return '';
  }
  if (!host || /^[\d.]+$/.test(host) || host.includes(':')) return host;
  const labels = host.split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const lastTwo = labels.slice(-2).join('.');
  if (TWO_LEVEL_TLDS.has(lastTwo)) {
    return labels.slice(-3).join('.');
  }
  return lastTwo;
}

/**
 * Sesiones candidatas para un dominio según los accesos web del usuario.
 * @param {string} domain dominio base (salida de baseDomainOf)
 * @returns {Array<{ partition: string, label: string }>} dedupe por partition
 */
function candidateSessionsForDomain(domain) {
  if (!domain) return [];
  const seen = new Set();
  const out = [];
  let shortcuts = [];
  try {
    shortcuts = loadShortcuts();
  } catch {
    return [];
  }
  for (const s of shortcuts) {
    if (!s || s.type !== 'web' || !s.url) continue;
    if (baseDomainOf(s.url) !== domain) continue;
    const partition = partitionFromSessionId(s.sessionId);
    if (seen.has(partition)) continue;
    seen.add(partition);
    out.push({ partition, label: (s.name && String(s.name)) || partition });
  }
  return out;
}

function cookieInDomain(cookie, domain) {
  const d = String(cookie.domain || '').toLowerCase().replace(/^\./, '');
  return d === domain || d.endsWith(`.${domain}`);
}

/**
 * ¿La partition tiene cookies persistidas para el dominio? Aproxima "hay sesión".
 * @param {string} partition
 * @param {string} domain
 * @returns {Promise<boolean>}
 */
async function partitionHasCookiesForDomain(partition, domain) {
  try {
    const cookies = await session.fromPartition(partition).cookies.get({});
    return cookies.some((c) => cookieInDomain(c, domain));
  } catch {
    return false;
  }
}

/** Cookies que indican login real de Google (evita falsos positivos por NID/recaptcha). */
const GOOGLE_LOGIN_COOKIES = new Set([
  'SID', 'SSID', 'HSID', 'SAPISID', 'APISID', '__Secure-1PSID', '__Secure-3PSID',
]);

/**
 * Como partitionHasCookiesForDomain pero más estricta para dominios donde
 * cualquier página deja cookies de tracking sin haber login (google.com).
 * @param {string} partition
 * @param {string} domain
 * @returns {Promise<boolean>}
 */
async function partitionHasLoginForDomain(partition, domain) {
  try {
    const cookies = await session.fromPartition(partition).cookies.get({});
    const inDomain = cookies.filter((c) => cookieInDomain(c, domain));
    if (domain === 'google.com') {
      return inDomain.some((c) => GOOGLE_LOGIN_COOKIES.has(String(c.name || '')));
    }
    return inDomain.length > 0;
  } catch {
    return false;
  }
}

/**
 * Copia las cookies de un dominio (y subdominios) de una partition a otra,
 * reemplazando las que el destino ya tuviera para ese dominio.
 * @param {string} fromPartition
 * @param {string} toPartition
 * @param {string} domain
 * @returns {Promise<number>} cantidad copiada
 */
async function copyDomainCookies(fromPartition, toPartition, domain) {
  const { toSetDetails, removeCookies } = require('./cookie-jar');
  const from = session.fromPartition(fromPartition);
  const to = session.fromPartition(toPartition);
  let cookies = [];
  try {
    cookies = await from.cookies.get({});
  } catch {
    return 0;
  }

  // El destino está parado en una pantalla de login, así que ya tiene cookies a
  // medio flujo (en Google, GAPS y compañía). Dejarlas junto a la sesión que
  // llega es lo que termina en accounts.google.com/CookieMismatch.
  const removed = await removeCookies(to, (c) => cookieInDomain(c, domain));

  let copied = 0;
  /** @type {string[]} */
  const failed = [];
  for (const c of cookies) {
    if (!cookieInDomain(c, domain)) continue;
    const details = toSetDetails(c);
    if (!details) continue;
    try {
      await to.cookies.set(details);
      copied += 1;
    } catch (err) {
      failed.push(`${details.name}@${c.domain}: ${err && err.message ? err.message : err}`);
    }
  }
  try {
    const { log } = require('./logger');
    log(
      `Sesión copiada ${fromPartition} → ${toPartition} (${domain}): ${copied} ok, ${failed.length} fallaron, ${removed} previas borradas` +
        (failed.length ? ` [${failed.slice(0, 5).join(' | ')}]` : '')
    );
  } catch {
    /* noop */
  }
  try {
    await to.cookies.flushStore();
  } catch {
    /* noop */
  }
  return copied;
}

/**
 * ¿Es una URL de login/OAuth? Estos popups deben quedarse en la partition del
 * opener (el flujo devuelve el resultado a la ventana que lo abrió); redirigirlos
 * a otra sesión rompe el proceso.
 * @param {string} url
 * @returns {boolean}
 */
function isAuthUrl(url) {
  let u;
  try {
    u = new URL(String(url || ''));
  } catch {
    return false;
  }
  const host = u.hostname.toLowerCase();
  if (/^(accounts?|login|signin|sign-in|sso|auth|oauth|id|idp)\./.test(host)) return true;
  if (host === 'appleid.apple.com') return true;
  const p = u.pathname.toLowerCase();
  if ((host === 'github.com' || host === 'www.github.com') && p.startsWith('/login')) return true;
  if (host.endsWith('facebook.com') && (p.includes('/oauth') || p.includes('/dialog/'))) return true;
  return false;
}

function choicesFilePath() {
  return path.join(app.getPath('userData'), 'domain-session-choices.json');
}

/** @returns {Record<string, string>} dominio → partition recordada */
function loadDomainChoices() {
  try {
    const p = choicesFilePath();
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
      if (raw && typeof raw === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(raw)) {
          if (typeof k === 'string' && typeof v === 'string') out[k] = v;
        }
        return out;
      }
    }
  } catch {
    /* noop */
  }
  return {};
}

/**
 * @param {string} domain
 * @param {string} partition
 */
function saveDomainChoice(domain, partition) {
  try {
    const next = { ...loadDomainChoices(), [domain]: partition };
    fs.writeFileSync(choicesFilePath(), JSON.stringify(next, null, 2), 'utf-8');
  } catch {
    /* noop */
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;
/** @type {Map<string, { emails: string[], at: number }>} */
const googleEmailCache = new Map();
const GOOGLE_EMAIL_CACHE_MS = 10 * 60 * 1000;

function chromeLikeUserAgent() {
  const chrome = process.versions.chrome || '131.0.0.0';
  if (process.platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
  }
  if (process.platform === 'win32') {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
  }
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
}

/**
 * @param {unknown} node
 * @param {string[]} out
 * @param {number} depth
 */
function collectEmails(node, out, depth) {
  if (node == null || depth > 6 || out.length >= 3) return;
  if (typeof node === 'string') {
    const value = node.trim();
    if (value.length <= 120 && EMAIL_RE.test(value)) {
      const key = value.toLowerCase();
      if (!out.some((e) => e.toLowerCase() === key)) out.push(value);
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectEmails(item, out, depth + 1);
  }
}

/**
 * @param {string} partition
 * @param {string} url
 * @returns {Promise<string>}
 */
async function fetchPartitionText(partition, url) {
  const ses = session.fromPartition(partition);
  const prevUa = ses.getUserAgent();
  ses.setUserAgent(chromeLikeUserAgent());
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await ses.fetch(url, {
      credentials: 'include',
      signal: ctrl.signal,
    });
    if (!res || !res.ok) return '';
    return await res.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
    try {
      ses.setUserAgent(prevUa);
    } catch {
      /* noop */
    }
  }
}

/**
 * Mail de la cuenta de Google iniciada en esa partition.
 * @param {string} partition
 * @returns {Promise<string[]>}
 */
async function googleEmailsForPartition(partition) {
  if (!partition) return [];
  const hit = googleEmailCache.get(partition);
  if (hit && Date.now() - hit.at < GOOGLE_EMAIL_CACHE_MS) return hit.emails;

  const listBody = await fetchPartitionText(
    partition,
    'https://accounts.google.com/ListAccounts?gpsia=1&source=ogb&mo=1&mn=1'
  );
  /** @type {string[]} */
  let emails = [];
  if (listBody) {
    const raw = listBody.replace(/^\)\]\}'\s*/, '').replace(/^while\s*\(\s*1\s*\)\s*;\s*/, '').trim();
    try {
      collectEmails(JSON.parse(raw), emails, 0);
    } catch {
      emails = [];
    }
  }
  if (emails.length === 0) {
    const atom = await fetchPartitionText(partition, 'https://mail.google.com/mail/u/0/feed/atom');
    const title = /<title>\s*(?:Gmail\s*-\s*)?([^<]+@[^<]+)\s*<\/title>/i.exec(atom || '');
    const value = title ? title[1].trim() : '';
    if (EMAIL_RE.test(value)) emails = [value];
  }
  if (emails.length) googleEmailCache.set(partition, { emails, at: Date.now() });
  return emails;
}

/**
 * Máquina de decisión completa. Devuelve la partition con la que abrir el link,
 * o null para mantener la partition del opener (comportamiento actual).
 * @param {string} url
 * @param {string} openerPartition
 * @param {Electron.BrowserWindow | null} hostWindow para anclar el diálogo
 * @returns {Promise<string | null>}
 */
async function resolveTargetPartition(url, openerPartition, hostWindow) {
  const domain = baseDomainOf(url);
  if (!domain) return null;

  const candidates = candidateSessionsForDomain(domain);
  if (candidates.length === 0) return null;
  // El opener ya es candidato para este dominio (ej. popup de Gmail desde Gmail):
  // no interferimos, el flujo actual ya comparte la sesión correcta.
  if (candidates.some((c) => c.partition === openerPartition)) return null;

  const withSession = [];
  for (const c of candidates) {
    if (await partitionHasLoginForDomain(c.partition, domain)) {
      withSession.push(c);
    }
  }
  if (withSession.length === 0) {
    // Nunca se usó ninguna: si hay un único acceso para el dominio igual lo
    // preferimos (ahí va a quedar la sesión cuando el usuario se loguee).
    return candidates.length === 1 ? candidates[0].partition : null;
  }
  if (withSession.length === 1) return withSession[0].partition;

  const remembered = loadDomainChoices()[domain];
  if (remembered && withSession.some((c) => c.partition === remembered)) {
    return remembered;
  }
  // Antes acá preguntábamos con un modal "¿Con qué sesión abrir X?". Se quitó:
  // el riel de perfiles es el único lugar para elegir cuenta. Si hay varias
  // sesiones y ninguna recordada, seguimos con la del opener sin interrumpir.
  return null;
}

/**
 * Desactivado. Antes, al caer en un login/OAuth en una partition sin sesión del
 * sitio, mostraba el modal "¿Con qué usuario querés iniciar?" y copiaba
 * ("prestaba") la sesión de otro acceso. Se quitó porque:
 *   1. duplicaba el riel de perfiles, que ya es el único lugar para elegir cuenta;
 *   2. aparecía sin que el usuario lo pidiera, en medio de la navegación;
 *   3. con Google, copiar cookies entre partitions dispara CookieMismatch y
 *      termina pidiendo verificación/re-login igual.
 * Se deja la firma para no romper a quienes la importan.
 */
async function maybeOfferSessionCopyForAuthTab() {
  /* no-op: la elección de cuenta vive solo en el riel de perfiles */
}

/**
 * ¿Puede el router llegar a redirigir este link a otra partition?
 * Chequeo sincrónico y barato para decidir el camino en setWindowOpenHandler.
 * @param {string} url
 * @param {string} openerPartition
 * @returns {boolean}
 */
function mayRouteToOtherSession(url, openerPartition) {
  const domain = baseDomainOf(url);
  if (!domain) return false;
  const candidates = candidateSessionsForDomain(domain);
  if (candidates.length === 0) return false;
  return !candidates.some((c) => c.partition === openerPartition);
}

/**
 * Desactivado. Antes enganchaba las navegaciones de cada webContents y, al
 * caer en un login, ofrecía "prestar" la sesión de otro acceso con el modal
 * "¿Con qué usuario querés iniciar?". Se quitó (ver `maybeOfferSessionCopyForAuthTab`):
 * la elección de cuenta vive solo en el riel de perfiles. Se deja la firma
 * y los no-op para no romper a quienes lo llaman desde las ventanas.
 */
function attachLoginSessionOffer() {
  /* no-op */
}

module.exports = {
  baseDomainOf,
  candidateSessionsForDomain,
  partitionHasCookiesForDomain,
  partitionHasLoginForDomain,
  copyDomainCookies,
  isAuthUrl,
  maybeOfferSessionCopyForAuthTab,
  attachLoginSessionOffer,
  resolveTargetPartition,
  mayRouteToOtherSession,
  loadDomainChoices,
  saveDomainChoice,
  googleEmailsForPartition,
  fetchPartitionText,
};
