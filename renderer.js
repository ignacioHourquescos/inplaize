const toggleArea = document.getElementById('toggle-area');
const toggleBtn = document.getElementById('toggle-btn');
const sidebarBackdrop = document.getElementById('sidebar-backdrop');
const sidebar = document.getElementById('sidebar');
const shortcutsEditToggleBtn = document.getElementById('shortcuts-edit-toggle');
const shortcutsContainer = document.getElementById('shortcuts-container');
const dockHomeBtn = document.getElementById('dock-home-btn');
const modalOverlay = document.getElementById('modal-overlay');
const dockInlineEditor = document.getElementById('dock-inline-editor');
const shortcutModalCard = document.getElementById('modal');
const appearanceModalOverlay = document.getElementById('appearance-modal-overlay');
const dockToastStack = document.getElementById('dock-toast-stack');
/** @type {Map<string, object>} descargas por id (más reciente primero al render) */
const downloadsRegistry = new Map();
/** @type {Map<string, { el: HTMLElement, timer: ReturnType<typeof setTimeout> | null }>} */
const dockToastRegistry = new Map();
const DOCK_TOAST_MAX = 5;
const DOCK_TOAST_TTL_MS = 11000;
const modalTitle = document.getElementById('modal-title');
const modalBack = document.getElementById('modal-back');
const createKindPanel = document.getElementById('create-kind-panel');
const profilePanel = document.getElementById('profile-panel');
const shortcutForm = document.getElementById('shortcut-form');
const inputName = document.getElementById('input-name');
const inputType = document.getElementById('input-type');
const inputUrl = document.getElementById('input-url');
const labelUrl = document.getElementById('label-url');
const modalCancel = document.getElementById('modal-cancel');
const modalDelete = document.getElementById('modal-delete');
const browseGroup = document.getElementById('browse-group');
const browsePathBtn = document.getElementById('browse-path-btn');
const inputIcon = document.getElementById('input-icon');
const iconSelectWrap = document.getElementById('icon-select-wrap');
const iconSelectTrigger = document.getElementById('icon-select-trigger');
const iconSelectTriggerThumb = document.getElementById('icon-select-trigger-thumb');
const iconSelectTriggerText = document.getElementById('icon-select-trigger-text');
const iconSelectList = document.getElementById('icon-select-list');
const shortcutWebOptions = document.getElementById('shortcut-web-options');
const inputWebNotificationsMuted = document.getElementById('input-web-notifications-muted');
const inputWebAudioMuted = document.getElementById('input-web-audio-muted');
const inputIconInvert = document.getElementById('input-icon-invert');
const shortcutOrderGroup = document.getElementById('shortcut-order-group');
const shortcutMoveUpBtn = document.getElementById('shortcut-move-up');
const shortcutMoveDownBtn = document.getElementById('shortcut-move-down');

/** @type {{ value: string, label: string, src: string | null }[]} */
let iconBuiltinRows = [];
/** Opciones extra (p. ej. emoji antiguo al editar) */
let iconDynamicExtras = [];
let iconPickerReady = false;
let iconDropdownOpen = false;
/** Data URL del favicon aplicado solo, para no pisar un icono elegido a mano. */
let autoFaviconValue = '';
let suppressAutoFavicon = false;
let faviconSeq = 0;
let faviconTimer = null;
let faviconWait = null;
let faviconLookupPending = false;

/** Sentinel: abre el panel de emoji (no se guarda en shortcuts) */
const CUSTOM_EMOJI_VALUE = '__emoji__';

function escapeAttr(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

function escapeHtmlText(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Icono guardado: ruta bajo assets/icons/… o emoji antiguo */
function shortcutIconMarkup(icon) {
  if (!icon) return '';
  if (icon.includes('/') || /\.(png|jpe?g|svg|webp|gif|ico)$/i.test(icon)) {
    return `<img class="shortcut-icon-img shell-shortcut-icon-img" src="${escapeAttr(icon)}" alt="" role="presentation" draggable="false" />`;
  }
  return `<span class="shortcut-icon shell-shortcut-icon-emoji" aria-hidden="true">${escapeHtmlText(icon)}</span>`;
}

/** Fallback: si el shortcut no tiene icono, muestra la primera letra del nombre. */
function shortcutFallbackMarkup(name) {
  const trimmed = (name || '').trim();
  const letter = trimmed ? trimmed.charAt(0).toUpperCase() : '?';
  return `<span class="shell-shortcut-icon-fallback" aria-hidden="true">${escapeHtmlText(letter)}</span>`;
}

let shortcuts = [];
/** @type {Record<string, number>} */
const titleBadges = {};
/** Claves `${partition}::${url}` con ventana web abierta (main/open-shortcut.js). */
let openWebWindowKeys = new Set();
/** @type {string | null} clave del icono seleccionado (ventana al frente) */
let activeWebWindowKey = null;
let editingId = null;
let dragOperationActive = false;
/** Panel de accesos: en modo edición los iconos se reordenan arrastrando y un clic abre su editor (cambiar o eliminar). */
let shortcutsEditMode = false;
/** Sesión de arrastre para reordenar iconos. Null si no hay un dedo/puntero apoyado. */
let shortcutReorder = null;
/** Ignora el click que dispara el navegador al soltar un arrastre. */
let shortcutReorderSuppressClicksUntil = 0;

document.addEventListener(
  'click',
  (event) => {
    if (Date.now() >= shortcutReorderSuppressClicksUntil) return;
    event.preventDefault();
    event.stopPropagation();
  },
  true,
);
/** Evita spam IPC a ventanas chrome en cada renderShortcuts. */
let lastSyncedShortcutsEditModeToChrome = null;
/** Modo Foco: colección de mapKeys de shortcuts dentro del foco. */
let focusModeState = { active: false, members: new Set() };

let lastPointer = { x: 0, y: 0 };
let lastPassthroughIgnore = true;
let passthroughRaf = 0;

function syncPointerPassthrough(clientX, clientY) {
  if (dragOperationActive) {
    if (lastPassthroughIgnore !== false) {
      lastPassthroughIgnore = false;
      window.usualDesk.setIgnoreMouse(false);
    }
    return;
  }
  const inlineShortcutFormOpen =
    !!(dockInlineEditor && !dockInlineEditor.classList.contains('hidden'));
  const modalOpen =
    !modalOverlay.classList.contains('hidden') ||
    inlineShortcutFormOpen ||
    (document.documentElement.classList.contains('doc-modal-open') &&
      !document.documentElement.classList.contains('doc-modal-away')) ||
    document.documentElement.classList.contains('gesture-coach-open') ||
    !!(appearanceModalOverlay && !appearanceModalOverlay.classList.contains('hidden'));
  let overUi = modalOpen;
  if (!overUi) {
    const stack = document.elementsFromPoint(clientX, clientY);
    overUi = stack.some((el) => el.closest && el.closest('[data-mouse-hit]'));
  }
  const ignore = !overUi;
  if (ignore === lastPassthroughIgnore) return;
  lastPassthroughIgnore = ignore;
  window.usualDesk.setIgnoreMouse(ignore);
}

function setDragOperationActive(active) {
  dragOperationActive = active === true;
  if (dragOperationActive) {
    lastPassthroughIgnore = false;
    window.usualDesk.setIgnoreMouse(false);
    return;
  }
  lastPassthroughIgnore = null;
  schedulePointerPassthroughSync();
}

function schedulePointerPassthroughSync() {
  if (passthroughRaf) return;
  passthroughRaf = requestAnimationFrame(() => {
    passthroughRaf = 0;
    syncPointerPassthrough(lastPointer.x, lastPointer.y);
  });
}

window.__dockSchedulePointerPassthrough = schedulePointerPassthroughSync;

function syncIgnoreMouseForToasts() {
  if (dockToastRegistry.size > 0) {
    // Con toasts visibles capturamos clic inmediato aunque el sidebar esté cerrado.
    if (lastPassthroughIgnore !== false) {
      lastPassthroughIgnore = false;
      window.usualDesk.setIgnoreMouse(false);
    }
    return;
  }
  lastPassthroughIgnore = null;
  schedulePointerPassthroughSync();
}

function initFooter() {
  const quitBtn = document.getElementById('quit-app-btn');
  if (quitBtn) {
    quitBtn.addEventListener('click', () => {
      window.usualDesk.closeApp();
    });
  }
}

/** Lienzo de inicio: notas, descargas, calendario o historial. */
let homeView = 'todos';

function normalizeHomeView(view) {
  if (view === 'downloads' || view === 'history' || view === 'calendar') return view;
  return 'todos';
}

function applyHomeView(view) {
  homeView = normalizeHomeView(view);
  const panel = document.getElementById('dock-home-panel');
  if (panel) {
    panel.setAttribute('data-home-view', homeView);
    panel.classList.toggle('is-file-preview', homeView === 'downloads' && imageDrawerIsOpen());
  }
  kickDownloadPreviews();
  if (homeView !== 'downloads') pauseDrawerVideo();
  if (homeView === 'history') {
    wireHistoryHome();
    renderHistoryHome();
  }
  syncHomeNav();
}

function syncHomeNav() {
  const activeNotesId = window.InplaizeNotesPages?.activeId?.() || '';
  document.querySelectorAll('.home-nav-item[data-home-nav]').forEach((btn) => {
    if (btn.dataset.homeNav === 'downloads') {
      btn.setAttribute('aria-pressed', homeView === 'downloads' ? 'true' : 'false');
      return;
    }
    if (btn.dataset.homeNav === 'todos') {
      const pageId = btn.dataset.notesPageId || '';
      const on = homeView === 'todos' && (!pageId || !activeNotesId || pageId === activeNotesId);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      return;
    }
    btn.setAttribute('aria-pressed', btn.dataset.homeNav === homeView ? 'true' : 'false');
  });
}

function syncDockHomeStripBtn() {
  const btn = document.getElementById('dock-home-btn');
  if (!btn) return;
  const editor = document.getElementById('dock-inline-editor');
  const lnSurface = document.getElementById('loose-nav-surface');
  const editorOpen = editor && !editor.classList.contains('hidden');
  const looseOpen = lnSurface && !lnSurface.classList.contains('hidden');
  const homeVisible = !editorOpen && !looseOpen;
  const onNotes = homeVisible && homeView !== 'downloads';
  btn.classList.toggle('is-active', onNotes);
  btn.setAttribute('aria-pressed', onNotes ? 'true' : 'false');
}

/** Mientras esto está activo, expandir el dock no reabre el navegador del último perfil. */
let blockLooseNavResume = false;

async function goToDockWelcomeHome(view) {
  blockLooseNavResume = true;
  looseNavResumeToken += 1;
  looseNavResumePending = false;
  applyHomeView(normalizeHomeView(view));
  try {
    closeModal();
    if (typeof window.usualDesk?.looseNavClose === 'function') {
      await window.usualDesk.looseNavClose().catch(() => {});
    }
  } finally {
    // Dock cerrado con el navegador abierto: su barra queda pintada para retomarlo.
    // El main ya lo tiene cerrado y no reenvía estado, así que se despinta acá.
    if (!looseNavState.active) renderLooseNavBar(looseNavState);
    syncDockHomeStripBtn();
    setTimeout(() => {
      blockLooseNavResume = false;
    }, 400);
  }
}

function applySidebarDensityToDom(density) {
  const d = density === 'minimal' ? 'minimal' : 'normal';
  document.documentElement.setAttribute('data-sidebar-density', d);
  refreshShortcutCardsAccessibility();
}

function refreshShortcutCardsAccessibility() {
  shortcutsContainer.querySelectorAll('.shortcut-card[data-shortcut-id]').forEach((card) => {
    const id = card.dataset.shortcutId;
    const s = shortcuts.find((x) => x.id === id);
    if (!s) return;
    const hint = shortcutsEditMode
      ? `${s.name}. Clic para editarlo o eliminarlo; arrastrá para moverlo de lugar.`
      : s.name;
    card.setAttribute('aria-label', hint);
    card.setAttribute('data-tooltip', hint);
  });
}

let dockModalHidesLooseNav = false;

/** La navegación suelta es una vista nativa: tapa cualquier modal HTML, así que se despega mientras hay uno abierto. */
function syncLooseNavForDockModals() {
  const open = !!appearanceModalOverlay && !appearanceModalOverlay.classList.contains('hidden');
  if (open === dockModalHidesLooseNav) return;
  dockModalHidesLooseNav = open;
  window.usualDesk.setUrlPromptOpen?.(open)?.catch?.(() => {});
}

/** Miniatura de un tema: su dibujo (theme-art.js), pintado con los colores de ese tema. */
function buildThemePreview(themeId) {
  const preview = document.createElement('span');
  preview.className = 'theme-preview';
  preview.dataset.uiTheme = themeId;
  preview.innerHTML = window.InplaizeThemeArt?.svgFor(themeId) || '';
  return preview;
}

/** Arma las tarjetas de tema de Configuración, agrupadas, a partir de canvas-theme.js. */
function renderThemePicker() {
  const host = document.getElementById('appearance-theme-grid');
  const api = window.InplaizeCanvasTheme;
  if (!host || !api || host.childElementCount) return;
  for (const group of api.groups) {
    const title = document.createElement('div');
    title.className = 'theme-group-title';
    title.textContent = group.label;
    const grid = document.createElement('div');
    grid.className = 'theme-grid';
    for (const theme of api.themes) {
      if (theme.group !== group.id) continue;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'theme-card';
      card.setAttribute('role', 'radio');
      card.dataset.value = theme.id;
      const art = document.createElement('span');
      art.className = 'theme-card-art';
      art.setAttribute('aria-hidden', 'true');
      art.append(buildThemePreview(theme.id));
      const name = document.createElement('span');
      name.className = 'theme-card-name';
      name.textContent = theme.label;
      card.append(art, name);
      grid.appendChild(card);
    }
    host.append(title, grid);
  }
}

function syncRadioGroup(groupId, value) {
  document.getElementById(groupId)?.querySelectorAll('[role="radio"]').forEach((btn) => {
    const on = btn.dataset.value === value;
    btn.classList.toggle('is-selected', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
  });
}

function syncAppearanceControls() {
  const api = window.InplaizeCanvasTheme;
  if (!api) return;
  syncRadioGroup('appearance-theme-grid', api.get());
}

/** Tarjeta a la que pasa el foco con las flechas, Inicio y Fin. */
function nextThemeCard(cards, current, key) {
  const i = cards.indexOf(current);
  if (key === 'ArrowRight') return cards[(i + 1) % cards.length];
  if (key === 'ArrowLeft') return cards[(i - 1 + cards.length) % cards.length];
  if (key === 'Home') return cards[0];
  if (key === 'End') return cards[cards.length - 1];
  // Arriba y abajo: la tarjeta más cercana en horizontal dentro de la fila vecina.
  const from = current.getBoundingClientRect();
  let best = current;
  let bestScore = Infinity;
  for (const card of cards) {
    const r = card.getBoundingClientRect();
    const dy = key === 'ArrowDown' ? r.top - from.top : from.top - r.top;
    if (dy < 1) continue;
    const score = dy * 1000 + Math.abs(r.left - from.left);
    if (score < bestScore) {
      best = card;
      bestScore = score;
    }
  }
  return best;
}

function applyCanvasTheme(theme) {
  if (window.InplaizeCanvasTheme && typeof window.InplaizeCanvasTheme.set === 'function') {
    window.InplaizeCanvasTheme.set(theme);
  }
  syncAppearanceControls();
}

let settingsSection = 'design';
const SETTINGS_SECTIONS = ['design', 'layout', 'calc', 'varias'];
let calcSliderPlaces = 2;
let calcSaveRev = 0;
let calcSaveChain = Promise.resolve();
const CALC_THOUSANDS_CHAR = { dot: '.', comma: ',', space: ' ', none: '' };

function thousandsTokenFromChar(ch) {
  if (ch === ',') return 'comma';
  if (ch === ' ') return 'space';
  if (ch === '') return 'none';
  return 'dot';
}

function decimalTokenFromChar(ch) {
  return ch === '.' ? 'dot' : 'comma';
}

function showSettingsSection(id) {
  settingsSection = SETTINGS_SECTIONS.includes(id) ? id : 'design';
  document.querySelectorAll('[data-settings-section]').forEach((btn) => {
    const on = btn.dataset.settingsSection === settingsSection;
    btn.classList.toggle('is-selected', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
  });
  document.querySelectorAll('[data-settings-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.settingsPanel !== settingsSection;
  });
}

function syncCalcSelect(id, token) {
  const el = document.getElementById(id);
  if (!el || el.value === token) return;
  el.value = token;
}

function syncCalcControls(fmt) {
  const format = fmt || { thousands: '.', decimal: ',', decimals: 'auto' };
  syncCalcSelect('calc-thousands', thousandsTokenFromChar(format.thousands));
  syncCalcSelect('calc-decimal', decimalTokenFromChar(format.decimal));
  const auto = format.decimals === 'auto';
  const places = auto ? calcSliderPlaces : Number(format.decimals);
  const autoBtn = document.getElementById('calc-decimals-auto');
  if (autoBtn) {
    autoBtn.classList.toggle('is-selected', auto);
    autoBtn.setAttribute('aria-pressed', auto ? 'true' : 'false');
  }
  const range = document.getElementById('calc-decimals-range');
  if (range) {
    range.value = String(places);
    range.setAttribute('aria-valuetext', auto ? 'Automático' : `${places} decimales`);
    range.closest('.calc-decimals-slider')?.classList.toggle('is-auto', auto);
  }
  const badge = document.getElementById('calc-decimals-value');
  if (badge) badge.textContent = auto ? 'Auto' : String(places);
}

function renderCalcPreview() {
  const host = document.getElementById('calc-format-preview');
  const calc = window.InplaizeNotesCalc;
  if (!host || !calc || typeof calc.evaluateLines !== 'function' || typeof calc.formatNumber !== 'function') return;
  const full = { decimals: 'auto' };
  const left = [
    `${calc.formatNumber(1234567.891, true, full)} × 2`,
    `${calc.formatNumber(1, true, full)} ÷ 3`,
    calc.formatNumber(850000, true, full),
  ];
  const results = calc.evaluateLines(['=1234567.891 * 2', '=1 / 3', '=850000']);
  host.replaceChildren();
  left.forEach((label, index) => {
    const row = document.createElement('div');
    row.className = 'calc-preview-row';
    const expr = document.createElement('span');
    expr.className = 'calc-preview-expr';
    expr.textContent = label;
    const out = document.createElement('span');
    out.className = 'calc-preview-result';
    const eq = document.createElement('span');
    eq.className = 'calc-preview-eq';
    eq.textContent = '=';
    const display = results[index] && results[index].display ? results[index].display : '—';
    out.append(eq, document.createTextNode(` ${display}`));
    row.append(expr, out);
    host.appendChild(row);
  });
}

function publishCalcFormat() {
  document.dispatchEvent(new CustomEvent('inplaize-calc-format'));
}

function persistCalcFormat(fmt) {
  if (!fmt || !window.usualDesk || typeof window.usualDesk.setAppSettings !== 'function') return;
  const rev = ++calcSaveRev;
  const payload = {
    calcThousands: fmt.thousands,
    calcDecimal: fmt.decimal,
    calcDecimals: fmt.decimals,
  };
  calcSaveChain = calcSaveChain.then(() => {
    if (rev !== calcSaveRev) return null;
    return window.usualDesk.setAppSettings(payload);
  }).catch((err) => {
    console.error('set-app-settings calc', err);
  });
}

function commitCalcFormat(partial) {
  const calc = window.InplaizeNotesCalc;
  if (!calc || typeof calc.setFormat !== 'function' || typeof calc.getFormat !== 'function') return;
  const current = calc.getFormat();
  const merged = { ...current };
  if (partial && partial.thousands != null) merged.thousands = partial.thousands;
  if (partial && partial.decimal != null) merged.decimal = partial.decimal;
  if (partial && partial.decimals != null) merged.decimals = partial.decimals;
  if (merged.thousands && merged.thousands === merged.decimal) {
    if (partial && partial.decimal != null && (partial.thousands == null)) {
      merged.thousands = merged.decimal === '.' ? ',' : '.';
    } else {
      merged.decimal = merged.thousands === '.' ? ',' : '.';
    }
  }
  const next = calc.setFormat(merged);
  if (next.decimals !== 'auto') calcSliderPlaces = Number(next.decimals);
  syncCalcControls(next);
  renderCalcPreview();
  publishCalcFormat();
  persistCalcFormat(next);
}

function applyStoredCalcFormat(settings) {
  const calc = window.InplaizeNotesCalc;
  if (!calc || typeof calc.setFormat !== 'function' || !settings) return;
  const next = calc.setFormat({
    thousands: settings.calcThousands,
    decimal: settings.calcDecimal,
    decimals: settings.calcDecimals,
  });
  if (next.decimals !== 'auto') calcSliderPlaces = Number(next.decimals);
  syncCalcControls(next);
  renderCalcPreview();
  publishCalcFormat();
}

let tabChromeSaveRev = 0;
let tabChromeSaveChain = Promise.resolve();

function syncLayoutControls(prefs) {
  const current = prefs || window.InplaizeTabChrome?.get?.() || { tabBarLayout: 'side', tabShape: 'square' };
  syncRadioGroup('layout-bar', current.tabBarLayout === 'stack' ? 'stack' : 'side');
  syncRadioGroup('layout-shape', current.tabShape === 'rounded' ? 'rounded' : 'square');
}

function applyStoredTabChrome(settings) {
  if (!settings || !window.InplaizeTabChrome) return;
  const next = window.InplaizeTabChrome.apply(settings);
  syncLayoutControls(next);
  if (typeof scheduleLooseNavViewportSync === 'function') scheduleLooseNavViewportSync();
}

function persistTabChrome(prefs) {
  if (!prefs || !window.usualDesk || typeof window.usualDesk.setAppSettings !== 'function') return;
  const rev = ++tabChromeSaveRev;
  const payload = {
    tabBarLayout: prefs.tabBarLayout,
    tabShape: prefs.tabShape,
  };
  tabChromeSaveChain = tabChromeSaveChain.then(() => {
    if (rev !== tabChromeSaveRev) return null;
    return window.usualDesk.setAppSettings(payload);
  }).catch((err) => {
    console.error('set-app-settings layout', err);
  });
}

function commitTabChrome(partial) {
  if (!window.InplaizeTabChrome) return;
  const next = window.InplaizeTabChrome.apply(partial || {});
  syncLayoutControls(next);
  if (typeof scheduleLooseNavViewportSync === 'function') scheduleLooseNavViewportSync();
  persistTabChrome(next);
}

function bindLayoutChoice(groupId, read) {
  const group = document.getElementById(groupId);
  if (!group) return;
  group.addEventListener('click', (e) => {
    const btn = e.target.closest('[role="radio"]');
    if (!btn || !group.contains(btn)) return;
    commitTabChrome(read(btn.dataset.value));
  });
  group.addEventListener('keydown', (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const cards = [...group.querySelectorAll('[role="radio"]')];
    const current = cards.includes(document.activeElement) ? document.activeElement : null;
    if (!current) return;
    e.preventDefault();
    const i = cards.indexOf(current);
    let next = current;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = cards[(i + 1) % cards.length];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = cards[(i - 1 + cards.length) % cards.length];
    else if (e.key === 'Home') next = cards[0];
    else next = cards[cards.length - 1];
    commitTabChrome(read(next.dataset.value));
    next.focus();
  });
}

function bindLayoutSettings() {
  bindLayoutChoice('layout-bar', (value) => ({ tabBarLayout: value === 'stack' ? 'stack' : 'side' }));
  bindLayoutChoice('layout-shape', (value) => ({ tabShape: value === 'rounded' ? 'rounded' : 'square' }));
  syncLayoutControls();
}

function bindCalcSettings() {
  const nav = document.querySelector('.settings-nav-list');
  nav?.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-settings-section]');
    if (!tab || !nav.contains(tab)) return;
    showSettingsSection(tab.dataset.settingsSection);
  });
  nav?.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    const tabs = [...nav.querySelectorAll('[role="tab"]')];
    const current = tabs.includes(document.activeElement) ? document.activeElement : null;
    if (!current) return;
    e.preventDefault();
    const i = tabs.indexOf(current);
    let next = current;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = tabs[(i - 1 + tabs.length) % tabs.length];
    else if (e.key === 'Home') next = tabs[0];
    else next = tabs[tabs.length - 1];
    showSettingsSection(next.dataset.settingsSection);
    next.focus();
  });

  const onSelect = (id, read) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => {
      commitCalcFormat(read(el.value));
    });
  };
  onSelect('calc-thousands', (token) => ({ thousands: CALC_THOUSANDS_CHAR[token] ?? '.' }));
  onSelect('calc-decimal', (token) => ({ decimal: token === 'dot' ? '.' : ',' }));

  document.getElementById('calc-decimals-auto')?.addEventListener('click', () => {
    commitCalcFormat({ decimals: 'auto' });
  });
  document.getElementById('calc-decimals-range')?.addEventListener('input', (e) => {
    const places = Number(e.target.value);
    calcSliderPlaces = places;
    commitCalcFormat({ decimals: String(places) });
  });
}

function openAppearanceModal() {
  if (!appearanceModalOverlay) return;
  renderThemePicker();
  syncAppearanceControls();
  showSettingsSection(settingsSection);
  const current = window.InplaizeNotesCalc?.getFormat?.();
  if (current) {
    syncCalcControls(current);
    renderCalcPreview();
  }
  window.usualDesk
    .getAppSettings()
    .then((s) => {
      syncAnalyticsCheckboxFromSettings(s);
      applyStoredTabChrome(s);
    })
    .catch(() => syncAnalyticsCheckboxFromSettings({ analyticsEnabled: true }));
  appearanceModalOverlay.classList.remove('hidden');
  syncLooseNavForDockModals();
  schedulePointerPassthroughSync();
  document.querySelector('.settings-nav-item.is-selected')?.focus();
}

function closeAppearanceModal() {
  if (!appearanceModalOverlay) return;
  appearanceModalOverlay.classList.add('hidden');
  syncLooseNavForDockModals();
  schedulePointerPassthroughSync();
}

function syncAnalyticsCheckboxFromSettings(s) {
  const el = document.getElementById('settings-analytics-enabled');
  if (!el || !s) return;
  el.checked = s.analyticsEnabled !== false;
}

function removeDockToast(id) {
  const rec = dockToastRegistry.get(id);
  if (!rec) return;
  if (rec.timer) clearTimeout(rec.timer);
  rec.el.remove();
  dockToastRegistry.delete(id);
  window.usualDesk.dismissDockInAppNotification(id).catch(() => {});
  syncIgnoreMouseForToasts();
}

function pushDockToast(payload) {
  if (!dockToastStack || !payload || payload.id == null) return;
  const id = String(payload.id);
  while (dockToastRegistry.size >= DOCK_TOAST_MAX) {
    const k = dockToastRegistry.keys().next().value;
    removeDockToast(k);
  }

  const card = document.createElement('article');
  card.className = 'dock-toast-card';
  card.setAttribute('role', 'status');
  card.setAttribute('data-mouse-hit', '');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'dock-toast-close';
  closeBtn.setAttribute('aria-label', 'Cerrar');
  closeBtn.textContent = '×';

  const inner = document.createElement('div');
  inner.className = 'dock-toast-inner';

  const icon = document.createElement('img');
  icon.className = 'dock-toast-icon';
  icon.alt = '';
  const iconUrl = payload.icon && String(payload.icon).trim();
  if (iconUrl && /^https?:\/\//i.test(iconUrl)) {
    icon.src = iconUrl;
    icon.removeAttribute('hidden');
  } else {
    icon.setAttribute('hidden', 'true');
  }

  const textWrap = document.createElement('div');
  textWrap.className = 'dock-toast-text';

  const source = document.createElement('span');
  source.className = 'dock-toast-source';
  source.textContent = payload.sourceName || 'Web';

  const titleEl = document.createElement('h4');
  titleEl.className = 'dock-toast-title';
  titleEl.textContent = payload.title || 'Aviso';

  const bodyEl = document.createElement('p');
  bodyEl.className = 'dock-toast-body';
  bodyEl.textContent = payload.body || '';

  textWrap.append(source, titleEl, bodyEl);
  inner.append(icon, textWrap);
  card.append(closeBtn, inner);

  const bigUrl = payload.image && String(payload.image).trim();
  if (bigUrl && /^https?:\/\//i.test(bigUrl)) {
    const big = document.createElement('img');
    big.className = 'dock-toast-image';
    big.src = bigUrl;
    big.alt = '';
    card.append(big);
  }

  let timer = null;
  if (!payload.requireInteraction) {
    timer = setTimeout(() => removeDockToast(id), DOCK_TOAST_TTL_MS);
  }

  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    removeDockToast(id);
  });

  card.addEventListener('pointerdown', async (e) => {
    if (e.button !== 0) return;
    if (e.target === closeBtn) return;
    // Toast de descarga: imágenes, videos y PDFs abren el visor interno; el
    // resto se abre con la app del sistema (si ya terminó).
    if (payload.downloadId) {
      const d = downloadsRegistry.get(String(payload.downloadId));
      if (d && d.state === 'completed' && isPreviewableDownload(d) && d.savePath) {
        openImageDrawer(d);
        removeDockToast(id);
        return;
      }
      try {
        const res = await window.usualDesk.openDownloadFile(payload.downloadId);
        if (res && res.ok) removeDockToast(id);
      } catch {
        /* aún no disponible: se abrirá cuando termine */
      }
      return;
    }
    const key = payload.webMapKey;
    if (!key) return;
    try {
      const ok = await window.usualDesk.focusWebWindowByMapKey(key, {
        title: payload.title || '',
        body: payload.body || '',
        tag: payload.tag || '',
        data: payload.data ?? null,
      });
      if (ok) removeDockToast(id);
    } catch {
      /* noop */
    }
  });

  dockToastRegistry.set(id, { el: card, timer });
  dockToastStack.appendChild(card);
  syncIgnoreMouseForToasts();
}

function initDockInAppToasts() {
  if (!dockToastStack) return;
  window.usualDesk.onDockInAppNotification((p) => pushDockToast(p));
  window.usualDesk.onDockInAppNotificationDismiss((nid) => {
    if (nid != null) removeDockToast(String(nid));
  });
}

/* ---------------- Descargas centralizadas ---------------- */

/** Extensión en mayúsculas para el chip del icono (PDF, PNG, ZIP…). */
function downloadExtLabel(filename) {
  const name = String(filename || '');
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return 'FILE';
  return name.slice(dot + 1).toUpperCase().slice(0, 4);
}

function downloadInProgress(d) {
  return d.state === 'progressing' || d.state === 'paused';
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif']);
/** Formatos que Chromium reproduce en un <video>. El resto (mkv, avi, wmv…) sigue abriéndose con la app del sistema. */
const VIDEO_EXTS = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv', 'ogg']);
/** Videos que el filtro agrupa aunque no se puedan reproducir en el visor. */
const FILTER_VIDEO_EXTS = new Set([...VIDEO_EXTS, 'mkv', 'avi', 'wmv', 'mpeg', 'mpg', 'm2ts', 'ts']);
const FILTER_DOC_EXTS = new Set([
  'doc', 'docx', 'xls', 'xlsx', 'xlsm', 'csv', 'ppt', 'pptx', 'txt', 'rtf', 'odt', 'ods', 'odp', 'md',
]);
const FILTER_AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'oga', 'opus', 'wma', 'aiff']);
const FILTER_ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'iso']);

const downloadFilters = {
  type: 'all',
  date: 'all',
  origin: 'all',
  inProgress: false,
  query: '',
};

const DOWNLOADS_EMPTY_DEFAULT =
  'Acá aparece lo que llegue a Descargas o al Escritorio: desde tus ventanas, otros programas o tu teléfono.';
const DOWNLOADS_EMPTY_FILTERED = 'Ningún archivo coincide con estos filtros.';

/** Documentos cuya miniatura genera la propia app (no el shell de Windows). */
const DOC_THUMB_EXTS = new Set(['pdf', 'xlsx', 'xlsm', 'xls', 'csv']);

/** Versión de miniatura por descarga: se incrementa al guardar una edición
 *  para invalidar la caché del <img> (misma ruta de archivo). */
const downloadThumbVersions = new Map();

/** Caché renderer de miniaturas de documentos: id → url file:// o 'error'.
 *  Evita re-pedir la miniatura al proceso principal en cada re-render. */
const docThumbCache = new Map();

function extOfName(filename) {
  const name = String(filename || '');
  const dot = name.lastIndexOf('.');
  if (dot < 0) return '';
  return name.slice(dot + 1).toLowerCase();
}

/** ¿El archivo se puede previsualizar como imagen? */
function isImageDownload(d) {
  const ext = extOfName(d && d.filename);
  return ext ? IMAGE_EXTS.has(ext) : false;
}

/** ¿La app puede generar una miniatura del documento (PDF/Excel/CSV)? */
function isDocThumbDownload(d) {
  const ext = extOfName(d && d.filename);
  return ext ? DOC_THUMB_EXTS.has(ext) : false;
}

/** ¿Es un PDF? Se previsualiza en el drawer con el visor de Chromium. */
function isPdfDownload(d) {
  return String(d.filename || '')
    .toLowerCase()
    .endsWith('.pdf');
}

/** ¿El video se puede reproducir en el panel de la derecha? */
function isVideoDownload(d) {
  const ext = extOfName(d && d.filename);
  return ext ? VIDEO_EXTS.has(ext) : false;
}

/** ¿La descarga se puede abrir en el drawer de vista previa? */
function isPreviewableDownload(d) {
  return isImageDownload(d) || isPdfDownload(d) || isVideoDownload(d);
}

/** Inserta una miniatura (URL file://) cubriendo el tile y quita el chip.
 *  El tile puede aún no estar insertado en el DOM (caso caché durante el
 *  re-render): igualmente se agrega la <img> y se conecta al añadir la celda. */
function swapInDocThumb(tile, extChip, url) {
  if (!tile) return;
  if (tile.querySelector('.download-tile-thumb')) return;
  const img = document.createElement('img');
  img.className = 'download-tile-thumb';
  if (tile.dataset.previewKind === 'icon') {
    img.classList.add('is-icon');
    tile.classList.add('has-icon');
  }
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.src = url;
  img.addEventListener('load', () => {
    if (extChip && extChip.parentNode) extChip.remove();
  });
  img.addEventListener('error', () => {
    img.remove();
  });
  tile.prepend(img);
}

