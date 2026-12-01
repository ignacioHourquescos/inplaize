/**
 * Gestos compartidos sobre iconos de la franja (strip) de accesos:
 *   - Click corto con el botón IZQUIERDO → activación normal (lo dispara
 *     el `click` del propio botón; este módulo solo detecta long-press).
 *   - Mantener pulsado con el botón IZQUIERDO (CLOSE_HOLD_MS) dispara
 *     `onClose`, usado para cerrar la pestaña/ventana. La señal visual es
 *     una píldora flotante "× Cerrar" debajo del icono.
 *   - Si el dedo sigue apretado después de cerrar (o, si no hay nada que
 *     cerrar, un hold más largo), dispara `onArrange`: modo edición para
 *     mover ese acceso. A partir de ahí el puntero lo lleva el módulo de
 *     arrastre (`strip-arrange.js`).
 *   - Click con el botón DERECHO (sin hold) dispara `onFocus`, usado para
 *     añadir esa ventana al Modo Foco.
 *
 * Todos los handlers son opcionales. Compatibilidad: `onCloseDrag` → `onClose`
 * y `onLongPressFocus` → `onFocus`.
 */
(function () {
  const CLOSE_HOLD_MS = 450;
  /** Hold extra, ya con la ventana apagada, para pasar a mover el acceso. */
  const ARRANGE_AFTER_CLOSE_MS = 420;
  /** Sin ventana abierta: el hold completo entra directo a mover. */
  const ARRANGE_HOLD_MS = 700;
  const HOLD_MOVE_CANCEL_PX = 12;
  /** Después de cerrar, un movimiento claro arranca el arrastre sin esperar. */
  const ARRANGE_MOVE_PX = 16;
  const SUPPRESS_CLICK_MS = 900;

  function isStripBusy() {
    return window.__stripHoldActive === true || window.__stripArrangeActive === true;
  }

  /** Si hay un hold o un arrastre, deja el redibujo de la franja para el final. */
  function deferStripRebuild(fn) {
    if (!isStripBusy() || typeof fn !== 'function') return false;
    window.__stripRebuild = fn;
    return true;
  }

  function flushStripRebuild() {
    const fn = window.__stripRebuild;
    window.__stripRebuild = null;
    if (typeof fn !== 'function') return;
    try {
      fn();
    } catch {
      /* noop */
    }
  }

  function bindIconStripGestures(btn, opts) {
    if (!btn) return () => {};
    const o = opts || {};
    const onClose =
      typeof o.onClose === 'function'
        ? o.onClose
        : typeof o.onCloseDrag === 'function'
          ? o.onCloseDrag
          : null;
    const onArrange = typeof o.onArrange === 'function' ? o.onArrange : null;
    const onFocus =
      typeof o.onFocus === 'function'
        ? o.onFocus
        : typeof o.onLongPressFocus === 'function'
          ? o.onLongPressFocus
          : null;
    const suppressNextActivation =
      typeof o.suppressNextActivation === 'function' ? o.suppressNextActivation : null;

    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let activePointerId = null;
    let committed = false;
    let handedOff = false;
    let holdAborted = false;
    let closeFired = false;
    let arrangeStartTs = 0;
    let arrangeOriginX = 0;
    let arrangeOriginY = 0;

    let closeLabelEl = null;
    let pressRaf = 0;
    let pressStartTs = 0;

    function ensureCloseLabel() {
      if (!onClose && !onArrange) return null;
      if (closeLabelEl && closeLabelEl.isConnected) return closeLabelEl;
      closeLabelEl = document.createElement('span');
      closeLabelEl.className = 'strip-drag-close-pill';
      closeLabelEl.setAttribute('aria-hidden', 'true');
      const icon = document.createElement('span');
      icon.className = 'strip-drag-close-icon';
      icon.textContent = '\u00D7';
      const text = document.createElement('span');
      text.className = 'strip-drag-close-text';
      text.textContent = 'Cerrar';
      closeLabelEl.appendChild(icon);
      closeLabelEl.appendChild(text);
      document.body.appendChild(closeLabelEl);
      positionCloseLabel();
      return closeLabelEl;
    }

    function setPill(kind) {
      const el = ensureCloseLabel();
      if (!el) return;
      const move = kind === 'move';
      el.classList.toggle('is-arrange', move);
      el.classList.remove('is-committing');
      const icon = el.querySelector('.strip-drag-close-icon');
      const text = el.querySelector('.strip-drag-close-text');
      if (icon) icon.textContent = move ? '\u2725' : '\u00D7';
      if (text) text.textContent = move ? 'Mover' : 'Cerrar';
    }

    function positionCloseLabel() {
      if (!closeLabelEl) return;
      const r = btn.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.bottom + 8;
      closeLabelEl.style.left = `${x}px`;
      closeLabelEl.style.top = `${y}px`;
    }

    function removeCloseLabel() {
      if (closeLabelEl) {
        try {
          closeLabelEl.remove();
        } catch {
          /* noop */
        }
        closeLabelEl = null;
      }
    }

    function stopPressAnimation() {
      if (pressRaf) {
        cancelAnimationFrame(pressRaf);
        pressRaf = 0;
      }
    }

    function fullCleanup() {
      stopPressAnimation();
      removeCloseLabel();
    }

    function handOff(e) {
      if (handedOff || holdAborted || !onArrange) return;
      handedOff = true;
      committed = true;
      if (suppressNextActivation) suppressNextActivation();
      fullCleanup();
      const point = {
        pointerId: activePointerId != null ? activePointerId : e && e.pointerId,
        clientX: lastX,
        clientY: lastY,
      };
      try {
        onArrange(point);
      } catch {
        /* noop */
      }
      window.__stripHoldActive = false;
      if (!window.__stripArrangeActive) flushStripRebuild();
    }

    function startHold(e) {
      pressStartTs = performance.now();
      closeFired = false;
      if (onClose) setPill('close');
      else if (onArrange) setPill('move');
      const tick = (now) => {
        pressRaf = 0;
        if (handedOff || holdAborted || activePointerId == null) return;
        if (onClose && !closeFired) {
          const p = Math.min(1, (now - pressStartTs) / CLOSE_HOLD_MS);
          if (closeLabelEl) closeLabelEl.style.setProperty('--press-progress', String(p));
          if (p < 1) {
            pressRaf = requestAnimationFrame(tick);
            return;
          }
          closeFired = true;
          committed = true;
          if (suppressNextActivation) suppressNextActivation();
          try {
            onClose();
          } catch {
            /* noop */
          }
          if (!onArrange) {
            if (closeLabelEl) closeLabelEl.classList.add('is-committing');
            releaseCapture(e);
            setTimeout(fullCleanup, 160);
            return;
          }
          setPill('move');
          if (closeLabelEl) closeLabelEl.style.setProperty('--press-progress', '0');
          arrangeStartTs = now;
          arrangeOriginX = lastX;
          arrangeOriginY = lastY;
        }
        if (onArrange) {
          const origin = closeFired ? arrangeStartTs : pressStartTs;
          const limit = closeFired ? ARRANGE_AFTER_CLOSE_MS : ARRANGE_HOLD_MS;
          const p = Math.min(1, (now - origin) / limit);
          if (closeLabelEl) closeLabelEl.style.setProperty('--press-progress', String(p));
          if (p >= 1) {
            handOff(e);
            return;
          }
        }
        pressRaf = requestAnimationFrame(tick);
      };
      pressRaf = requestAnimationFrame(tick);
    }

    function releaseCapture(e) {
      if (activePointerId == null) return;
      try {
        const id = e && e.pointerId != null ? e.pointerId : activePointerId;
        if (btn.hasPointerCapture(id)) btn.releasePointerCapture(id);
      } catch {
        /* noop */
      }
      activePointerId = null;
    }

    function onPointerDown(e) {
      if (e.button !== 0 || (!onClose && !onArrange)) return;
      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      committed = false;
      handedOff = false;
      holdAborted = false;
      closeFired = false;
      fullCleanup();
      if (onArrange) window.__stripHoldActive = true;
      try {
        btn.setPointerCapture(e.pointerId);
        activePointerId = e.pointerId;
      } catch {
        activePointerId = null;
      }
      startHold(e);
    }

    function onPointerMove(e) {
      if (handedOff || activePointerId == null || e.pointerId !== activePointerId) return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (!closeFired) {
        const dist = Math.hypot(lastX - startX, lastY - startY);
        if (dist > HOLD_MOVE_CANCEL_PX) {
          holdAborted = true;
          fullCleanup();
        } else if (closeLabelEl) {
          positionCloseLabel();
        }
        return;
      }
      if (closeLabelEl) positionCloseLabel();
      if (!onArrange) return;
      const dragged = Math.hypot(lastX - arrangeOriginX, lastY - arrangeOriginY);
      if (dragged > ARRANGE_MOVE_PX) handOff(e);
    }

    function onPointerEnd(e) {
      if (activePointerId != null && e.pointerId !== activePointerId) return;
      if (handedOff) {
        activePointerId = null;
        return;
      }
      const wasHolding = window.__stripHoldActive === true;
      fullCleanup();
      releaseCapture(e);
      if (wasHolding) {
        window.__stripHoldActive = false;
        flushStripRebuild();
      }
    }

    function onContextMenu(e) {
      if (!onFocus) return;
      try {
        e.preventDefault();
      } catch {
        /* noop */
      }
      if (suppressNextActivation) suppressNextActivation();
      try {
        onFocus();
      } catch {
        /* noop */
      }
    }

    btn.addEventListener('pointerdown', onPointerDown);
    btn.addEventListener('pointermove', onPointerMove);
    btn.addEventListener('pointerup', onPointerEnd);
    btn.addEventListener('pointercancel', onPointerEnd);
    btn.addEventListener('contextmenu', onContextMenu);

    return function dispose() {
      btn.removeEventListener('pointerdown', onPointerDown);
      btn.removeEventListener('pointermove', onPointerMove);
      btn.removeEventListener('pointerup', onPointerEnd);
      btn.removeEventListener('pointercancel', onPointerEnd);
      btn.removeEventListener('contextmenu', onContextMenu);
      if (window.__stripHoldActive) {
        window.__stripHoldActive = false;
        flushStripRebuild();
      }
      fullCleanup();
    };
  }

  window.UsualDeskStripGestures = {
    bindIconStripGestures,
    SUPPRESS_CLICK_MS,
    CLOSE_HOLD_MS,
    ARRANGE_AFTER_CLOSE_MS,
    ARRANGE_HOLD_MS,
    deferStripRebuild,
    flushStripRebuild,
    isStripBusy,
  };
})();
