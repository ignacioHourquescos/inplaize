const strip = document.getElementById('shortcut-strip');

/** @type {Record<string, number>} */
const stripTitleBadges = {};

/** Último estado de Modo Foco conocido por el renderer. */
let focusModeState = { active: false, members: [] };

function applyFocusModeToDom(state) {
  focusModeState = state && typeof state === 'object'
    ? { active: !!state.active, members: Array.isArray(state.members) ? state.members : [] }
    : { active: false, members: [] };
  document.documentElement.classList.toggle('focus-mode-active', focusModeState.active);
}

function applyStripBadge(btn, shortcutId) {
  const sid = String(shortcutId);
  const bc = stripTitleBadges[sid];
  const show = bc != null && bc >= 1;
  const existing = btn.querySelector('.shell-strip-badge');
  if (!show) {
    if (existing) existing.remove();
    return;
  }
  const el = existing || document.createElement('span');
  if (!existing) {
    el.className = 'shell-strip-badge';
    btn.appendChild(el);
  }
  el.textContent = bc > 99 ? '99+' : String(bc);
  el.setAttribute('aria-label', `${bc} en título`);
}

function isAssetIconPath(v) {
  if (!v || typeof v !== 'string') return false;
  return v.includes('/') || /\.(png|jpe?g|svg|webp|gif|ico)$/i.test(v);
}

/**
 * @param {string} icon
 * @param {string} name
 * @returns {HTMLElement}
 */
function buildShortcutIcon(icon, name) {
  const label = name || 'Acceso';
  if (isAssetIconPath(icon)) {
    const img = document.createElement('img');
    img.className = 'shell-shortcut-icon-img';
    img.src = icon;
    img.alt = '';
    img.setAttribute('role', 'presentation');
    img.loading = 'lazy';
    return img;
  }
  if (icon && String(icon).trim()) {
    const span = document.createElement('span');
    span.className = 'shell-shortcut-icon-emoji';
    span.textContent = icon;
    span.setAttribute('aria-hidden', 'true');
    return span;
  }
  const fb = document.createElement('span');
  fb.className = 'shell-shortcut-icon-fallback';
  fb.textContent = label.trim() ? label.trim().charAt(0).toUpperCase() : '?';
  return fb;
}

const SUPPRESS_CLICK_MS =
  (window.UsualDeskStripGestures && window.UsualDeskStripGestures.SUPPRESS_CLICK_MS) || 800;

/** ¿El drag en curso lleva archivos? (p. ej. arrastrado desde el Explorador o
 *  desde el home de descargas del dock). */
function isFileDrag(e) {
  const types = Array.from((e.dataTransfer && e.dataTransfer.types) || []);
  if (types.includes('Files') || types.includes('FileNameW') || types.includes('FileName')) return true;
  const files = e.dataTransfer && e.dataTransfer.files;
  return !!(files && files.length);
}

function getDroppedFilePaths(e) {
  const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
  if (!files.length || typeof window.usualDeskShell.getPathForFile !== 'function') return [];
  return files.map((f) => window.usualDeskShell.getPathForFile(f)).filter(Boolean);
}

async function ingestDroppedFilesFromEvent(e) {
  const paths = getDroppedFilePaths(e);
  if (!paths.length || typeof window.usualDeskShell.ingestDroppedFiles !== 'function') return false;
  await window.usualDeskShell.ingestDroppedFiles(paths);
  if (typeof window.usualDeskShell.openDockWelcomeHome === 'function') {
    await window.usualDeskShell.openDockWelcomeHome('downloads');
  }
  return true;
}

/** Evita el cursor prohibido en toda la franja al arrastrar archivos. */
function bindShellFileDragAcceptance() {
  const onDragOver = (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    try {
      e.dataTransfer.dropEffect = 'copy';
    } catch {
      /* noop */
    }
  };
  document.addEventListener('dragover', onDragOver, true);
}

const FILE_DRAG_SPRING_DELAY_MS = 300;

/** Arrastrar un archivo sobre el icono de una pestaña activa esa ventana
 *  (spring-loading) para poder soltar el archivo dentro de su página. */