/** ¿El panel de descargas está a la vista (vista completa o franja)?
 *  Ahí recién se piden miniaturas. */
function downloadsPanelVisible() {
  const sidebarEl = document.getElementById('sidebar');
  return !!(sidebarEl && sidebarEl.classList.contains('open'));
}

/** Cola de vistas previas: de a pocas, y solo de los tiles que se están viendo. */
const PREVIEW_CONCURRENCY = 2;
let previewInflight = 0;
const previewQueue = [];
const previewQueuedIds = new Set();
const previewTiles = new Map();
let previewObserver = null;

function livePreviewTile(id) {
  return previewTiles.get(id) || null;
}

function getPreviewObserver() {
  if (previewObserver) return previewObserver;
  const root = document.getElementById('downloads-home-grid');
  previewObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const tile = entry.target;
        const id = tile.dataset.previewId;
        if (!id) continue;
        const cached = docThumbCache.get(id);
        if (cached === 'error') {
          previewObserver.unobserve(tile);
          continue;
        }
        if (cached) {
          swapInDocThumb(tile, tile._previewExt, cached);
          previewObserver.unobserve(tile);
          continue;
        }
        enqueueDownloadPreview(tile);
      }
      pumpDownloadPreviews();
    },
    { root: root || null, rootMargin: '160px' },
  );
  return previewObserver;
}

function enqueueDownloadPreview(tile) {
  const id = tile.dataset.previewId;
  if (!id || docThumbCache.has(id)) return;
  previewTiles.set(id, tile);
  if (previewQueuedIds.has(id)) return;
  previewQueuedIds.add(id);
  previewQueue.push(id);
}

/** Vuelve a medir qué tiles se ven. Hace falta al abrir el panel: mientras
 *  estaba oculto el observer no los marcaba como visibles. */
function kickDownloadPreviews() {
  if (previewObserver) {
    const tiles = document.querySelectorAll('.download-tile[data-preview-id]');
    previewObserver.disconnect();
    tiles.forEach((tile) => previewObserver.observe(tile));
  }
  pumpDownloadPreviews();
}

function pumpDownloadPreviews() {
  if (!downloadsPanelVisible()) return;
  if (!window.usualDesk || !window.usualDesk.getDownloadThumbnail) return;
  while (previewInflight < PREVIEW_CONCURRENCY && previewQueue.length) {
    const id = previewQueue.shift();
    const cached = docThumbCache.get(id);
    if (cached) {
      previewQueuedIds.delete(id);
      if (cached !== 'error') {
        const tile = livePreviewTile(id);
        if (tile && tile.isConnected) swapInDocThumb(tile, tile._previewExt, cached);
      }
      continue;
    }
    const tile = livePreviewTile(id);
    if (!tile || !tile.isConnected) {
      previewQueuedIds.delete(id);
      previewTiles.delete(id);
      continue;
    }
    previewInflight += 1;
    const fetchPreview =
      tile.dataset.previewKind === 'icon'
        ? window.usualDesk.getDownloadFileIcon
        : window.usualDesk.getDownloadThumbnail;
    Promise.resolve(fetchPreview ? fetchPreview(id) : null)
      .then((res) => {
        if (res && res.ok && res.url) {
          docThumbCache.set(id, res.url);
          const live = livePreviewTile(id);
          if (live && live.isConnected) swapInDocThumb(live, live._previewExt, res.url);
        } else {
          docThumbCache.set(id, 'error');
        }
      })
      .catch(() => {
        docThumbCache.set(id, 'error');
      })
      .finally(() => {
        previewQueuedIds.delete(id);
        previewInflight -= 1;
        pumpDownloadPreviews();
      });
  }
}

/** Chip primero. La miniatura (chica y cacheada) entra cuando el tile se ve. */
function scheduleTilePreview(tile, extChip, d, kind) {
  if (kind) tile.dataset.previewKind = kind;
  const cached = docThumbCache.get(d.id);
  if (cached === 'error') return;
  if (cached) {
    swapInDocThumb(tile, extChip, cached);
    return;
  }
  tile.dataset.previewId = d.id;
  tile._previewExt = extChip;
  previewTiles.set(d.id, tile);
  getPreviewObserver().observe(tile);
}

/** Convierte una ruta local de Windows en una URL file:// utilizable en <img>. */
function fileUrlFromPath(p) {
  if (!p) return '';
  const norm = String(p).replace(/\\/g, '/');
  return `file:///${encodeURI(norm).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

/** Arrastre interno de un archivo del home. No recorta la ventana. */
let internalFileDrag = null;

function downloadDragFile(id) {
  const d = downloadsRegistry.get(String(id));
  if (!d || d.state !== 'completed' || !d.savePath) return null;
  return {
    path: d.savePath,
    name: d.filename || 'archivo',
    size: Number(d.totalBytes) || Number(d.receivedBytes) || 0,
  };
}

function magicZoneAt(x, y) {
  const hit = document.elementFromPoint(x, y);
  return hit && hit.closest ? hit.closest('.magic-zone') : null;
}

/** El puntero salió del panel abierto (otra app, otro monitor). */
function pointerOutsideOpenDock(ev) {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar || !sidebar.classList.contains('open')) return false;
  const r = sidebar.getBoundingClientRect();
  if (r.width < 40 || r.height < 40) return false;
  const pad = 12;
  return (
    ev.clientX < r.left - pad ||
    ev.clientX > r.right + pad ||
    ev.clientY < r.top - pad ||
    ev.clientY > r.bottom + pad
  );
}

/** Acceso web bajo el puntero (WhatsApp, mail…) al que se le puede soltar el archivo. */
function springCardAt(x, y) {
  for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
    if (fileDragSpringShortcuts.has(el)) return el;
  }
  return null;
}

function clearInternalDragSpring(session) {
  if (!session) return;
  if (session.springTimer) clearTimeout(session.springTimer);
  session.springTimer = null;
  session.springCard?.classList.remove('file-drag-hover');
  session.springCard = null;
}

/**
 * El drag interno no dispara dragenter en los iconos: el spring-loading se
 * resuelve acá y después pasa a drag nativo para soltar dentro de la página.
 */
function updateInternalDragSpring(session, x, y) {
  const card = springCardAt(x, y);
  if (card === session.springCard) return;
  clearInternalDragSpring(session);
  if (!card) return;
  session.springCard = card;
  card.classList.add('file-drag-hover');
  session.springTimer = setTimeout(() => {
    session.springTimer = null;
    if (internalFileDrag !== session || session.handedOff) return;
    const shortcut = fileDragSpringShortcuts.get(card);
    clearInternalDragSpring(session);
    if (!shortcut) return;
    springLoadShortcutForFileDrag(shortcut);
    handoffInternalFileDrag({ keepDockShape: false });
  }, FILE_DRAG_SPRING_DELAY_MS);
}

function endInternalFileDrag() {
  const session = internalFileDrag;
  if (!session) return;
  clearInternalDragSpring(session);
  session.ghost.remove();
  document.removeEventListener('keydown', session.onKey, true);
  document.documentElement.classList.remove('is-internal-file-drag');
  window.MagicDrawerUI?.clearDragHover?.();
  internalFileDrag = null;
}

function moveInternalFileDrag(ev) {
  const session = internalFileDrag;
  if (!session) return;
  session.ghost.style.left = `${ev.clientX}px`;
  session.ghost.style.top = `${ev.clientY}px`;
  window.MagicDrawerUI?.hoverDragZone?.(magicZoneAt(ev.clientX, ev.clientY), session.file);
  updateInternalDragSpring(session, ev.clientX, ev.clientY);
}

function beginInternalFileDrag(tile, id) {
  const file = downloadDragFile(id);
  if (!file) return null;
  const rect = tile.getBoundingClientRect();
  const ghost = document.createElement('div');
  ghost.className = 'download-drag-ghost';
  ghost.textContent = file.name;
  // Fuera del panel: #sidebar tiene transform y un fixed adentro no sigue al cursor.
  document.body.appendChild(ghost);
  const onKey = (e) => {
    if (e.key !== 'Escape' || !internalFileDrag) return;
    e.preventDefault();
    endInternalFileDrag();
  };
  document.addEventListener('keydown', onKey, true);
  document.documentElement.classList.add('is-internal-file-drag');
  internalFileDrag = {
    id: String(id),
    file,
    tile,
    anchor: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    ghost,
    onKey,
    handedOff: false,
    pointerId: null,
    springCard: null,
    springTimer: null,
  };
  return internalFileDrag;
}

/**
 * Suelta el arrastre interno y pasa a un drag nativo para dejar el archivo
 * en otra app. Recorta la ventana: solo tiene sentido ya fuera del panel.
 * Con keepDockShape en false el dock queda sin región visible (el panel ya
 * se cerró para mostrar la ventana del acceso).
 * @param {{ keepDockShape?: boolean }} [opts]
 */
function handoffInternalFileDrag(opts) {
  const session = internalFileDrag;
  if (!session || session.handedOff) return;
  session.handedOff = true;
  const { id, tile, pointerId } = session;
  const anchor = opts && opts.keepDockShape === false ? null : session.anchor;
  try {
    if (pointerId != null && tile.hasPointerCapture?.(pointerId)) {
      tile.releasePointerCapture(pointerId);
    }
  } catch {
    /* noop */
  }
  endInternalFileDrag();
  window.usualDesk.startDownloadDrag?.(id, anchor);
}

/**
 * Dentro del panel el archivo se arrastra sin cerrar la pantalla, para
 * poder soltarlo en comprimir/convertir. Si el puntero sale del panel, ahí
 * sí empieza el drag nativo (WhatsApp, escritorio, etc.).
 * @param {HTMLElement} tile
 * @param {string} id
 */
function bindDownloadTileNativeDrag(tile, id) {
  let press = null;
  // El drag HTML del botón no lleva el archivo real.
  tile.addEventListener('dragstart', (ev) => ev.preventDefault());
  const clearPress = () => {
    if (!press) return;
    try {
      if (press.pointerId != null && tile.hasPointerCapture?.(press.pointerId)) {
        tile.releasePointerCapture(press.pointerId);
      }
    } catch {
      /* noop */
    }
    window.removeEventListener('pointermove', press.move);
    window.removeEventListener('pointerup', press.up);
    window.removeEventListener('pointercancel', press.cancel);
    press = null;
  };
  tile.addEventListener('pointerdown', (e) => {
    if (tile.dataset.suppressClick === '1') delete tile.dataset.suppressClick;
    if (e.button !== 0) return;
    if (e.target.closest && e.target.closest('.download-tile-remove, .download-tile-folder')) return;
    clearPress();
    const originX = e.clientX;
    const originY = e.clientY;
    const move = (ev) => {
      if (!press) return;
      if (!press.dragging) {
        if (Math.hypot(ev.clientX - originX, ev.clientY - originY) < 5) return;
        press.dragging = true;
        tile.dataset.suppressClick = '1';
        const session = beginInternalFileDrag(tile, id);
        if (!session) {
          clearPress();
          return;
        }
        session.pointerId = press.pointerId;
      }
      if (pointerOutsideOpenDock(ev)) {
        handoffInternalFileDrag();
        clearPress();
        return;
      }
      moveInternalFileDrag(ev);
    };
    const finish = (ev, allowDrop) => {
      const session = internalFileDrag;
      if (allowDrop && press && press.dragging && session && !session.handedOff) {
        const zone = magicZoneAt(ev.clientX, ev.clientY);
        const file = session.file;
        endInternalFileDrag();
        if (zone) window.MagicDrawerUI?.dropOnZone?.(zone, file);
      } else if (session && !session.handedOff) {
        endInternalFileDrag();
      }
      clearPress();
    };
    const up = (ev) => finish(ev, true);
    const cancel = () => finish(null, false);
    press = { move, up, cancel, dragging: false, pointerId: e.pointerId };
    try {
      tile.setPointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  });
}

/** Crea el tile (icono) de una descarga en el home. */
function buildDownloadTile(d) {
  const cell = document.createElement('div');
  cell.className = 'download-tile-cell';
  cell.dataset.state = d.state;
  cell.dataset.downloadId = String(d.id);

  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'download-tile';
  tile.title = d.filename || '';
  if (imageDrawerState.download && String(imageDrawerState.download.id) === String(d.id)) {
    tile.classList.add('is-selected');
  }

  // Recién salida del cajón mágico: pulso destacado hasta que el usuario la toca.
  if (window.MagicDrawerUI?.isFreshDownload(d.id)) {
    tile.classList.add('is-fresh');
    tile.addEventListener(
      'pointerenter',
      () => {
        tile.classList.remove('is-fresh');
        window.MagicDrawerUI?.clearFreshDownload(d.id);
      },
      { once: true },
    );
  }

  // Siempre el chip primero. Fotos, PDF y planillas piden una miniatura
  // chica recién cuando el tile está a la vista; el archivo original no se
  // decodifica en la grilla.
  const ext = document.createElement('span');
  ext.className = 'download-tile-ext';
  ext.textContent = downloadExtLabel(d.filename);
  tile.appendChild(ext);
  if (d.state === 'completed' && d.savePath) {
    if (isImageDownload(d) || isDocThumbDownload(d)) {
      scheduleTilePreview(tile, ext, d);
    } else {
      scheduleTilePreview(tile, ext, d, 'icon');
    }
  }

  // Aro/barra de progreso mientras descarga.
  if (downloadInProgress(d)) {
    const bar = document.createElement('span');
    bar.className = 'download-tile-progress';
    const fill = document.createElement('span');
    fill.className = 'download-tile-progress-fill';
    if (d.totalBytes > 0) {
      const pct = Math.min(100, (d.receivedBytes / d.totalBytes) * 100);
      fill.style.width = `${pct}%`;
    } else {
      fill.classList.add('is-indeterminate');
    }
    bar.appendChild(fill);
    tile.appendChild(bar);
  }

  // Botón quitar (esquina).
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'download-tile-remove';
  removeBtn.setAttribute('aria-label', 'Quitar de la lista');
  removeBtn.textContent = '×';
  removeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    window.usualDesk.removeDownload(d.id).catch(() => {});
    downloadsRegistry.delete(d.id);
    renderDownloadsHome();
  });

  // Botón "ver carpeta" (esquina, solo completadas).
  if (d.state === 'completed') {
    const folderBtn = document.createElement('button');
    folderBtn.type = 'button';
    folderBtn.className = 'download-tile-folder';
    folderBtn.setAttribute('aria-label', 'Ver en carpeta');
    folderBtn.textContent = '⌕';
    folderBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.usualDesk.showDownloadInFolder(d.id).catch(() => {});
    });
    tile.appendChild(folderBtn);
  }

  tile.appendChild(removeBtn);

  // Arrastrar el tile (no un drag HTML del botón/miniatura) inicia un drag
  // nativo del archivo: se puede soltar en WhatsApp, mail, el escritorio, etc.
  if (d.state === 'completed' && d.savePath) {
    tile.classList.add('is-draggable');
    bindDownloadTileNativeDrag(tile, d.id);
  }

  // Click en el tile: imágenes, videos y PDFs abren el drawer de vista previa;
  // el resto se abre con la app del sistema. Si va en curso, cancela.
  tile.addEventListener('click', (e) => {
    if (tile.dataset.suppressClick === '1') {
      delete tile.dataset.suppressClick;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (d.state === 'completed') {
      // Ver el archivo no cambia el orden: la grilla queda por fecha de descarga.
      if (isPreviewableDownload(d) && d.savePath) {
        // Desde la columna el visor ocupa el lugar de la página.
        if (homeView === 'history') {
          applyHomeView('downloads');
          syncDockHomeStripBtn();
        }
        openImageDrawer(d);
      } else {
        window.usualDesk.openDownloadFile(d.id).catch(() => {});
      }
    } else if (downloadInProgress(d)) {
      window.usualDesk.cancelDownload(d.id).catch(() => {});
    }
  });

  // Nombre del archivo superpuesto arriba de la imagen (con backdrop-filter).
  const label = document.createElement('span');
  label.className = 'download-tile-label';
  label.textContent = d.filename || 'descarga';
  tile.appendChild(label);

  cell.append(tile);
  return cell;
}

function downloadTypeOf(d) {
  const ext = extOfName(d && d.filename);
  if (!ext) return 'other';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (FILTER_VIDEO_EXTS.has(ext)) return 'video';
  if (ext === 'pdf') return 'pdf';
  if (FILTER_DOC_EXTS.has(ext)) return 'doc';
  if (FILTER_AUDIO_EXTS.has(ext)) return 'audio';
  if (FILTER_ARCHIVE_EXTS.has(ext)) return 'archive';
  return 'other';
}

function downloadOriginOf(d) {
  const src = String((d && d.sourceName) || '');
  if (src === 'Escritorio') return 'desktop';
  if (src === 'Teléfono') return 'phone';
  return 'downloads';
}

function downloadMatchesFilters(d, now, todayMs) {
  if (downloadFilters.type !== 'all' && downloadTypeOf(d) !== downloadFilters.type) return false;
  if (downloadFilters.origin !== 'all' && downloadOriginOf(d) !== downloadFilters.origin) return false;
  if (downloadFilters.inProgress && !downloadInProgress(d)) return false;
  if (downloadFilters.query) {
    const name = String((d && d.filename) || '').toLowerCase();
    if (!name.includes(downloadFilters.query)) return false;
  }
  if (downloadFilters.date === 'all') return true;
  const ts = effectiveTsOf(d);
  if (downloadFilters.date === 'today') return ts >= todayMs;
  const windowMs = downloadFilters.date === '7d' ? 7 * 86400000 : 30 * 86400000;
  return now - ts < windowMs;
}

function initDownloadFilters() {
  const root = document.getElementById('downloads-filters');
  if (!root || root.dataset.bound === '1') return;
  root.dataset.bound = '1';
  root.querySelectorAll('select[data-filter]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const key = sel.dataset.filter;
      const value = String(sel.value || '');
      if (!key || !(key in downloadFilters) || downloadFilters[key] === value) return;
      downloadFilters[key] = value;
      renderDownloadsHome();
    });
  });
  const progressSel = document.getElementById('downloads-filter-progress');
  progressSel?.addEventListener('change', () => {
    downloadFilters.inProgress = progressSel.value === 'progress';
    renderDownloadsHome();
  });
  const search = document.getElementById('downloads-filter-search');
  search?.addEventListener('input', () => {
    downloadFilters.query = String(search.value || '').trim().toLowerCase();
    renderDownloadsHome();
  });
}

/** Orden y atenuación por fecha de descarga. Abrir un archivo no lo mueve. */
function effectiveTsOf(d) {
  return Number(d && d.startedAt) || 0;
}

/** Clasifica un timestamp (ms) en una de las secciones del home. */
function downloadBucketOf(ts, now, todayMs) {
  if (now - ts < 3600000) return 'recien';
  if (ts >= todayMs) return 'hoy';
  return 'mas_antiguos';
}

/** Clase de opacidad por antigüedad: recién = normal; hoy = 70%; antes = 40%. */
const DOWNLOAD_BUCKET_CLASS = {
  recien: '',
  hoy: 'is-today',
  mas_antiguos: 'is-older',
};

function renderDownloadsHome() {
  const container = document.getElementById('downloads-home-grid');
  const empty = document.getElementById('downloads-home-empty');
  if (!container) return;

  const items = [...downloadsRegistry.values()].sort(
    (a, b) => effectiveTsOf(b) - effectiveTsOf(a),
  );

  const phone = document.getElementById('downloads-phone-cell');
  container.replaceChildren();
  if (phone) container.appendChild(phone);

  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const visible = items.filter((d) => downloadMatchesFilters(d, now, todayMs));

  if (
    imageDrawerState.download &&
    !visible.some((d) => String(d.id) === String(imageDrawerState.download.id))
  ) {
    closeImageDrawer();
  }

  // Sin divisores: los tiles fluyen continuos y se atenúan según su antigüedad
  // (recién = opaco, hoy = 70%, ayer o antes = 40%). El orden ya viene de más
  // nuevo a más viejo, así que los grupos quedan agrupados naturalmente.
  for (const d of visible) {
    const bucket = downloadBucketOf(effectiveTsOf(d), now, todayMs);
    const tile = buildDownloadTile(d);
    const cls = DOWNLOAD_BUCKET_CLASS[bucket];
    if (cls) tile.classList.add(cls);
    container.appendChild(tile);
  }

  if (empty) {
    empty.textContent = items.length > 0 && visible.length === 0
      ? DOWNLOADS_EMPTY_FILTERED
      : DOWNLOADS_EMPTY_DEFAULT;
    empty.classList.toggle('hidden', visible.length > 0);
  }
  schedulePointerPassthroughSync();
}

function handleDownloadEvent(payload, phase) {
  if (!payload || payload.id == null) return;
  const id = String(payload.id);
  downloadsRegistry.set(id, { ...payload, id });
  renderDownloadsHome();

  if (phase === 'started') {
    pushDockToast({
      id: `dl-start-${id}`,
      downloadId: id,
      sourceName: payload.sourceName || 'Web',
      title: 'Descargando',
      body: payload.filename || '',
    });
  } else if (phase === 'done') {
    const done = downloadsRegistry.get(id);
    const ok = done && done.state === 'completed';
    // Al terminar, reemplazamos el toast de inicio por el de fin (mismo id base).
    removeDockToast(`dl-start-${id}`);
    pushDockToast({
      id: `dl-done-${id}`,
      downloadId: id,
      sourceName: payload.sourceName || 'Web',
      title: ok ? 'Descarga completa · abrir' : 'Descarga no finalizada',
      body: payload.filename || '',
    });
  }
}

/* Tile del teléfono: QR generado en el main con la IP LAN actual. */
function initPhoneUploadTile() {
  const tile = document.getElementById('downloads-phone-tile');
  const qrImg = document.getElementById('downloads-phone-qr');
  const hint = document.getElementById('downloads-phone-hint');
  if (!tile || !qrImg || !hint || !window.usualDesk.getPhoneUploadInfo) return;

  const loadQr = async () => {
    qrImg.classList.add('hidden');
    qrImg.removeAttribute('src');
    hint.classList.remove('hidden');
    hint.textContent = 'Generando…';
    try {
      const info = await window.usualDesk.getPhoneUploadInfo();
      if (info && info.ok && info.qrDataUrl) {
        qrImg.src = info.qrDataUrl;
        qrImg.classList.remove('hidden');
        hint.classList.add('hidden');
      } else if (info && info.error === 'NO_LAN') {
        hint.textContent = 'Sin Wi-Fi. Conectate a una red e intentá de nuevo.';
      } else {
        hint.textContent = 'No se pudo generar el QR. Tocá para reintentar.';
      }
    } catch {
      hint.textContent = 'No se pudo generar el QR. Tocá para reintentar.';
    }
  };

  loadQr();
  tile.addEventListener('click', loadQr);
}

async function initDownloadsUI() {
  initPhoneUploadTile();
  initDownloadFilters();

  if (window.usualDesk.onDownloadStarted) {
    window.usualDesk.onDownloadStarted((p) => handleDownloadEvent(p, 'started'));
  }
  if (window.usualDesk.onDownloadUpdated) {
    window.usualDesk.onDownloadUpdated((p) => handleDownloadEvent(p, 'updated'));
  }
  if (window.usualDesk.onDownloadDone) {
    window.usualDesk.onDownloadDone((p) => handleDownloadEvent(p, 'done'));
  }

  try {
    const hist = await window.usualDesk.getDownloads();
    if (Array.isArray(hist)) {
      for (const d of hist) {
        if (d && d.id != null) downloadsRegistry.set(String(d.id), { ...d, id: String(d.id) });
      }
      renderDownloadsHome();
    }
  } catch {
    /* noop */
  }
}

/* ---------------- Visor fijo de vista previa / edición de imágenes ---------------- */

/**
 * Visor del tercio derecho. Aparece solo al abrir una imagen, un PDF o un
 * video. Edición mínima de imágenes: rotar 90°, espejar horizontal y guardar
 * (sobrescribe el archivo). Solo se puede guardar en formatos re-codificables
 * (png/jpg/webp); el resto (gif, svg, ico…) se previsualiza en modo solo lectura.
 */
const imageDrawerState = {
  download: null,
  mode: 'image', // 'image' | 'pdf' | 'video'
  img: null,
  rotation: 0, // 0 | 90 | 180 | 270
  flipH: false,
  dirty: false,
  editable: false,
  view: { scale: 1, x: 0, y: 0 },
};

/** Mime de salida si el formato admite re-codificación desde canvas. */
function imageEditMime(filename) {
  const name = String(filename || '').toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.webp')) return 'image/webp';
  return null;
}

function imageDrawerIsOpen() {
  return !!imageDrawerState.download;
}

function resetImageDrawerView() {
  imageDrawerState.view = { scale: 1, x: 0, y: 0 };
  applyImageDrawerTransform();
}

/** Zoom hacia el cursor y arrastre, como en un mapa. */
function applyImageDrawerTransform() {
  const canvas = document.getElementById('image-drawer-canvas');
  const body = canvas && canvas.parentElement;
  const view = imageDrawerState.view || { scale: 1, x: 0, y: 0 };
  if (!canvas) return;
  const fitted = view.scale <= 1.001 && Math.abs(view.x) < 0.5 && Math.abs(view.y) < 0.5;
  canvas.style.transform = fitted ? '' : `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  if (body) {
    body.classList.toggle('is-zoomed', imageDrawerState.mode === 'image' && !!imageDrawerState.img && !fitted);
  }
}

function zoomImageDrawerAt(clientX, clientY, nextScale) {
  const canvas = document.getElementById('image-drawer-canvas');
  const body = canvas && canvas.parentElement;
  if (!canvas || !body || imageDrawerState.mode !== 'image' || !imageDrawerState.img) return;
  const rect = body.getBoundingClientRect();
  const px = clientX - rect.left - rect.width / 2;
  const py = clientY - rect.top - rect.height / 2;
  const view = imageDrawerState.view || { scale: 1, x: 0, y: 0 };
  const scale = view.scale > 0 ? view.scale : 1;
  const next = Math.min(8, Math.max(1, nextScale));
  if (next <= 1.001) {
    imageDrawerState.view = { scale: 1, x: 0, y: 0 };
  } else {
    const k = next / scale;
    imageDrawerState.view = {
      scale: next,
      x: px - (px - view.x) * k,
      y: py - (py - view.y) * k,
    };
  }
  applyImageDrawerTransform();
}

/** Marca la tarjeta del archivo abierto en el visor y activa el modo vista previa. */
function syncFilePreviewSelection() {
  const d = imageDrawerState.download;
  const selectedId = d ? String(d.id) : null;
  for (const cell of document.querySelectorAll('.download-tile-cell[data-download-id]')) {
    cell
      .querySelector('.download-tile')
      ?.classList.toggle('is-selected', cell.dataset.downloadId === selectedId);
  }
  document.getElementById('dock-home-panel')?.classList.toggle('is-file-preview', !!d);
}

/** Redibuja el canvas aplicando rotación y espejado sobre el tamaño natural. */
function drawImageDrawerCanvas() {
  const canvas = document.getElementById('image-drawer-canvas');
  const { img, rotation, flipH } = imageDrawerState;
  if (!canvas || !img) return;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const swapped = rotation === 90 || rotation === 270;
  canvas.width = swapped ? h : w;
  canvas.height = swapped ? w : h;
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  if (flipH) ctx.scale(-1, 1);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
}

function syncImageDrawerControls() {
  const { dirty, editable } = imageDrawerState;
  const saveBtn = document.getElementById('image-drawer-save');
  if (saveBtn) {
    saveBtn.disabled = !dirty || !editable;
    saveBtn.textContent = 'Guardar';
  }
  for (const id of ['image-drawer-rotate-left', 'image-drawer-rotate-right', 'image-drawer-flip']) {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = !editable || !imageDrawerState.img;
  }
}

const DRAWER_LOAD_ERROR = 'No se pudo cargar el archivo.';
const DRAWER_VIDEO_ERROR = 'No se puede reproducir este video acá.';

function drawerVideoEl() {
  return document.getElementById('image-drawer-video');
}

/** Pausa sin soltar el archivo, para cuando el panel deja de verse. */
function pauseDrawerVideo() {
  const video = drawerVideoEl();
  if (video && !video.paused) video.pause();
}

/** Corta el video sin disparar una carga vacía (se va a asignar otro src). */
function detachDrawerVideo() {
  const video = drawerVideoEl();
  if (!video) return;
  video.onerror = null;
  video.pause();
  video.removeAttribute('src');
  video.classList.add('hidden');
}

/** Suelta el archivo de video para que deje de sonar y no quede trabado. */
function unloadDrawerVideo() {
  const video = drawerVideoEl();
  detachDrawerVideo();
  if (!video) return;
  try {
    video.load();
  } catch {
    /* noop */
  }
}

function hideDrawerPdf() {
  document.getElementById('image-drawer-pdf')?.remove();
}

/**
 * webview (no iframe): el visor de PDF de Chromium no funciona en iframes dentro de Electron.
 * Un webview es un proceso aparte aunque esté vacío, así que existe solo mientras se ve un PDF.
 */
function createDrawerPdf() {
  const video = drawerVideoEl();
  if (!video) return null;
  const el = document.createElement('webview');
  el.id = 'image-drawer-pdf';
  el.className = 'image-drawer-pdf';
  el.setAttribute('plugins', 'true');
  video.before(el);
  return el;
}

/** Muestra una descarga completada (imagen, PDF o video) en el visor fijo. */
function openImageDrawer(d) {
  const drawer = document.getElementById('image-drawer');
  const title = document.getElementById('image-drawer-title');
  const canvas = document.getElementById('image-drawer-canvas');
  const video = drawerVideoEl();
  const errorEl = document.getElementById('image-drawer-error');
  const placeholder = document.getElementById('image-drawer-placeholder');
  if (!drawer || !canvas) return;

  const isPdf = isPdfDownload(d);
  const isVideo = isVideoDownload(d);
  imageDrawerState.download = d;
  imageDrawerState.mode = isPdf ? 'pdf' : isVideo ? 'video' : 'image';
  imageDrawerState.img = null;
  imageDrawerState.rotation = 0;
  imageDrawerState.flipH = false;
  imageDrawerState.dirty = false;
  imageDrawerState.editable = !isPdf && !isVideo && !!imageEditMime(d.filename);
  resetImageDrawerView();

  if (title) title.textContent = d.filename || '';
  if (errorEl) {
    errorEl.textContent = DRAWER_LOAD_ERROR;
    errorEl.classList.add('hidden');
  }
  placeholder?.classList.add('hidden');
  window.MagicDrawerUI?.hideViews();
  drawer.classList.toggle('is-video', isVideo);
  syncImageDrawerControls();

  canvas.classList.add('hidden');
  hideDrawerPdf();

  if (isVideo) {
    detachDrawerVideo();
    if (!video) {
      errorEl?.classList.remove('hidden');
    } else {
      const url = fileUrlFromPath(d.savePath);
      video.onerror = () => {
        if (imageDrawerState.download !== d || imageDrawerState.mode !== 'video') return;
        if (video.getAttribute('src') !== url) return;
        video.classList.add('hidden');
        if (errorEl) {
          errorEl.textContent = DRAWER_VIDEO_ERROR;
          errorEl.classList.remove('hidden');
        }
      };
      video.classList.remove('hidden');
      video.src = url;
      video.play().catch(() => {});
      video.focus({ preventScroll: true });
    }
  } else if (isPdf) {
    unloadDrawerVideo();
    // PDF: visor integrado de Chromium en un <webview>; sin herramientas de edición.
    const pdfFrame = createDrawerPdf();
    if (pdfFrame) {
      // El webview debe estar visible ANTES de navegar: oculto (display:none)
      // no tiene webContents adjunto y la carga falla.
      pdfFrame.src = fileUrlFromPath(d.savePath);
    } else {
      errorEl?.classList.remove('hidden');
    }
  } else {
    unloadDrawerVideo();
    canvas.classList.remove('hidden');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const img = new Image();
    const v = downloadThumbVersions.get(d.id);
    img.onload = () => {
      if (imageDrawerState.download !== d) return; // se abrió otra imagen mientras cargaba
      imageDrawerState.img = img;
      drawImageDrawerCanvas();
      syncImageDrawerControls();
    };
    img.onerror = () => {
      if (imageDrawerState.download !== d) return;
      canvas.classList.add('hidden');
      errorEl?.classList.remove('hidden');
    };
    img.src = fileUrlFromPath(d.savePath) + (v ? `?v=${v}` : '');
  }

  drawer.classList.remove('is-empty');
  syncFilePreviewSelection();
  schedulePointerPassthroughSync();
}

/** Vuelve el visor al estado vacío (placeholder), sin archivo seleccionado. */
function closeImageDrawer() {
  const drawer = document.getElementById('image-drawer');
  drawer?.classList.add('is-empty');
  drawer?.classList.remove('is-video');
  const title = document.getElementById('image-drawer-title');
  if (title) title.textContent = '';
  const canvas = document.getElementById('image-drawer-canvas');
  canvas?.classList.add('hidden');
  hideDrawerPdf();
  unloadDrawerVideo();
  const errorEl = document.getElementById('image-drawer-error');
  if (errorEl) {
    errorEl.textContent = DRAWER_LOAD_ERROR;
    errorEl.classList.add('hidden');
  }
  window.MagicDrawerUI?.hideViews();
  document.getElementById('image-drawer-placeholder')?.classList.remove('hidden');
  imageDrawerState.download = null;
  imageDrawerState.mode = 'image';
  imageDrawerState.img = null;
  imageDrawerState.dirty = false;
  resetImageDrawerView();
  syncFilePreviewSelection();
  schedulePointerPassthroughSync();
}

