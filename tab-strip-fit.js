/**
 * Reparte el ancho cuando las pestañas no entran.
 * Todas quedan del mismo ancho y la suma entra en la fila.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.UsualDeskTabStripFit = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const PREFERRED = 220;
  const MIN = 64;
  /** Mientras se cierran pestañas con el mouse, el ancho no se reparte. */
  const CLOSE_HOLD_MS = 3000;
  /**
   * Crecimiento al soltar el cierre. Coincide con --ud-tab-settle en el CSS.
   * Corre aunque Windows tenga las animaciones apagadas: es lo que avisa que la fila se reacomodó.
   */
  const SETTLE_MS = 600;

  function releaseTabWidthHold(strip) {
    if (!strip) return;
    strip.__tabWidthHoldUntil = 0;
    if (strip.__tabWidthHoldTimer) {
      clearTimeout(strip.__tabWidthHoldTimer);
      strip.__tabWidthHoldTimer = 0;
    }
  }

  function eachFlowTab(strip, fn) {
    const sel = strip.__tabFitSelector;
    if (!sel || typeof strip.querySelectorAll !== 'function') return;
    for (const el of strip.querySelectorAll(sel)) {
      if (el.classList.contains('is-pinned') || el.classList.contains('is-composing')) continue;
      fn(el);
    }
  }

  /** Si la fila está creciendo, la deja en el ancho que se ve ahora. */
  function lockSettledWidth(strip) {
    strip.__tabWidthAnimate = false;
    strip.__tabSettleUntil = 0;
    if (strip.__tabWidthSettleTimer) {
      clearTimeout(strip.__tabWidthSettleTimer);
      strip.__tabWidthSettleTimer = 0;
    }
    if (!strip.classList || !strip.classList.contains('is-width-settling')) {
      clearWidthTransition(strip);
      return;
    }
    let seen = 0;
    eachFlowTab(strip, (el) => {
      if (seen || !el.getBoundingClientRect) return;
      seen = Math.round(el.getBoundingClientRect().width) || 0;
    });
    clearWidthTransition(strip);
    if (seen > 0) {
      strip.__tabFitWidth = seen;
      eachFlowTab(strip, (el) => {
        el.style.flex = `0 0 ${seen}px`;
        el.style.width = `${seen}px`;
      });
    }
  }

  function clearWidthTransition(strip) {
    if (!strip) return;
    if (strip.classList) strip.classList.remove('is-width-settling');
    eachFlowTab(strip, (el) => {
      el.style.transition = '';
    });
  }

  /** Crece de `from` a `to`. Si la fila se rearmó a mitad, sigue desde donde iba. */
  function playWidthSettle(strip, flow, from, to) {
    const remain = Math.max(0, (strip.__tabSettleUntil || 0) - Date.now());
    if (remain < 40 || !(to > from) || !flow.length) {
      clearWidthTransition(strip);
      return false;
    }
    const elapsed = SETTLE_MS - Math.min(SETTLE_MS, remain);
    const t = Math.min(1, Math.max(0, elapsed / SETTLE_MS));
    const mid = Math.round(from + (to - from) * t);
    const ease = `width ${remain}ms cubic-bezier(0.16, 1, 0.3, 1), flex-basis ${remain}ms cubic-bezier(0.16, 1, 0.3, 1)`;
    if (strip.classList.contains('is-width-settling')) strip.classList.remove('is-width-settling');
    for (const el of flow) {
      el.style.transition = 'none';
      el.style.flex = `0 0 ${mid}px`;
      el.style.width = `${mid}px`;
    }
    void flow[0].offsetWidth;
    if (strip.style && strip.style.setProperty) strip.style.setProperty('--ud-tab-settle', remain + 'ms');
    strip.classList.add('is-width-settling');
    for (const el of flow) el.style.transition = ease;
    void flow[0].offsetWidth;
    for (const el of flow) {
      el.style.flex = `0 0 ${to}px`;
      el.style.width = `${to}px`;
    }
    return true;
  }

  /** Ancho y cantidad reales al hacer clic, antes de que la fila se vuelva a armar. */
  function rememberFlowBox(strip) {
    let width = 0;
    let count = 0;
    eachFlowTab(strip, (el) => {
      count += 1;
      if (width || !el.getBoundingClientRect) return;
      width = Math.round(el.getBoundingClientRect().width) || 0;
    });
    if (count > 0) strip.__tabFitFlowCount = count;
    if (width > 0) strip.__tabFitWidth = width;
  }

  /**
   * Congela el ancho actual. Cada llamada reinicia los 3 segundos.
   * Al cumplirse, las pestañas crecen animadas hasta el ancho repartido.
   * @param {HTMLElement | null} strip
   */
  function holdTabWidths(strip) {
    if (!strip) return;
    lockSettledWidth(strip);
    rememberFlowBox(strip);
    strip.__tabWidthHoldUntil = Date.now() + CLOSE_HOLD_MS;
    if (strip.__tabWidthHoldTimer) clearTimeout(strip.__tabWidthHoldTimer);
    strip.__tabWidthHoldTimer = setTimeout(() => {
      strip.__tabWidthHoldTimer = 0;
      strip.__tabWidthHoldUntil = 0;
      const sel = strip.__tabFitSelector;
      if (!sel) return;
      strip.__tabWidthAnimate = true;
      fitTabStrip(strip, sel);
    }, CLOSE_HOLD_MS);
  }

  /**
   * @param {number} count
   * @param {number} available
   * @param {number} [preferred]
   * @param {number} [minWidth]
   * @returns {number[]}
   */
  function tabStripWidths(count, available, preferred) {
    const n = count | 0;
    if (n <= 0) return [];
    const pref = Math.max(1, preferred == null ? PREFERRED : preferred);
    const room = Math.max(n, Math.floor(Number.isFinite(available) ? available : n * pref));
    if (room >= n * pref) return Array(n).fill(pref);
    const each = Math.max(1, Math.floor(room / n));
    return new Array(n).fill(each);
  }

  /** Parte la dirección: el esquema casi no se ve, el dominio va en negrita y el resto más fino. */
  function splitAddress(raw) {
    const value = String(raw || '').trim();
    if (!value) return null;
    const match = value.match(/^(https?:\/\/)([^/]*)(.*)$/i);
    if (!match) return { scheme: '', host: value, rest: '' };
    return { scheme: match[1], host: match[2], rest: match[3] };
  }

  function paintAddressFace(el, raw, favicon) {
    if (!el) return;
    const parts = splitAddress(raw);
    el.replaceChildren();
    if (!parts || (!parts.host && !parts.rest)) {
      el.classList.add('is-empty');
      return;
    }
    el.classList.remove('is-empty');
    const icon = typeof favicon === 'string' && /^(https?:|data:)/i.test(favicon) ? favicon : '';
    if (icon) {
      const img = document.createElement('img');
      img.className = 'omnibox-favicon';
      img.alt = '';
      img.src = icon;
      img.addEventListener('error', () => img.remove());
      el.appendChild(img);
    }
    if (parts.scheme) {
      const scheme = document.createElement('span');
      scheme.className = 'omnibox-scheme';
      scheme.textContent = parts.scheme;
      el.appendChild(scheme);
    }
    const host = document.createElement('span');
    host.className = 'omnibox-host';
    host.textContent = parts.host;
    el.appendChild(host);
    if (parts.rest) {
      const rest = document.createElement('span');
      rest.className = 'omnibox-rest';
      rest.textContent = parts.rest;
      el.appendChild(rest);
    }
  }

  /**
   * @param {HTMLElement | null} strip
   * @param {string} tabSelector
   */
  function fitTabStrip(strip, tabSelector) {
    if (!strip || !strip.parentElement) return;
    strip.__tabFitSelector = tabSelector;
    const animateRelease = strip.__tabWidthAnimate === true;
    strip.__tabWidthAnimate = false;
    const cluster = strip.parentElement;
    if (cluster.clientWidth < 8) return;

    const tabs = [...strip.querySelectorAll(tabSelector)];
    const fixed = [];
    const flow = [];
    for (const el of tabs) {
      if (el.classList.contains('is-pinned') || el.classList.contains('is-composing')) fixed.push(el);
      else flow.push(el);
    }
    for (const el of fixed) {
      el.style.width = '';
      el.style.flex = el.classList.contains('is-composing') ? '0 0 320px' : '0 0 auto';
    }

    const stripStyle = getComputedStyle(strip);
    const gap = parseFloat(stripStyle.columnGap || stripStyle.gap) || 0;
    const clusterStyle = getComputedStyle(cluster);
    const clusterGap = parseFloat(clusterStyle.columnGap || clusterStyle.gap) || 0;
    const kids = [...cluster.children];
    let taken = 0;
    for (const kid of kids) {
      if (kid !== strip) taken += kid.offsetWidth;
    }
    if (kids.length > 1) taken += clusterGap * (kids.length - 1);

    const pad = (parseFloat(stripStyle.paddingLeft) || 0) + (parseFloat(stripStyle.paddingRight) || 0);
    const fixedW = fixed.reduce((sum, el) => sum + el.offsetWidth, 0);
    const gaps = Math.max(0, tabs.length - 1) * gap;
    const available = cluster.clientWidth - taken - pad - fixedW - gaps;
    const prevCount = strip.__tabFitFlowCount || 0;
    const frozen = strip.__tabFitWidth || 0;
    const holding = (strip.__tabWidthHoldUntil || 0) > Date.now();
    let widths;
    if (holding && flow.length > 0 && flow.length <= prevCount && frozen > 0) {
      if (frozen * flow.length <= available) widths = new Array(flow.length).fill(frozen);
      else widths = tabStripWidths(flow.length, available);
    } else {
      if (holding && flow.length > prevCount) releaseTabWidthHold(strip);
      widths = tabStripWidths(flow.length, available);
    }
    if (widths.length) strip.__tabFitWidth = widths[0];
    strip.__tabFitFlowCount = flow.length;
    const to = widths[0] || 0;
    const grew = to > frozen && frozen > 0;
    if (animateRelease && grew) {
      strip.__tabSettleFrom = frozen;
      strip.__tabSettleUntil = Date.now() + SETTLE_MS;
      if (strip.__tabWidthSettleTimer) clearTimeout(strip.__tabWidthSettleTimer);
      strip.__tabWidthSettleTimer = setTimeout(() => {
        strip.__tabWidthSettleTimer = 0;
        strip.__tabSettleUntil = 0;
        if ((strip.__tabWidthHoldUntil || 0) > Date.now()) return;
        clearWidthTransition(strip);
      }, SETTLE_MS + 80);
    } else if (!animateRelease && prevCount > 0 && flow.length > prevCount) {
      strip.__tabSettleUntil = 0;
      if (strip.__tabWidthSettleTimer) {
        clearTimeout(strip.__tabWidthSettleTimer);
        strip.__tabWidthSettleTimer = 0;
      }
    }
    const settling = (strip.__tabSettleUntil || 0) > Date.now();
    const from = strip.__tabSettleFrom || 0;
    const missing = flow.some((el) => el.style.width !== `${to}px`);
    if (settling && to > from && missing) {
      if (playWidthSettle(strip, flow, from, to)) return;
    } else if (!settling) {
      clearWidthTransition(strip);
    }
    if (settling && !missing) return;
    flow.forEach((el, i) => {
      const w = widths[i];
      el.style.flex = `0 0 ${w}px`;
      el.style.width = `${w}px`;
    });
  }

  /** @param {HTMLElement | null} strip */
  function watchTabStrip(strip, tabSelector) {
    if (!strip || !strip.parentElement || strip.__tabFitWatch) return;
    strip.__tabFitWatch = true;
    const cluster = strip.parentElement;
    const run = () => fitTabStrip(strip, tabSelector);
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(run);
      observer.observe(cluster);
    } else {
      window.addEventListener('resize', run);
    }
  }

  /** URL ya no es columna lateral: leading = contenido; no sincronizar anchos. */
  function alignStripLeading() {
    if (typeof document === 'undefined') return;
    document.documentElement.style.removeProperty('--ud-strip-lead-w');
  }

  /** @deprecated La dirección es fila completa; no hay split. */
  function bindUrlColumnSplit() {
    /* no-op */
  }

  return {
    fitTabStrip,
    holdTabWidths,
    tabStripWidths,
    watchTabStrip,
    bindUrlColumnSplit,
    alignStripLeading,
    paintAddressFace,
    PREFERRED,
    MIN,
    CLOSE_HOLD_MS,
  };
});
