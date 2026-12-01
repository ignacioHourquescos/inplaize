/**
 * Arrastre de un acceso de la franja para reordenarlo.
 * Si el puntero baja de la barra, aparece el tachito: soltar ahí elimina el acceso.
 * Lo usan el dock y las ventanas web (shell / detached).
 */
(function () {
  const TRASH_H = 78;
  const SHIFT_MS = 180;
  let trashEl = null;
  let trashHit = { below: false, armed: false };
  let appliedInset = -1;
  let suppressClicksUntil = 0;

  function unitOf(item) {
    if (!item) return null;
    const cell = item.closest && item.closest('.shell-shortcut-cell');
    if (cell && cell.parentElement) return cell;
    return item;
  }

  function unitId(unit) {
    if (!unit) return '';
    if (unit.dataset && unit.dataset.shortcutId) return String(unit.dataset.shortcutId);
    const inner = unit.querySelector && unit.querySelector('[data-shortcut-id]');
    return inner && inner.dataset.shortcutId ? String(inner.dataset.shortcutId) : '';
  }

  function unitsIn(strip) {
    if (!strip) return [];
    return [...strip.children].filter((el) => {
      if (!el || el.id === 'strip-end-actions' || el.classList.contains('strip-end-actions')) return false;
      return !!unitId(el);
    });
  }

  function pageEdge(strip) {
    const iconBar = (strip && strip.closest && strip.closest('.shell-top, #sidebar-chrome')) || strip;
    let edge = iconBar ? iconBar.getBoundingClientRect().bottom : 0;
    const nodes = document.querySelectorAll('#shortcut-browser, #loose-nav-bar');
    nodes.forEach((node) => {
      if (!node || node.hidden || node.classList.contains('hidden')) return;
      if (node.id === 'loose-nav-bar' && !node.classList.contains('is-search-revealed')) return;
      const rect = node.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom > edge) edge = rect.bottom;
    });
    return edge;
  }

  function ensureTrash() {
    if (trashEl && trashEl.isConnected) return trashEl;
    trashEl = document.createElement('div');
    trashEl.className = 'strip-trash-drop';
    trashEl.hidden = true;
    trashEl.setAttribute('aria-hidden', 'true');
    trashEl.innerHTML =
      '<span class="strip-trash-drop-icon" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none">' +
      '<path d="M4.5 7h15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
      '<path d="M9 7V5.6A1.6 1.6 0 0 1 10.6 4h2.8A1.6 1.6 0 0 1 15 5.6V7" stroke="currentColor" stroke-width="1.8"/>' +
      '<path d="M6.8 7.2 7.6 19a1.6 1.6 0 0 0 1.6 1.4h5.6a1.6 1.6 0 0 0 1.6-1.4l.8-11.8" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>' +
      '<path d="M10 11.2v5.2M14 11.2v5.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
      '</svg></span>' +
      '<span class="strip-trash-drop-label">Eliminar</span>';
    document.body.appendChild(trashEl);
    return trashEl;
  }

  function applyInset(px) {
    const n = Math.max(0, Math.round(px || 0));
    if (n === appliedInset) return;
    appliedInset = n;
    if (typeof window.__dockSetStripTrashInset === 'function') {
      try {
        window.__dockSetStripTrashInset(n);
      } catch {
        /* noop */
      }
    }
    const api = window.usualDeskShell || window.usualDeskDetached;
    if (api && typeof api.setStripDropInset === 'function') {
      api.setStripDropInset(n).catch(() => {});
    }
  }

  function hideTrash() {
    trashHit = { below: false, armed: false };
    if (trashEl) {
      trashEl.hidden = true;
      trashEl.classList.remove('is-visible', 'is-armed');
    }
    applyInset(0);
  }

  function syncTrash(strip, x, y) {
    const edge = pageEdge(strip);
    const below = y > edge + 2;
    const el = ensureTrash();
    if (!below) {
      trashHit = { below: false, armed: false };
      el.hidden = true;
      el.classList.remove('is-visible', 'is-armed');
      applyInset(0);
      return trashHit;
    }
    el.hidden = false;
    el.classList.add('is-visible');
    el.style.top = `${Math.round(edge)}px`;
    el.style.height = `${TRASH_H}px`;
    const label = el.querySelector('.strip-trash-drop-label');
    const armed = y < edge + TRASH_H + 28;
    el.classList.toggle('is-armed', armed);
    if (label) label.textContent = armed ? 'Soltá para eliminar' : 'Eliminar';
    applyInset(TRASH_H);
    trashHit = { below: true, armed };
    void x;
    return trashHit;
  }

  function peekTrash() {
    return trashHit;
  }

  function shiftUnits(list, mutate) {
    const first = new Map(list.map((el) => [el, el.getBoundingClientRect()]));
    list.forEach((el) => {
      try {
        el.getAnimations().forEach((anim) => anim.cancel());
      } catch {
        /* noop */
      }
    });
    mutate();
    for (const el of list) {
      const from = first.get(el);
      if (!from || !el.isConnected) continue;
      const to = el.getBoundingClientRect();
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], {
        duration: SHIFT_MS,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
      });
    }
  }

  function placeUnit(strip, unit, x) {
    const others = unitsIn(strip).filter((el) => el !== unit);
    if (!others.length || !unit.parentElement) return;
    let best = others[0];
    let bestRect = null;
    let bestDist = Infinity;
    for (const other of others) {
      const rect = other.getBoundingClientRect();
      const cx = Math.max(rect.left, Math.min(x, rect.right));
      const dist = (x - cx) * (x - cx);
      if (dist < bestDist) {
        bestDist = dist;
        best = other;
        bestRect = rect;
      }
    }
    if (!bestRect) return;
    const before = x < bestRect.left + bestRect.width / 2;
    const parent = unit.parentElement;
    const list = unitsIn(strip);
    if (before) {
      if (unit.nextElementSibling === best) return;
      shiftUnits(list, () => parent.insertBefore(unit, best));
      return;
    }
    const after = best.nextElementSibling;
    if (after === unit) return;
    shiftUnits(list, () => {
      if (after) parent.insertBefore(unit, after);
      else parent.appendChild(unit);
    });
  }

  function begin(opts) {
    const o = opts || {};
    const strip = o.strip;
    const item = o.item;
    const unit = unitOf(item);
    if (!strip || !unit || !unit.parentElement || window.__stripArrangeActive) return;
    window.__stripArrangeActive = true;
    window.__stripHoldActive = false;

    const pointerId = o.pointerId;
    const home = { parent: unit.parentElement, next: unit.nextSibling };
    const rect = item.getBoundingClientRect();
    let lastX = o.x;
    let lastY = o.y;
    let ended = false;

    document.documentElement.classList.add('is-strip-arranging', 'is-shortcut-reordering');
    strip.classList.add('is-arranging', 'reorder-active', 'shortcuts-edit-mode');
    unit.classList.add('reorder-placeholder');

    const ghost = item.cloneNode(true);
    ghost.classList.add('reorder-ghost');
    ghost.classList.remove('reorder-placeholder');
    ghost.removeAttribute('id');
    ghost.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    ghost.querySelectorAll('.shortcut-badge, .shell-strip-badge').forEach((el) => el.remove());
    ghost.removeAttribute('data-tooltip');
    ghost.style.left = `${Math.round(lastX - rect.width / 2)}px`;
    ghost.style.top = `${Math.round(lastY - rect.height / 2)}px`;
    ghost.style.width = `${Math.round(rect.width)}px`;
    ghost.style.height = `${Math.round(rect.height)}px`;
    document.body.appendChild(ghost);

    function placeGhost() {
      ghost.style.left = `${Math.round(lastX - rect.width / 2)}px`;
      ghost.style.top = `${Math.round(lastY - rect.height / 2)}px`;
    }

    try {
      if (typeof o.onArm === 'function') o.onArm();
    } catch {
      /* noop */
    }

    function restore() {
      const parent = home.parent;
      if (!parent || !parent.isConnected) return;
      if (home.next && home.next.parentElement === parent) parent.insertBefore(unit, home.next);
      else parent.appendChild(unit);
    }

    function finish(cancel) {
      if (ended) return;
      ended = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('keydown', onKey, true);
      const armed = !cancel && trashHit.armed === true;
      const deleteId = armed ? unitId(unit) : '';
      hideTrash();
      unit.classList.remove('reorder-placeholder');
      strip.classList.remove('reorder-active', 'is-arranging');
      document.documentElement.classList.remove('is-shortcut-reordering', 'is-strip-arranging');
      window.__stripArrangeActive = false;
      suppressClicksUntil = Date.now() + 700;
      try {
        ghost.remove();
      } catch {
        /* noop */
      }
      if (cancel) restore();
      try {
        if (typeof o.onEnd === 'function') o.onEnd();
      } catch {
        /* noop */
      }
      try {
        if (cancel) {
          if (typeof o.onCancel === 'function') o.onCancel();
        } else if (typeof o.onCommit === 'function') {
          const ids = unitsIn(strip).map(unitId).filter(Boolean);
          o.onCommit({ ids, deleteId: deleteId || null });
        }
      } catch {
        /* noop */
      }
      if (window.UsualDeskStripGestures && window.UsualDeskStripGestures.flushStripRebuild) {
        window.UsualDeskStripGestures.flushStripRebuild();
      }
    }

    function onMove(e) {
      if (pointerId != null && e.pointerId !== pointerId) return;
      lastX = e.clientX;
      lastY = e.clientY;
      placeGhost();
      const hit = syncTrash(strip, lastX, lastY);
      if (!hit.below) placeUnit(strip, unit, lastX);
      if (e.cancelable) e.preventDefault();
    }

    function onUp(e) {
      if (pointerId != null && e.pointerId != null && e.pointerId !== pointerId) return;
      finish(false);
    }

    function onKey(e) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      finish(true);
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('keydown', onKey, true);
    placeGhost();
  }

  /**
   * En la ventana web, después del primer arrastre el modo queda abierto:
   * otro toque mueve otro acceso, Escape o "listo" salen.
   */
  function installHoldArrange(opts) {
    const o = opts || {};
    const strip = o.strip;
    let mode = false;
    if (!strip) {
      return { start() {}, exit() {}, isOn() { return false; }, paint() {} };
    }

    function paint() {
      const on = mode || window.__stripArrangeActive === true;
      strip.classList.toggle('is-arranging', on);
      document.documentElement.classList.toggle('is-strip-arranging', on);
      if (!on) strip.classList.remove('shortcuts-edit-mode');
      if (typeof o.onMode === 'function') o.onMode(mode);
    }

    function start(item, point) {
      const p = point || {};
      begin({
        strip,
        item,
        pointerId: p.pointerId,
        x: p.clientX,
        y: p.clientY,
        onArm() {
          mode = true;
          paint();
          if (typeof o.onArm === 'function') o.onArm();
        },
        onCancel() {
          paint();
          if (typeof o.onCancel === 'function') o.onCancel();
        },
        onCommit(result) {
          mode = true;
          paint();
          if (typeof o.onCommit === 'function') o.onCommit(result);
        },
      });
    }

    strip.addEventListener(
      'pointerdown',
      (ev) => {
        if (!mode || ev.button !== 0 || window.__stripArrangeActive) return;
        const target = ev.target instanceof Element ? ev.target : null;
        const item = target && target.closest('.shell-shortcut-item[data-shortcut-id]');
        if (!item || !strip.contains(item)) return;
        ev.preventDefault();
        ev.stopPropagation();
        start(item, ev);
      },
      true,
    );

    strip.addEventListener(
      'click',
      (ev) => {
        if (Date.now() >= suppressClicksUntil) return;
        const target = ev.target instanceof Element ? ev.target : null;
        if (!target || !target.closest('.shell-shortcut-item[data-shortcut-id]')) return;
        ev.preventDefault();
        ev.stopPropagation();
      },
      true,
    );

    window.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !mode || window.__stripArrangeActive) return;
      mode = false;
      paint();
    });

    return {
      start,
      exit() {
        mode = false;
        paint();
      },
      isOn() {
        return mode;
      },
      paint,
    };
  }

  window.UsualDeskStripArrange = {
    begin,
    installHoldArrange,
    syncTrash,
    hideTrash,
    peekTrash,
    TRASH_H,
  };
})();