async function saveImageDrawerEdit() {
  const { download: d, img, editable } = imageDrawerState;
  const canvas = document.getElementById('image-drawer-canvas');
  const saveBtn = document.getElementById('image-drawer-save');
  if (!d || !img || !editable || !canvas) return;
  const mime = imageEditMime(d.filename);
  if (!mime) return;
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Guardando…';
  }
  try {
    const dataUrl = canvas.toDataURL(mime, mime === 'image/png' ? undefined : 0.92);
    const res = await window.usualDesk.saveDownloadImageEdit(d.id, dataUrl);
    if (res && res.ok) {
      imageDrawerState.dirty = false;
      downloadThumbVersions.set(d.id, (downloadThumbVersions.get(d.id) || 0) + 1);
      docThumbCache.delete(d.id);
      renderDownloadsHome();
      if (saveBtn) saveBtn.textContent = 'Guardado ✓';
      setTimeout(() => syncImageDrawerControls(), 1200);
      return;
    }
  } catch {
    /* cae al estado de error de abajo */
  }
  if (saveBtn) {
    saveBtn.disabled = false;
    saveBtn.textContent = 'Reintentar';
  }
}

function initImageDrawer() {
  document.getElementById('image-drawer-close')?.addEventListener('click', closeImageDrawer);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !imageDrawerIsOpen()) return;
    // Escape primero sale de pantalla completa del video; no cierra el visor.
    if (document.fullscreenElement) return;
    closeImageDrawer();
  });

  const applyEdit = (mutate) => {
    if (!imageDrawerState.img || !imageDrawerState.editable) return;
    mutate();
    imageDrawerState.dirty = true;
    drawImageDrawerCanvas();
    resetImageDrawerView();
    syncImageDrawerControls();
  };

  const drawerBody = document.querySelector('#image-drawer .image-drawer-body');
  let imagePan = null;
  drawerBody?.addEventListener('wheel', (e) => {
    if (imageDrawerState.mode !== 'image' || !imageDrawerState.img) return;
    if (e.target.closest('button, a, input, textarea, .magic-options, .magic-loader, .magic-result')) return;
    e.preventDefault();
    const view = imageDrawerState.view || { scale: 1, x: 0, y: 0 };
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomImageDrawerAt(e.clientX, e.clientY, view.scale * Math.exp(-dy * 0.0018));
  }, { passive: false });
  drawerBody?.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const view = imageDrawerState.view;
    if (!view || view.scale <= 1.001 || imageDrawerState.mode !== 'image') return;
    if (e.target.closest('button, a, input, textarea, .magic-options, .magic-loader, .magic-result')) return;
    imagePan = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      ox: view.x,
      oy: view.y,
    };
    drawerBody.classList.add('is-panning');
    drawerBody.setPointerCapture(e.pointerId);
  });
  drawerBody?.addEventListener('pointermove', (e) => {
    if (!imagePan || e.pointerId !== imagePan.id) return;
    imageDrawerState.view.x = imagePan.ox + (e.clientX - imagePan.x);
    imageDrawerState.view.y = imagePan.oy + (e.clientY - imagePan.y);
    applyImageDrawerTransform();
  });
  const endImagePan = (e) => {
    if (!imagePan || (e && e.pointerId !== imagePan.id)) return;
    imagePan = null;
    drawerBody?.classList.remove('is-panning');
  };
  drawerBody?.addEventListener('pointerup', endImagePan);
  drawerBody?.addEventListener('pointercancel', endImagePan);
  drawerBody?.addEventListener('dblclick', (e) => {
    if (imageDrawerState.mode !== 'image' || !imageDrawerState.img) return;
    if (e.target.closest('button, a, input, textarea')) return;
    const view = imageDrawerState.view || { scale: 1 };
    if (view.scale > 1.001) resetImageDrawerView();
    else zoomImageDrawerAt(e.clientX, e.clientY, 2);
  });
  document.getElementById('image-drawer-rotate-left')?.addEventListener('click', () => {
    applyEdit(() => {
      imageDrawerState.rotation = (imageDrawerState.rotation + 270) % 360;
    });
  });
  document.getElementById('image-drawer-rotate-right')?.addEventListener('click', () => {
    applyEdit(() => {
      imageDrawerState.rotation = (imageDrawerState.rotation + 90) % 360;
    });
  });
  document.getElementById('image-drawer-flip')?.addEventListener('click', () => {
    applyEdit(() => {
      imageDrawerState.flipH = !imageDrawerState.flipH;
    });
  });

  document.getElementById('image-drawer-open-external')?.addEventListener('click', () => {
    const d = imageDrawerState.download;
    if (d) window.usualDesk.openDownloadFile(d.id).catch(() => {});
  });
  document.getElementById('image-drawer-show-folder')?.addEventListener('click', () => {
    const d = imageDrawerState.download;
    if (d) window.usualDesk.showDownloadInFolder(d.id).catch(() => {});
  });
  document.getElementById('image-drawer-save')?.addEventListener('click', saveImageDrawerEdit);
}

function initAppSettingsUI() {
  const analyticsCb = document.getElementById('settings-analytics-enabled');
  analyticsCb?.addEventListener('change', async () => {
    try {
      await window.usualDesk.setAppSettings({ analyticsEnabled: !!analyticsCb.checked });
    } catch (err) {
      console.error('set-app-settings analyticsEnabled', err);
    }
  });

  const replayBtn = document.getElementById('onboarding-replay-btn');
  replayBtn?.addEventListener('click', async () => {
    if (!window.UsualDeskOnboarding || typeof window.UsualDeskOnboarding.start !== 'function') {
      return;
    }
    closeAppearanceModal();
    // El panel ya estaba abierto (estábamos en Configuración); aseguramos
    // que siga así por si algún listener lo hubiese colapsado.
    try {
      if (window.usualDesk.expandSidebar) {
        await window.usualDesk.expandSidebar();
      }
    } catch {
      /* no crítico */
    }
    setTimeout(() => {
      try {
        window.UsualDeskOnboarding.start({ preview: true });
      } catch (err) {
        console.error('onboarding-preview-start', err);
      }
    }, 120);
  });

  renderThemePicker();
  showSettingsSection(settingsSection);
  bindCalcSettings();
  bindLayoutSettings();
  // Ya no hay selector de acento: queda el color propio de cada tema.
  window.InplaizeCanvasTheme?.setColor?.('auto');
  const themeGrid = document.getElementById('appearance-theme-grid');
  themeGrid?.addEventListener('click', (e) => {
    const card = e.target.closest('[role="radio"]');
    if (card?.dataset.value) applyCanvasTheme(card.dataset.value);
  });
  themeGrid?.addEventListener('keydown', (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const cards = [...themeGrid.querySelectorAll('[role="radio"]')];
    const current = cards.includes(document.activeElement) ? document.activeElement : null;
    if (!current) return;
    e.preventDefault();
    const next = nextThemeCard(cards, current, e.key);
    applyCanvasTheme(next.dataset.value);
    next.focus();
  });

  syncAppearanceControls();

  document.getElementById('appearance-modal-close')?.addEventListener('click', () => closeAppearanceModal());
  appearanceModalOverlay?.addEventListener('click', (e) => {
    if (e.target === appearanceModalOverlay) closeAppearanceModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (appearanceModalOverlay && !appearanceModalOverlay.classList.contains('hidden')) {
      closeAppearanceModal();
    }
  });

  window.usualDesk.onAppSettingsChanged((s) => {
    if (s && (s.tabBarLayout || s.tabShape)) applyStoredTabChrome(s);
    if (s && s.sidebarDensity) {
      applySidebarDensityToDom(s.sidebarDensity);
    }
    if (s && typeof s.analyticsEnabled === 'boolean') {
      syncAnalyticsCheckboxFromSettings(s);
    }
    if (s) {
      applyDockHotkeyLabel(s);
      window.usualDesk
        .getOpenWebWindowKeys()
        .then((keys) => {
          openWebWindowKeys = new Set(Array.isArray(keys) ? keys : []);
          updateAllShortcutWebInactiveStates();
        })
        .catch(() => {});
    }
  });
}

function applyDockHotkeyLabel(settings) {
  const keys = settings && Array.isArray(settings.dockHotkey) ? settings.dockHotkey : null;
  const label = keys && keys.length === 3 ? keys.join(' + ') : 'Ctrl + Alt + D';
  const toggle = document.getElementById('toggle-btn');
  if (toggle) {
    toggle.setAttribute(
      'data-tooltip',
      'Abrir o cerrar el panel del dock (clic). Atajo global: si la home o una ventana está al frente, oculta inplaize; si no, trae la última (home o ventana) al frente ('
        + label
        + ')',
    );
  }
  const help = document.getElementById('settings-onboarding-help');
  if (help) {
    help.textContent =
      'Volvé a ver el recorrido guiado: el atajo '
      + label
      + ' y cómo agregar tu primera ventana.';
  }
}

async function loadInitialDockSettings() {
  try {
    const s = await window.usualDesk.getAppSettings();
    applySidebarDensityToDom(s.sidebarDensity);
    applyDockHotkeyLabel(s);
    applyStoredCalcFormat(s);
    applyStoredTabChrome(s);
  } catch {
    applySidebarDensityToDom('normal');
  }
}

function isAssetIconPath(v) {
  if (!v || typeof v !== 'string') return false;
  return v.includes('/') || /\.(png|jpe?g|svg|webp|gif|ico)$/i.test(v);
}

function isSiteIconValue(v) {
  return typeof v === 'string' && v.startsWith('data:image/');
}

/** Solo nombre legible, sin extensión ni nombre de archivo */
function formatIconPrettyName(title, file) {
  const stem = title || file.replace(/\.[^.]+$/, '');
  const raw = stem.replace(/[-_]/g, ' ');
  return raw.replace(/\b\w/g, (c) => c.toUpperCase());
}

function allIconRows() {
  return [...iconBuiltinRows, ...iconDynamicExtras];
}

function rowForValue(v) {
  return allIconRows().find((r) => r.value === v);
}

function dropStaleSiteIconRows(keep) {
  iconDynamicExtras = iconDynamicExtras.filter((row) => !isSiteIconValue(row.value) || row.value === keep);
}

function ensureDynamicRowForValue(v) {
  if (!v) return;
  if (rowForValue(v)) return;
  const label = isSiteIconValue(v)
    ? 'Icono del sitio'
    : isAssetIconPath(v)
      ? formatIconPrettyName('', pathBaseName(v))
      : 'Personalizado';
  iconDynamicExtras.push({
    value: v,
    label,
    src: isAssetIconPath(v) ? v : null,
  });
}

function pathBaseName(p) {
  if (!p || typeof p !== 'string') return '';
  const parts = p.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || '';
}

function renderIconList() {
  if (!iconSelectList) return;
  iconSelectList.innerHTML = '';
  const current = (inputIcon && inputIcon.value ? inputIcon.value : '').trim();
  const currentIsEmoji = current.length > 0 && !isAssetIconPath(current);

  allIconRows().forEach((entry) => {
    const li = document.createElement('li');
    li.className = 'icon-select-option';
    li.setAttribute('role', 'option');
    li.dataset.value = entry.value;
    let selected = false;
    if (entry.isEmojiPicker) {
      selected = currentIsEmoji;
    } else {
      selected = entry.value === current;
    }
    li.setAttribute('aria-selected', selected ? 'true' : 'false');
    if (selected) li.classList.add('is-selected');

    if (entry.src) {
      const img = document.createElement('img');
      img.className = 'icon-select-option-thumb';
      img.src = entry.src;
      img.alt = '';
      img.loading = 'lazy';
      li.appendChild(img);
    } else if (entry.isEmojiPicker) {
      const ph = document.createElement('span');
      ph.className = 'icon-select-option-emoji';
      ph.textContent = '😀';
      ph.setAttribute('aria-hidden', 'true');
      li.appendChild(ph);
    } else {
      const ph = document.createElement('span');
      ph.className = 'icon-select-option-empty';
      ph.textContent = '—';
      li.appendChild(ph);
    }
    const span = document.createElement('span');
    span.className = 'icon-select-option-label';
    span.textContent = entry.label;
    li.appendChild(span);

    li.addEventListener('click', (e) => {
      e.stopPropagation();
      onIconOptionChosen(entry.isEmojiPicker ? CUSTOM_EMOJI_VALUE : entry.value);
      closeIconDropdown();
    });
    iconSelectList.appendChild(li);
  });
}

function updateTriggerDisplay() {
  if (!inputIcon || !iconSelectTriggerThumb || !iconSelectTriggerText) return;
  const v = (inputIcon.value || '').trim();
  iconSelectTriggerThumb.innerHTML = '';
  const iconIsImage = !!(v && (v.includes('/') || /\.(png|jpe?g|svg|webp|gif|ico)$/i.test(v)));
  const invertRow = document.querySelector('.icon-invert-toggle');
  if (invertRow) {
    invertRow.hidden = !iconIsImage;
    invertRow.classList.toggle('hidden', !iconIsImage);
  }
  if (!iconIsImage && inputIconInvert) inputIconInvert.checked = false;
  iconSelectTriggerThumb.classList.toggle(
    'is-inverted',
    !!(inputIconInvert && inputIconInvert.checked && iconIsImage),
  );
  if (!v) {
    iconSelectTriggerText.textContent = faviconLookupPending ? 'Buscando icono…' : 'Sin icono';
    return;
  }
  if (isAssetIconPath(v)) {
    const row = rowForValue(v);
    if (row && row.src) {
      const img = document.createElement('img');
      img.src = row.src;
      img.alt = '';
      iconSelectTriggerThumb.appendChild(img);
    }
    iconSelectTriggerText.textContent = row ? row.label : 'Icono';
    return;
  }
  const span = document.createElement('span');
  span.className = 'icon-select-trigger-emoji';
  span.textContent = v;
  span.setAttribute('aria-hidden', 'true');
  iconSelectTriggerThumb.appendChild(span);
  iconSelectTriggerText.textContent = 'Personalizado';
}

function setCustomEmojiPanel(visible) {
  const wrap = document.getElementById('icon-custom-emoji-wrap');
  const inp = document.getElementById('input-custom-emoji');
  if (!wrap || !inp) return;
  wrap.classList.toggle('hidden', !visible);
  if (visible) {
    inp.value = (inputIcon && inputIcon.value && !isAssetIconPath(inputIcon.value.trim())
      ? inputIcon.value.trim()
      : '');
    requestAnimationFrame(() => inp.focus());
  } else {
    inp.value = '';
  }
}

function openIconDropdown() {
  if (!iconSelectList || !iconSelectTrigger) return;
  iconDropdownOpen = true;
  iconSelectList.classList.remove('hidden');
  iconSelectTrigger.setAttribute('aria-expanded', 'true');
  renderIconList();
}

function closeIconDropdown() {
  if (!iconSelectList || !iconSelectTrigger) return;
  iconDropdownOpen = false;
  iconSelectList.classList.add('hidden');
  iconSelectTrigger.setAttribute('aria-expanded', 'false');
}

function onDocumentPointerDown(e) {
  if (!iconDropdownOpen || !iconSelectWrap) return;
  if (iconSelectWrap.contains(e.target)) return;
  closeIconDropdown();
}

async function initIconPicker() {
  if (iconPickerReady) return;
  iconPickerReady = true;
  let icons = [];
  try {
    icons = await window.usualDesk.listBuiltinIcons();
  } catch (err) {
    console.error('list-builtin-icons', err);
  }
  iconBuiltinRows = [
    { value: '', label: 'Sin icono', src: null },
    ...icons.map(({ relPath, title, file }) => ({
      value: relPath,
      label: formatIconPrettyName(title, file),
      src: relPath,
    })),
    {
      value: CUSTOM_EMOJI_VALUE,
      label: 'Personalizado (emoji)',
      src: null,
      isEmojiPicker: true,
    },
  ];
  iconDynamicExtras = [];
  renderIconList();
  updateTriggerDisplay();

  const customEmojiInp = document.getElementById('input-custom-emoji');
  if (customEmojiInp) {
    customEmojiInp.addEventListener('input', () => {
      let t = customEmojiInp.value.trim().slice(0, 8);
      customEmojiInp.value = t;
      if (!inputIcon) return;
      faviconSeq += 1;
      if (faviconTimer) {
        clearTimeout(faviconTimer);
        faviconTimer = null;
      }
      if (!t) {
        suppressAutoFavicon = false;
        autoFaviconValue = '';
        scheduleWebFaviconLookup();
      } else {
        suppressAutoFavicon = true;
      }
      inputIcon.value = t;
      ensureDynamicRowForValue(t);
      updateTriggerDisplay();
      if (iconDropdownOpen) renderIconList();
    });
  }

  if (iconSelectTrigger) {
    iconSelectTrigger.addEventListener('click', (e) => {
      e.stopPropagation();
      if (iconDropdownOpen) {
        closeIconDropdown();
      } else {
        ensureDynamicRowForValue((inputIcon && inputIcon.value ? inputIcon.value : '').trim());
        openIconDropdown();
      }
    });
  }
  document.addEventListener('pointerdown', onDocumentPointerDown, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (shortcutReorder) return;
    if (iconDropdownOpen) {
      closeIconDropdown();
      return;
    }
    if (modalOverlay && !modalOverlay.classList.contains('hidden')) {
      closeModal();
    }
  });
}

function trimIconSelectToBuiltin() {
  iconDynamicExtras = [];
  if (iconDropdownOpen) closeIconDropdown();
  renderIconList();
}

function setSelectedIcon(iconPath) {
  if (!inputIcon) return;
  const raw = iconPath || '';
  const v = raw.trim();

  if (v === CUSTOM_EMOJI_VALUE) {
    setCustomEmojiPanel(true);
    if (isAssetIconPath((inputIcon.value || '').trim())) {
      inputIcon.value = '';
    }
    updateTriggerDisplay();
    renderIconList();
    return;
  }

  ensureDynamicRowForValue(v);
  inputIcon.value = v;
  if (v && !isAssetIconPath(v)) {
    setCustomEmojiPanel(true);
  } else {
    setCustomEmojiPanel(false);
  }
  renderIconList();
  updateTriggerDisplay();
}

function cancelFaviconLookup() {
  faviconSeq += 1;
  faviconLookupPending = false;
  if (faviconTimer) {
    clearTimeout(faviconTimer);
    faviconTimer = null;
  }
}

function scheduleWebFaviconLookup() {
  if (faviconTimer) clearTimeout(faviconTimer);
  faviconTimer = null;
  if (suppressAutoFavicon) return;
  if (!inputType || inputType.value !== 'web' || !inputUrl) return;
  if (!inputUrl.value.trim()) return;
  faviconTimer = setTimeout(() => {
    faviconTimer = null;
    lookupWebFavicon().catch(() => {});
  }, 700);
}

async function lookupWebFavicon() {
  if (suppressAutoFavicon) return null;
  if (!inputType || inputType.value !== 'web' || !inputUrl) return null;
  const raw = inputUrl.value.trim();
  if (!raw) return null;
  const current = inputIcon && inputIcon.value ? inputIcon.value.trim() : '';
  if (current && current !== autoFaviconValue) return null;
  const seq = ++faviconSeq;
  faviconLookupPending = true;
  if (!current) updateTriggerDisplay();
  const iconHint = addShortcutPageFavicon && addShortcutPageFavicon.pageUrl === raw ? addShortcutPageFavicon.iconUrl : '';
  const pending = window.usualDesk.fetchWebFavicon(raw, iconHint).catch(() => null);
  faviconWait = pending;
  let result = null;
  try {
    result = await pending;
  } finally {
    if (faviconWait === pending) faviconWait = null;
  }
  if (seq !== faviconSeq) return null;
  faviconLookupPending = false;
  const dataUrl = result && typeof result.dataUrl === 'string' ? result.dataUrl : '';
  if (!dataUrl.startsWith('data:image/')) {
    updateTriggerDisplay();
    return null;
  }
  if (!inputType || inputType.value !== 'web') return null;
  const now = inputIcon && inputIcon.value ? inputIcon.value.trim() : '';
  if (now && now !== autoFaviconValue) return null;
  dropStaleSiteIconRows(dataUrl);
  autoFaviconValue = dataUrl;
  setSelectedIcon(dataUrl);
  return dataUrl;
}

function onIconOptionChosen(next) {
  cancelFaviconLookup();
  if (next === CUSTOM_EMOJI_VALUE) {
    suppressAutoFavicon = true;
    setSelectedIcon(next);
    return;
  }
  if (!next) {
    suppressAutoFavicon = false;
    autoFaviconValue = '';
    setSelectedIcon('');
    scheduleWebFaviconLookup();
    return;
  }
  if (next !== autoFaviconValue) suppressAutoFavicon = true;
  setSelectedIcon(next);
}

function setTitleBadgeOnCard(shortcutId, count) {
  if (count == null || count < 1) {
    delete titleBadges[shortcutId];
  } else {
    titleBadges[shortcutId] = count;
  }
  const card = shortcutsContainer.querySelector(`.shortcut-card[data-shortcut-id="${shortcutId}"]`);
  if (!card) return;
  const badge = card.querySelector('.shortcut-badge');
  if (!badge) return;
  const n = titleBadges[shortcutId];
  if (n == null) {
    badge.hidden = true;
    badge.textContent = '';
    badge.removeAttribute('aria-label');
    badge.setAttribute('aria-hidden', 'true');
  } else {
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.hidden = false;
    badge.setAttribute('aria-label', `${n} notificaciones`);
    badge.setAttribute('aria-hidden', 'false');
  }
}

async function exitDockShortcutEditModeFromChrome() {
  setLooseNavProfilesEditMode(false);
  if (!shortcutsEditMode) {
    try {
      await window.usualDesk.collapseSidebar();
    } catch {
      /* noop */
    }
    return;
  }
  shortcutsEditMode = false;
  closeModal();
  try {
    await window.usualDesk.collapseSidebar();
  } catch {
    /* noop */
  }
}

async function init() {
  try {
    await loadInitialDockSettings();
  } catch (err) {
    console.error('init-dock-settings', err);
  }
  try {
    shortcuts = await window.usualDesk.getShortcuts();
  } catch (err) {
    console.error('init-shortcuts', err);
    shortcuts = [];
  }
  let migrated = false;
  for (const s of shortcuts) {
    if (s.type === 'web' && (!s.sessionId || typeof s.sessionId !== 'string' || !s.sessionId.trim())) {
      s.sessionId = webSessionIdForShortcut(s.name, s.id);
      migrated = true;
    }
  }
  if (migrated) {
    await window.usualDesk.saveShortcuts(shortcuts);
  }
  // El tour de primera vez no puede depender de que todo el resto del panel
  // cargue bien: en una instalación nueva no hay nada en disco y cualquier
  // paso de acá puede fallar, dejando al usuario frente a una barra vacía y
  // sin explicación. Por eso va en `finally` y cada pieza se aísla.
  try {
    await initIconPicker();
    await refreshOpenWebWindowKeys();
    renderShortcuts();
    initAppSettingsUI();
    initDockInAppToasts();
    initDownloadsUI();
    initImageDrawer();
    initFooter();
    initDockHomeMenu();
    schedulePointerPassthroughSync();
  } catch (err) {
    console.error('init-dock-ui', err);
  } finally {
    maybeStartOnboarding();
  }
  if (window.usualDesk.onOnboardingLaunch) {
    window.usualDesk.onOnboardingLaunch(() => {
      maybeStartOnboarding(true);
    });
  }
  if (typeof window.usualDesk.onDockOpenWelcomeHome === 'function') {
    window.usualDesk.onDockOpenWelcomeHome((view) => {
      blockLooseNavResume = true;
      looseNavResumePending = false;
      goToDockWelcomeHome(view === 'downloads' ? 'downloads' : 'todos').catch(() => {});
    });
  }
  window.usualDesk.onShortcutTitleBadge(({ shortcutId, count }) => {
    setTitleBadgeOnCard(shortcutId, count);
  });
  window.usualDesk.onOpenWebWindowKeys((keys, activeKey) => {
    const nextKeys = new Set(Array.isArray(keys) ? keys : []);
    let sameOpen = nextKeys.size === openWebWindowKeys.size;
    if (sameOpen) {
      for (const key of nextKeys) {
        if (!openWebWindowKeys.has(key)) {
          sameOpen = false;
          break;
        }
      }
    }
    openWebWindowKeys = nextKeys;
    activeWebWindowKey = typeof activeKey === 'string' && activeKey ? activeKey : null;
    updateAllShortcutWebInactiveStates();
    // Mismo conjunto de ventanas: alcanza con mover is-active. Vaciar la barra
    // recarga todos los iconos y se ve el parpadeo al pasar de un acceso a otro.
    if (!sameOpen) renderShortcuts();
  });
  if (window.usualDesk.onFocusModeChanged) {
    window.usualDesk.onFocusModeChanged((state) => applyFocusModeStateToDock(state));
  }
  if (window.usualDesk.getFocusModeState) {
    try {
      const state = await window.usualDesk.getFocusModeState();
      applyFocusModeStateToDock(state);
    } catch {
      /* noop */
    }
  }
  if (window.usualDesk.onOpenShortcutEditor) {
    window.usualDesk.onOpenShortcutEditor((payload) => {
      const raw = payload && payload.shortcutId != null ? String(payload.shortcutId).trim() : '';
      enterStripEditMode({ skipRender: true });
      const s = raw ? shortcuts.find((x) => String(x.id) === raw) : null;
      if (s) {
        openEditModal(s);
      } else {
        renderShortcuts();
      }
    });
  }
  if (window.usualDesk.onExitShortcutEditMode) {
    window.usualDesk.onExitShortcutEditMode(() => {
      exitDockShortcutEditModeFromChrome().catch(() => {});
    });
  }
}

function applyFocusModeStateToDock(state) {
  const active = !!(state && state.active);
  const members = state && Array.isArray(state.members) ? state.members : [];
  focusModeState = { active, members: new Set(members) };
  document.documentElement.classList.toggle('focus-mode-active', active);
  syncWebMutedCheckboxesLockedByFocusMode();
  updateAllShortcutFocusMemberStates();
}

/**
 * Onboarding de primera vez. Solo se dispara si el usuario nunca lo terminó
 * Y la lista de shortcuts está vacía: así no molestamos a usuarios que ya
 * tenían el dock configurado y vienen de una versión previa.
 */
async function maybeStartOnboarding(force) {
  if (!window.UsualDeskOnboarding || typeof window.UsualDeskOnboarding.start !== 'function') {
    return;
  }
  let fromInstaller = force === true;
  if (!fromInstaller && window.usualDesk.consumeOnboardingLaunch) {
    try {
      fromInstaller = (await window.usualDesk.consumeOnboardingLaunch()) === true;
    } catch {
      fromInstaller = false;
    }
  }
  // El instalador abre la app con --onboarding: el tour es el paso siguiente,
  // aunque ya hubiera un acceso de una versión anterior.
  if (!fromInstaller && shortcuts.length > 0) return;
  let settings = null;
  try {
    settings = await window.usualDesk.getAppSettings();
  } catch {
    /* sin settings asumimos onboarding pendiente: estado por defecto */
  }
  if (!fromInstaller && settings && settings.onboardingCompleted === true) return;
  // Marcamos el tour como activo ANTES de expandir. Recién instalada, la app
  // suele arrancar detrás del instalador o del escritorio: sin esta bandera
  // el main colapsa el panel al primer blur y el tour queda dibujado dentro
  // de una franja de 4 px, invisible.
  try {
    if (window.usualDesk.setOnboardingActive) {
      await window.usualDesk.setOnboardingActive(true);
    }
  } catch {
    /* seguimos: el tour igual se dibuja, solo queda expuesto al blur */
  }
  // En topbar la ventana del dock arranca de 4 px de alto: el overlay no se
  // vería. Expandimos el panel para que el usuario tenga lienzo completo
  // donde leer el bocadillo y el spotlight pueda dibujarse libre.
  try {
    if (window.usualDesk.expandSidebar) {
      await window.usualDesk.expandSidebar();
    }
  } catch {
    /* si falla, igualmente intentamos arrancar el wizard */
  }
  if (fromInstaller && window.usualDesk.askAboutPreviousShortcuts) {
    try {
      await window.usualDesk.askAboutPreviousShortcuts();
    } catch {
      /* sin respuesta: los accesos quedan como estaban */
    }
  }
  // Diferimos un tick para que el primer paint de la barra ya esté listo y
  // las posiciones de #toggle-btn sean estables al medirlas.
  setTimeout(() => {
    try {
      window.UsualDeskOnboarding.start();
    } catch (err) {
      console.error('onboarding-start', err);
      try {
        window.usualDesk.setOnboardingActive?.(false);
      } catch {
        /* noop */
      }
    }
  }, 250);
}

document.addEventListener(
  'pointermove',
  (e) => {
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
    schedulePointerPassthroughSync();
  },
  { passive: true },
);

document.addEventListener('inplaize-doc-modal', () => {
  lastPassthroughIgnore = null;
  syncPointerPassthrough(lastPointer.x, lastPointer.y);
});