function bindFileDragSpringTarget(btn, shortcutId) {
  let springTimer = null;
  const cancel = () => {
    if (springTimer) {
      clearTimeout(springTimer);
      springTimer = null;
    }
    btn.classList.remove('file-drag-hover');
  };
  btn.addEventListener('dragenter', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    btn.classList.add('file-drag-hover');
    if (!springTimer) {
      springTimer = setTimeout(() => {
        springTimer = null;
        btn.classList.remove('file-drag-hover');
        window.usualDeskShell.activateShortcut(shortcutId);
      }, FILE_DRAG_SPRING_DELAY_MS);
    }
  });
  btn.addEventListener('dragover', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    try {
      e.dataTransfer.dropEffect = 'copy';
    } catch {
      /* ignore */
    }
  });
  btn.addEventListener('dragleave', cancel);
  btn.addEventListener('drop', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    cancel();
    ingestDroppedFilesFromEvent(e).catch(() => {});
  });
}

/** Mismos accesos, en el mismo orden: solo se mueven las clases, sin vaciar la barra. */
function patchExistingChromeStrip(items) {
  const buttons = [...strip.querySelectorAll(':scope > .shell-shortcut-cell > .shell-shortcut-item')];
  if (!items.length || buttons.length !== items.length) return false;
  for (let i = 0; i < items.length; i += 1) {
    const btn = buttons[i];
    const it = items[i];
    const name = it.name || (it.type === 'app' ? 'Aplicación' : 'Web');
    if (btn.dataset.shortcutId !== String(it.id)) return false;
    if ((btn.getAttribute('aria-label') || '') !== name) return false;
  }
  for (let i = 0; i < items.length; i += 1) {
    const btn = buttons[i];
    const it = items[i];
    btn.classList.toggle('is-active', !!it.isActive);
    btn.classList.toggle('is-open', !!it.isOpen);
    btn.classList.toggle('shell-shortcut-inactive', it.type === 'web' && !it.isOpen);
    btn.classList.toggle('shell-focus-member', !!it.isFocusMember);
  }
  return true;
}

