'use strict';

(function initProfileRailPopup() {
  const CHECK =
    '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M5 12.5 10 17.5 19 7" fill="none" stroke="currentColor" stroke-width="2.4" ' +
    'stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';
  const ARROW_UP =
    '<svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M6 14.5 12 8.5 18 14.5" fill="none" stroke="currentColor" stroke-width="2.6" ' +
    'stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';
  const ARROW_DOWN =
    '<svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M6 9.5 12 15.5 18 9.5" fill="none" stroke="currentColor" stroke-width="2.6" ' +
    'stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  const menu = document.getElementById('menu');
  const api = window.profileRailPopup;
  if (!menu || !api) return;

  function rows() {
    return [...menu.querySelectorAll('.item')];
  }

  function slotEl() {
    return menu.querySelector(':scope > .slot');
  }

  /** La primera fila queda dentro de la zona del perfil de la lupa. */
  function pinDefaultSlot() {
    const slot = slotEl();
    const list = rows();
    if (!slot || !list.length) return;
    if (list[0].parentElement !== slot) slot.appendChild(list[0]);
    let anchor = slot;
    for (let i = 1; i < list.length; i += 1) {
      if (list[i].previousElementSibling !== anchor) anchor.after(list[i]);
      anchor = list[i];
    }
  }

  function refreshArrows() {
    const list = rows();
    list.forEach((row, index) => {
      const up = row.querySelector('.arrow-up');
      const down = row.querySelector('.arrow-down');
      if (up) up.disabled = index === 0;
      if (down) down.disabled = index === list.length - 1;
    });
  }

  function markDropHot(y) {
    const slot = slotEl();
    if (!slot) return;
    const rect = slot.getBoundingClientRect();
    slot.classList.toggle('is-hot', y >= rect.top && y <= rect.bottom);
  }

  /** La primera fila es la zona del perfil que usa la búsqueda de la barra. */
  function markDefault() {
    rows().forEach((row, index) => {
      const on = index === 0;
      row.classList.toggle('is-default', on);
      const text = row.querySelector('.text');
      let badge = row.querySelector('.badge');
      if (on) {
        if (!badge && text) {
          badge = document.createElement('span');
          badge.className = 'badge';
          badge.textContent = 'Predeterminado';
          const detail = text.querySelector('.detail');
          if (detail) text.insertBefore(badge, detail);
          else text.appendChild(badge);
        }
        row.setAttribute('aria-description', 'Perfil predeterminado de la búsqueda');
      } else if (badge) {
        badge.remove();
        row.removeAttribute('aria-description');
      }
    });
    refreshArrows();
  }

  function moveRow(row, y) {
    const others = rows().filter((el) => el !== row);
    const next = others.find((el) => {
      const rect = el.getBoundingClientRect();
      return y < rect.top + rect.height / 2;
    });
    if (next) next.before(row);
    else if (others.length) others[others.length - 1].after(row);
    pinDefaultSlot();
  }

  function orderKeys() {
    return rows()
      .map((row) => row.dataset.key || '')
      .filter(Boolean);
  }

  function shiftRow(row, delta) {
    const list = rows();
    const index = list.indexOf(row);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= list.length) return;
    const before = orderKeys().join('\n');
    if (delta < 0) list[target].before(row);
    else list[target].after(row);
    pinDefaultSlot();
    markDefault();
    const keys = orderKeys();
    if (keys.join('\n') === before || typeof api.reorder !== 'function') return;
    if (typeof api.hold === 'function') api.hold();
    api.reorder(keys);
  }

  function makeArrows(row) {
    const wrap = document.createElement('span');
    wrap.className = 'arrows';
    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'arrow arrow-up';
    up.setAttribute('aria-label', 'Subir');
    up.innerHTML = ARROW_UP;
    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'arrow arrow-down';
    down.setAttribute('aria-label', 'Bajar');
    down.innerHTML = ARROW_DOWN;
    const onArrow = (delta) => (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      shiftRow(row, delta);
    };
    up.addEventListener('click', onArrow(-1));
    down.addEventListener('click', onArrow(1));
    wrap.append(up, down);
    return wrap;
  }

  function bindReorder() {
    /** @type {{ row: HTMLElement, pointerId: number, startY: number, active: boolean, before: string } | null} */
    let drag = null;
    menu.addEventListener('pointerdown', (ev) => {
      const fromArrow = ev.target instanceof Element && ev.target.closest('.arrow');
      if (fromArrow) return;
      const row = ev.target instanceof Element ? ev.target.closest('.item') : null;
      if (!row || ev.button !== 0 || drag) return;
      drag = {
        row,
        pointerId: ev.pointerId,
        startY: ev.clientY,
        active: false,
        before: orderKeys().join('\n'),
      };
      const onMove = (e) => {
        if (!drag || e.pointerId !== drag.pointerId) return;
        if (!drag.active) {
          if (Math.abs(e.clientY - drag.startY) < 5) return;
          drag.active = true;
          drag.row.classList.add('is-dragging');
          menu.classList.add('is-reordering');
          try {
            drag.row.setPointerCapture(e.pointerId);
          } catch {
            /* la ventana igual recibe el movimiento */
          }
          if (typeof api.hold === 'function') api.hold();
        }
        if (e.cancelable) e.preventDefault();
        moveRow(drag.row, e.clientY);
        markDefault();
        markDropHot(e.clientY);
      };
      const finish = (e) => {
        if (!drag || (e && e.pointerId != null && e.pointerId !== drag.pointerId)) return;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        const moved = drag.active;
        const before = drag.before;
        drag.row.classList.remove('is-dragging');
        menu.classList.remove('is-reordering');
        slotEl()?.classList.remove('is-hot');
        drag = null;
        if (!moved) return;
        menu.dataset.suppressClick = '1';
        setTimeout(() => {
          delete menu.dataset.suppressClick;
        }, 0);
        const keys = orderKeys();
        if (keys.join('\n') !== before && typeof api.reorder === 'function') api.reorder(keys);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    });
  }

  const UI_THEMES = new Set([
    'light',
    'sand',
    'mint',
    'lavender',
    'sky',
    'dark',
    'midnight',
    'neon',
    'forest',
    'sunset',
  ]);
  const LIGHT_THEMES = new Set(['light', 'sand', 'mint', 'lavender', 'sky']);
  const COLOR_THEMES = new Set(['indigo', 'violet', 'blue', 'teal', 'amber', 'rose']);

  /** El popup no comparte el localStorage de la ventana: el tema llega en el payload. */
  function applyTheme(data) {
    const root = document.documentElement;
    const ui = data && UI_THEMES.has(data.uiTheme) ? data.uiTheme : 'dark';
    root.setAttribute('data-ui-theme', ui);
    if ((data && data.canvasTheme === 'light') || LIGHT_THEMES.has(ui)) {
      root.setAttribute('data-canvas-theme', 'light');
    } else {
      root.removeAttribute('data-canvas-theme');
    }
    const color = data && COLOR_THEMES.has(data.colorTheme) ? data.colorTheme : '';
    if (color) root.setAttribute('data-color-theme', color);
    else root.removeAttribute('data-color-theme');
  }

  function paint(data) {
    applyTheme(data);
    const items = Array.isArray(data && data.items) ? data.items : [];
    const defaultAt = items.findIndex((item) => item && item.isDefault);
    if (defaultAt > 0) items.unshift(items.splice(defaultAt, 1)[0]);
    menu.innerHTML = '';
    const slot = document.createElement('div');
    slot.className = 'slot';
    slot.setAttribute('role', 'group');
    slot.setAttribute('aria-label', 'Perfil predeterminado de la búsqueda');
    const kicker = document.createElement('span');
    kicker.className = 'slot-kicker';
    kicker.textContent = 'Perfil predeterminado';
    const hint = document.createElement('span');
    hint.className = 'slot-hint';
    hint.textContent = 'Es el que usa la lupa. Arrastrá otro perfil a esta zona para cambiarlo.';
    slot.append(kicker, hint);
    menu.appendChild(slot);
    items.forEach((item, index) => {
      const btn = document.createElement('div');
      btn.className = 'item' + (item.active ? ' is-active' : '') + (index === 0 ? ' is-default' : '');
      btn.setAttribute('role', 'menuitem');
      btn.tabIndex = 0;
      if (item.key) btn.dataset.key = String(item.key);
      btn.dataset.id = String(item.id);

      const check = document.createElement('span');
      check.className = 'check';
      check.setAttribute('aria-hidden', 'true');
      if (item.shown) check.innerHTML = CHECK;

      const avatar = document.createElement('span');
      avatar.className = 'avatar';
      if (typeof item.icon === 'string' && item.icon.startsWith('data:image/')) {
        const img = document.createElement('img');
        img.src = item.icon;
        img.alt = '';
        avatar.appendChild(img);
      } else {
        avatar.textContent = String(item.label || '?').trim().charAt(0).toUpperCase() || '?';
      }

      const text = document.createElement('span');
      text.className = 'text';
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = item.label || 'Perfil';
      text.appendChild(label);
      if (index === 0) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = 'Predeterminado';
        text.appendChild(badge);
        btn.setAttribute('aria-description', 'Perfil predeterminado de la búsqueda');
      }
      if (item.detail) {
        const detail = document.createElement('span');
        detail.className = 'detail';
        detail.textContent = item.detail;
        text.appendChild(detail);
      }

      btn.append(check, avatar, text);
      if (items.length > 1) btn.appendChild(makeArrows(btn));
      btn.addEventListener('click', (ev) => {
        if (ev.target instanceof Element && ev.target.closest('.arrow')) return;
        if (menu.dataset.suppressClick === '1') {
          delete menu.dataset.suppressClick;
          return;
        }
        api.choose({ id: item.id, asDefault: btn.classList.contains('is-default') });
      });
      btn.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        if (ev.target !== btn) return;
        ev.preventDefault();
        btn.click();
      });
      (index === 0 ? slot : menu).appendChild(btn);
    });
    if (items.length > 1 && menu.dataset.reorderBound !== '1') {
      menu.dataset.reorderBound = '1';
      bindReorder();
    }
    refreshArrows();

    requestAnimationFrame(() => {
      const h = Math.ceil(menu.getBoundingClientRect().height);
      api.reportHeight(h);
    });
  }

  api.onData(paint);
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') api.cancel();
  });
  api.ready();
})();