function suggestNameFromPath(filePath) {
  const normalized = filePath.replace(/\//g, '\\');
  const parts = normalized.split('\\');
  const base = parts[parts.length - 1] || '';
  return base.replace(/\.(exe|lnk|app)$/i, '') || base || 'App';
}

/** Primera URL http(s) en un drag desde Chrome, Edge, etc. */
function extractHttpUrlFromDataTransfer(dt) {
  if (!dt) return null;
  const uriList = dt.getData('text/uri-list');
  if (uriList) {
    for (const line of uriList.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const cell = t.split('\t')[0].trim();
      try {
        const u = new URL(cell);
        if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
      } catch {
        if (/^https?:\/\//i.test(cell)) return cell;
      }
    }
  }
  const plain = dt.getData('text/plain');
  if (plain) {
    const first = plain.split(/\r?\n/)[0].trim();
    try {
      const u = new URL(first);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    } catch {
      const m = plain.match(/\bhttps?:\/\/[^\s<>"']+/i);
      if (m) return m[0];
    }
  }
  const html = dt.getData('text/html');
  if (html) {
    const m = html.match(/\bhttps?:\/\/[^\s"'<>]+/i);
    if (m) return m[0];
  }
  return null;
}

function normalizeUrlKey(href) {
  try {
    const u = new URL(href);
    u.hash = '';
    return u.href.replace(/\/$/, '').toLowerCase();
  } catch {
    return href.trim().toLowerCase();
  }
}

/** Igual que main/open-shortcut.js + session-partition (ventanas web abiertas). */
function partitionStringForWebWindowKey(shortcut) {
  const id = normalizeSessionId(shortcut.sessionId || '');
  if (!id) return 'persist:dock-default';
  return `persist:${id}`;
}

function webShortcutMapKey(shortcut) {
  if (!shortcut || shortcut.type !== 'web') return '';
  return `${partitionStringForWebWindowKey(shortcut)}::${normalizeUrlKey(shortcut.url)}`;
}

async function refreshOpenWebWindowKeys() {
  try {
    const keys = await window.usualDesk.getOpenWebWindowKeys();
    openWebWindowKeys = new Set(Array.isArray(keys) ? keys : []);
  } catch {
    openWebWindowKeys = new Set();
  }
}

function applyWebInactiveClassToCard(card, shortcut) {
  if (!card || !shortcut) return;
  if (shortcut.type === 'workspace') {
    const key = `workspace:${shortcut.id}`;
    const open = openWebWindowKeys.has(key);
    card.classList.remove('shortcut-web-inactive');
    card.classList.toggle('is-open', open);
    card.classList.toggle('is-active', open && activeWebWindowKey === key);
    return;
  }
  if (shortcut.type !== 'web') {
    card.classList.remove('shortcut-web-inactive', 'is-open', 'is-active');
    return;
  }
  const windowOpen = [...openWebWindowKeys].some((key) => shortcutMatchesOpenKey(shortcut, key));
  const looseActive = !!(looseNavState && looseNavState.active);
  // El perfil abierto es la sesión. Una búsqueda no enciende el acceso
  // (Google) aunque la URL se parezca: el arco sale del icono del perfil.
  const selected =
    !looseActive
    && windowOpen
    && !!activeWebWindowKey
    && shortcutMatchesOpenKey(shortcut, activeWebWindowKey);
  card.classList.toggle('shortcut-web-inactive', !windowOpen);
  card.classList.toggle('is-open', windowOpen);
  card.classList.toggle('is-active', selected);
}

function updateAllShortcutWebInactiveStates() {
  shortcutsContainer.querySelectorAll('.shortcut-card[data-shortcut-id]').forEach((card) => {
    const id = card.dataset.shortcutId;
    const s = shortcuts.find((x) => x.id === id);
    applyWebInactiveClassToCard(card, s);
  });
}

/** Misma regla que en main/session-partition.js (solo a-z, 0-9, guion). */
function normalizeSessionId(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 64);
}

/**
 * Slug para partición web. Debe coincidir con main/session-partition.js.
 * Solo se usa al crear un acceso web o para rellenar sessionId ausente (migración);
 * el nombre visible puede cambiar sin tocar sessionId guardado.
 */
function sessionIdFromName(raw) {
  if (raw == null || typeof raw !== 'string') return '';
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return normalizeSessionId(slug);
}

/**
 * Asigna sessionId inicial (o migración). No recalcular desde el nombre al renombrar.
 * Si el nombre no produce slug válido, usa id del acceso para no mezclar particiones.
 */
function webSessionIdForShortcut(name, shortcutId) {
  const sid = sessionIdFromName(name);
  if (sid) return sid;
  const raw = `id-${shortcutId}`;
  return normalizeSessionId(raw.replace(/[^a-z0-9-]/g, '')) || String(raw).slice(0, 64);
}

function isNameTaken(name, excludeId) {
  const n = (name || '').trim().toLowerCase();
  if (!n) return false;
  return shortcuts.some(
    (s) => s.id !== excludeId && s.name.trim().toLowerCase() === n,
  );
}

function ensureUniqueDisplayName(base) {
  let name = (base || 'Web').trim() || 'Web';
  let candidate = name;
  let i = 2;
  while (shortcuts.some((s) => s.name.trim().toLowerCase() === candidate.toLowerCase())) {
    candidate = `${name} (${i})`;
    i += 1;
  }
  return candidate;
}

function suggestNameFromUrl(href) {
  try {
    const host = new URL(href).hostname || '';
    return host.replace(/^www\./i, '') || 'Web';
  } catch {
    return 'Web';
  }
}

function staysInDockDropZones(node) {
  return node && node.nodeType === 1 && !!(node.closest('#sidebar') || node.closest('#toggle-area'));
}

async function ensureSidebarOpen() {
  if (sidebar.classList.contains('open')) return;
  await window.usualDesk.expandSidebar();
  updateSidebarUI(true);
}

async function addShortcutFromDroppedUrl(url) {
  const key = normalizeUrlKey(url);
  const name = ensureUniqueDisplayName(suggestNameFromUrl(url));
  if (
    shortcuts.some(
      (s) =>
        s.type === 'web' &&
        normalizeUrlKey(s.url) === key &&
        s.name.trim().toLowerCase() === name.trim().toLowerCase(),
    )
  ) {
    return;
  }

  const id = Date.now().toString();
  let icon = '';
  try {
    const fav = await window.usualDesk.fetchWebFavicon(url);
    if (fav && typeof fav.dataUrl === 'string' && fav.dataUrl.startsWith('data:image/')) {
      icon = fav.dataUrl;
    }
  } catch {
    /* sin red o sin favicon: queda la inicial del nombre */
  }
  const entry = {
    id,
    name,
    type: 'web',
    url,
    sessionId: webSessionIdForShortcut(name, id),
  };
  if (icon) entry.icon = icon;
  shortcuts.push(entry);
  await window.usualDesk.saveShortcuts(shortcuts);
  renderShortcuts();
}

/** ¿El drag en curso lleva archivos locales (p. ej. desde el Explorador)? */
function isFileDrag(e) {
  const types = Array.from((e.dataTransfer && e.dataTransfer.types) || []);
  // En Windows el Explorador avisa con FileNameW además de Files.
  // Un drag de URL trae text/uri-list y no estos tipos.
  if (types.includes('Files') || types.includes('FileNameW') || types.includes('FileName')) return true;
  const files = e.dataTransfer && e.dataTransfer.files;
  return !!(files && files.length);
}

function getDroppedFilePaths(e) {
  const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
  if (!files.length || typeof window.usualDesk.getPathForFile !== 'function') return [];
  return files.map((f) => window.usualDesk.getPathForFile(f)).filter(Boolean);
}

async function ingestDroppedFilesFromEvent(e) {
  const paths = getDroppedFilePaths(e);
  if (!paths.length || typeof window.usualDesk.ingestDroppedFiles !== 'function') return false;
  await goToDockWelcomeHome('downloads');
  await window.usualDesk.ingestDroppedFiles(paths);
  return true;
}

/**
 * Spring-loading al arrastrar un archivo sobre el icono de una pestaña: trae
 * (o abre) la ventana de ese acceso y aparta el dock —colapsa el panel y deja
 * pasar el mouse— para que el usuario pueda soltar el archivo directamente
 * dentro de la página (p. ej. adjuntarlo en WhatsApp Web).
 */
async function springLoadShortcutForFileDrag(shortcut) {
  try {
    window.usualDesk.openShortcut(shortcut);
  } catch {
    /* noop */
  }
  try {
    await window.usualDesk.collapseSidebar();
  } catch {
    /* noop */
  }
  updateSidebarUI(false);
  closeImageDrawer();
  // El drag nativo sigue en curso: el dock no recibe mousemove hasta soltar,
  // así que forzamos passthrough para que el drop llegue a la ventana de abajo.
  lastPassthroughIgnore = true;
  window.usualDesk.setIgnoreMouse(true);
}

const FILE_DRAG_SPRING_DELAY_MS = 300;

/** @type {WeakMap<HTMLElement, object>} card de acceso web → su shortcut */
const fileDragSpringShortcuts = new WeakMap();

/** Engancha el spring-loading de archivos sobre un card de acceso web. */
function bindFileDragSpringTarget(card, shortcut) {
  if (shortcut.type !== 'web') return;
  fileDragSpringShortcuts.set(card, shortcut);
  let springTimer = null;

  const cancel = () => {
    if (springTimer) {
      clearTimeout(springTimer);
      springTimer = null;
    }
    card.classList.remove('file-drag-hover');
  };

  card.addEventListener('dragenter', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    card.classList.add('file-drag-hover');
    if (!springTimer) {
      springTimer = setTimeout(() => {
        springTimer = null;
        card.classList.remove('file-drag-hover');
        springLoadShortcutForFileDrag(shortcut);
      }, FILE_DRAG_SPRING_DELAY_MS);
    }
  });
  card.addEventListener('dragover', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    try {
      e.dataTransfer.dropEffect = 'copy';
    } catch {
      /* ignore */
    }
  });
  card.addEventListener('dragleave', cancel);
  // Soltar sobre el icono: no podemos inyectar el archivo en la página, pero
  // al menos traemos la ventana al frente para que el próximo intento sea ahí.
  card.addEventListener('drop', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
    ingestDroppedFilesFromEvent(e).catch(() => {});
  });
}

function bindUrlDropTargets() {
  const zones = [sidebar, toggleArea];
  const setHighlight = (on) => {
    sidebar.classList.toggle('drop-target-active', on);
    toggleArea.classList.toggle('drop-target-active', on);
  };

  function onDragEnter(e) {
    if (isFileDrag(e)) return; // los archivos se manejan por tile/spring-loading
    e.preventDefault();
    setDragOperationActive(true);
    setHighlight(true);
  }

  function onDragOver(e) {
    if (isFileDrag(e)) return;
    e.preventDefault();
    try {
      e.dataTransfer.dropEffect = 'copy';
    } catch {
      /* ignore */
    }
  }

  function onDragLeave(e) {
    if (staysInDockDropZones(e.relatedTarget)) return;
    setHighlight(false);
    setDragOperationActive(false);
  }

  async function onDrop(e) {
    if (isFileDrag(e)) return;
    e.preventDefault();
    setHighlight(false);
    const url = extractHttpUrlFromDataTransfer(e.dataTransfer);
    if (url) {
      await ensureSidebarOpen();
      await addShortcutFromDroppedUrl(url);
    }
    setDragOperationActive(false);
  }

  zones.forEach((el) => {
    el.addEventListener('dragenter', onDragEnter);
    el.addEventListener('dragover', onDragOver);
    el.addEventListener('dragleave', onDragLeave);
    el.addEventListener('drop', onDrop);
  });

  // Red de seguridad: si el navegador termina el drag fuera del dock (Alt+Tab,
  // drop sobre otra app, Escape) sin disparar dragleave/drop, igual liberamos
  // el passthrough para que el dock vuelva a dejar pasar los clics.
  const releaseDrag = () => {
    if (dragOperationActive) {
      setHighlight(false);
      setDragOperationActive(false);
    }
  };
  window.addEventListener('dragend', releaseDrag);
  window.addEventListener('mouseup', releaseDrag);
  window.addEventListener('blur', releaseDrag);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') releaseDrag();
  });
}

/** ¿El destino del drop debe ignorarse para la ingesta a Descargas? */
function shouldSkipFileDropTarget(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return !!target.closest(
    '.magic-zone, .magic-drawer, .loose-nav-bar, .loose-nav-top-tabs, .doc-modal-overlay, '
    + '#dock-inline-editor, .modal, .download-tile',
  );
}

/**
 * Soltar archivos en el dock los copia a la carpeta Descargas y los muestra
 * en el home (excepto sobre cajones mágicos, accesos directos, etc.).
 */
function bindFileDropToDownloads() {
  const downloadsHome = document.getElementById('downloads-home');
  const dockHomePanel = document.getElementById('dock-home-panel');
  let fileDragActive = false;

  const setFileDragHighlight = (on) => {
    fileDragActive = on === true;
    downloadsHome?.classList.toggle('is-file-drag-over', fileDragActive);
    dockHomePanel?.classList.toggle('is-file-drag-over', fileDragActive);
  };

  const releaseFileDrag = () => {
    if (!fileDragActive) return;
    setFileDragHighlight(false);
    setDragOperationActive(false);
  };

  async function ingestDroppedFiles(e) {
    await ingestDroppedFilesFromEvent(e);
  }

  function onDragEnter(e) {
    if (!isFileDrag(e)) return;
    if (shouldSkipFileDropTarget(e.target)) return;
    e.preventDefault();
    setFileDragHighlight(true);
    setDragOperationActive(true);
  }

  function onDragOver(e) {
    if (!isFileDrag(e)) return;
    if (shouldSkipFileDropTarget(e.target)) return;
    e.preventDefault();
    try {
      e.dataTransfer.dropEffect = 'copy';
    } catch {
      /* ignore */
    }
  }

  function onDragLeave(e) {
    if (!isFileDrag(e)) return;
    if (e.relatedTarget && document.contains(e.relatedTarget)) return;
    releaseFileDrag();
  }

  async function onDrop(e) {
    if (!isFileDrag(e)) return;
    if (shouldSkipFileDropTarget(e.target)) return;
    e.preventDefault();
    releaseFileDrag();
    await ingestDroppedFiles(e);
  }

  document.addEventListener('dragenter', onDragEnter);
  document.addEventListener('dragover', onDragOver);
  document.addEventListener('dragleave', onDragLeave);
  document.addEventListener('drop', onDrop);
  // Evita el cursor prohibido sobre la franja de iconos (webkit-app-region: drag).
  document.addEventListener('dragover', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    try {
      e.dataTransfer.dropEffect = 'copy';
    } catch {
      /* ignore */
    }
  }, true);
  window.addEventListener('dragend', releaseFileDrag);
  window.addEventListener('mouseup', releaseFileDrag);
  window.addEventListener('blur', releaseFileDrag);
}

function syncTypeSegments() {
  const seg = document.getElementById('type-segmented');
  if (!seg || !inputType) return;
  const v = inputType.value;
  seg.querySelectorAll('.type-segment').forEach((btn) => {
    const checked = btn.dataset.value === v;
    btn.setAttribute('aria-checked', checked ? 'true' : 'false');
    btn.classList.toggle('is-selected', checked);
  });
}

function updateFormTypeUI() {
  syncTypeSegments();
  const isApp = inputType.value === 'app';
  browseGroup.classList.toggle('hidden', !isApp);
  labelUrl.textContent = isApp ? 'Ruta (.exe o .lnk)' : 'URL';
  inputUrl.placeholder = isApp
    ? 'C:\\Ruta\\app.exe o pulsa «Buscar…»'
    : 'https://ejemplo.com';
  if (shortcutWebOptions) {
    shortcutWebOptions.classList.toggle('hidden', isApp);
  }
  syncWebMutedCheckboxesLockedByFocusMode();
  if (!isApp) {
    scheduleWebFaviconLookup();
  } else if (inputIcon && (inputIcon.value || '').trim() === autoFaviconValue && autoFaviconValue) {
    autoFaviconValue = '';
    setSelectedIcon('');
  }
}

/**
 * Mientras Modo Foco esté activo, el audio y las notificaciones de cada
 * shortcut web están decididos por la colección y no por los checkboxes.
 * Los deshabilitamos en el formulario para no prometer una acción que el
 * estado de foco está ignorando (y se restaurará al salir del modo foco).
 */
function syncWebMutedCheckboxesLockedByFocusMode() {
  const locked = !!focusModeState.active;
  const applyLock = (el) => {
    if (!el) return;
    el.disabled = locked;
    const label = el.closest('label');
    if (label) {
      label.classList.toggle('is-locked-by-focus-mode', locked);
      if (locked) {
        label.setAttribute(
          'data-tooltip',
          'Desactiva Modo foco para cambiar audio y notificaciones de este acceso',
        );
      } else {
        label.removeAttribute('data-tooltip');
      }
    }
  };
  applyLock(inputWebNotificationsMuted);
  applyLock(inputWebAudioMuted);
}

function bindTypeSegmented() {
  const seg = document.getElementById('type-segmented');
  if (!seg) return;
  seg.querySelectorAll('.type-segment').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.value;
      if (inputType.value === v) return;
      inputType.value = v;
      updateFormTypeUI();
    });
  });
}

function shortcutCardsInStrip() {
  if (!shortcutsContainer) return [];
  return [...shortcutsContainer.querySelectorAll('.shortcut-card[data-shortcut-id]')];
}

function commitShortcutOrderFromDom() {
  const ids = shortcutCardsInStrip().map((el) => el.dataset.shortcutId);
  const byId = new Map(shortcuts.map((item) => [String(item.id), item]));
  const next = [];
  for (const id of ids) {
    const item = byId.get(String(id));
    if (item) next.push(item);
  }
  if (next.length !== shortcuts.length) return false;
  const changed = next.some((item, index) => item !== shortcuts[index]);
  if (!changed) return false;
  shortcuts = next;
  return true;
}

function restoreShortcutDomOrder(ids) {
  if (!shortcutsContainer || !Array.isArray(ids)) return;
  const endActions = document.getElementById('strip-end-actions');
  const anchor = endActions && endActions.parentElement === shortcutsContainer ? endActions : null;
  const byId = new Map();
  shortcutCardsInStrip().forEach((el) => {
    byId.set(el.dataset.shortcutId, el);
  });
  for (const id of ids) {
    const el = byId.get(id);
    if (!el) continue;
    if (anchor) {
      shortcutsContainer.insertBefore(el, anchor);
    } else {
      shortcutsContainer.appendChild(el);
    }
  }
}

function positionReorderGhost(session) {
  if (!session.ghost) return;
  const dx = session.lastX - session.startX;
  const dy = session.lastY - session.startY;
  session.ghost.style.left = `${Math.round(session.originLeft + dx)}px`;
  session.ghost.style.top = `${Math.round(session.originTop + dy)}px`;
}

function autoScrollShortcutsForReorder(x, y) {
  if (!shortcutsContainer) return;
  const rect = shortcutsContainer.getBoundingClientRect();
  const edge = 32;
  const maxStep = 16;
  if (x < rect.left + edge) {
    const t = Math.min(1, (rect.left + edge - x) / edge);
    shortcutsContainer.scrollLeft -= Math.ceil(maxStep * t);
  } else if (x > rect.right - edge) {
    const t = Math.min(1, (x - (rect.right - edge)) / edge);
    shortcutsContainer.scrollLeft += Math.ceil(maxStep * t);
  }
}

const SHORTCUT_REORDER_SHIFT_MS = 180;

/** Rect de layout: sin el desplazamiento de la animación que esté corriendo. */
function shortcutLayoutRect(el) {
  const rect = el.getBoundingClientRect();
  const t = getComputedStyle(el).translate;
  if (!t || t === 'none') return rect;
  const [tx = 0, ty = 0] = t.split(/\s+/).map((v) => parseFloat(v) || 0);
  return new DOMRect(rect.left - tx, rect.top - ty, rect.width, rect.height);
}

/** Mueve tarjetas en el DOM y las desliza desde donde se veían hasta su nuevo lugar. */
function moveShortcutCardsAnimated(mutate) {
  const cards = shortcutCardsInStrip();
  const first = new Map(cards.map((el) => [el, el.getBoundingClientRect()]));
  cards.forEach((el) => el.getAnimations().forEach((a) => a.cancel()));
  mutate();
  for (const el of cards) {
    const from = first.get(el);
    const to = el.getBoundingClientRect();
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    // `translate` y no `transform`: las tarjetas fijan `transform: none !important`.
    el.animate(
      [{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }],
      { duration: SHORTCUT_REORDER_SHIFT_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
    );
  }
}

function placeShortcutCardAtPointer(card, x, y) {
  const cards = shortcutCardsInStrip().filter((el) => el !== card);
  if (!cards.length || !card.parentElement) return;
  let best = cards[0];
  let bestRect = null;
  let bestDist = Infinity;
  for (const other of cards) {
    const rect = shortcutLayoutRect(other);
    const cx = Math.max(rect.left, Math.min(x, rect.right));
    const cy = Math.max(rect.top, Math.min(y, rect.bottom));
    const dist = (x - cx) * (x - cx) + (y - cy) * (y - cy);
    if (dist < bestDist) {
      bestDist = dist;
      best = other;
      bestRect = rect;
    }
  }
  const before = x < bestRect.left + bestRect.width / 2;
  const parent = card.parentElement;
  if (before) {
    if (card.nextElementSibling === best) return;
    moveShortcutCardsAnimated(() => parent.insertBefore(card, best));
    return;
  }
  const after = best.nextElementSibling;
  if (after === card) return;
  moveShortcutCardsAnimated(() => {
    if (after) parent.insertBefore(card, after);
    else parent.appendChild(card);
  });
}

/** Al soltar, el fantasma vuela hasta el hueco en vez de desaparecer de golpe. */
function settleReorderGhost(ghost, card) {
  if (!ghost) return;
  if (!card || !card.isConnected) {
    ghost.remove();
    return;
  }
  const target = shortcutLayoutRect(card);
  const anim = ghost.animate(
    [
      { left: ghost.style.left, top: ghost.style.top },
      { left: `${target.left}px`, top: `${target.top}px` },
    ],
    { duration: 160, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' },
  );
  anim.onfinish = () => ghost.remove();
  anim.oncancel = () => ghost.remove();
}

function finishShortcutReorder(session, opts) {
  if (!session || shortcutReorder !== session) return;
  shortcutReorder = null;
  const save = !!(opts && opts.save);
  const restore = !!(opts && opts.restore);
  window.removeEventListener('pointermove', session.onMove);
  window.removeEventListener('pointerup', session.onUp);
  window.removeEventListener('pointercancel', session.onUp);
  window.removeEventListener('keydown', session.onKey);
  window.removeEventListener('blur', session.onBlur);
  if (session.raf) cancelAnimationFrame(session.raf);
  session.raf = 0;
  session.active = false;
  const ghost = session.ghost;
  session.ghost = null;
  if (session.card) {
    session.card.classList.remove('reorder-placeholder');
    session.card.removeAttribute('aria-grabbed');
    try {
      session.card.releasePointerCapture(session.pointerId);
    } catch {
      /* el puntero ya se soltó */
    }
  }
  if (shortcutsContainer) shortcutsContainer.classList.remove('reorder-active');
  document.documentElement.classList.remove('is-shortcut-reordering');
  if (window.UsualDeskStripArrange && window.UsualDeskStripArrange.hideTrash) {
    window.UsualDeskStripArrange.hideTrash();
  }
  if (restore && session.originalIds) {
    moveShortcutCardsAnimated(() => restoreShortcutDomOrder(session.originalIds));
  }
  settleReorderGhost(ghost, session.card);
  const changed = save ? commitShortcutOrderFromDom() : false;
  setDragOperationActive(false);
  if (changed && window.usualDesk && window.usualDesk.saveShortcuts) {
    window.usualDesk.saveShortcuts(shortcuts).catch((err) => {
      console.error('shortcut-order', err);
    });
  }
}

function activateShortcutReorder(session) {
  if (session.active || !session.card) return;
  session.active = true;
  session.originalIds = shortcutCardsInStrip().map((el) => el.dataset.shortcutId);
  const rect = session.card.getBoundingClientRect();
  session.originLeft = rect.left;
  session.originTop = rect.top;
  const ghost = session.card.cloneNode(true);
  ghost.classList.add('reorder-ghost');
  ghost.classList.remove('reorder-placeholder');
  ghost.querySelectorAll('.shortcut-badge').forEach((el) => el.remove());
  ghost.removeAttribute('data-tooltip');
  ghost.removeAttribute('data-onboarding-target');
  ghost.style.left = `${rect.left}px`;
  ghost.style.top = `${rect.top}px`;
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  document.body.appendChild(ghost);
  session.ghost = ghost;
  session.card.classList.add('reorder-placeholder');
  session.card.setAttribute('aria-grabbed', 'true');
  shortcutsContainer.classList.add('reorder-active');
  document.documentElement.classList.add('is-shortcut-reordering');
  setDragOperationActive(true);
  const loop = () => {
    if (shortcutReorder !== session || !session.active) return;
    positionReorderGhost(session);
    autoScrollShortcutsForReorder(session.lastX, session.lastY);
    const bar = document.getElementById('sidebar-chrome') || shortcutsContainer;
    const hit = window.UsualDeskStripArrange && window.UsualDeskStripArrange.syncTrash
      ? window.UsualDeskStripArrange.syncTrash(bar, session.lastX, session.lastY)
      : null;
    if (!hit || !hit.below) {
      placeShortcutCardAtPointer(session.card, session.lastX, session.lastY);
    }
    session.raf = requestAnimationFrame(loop);
  };
  session.raf = requestAnimationFrame(loop);
}

function onShortcutReorderMove(session, event) {
  if (shortcutReorder !== session || event.pointerId !== session.pointerId) return;
  session.lastX = event.clientX;
  session.lastY = event.clientY;
  if (!session.active) {
    const dx = event.clientX - session.startX;
    const dy = event.clientY - session.startY;
    if (dx * dx + dy * dy < 25) return;
    activateShortcutReorder(session);
  }
  if (event.cancelable) event.preventDefault();
}

function onShortcutReorderEnd(session, event) {
  if (shortcutReorder !== session) return;
  if (event && event.pointerId != null && event.pointerId !== session.pointerId) return;
  const didDrag = session.active === true;
  const trash = window.UsualDeskStripArrange && window.UsualDeskStripArrange.peekTrash
    ? window.UsualDeskStripArrange.peekTrash()
    : null;
  const deleteId = didDrag && trash && trash.armed && session.card
    ? session.card.dataset.shortcutId
    : '';
  if (didDrag) {
    shortcutReorderSuppressClicksUntil = Date.now() + 500;
    if (typeof session.suppressClick === 'function') session.suppressClick();
  }
  finishShortcutReorder(session, { save: didDrag, restore: false });
  if (deleteId) {
    deleteShortcutById(deleteId).catch((err) => console.error('shortcut-delete', err));
  }
}

function bindShortcutReorder(card, suppressClick) {
  card.addEventListener('pointerdown', (event) => {
    if (!shortcutsEditMode || event.button !== 0) return;
    if (shortcutReorder) return;
    const session = {
      card,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      originLeft: 0,
      originTop: 0,
      active: false,
      ghost: null,
      originalIds: null,
      raf: 0,
      suppressClick,
    };
    session.onMove = (ev) => onShortcutReorderMove(session, ev);
    session.onUp = (ev) => onShortcutReorderEnd(session, ev);
    session.onKey = (ev) => {
      if (ev.key !== 'Escape' || shortcutReorder !== session) return;
      ev.preventDefault();
      finishShortcutReorder(session, { save: false, restore: session.active === true });
    };
    session.onBlur = () => {
      if (shortcutReorder !== session) return;
      finishShortcutReorder(session, { save: session.active === true, restore: false });
    };
    shortcutReorder = session;
    window.addEventListener('pointermove', session.onMove);
    window.addEventListener('pointerup', session.onUp);
    window.addEventListener('pointercancel', session.onUp);
    window.addEventListener('keydown', session.onKey);
    window.addEventListener('blur', session.onBlur);
    try {
      card.setPointerCapture(event.pointerId);
    } catch {
      /* sin captura igual seguimos con los listeners de window */
    }
  });
}

async function deleteShortcutById(id) {
  if (id == null || id === '') return;
  if (shortcutReorder) {
    finishShortcutReorder(shortcutReorder, { save: false, restore: true });
  }
  const sid = String(id);
  Object.keys(titleBadges).forEach((key) => {
    if (String(key) === sid) delete titleBadges[key];
  });
  if (!shortcuts.some((item) => String(item.id) === sid)) return;
  shortcuts = shortcuts.filter((item) => String(item.id) !== sid);
  await window.usualDesk.saveShortcuts(shortcuts);
  if (editingId != null && String(editingId) === sid) {
    closeModal();
    return;
  }
  renderShortcuts();
}

function applyShortcutsEditModeUi() {
  shortcutsContainer.classList.toggle('shortcuts-edit-mode', shortcutsEditMode);
  document.documentElement.setAttribute(
    'data-shortcuts-edit',
    shortcutsEditMode ? 'on' : 'off',
  );
  if (shortcutsEditToggleBtn) {
    shortcutsEditToggleBtn.setAttribute('aria-checked', shortcutsEditMode ? 'true' : 'false');
    shortcutsEditToggleBtn.classList.toggle('is-on', shortcutsEditMode);
    shortcutsEditToggleBtn.setAttribute(
      'aria-label',
      shortcutsEditMode ? 'Terminar gestión de la barra' : 'Gestión de barra',
    );
    shortcutsEditToggleBtn.setAttribute(
      'data-tooltip',
      shortcutsEditMode ? 'Terminar edición' : 'Gestión de barra',
    );
  }
  requestAnimationFrame(() => {
    if (typeof window.__dockInvalidateLooseNavViewport === 'function') {
      window.__dockInvalidateLooseNavViewport();
    }
  });
  if (
    lastSyncedShortcutsEditModeToChrome !== shortcutsEditMode &&
    window.usualDesk.notifyShortcutsEditMode
  ) {
    lastSyncedShortcutsEditModeToChrome = shortcutsEditMode;
    window.usualDesk.notifyShortcutsEditMode(shortcutsEditMode).catch(() => {});
  }
}

function renderShortcuts() {
  const gestures = window.UsualDeskStripGestures;
  if (gestures && gestures.deferStripRebuild && gestures.deferStripRebuild(() => renderShortcuts())) {
    return;
  }
  window.UsualDeskWorkspace?.close();
  if (shortcutReorder) {
    finishShortcutReorder(shortcutReorder, {
      save: shortcutReorder.active === true,
      restore: false,
    });
  }
  const endActions = document.getElementById('strip-end-actions');
  if (endActions) endActions.remove();
  shortcutsContainer.innerHTML = '';
  syncStripEndActions(endActions);

  if (shortcuts.length === 0) {
    // Sin accesos fijados: en vez de dejar la barra vacía, invitamos a fijar
    // con una zona punteada. Es también un blanco real para el drag de
    // pestañas (tab-pin-drag mide #shortcuts-container), que sin contenido
    // tendría ancho casi nulo.
    const hint = document.createElement('div');
    hint.className = 'strip-pin-empty';
    hint.setAttribute('aria-hidden', 'true');
    hint.innerHTML =
      '<span class="strip-pin-empty-icon">'
      + '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">'
      + '<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3-1-6z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>'
      + '<path d="M12 15v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'
      + '</svg>'
      + '</span>'
      + '<span class="strip-pin-empty-text">Arrastrá acá las ventanas que quieras fijar</span>';
    shortcutsContainer.appendChild(hint);
    applyShortcutsEditModeUi();
    syncDockHomeStripBtn();
    if (endActions) shortcutsContainer.appendChild(endActions);
    return;
  }

  shortcuts.forEach((shortcut, index) => {
    const card = document.createElement('div');
    card.className = 'shortcut-card shell-shortcut-item';
    if (shortcut.iconInverted) card.classList.add('is-icon-inverted');
    card.dataset.shortcutId = shortcut.id;
    card.dataset.shortcutType = shortcut.type || '';
    if (shortcut.type === 'workspace') card.classList.add('is-workspace');
    if (index === 0) {
      // Bandera para que el wizard de onboarding pueda hacer spotlight sobre
      // el primer icono del usuario en los pasos "Cerrar" y "Modo Foco".
      card.dataset.onboardingTarget = 'first-shortcut';
    }
    card.draggable = false;
    const bc = titleBadges[shortcut.id];
    const showBadge = bc != null && bc >= 1;
    const badgeText = showBadge ? (bc > 99 ? '99+' : String(bc)) : '';
    const badgeHidden = showBadge ? '' : ' hidden';
    const badgeAria = showBadge
      ? ` aria-label="${bc} notificaciones" aria-hidden="false"`
      : ' aria-hidden="true"';
    if (shortcut.type === 'workspace' && window.UsualDeskWorkspace) {
      const wrap = document.createElement('span');
      wrap.className = 'shell-shortcut-icon-wrap';
      wrap.appendChild(window.UsualDeskWorkspace.folderGlyph(shortcut.members));
      card.appendChild(wrap);
      card.insertAdjacentHTML(
        'beforeend',
        `<span class="shortcut-badge shell-strip-badge"${badgeHidden}${badgeAria}>${badgeText}</span>`,
      );
    } else {
      const iconHtml = shortcut.icon
        ? shortcutIconMarkup(shortcut.icon)
        : shortcutFallbackMarkup(shortcut.name);
      card.innerHTML = `
      <span class="shell-shortcut-icon-wrap">${iconHtml}</span>
      <span class="shortcut-badge shell-strip-badge"${badgeHidden}${badgeAria}>${badgeText}</span>
    `;
    }

    let ignoreClickUntil = 0;
    card.addEventListener('click', () => {
      if (Date.now() < ignoreClickUntil) return;
      if (Date.now() < shortcutReorderSuppressClicksUntil) return;
      if (shortcutsEditMode && shortcut.type !== 'workspace') {
        // En modo edición el clic abre el editor del acceso: ahí se cambia o se elimina.
        openEditModal(shortcut);
        return;
      }
      // Left-click sobre un icono que NO es miembro del Modo Foco lo cancela
      // (estás saliendo del foco para ir a otra app). Si el icono SÍ es miembro,
      // solo navegamos hacia esa ventana sin romper el foco, para poder moverse
      // entre las pestañas que forman parte del foco.
      const isFocusMember =
        shortcut.type === 'web' &&
        focusModeState.active &&
        focusModeState.members.has(webShortcutMapKey(shortcut));
      if (focusModeState.active && !isFocusMember && window.usualDesk.exitFocusMode) {
        window.usualDesk.exitFocusMode().catch(() => {});
      }
      window.usualDesk.openShortcut(shortcut);
    });

    shortcutsContainer.appendChild(card);
    bindFileDragSpringTarget(card, shortcut);
    applyWebInactiveClassToCard(card, shortcut);
    applyFocusMemberClassToCard(card, shortcut);
    if (editingId && String(editingId) === String(shortcut.id)) {
      card.classList.add('shortcut-card-editing');
    }
    if (shortcutsEditMode) {
      bindShortcutReorder(card, () => {
        ignoreClickUntil = Date.now() + 500;
      });
    } else {
      const suppressMs =
        (window.UsualDeskStripGestures && window.UsualDeskStripGestures.SUPPRESS_CLICK_MS) || 900;
      bindDockShortcutGestures(card, shortcut, () => {
        ignoreClickUntil = Date.now() + suppressMs;
      });
    }
  });

  applyShortcutsEditModeUi();
  refreshShortcutCardsAccessibility();

  // Onboarding: si el usuario acaba de crear su primera ventana, los cards ya
  // están montados y el wizard puede hacer spotlight sobre el primero. La API
  // ignora la llamada salvo que el paso actual espere este evento.
  if (
    shortcuts.length > 0 &&
    window.UsualDeskOnboarding &&
    typeof window.UsualDeskOnboarding.advance === 'function'
  ) {
    window.UsualDeskOnboarding.advance('shortcuts-non-empty');
  }
  syncDockHomeStripBtn();
  if (endActions) shortcutsContainer.appendChild(endActions);
  window.UsualDeskTabPinDrag?.consumePop(shortcutsContainer);
}

/**
 * A la derecha: solo el lápiz en uso normal; en modo edición, "+" y a su
 * derecha "listo". Sin accesos, solo el "+".
 */
function syncStripEndActions(endActions) {
  const empty = shortcuts.length === 0;
  const addBtn = endActions && endActions.querySelector('#strip-add-new');
  const editBtn = endActions && endActions.querySelector('#strip-edit-toggle');
  const doneBtn = endActions && endActions.querySelector('#strip-edit-done');
  if (addBtn) addBtn.hidden = !(empty || shortcutsEditMode);
  if (editBtn) editBtn.hidden = empty || shortcutsEditMode;
  if (doneBtn) doneBtn.hidden = !shortcutsEditMode;
}

function applyFocusMemberClassToCard(card, shortcut) {
  if (!card || !shortcut) {
    if (card) card.classList.remove('shell-focus-member');
    return;
  }
  const isMember =
    shortcut.type === 'web' &&
    focusModeState.active &&
    focusModeState.members.has(webShortcutMapKey(shortcut));
  card.classList.toggle('shell-focus-member', isMember);
}

function updateAllShortcutFocusMemberStates() {
  shortcutsContainer.querySelectorAll('.shortcut-card[data-shortcut-id]').forEach((card) => {
    const id = card.dataset.shortcutId;
    const s = shortcuts.find((x) => x.id === id);
    applyFocusMemberClassToCard(card, s);
  });
}

function beginDockShortcutArrange(card, point) {
  const arrange = window.UsualDeskStripArrange;
  if (!arrange || typeof arrange.begin !== 'function' || shortcutReorder) return;
  const p = point || {};
  arrange.begin({
    strip: shortcutsContainer,
    item: card,
    pointerId: p.pointerId,
    x: p.clientX,
    y: p.clientY,
    onArm() {
      setDragOperationActive(true);
      if (!shortcutsEditMode) enterStripEditMode({ skipRender: true });
      applyShortcutsEditModeUi();
      const end = document.getElementById('strip-end-actions');
      if (end) syncStripEndActions(end);
    },
    onEnd() {
      setDragOperationActive(false);
    },
    onCancel() {
      renderShortcuts();
    },
    onCommit({ deleteId }) {
      const changed = commitShortcutOrderFromDom();
      if (deleteId) {
        deleteShortcutById(deleteId).catch((err) => console.error('shortcut-delete', err));
        return;
      }
      if (changed && window.usualDesk && window.usualDesk.saveShortcuts) {
        window.usualDesk.saveShortcuts(shortcuts).catch((err) => {
          console.error('shortcut-order', err);
        });
      }
      renderShortcuts();
    },
  });
}

function bindDockShortcutGestures(card, shortcut, suppressNextClick) {
  const gestures = window.UsualDeskStripGestures;
  if (!gestures || typeof gestures.bindIconStripGestures !== 'function') return;
  const mapKey = shortcut.type === 'workspace'
    ? `workspace:${shortcut.id}`
    : webShortcutMapKey(shortcut);
  const isOpen = !!mapKey && openWebWindowKeys.has(mapKey);
  gestures.bindIconStripGestures(card, {
    onClose: isOpen && mapKey
      ? () => {
          suppressNextClick();
          if (window.usualDesk.closeWebWindowByMapKey) {
            window.usualDesk.closeWebWindowByMapKey(mapKey).catch(() => {});
          }
        }
      : null,
    onArrange: (point) => {
      suppressNextClick();
      beginDockShortcutArrange(card, point);
    },
    onLongPressFocus: shortcut.type === 'web'
      ? () => {
          suppressNextClick();
          if (window.usualDesk.toggleFocusModeMember) {
            window.usualDesk.toggleFocusModeMember(String(shortcut.id)).catch(() => {});
          }
        }
      : null,
    suppressNextActivation: suppressNextClick,
  });
}

/*
 * El panel solo se abre con Ctrl+Alt+D (main); no hay clic en la franja toggle para abrirlo.
 * Respaldo: mouseenter/mouseleave sobre #toggle-btn para desactivar click-through en esa zona.
 */
toggleBtn.addEventListener('mouseenter', () => {
  lastPassthroughIgnore = false;
  window.usualDesk.setIgnoreMouse(false);
});
toggleBtn.addEventListener('mouseleave', () => {
  lastPassthroughIgnore = null;
  schedulePointerPassthroughSync();
});

function updateSidebarUI(expanded) {
  const on = expanded === true;
  sidebar.classList.toggle('open', on);
  toggleArea.classList.toggle('expanded', on);
  if (sidebarBackdrop) {
    sidebarBackdrop.classList.toggle('hidden', !on);
  }
}

// Listen for programmatic sidebar close (e.g. on blur)
window.usualDesk.onSidebarState((expanded) => {
  updateSidebarUI(expanded === true);
  lastPassthroughIgnore = null;
  schedulePointerPassthroughSync();
  if (expanded === true) kickDownloadPreviews();
  else pauseDrawerVideo();
});

shortcutsContainer?.addEventListener('pointerdown', (ev) => {
  const target = ev.target instanceof Element ? ev.target : null;
  if (!target || !target.closest('.shortcut-card')) return;
  if (shortcutsEditMode) return;
  looseNavResumePending = false;
  blockLooseNavResume = true;
  window.usualDesk.suppressDockExpand?.();
  setTimeout(() => {
    blockLooseNavResume = false;
  }, 700);
}, true);

// Clic fuera del panel (capa transparente a pantalla completa)
if (sidebarBackdrop) {
  sidebarBackdrop.addEventListener('pointerdown', async (e) => {
    // Durante el tour el fondo oscuro es parte del tutorial: un clic al lado
    // del bocadillo cerraría el panel y se perdería el recorrido.
    if (window.UsualDeskOnboarding?.isActive?.()) return;
    if (!modalOverlay.classList.contains('hidden')) return;
    if (dockInlineEditor && !dockInlineEditor.classList.contains('hidden')) return;
    if (appearanceModalOverlay && !appearanceModalOverlay.classList.contains('hidden')) return;
    e.preventDefault();
    try {
      await window.usualDesk.collapseSidebar();
    } catch (err) {
      console.error('collapse-sidebar', err);
    }
    lastPassthroughIgnore = null;
    schedulePointerPassthroughSync();
  });
}

function initDockHomeMenu() {
  if (!window.UsualDeskShellHomeMenu) return;

  window.UsualDeskShellHomeMenu.init({
    openAddShortcut: () => openAddModal(),
    enterShortcutsEditMode: async () => {
      if (shortcutsEditMode) return;
      let prefId = null;
      try {
        if (window.usualDesk.peekSuggestedShortcutEditorTarget) {
          prefId = await window.usualDesk.peekSuggestedShortcutEditorTarget();
        }
      } catch {
        /* noop */
      }
      enterStripEditMode({ skipRender: true });
      const s =
        prefId != null ? shortcuts.find((x) => String(x.id) === String(prefId)) : null;
      if (s) {
        openEditModal(s);
      } else {
        renderShortcuts();
      }
    },
    exitShortcutsEditMode: () => exitShortcutsEditModeFromUi(),
    openAppearance: () => openAppearanceModal(),
    openHistory: () => goToDockWelcomeHome('history').catch(() => {}),
    quitApp: () => window.usualDesk.closeApp(),
    onDrawerOpenChange: (open, editMode) => {
      if (document.documentElement.getAttribute('data-loose-nav') !== 'on') return;
      const toggle = document.getElementById('shortcuts-edit-toggle');
      const editOn = editMode === true || !!(
        toggle
        && (toggle.classList.contains('is-on') || toggle.getAttribute('aria-checked') === 'true')
      );
      window.usualDesk.setMenuOverlayOpen?.(open === true, editOn);
    },
  });

  const menu = document.getElementById('dock-home-menu');
  const menuBtn = document.getElementById('dock-home-menu-btn');
  if (menu && menuBtn) {
    const syncDockMenuPassthrough = () => {
      schedulePointerPassthroughSync();
      if (typeof window.__dockInvalidateLooseNavViewport === 'function') {
        window.__dockInvalidateLooseNavViewport();
      }
    };
    const observer = new MutationObserver(syncDockMenuPassthrough);
    observer.observe(menu, { attributes: true, attributeFilter: ['class'] });
    observer.observe(menuBtn, { attributes: true, attributeFilter: ['class'] });
  }
}

browsePathBtn.addEventListener('click', async () => {
  const picked = await window.usualDesk.pickAppOrShortcut();
  if (!picked) return;
  inputUrl.value = picked;
  if (!inputName.value.trim()) {
    inputName.value = suggestNameFromPath(picked);
  }
});

// Add shortcut / modo edición / ajustes: menú hamburguesa (shell-home-menu.js)

if (dockHomeBtn) {
  dockHomeBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    goToDockWelcomeHome('todos').catch(() => {});
  });
}