function renderChrome(payload) {
  const gestures = window.UsualDeskStripGestures;
  if (gestures && gestures.deferStripRebuild && gestures.deferStripRebuild(() => renderChrome(payload))) {
    return;
  }
  window.UsualDeskWorkspace?.close();
  if (payload && payload.focusMode) {
    applyFocusModeToDom(payload.focusMode);
  }
  const items = payload && Array.isArray(payload.items) ? payload.items : [];
  if (!strip) return;
  if (patchExistingChromeStrip(items)) {
    if (stripArrange) stripArrange.paint();
    return;
  }
  stripEndActionsEl?.remove();
  strip.innerHTML = '';
  stripHasShortcuts = items.length > 0;
  syncStripEndActions();
  if (items.length === 0) {
    const span = document.createElement('span');
    span.className = 'shortcut-strip-empty';
    span.textContent = 'Sin accesos directos';
    strip.appendChild(span);
    appendStripTrailing();
    if (stripArrange) stripArrange.paint();
    return;
  }
  for (const it of items) {
    const name = it.name || (it.type === 'app' ? 'Aplicación' : 'Web');
    const cell = document.createElement('div');
    cell.className = 'shell-shortcut-cell';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'shell-shortcut-item';
    if (it.isActive) btn.classList.add('is-active');
    if (it.isOpen) btn.classList.add('is-open');
    const isWorkspace = it.type === 'workspace';
    const isWeb = it.type === 'web';
    const canClose = (isWeb || isWorkspace) && it.isOpen && it.mapKey;
    const canFocusGesture = isWeb;
    const webTabClosed = isWeb && !it.isOpen;
    if (webTabClosed) {
      btn.classList.add('shell-shortcut-inactive');
    }
    if (it.isFocusMember) {
      btn.classList.add('shell-focus-member');
    }
    if (it.iconInverted) btn.classList.add('is-icon-inverted');
    if (isWorkspace) btn.classList.add('is-workspace');
    btn.setAttribute('aria-label', name);
    btn.dataset.shortcutId = it.id;
    btn.dataset.shortcutType = it.type || '';

    const wrap = document.createElement('span');
    wrap.className = 'shell-shortcut-icon-wrap';
    if (isWorkspace && window.UsualDeskWorkspace) {
      wrap.appendChild(window.UsualDeskWorkspace.folderGlyph(it.members));
    } else {
      wrap.appendChild(buildShortcutIcon(it.icon || '', name));
    }
    btn.appendChild(wrap);
    applyStripBadge(btn, it.id);

    let ignoreClickUntil = 0;
    btn.addEventListener('click', () => {
      if (Date.now() < ignoreClickUntil) return;
      if (isWorkspace) {
        if (focusModeState.active && !it.isFocusMember && window.usualDeskShell.exitFocusMode) {
          window.usualDeskShell.exitFocusMode().catch(() => {});
        }
        window.usualDeskShell.activateShortcut(it.id);
        return;
      }
      // Left-click sobre un icono que NO es miembro del Modo Foco lo cancela.
      // Si SÍ es miembro, solo navegamos hacia esa ventana sin romper el foco,
      // para poder moverse entre las pestañas que forman parte del foco.
      if (focusModeState.active && !it.isFocusMember && window.usualDeskShell.exitFocusMode) {
        window.usualDeskShell.exitFocusMode().catch(() => {});
      }
      window.usualDeskShell.activateShortcut(it.id);
    });

    const gestures = window.UsualDeskStripGestures;
    if (gestures && typeof gestures.bindIconStripGestures === 'function') {
      gestures.bindIconStripGestures(btn, {
        onClose: canClose
          ? () => {
              ignoreClickUntil = Date.now() + SUPPRESS_CLICK_MS;
              window.usualDeskShell.closeTab(String(it.mapKey));
            }
          : null,
        onArrange: (point) => {
          ignoreClickUntil = Date.now() + SUPPRESS_CLICK_MS;
          if (stripArrange) stripArrange.start(btn, point);
        },
        onLongPressFocus: canFocusGesture
          ? () => {
              ignoreClickUntil = Date.now() + SUPPRESS_CLICK_MS;
              window.usualDeskShell
                .toggleFocusModeMember(String(it.id))
                .catch(() => {});
            }
          : null,
        suppressNextActivation: () => {
          ignoreClickUntil = Date.now() + SUPPRESS_CLICK_MS;
        },
      });
    }

    if (isWeb) {
      bindFileDragSpringTarget(btn, it.id);
    }

    cell.appendChild(btn);

    strip.appendChild(cell);
  }
  appendStripTrailing();
  if (stripArrange) stripArrange.paint();
}

const stripEndActionsEl = document.getElementById('strip-end-actions');
let stripHasShortcuts = false;
let stripEditMode = false;
let stripArrange = null;

function appendStripTrailing() {
  if (stripEndActionsEl) strip.appendChild(stripEndActionsEl);
}

/**
 * A la derecha: solo el lápiz en uso normal; mientras el dock está en modo
 * edición, "+" y a su derecha "listo". Sin accesos, solo el "+".
 */
function arrangeModeOn() {
  return !!(stripArrange && stripArrange.isOn());
}

function syncStripEndActions() {
  const editing = stripEditMode || arrangeModeOn();
  const addBtn = stripEndActionsEl?.querySelector('#strip-add-new');
  const editBtn = stripEndActionsEl?.querySelector('#strip-edit-toggle');
  const doneBtn = stripEndActionsEl?.querySelector('#strip-edit-done');
  if (addBtn) addBtn.hidden = stripHasShortcuts && !editing;
  if (editBtn) editBtn.hidden = !stripHasShortcuts || editing;
  if (doneBtn) doneBtn.hidden = !editing;
}