/* ---------------- Página de Historial ---------------- */

let historyHomeWired = false;
let historySearchTimer = 0;
const HISTORY_PAGE_SIZE = 300;
/** Entradas ya cargadas, de la visita más reciente a la más vieja. */
let historyItems = [];
/** Posición en la lista del proceso principal hasta donde ya pedimos. */
let historyOffset = 0;
let historyHasMore = false;
let historyLoading = false;
let historyLoadSeq = 0;
/** Grupos de un mismo sitio desplegados (clave: día + host + primera URL). */
const historyExpandedGroups = new Set();
let historyMoreObserver = null;

function formatHistoryTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function historyDayLabel(ts) {
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const d = new Date(ts);
  const today = startOf(new Date());
  const day = startOf(d);
  if (day === today) return 'Hoy';
  if (day === today - 86400000) return 'Ayer';
  const opts = { weekday: 'long', day: 'numeric', month: 'long' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  try {
    const s = d.toLocaleDateString([], opts);
    return s.charAt(0).toUpperCase() + s.slice(1);
  } catch {
    return '';
  }
}

function openHistoryUrl(url) {
  try {
    window.usualDesk.looseNavNewTab(url);
  } catch {
    /* noop */
  }
}

function historyFavEl(host) {
  const fav = document.createElement('span');
  fav.className = 'history-row-fav';
  fav.textContent = (host || '?').charAt(0).toUpperCase();
  if (host) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('load', () => fav.classList.add('has-img'));
    img.addEventListener('error', () => img.remove());
    img.src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`;
    fav.appendChild(img);
  }
  return fav;
}

function historyDelButton(label, onDelete) {
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'history-row-del';
  del.textContent = '\u00d7';
  del.setAttribute('aria-label', label);
  del.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onDelete();
  });
  return del;
}

async function removeHistoryUrls(urls) {
  try {
    await window.usualDesk.removeHistory(urls.length === 1 ? urls[0] : urls);
  } catch {
    /* noop */
  }
  const gone = new Set(urls);
  const before = historyItems.length;
  historyItems = historyItems.filter((it) => !gone.has(it.url));
  historyOffset = Math.max(0, historyOffset - (before - historyItems.length));
  paintHistoryHome();
}

/**
 * Agrupa por día y, dentro del día, junta las visitas seguidas al mismo sitio
 * (p. ej. varias notas de infobae una tras otra).
 */
function groupHistoryItems(items) {
  const days = [];
  for (const it of items) {
    const label = (it.lastVisit && historyDayLabel(it.lastVisit)) || 'Sin fecha';
    let day = days[days.length - 1];
    if (!day || day.label !== label) {
      day = { label, blocks: [] };
      days.push(day);
    }
    const last = day.blocks[day.blocks.length - 1];
    if (last && it.host && last.host === it.host) last.items.push(it);
    else day.blocks.push({ host: it.host, items: [it] });
  }
  return days;
}

function buildHistoryRow(it, nested) {
  const row = document.createElement('div');
  row.className = nested ? 'history-row is-nested' : 'history-row';
  row.title = it.url;

  const body = document.createElement('div');
  body.className = 'history-row-body';
  const title = document.createElement('span');
  title.className = 'history-row-title';
  title.textContent = it.title || it.host || it.url;
  const url = document.createElement('span');
  url.className = 'history-row-url';
  url.textContent = it.url.replace(/^https?:\/\/(www\.)?/i, '');
  body.append(title, url);

  const time = document.createElement('span');
  time.className = 'history-row-time';
  time.textContent = formatHistoryTime(it.lastVisit);

  const del = historyDelButton('Quitar del historial', () => removeHistoryUrls([it.url]));
  if (nested) row.append(time, body, del);
  else row.append(time, historyFavEl(it.host), body, del);
  row.addEventListener('click', () => openHistoryUrl(it.url));
  return row;
}

function buildHistoryGroup(block, key) {
  const { items, host } = block;
  const wrap = document.createElement('div');
  wrap.className = 'history-group';

  const head = document.createElement('div');
  head.className = 'history-row history-group-head';
  head.tabIndex = 0;
  head.setAttribute('role', 'button');

  const body = document.createElement('div');
  body.className = 'history-row-body';
  const title = document.createElement('span');
  title.className = 'history-row-title';
  const name = document.createElement('span');
  name.textContent = host;
  const count = document.createElement('span');
  count.className = 'history-group-count';
  count.textContent = `${items.length} páginas`;
  title.append(name, count);
  const preview = document.createElement('span');
  preview.className = 'history-row-url';
  preview.textContent = items
    .slice(0, 3)
    .map((it) => it.title || it.url)
    .join('  ·  ');
  body.append(title, preview);

  const time = document.createElement('span');
  time.className = 'history-row-time';
  const newest = formatHistoryTime(items[0].lastVisit);
  const oldest = formatHistoryTime(items[items.length - 1].lastVisit);
  if (oldest && oldest !== newest) {
    time.classList.add('is-range');
    const top = document.createElement('span');
    top.textContent = newest;
    const bottom = document.createElement('span');
    bottom.textContent = oldest;
    time.append(top, bottom);
    time.title = `${oldest} – ${newest}`;
  } else {
    time.textContent = newest;
  }

  const chevron = document.createElement('span');
  chevron.className = 'history-group-chevron';
  chevron.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const del = historyDelButton(`Quitar las ${items.length} páginas de ${host}`, () =>
    removeHistoryUrls(items.map((it) => it.url)),
  );
  head.append(time, historyFavEl(host), body, del, chevron);

  const children = document.createElement('div');
  children.className = 'history-group-items';

  const setExpanded = (on) => {
    if (on) historyExpandedGroups.add(key);
    else historyExpandedGroups.delete(key);
    wrap.classList.toggle('is-expanded', on);
    head.setAttribute('aria-expanded', on ? 'true' : 'false');
    if (on && !children.childElementCount) {
      for (const it of items) children.appendChild(buildHistoryRow(it, true));
    }
  };
  head.addEventListener('click', () => setExpanded(!wrap.classList.contains('is-expanded')));
  head.addEventListener('keydown', (ev) => {
    if (ev.target !== head || (ev.key !== 'Enter' && ev.key !== ' ')) return;
    ev.preventDefault();
    setExpanded(!wrap.classList.contains('is-expanded'));
  });

  wrap.append(head, children);
  setExpanded(historyExpandedGroups.has(key));
  return wrap;
}

function paintHistoryHome() {
  const list = document.getElementById('history-home-list');
  const empty = document.getElementById('history-home-empty');
  if (!list) return;
  const scrollTop = list.scrollTop;
  if (historyMoreObserver) historyMoreObserver.disconnect();
  list.innerHTML = '';
  if (empty) empty.hidden = historyItems.length > 0 || historyLoading;
  if (!historyItems.length) return;

  for (const day of groupHistoryItems(historyItems)) {
    const section = document.createElement('section');
    section.className = 'history-day';
    const sep = document.createElement('div');
    sep.className = 'history-day-sep';
    sep.textContent = day.label;
    const card = document.createElement('div');
    card.className = 'history-day-card';
    for (const block of day.blocks) {
      if (block.items.length > 1) {
        card.appendChild(buildHistoryGroup(block, `${day.label}|${block.host}|${block.items[0].url}`));
      } else {
        card.appendChild(buildHistoryRow(block.items[0], false));
      }
    }
    section.append(sep, card);
    list.appendChild(section);
  }

  if (historyHasMore) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'history-load-more';
    more.textContent = 'Cargar historial más antiguo';
    more.addEventListener('click', () => loadHistoryPage(false));
    list.appendChild(more);
    if (!historyMoreObserver && typeof IntersectionObserver === 'function') {
      historyMoreObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) loadHistoryPage(false);
        },
        { root: list, rootMargin: '600px 0px' },
      );
    }
    historyMoreObserver?.observe(more);
  }
  list.scrollTop = scrollTop;
}

async function loadHistoryPage(reset) {
  if (historyLoading && !reset) return;
  const seq = reset ? ++historyLoadSeq : historyLoadSeq;
  const query = (document.getElementById('history-search-input')?.value || '').trim();
  historyLoading = true;
  let page = [];
  try {
    page =
      (await window.usualDesk.listHistory(query, HISTORY_PAGE_SIZE, reset ? 0 : historyOffset)) || [];
  } catch {
    page = [];
  }
  if (seq !== historyLoadSeq) return;
  historyLoading = false;
  historyHasMore = page.length === HISTORY_PAGE_SIZE;
  historyOffset = (reset ? 0 : historyOffset) + page.length;
  if (reset) {
    historyItems = page;
  } else {
    // Una visita nueva entre páginas corre los offsets: evitamos duplicados.
    const seen = new Set(historyItems.map((it) => it.url));
    historyItems = historyItems.concat(page.filter((it) => !seen.has(it.url)));
  }
  paintHistoryHome();
  if (reset) {
    const list = document.getElementById('history-home-list');
    if (list) list.scrollTop = 0;
  }
}

function renderHistoryHome() {
  return loadHistoryPage(true);
}

function wireHistoryHome() {
  if (historyHomeWired) return;
  historyHomeWired = true;
  const input = document.getElementById('history-search-input');
  if (input) {
    input.addEventListener('input', () => {
      clearTimeout(historySearchTimer);
      historySearchTimer = setTimeout(() => renderHistoryHome(), 150);
    });
  }
  const clearBtn = document.getElementById('history-clear-btn');
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      try {
        await window.usualDesk.clearHistory();
      } catch {
        /* noop */
      }
      if (input) input.value = '';
      renderHistoryHome();
    });
  }
}

document.getElementById('downloads-expand-btn')?.addEventListener('click', () => {
  goToDockWelcomeHome('downloads').catch(() => {});
});

document.querySelector('.home-nav-item[data-home-nav="todos"]')?.addEventListener('click', () => {
  goToDockWelcomeHome('todos').catch(() => {});
});

document.querySelector('.home-nav-item[data-home-nav="downloads"]')?.addEventListener('click', () => {
  goToDockWelcomeHome('downloads').catch(() => {});
});

document.querySelector('.home-nav-item[data-home-nav="calendar"]')?.addEventListener('click', () => {
  goToDockWelcomeHome('calendar').catch(() => {});
});

window.goToDockWelcomeHome = goToDockWelcomeHome;

/** Ancho de la columna de archivos: el borde derecho se arrastra y los tiles
 *  acompañan el tamaño. Doble clic vuelve al tamaño por defecto. */
const DOWNLOADS_STRIP_KEY = 'inplaize.downloadsStripTile';
const DOWNLOADS_STRIP_DEFAULT = 96;
const DOWNLOADS_STRIP_MIN = 56;
const DOWNLOADS_STRIP_MAX = 260;

(function initDownloadsStripResizer() {
  const panel = document.getElementById('dock-home-panel');
  const handle = document.getElementById('downloads-strip-resizer');
  if (!panel || !handle) return;

  const clamp = (px) => Math.min(DOWNLOADS_STRIP_MAX, Math.max(DOWNLOADS_STRIP_MIN, Math.round(px)));
  const apply = (px) => panel.style.setProperty('--downloads-strip-tile', `${px}px`);
  const save = (px) => {
    try {
      localStorage.setItem(DOWNLOADS_STRIP_KEY, String(px));
    } catch {
      /* noop */
    }
  };

  let size = DOWNLOADS_STRIP_DEFAULT;
  try {
    size = clamp(parseInt(localStorage.getItem(DOWNLOADS_STRIP_KEY), 10) || DOWNLOADS_STRIP_DEFAULT);
  } catch {
    /* noop */
  }
  apply(size);

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startSize = size;
    handle.classList.add('is-dragging');
    panel.classList.add('is-strip-resizing');
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
    const move = (ev) => {
      size = clamp(startSize + ev.clientX - startX);
      apply(size);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      handle.classList.remove('is-dragging');
      panel.classList.remove('is-strip-resizing');
      save(size);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  });

  handle.addEventListener('dblclick', () => {
    size = DOWNLOADS_STRIP_DEFAULT;
    apply(size);
    save(size);
  });
})();

/** Un solo lápiz: edita accesos directos y perfiles de navegación juntos. */
function enterStripEditMode(opts = {}) {
  shortcutsEditMode = true;
  setLooseNavProfilesEditMode(true);
  if (!opts.skipRender) renderShortcuts();
}

/** Apaga el modo edición de accesos y perfiles y cierra el formulario que hubiera abierto. */
function leaveStripEditMode() {
  setLooseNavProfilesEditMode(false);
  shortcutsEditMode = false;
  closeModal();
}

async function exitShortcutsEditModeFromUi() {
  const formWasOpen =
    (dockInlineEditor && !dockInlineEditor.classList.contains('hidden')) ||
    (modalOverlay && !modalOverlay.classList.contains('hidden'));
  const looseNavOpen = looseNavSurface && !looseNavSurface.classList.contains('hidden');
  leaveStripEditMode();
  if (formWasOpen || looseNavOpen) {
    try {
      await window.usualDesk.collapseSidebar();
    } catch {
      /* noop */
    }
  }
}

function clearShortcutNameError() {
  const el = document.getElementById('shortcut-name-error');
  if (!el) return;
  el.textContent = '';
  el.classList.add('hidden');
}

function showShortcutNameError(message) {
  const el = document.getElementById('shortcut-name-error');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  if (inputName) inputName.focus();
}

/** Sesión del perfil de la página desde la que se abrió el alta; si no, el acceso estrena la suya. */
let addShortcutPageSessionId = '';
/** Favicon que ya mostró la pestaña: vale solo mientras la URL del formulario siga siendo la de la página. */
let addShortcutPageFavicon = null;

/**
 * Qué muestra el modal: el paso de elegir qué agregar, el formulario de acceso
 * directo o el panel de perfil. `back` muestra la flecha para volver a elegir.
 * @param {'kind' | 'shortcut' | 'profile'} view
 * @param {{ back?: boolean }} [opts]
 */
function setModalView(view, opts = {}) {
  if (createKindPanel) createKindPanel.hidden = view !== 'kind';
  if (profilePanel) {
    profilePanel.hidden = view !== 'profile';
    if (view !== 'profile') profilePanel.replaceChildren();
  }
  shortcutForm.hidden = view !== 'shortcut';
  if (modalBack) modalBack.hidden = opts.back !== true;
}

/**
 * El "+" de la franja: primero se elige si se agrega un acceso directo o un
 * perfil; después siguen las opciones de lo elegido.
 */
async function openCreateModal() {
  // Fuera del modo edición la página embebida sigue a la vista y taparía el modal.
  if (looseNavState?.active && !looseNavProfilesEditMode) await coverLooseNavPage();
  showCreateKindChooser();
}

function showCreateKindChooser() {
  editingId = null;
  clearShortcutNameError();
  modalTitle.textContent = '¿Qué querés agregar?';
  setModalView('kind');
  showShortcutFormShell();
  lastPassthroughIgnore = null;
  syncPointerPassthrough(lastPointer.x, lastPointer.y);
  createKindPanel?.querySelector('.create-kind-option')?.focus();
}

/** @param {{ fromChooser?: boolean }} [opts] `fromChooser`: se llegó desde el "+", con flecha para volver. */
function openAddModal(opts = {}) {
  editingId = null;
  addShortcutPageSessionId = '';
  addShortcutPageFavicon = null;
  cancelFaviconLookup();
  autoFaviconValue = '';
  suppressAutoFavicon = false;
  clearShortcutNameError();
  setModalView('shortcut', { back: opts.fromChooser === true });
  modalTitle.textContent = 'Añadir acceso directo';
  modalDelete.classList.add('hidden');
  if (shortcutOrderGroup) shortcutOrderGroup.classList.add('hidden');
  trimIconSelectToBuiltin();
  shortcutForm.reset();
  setSelectedIcon('');
  if (inputWebNotificationsMuted) inputWebNotificationsMuted.checked = false;
  if (inputWebAudioMuted) inputWebAudioMuted.checked = false;
  updateFormTypeUI();
  applyLooseEditUiLock(false);
  showShortcutFormShell();
  lastPassthroughIgnore = null;
  syncPointerPassthrough(lastPointer.x, lastPointer.y);
}

/** El alta de acceso se abrió encima de la navegación libre, con la página de fondo. */
let addShortcutCoversLooseNav = false;

/** La vista nativa tapa el modal: se cambia por una foto de la página mientras está abierto. */
async function coverLooseNavPage() {
  let shot = '';
  try {
    shot = (await window.usualDesk.looseNavCoverPage?.(true)) || '';
  } catch {
    shot = '';
  }
  addShortcutCoversLooseNav = true;
  if (looseNavSurface && shot) {
    looseNavSurface.style.backgroundImage = `url("${shot}")`;
    looseNavSurface.classList.add('is-covered');
  }
}

function clearLooseNavCover() {
  if (!looseNavSurface) return;
  looseNavSurface.style.backgroundImage = '';
  looseNavSurface.classList.remove('is-covered');
}

/** Al cancelar, la página real vuelve a su lugar. */
function uncoverLooseNavPage() {
  if (!addShortcutCoversLooseNav) return;
  addShortcutCoversLooseNav = false;
  clearLooseNavCover();
  window.usualDesk.looseNavCoverPage?.(false)?.catch?.(() => {});
}

/**
 * "Añadir a accesos directos" desde la navegación libre: el formulario se abre
 * encima de la página; recién al guardar se pasa a los accesos.
 * @param {{ url?: string, title?: string, sessionId?: string, favicon?: string } | null} page
 */
async function openAddShortcutForPage(page) {
  const url = page && typeof page.url === 'string' ? page.url : '';
  if (!url) return;
  if (looseNavState?.active) await coverLooseNavPage();
  else await goToDockWelcomeHome();
  openAddModal();
  addShortcutPageSessionId = String((page && page.sessionId) || '');
  const favicon = String((page && page.favicon) || '');
  if (inputType) {
    inputType.value = 'web';
    updateFormTypeUI();
  }
  if (inputName) inputName.value = String((page && page.title) || '').trim().slice(0, 60);
  if (inputUrl) {
    inputUrl.value = url.trim();
    if (favicon.startsWith('data:image/')) {
      dropStaleSiteIconRows(favicon);
      autoFaviconValue = favicon;
      setSelectedIcon(favicon);
    } else {
      addShortcutPageFavicon = favicon ? { pageUrl: url.trim(), iconUrl: favicon } : null;
      inputUrl.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  inputName?.focus();
}

function openEditModal(shortcut) {
  editingId = shortcut.id;
  cancelFaviconLookup();
  const existingIcon = shortcut.icon ? String(shortcut.icon).trim() : '';
  autoFaviconValue = isSiteIconValue(existingIcon) ? existingIcon : '';
  suppressAutoFavicon = !!(existingIcon && !autoFaviconValue);
  clearShortcutNameError();
  setModalView('shortcut');
  modalTitle.textContent = 'Editar acceso directo';
  modalDelete.classList.remove('hidden');
  if (shortcutOrderGroup) shortcutOrderGroup.classList.remove('hidden');
  inputName.value = shortcut.name;
  if (inputIconInvert) inputIconInvert.checked = shortcut.iconInverted === true;
  setSelectedIcon(shortcut.icon || '');
  const isLoose = shortcut.type === 'loose';
  inputType.value = isLoose ? 'web' : shortcut.type;
  inputUrl.value = isLoose ? '' : shortcut.url;
  if (inputWebNotificationsMuted) {
    inputWebNotificationsMuted.checked = shortcut.notificationsMuted === true;
  }
  if (inputWebAudioMuted) {
    inputWebAudioMuted.checked = shortcut.audioMuted === true;
  }
  updateFormTypeUI();
  applyLooseEditUiLock(isLoose);
  showShortcutFormShell();
  lastPassthroughIgnore = null;
  syncPointerPassthrough(lastPointer.x, lastPointer.y);
  renderShortcuts();
}

/**
 * Bloquea los campos que no aplican al acceso especial de “Navegación suelta”
 * (no tiene URL ni tipo configurable; solo nombre/icono/orden).
 */
function applyLooseEditUiLock(locked) {
  const typeRow = document.querySelector('.form-row-type');
  if (typeRow) typeRow.classList.add('hidden');
  const urlGroup = inputUrl ? inputUrl.closest('.form-group') : null;
  if (urlGroup) urlGroup.classList.toggle('hidden', !!locked);
  if (inputUrl) inputUrl.required = !locked;
  if (shortcutWebOptions) {
    if (locked) shortcutWebOptions.classList.add('hidden');
  }
  if (browseGroup) {
    if (locked) browseGroup.classList.add('hidden');
  }
}

function closeModal() {
  uncoverLooseNavPage();
  clearShortcutNameError();
  modalOverlay.classList.add('hidden');
  if (dockInlineEditor && shortcutModalCard && dockInlineEditor.contains(shortcutModalCard)) {
    shortcutModalCard.classList.remove('shortcut-modal-embed');
    modalOverlay.appendChild(shortcutModalCard);
    dockInlineEditor.classList.add('hidden');
    dockInlineEditor.setAttribute('aria-hidden', 'true');
  }
  if (iconDropdownOpen) closeIconDropdown();
  setCustomEmojiPanel(false);
  editingId = null;
  setModalView('shortcut');
  if (shortcutOrderGroup) shortcutOrderGroup.classList.add('hidden');
  lastPassthroughIgnore = null;
  schedulePointerPassthroughSync();
  renderShortcuts();
}

modalCancel.addEventListener('click', closeModal);
document.getElementById('modal-close')?.addEventListener('click', closeModal);
modalBack?.addEventListener('click', showCreateKindChooser);

createKindPanel?.addEventListener('click', (e) => {
  const option = e.target instanceof Element ? e.target.closest('.create-kind-option') : null;
  if (!option) return;
  if (option.dataset.kind === 'profile') {
    openAddProfilePanel().catch((err) => console.error('add-profile-panel', err));
  } else {
    openAddModal({ fromChooser: true });
    inputName?.focus();
  }
});

modalOverlay.addEventListener('click', (e) => {
  if (e.target === modalOverlay) closeModal();
});

if (dockInlineEditor) {
  dockInlineEditor.addEventListener('click', (e) => {
    if (e.target === dockInlineEditor) closeModal();
  });
}

/** Muestra el formulario de acceso directo en un modal centrado. */
function showShortcutFormShell() {
  if (!shortcutModalCard || !modalOverlay) return;
  shortcutModalCard.classList.add('shortcut-modal-embed');
  if (shortcutModalCard.parentElement !== modalOverlay) {
    modalOverlay.appendChild(shortcutModalCard);
  }
  if (dockInlineEditor) {
    dockInlineEditor.classList.add('hidden');
    dockInlineEditor.setAttribute('aria-hidden', 'true');
  }
  modalOverlay.classList.remove('hidden');
  syncDockHomeStripBtn();
}

// Save shortcut
if (inputName) {
  inputName.addEventListener('input', () => clearShortcutNameError());
}

inputIconInvert?.addEventListener('change', () => updateTriggerDisplay());

if (inputUrl) {
  inputUrl.addEventListener('input', () => {
    if (!inputType || inputType.value !== 'web') return;
    faviconSeq += 1;
    faviconLookupPending = false;
    suppressAutoFavicon = false;
    scheduleWebFaviconLookup();
  });
  inputUrl.addEventListener('blur', () => {
    if (!faviconTimer) return;
    clearTimeout(faviconTimer);
    faviconTimer = null;
    lookupWebFavicon().catch(() => {});
  });
}

document.getElementById('strip-add-new')?.addEventListener('click', () => {
  openCreateModal().catch((err) => console.error('open-create-modal', err));
});

document.getElementById('strip-edit-toggle')?.addEventListener('click', () => {
  if (shortcutsEditMode) return;
  enterStripEditMode();
});

document.getElementById('strip-edit-done')?.addEventListener('click', () => {
  if (!shortcutsEditMode) return;
  exitShortcutsEditModeFromUi().catch(() => {});
});

// En captura: corre antes que el Escape que cierra el formulario, así ese
// primer Escape solo cierra el formulario y no también el modo edición.
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape' || !shortcutsEditMode || shortcutReorder || looseNavProfileDrag) return;
    if (!modalOverlay.classList.contains('hidden')) return;
    if (dockInlineEditor && !dockInlineEditor.classList.contains('hidden')) return;
    if (appearanceModalOverlay && !appearanceModalOverlay.classList.contains('hidden')) return;
    exitShortcutsEditModeFromUi().catch(() => {});
  },
  true,
);

shortcutForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const editingOriginal = editingId ? shortcuts.find((s) => s.id === editingId) : null;
  const isLoose = !!(editingOriginal && editingOriginal.type === 'loose');

  if (!isLoose && inputType && inputType.value === 'web') {
    const iconNow = inputIcon && inputIcon.value ? inputIcon.value.trim() : '';
    if (!iconNow && !suppressAutoFavicon) {
      if (faviconTimer) {
        clearTimeout(faviconTimer);
        faviconTimer = null;
      }
      try {
        if (faviconWait) await faviconWait;
        const stillEmpty = !(inputIcon && inputIcon.value && inputIcon.value.trim());
        if (stillEmpty) await lookupWebFavicon();
      } catch {
        /* se guarda igual; la franja usa la inicial del nombre */
      }
    }
  }

  const data = {
    id: editingId || Date.now().toString(),
    name: inputName.value.trim(),
    type: isLoose ? 'loose' : inputType.value,
    url: isLoose ? '' : inputUrl.value.trim(),
  };

  const iconVal = inputIcon && inputIcon.value ? inputIcon.value.trim() : '';
  if (iconVal) {
    data.icon = iconVal;
  } else {
    delete data.icon;
  }
  if (inputIconInvert && inputIconInvert.checked && iconVal) {
    data.iconInverted = true;
  } else {
    delete data.iconInverted;
  }

  if (!data.name) return;
  if (!isLoose && !data.url) return;

  if (isNameTaken(data.name, editingId)) {
    showShortcutNameError(
      'Ya existe un acceso con ese nombre. Usá otro para separar sesiones (por ejemplo, distintas cuentas de WhatsApp).',
    );
    return;
  }

  if (data.type === 'web') {
    const prevForSession = editingId ? shortcuts.find((s) => s.id === editingId) : null;
    if (prevForSession && prevForSession.type === 'web' && prevForSession.sessionId) {
      data.sessionId = prevForSession.sessionId;
    } else if (!editingId && addShortcutPageSessionId) {
      data.sessionId = addShortcutPageSessionId;
    } else {
      data.sessionId = webSessionIdForShortcut(data.name, data.id);
    }
    if (inputWebNotificationsMuted && inputWebNotificationsMuted.checked) {
      data.notificationsMuted = true;
    } else {
      delete data.notificationsMuted;
    }
    if (inputWebAudioMuted && inputWebAudioMuted.checked) {
      data.audioMuted = true;
    } else {
      delete data.audioMuted;
    }
  } else {
    delete data.sessionId;
    delete data.audioMuted;
    delete data.notificationsMuted;
  }

  if (editingId) {
    const idx = shortcuts.findIndex((s) => s.id === editingId);
    if (idx !== -1) shortcuts[idx] = data;
  } else {
    shortcuts.push(data);
  }

  await window.usualDesk.saveShortcuts(shortcuts);
  const saved = shortcuts.find((s) => s.id === data.id);
  if (saved && saved.type === 'web') {
    try {
      await window.usualDesk.setWebShortcutNotificationsMuted(
        saved,
        saved.notificationsMuted === true,
      );
      await window.usualDesk.setWebShortcutMuted(saved, saved.audioMuted === true);
    } catch (err) {
      console.error('web-shortcut-flags', err);
    }
  }
  renderShortcuts();
  if (addShortcutCoversLooseNav) {
    // La página no vuelve a aparecer: se sale directo a los accesos, donde quedó el nuevo.
    addShortcutCoversLooseNav = false;
    await goToDockWelcomeHome();
    clearLooseNavCover();
    window.usualDesk.looseNavCoverPage?.(false)?.catch?.(() => {});
    return;
  }
  closeModal();
});

// Delete shortcut
modalDelete.addEventListener('click', () => {
  if (!editingId) return;
  deleteShortcutById(editingId).catch((err) => console.error('shortcut-delete', err));
});

// El "+" de la franja de una ventana web: mismo alta que el "+" del dock.
window.usualDesk.onOpenAddShortcutModal(() => {
  openCreateModal().catch((err) => console.error('open-create-modal', err));
});

window.usualDesk.onOpenAddShortcutForPage?.((page) => {
  openAddShortcutForPage(page).catch(() => {});
});

window.usualDesk.onOpenAppearanceModal(() => {
  openAppearanceModal();
});

async function moveShortcutInList(delta) {
  if (!editingId) return;
  const i = shortcuts.findIndex((s) => s.id === editingId);
  if (i === -1) return;
  const j = i + delta;
  if (j < 0 || j >= shortcuts.length) return;
  const tmp = shortcuts[i];
  shortcuts[i] = shortcuts[j];
  shortcuts[j] = tmp;
  try {
    await window.usualDesk.saveShortcuts(shortcuts);
  } catch (err) {
    console.error('shortcut-order', err);
  }
  renderShortcuts();
}

if (shortcutMoveUpBtn) {
  shortcutMoveUpBtn.addEventListener('click', () => moveShortcutInList(-1));
}
if (shortcutMoveDownBtn) {
  shortcutMoveDownBtn.addEventListener('click', () => moveShortcutInList(1));
}

bindUrlDropTargets();
bindFileDropToDownloads();
bindLooseNavTabPinDrag();

let shortcutsReloadGen = 0;
async function reloadShortcutsFromStore() {
  if (shortcutReorder) return;
  const gen = ++shortcutsReloadGen;
  let list;
  try {
    list = await window.usualDesk.getShortcuts();
  } catch {
    return;
  }
  if (gen !== shortcutsReloadGen || shortcutReorder) return;
  if (!Array.isArray(list)) return;
  shortcuts = list;
  renderShortcuts();
  syncLooseNavAddShortcutBtn();
}

window.usualDesk.onShortcutsChanged?.(() => {
  reloadShortcutsFromStore().catch(() => {});
});

/** Soltar una pestaña del navegador sobre la franja crea el acceso en ese hueco. */
function bindLooseNavTabPinDrag() {
  const root = document.getElementById('loose-nav-tabs-strip');
  const pin = window.UsualDeskTabPinDrag;
  if (!root || !pin) return;
  pin.bind({
    root,
    tabSelector: '.loose-nav-tab',
    ignoreSelector: '.loose-nav-tab-close, .loose-nav-tab-audio',
    strip: () => document.getElementById('shortcuts-container'),
    pageFromTab(el) {
      const tab = (looseNavState.tabs || []).find((item) => String(item.id) === String(el.dataset.tabId));
      if (!tab) return null;
      const url = String(tab.url || '');
      if (!/^https?:\/\//i.test(url) || isLooseNavStartPage(url)) return null;
      const title = String(tab.title || '').trim();
      return {
        url,
        title: title && title !== 'Cargando…' ? title : '',
        sessionId: looseNavTabSessionId(tab),
        favicon: typeof tab.favicon === 'string' ? tab.favicon : '',
      };
    },
    onPin: (page, index, ontoId) => window.usualDesk.pinTabAsShortcut({ ...page, index, ontoId }),
    onArm() { setDragOperationActive(true); },
    onEnd() { setDragOperationActive(false); },
  });
}
bindTypeSegmented();
if (window.usualDesk && typeof window.usualDesk.onGestureCoachShow === 'function') {
  window.usualDesk.onGestureCoachShow(() => {
    try {
      if (window.UsualDeskOnboarding && typeof window.UsualDeskOnboarding.showGestureCoach === 'function') {
        window.UsualDeskOnboarding.showGestureCoach();
        return;
      }
    } catch (err) {
      console.error('gesture-coach', err);
    }
    if (typeof window.usualDesk.closeGestureCoach === 'function') {
      window.usualDesk.closeGestureCoach({ defer: true }).catch(() => {});
    }
  });
}

init();

/* ==========================================================================
   Navegación suelta (pestañas embebidas dentro del dock).
   El main gestiona las pestañas y su BrowserView; el renderer solo pinta la
   barra arriba, escucha el estado y le indica dónde colocarse (bounds del
   viewport dentro de #dock-viewport).
   ========================================================================== */

const looseNavBar = document.getElementById('loose-nav-bar');
const looseNavTabsStrip = document.getElementById('loose-nav-tabs-strip');
const looseNavControls = document.getElementById('loose-nav-controls');
const looseNavNewTabBtn = document.getElementById('loose-nav-new-tab-btn');
const dockViewport = document.getElementById('dock-viewport');
const looseNavSurface = document.getElementById('loose-nav-surface');
const looseNavAccountsRail = document.getElementById('loose-nav-accounts');
const looseNavOmnibox = document.getElementById('loose-nav-omnibox');
const looseNavOmniboxInput = document.getElementById('loose-nav-omnibox-input');
const looseNavAddShortcutBtn = document.getElementById('loose-nav-add-shortcut-btn');

/** Último estado recibido del main. */
let looseNavState = {
  active: false,
  tabs: [],
  activeTabId: null,
  activeUrl: '',
  activeCanGoBack: false,
  activeCanGoForward: false,
  activeLoading: false,
};

/** Dock oculto con navegación abierta: se retoma el estado al volver a expandir. */
let looseNavResumePending = false;
/** Cierre pedido al colapsar. Mientras vive, un aviso de la página no puede cancelar la retomada. */
let looseNavCloseInFlight = null;
let looseNavResumeToken = 0;
let looseNavResumeJob = null;

function beginLooseNavCloseForCollapse() {
  looseNavResumePending = true;
  const flight = Promise.resolve(window.usualDesk.looseNavClose()).catch(() => {});
  looseNavCloseInFlight = flight;
  flight.finally(() => {
    if (looseNavCloseInFlight === flight) looseNavCloseInFlight = null;
  });
}

/** Vuelve a la navegación del perfil si el dock sigue abierto y nadie pidió la home. */
function kickLooseNavResume() {
  if (looseNavResumeJob || blockLooseNavResume || !looseNavResumePending) return;
  const token = ++looseNavResumeToken;
  const job = (async () => {
    const flight = looseNavCloseInFlight;
    if (flight) {
      try {
        await flight;
      } catch {
        /* el cierre ya falló: igual intentamos reabrir */
      }
    }
    if (token !== looseNavResumeToken || !looseNavResumePending || blockLooseNavResume) return;
    if (!sidebar.classList.contains('open')) return;
    if (looseNavState.active) {
      looseNavResumePending = false;
      scheduleLooseNavViewportSync();
      return;
    }
    try {
      await window.usualDesk.looseNavOpen?.();
    } catch {
      looseNavResumePending = false;
      renderLooseNavBar(looseNavState);
      return;
    }
    if (token !== looseNavResumeToken) return;
    looseNavResumePending = false;
  })();
  looseNavResumeJob = job;
  job.finally(() => {
    if (looseNavResumeJob === job) looseNavResumeJob = null;
  });
}

let lastSentViewportBounds = null;
let viewportBoundsFrame = 0;
let looseNavActiveShortcutId = null;
const LOOSE_NAV_BACK_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M15 18l-6-6 6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';
const LOOSE_NAV_FORWARD_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';
const LOOSE_NAV_RELOAD_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<path d="M21 3v5h-5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';

function findLooseShortcut() {
  return shortcuts.find((s) => s && s.type === 'loose') || null;
}

function computeViewportBoundsPayload() {
  if (!dockViewport) return null;
  const r = dockViewport.getBoundingClientRect();
  const bar = document.getElementById('loose-nav-bar');
  const barVisible = !!(
    bar
    && !bar.classList.contains('hidden')
    && bar.classList.contains('is-search-revealed')
  );
  const barRect = barVisible ? bar.getBoundingClientRect() : null;
  let top = r.top;
  let height = r.height;
  // La página nativa tapa el HTML: si el buscador queda debajo de su borde, se corre.
  if (barRect && barRect.height > 0 && barRect.bottom > top + 1) {
    const shift = barRect.bottom - top;
    top = barRect.bottom;
    height -= shift;
  }
  const w = Math.max(0, Math.round(r.width));
  // El dropdown de sugerencias no puede dibujarse sobre la vista nativa: en vez
  // de taparla, empujamos la página hacia abajo `inset` px y mostramos el
  // dropdown (DOM) en el hueco que queda bajo la barra.
  const inset = (looseNavSuggestInset || 0) + (looseNavProfileMenuInset || 0) + (stripTrashInset || 0);
  const h = Math.max(0, Math.round(height) - inset);
  if (w <= 0 || h <= 0) return null;
  return {
    x: Math.max(0, Math.round(r.left)),
    y: Math.max(0, Math.round(top) + inset),
    width: w,
    height: h,
  };
}

function sendLooseNavViewportBounds() {
  if (!looseNavState.active) return;
  const bounds = computeViewportBoundsPayload();
  if (!bounds) return;
  if (
    lastSentViewportBounds &&
    lastSentViewportBounds.x === bounds.x &&
    lastSentViewportBounds.y === bounds.y &&
    lastSentViewportBounds.width === bounds.width &&
    lastSentViewportBounds.height === bounds.height
  ) {
    return;
  }
  lastSentViewportBounds = bounds;
  // #region agent log
  try { const vr = dockViewport.getBoundingClientRect(); const lb = document.getElementById('loose-nav-bar'); fetch('http://127.0.0.1:7829/ingest/7f36440f-6e30-4c05-83b0-0a8588df02f2',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'17201a'},body:JSON.stringify({sessionId:'17201a',runId:'run2',hypothesisId:'A',location:'renderer.js:sendLooseNavViewportBounds',message:'viewport enviado',data:{bounds,vpTop:Math.round(vr.top),barCls:lb?lb.className:'',barBottom:lb?Math.round(lb.getBoundingClientRect().bottom):null,innerH:window.innerHeight,innerW:window.innerWidth,looseNav:document.documentElement.getAttribute('data-loose-nav'),layout:document.documentElement.getAttribute('data-dock-layout'),insets:[looseNavSuggestInset,looseNavProfileMenuInset,stripTrashInset]},timestamp:Date.now()})}).catch(()=>{}); } catch (e) {}
  // #endregion
  try {
    window.usualDesk.looseNavSetViewportBounds(bounds);
  } catch {
    /* noop */
  }
}

function scheduleLooseNavViewportSync() {
  if (viewportBoundsFrame) return;
  viewportBoundsFrame = requestAnimationFrame(() => {
    viewportBoundsFrame = 0;
    sendLooseNavViewportBounds();
  });
}

function invalidateLooseNavViewport() {
  lastSentViewportBounds = null;
  scheduleLooseNavViewportSync();
}

window.__dockInvalidateLooseNavViewport = invalidateLooseNavViewport;

/* ---------------- Sugerencias de la barra de direcciones ----------------
 * La navegación suelta se dibuja con una vista nativa que taparía un dropdown
 * HTML. Para mostrarlo, insetamos la página desde arriba (ver
 * computeViewportBoundsPayload) y ubicamos el dropdown, en position:fixed, en el
 * hueco resultante bajo la barra. */
const looseNavSuggest = { box: null, items: [], active: -1, seq: 0, inputEl: null, onCommit: null };
let looseNavSuggestInset = 0;
let looseNavProfileMenuInset = 0;
let stripTrashInset = 0;

function setStripTrashInset(px) {
  const next = Math.max(0, Math.round(px || 0));
  if (next === stripTrashInset) return;
  stripTrashInset = next;
  invalidateLooseNavViewport();
}

window.__dockSetStripTrashInset = setStripTrashInset;

function setLooseNavProfileMenuInset(px) {
  const next = Math.max(0, Math.round(px || 0));
  if (next === looseNavProfileMenuInset) return;
  looseNavProfileMenuInset = next;
  invalidateLooseNavViewport();
}

window.__dockSetProfileMenuInset = setLooseNavProfileMenuInset;

function setLooseNavSuggestInset(px) {
  const next = Math.max(0, Math.round(px || 0));
  if (next === looseNavSuggestInset) return;
  looseNavSuggestInset = next;
  invalidateLooseNavViewport();
}

function closeLooseNavSuggest() {
  looseNavSuggest.items = [];
  looseNavSuggest.active = -1;
  looseNavSuggest.inputEl = null;
  looseNavSuggest.onCommit = null;
  looseNavSuggest.seq += 1;
  if (looseNavSuggest.box) {
    looseNavSuggest.box.remove();
    looseNavSuggest.box = null;
  }
  setLooseNavSuggestInset(0);
}

function positionLooseNavSuggest() {
  if (!looseNavSuggest.box || !looseNavSuggest.inputEl || !dockViewport) return;
  // Verticalmente va en el hueco al tope del área de contenido (donde empujamos
  // la vista nativa). Horizontalmente arranca debajo de la lupa / texto escrito.
  const anchor = looseNavSuggest.inputEl.closest('.loose-nav-omnibox') || looseNavSuggest.inputEl;
  const ar = anchor.getBoundingClientRect();
  const ir = looseNavSuggest.inputEl.getBoundingClientRect();
  const vr = dockViewport.getBoundingClientRect();
  const textLeft = ir.width > 40 ? ir.left - 8 : ar.left;
  const left = Math.max(vr.left, Math.round(textLeft));
  const width = Math.min(Math.round(vr.right - left), Math.max(320, Math.round(ar.right - left)));
  looseNavSuggest.box.style.top = `${Math.round(vr.top)}px`;
  looseNavSuggest.box.style.left = `${left}px`;
  looseNavSuggest.box.style.width = `${width}px`;
}

/** `true` si el texto parece una URL/host navegable en vez de una búsqueda. */
function looseNavLooksLikeUrl(q) {
  const s = String(q || '').trim();
  if (!s || /\s/.test(s)) return false;
  if (/^https?:\/\//i.test(s)) return true;
  if (/^localhost(:\d+)?(\/.*)?$/i.test(s)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/.*)?$/i.test(s);
}

function looseNavHostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Arma las filas: fila de acción (ir a / buscar) + coincidencias del historial. */
function buildLooseNavSuggestItems(q, hist) {
  const items = [];
  const seen = new Set();
  if (looseNavLooksLikeUrl(q)) {
    const url = /^https?:\/\//i.test(q) ? q : `https://${q}`;
    seen.add(url);
    items.push({ kind: 'nav', value: url, title: q, sub: looseNavHostOf(url) || url, host: looseNavHostOf(url) });
  } else {
    items.push({ kind: 'search', value: q, title: q, sub: 'Búsqueda de Google', host: '' });
  }
  for (const h of hist) {
    if (!h || !h.url || seen.has(h.url)) continue;
    seen.add(h.url);
    items.push({
      kind: 'url',
      value: h.url,
      title: h.title || h.host || h.url,
      sub: h.url,
      host: h.host || looseNavHostOf(h.url),
    });
    if (items.length >= 8) break;
  }
  return items;
}

/** Ícono: favicon del sitio (con fallback a inicial) o una lupa para búsquedas. */
function looseNavSuggestIcon(item) {
  const wrap = document.createElement('span');
  wrap.className = 'loose-nav-suggest-fav';
  if (item.kind === 'search') {
    wrap.classList.add('is-search');
    wrap.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2"/><path d="M21 21l-4.3-4.3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    return wrap;
  }
  if (item.host) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(item.host)}&sz=32`;
    img.addEventListener('error', () => {
      wrap.classList.add('is-fallback');
      wrap.textContent = (item.host.charAt(0) || '?').toUpperCase();
    });
    wrap.appendChild(img);
  } else {
    wrap.classList.add('is-fallback');
    wrap.textContent = (String(item.title || '?').charAt(0) || '?').toUpperCase();
  }
  return wrap;
}

/** Resalta la parte del texto que coincide con la consulta (como Chrome). */
function looseNavHighlight(text, q) {
  const span = document.createElement('span');
  const t = String(text || '');
  const needle = String(q || '').trim().toLowerCase();
  const idx = needle ? t.toLowerCase().indexOf(needle) : -1;
  if (idx === -1) {
    span.textContent = t;
    return span;
  }
  span.append(document.createTextNode(t.slice(0, idx)));
  const b = document.createElement('b');
  b.textContent = t.slice(idx, idx + needle.length);
  span.append(b, document.createTextNode(t.slice(idx + needle.length)));
  return span;
}

function paintLooseNavSuggest(q) {
  if (!looseNavSuggest.items.length) {
    closeLooseNavSuggest();
    return;
  }
  if (!looseNavSuggest.box) {
    const box = document.createElement('div');
    box.className = 'loose-nav-suggest';
    box.setAttribute('data-mouse-hit', '');
    document.body.appendChild(box);
    looseNavSuggest.box = box;
  }
  const box = looseNavSuggest.box;
  box.innerHTML = '';
  const query = q != null ? q : (looseNavSuggest.inputEl?.value || '');
  looseNavSuggest.items.forEach((s, i) => {
    const row = document.createElement('div');
    row.className = 'loose-nav-suggest-row' + (i === looseNavSuggest.active ? ' is-active' : '');
    row.appendChild(looseNavSuggestIcon(s));
    const text = document.createElement('span');
    text.className = 'loose-nav-suggest-text';
    const primary = looseNavHighlight(s.title, query);
    primary.className = 'loose-nav-suggest-primary';
    text.appendChild(primary);
    if (s.sub) {
      const secondary = document.createElement('span');
      secondary.className = 'loose-nav-suggest-url';
      secondary.textContent = s.sub;
      text.appendChild(secondary);
    }
    row.appendChild(text);
    row.addEventListener('mouseenter', () => {
      looseNavSuggest.active = i;
      box.querySelectorAll('.loose-nav-suggest-row').forEach((el, j) => {
        el.classList.toggle('is-active', j === i);
      });
    });
    row.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      commitLooseNavSuggestItem(i, { forceNewTab: ev.altKey });
    });
    box.appendChild(row);
  });
  positionLooseNavSuggest();
  // Medimos la altura real para liberar exactamente ese hueco sobre la vista nativa.
  requestAnimationFrame(() => {
    if (!looseNavSuggest.box) return;
    setLooseNavSuggestInset(looseNavSuggest.box.offsetHeight + 8);
  });
}

function commitLooseNavSuggestItem(i, opts = {}) {
  const item = looseNavSuggest.items[i];
  if (!item) return;
  const onCommit = looseNavSuggest.onCommit;
  const value = item.value;
  closeLooseNavSuggest();
  if (typeof onCommit === 'function') onCommit(value, opts);
}

async function refreshLooseNavSuggest(input, onCommit) {
  const q = (input.value || '').trim();
  looseNavSuggest.inputEl = input;
  if (typeof onCommit === 'function') looseNavSuggest.onCommit = onCommit;
  if (q.length < 1) {
    closeLooseNavSuggest();
    return;
  }
  const seq = ++looseNavSuggest.seq;
  let hist = [];
  if (typeof window.usualDesk?.suggestHistory === 'function') {
    try {
      hist = await window.usualDesk.suggestHistory(q, 7);
    } catch {
      hist = [];
    }
  }
  if (seq !== looseNavSuggest.seq || !input.isConnected || document.activeElement !== input) return;
  looseNavSuggest.inputEl = input;
  if (typeof onCommit === 'function') looseNavSuggest.onCommit = onCommit;
  looseNavSuggest.items = buildLooseNavSuggestItems(q, Array.isArray(hist) ? hist : []);
  looseNavSuggest.active = -1;
  paintLooseNavSuggest(q);
}

function looseNavSuggestKeydown(ev, input) {
  if (ev.key === 'Escape') {
    if (looseNavSuggest.box) {
      ev.preventDefault();
      ev.stopPropagation();
      closeLooseNavSuggest();
      return true;
    }
    return false;
  }
  if (!looseNavSuggest.items.length) return false;
  if (ev.key === 'ArrowDown') {
    ev.preventDefault();
    looseNavSuggest.active = (looseNavSuggest.active + 1) % looseNavSuggest.items.length;
    paintLooseNavSuggest();
    return true;
  }
  if (ev.key === 'ArrowUp') {
    ev.preventDefault();
    const n = looseNavSuggest.items.length;
    looseNavSuggest.active = (looseNavSuggest.active - 1 + n) % n;
    paintLooseNavSuggest();
    return true;
  }
  if (ev.key === 'Enter' && looseNavSuggest.active >= 0) {
    ev.preventDefault();
    commitLooseNavSuggestItem(looseNavSuggest.active, { forceNewTab: ev.altKey });
    return true;
  }
  return false;
}

window.__dockToggleInternet = () => {
  if (looseNavState.active) {
    goToDockWelcomeHome(homeView);
    return;
  }
  window.usualDesk.openAppBrowser?.().catch(() => {});
};

function faviconFallbackEl(initial) {
  const letter = (initial || '?').trim().charAt(0).toUpperCase() || '?';
  const span = document.createElement('span');
  span.className = 'loose-nav-tab-fav is-placeholder';
  span.setAttribute('aria-hidden', 'true');
  span.textContent = letter;
  return span;
}

function makeLooseNavIconButton(className, label, svg, enabled, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.setAttribute('aria-label', label);
  btn.dataset.tooltip = label;
  btn.dataset.tooltipPlacement = 'bottom';
  btn.disabled = !enabled;
  btn.innerHTML = svg;
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onClick();
  });
  return btn;
}

let looseNavControlButtons = null;

/** Atrás, adelante y recargar fijos a la izquierda de las pestañas; actúan sobre la activa. */
function renderLooseNavControls(state) {
  if (!looseNavControls) return;
  if (!looseNavControlButtons) {
    looseNavControlButtons = {
      back: makeLooseNavIconButton('loose-nav-tab-nav-btn', 'Atrás', LOOSE_NAV_BACK_SVG, false,
        () => window.usualDesk.looseNavBack().catch(() => {})),
      forward: makeLooseNavIconButton('loose-nav-tab-nav-btn', 'Adelante', LOOSE_NAV_FORWARD_SVG, false,
        () => window.usualDesk.looseNavForward().catch(() => {})),
      reload: makeLooseNavIconButton('loose-nav-tab-nav-btn', 'Recargar', LOOSE_NAV_RELOAD_SVG, false,
        () => window.usualDesk.looseNavReload().catch(() => {})),
    };
    looseNavControls.append(
      looseNavControlButtons.back,
      looseNavControlButtons.forward,
      looseNavControlButtons.reload,
    );
    const host = looseNavControls.parentElement;
    let divider = host && host.querySelector(':scope > .loose-nav-controls-divider');
    if (!divider) {
      divider = document.createElement('div');
      divider.className = 'loose-nav-controls-divider';
      divider.setAttribute('aria-hidden', 'true');
    }
    if (looseNavControls.nextElementSibling !== divider) {
      looseNavControls.insertAdjacentElement('afterend', divider);
    }
  }
  const active = state.tabs.find((t) => t.isActive);
  looseNavControlButtons.back.disabled = !active?.canGoBack;
  looseNavControlButtons.forward.disabled = !active?.canGoForward;
  looseNavControlButtons.reload.disabled = !active;
}

const LOOSE_NAV_AUDIBLE_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/>' +
  '<path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
  '</svg>';
const LOOSE_NAV_MUTED_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/>' +
  '<path d="m15.5 9.5 5 5m0-5-5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
  '</svg>';

function appendLooseNavClose(el, label, onClose) {
  const closeEl = document.createElement('button');
  closeEl.type = 'button';
  closeEl.className = 'loose-nav-tab-close';
  closeEl.setAttribute('aria-label', label);
  closeEl.textContent = '\u00d7';
  closeEl.addEventListener('click', (ev) => {
    ev.stopPropagation();
    onClose();
  });
  el.appendChild(closeEl);
}

function looseNavProfileHue(partition) {
  let h = 0;
  for (const ch of String(partition || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

/** Ignora el editor de la URL para ver si el clic cae en una pestaña de atrás. */
function elementBehindUrlEditor(editor, x, y) {
  if (!editor) return null;
  const fields = editor.querySelectorAll('input, button');
  const prev = editor.style.pointerEvents;
  const prevFields = [];
  editor.style.pointerEvents = 'none';
  fields.forEach((el) => {
    prevFields.push(el.style.pointerEvents);
    el.style.pointerEvents = 'none';
  });
  const under = document.elementFromPoint(x, y);
  editor.style.pointerEvents = prev;
  fields.forEach((el, i) => {
    el.style.pointerEvents = prevFields[i];
  });
  return under;
}

/** Pone el cursor en la barra de dirección; `clear` la deja vacía para escribir de cero. */
function focusLooseNavOmnibox({ clear = false } = {}) {
  if (!looseNavOmniboxInput || !looseNavState.active) return;
  setSearchBarRevealed(true, { guard: true });
  if (clear) looseNavBlankAddress = true;
  looseNavOmniboxInput.focus();
  if (clear) looseNavOmniboxInput.value = '';
  else if (!looseNavBlankAddress) looseNavOmniboxInput.select();
}

/** Seed pendiente del buscador de la franja → omnibox (handoff tipo Arc). */
let stripSearchHandoff = null;
/** La lupa busca en Sin sesión / incógnito (no en el perfil del riel). */
let stripSearchPreferGuest = false;
/** La lupa del perfil principal tiene abierta la barra, y Enter va a ese perfil. */
let profileLupaOpen = false;
/** Mientras escribís tras el handoff: sin BrowserView (Google no roba el teclado). */
let stripComposeActive = false;
let stripComposeTimer = 0;
/** Rect del pill al iniciar el handoff (para FLIP de la omnibox). */
let stripMorphFromRect = null;

/** El buscador de arriba ya no es el incógnito: no toma el marco de esa sesión. */
function syncStripSearchGuestActive() {
  document.getElementById('strip-search')?.classList.remove('is-guest-active');
}

/** La pestaña activa es Sin sesión / incógnito. */
function looseNavActiveIsGuest() {
  if (!looseNavState.active) return true;
  const active = String(looseNavState.activePartition || '');
  if (!active) return true;
  return active === looseNavGuestPartition();
}

/** Partition de "Sin sesión" (incógnito) del riel. */
function looseNavGuestPartition() {
  const accounts = (looseNavState.accounts && looseNavState.accounts.accounts) || [];
  const guest = accounts.find((a) => a && (a.incognito || /browse-guest/.test(String(a.partition || ''))));
  if (guest && guest.partition) return String(guest.partition);
  const rail = document.getElementById('loose-nav-accounts');
  const btn = rail && rail.querySelector('.loose-nav-account[data-incognito="1"][data-partition]');
  if (btn && btn.dataset.partition) return String(btn.dataset.partition);
  const withGlyph = rail
    && [...rail.querySelectorAll('.loose-nav-account[data-partition]')].find(
      (el) => el.querySelector('.loose-nav-account-incognito')
    );
  return (withGlyph && withGlyph.dataset.partition) || 'persist:browse-guest';
}

/** La lupa siempre abre / busca en Sin sesión. */
function stripSearchRailPartition() {
  return looseNavGuestPartition();
}

/**
 * @param {boolean} on
 * @param {{ origin?: 'strip' | 'tab' }} [opts]
 *   strip / tab: origen del foco (compat); la omnibox ya está en la fila.
 */
function setStripCompose(on, { origin = 'strip' } = {}) {
  const next = on === true;
  const root = document.documentElement;
  if (origin === 'tab') root.dataset.urlSlide = 'up';
  else if (origin === 'strip') root.dataset.urlSlide = 'down';

  if (next === stripComposeActive) {
    if (next) window.usualDesk.setUrlPromptOpen?.(true);
    syncBarSproutAttr();
    return;
  }

  stripComposeActive = next;
  clearTimeout(stripComposeTimer);
  window.usualDesk.setUrlPromptOpen?.(next);

  if (next) {
    root.classList.add('is-strip-compose');
    syncBarSproutAttr();
    scheduleLooseNavViewportSync();
    stripComposeTimer = window.setTimeout(() => {
      if (document.activeElement === looseNavOmniboxInput) return;
      setStripCompose(false);
    }, 45000);
    return;
  }

  root.classList.remove('is-strip-compose');
  delete root.dataset.urlSlide;
  syncBarSproutAttr();
  scheduleLooseNavViewportSync();
}

/** Clic en la pestaña activa: enfoca la barra de dirección (siempre visible). */
function openUrlBarFromTab() {
  if (!looseNavState.active || !looseNavOmniboxInput) return;
  setStripCompose(true, { origin: 'tab' });
  looseNavBlankAddress = false;
  const shown = looseNavDisplayUrl(looseNavState);
  looseNavOmniboxInput.value = shown;
  focusLooseNavOmnibox({ clear: false });
  window.UsualDeskTabStripFit?.paintAddressFace(
    document.getElementById('loose-nav-omnibox-face'),
    shown
  );
}

/** Guarda dónde estaba el buscador de la franja antes de ocultarlo. */
function captureStripMorphFromRect() {
  const strip = document.getElementById('strip-search');
  const r = strip && strip.getBoundingClientRect();
  if (r && r.width >= 8 && r.height >= 8) {
    stripMorphFromRect = {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
    };
    return;
  }
  if (stripMorphFromRect) return;
  const chrome = document.getElementById('sidebar-chrome');
  const fb = chrome && chrome.getBoundingClientRect();
  if (!fb || fb.width < 8) return;
  stripMorphFromRect = {
    left: fb.left + 100,
    top: fb.top + 10,
    width: Math.min(260, fb.width * 0.32),
    height: 32,
  };
}

/**
 * FLIP: la omnibox aparece como si fuera el pill expandiéndose hacia abajo.
 * Anima el elemento real del chrome (no un ghost suelto que Electron tapaba).
 */
function playOmniboxFlipFromStrip() {
  const from = stripMorphFromRect;
  const el = looseNavOmnibox;
  if (!from || !el || !looseNavBar || looseNavBar.classList.contains('hidden')) return false;
  if (el.dataset.stripFlipping === '1') return true;

  stripMorphFromRect = null;
  el.dataset.stripFlipping = '1';
  el.classList.add('is-editing', 'is-strip-flipping');
  // Forzá layout del modo edición antes de medir el destino.
  void el.offsetWidth;

  // Layout final (omnibox ancha en modo edición).
  const to = el.getBoundingClientRect();
  if (to.width < 8 || to.height < 8) {
    el.dataset.stripFlipping = '';
    el.classList.remove('is-strip-flipping');
    return false;
  }

  const dx = from.left - to.left;
  const dy = from.top - to.top;
  const sx = from.width / Math.max(to.width, 1);
  const sy = from.height / Math.max(to.height, 1);

  const clearFlip = () => {
    el.dataset.stripFlipping = '';
    el.classList.remove('is-strip-flipping');
    el.style.transition = '';
    el.style.transform = '';
    el.style.transformOrigin = '';
    el.style.borderRadius = '';
    el.style.boxShadow = '';
  };

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    clearFlip();
    return true;
  }

  el.style.transformOrigin = '0 0';
  el.style.transition = 'none';
  el.style.borderRadius = '999px';
  el.style.boxShadow = '0 12px 36px rgba(15, 18, 28, 0.22)';
  el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;

  // Doble rAF para que el browser pinte el estado "invertido" antes de animar.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (!el.isConnected) {
        clearFlip();
        return;
      }
      el.style.transition = [
        'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)',
        'border-radius 420ms cubic-bezier(0.22, 1, 0.36, 1)',
        'box-shadow 420ms cubic-bezier(0.22, 1, 0.36, 1)',
      ].join(', ');
      el.style.transform = 'translate(0px, 0px) scale(1, 1)';
      el.style.borderRadius = '0px';
      el.style.boxShadow = 'none';

      const done = () => {
        el.removeEventListener('transitionend', done);
        clearFlip();
      };
      el.addEventListener('transitionend', done);
      window.setTimeout(done, 520);
    });
  });
  return true;
}

function syncStripMorphText() {
  /* no-op: el texto vive en la omnibox real */
}

function commitLooseNavOmniboxValue(val) {
  const value = String(val || '').trim();
  window.UsualDeskStripProfileSearch?.setOpen(false);
  if (!value) return;
  if (profileLupaOpen) {
    const partition = profileLupaPartition();
    endProfileLupaWaiting();
    setStripCompose(false);
    forgetLooseNavBlankAddress();
    if (looseNavOmniboxInput) looseNavOmniboxInput.blur();
    looseNavOmniboxGo(value, partition ? { partition } : undefined).catch(() => {});
    return;
  }
  if (!looseNavState.active) return;
  // Solo la lupa / la sesión incógnita fuerzan Sin sesión. Un perfil real no hereda eso.
  const guestSession = looseNavActiveIsGuest();
  const preferGuest = guestSession && (
    stripSearchPreferGuest
    || document.documentElement.dataset.barSprout === 'lupa'
  );
  const guestPartition = preferGuest ? looseNavGuestPartition() : '';
  stripSearchPreferGuest = false;
  setStripCompose(false);
  if (looseNavOmniboxInput) looseNavOmniboxInput.blur();
  looseNavOmniboxGo(value, guestPartition ? { partition: guestPartition } : undefined).catch(() => {});
}

/** Aplica el texto del strip a la omnibox cuando la navegación suelta ya está activa. */
function applyStripSearchHandoff() {
  const pending = stripSearchHandoff;
  if (!pending || !looseNavState.active || !looseNavOmniboxInput) return;
  stripSearchHandoff = null;
  const seed = String(pending.seed || '');
  const commit = pending.commit === true && !!seed;

  looseNavBlankAddress = true;
  const tabId = looseNavState.activeTabId ? String(looseNavState.activeTabId) : '';
  if (tabId) looseNavBlankTabId = tabId;

  setStripCompose(true, { origin: 'strip' });
  // Placeholder de la lupa = Sin sesión (no el mail del perfil activo).
  renderLooseNavOmnibox(looseNavState);
  // clear:false: el listener de focus ya no debe borrar el seed.
  if (!looseNavOmniboxInput.value) focusLooseNavOmnibox({ clear: true });
  else focusLooseNavOmnibox({ clear: false });

  if (seed) {
    looseNavOmniboxInput.value = seed;
    try {
      const len = seed.length;
      looseNavOmniboxInput.setSelectionRange(len, len);
    } catch {
      /* ignore */
    }
    refreshLooseNavSuggest(looseNavOmniboxInput, commitLooseNavOmniboxValue);
  } else {
    looseNavOmniboxInput.value = '';
  }
  looseNavOmniboxInput.focus();
  window.UsualDeskTabStripFit?.paintAddressFace(
    document.getElementById('loose-nav-omnibox-face'),
    seed
  );
  if (commit) commitLooseNavOmniboxValue(seed);
}

/**
 * El buscador de la franja no navega solo: abre la omnibox (única caja real).
 * `commit` true = Enter en el strip con texto (navega al llegar a la omnibox).
 * Siempre en Sin sesión / incógnito (la lupa no hereda el perfil del riel).
 */
function handoffStripSearchToOmnibox(seed = '', { commit = false } = {}) {
  const text = String(seed || '');
  setSearchBarRevealed(true, { guard: true });
  // Rect del icono de lupa para el slide.
  captureStripMorphFromRect();
  const stripBtn = document.getElementById('strip-search');
  if (stripBtn && document.activeElement === stripBtn) stripBtn.blur();

  stripSearchPreferGuest = true;
  stripSearchHandoff = { seed: text.trim(), commit: commit === true && !!text.trim() };
  setStripCompose(true, { origin: 'strip' });

  const partition = stripSearchRailPartition();
  const alreadyGuest = !!partition && looseNavOmniboxPartition() === partition;

  if (looseNavState.active && alreadyGuest) {
    requestAnimationFrame(() => applyStripSearchHandoff());
    return;
  }

  if (looseNavState.active && partition) {
    // Cambiá a Sin sesión para que el placeholder y Enter queden en esa lupa.
    Promise.resolve(window.usualDesk.looseNavUseAccount?.({ partition }))
      .catch(() => {})
      .finally(() => {
        requestAnimationFrame(() => applyStripSearchHandoff());
      });
    return;
  }

  looseNavBlankAddress = true;
  looseNavBlankTabId = '';
  window.usualDesk.looseNavNewTab('', partition ? { partition } : undefined).catch(() => {
    stripSearchHandoff = null;
    stripSearchPreferGuest = false;
    setStripCompose(false);
    forgetLooseNavBlankAddress();
  });
}

window.__dockHandoffStripSearch = handoffStripSearchToOmnibox;

/** El + abre la barra. Con la barra abierta el mismo botón es la cruz y la cierra. */
function revealNavBarWithTabs() {
  const open = !!(
    looseNavBar
    && !looseNavBar.classList.contains('hidden')
    && looseNavBar.classList.contains('is-search-revealed')
  );
  if (open) {
    endProfileLupaWaiting();
    forgetLooseNavBlankAddress();
    navBarUserClosed = true;
    setSearchBarRevealed(false);
    if (looseNavState && Array.isArray(looseNavState.tabs)) renderLooseNavTabs(looseNavState);
    return;
  }
  navBarUserClosed = false;
  if (looseNavBar) looseNavBar.classList.add('is-tabs-forced');
  setSearchBarRevealed(true, { guard: true });
  if (looseNavState && Array.isArray(looseNavState.tabs)) renderLooseNavTabs(looseNavState);
  if (!looseNavState.active) {
    Promise.resolve(window.usualDesk.looseNavOpen?.()).catch(() => {});
  }
  requestAnimationFrame(() => focusOmniboxFromHotkey());
}

window.__dockRevealNavBar = revealNavBarWithTabs;

/** Como Chrome: el "+" abre la pestaña y lleva a la barra de dirección para escribir ahí. */
function openLooseNavBlankTab() {
  if (!looseNavState.active) return;
  if (profileLupaOpen) {
    endProfileLupaWaiting();
    forgetLooseNavBlankAddress();
  }
  setSearchBarRevealed(true, { guard: true });
  looseNavBlankAddress = true;
  looseNavBlankTabId = '';
  setStripCompose(true, { origin: 'strip' });
  focusLooseNavOmnibox({ clear: true });
  window.usualDesk.looseNavNewTab('', { partition: looseNavOmniboxPartition() }).catch(() => {
    setStripCompose(false);
    forgetLooseNavBlankAddress();
  });
}

/** Sesión vacía (incógnito u otro perfil sin pestañas): el cursor ya queda en la barra, vacía. */
function focusFreshAddress() {
  if (!looseNavOmniboxInput || !looseNavState.active) return;
  const url = String(looseNavState.activeUrl || '');
  if (url && !isLooseNavStartPage(url) && !looseNavAddressOnly(looseNavState)) return;
  setSearchBarRevealed(true, { guard: true });
  const field = looseNavOmniboxInput;
  const rawTyped = field.value.trim();
  const typed = isLooseNavStartPage(rawTyped) ? '' : rawTyped;
  // Handoff / compose: no borrar lo que el usuario ya tipeó en la omnibox.
  if (stripSearchHandoff) return;
  if (stripComposeActive && typed) {
    focusLooseNavOmnibox({ clear: false });
    return;
  }
  if (document.activeElement === field && typed) return;
  looseNavBlankAddress = true;
  const tabId = looseNavState.activeTabId ? String(looseNavState.activeTabId) : '';
  if (tabId) looseNavBlankTabId = tabId;
  setStripCompose(true, { origin: 'strip' });
  focusLooseNavOmnibox({ clear: !typed });
  if (!typed) {
    window.UsualDeskTabStripFit?.paintAddressFace(
      document.getElementById('loose-nav-omnibox-face'),
      ''
    );
  }
}

function looseNavTabsRowVisible(state) {
  if (!state || !state.active) return false;
  if (looseNavAddressOnly(state)) return false;
  const root = document.documentElement;
  if (stripComposeActive && root.dataset.urlSlide === 'down') return false;
  return true;
}

/** Toggle sin pestañas del perfil: la primera es el acceso que está abierto (WhatsApp, etc.). */
function paintActiveShortcutAsTab() {
  if (!looseNavTabsStrip || !shortcutsContainer) return;
  const card = shortcutsContainer.querySelector('.shortcut-card.is-active[data-shortcut-id]');
  if (!card) return;
  const shortcut = shortcuts.find((item) => item && item.id === card.dataset.shortcutId && item.type === 'web');
  if (!shortcut) return;
  const el = document.createElement('div');
  el.className = 'loose-nav-tab is-active';
  el.setAttribute('role', 'tab');
  el.setAttribute('aria-selected', 'true');
  const tip = shortcut.name || shortcut.url || 'Pestaña';
  el.setAttribute('data-tooltip', tip);
  el.setAttribute('data-tooltip-placement', 'bottom');
  const icon = String(shortcut.icon || '');
  if (/^(https?:|data:|file:)/i.test(icon)) {
    const img = document.createElement('img');
    img.className = 'loose-nav-tab-fav';
    img.src = icon;
    img.alt = '';
    img.addEventListener('error', () => img.replaceWith(faviconFallbackEl(tip)));
    el.appendChild(img);
  } else {
    el.appendChild(faviconFallbackEl(tip));
  }
  const titleEl = document.createElement('span');
  titleEl.className = 'loose-nav-tab-title';
  titleEl.textContent = tip;
  el.appendChild(titleEl);
  el.addEventListener('click', () => {
    const key = webShortcutMapKey(shortcut);
    if (!key || !window.usualDesk.focusWebWindowByMapKey) return;
    window.usualDesk.focusWebWindowByMapKey(key).catch(() => {});
  });
  looseNavTabsStrip.appendChild(el);
}

function renderLooseNavTabs(state) {
  if (!looseNavTabsStrip) return;
  renderLooseNavControls(state);

  looseNavTabsStrip.innerHTML = '';

  if (state && state.pendingTabSlide) looseNavPendingTabSlide = true;
  const sessionTabs = state.tabs.filter((t) => !state.activePartition || t.partition === state.activePartition);
  const nextIds = new Set(sessionTabs.map((t) => t.id));
  // Si Enter abrió la primera pestaña, no precargar el set o no habría slide.
  if (looseNavKnownTabIds == null) {
    looseNavKnownTabIds = looseNavPendingTabSlide ? new Set() : new Set(nextIds);
  }
  const tabsVisible = looseNavTabsRowVisible(state);
  let slidNewTab = false;
  for (const tab of sessionTabs) {
    const el = document.createElement('div');
    el.className = 'loose-nav-tab';
    el.setAttribute('role', 'tab');
    el.dataset.tabId = tab.id;
    el.setAttribute('aria-selected', tab.isActive ? 'true' : 'false');
    if (tab.isActive) el.classList.add('is-active');
    if (tab.loading) el.classList.add('is-loading');
    /* No consumir el slide mientras la fila sigue oculta (address-only / compose). */
    if (
      tabsVisible
      && looseNavPendingTabSlide
      && !slidNewTab
      && !looseNavKnownTabIds.has(tab.id)
      && !looseNavKnownTabIds.has(String(tab.id))
    ) {
      el.classList.add('is-sliding-in');
      slidNewTab = true;
      looseNavPendingTabSlide = false;
      el.addEventListener('animationend', () => el.classList.remove('is-sliding-in'), { once: true });
    }
    const tabTip = tab.title || tab.url || 'Pestaña';
    el.setAttribute(
      'data-tooltip',
      tab.isDefaultProfile ? tabTip : `${tabTip} · Perfil: ${tab.profileLabel || ''}`
    );
    if (tab.loading) {
      const spin = document.createElement('span');
      spin.className = 'loose-nav-tab-fav is-loading';
      spin.setAttribute('aria-hidden', 'true');
      el.appendChild(spin);
    } else if (tab.favicon && /^(https?:|data:)/i.test(tab.favicon)) {
      const img = document.createElement('img');
      img.className = 'loose-nav-tab-fav';
      img.src = tab.favicon;
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', () => {
        img.replaceWith(faviconFallbackEl(tab.title || tab.url));
      });
      el.appendChild(img);
    } else {
      el.appendChild(faviconFallbackEl(tab.title || tab.url));
    }

    if (tab.pinned) {
      el.classList.add('is-pinned');
    } else {
      const titleEl = document.createElement('span');
      titleEl.className = 'loose-nav-tab-title';
      titleEl.textContent = tab.title || tab.url || 'Pestaña';
      el.appendChild(titleEl);
    }

    if (tab.audible || tab.muted) {
      const audio = document.createElement('button');
      audio.type = 'button';
      audio.className = 'loose-nav-tab-audio';
      const audioLabel = tab.muted ? 'Activar sonido del sitio' : 'Silenciar sitio';
      audio.setAttribute('aria-label', audioLabel);
      audio.setAttribute('data-tooltip', audioLabel);
      audio.setAttribute('data-tooltip-placement', 'bottom');
      audio.innerHTML = tab.muted ? LOOSE_NAV_MUTED_SVG : LOOSE_NAV_AUDIBLE_SVG;
      audio.addEventListener('click', (ev) => {
        ev.stopPropagation();
        window.usualDesk.looseNavToggleMute(tab.id).catch(() => {});
      });
      el.appendChild(audio);
    }

    if (!tab.pinned) {
      appendLooseNavClose(el, 'Cerrar pestaña', () => {
        window.UsualDeskTabStripFit?.holdTabWidths?.(looseNavTabsStrip);
        window.usualDesk.looseNavCloseTab(tab.id).catch(() => {});
      });
    }

    el.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      window.usualDesk.looseNavOpenTabMenu(tab.id, ev.clientX, ev.clientY).catch(() => {});
    });

    el.addEventListener('click', () => {
      if (tab.isActive) {
        openUrlBarFromTab();
        return;
      }
      window.usualDesk.looseNavSelectTab(tab.id).catch(() => {});
    });
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        window.UsualDeskTabStripFit?.holdTabWidths?.(looseNavTabsStrip);
        window.usualDesk.looseNavCloseTab(tab.id).catch(() => {});
      }
    });

    looseNavTabsStrip.appendChild(el);
  }

  if (sessionTabs.length === 0 && looseNavBar && looseNavBar.classList.contains('is-tabs-forced')) {
    paintActiveShortcutAsTab();
  }

  if (tabsVisible) {
    looseNavKnownTabIds = nextIds;
    if (!slidNewTab) looseNavPendingTabSlide = false;
  } else if (!looseNavPendingTabSlide) {
    /* Fila oculta: no re-sincronizar known si hay slide pendiente (evitar perder el target). */
    looseNavKnownTabIds = nextIds;
  }

  const fit = window.UsualDeskTabStripFit;
  if (fit) {
    fit.watchTabStrip(looseNavTabsStrip, '.loose-nav-tab');
    fit.fitTabStrip(looseNavTabsStrip, '.loose-nav-tab');
  }
}

let looseNavAccountBusy = '';
let looseNavAccountsSig = '';
/** Modo edición del riel de perfiles: se reordenan arrastrando y un clic abre su editor. */
let looseNavProfilesEditMode = false;
/** @type {{ el: HTMLElement, pointerId: number, startX: number, active: boolean } | null} */
let looseNavProfileDrag = null;
/** Ignora el click que dispara el navegador al soltar un perfil arrastrado. */
let looseNavProfileDragSuppressClicksUntil = 0;
let looseNavAccountsRenderPending = false;
function setLooseNavProfilesEditMode(on) {
  const next = on === true;
  if (looseNavProfilesEditMode === next) return;
  looseNavProfilesEditMode = next;
  looseNavAccountsRail?.classList.toggle('is-editing', next);
  document.documentElement.setAttribute('data-profiles-edit', next ? 'on' : 'off');
  // Mientras se editan los perfiles, tapar la página embebida si está abierta.
  if (looseNavState.active || !next) {
    window.usualDesk.setUrlPromptOpen?.(next)?.catch?.(() => {});
  }
  renderLooseNavAccounts(looseNavState);
}

function looseNavReorderableProfiles() {
  return looseNavAccountsRail
    ? [...looseNavAccountsRail.querySelectorAll('.loose-nav-account[data-partition]')]
    : [];
}

function moveLooseNavProfileToPointer(btn, x) {
  const others = looseNavReorderableProfiles().filter((el) => el !== btn);
  const next = others.find((el) => {
    const r = el.getBoundingClientRect();
    return x < r.left + r.width / 2;
  });
  if (next) {
    if (btn.nextElementSibling !== next) looseNavAccountsRail.insertBefore(btn, next);
    return;
  }
  const last = others[others.length - 1];
  if (last && last.nextElementSibling !== btn) last.after(btn);
}

function bindLooseNavProfileReorder(btn) {
  btn.addEventListener('pointerdown', (ev) => {
    if (!looseNavProfilesEditMode || ev.button !== 0 || looseNavProfileDrag) return;
    const drag = { el: btn, pointerId: ev.pointerId, startX: ev.clientX, active: false };
    looseNavProfileDrag = drag;
    const onMove = (e) => {
      if (e.pointerId !== drag.pointerId) return;
      if (!drag.active) {
        if (Math.abs(e.clientX - drag.startX) < 5) return;
        drag.active = true;
        btn.classList.add('is-dragging');
        document.documentElement.classList.add('is-shortcut-reordering');
      }
      if (e.cancelable) e.preventDefault();
      moveLooseNavProfileToPointer(btn, e.clientX);
    };
    const finish = (e) => {
      if (e && e.pointerId != null && e.pointerId !== drag.pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', finish);
      btn.classList.remove('is-dragging');
      document.documentElement.classList.remove('is-shortcut-reordering');
      looseNavProfileDrag = null;
      if (drag.active) {
        looseNavProfileDragSuppressClicksUntil = Date.now() + 500;
        const order = looseNavReorderableProfiles().map((el) => el.dataset.partition);
        window.usualDesk.looseNavReorderProfiles?.(order).catch(() => {});
      }
      if (looseNavAccountsRenderPending) {
        looseNavAccountsRenderPending = false;
        renderLooseNavAccounts(looseNavState);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', finish);
  });
}

const LOOSE_NAV_INCOGNITO_SVG =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M6.5 10.5 8 5.6a1 1 0 0 1 1.3-.66L12 6l2.7-1.06a1 1 0 0 1 1.3.66l1.5 4.9z" fill="currentColor"/>' +
  '<path d="M3.5 11h17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
  '<circle cx="7.5" cy="16" r="2.6" stroke="currentColor" stroke-width="1.8"/>' +
  '<circle cx="16.5" cy="16" r="2.6" stroke="currentColor" stroke-width="1.8"/>' +
  '<path d="M10.1 16c1.2-.7 2.6-.7 3.8 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
  '</svg>';
/** Corre una acción del riel con la cuenta marcada como ocupada hasta que termine. */
async function runLooseNavAccountAction(key, el, action) {
  if (looseNavAccountBusy) return;
  looseNavAccountBusy = key;
  el.classList.add('is-busy');
  try {
    await action();
  } catch {
    /* el main muestra el error si no pudo traer la cuenta */
  } finally {
    looseNavAccountBusy = '';
    renderLooseNavAccounts(looseNavState);
  }
}

/** Foto, inicial o antifaz de un perfil: el mismo dibujo en el riel y en su editor. */
function looseNavProfileAvatarNode({ label, avatar, seed, incognito }) {
  if (incognito) {
    const glyph = document.createElement('span');
    glyph.className = 'loose-nav-account-incognito';
    glyph.innerHTML = LOOSE_NAV_INCOGNITO_SVG;
    return glyph;
  }
  if (avatar && avatar.startsWith('data:image/')) {
    const img = document.createElement('img');
    img.src = avatar;
    img.alt = '';
    return img;
  }
  const letter = document.createElement('span');
  letter.className = 'loose-nav-account-letter';
  letter.textContent = (label || '?').trim().charAt(0).toUpperCase() || '?';
  letter.style.setProperty('--loose-nav-profile-hue', String(looseNavProfileHue(seed)));
  return letter;
}

function looseNavAccountButton(profile) {
  const { key, label, active, isDefault, partition, onClick, onSetDefault } = profile;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'loose-nav-account';
  if (partition) btn.dataset.partition = partition;
  if (profile.incognito) btn.dataset.incognito = '1';
  const tooltip = looseNavProfilesEditMode
    ? `${label} · clic para editarlo${partition ? ' · arrastrá para moverlo' : ''}`
    : profile.tooltip;
  btn.title = tooltip;
  btn.setAttribute('aria-label', tooltip);
  btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  if (active) btn.classList.add('is-active');
  if (isDefault) btn.classList.add('is-default');
  if (looseNavAccountBusy === key) btn.classList.add('is-busy');
  btn.appendChild(looseNavProfileAvatarNode(profile));
  if (looseNavProfilesEditMode && partition) bindLooseNavProfileReorder(btn);
  // pointerdown: el clic se pierde si la vista nativa se mueve antes del mouseup.
  btn.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || looseNavProfilesEditMode) return;
    ev.stopPropagation();
    document.querySelectorAll('.loose-nav-account.is-active').forEach((el) => {
      if (el !== btn) el.classList.remove('is-active');
    });
    btn.classList.add('is-active');
    runLooseNavAccountAction(key, btn, onClick);
  });
  btn.addEventListener('click', () => {
    if (!looseNavProfilesEditMode) return;
    if (Date.now() < looseNavProfileDragSuppressClicksUntil) return;
    // En modo edición el clic abre el editor del perfil: ahí se cambia o se quita.
    openProfileEditor(profile);
  });
  if (onSetDefault) {
    btn.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if (isDefault || looseNavProfilesEditMode) return;
      runLooseNavAccountAction(key, btn, onSetDefault);
    });
  }
  return btn;
}

/**
 * Riel de perfiles siempre visible a la izquierda de los accesos: tocar uno
 * abre (o cambia a) esa sesión con sus pestañas debajo. Clic derecho la deja
 * como predeterminada de las pestañas nuevas.
 */
function activateLooseNavAccount(payload) {
  const partition = payload && typeof payload.partition === 'string' ? payload.partition : '';
  const stayingGuest = !!partition && partition === looseNavGuestPartition();
  // Primero el cambio de sesión: si la lupa se cierra antes, el main vuelve a
  // pegar la pestaña del perfil anterior y se ve un cuadro de esa página.
  const switched = window.usualDesk.looseNavUseAccount?.(payload);
  if (!stayingGuest) {
    // Salir de la lupa: el marco y el próximo Enter van a este perfil, no a incógnito.
    stripSearchPreferGuest = false;
    stripSearchHandoff = null;
    document.getElementById('strip-search')?.classList.remove('is-guest-active');
    if (stripComposeActive && document.documentElement.dataset.urlSlide === 'down') {
      setStripCompose(false);
    }
    syncBarSproutAttr();
  }
  return switched;
}

function renderLooseNavAccounts(state) {
  if (!looseNavAccountsRail) return;
  syncStripSearchGuestActive(state);
  const accounts = (state.accounts && state.accounts.accounts) || [];
  const chrome = (state.accounts && state.accounts.chrome) || [];
  const counts = state.tabCounts || {};
  const defaultPartition = (state.defaultProfile && state.defaultProfile.partition) || '';
  const navActive = !!state.active;
  if (looseNavProfileDrag) {
    looseNavAccountsRenderPending = true;
    return;
  }
  const sig = JSON.stringify([
    navActive,
    navActive ? state.activePartition : '',
    defaultPartition,
    looseNavAccountBusy,
    looseNavProfilesEditMode,
    state.profileOrder || [],
    state.railShown || null,
    counts,
    accounts,
    chrome,
  ]);
  if (sig === looseNavAccountsSig) return;
  looseNavAccountsSig = sig;
  window.UsualDeskProfileRail?.close();
  looseNavAccountsRail.innerHTML = '';

  const railItems = [];
  const remember = (opts) => {
    railItems.push({
      key: opts.key,
      active: !!opts.active,
      isDefault: !!opts.isDefault,
      partition: typeof opts.partition === 'string' ? opts.partition : '',
      label: opts.label,
      detail: opts.detail,
      icon: typeof opts.avatar === 'string' && opts.avatar.startsWith('data:image/') ? opts.avatar : '',
      renderAvatar: () => looseNavProfileAvatarNode(opts),
      onSelect: () => runLooseNavAccountAction(opts.key, document.createElement('span'), opts.onClick),
      mount: () => looseNavAccountButton(opts),
    });
  };

  const railAccounts = [
    ...accounts.filter((a) => !a.incognito),
    ...accounts.filter((a) => a.incognito),
  ];
  for (const a of railAccounts) {
    const display = a.name || a.email || a.label;
    const who = a.incognito
      ? 'Sin sesión'
      : (a.name && a.email ? `${a.name} (${a.email})` : display);
    const count = counts[a.partition] || 0;
    const tabsLabel = count === 1 ? '1 pestaña' : `${count} pestañas`;
    const isDefault = a.partition === defaultPartition;
    remember({
      key: a.partition,
      label: a.incognito ? 'Sin sesión' : (a.name || a.email),
      detail: [a.incognito ? 'Incógnito' : a.name ? a.email : '', tabsLabel].filter(Boolean).join(' · '),
      tooltip: `${who} · ${tabsLabel} · ${isDefault ? 'perfil principal' : 'clic derecho: dejar como principal'}`,
      avatar: a.avatar,
      seed: a.email || a.partition,
      incognito: !!a.incognito,
      active: navActive && a.partition === state.activePartition,
      isDefault,
      partition: a.partition,
      onClick: () => activateLooseNavAccount({ partition: a.partition }),
      onSetDefault: () => window.usualDesk.looseNavSetDefaultProfile({ partition: a.partition }),
      onRemove: a.incognito ? null : () => window.usualDesk.looseNavRemoveProfile({ partition: a.partition }),
    });
  }
  for (const c of chrome) {
    const who = c.email || c.name;
    remember({
      key: `chrome:${c.directory}`,
      label: c.email || c.name,
      detail: 'Perfil de Chrome · se trae a inplaize la primera vez que lo usás',
      fromChrome: true,
      tooltip: `${who} · traer desde Chrome · clic derecho: dejar como principal`,
      avatar: c.avatar,
      seed: c.email || c.name,
      active: false,
      onClick: () => activateLooseNavAccount({ chromeDirectory: c.directory }),
      onSetDefault: () => window.usualDesk.looseNavSetDefaultProfile({ chromeDirectory: c.directory }),
      onRemove: () => window.usualDesk.looseNavRemoveProfile({ chromeDirectory: c.directory }),
    });
  }

  const sorted = window.UsualDeskProfileRail?.sortByOrder(railItems, state.profileOrder) || railItems;
  const editing = looseNavProfilesEditMode;
  const primary = sorted.find((item) => item.isDefault) || sorted[0] || null;
  const rest = primary && !editing ? sorted.filter((item) => item !== primary) : sorted;
  window.UsualDeskStripProfileSearch?.sync({
    profile: editing ? null : primary,
    mountAvatar: primary && !editing ? () => primary.mount() : null,
    onSubmit: (value) => quickSearchInProfile(value, primary && primary.partition),
    editing,
  });
  window.UsualDeskProfileRail?.adoptShown(state.railShown);
  const split = window.UsualDeskProfileRail
    ? window.UsualDeskProfileRail.pickVisible(rest, editing, editing ? undefined : 2)
    : { visible: rest, overflow: [] };
  for (const item of split.visible) looseNavAccountsRail.appendChild(item.mount());
  // Menú de tres puntos: gestionar tilde / riel aunque no haya overflow.
  if (window.UsualDeskProfileRail && sorted.length > 1) {
    window.UsualDeskProfileRail.mountMore(
      looseNavAccountsRail,
      window.UsualDeskProfileRail.menuFromRail(sorted, split),
    );
  }
}

function profileLupaPartition() {
  const fromStrip = window.UsualDeskStripProfileSearch?.partition?.() || '';
  if (fromStrip) return fromStrip;
  const fallback = looseNavState.defaultProfile && looseNavState.defaultProfile.partition;
  return typeof fallback === 'string' ? fallback.trim() : '';
}

function profileLupaLabel() {
  return window.UsualDeskStripProfileSearch?.label?.() || 'el perfil principal';
}

/** Suelta la lupa sin cerrar la barra: la búsqueda ya se mandó, o el + tomó la fila. */
function endProfileLupaWaiting() {
  profileLupaOpen = false;
  delete document.documentElement.dataset.profileLupa;
  window.UsualDeskStripProfileSearch?.setOpen(false);
  stripSearchPreferGuest = false;
}

/** Cierra el buscador que abrió la lupa. Si ya hay pestañas, la fila de la URL se queda. */
function closeProfileLupa() {
  if (!profileLupaOpen) return;
  const idle = !looseNavHasOpenTabs(looseNavState);
  endProfileLupaWaiting();
  setStripCompose(false);
  forgetLooseNavBlankAddress();
  if (looseNavOmniboxInput && document.activeElement === looseNavOmniboxInput) {
    looseNavOmniboxInput.blur();
  }
  if (looseNavOmniboxInput) renderLooseNavOmnibox(looseNavState);
  if (idle) {
    navBarUserClosed = true;
    setSearchBarRevealed(false);
  }
}

/** Abre la misma barra de dirección, vacía, atada al perfil principal. */
function openProfileLupa() {
  profileLupaOpen = true;
  document.documentElement.dataset.profileLupa = 'on';
  window.UsualDeskStripProfileSearch?.setOpen(true);
  stripSearchPreferGuest = false;
  stripSearchHandoff = null;
  looseNavBlankAddress = true;
  navBarUserClosed = false;
  if (looseNavBar) looseNavBar.classList.remove('is-tabs-forced');
  if (looseNavOmniboxInput) looseNavOmniboxInput.value = '';
  setStripCompose(true, { origin: 'strip' });
  setSearchBarRevealed(true, { guard: true });
  requestAnimationFrame(() => {
    if (!profileLupaOpen || !looseNavOmniboxInput) return;
    looseNavOmniboxInput.value = '';
    looseNavOmniboxInput.placeholder = `Buscar con ${profileLupaLabel()}`;
    looseNavOmniboxInput.focus();
    window.UsualDeskTabStripFit?.paintAddressFace(
      document.getElementById('loose-nav-omnibox-face'),
      ''
    );
  });
}

window.__dockToggleProfileSearch = () => {
  if (profileLupaOpen) closeProfileLupa();
  else openProfileLupa();
};

window.__dockCloseProfileSearch = () => {
  closeProfileLupa();
};

/** Enter en el buscador del perfil principal: abre la barra y busca en esa sesión. */
function quickSearchInProfile(value, partition) {
  const text = String(value || '').trim();
  endProfileLupaWaiting();
  document.querySelector('#strip-profile-search .loose-nav-account')?.classList.add('is-active');
  if (!text) return;
  const forced = typeof partition === 'string' ? partition.trim() : '';
  if (!forced || forced !== looseNavGuestPartition()) {
    stripSearchPreferGuest = false;
    stripSearchHandoff = null;
  }
  navBarUserClosed = false;
  if (looseNavBar) looseNavBar.classList.add('is-tabs-forced');
  setSearchBarRevealed(true, { guard: true });
  Promise.resolve(looseNavOmniboxGo(text, forced ? { partition: forced } : undefined)).catch(() => {});
}

window.__dockRefreshProfileRail = () => {
  looseNavAccountsSig = '';
  renderLooseNavAccounts(looseNavState);
};

/** Nodo con clase y texto para los paneles de perfil del modal. */
function profilePanelNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  if (tag === 'button') node.type = 'button';
  return node;
}

let profilePanelBusy = false;

/** Corre una acción del panel de perfil con sus botones bloqueados hasta que termine. */
async function runProfilePanelAction(action) {
  if (profilePanelBusy || !profilePanel) return undefined;
  profilePanelBusy = true;
  profilePanel.classList.add('is-busy');
  try {
    return await action();
  } catch (err) {
    console.error('profile-panel', err);
    return undefined;
  } finally {
    profilePanelBusy = false;
    profilePanel.classList.remove('is-busy');
  }
}

function showProfilePanel(title, opts) {
  editingId = null;
  modalTitle.textContent = title;
  setModalView('profile', opts);
  showShortcutFormShell();
  lastPassthroughIgnore = null;
  syncPointerPassthrough(lastPointer.x, lastPointer.y);
}

/**
 * Editor de un perfil del riel (clic sobre él en modo edición): dejarlo como
 * predeterminado de las pestañas nuevas o quitarlo.
 * @param {object} profile el mismo objeto con el que se dibuja el perfil en el riel
 */
function openProfileEditor(profile) {
  if (!profilePanel) return;
  showProfilePanel('Editar perfil');
  renderProfileEditor(profile);
}

function renderProfileEditor(profile) {
  const head = profilePanelNode('div', 'profile-panel-head');
  const avatar = profilePanelNode('span', 'profile-panel-avatar');
  avatar.appendChild(looseNavProfileAvatarNode(profile));
  const who = profilePanelNode('div', 'profile-panel-who');
  who.append(
    profilePanelNode('div', 'profile-panel-name', profile.label),
    profilePanelNode('div', 'profile-panel-detail', profile.detail),
  );
  head.append(avatar, who);

  const defaultRow = profilePanelNode('div', 'profile-panel-row');
  const defaultText = profilePanelNode('div', 'profile-panel-row-text');
  defaultText.append(
    profilePanelNode('div', 'type-field-label', 'Pestañas nuevas'),
    profilePanelNode(
      'p',
      'profile-panel-help',
      profile.isDefault
        ? 'Es el perfil principal: la lupa de arriba y las pestañas nuevas usan esta sesión.'
        : 'La lupa de arriba y las pestañas nuevas usan el perfil principal.',
    ),
  );
  defaultRow.appendChild(defaultText);
  if (!profile.isDefault && profile.onSetDefault) {
    const setDefault = profilePanelNode('button', 'btn-secondary', 'Usar como principal');
    setDefault.addEventListener('click', async () => {
      const ok = await runProfilePanelAction(profile.onSetDefault);
      if (profilePanel.hidden) return;
      // Uno de Chrome se trae al usarlo y pasa a ser otro perfil del riel: el editor ya no lo describe.
      if (profile.fromChrome) closeModal();
      else if (ok) renderProfileEditor({ ...profile, isDefault: true });
    });
    defaultRow.appendChild(setDefault);
  }

  const actions = profilePanelNode('div', 'form-actions');
  if (profile.onRemove) {
    const remove = profilePanelNode('button', 'btn-danger', 'Quitar perfil');
    remove.addEventListener('click', async () => {
      const removed = await runProfilePanelAction(profile.onRemove);
      if (removed && !profilePanel.hidden) closeModal();
    });
    actions.appendChild(remove);
  }
  const close = profilePanelNode('button', 'btn-secondary', 'Cerrar');
  close.addEventListener('click', closeModal);
  actions.appendChild(close);

  profilePanel.replaceChildren(head, defaultRow, actions);
}

/**
 * Alta de perfil desde el "+": iniciar sesión con otra cuenta de Google o
 * volver a mostrar un perfil que se había quitado del riel.
 */
async function openAddProfilePanel() {
  if (!profilePanel) return;
  showProfilePanel('Agregar perfil', { back: true });
  let options = null;
  try {
    options = await window.usualDesk.looseNavAddProfileOptions();
  } catch (err) {
    console.error('add-profile-options', err);
  }
  // Mientras llegaba la respuesta se pudo cerrar el modal o volver a elegir.
  if (profilePanel.hidden) return;
  renderAddProfilePanel(options || {});
}

/** @param {{ hidden?: Array<{ partition: string, label: string }>, hiddenChrome?: Array<{ directory: string, label: string }> }} options */
function renderAddProfilePanel(options) {
  const google = profilePanelNode('button', 'create-kind-option');
  const googleText = profilePanelNode('span', 'create-kind-text');
  googleText.append(
    profilePanelNode('span', 'create-kind-title', 'Iniciar sesión con otra cuenta de Google'),
    profilePanelNode(
      'span',
      'create-kind-desc',
      'Se abre una pestaña para iniciar sesión; al entrar, la cuenta queda como perfil en la franja.',
    ),
  );
  google.appendChild(googleText);
  google.addEventListener('click', () => {
    // La página de inicio de sesión se ve en la navegación: se sale del modo edición para mostrarla.
    leaveStripEditMode();
    window.usualDesk.looseNavAddProfile({ google: true }).catch((err) => console.error('add-profile', err));
  });
  const nodes = [google];

  const hidden = Array.isArray(options.hidden) ? options.hidden : [];
  const hiddenChrome = Array.isArray(options.hiddenChrome) ? options.hiddenChrome : [];
  if (hidden.length || hiddenChrome.length) {
    const group = profilePanelNode('div', 'profile-panel-restore');
    group.appendChild(profilePanelNode('div', 'type-field-label', 'Volver a mostrar'));
    for (const h of hidden) {
      const item = profilePanelNode('button', 'profile-panel-restore-item', h.label);
      item.addEventListener('click', async () => {
        const ok = await runProfilePanelAction(() => window.usualDesk.looseNavAddProfile({ partition: h.partition }));
        if (ok && !profilePanel.hidden) closeModal();
      });
      group.appendChild(item);
    }
    for (const c of hiddenChrome) {
      const item = profilePanelNode('button', 'profile-panel-restore-item', c.label);
      item.appendChild(profilePanelNode('span', 'profile-panel-restore-hint', 'traer desde Chrome'));
      item.addEventListener('click', () => {
        // Se trae desde Chrome y se abre su sesión: igual que con una cuenta nueva.
        leaveStripEditMode();
        window.usualDesk
          .looseNavAddProfile({ chromeDirectory: c.directory })
          .catch((err) => console.error('add-profile', err));
      });
      group.appendChild(item);
    }
    nodes.push(group);
  }

  const actions = profilePanelNode('div', 'form-actions');
  const cancel = profilePanelNode('button', 'btn-secondary', 'Cancelar');
  cancel.addEventListener('click', closeModal);
  actions.appendChild(cancel);
  nodes.push(actions);

  profilePanel.replaceChildren(...nodes);
}

/**
 * El "+" abre Google de fondo, pero la barra tiene que quedar vacía para
 * escribir el enlace. Sigue vacía mientras esa pestaña no salga del inicio.
 */
let looseNavBlankAddress = false;
let looseNavBlankTabId = '';

function isLooseNavStartPage(url) {
  const value = String(url || '').trim();
  if (!value || /^about:/i.test(value)) return true;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (!/^google\.[a-z]{2,}(?:\.[a-z]{2})?$/.test(host)) return false;
  const path = parsed.pathname.replace(/\/+$/, '');
  if (path && path.toLowerCase() !== '/webhp') return false;
  return !parsed.searchParams.has('q');
}

/** Pestañas de la sesión activa (perfil). */
function looseNavSessionTabs(state) {
  const tabs = (state && Array.isArray(state.tabs)) ? state.tabs : [];
  const partition = state && state.activePartition ? state.activePartition : '';
  if (!partition) return tabs;
  return tabs.filter((t) => t.partition === partition);
}

/**
 * Perfil sin ventanas “reales”: solo páginas de inicio.
 * Ahí se muestra solo el buscador a 100%; la pestaña aparece al Enter.
 * Buscar en incógnito no cuenta: si ya hay pestañas, siguen visibles.
 */
function looseNavAddressOnly(state) {
  if (!state || !state.active) return false;
  const sessionTabs = looseNavSessionTabs(state);
  if (!sessionTabs.length) return true;
  return sessionTabs.every((t) => isLooseNavStartPage(t.url));
}

function syncLooseNavAddressOnly(state) {
  const root = document.documentElement;
  const next = looseNavAddressOnly(state);
  const prev = root.dataset.addressOnly === 'on';
  root.dataset.addressOnly = next ? 'on' : 'off';
  if (next && !prev && state && state.active) {
    looseNavBlankAddress = true;
    if (looseNavBar && looseNavBar.classList.contains('is-search-revealed')) {
      requestAnimationFrame(() => focusFreshAddress());
    }
  }
}

function forgetLooseNavBlankAddress() {
  looseNavBlankAddress = false;
  looseNavBlankTabId = '';
}

function noteLooseNavBlankTab(state, previousTabId) {
  if (!looseNavBlankAddress) return;
  const tabId = state && state.activeTabId ? String(state.activeTabId) : '';
  const url = String((state && state.activeUrl) || '');
  if (!tabId || tabId === previousTabId) {
    if (looseNavBlankTabId && tabId === looseNavBlankTabId && url && !isLooseNavStartPage(url)) {
      forgetLooseNavBlankAddress();
    }
    return;
  }
  if (!isLooseNavStartPage(url)) {
    forgetLooseNavBlankAddress();
    return;
  }
  looseNavBlankTabId = tabId;
}

function looseNavDisplayUrl(state) {
  const url = state && state.active && state.activeTabId ? String(state.activeUrl || '') : '';
  if (!url || /^about:/i.test(url)) return '';
  if (isLooseNavStartPage(url)) {
    if (looseNavBlankAddress || (state && state.promptAddress)) return '';
    if (stripComposeActive && document.documentElement.dataset.urlSlide === 'down') return '';
    if (looseNavAddressOnly(state)) return '';
  }
  return url;
}

function looseNavOmniboxPartition() {
  return looseNavState.activePartition
    || (looseNavState.activeProfile && looseNavState.activeProfile.partition)
    || (looseNavState.defaultProfile && looseNavState.defaultProfile.partition)
    || '';
}

/** La próxima pestaña nueva (Enter en la dirección) entra con slide de abajo → arriba. */
let looseNavPendingTabSlide = false;
let looseNavKnownTabIds = null;

/**
 * Enter: si el perfil recién abre (solo NTP), navega esa pestaña;
 * si ya hay ventanas reales, abre una pestaña nueva al final.
 * `opts.partition` fuerza la sesión (p. ej. Sin sesión desde la lupa).
 */
function looseNavOmniboxGo(value, opts = {}) {
  const forced = opts && typeof opts.partition === 'string' ? opts.partition.trim() : '';
  const partition = forced || looseNavOmniboxPartition();
  if (!looseNavState.active) {
    looseNavPendingTabSlide = true;
    return window.usualDesk.looseNavNewTab(value, partition ? { partition } : undefined);
  }
  const active = looseNavState.tabs.find((t) => t.isActive);
  const samePartition = !forced || !active || active.partition === forced;
  if (
    active
    && samePartition
    && isLooseNavStartPage(active.url)
    && looseNavAddressOnly(looseNavState)
  ) {
    forgetLooseNavBlankAddress();
    /* Misma pestaña NTP → real: forzá el slide al revelar la fila. */
    looseNavPendingTabSlide = true;
    if (looseNavKnownTabIds) {
      looseNavKnownTabIds.delete(active.id);
      looseNavKnownTabIds.delete(String(active.id));
    } else {
      looseNavKnownTabIds = new Set();
    }
    return window.usualDesk.looseNavNavigate(value);
  }
  looseNavPendingTabSlide = true;
  return window.usualDesk.looseNavNewTab(value, partition ? { partition } : undefined);
}

/** El acceso abre con la misma sesión que el perfil de la pestaña: `persist:<sessionId>`. */
function looseNavTabSessionId(tab) {
  return String((tab && tab.partition) || '').replace(/^persist:/, '');
}

function looseNavActivePage() {
  const tab = looseNavState.tabs.find((t) => t.isActive);
  if (!tab || !/^https?:\/\//i.test(String(tab.url || ''))) return null;
  return tab;
}

function shortcutSessionId(shortcut) {
  return normalizeSessionId((shortcut && shortcut.sessionId) || '');
}

/** google.com, google.com.ar, google.es. No mail.google.com ni drive. */
function isGoogleHomepageHost(host) {
  return /^google\.[a-z]{2,}(?:\.[a-z]{2})?$/.test(String(host || '').replace(/^www\./, ''));
}

/** /webhp es la misma portada. /search es otra página. */
function googleSurfacePath(pathname) {
  const path = String(pathname || '').replace(/\/+$/, '').toLowerCase() || '/';
  return path === '/webhp' ? '/' : path;
}

function isGoogleSearchPath(pathname) {
  const path = googleSurfacePath(pathname);
  return path === '/search' || path.startsWith('/search/');
}

function urlsMatchShortcut(liveUrl, savedUrl) {
  const live = normalizeUrlKey(liveUrl);
  const saved = normalizeUrlKey(savedUrl);
  if (!live || !saved) return false;
  if (live === saved) return true;
  try {
    const a = new URL(live.startsWith('http') ? live : `https://${live}`);
    const b = new URL(saved.startsWith('http') ? saved : `https://${saved}`);
    const hostA = a.hostname.replace(/^www\./, '');
    const hostB = b.hostname.replace(/^www\./, '');
    if (hostA === hostB && isGoogleHomepageHost(hostA)) {
      const pathA = googleSurfacePath(a.pathname);
      const pathB = googleSurfacePath(b.pathname);
      // Una búsqueda es del perfil. El acceso de Google no se queda con otra búsqueda.
      if (isGoogleSearchPath(a.pathname) || isGoogleSearchPath(b.pathname)) return false;
      if (pathA !== pathB && (pathA === '/' || pathB === '/')) return false;
    }
  } catch {
    /* sigue la comparación de texto */
  }
  if (live.startsWith(`${saved}/`) || saved.startsWith(`${live}/`)) return true;
  try {
    const a = new URL(live.startsWith('http') ? live : `https://${live}`);
    const b = new URL(saved.startsWith('http') ? saved : `https://${saved}`);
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

/** La página abierta en el dock corresponde a este acceso (misma URL y perfil). */
function findShortcutForLooseNavTab(tab) {
  if (!tab) return null;
  const sessionId = normalizeSessionId(looseNavTabSessionId(tab));
  const sameUrl = [];
  for (const shortcut of shortcuts) {
    if (!shortcut) continue;
    const pages = shortcut.type === 'workspace' && Array.isArray(shortcut.members)
      ? shortcut.members
      : [shortcut];
    for (const page of pages) {
      if (page && page.type === 'web' && urlsMatchShortcut(tab.url, page.url || '')) sameUrl.push(page);
    }
  }
  return sameUrl.find((s) => {
    const sid = shortcutSessionId(s);
    if (sid === sessionId) return true;
    return !sid && (sessionId === '' || sessionId === 'dock-default');
  }) || sameUrl[0] || null;
}

function shortcutMatchesOpenKey(shortcut, key) {
  if (!shortcut || shortcut.type !== 'web' || !key) return false;
  if (webShortcutMapKey(shortcut) === key) return true;
  const sep = String(key).indexOf('::');
  if (sep < 0) return false;
  if (String(key).slice(0, sep) !== partitionStringForWebWindowKey(shortcut)) return false;
  const live = String(key).slice(sep + 2);
  const saved = normalizeUrlKey(shortcut.url || '');
  if (!live || !saved) return false;
  return live === saved || live.startsWith(`${saved}/`) || saved.startsWith(`${live}/`);
}

function syncLooseNavAddShortcutBtn() {
  if (!looseNavAddShortcutBtn) return;
  const tab = looseNavState.active ? looseNavActivePage() : null;
  const pinnable = !!(tab && !isLooseNavStartPage(tab.url));
  looseNavAddShortcutBtn.hidden = false;
  looseNavAddShortcutBtn.disabled = !pinnable;
  if (!pinnable) {
    looseNavAddShortcutBtn.classList.remove('is-saved');
    return;
  }
  const saved = !!findShortcutForLooseNavTab(tab);
  looseNavAddShortcutBtn.classList.toggle('is-saved', saved);
  looseNavAddShortcutBtn.querySelector('.loose-nav-add-shortcut-label').textContent = saved
    ? 'Acceso directo creado'
    : 'Generar acceso directo…';
  const profile = tab.profileLabel ? ` con el perfil ${tab.profileLabel}` : '';
  const hint = saved
    ? 'Esta página ya está fijada en la barra de arriba'
    : `Generar acceso directo en la barra de arriba${profile}`;
  looseNavAddShortcutBtn.setAttribute('aria-label', hint);
  looseNavAddShortcutBtn.dataset.tooltip = hint;
}

/** El favicon sube del botón al logo de inplaize: muestra adónde va a parar la página. */
function flyLooseNavPageToHome(tab) {
  const from = looseNavAddShortcutBtn?.querySelector('.loose-nav-add-shortcut-icon');
  const target = document.getElementById('dock-home-btn');
  if (!from || !target || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return Promise.resolve();
  }
  const a = from.getBoundingClientRect();
  const b = target.getBoundingClientRect();
  const size = 20;
  const fav = /^(https?:|data:image\/)/i.test(String(tab.favicon || '')) ? tab.favicon : '';
  const ghost = document.createElement(fav ? 'img' : 'span');
  ghost.className = 'loose-nav-fly-ghost';
  if (fav) ghost.src = fav;
  ghost.style.left = `${a.left + a.width / 2 - size / 2}px`;
  ghost.style.top = `${a.top + a.height / 2 - size / 2}px`;
  document.body.appendChild(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const flight = ghost.animate(
    [
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.35}px, ${dy * 0.75}px) scale(1.15)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.4)`, opacity: 0.2 },
    ],
    { duration: 380, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
  );
  return flight.finished
    .catch(() => {})
    .then(() => {
      ghost.remove();
      return target
        .animate(
          [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
          { duration: 180, easing: 'ease-out' },
        )
        .finished.catch(() => {});
    });
}

/** Abre el alta de acceso con la página actual y su perfil de Google ya cargados. */
async function addLooseNavPageShortcut() {
  const tab = looseNavActivePage();
  if (!tab || findShortcutForLooseNavTab(tab)) return;
  await flyLooseNavPageToHome(tab);
  const title = String(tab.title || '').trim();
  return openAddShortcutForPage({
    url: tab.url,
    title: ensureUniqueDisplayName(title && title !== 'Cargando…' ? title : suggestNameFromUrl(tab.url)),
    sessionId: looseNavTabSessionId(tab),
    favicon: tab.favicon,
  });
}

function looseNavActiveFavicon(state) {
  const tab = state && Array.isArray(state.tabs) ? state.tabs.find((item) => item.isActive) : null;
  const icon = tab && tab.favicon;
  return icon && /^(https?:|data:)/i.test(icon) ? icon : '';
}

/** Dirección en la misma fila que las pestañas: muestra la URL de la pestaña activa. */
let looseNavShownTabId = '';
function renderLooseNavOmnibox(state) {
  if (!looseNavOmniboxInput) return;
  const fromLupa = !profileLupaOpen && (
    stripSearchPreferGuest
    || document.documentElement.dataset.barSprout === 'lupa'
  );
  const profile = state.activeProfile || state.defaultProfile || null;
  const label = fromLupa
    ? 'Sin sesión'
    : (profile && profile.label ? profile.label : '');
  const hint = profileLupaOpen
    ? `Buscar con ${profileLupaLabel()}`
    : (fromLupa
      ? 'Buscar en Sin sesión (incógnito)'
      : (label ? `Abrir en ${label}` : 'Abrir en el perfil seleccionado'));
  looseNavOmniboxInput.placeholder = profileLupaOpen
    ? hint
    : (label
      ? `Buscá o escribí un enlace para abrir en ${label}`
      : 'Buscá en Google o escribí un enlace');
  looseNavOmniboxInput.setAttribute('aria-label', hint);
  const tabId = state && state.activeTabId ? String(state.activeTabId) : '';
  const previousTabId = looseNavShownTabId;
  const tabChanged = tabId !== previousTabId;
  noteLooseNavBlankTab(state, previousTabId);
  looseNavShownTabId = tabId;
  const typingBlank = looseNavBlankAddress && document.activeElement === looseNavOmniboxInput;
  const keepTyped = document.documentElement.dataset.searchIdle === 'on'
    && !!looseNavOmniboxInput.value.trim()
    && document.activeElement !== looseNavOmniboxInput;
  if (!profileLupaOpen && !typingBlank && !keepTyped && (document.activeElement !== looseNavOmniboxInput || tabChanged)) {
    looseNavOmniboxInput.value = looseNavDisplayUrl(state);
  }
  const faceValue = (profileLupaOpen || document.activeElement === looseNavOmniboxInput || keepTyped)
    ? looseNavOmniboxInput.value
    : looseNavDisplayUrl(state);
  const liveUrl = looseNavDisplayUrl(state);
  window.UsualDeskTabStripFit?.paintAddressFace(
    document.getElementById('loose-nav-omnibox-face'),
    faceValue,
    faceValue && faceValue === liveUrl ? looseNavActiveFavicon(state) : ''
  );
  syncLooseNavAddShortcutBtn();
}

function initLooseNavOmnibox() {
  if (!looseNavOmnibox || !looseNavOmniboxInput) return;
  looseNavOmnibox.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    window.UsualDeskStripProfileSearch?.setOpen(false);
    const val = looseNavOmniboxInput.value.trim();
    if (!val) return;
    /* Enter: suelta compose y recién ahí navega / abre la pestaña. */
    searchBarHold = true;
    setStripCompose(false);
    looseNavOmniboxInput.blur();
    if (profileLupaOpen) {
      const partition = profileLupaPartition();
      endProfileLupaWaiting();
      forgetLooseNavBlankAddress();
      try {
        await looseNavOmniboxGo(val, partition ? { partition } : undefined);
      } catch {
        searchBarHold = false;
        openProfileLupa();
        requestAnimationFrame(() => {
          if (!looseNavOmniboxInput) return;
          looseNavOmniboxInput.value = val;
          looseNavOmniboxInput.focus();
        });
      }
      searchBarHold = false;
      return;
    }
    const guestSession = looseNavActiveIsGuest();
    const preferGuest = guestSession && (
      stripSearchPreferGuest
      || document.documentElement.dataset.barSprout === 'lupa'
    );
    const guestPartition = preferGuest ? looseNavGuestPartition() : '';
    stripSearchPreferGuest = false;
    try {
      await looseNavOmniboxGo(val, guestPartition ? { partition: guestPartition } : undefined);
    } catch {
      searchBarHold = false;
      setSearchBarRevealed(true);
      setStripCompose(true, { origin: 'strip' });
      looseNavOmniboxInput.value = val;
      looseNavOmniboxInput.focus();
    }
    searchBarHold = false;
  });
  looseNavAddShortcutBtn?.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
  });
  looseNavAddShortcutBtn?.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    addLooseNavPageShortcut().catch(() => {});
  });
  const syncUrlEditing = () => {
    const flipping = looseNavOmnibox.dataset.stripFlipping === '1';
    looseNavOmnibox.classList.toggle(
      'is-editing',
      flipping || document.activeElement === looseNavOmniboxInput
    );
  };
  looseNavOmniboxInput.addEventListener('focus', syncUrlEditing);
  looseNavOmniboxInput.addEventListener('blur', syncUrlEditing);
  looseNavOmnibox.addEventListener('mousedown', (ev) => {
    if (ev.target.closest('button')) return;
    const under = elementBehindUrlEditor(looseNavOmnibox, ev.clientX, ev.clientY);
    const tab = under?.closest('.loose-nav-tab, .loose-nav-new-tab, .loose-nav-tab-close, .loose-nav-tab-audio');
    if (tab) {
      ev.preventDefault();
      looseNavOmniboxInput.blur();
      tab.click();
      return;
    }
    if (ev.target.closest('input')) return;
    ev.preventDefault();
    looseNavOmniboxInput.focus();
  });
  const omniboxCommit = (val) => commitLooseNavOmniboxValue(val);
  looseNavOmniboxInput.addEventListener('focus', () => {
    // Con dirección en blanco NO vaciar acá: los nudges de blank-address
    // re-enfocan y borraban el tipeado del handoff Arc.
    if (looseNavBlankAddress) return;
    if (document.documentElement.dataset.searchIdle === 'on') return;
    looseNavOmniboxInput.select();
  });
  looseNavOmniboxInput.addEventListener('input', () => {
    refreshLooseNavSuggest(looseNavOmniboxInput, omniboxCommit);
  });
  looseNavOmniboxInput.addEventListener('blur', () => {
    setTimeout(() => closeLooseNavSuggest(), 150);
    // Esperá un toque por si el blur es del handoff / re-focus entre ventanas.
    window.setTimeout(() => {
      if (searchBarHold || Date.now() < searchRevealGuardUntil) return;
      if (document.activeElement === looseNavOmniboxInput) return;
      if (looseNavFocusIsEditor(document.activeElement)) return;
      if (document.activeElement instanceof Element && document.activeElement.closest('#loose-nav-bar, #strip-search, #strip-profile-search, .loose-nav-suggest')) return;
      if (profileLupaOpen) {
        closeProfileLupa();
        return;
      }
      if (searchManualReveal) setSearchBarRevealed(false);
      if (stripComposeActive) setStripCompose(false);
    }, 180);
    if (
      document.documentElement.dataset.searchIdle === 'on'
      && looseNavOmniboxInput.value.trim()
    ) {
      window.UsualDeskTabStripFit?.paintAddressFace(
        document.getElementById('loose-nav-omnibox-face'),
        looseNavOmniboxInput.value
      );
      return;
    }
    looseNavOmniboxInput.value = looseNavDisplayUrl(looseNavState);
    window.UsualDeskTabStripFit?.paintAddressFace(
      document.getElementById('loose-nav-omnibox-face'),
      looseNavOmniboxInput.value,
      looseNavActiveFavicon(looseNavState)
    );
  });
  looseNavOmniboxInput.addEventListener('keydown', (ev) => {
    if (looseNavSuggestKeydown(ev, looseNavOmniboxInput)) return;
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    if (profileLupaOpen) {
      closeProfileLupa();
      return;
    }
    setSearchBarRevealed(false);
    if (stripComposeActive) setStripCompose(false);
    looseNavOmniboxInput.blur();
  });
}

function looseNavFocusIsEditor(el) {
  if (!el || el === looseNavOmniboxInput || !(el instanceof Element)) return false;
  return !!el.closest('.loose-nav-suggest, input, textarea, select, [contenteditable="true"], .modal:not(.hidden), .doc-modal-overlay:not(.hidden)');
}

function looseNavHasOpenTabs(state) {
  return !!(state && state.active && !looseNavAddressOnly(state));
}

let searchBarHold = false;
let searchManualReveal = false;
let searchRevealGuardUntil = 0;
/** La cruz cerró la barra a propósito: no vuelve sola aunque haya pestañas. */
let navBarUserClosed = false;

function paintStripNavToggle(visible) {
  const btn = document.getElementById('strip-search');
  if (!btn) return;
  btn.setAttribute('aria-expanded', visible ? 'true' : 'false');
  btn.setAttribute('aria-label', visible ? 'Cerrar la barra de pestañas' : 'Mostrar la barra de pestañas');
  btn.dataset.tooltip = visible ? 'Cerrar pestañas' : 'Mostrar pestañas';
}

function syncBarSproutAttr() {
  const root = document.documentElement;
  const visible = !!(
    looseNavBar
    && !looseNavBar.classList.contains('hidden')
    && looseNavBar.classList.contains('is-search-revealed')
  );
  if (!visible) {
    delete root.dataset.barSprout;
    if (!stripSearchHandoff) stripSearchPreferGuest = false;
    return;
  }
  if (profileLupaOpen) {
    delete root.dataset.barSprout;
    return;
  }
  const guestSession = looseNavActiveIsGuest();
  // Perfil real: la lupa no se queda con el marco ni con el Enter.
  if (looseNavState.active && !guestSession && !stripSearchHandoff) {
    stripSearchPreferGuest = false;
  }
  const searchIdle = root.dataset.searchIdle === 'on';
  const composingDown = stripComposeActive && root.dataset.urlSlide === 'down';
  // Con pestañas reales, buscar en incógnito no pasa a lupa: eso las esconde.
  const fromLupa = !looseNavHasOpenTabs(looseNavState) && (
    !!stripSearchHandoff
    || (stripSearchPreferGuest && guestSession)
    || (guestSession && (searchIdle || composingDown))
  );
  root.dataset.barSprout = fromLupa ? 'lupa' : 'session';
}

function syncLooseNavBarVisibility() {
  if (!looseNavBar) return;
  const hasTabs = looseNavHasOpenTabs(looseNavState);
  const visible = !navBarUserClosed && (hasTabs || searchManualReveal);
  const wasRevealed = looseNavBar.classList.contains('is-search-revealed');
  const wasHidden = looseNavBar.classList.contains('hidden');
  if (wasRevealed === visible && wasHidden === !visible) {
    if (!visible) looseNavBar.classList.remove('is-tabs-forced');
    paintStripNavToggle(visible);
    syncBarSproutAttr();
    if (!visible) invalidateLooseNavViewport();
    return;
  }
  looseNavBar.classList.toggle('is-search-revealed', visible);
  looseNavBar.classList.toggle('hidden', !visible);
  if (!visible) looseNavBar.classList.remove('is-tabs-forced');
  paintStripNavToggle(visible);
  if (visible) void looseNavBar.offsetHeight;
  syncBarSproutAttr();
  if (!visible && looseNavOmniboxInput && document.documentElement.dataset.searchIdle === 'on') {
    looseNavOmniboxInput.value = '';
    window.UsualDeskTabStripFit?.paintAddressFace(
      document.getElementById('loose-nav-omnibox-face'),
      ''
    );
  }
  invalidateLooseNavViewport();
}

function setSearchBarRevealed(on, { guard = false } = {}) {
  const next = on === true;
  searchManualReveal = next;
  if (next) navBarUserClosed = false;
  if (!next && looseNavBar) looseNavBar.classList.remove('is-tabs-forced');
  if (next && guard) searchRevealGuardUntil = Date.now() + 600;
  syncLooseNavBarVisibility();
}

/** Cursor en el buscador. `force` ignora si el foco estaba en notas u otro campo. */
function focusSearchBarIfIdle({ force = false } = {}) {
  if (!looseNavOmniboxInput) return;
  if (document.documentElement.dataset.searchIdle !== 'on') return;
  if (!force && !document.hasFocus()) return;
  if (!force && looseNavFocusIsEditor(document.activeElement)) return;
  setSearchBarRevealed(true, { guard: true });
  if (!looseNavState.active) {
    looseNavOmniboxInput.focus();
    const len = looseNavOmniboxInput.value.length;
    try { looseNavOmniboxInput.setSelectionRange(len, len); } catch { /* ignore */ }
    return;
  }
  focusFreshAddress();
}

function focusOmniboxFromHotkey() {
  if (!looseNavOmniboxInput) return;
  if (document.documentElement.dataset.searchIdle === 'on') {
    focusSearchBarIfIdle({ force: true });
    return;
  }
  if (!looseNavState.active) {
    setSearchBarRevealed(true, { guard: true });
    looseNavOmniboxInput.focus();
    return;
  }
  setSearchBarRevealed(true, { guard: true });
  focusLooseNavOmnibox({ clear: false });
}

function renderLooseNavBar(state) {
  // Título o favicon que salió antes de que el cierre pise el modo.
  // Si lo aplicamos, la barra se apaga y queda Descargas con la página despegada.
  if (looseNavCloseInFlight && state && state.active) return;

  const wasLoose = !!looseNavState.active;
  looseNavState = state || looseNavState;

  if (!looseNavBar) return;
  if (looseNavState.active) {
    if (!looseNavCloseInFlight) looseNavResumePending = false;
  } else if (looseNavResumePending) {
    lastSentViewportBounds = null;
    if (sidebar.classList.contains('open') && !blockLooseNavResume) kickLooseNavResume();
    return;
  }

  const show = !!looseNavState.active;
  // Al salir de la navegación, soltá la edición de perfiles salvo que el lápiz
  // unificado siga activo (se siguen editando accesos + perfiles).
  if (!show && wasLoose && !shortcutsEditMode) setLooseNavProfilesEditMode(false);
  if (!show) {
    looseNavKnownTabIds = null;
    looseNavPendingTabSlide = false;
  }
  if (looseNavSurface) looseNavSurface.classList.toggle('hidden', !show);
  document.documentElement.setAttribute('data-loose-nav', show ? 'on' : 'off');
  if (window.InplaizeDocumentModal && typeof window.InplaizeDocumentModal.syncWithBrowser === 'function') {
    window.InplaizeDocumentModal.syncWithBrowser();
  }

  // El acento de “seleccionado” vive en el perfil activo, no en un acceso.
  const looseSc = findLooseShortcut();
  looseNavActiveShortcutId = show && looseSc ? looseSc.id : null;
  shortcutsContainer?.querySelectorAll('.shortcut-card.loose-nav-active').forEach((c) => {
    c.classList.remove('loose-nav-active');
  });
  updateAllShortcutWebInactiveStates();

  renderLooseNavAccounts(looseNavState);
  renderLooseNavControls(looseNavState);
  renderLooseNavOmnibox(looseNavState);
  if (show) {
    syncLooseNavAddressOnly(looseNavState);
    renderLooseNavTabs(looseNavState);
    scheduleLooseNavViewportSync();
    if (stripSearchHandoff) {
      requestAnimationFrame(() => applyStripSearchHandoff());
    }
    if (!wasLoose && document.documentElement.getAttribute('data-home-menu-open') === 'on') {
      const toggle = document.getElementById('shortcuts-edit-toggle');
      const editOn = !!(
        toggle
        && (toggle.classList.contains('is-on') || toggle.getAttribute('aria-checked') === 'true')
      );
      window.usualDesk.setMenuOverlayOpen?.(true, editOn);
    }
  } else {
    lastSentViewportBounds = null;
    stripSearchHandoff = null;
    stripSearchPreferGuest = false;
    document.documentElement.dataset.addressOnly = 'off';
    if (stripComposeActive) setStripCompose(false);
    if (wasLoose) window.usualDesk.hideMenuOverlay?.();
  }
  const searchIdle = !show || looseNavAddressOnly(looseNavState);
  looseNavBar.classList.toggle('is-search-idle', searchIdle);
  document.documentElement.dataset.searchIdle = searchIdle ? 'on' : 'off';
  if (!searchIdle) {
    // Al menos una pestaña real abierta: la fila se mantiene visible por sí sola.
    searchManualReveal = false;
  } else if (show && looseNavState.promptAddress) {
    // Lupa / nueva pestaña vacía: abre el buscador y enfoca la dirección.
    searchManualReveal = true;
    searchRevealGuardUntil = Date.now() + 600;
  } else if (!show && wasLoose && !stripSearchHandoff && !stripComposeActive) {
    searchManualReveal = false;
  }
  syncLooseNavBarVisibility();
  if (show && searchIdle && looseNavState.promptAddress) {
    requestAnimationFrame(() => focusFreshAddress());
  }
  syncDockHomeStripBtn();
  invalidateLooseNavViewport();
}

function initLooseNavUiEvents() {
  if (!looseNavBar) return;
  renderLooseNavControls(looseNavState);
  syncLooseNavAddShortcutBtn();
  setSearchBarRevealed(false);

  looseNavNewTabBtn?.addEventListener('click', () => {
    openLooseNavBlankTab();
  });

  initLooseNavOmnibox();

  const looseNavPageMenuBtn = document.getElementById('loose-nav-page-menu-btn');
  looseNavPageMenuBtn?.addEventListener('click', () => {
    const r = looseNavPageMenuBtn.getBoundingClientRect();
    window.usualDesk.looseNavOpenPageMenu?.(r.left, r.bottom).catch(() => {});
  });

  const looseNavTabsRow = looseNavBar.querySelector('.loose-nav-tabs-row');
  const looseNavFindBar =
    looseNavTabsRow && window.UsualDeskPageFindBar && window.usualDesk.looseNavFindInPage
      ? window.UsualDeskPageFindBar.create(looseNavTabsRow, {
          find: (text, opts) => window.usualDesk.looseNavFindInPage(text, opts),
          stop: () => window.usualDesk.looseNavStopFindInPage(),
        })
      : null;
  window.usualDesk.onLooseNavPageCommand?.((msg) => {
    if (!msg) return;
    if (msg.command === 'find-open') looseNavFindBar?.open();
    else if (msg.command === 'find-result') looseNavFindBar?.showResult(msg.payload);
    else if (msg.command === 'downloads') goToDockWelcomeHome('downloads').catch(() => {});
    else if (msg.command === 'add-shortcut') {
      const tab = looseNavActivePage();
      openAddShortcutForPage({
        ...msg.payload,
        sessionId: looseNavTabSessionId(tab),
        favicon: tab && tab.url === msg.payload?.url ? tab.favicon : '',
      }).catch(() => {});
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (!looseNavState.active || !looseNavFindBar) return;
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && String(ev.key || '').toLowerCase() === 'f') {
      ev.preventDefault();
      looseNavFindBar.open();
    }
  });

  const runLooseNavShortcut = (action) => {
    const cmd = String(action || '');
    if (cmd === 'edit-address') focusLooseNavOmnibox();
    else if (cmd === 'new-tab') openLooseNavBlankTab();
    else if (cmd === 'blank-address') focusFreshAddress();
    else if (cmd === 'exit-profiles-edit') setLooseNavProfilesEditMode(false);
  };
  window.usualDesk.onLooseNavShortcut?.(runLooseNavShortcut);
  window.usualDesk.onFocusSearchBar?.(() => {
    setTimeout(() => focusOmniboxFromHotkey(), 40);
  });
  document.addEventListener('keydown', (ev) => {
    if (!looseNavState.active) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (target && target !== looseNavOmniboxInput
      && target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const mod = ev.ctrlKey || ev.metaKey;
    const key = String(ev.key || '').toLowerCase();
    let action = '';
    if ((mod && key === 'l') || (ev.altKey && key === 'd') || key === 'f6') action = 'edit-address';
    else if (mod && ev.shiftKey && key === 't') action = 'reopen-tab';
    else if (mod && key === 't') action = 'new-tab';
    if (!action) return;
    ev.preventDefault();
    if (action === 'reopen-tab') {
      window.usualDesk.looseNavReopenClosedTab?.().catch(() => {});
      return;
    }
    runLooseNavShortcut(action);
  });

  window.addEventListener('resize', () => scheduleLooseNavViewportSync());

  document.addEventListener('pointerdown', (ev) => {
    if (!searchManualReveal && !profileLupaOpen) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    if (target.closest('#loose-nav-bar, #strip-search, #strip-profile-search, .loose-nav-suggest, .loose-nav-account, .loose-nav-accounts')) return;
    if (profileLupaOpen) {
      closeProfileLupa();
      return;
    }
    setSearchBarRevealed(false);
  });

  if (typeof ResizeObserver === 'function' && dockViewport) {
    const ro = new ResizeObserver(() => scheduleLooseNavViewportSync());
    ro.observe(dockViewport);
  }

  if (typeof window.usualDesk.onLooseNavState === 'function') {
    window.usualDesk.onLooseNavState((s) => renderLooseNavBar(s));
  }

  // Si el sidebar se cierra, pedimos al main cerrar el modo (detach del view).
  // Las pestañas quedan en memoria y, por perfil, en disco: al volver a abrir
  // el dock se retoma la que estaba activa.
  window.usualDesk.onSidebarState((expanded) => {
    if (!expanded && (looseNavState.active || looseNavCloseInFlight)) {
      looseNavResumePending = true;
      if (looseNavState.active && !looseNavCloseInFlight) beginLooseNavCloseForCollapse();
      return;
    }
    if (!expanded) {
      looseNavResumePending = false;
      return;
    }
    // Expandir mientras el cierre sigue en vuelo no cancela la retomada:
    // si no, el aviso de la página gana y te deja en Descargas sin barra.
    if (looseNavResumePending && !blockLooseNavResume) {
      kickLooseNavResume();
      return;
    }
    if (looseNavState.active) {
      looseNavResumePending = false;
      scheduleLooseNavViewportSync();
    }
  });

  // Estado inicial (por si el main ya tenía pestañas al recargar).
  if (typeof window.usualDesk.looseNavGetState === 'function') {
    window.usualDesk.looseNavGetState()
      .then((s) => { if (s) renderLooseNavBar(s); })
      .catch(() => {});
  }
}

initLooseNavUiEvents();