if (strip && window.UsualDeskStripArrange && window.UsualDeskStripArrange.installHoldArrange) {
  stripArrange = window.UsualDeskStripArrange.installHoldArrange({
    strip,
    onMode() {
      syncStripEndActions();
    },
    onCommit({ ids, deleteId }) {
      const api = window.usualDeskShell;
      window.__stripRebuild = null;
      if (!api) return;
      const order = Array.isArray(ids) ? ids : [];
      const task = deleteId
        ? api
            .reorderShortcuts(order.filter((id) => String(id) !== String(deleteId)))
            .then(() => api.deleteShortcut(deleteId))
        : api.reorderShortcuts(order);
      Promise.resolve(task)
        .catch(() => {})
        .then(() => refreshChromeFromMain());
    },
  });
}

window.usualDeskShell.onShortcutsEditModeSync?.((on) => {
  stripEditMode = on === true;
  syncStripEndActions();
});

async function refreshChromeFromMain() {
  try {
    const payload = await window.usualDeskShell.getChromeState();
    renderChrome(payload);
  } catch {
    /* noop */
  }
}

window.usualDeskShell.onChrome(renderChrome);
window.usualDeskShell.onShortcutsChanged(() => {
  refreshChromeFromMain();
});

if (window.usualDeskShell.onFocusModeChanged) {
  window.usualDeskShell.onFocusModeChanged((state) => {
    applyFocusModeToDom(state);
    refreshChromeFromMain();
  });
}

if (window.usualDeskShell.getFocusModeState) {
  window.usualDeskShell
    .getFocusModeState()
    .then((state) => applyFocusModeToDom(state))
    .catch(() => {});
}

if (window.usualDeskShell.onTitleBadge) {
  window.usualDeskShell.onTitleBadge((payload) => {
    if (!payload || payload.shortcutId == null) return;
    const sid = String(payload.shortcutId);
    if (payload.count == null) {
      delete stripTitleBadges[sid];
    } else {
      stripTitleBadges[sid] = payload.count;
    }
    if (!strip) return;
    const btn = strip.querySelector(`.shell-shortcut-item[data-shortcut-id="${sid}"]`);
    if (btn) applyStripBadge(btn, sid);
  });
}

refreshChromeFromMain();

document.getElementById('strip-add-new')?.addEventListener('click', () => {
  window.usualDeskShell.openAddShortcut?.().catch(() => {});
});

document.getElementById('strip-edit-toggle')?.addEventListener('click', () => {
  window.usualDeskShell.enterShortcutsEditMode?.().catch(() => {});
});

document.getElementById('strip-edit-done')?.addEventListener('click', () => {
  if (stripArrange && stripArrange.isOn()) stripArrange.exit();
  if (stripEditMode) window.usualDeskShell.requestExitShortcutEditMode?.().catch(() => {});
});

const shellHomeBtn = document.getElementById('shell-home-btn');
if (shellHomeBtn && window.usualDeskShell.openDockWelcomeHome) {
  shellHomeBtn.addEventListener('click', () => {
    window.usualDeskShell.openDockWelcomeHome('todos').catch(() => {});
  });
}

function initShellHomeMenuChrome(api) {
  if (!window.UsualDeskShellHomeMenu) return;
  window.UsualDeskShellHomeMenu.mountChrome();
  window.UsualDeskShellHomeMenu.init({
    openAddShortcut: () => api.openAddShortcut?.().catch(() => {}),
    enterShortcutsEditMode: () => api.enterShortcutsEditMode?.().catch(() => {}),
    exitShortcutsEditMode: () => api.requestExitShortcutEditMode?.().catch(() => {}),
    openAppearance: () => api.openAppearance?.().catch(() => {}),
    hidePanel: () => api.collapseDockSidebar?.().catch(() => {}),
    quitApp: () => api.closeApp?.().catch(() => {}),
    onShortcutsEditModeSync: (cb) => api.onShortcutsEditModeSync?.(cb),
    onDrawerOpenChange: (open, editMode) => api.notifyShellMenuDrawer?.(open === true, editMode === true),
  });
}

function initFramelessChrome() {
  if (!window.usualDeskShell?.framelessChrome) return;
  document.documentElement.setAttribute('data-shell-frameless', 'true');
  initShellHomeMenuChrome(window.usualDeskShell);
}

initFramelessChrome();
bindShellFileDragAcceptance();
window.UsualDeskShellNavProfiles?.init?.();
