/**
 * En la franja se ven hasta tres perfiles. Los tres puntos listan todas las
 * sesiones. La zona de arriba es el perfil de la lupa: se arrastra otro ahí,
 * o se usan las flechas, para cambiarlo. La tilde marca las que están en el riel.
 * Tocá una tildada para sacarla del listado horizontal; tocá una sin tilde
 * para mostrarla y activarla.
 */
(function initProfileRailMenu(global) {
  const VISIBLE = 3;
  /** Tope del riel. Quien saca al principal al input pide 2 y se siguen viendo tres. */
  let railCap = VISIBLE;
  const DOTS =
    '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle cx="12" cy="5" r="1.7" fill="currentColor"/>' +
    '<circle cx="12" cy="12" r="1.7" fill="currentColor"/>' +
    '<circle cx="12" cy="19" r="1.7" fill="currentColor"/>' +
    '</svg>';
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

  let openMenu = null;
  let onPointerDown = null;
  let onKey = null;
  let onResize = null;
  /**
   * Keys del riel horizontal; null = default (primeras VISIBLE). Se guarda en
   * main y llega con el estado: si viviera solo en esta ventana, cada ventana
   * mostraría perfiles distintos.
   * @type {string[] | null}
   */
  let railShownKeys = null;
  /** Lo último que mandó esta ventana, hasta que vuelve con el estado. */
  let pendingShown = null;
  let pendingShownTimer = 0;

  function itemKey(item) {
    return item && item.key != null && item.key !== '' ? String(item.key) : '';
  }

  function shownCap() {
    return railCap > 0 ? railCap : VISIBLE;
  }

  function defaultShownKeys(list) {
    const max = shownCap();
    // El riel muestra siempre los primeros `max` por orden, igual en todas las
    // ventanas. Antes se metía acá la cuenta ACTIVA pisando el último slot, y
    // como cada app tiene su propia cuenta activa el riel mostraba un perfil
    // distinto en cada una (incógnito en una, Renova en otra). La activa igual
    // se resalta si está a la vista y siempre queda en el menú de ⋮.
    const visible = list.slice(0, Math.min(max, list.length));
    return visible.map(itemKey).filter(Boolean);
  }

  function ensureShownKeys(list) {
    if (railShownKeys == null) railShownKeys = defaultShownKeys(list);
    const valid = new Set(list.map(itemKey).filter(Boolean));
    railShownKeys = railShownKeys.filter((k) => valid.has(k));
    return railShownKeys;
  }

  function pickVisible(items, editing, limit) {
    const list = Array.isArray(items) ? items.slice() : [];
    if (Number.isFinite(limit) && limit > 0) railCap = Math.floor(limit);
    const max = shownCap();
    if (editing) return { visible: list, overflow: [] };
    if (!list.length) return { visible: [], overflow: [] };

    if (railShownKeys == null && list.length <= max) {
      return { visible: list, overflow: [] };
    }

    const before = railShownKeys == null ? 0 : railShownKeys.length;
    const keys = ensureShownKeys(list);
    const dropped = before - keys.length;
    const want = new Set(keys);
    if (dropped > 0 && keys.length < max) {
      for (const item of list) {
        if (keys.length >= max) break;
        const key = itemKey(item);
        if (!key || want.has(key)) continue;
        keys.push(key);
        want.add(key);
      }
    }
    const visible = list.filter((item) => want.has(itemKey(item)));
    const shown = new Set(visible);
    return { visible, overflow: list.filter((item) => !shown.has(item)) };
  }

  /** @param {unknown} keys `railShown` del estado de main */
  function adoptShown(keys) {
    const next = Array.isArray(keys) ? keys.map((k) => String(k || '')).filter(Boolean) : null;
    const sig = JSON.stringify(next);
    if (pendingShown != null) {
      if (sig !== pendingShown) return;
      pendingShown = null;
      window.clearTimeout(pendingShownTimer);
    }
    railShownKeys = next;
  }

  function persistShown() {
    const api = [global.usualDesk, global.usualDeskShell, global.usualDeskDetached].find(
      (candidate) => candidate && typeof candidate.looseNavSetRailShown === 'function',
    );
    if (!api) return;
    pendingShown = JSON.stringify(railShownKeys);
    window.clearTimeout(pendingShownTimer);
    pendingShownTimer = window.setTimeout(() => {
      pendingShown = null;
    }, 2000);
    api.looseNavSetRailShown(railShownKeys).catch(() => {});
  }

  function seedShownFromItems(items) {
    if (railShownKeys != null) return;
    railShownKeys = (Array.isArray(items) ? items : [])
      .filter((item) => item && item.shown)
      .map(itemKey)
      .filter(Boolean);
  }

  function hideFromRail(key, items) {
    const k = String(key || '');
    if (!k) return false;
    seedShownFromItems(items);
    if (railShownKeys == null) railShownKeys = [];
    if (!railShownKeys.includes(k)) return false;
    railShownKeys = railShownKeys.filter((x) => x !== k);
    persistShown();
    return true;
  }

  function showInRail(key, items) {
    const k = String(key || '');
    if (!k) return false;
    seedShownFromItems(items);
    if (railShownKeys == null) railShownKeys = [];
    railShownKeys = railShownKeys.filter((x) => x !== k);
    railShownKeys.push(k);
    const max = shownCap();
    if (railShownKeys.length > max) {
      railShownKeys = railShownKeys.slice(railShownKeys.length - max);
    }
    persistShown();
    return true;
  }

  function notifyRailChanged() {
    if (typeof global.__dockRefreshProfileRail === 'function') {
      global.__dockRefreshProfileRail();
      return;
    }
    if (typeof global.UsualDeskShellNavProfiles?.render === 'function') {
      /* el shell re-renderiza con el próximo estado; forzamos con el bridge si hay */
    }
  }

  /** Todas las sesiones del riel, con `shown` en las que caben en la franja. */
  function menuItems(split) {
    if (!split || !Array.isArray(split.visible)) return [];
    const shown = new Set(split.visible);
    const all = [...split.visible, ...(Array.isArray(split.overflow) ? split.overflow : [])];
    return all.map((item) => ({ ...item, shown: shown.has(item) }));
  }

  /**
   * El orden guardado puede mezclar partitions y `chrome:<directorio>`.
   * Las que no están en la lista conservan su lugar relativo.
   * @param {Array<object>} items
   * @param {string[] | undefined} order
   */
  function sortByOrder(items, order) {
    const list = Array.isArray(items) ? items : [];
    const keys = Array.isArray(order) ? order.map((key) => String(key || '')).filter(Boolean) : [];
    if (!keys.length || list.length < 2) return list;
    const rank = (item) => {
      const candidates = [];
      if (item && item.key) candidates.push(String(item.key));
      if (item && item.partition) candidates.push(String(item.partition));
      if (item && item.chromeDirectory) candidates.push(`chrome:${item.chromeDirectory}`);
      let best = keys.length;
      for (const key of candidates) {
        const at = keys.indexOf(key);
        if (at >= 0 && at < best) best = at;
      }
      return best;
    };
    return list.slice().sort((a, b) => rank(a) - rank(b));
  }

  /**
   * Listado del menú: el perfil de la búsqueda queda primero.
   * `shown` sigue siendo quién está en el riel horizontal.
   * @param {Array<object>} items
   * @param {{ visible?: object[] } | null | undefined} split
   */
  function menuFromRail(items, split) {
    const list = Array.isArray(items) ? items : [];
    const primary = list.find((item) => item && item.isDefault) || list[0] || null;
    const ordered = primary ? [primary, ...list.filter((item) => item !== primary)] : list.slice();
    const shown = new Set(split && Array.isArray(split.visible) ? split.visible : []);
    return ordered.map((item, index) => ({
      ...item,
      shown: shown.has(item),
      isDefault: index === 0,
    }));
  }

  function popupApi() {
    const candidates = [global.usualDesk, global.usualDeskShell, global.usualDeskDetached];
    return candidates.find((api) => api && typeof api.popupProfileRail === 'function') || null;
  }

  function unbind() {
    if (onPointerDown) document.removeEventListener('pointerdown', onPointerDown, true);
    if (onKey) document.removeEventListener('keydown', onKey);
    if (onResize) window.removeEventListener('resize', onResize);
    onPointerDown = null;
    onKey = null;
    onResize = null;
  }

  function close() {
    if (!openMenu) return;
    openMenu.anchor.setAttribute('aria-expanded', 'false');
    openMenu.anchor.classList.remove('is-open');
    openMenu.menu.remove();
    openMenu = null;
    unbind();
  }

  /**
   * El desplegable sale pegado al componente de perfiles (la lupa y los
   * iconos), de borde a borde, justo debajo de la franja.
   */
  function columnBox(anchor) {
    const chrome =
      document.getElementById('sidebar-chrome') || document.querySelector('.shell-top');
    const leading = document.querySelector('.strip-leading');
    const rail = document.getElementById('loose-nav-accounts');
    const cluster = document.querySelector('.strip-url-cluster');
    const anchorRect = anchor.getBoundingClientRect();
    const rect = [leading, rail, cluster]
      .filter(Boolean)
      .map((el) => el.getBoundingClientRect())
      .find((box) => box.width >= 120 && box.height > 0) || anchorRect;
    const top = chrome
      ? chrome.getBoundingClientRect().bottom
      : rect.bottom;
    const width = Math.max(180, Math.round(rect.width));
    let left = Math.max(0, Math.round(rect.left));
    const limit = Math.max(0, window.innerWidth - width);
    if (left > limit) left = limit;
    return {
      left,
      top: Math.round(top),
      width,
    };
  }

  function position(anchor, menu) {
    const box = columnBox(anchor);
    menu.style.left = `${box.left}px`;
    menu.style.top = `${box.top}px`;
    menu.style.width = `${box.width}px`;
    menu.style.maxWidth = `${box.width}px`;
    menu.style.minWidth = `${box.width}px`;
  }

  function menuRows(menu) {
    return [...menu.querySelectorAll('.profile-rail-menu-item')];
  }

  function defaultSlot(menu) {
    return menu.querySelector(':scope > .profile-rail-slot');
  }

  /** La primera fila queda dentro de la zona del perfil de la lupa. */
  function pinDefaultSlot(menu) {
    const slot = defaultSlot(menu);
    const list = menuRows(menu);
    if (!slot || !list.length) return;
    if (list[0].parentElement !== slot) slot.appendChild(list[0]);
    let anchor = slot;
    for (let i = 1; i < list.length; i += 1) {
      if (list[i].previousElementSibling !== anchor) anchor.after(list[i]);
      anchor = list[i];
    }
  }

  function refreshArrows(menu) {
    const list = menuRows(menu);
    list.forEach((row, index) => {
      const up = row.querySelector('.profile-rail-menu-arrow-up');
      const down = row.querySelector('.profile-rail-menu-arrow-down');
      if (up) up.disabled = index === 0;
      if (down) down.disabled = index === list.length - 1;
    });
  }

  function markDropHot(menu, y) {
    const slot = defaultSlot(menu);
    if (!slot) return;
    const rect = slot.getBoundingClientRect();
    slot.classList.toggle('is-hot', y >= rect.top && y <= rect.bottom);
  }

  /** La fila de arriba es la zona del perfil de la búsqueda. */
  function markDefaultRow(menu) {
    menuRows(menu).forEach((row, index) => {
      const on = index === 0;
      row.classList.toggle('is-default', on);
      const text = row.querySelector('.profile-rail-menu-text');
      let badge = row.querySelector('.profile-rail-menu-badge');
      if (on) {
        if (!badge && text) {
          badge = document.createElement('span');
          badge.className = 'profile-rail-menu-badge';
          badge.textContent = 'Predeterminado';
          const detail = text.querySelector('.profile-rail-menu-detail');
          if (detail) text.insertBefore(badge, detail);
          else text.appendChild(badge);
        }
        row.setAttribute('aria-description', 'Perfil predeterminado de la búsqueda');
      } else if (badge) {
        badge.remove();
        row.removeAttribute('aria-description');
      }
    });
    refreshArrows(menu);
  }

  function moveMenuRow(menu, row, y) {
    const others = menuRows(menu).filter((el) => el !== row);
    const next = others.find((el) => {
      const rect = el.getBoundingClientRect();
      return y < rect.top + rect.height / 2;
    });
    if (next) next.before(row);
    else if (others.length) others[others.length - 1].after(row);
    pinDefaultSlot(menu);
  }

  function menuOrderKeys(menu) {
    return menuRows(menu)
      .map((row) => row.dataset.key || '')
      .filter(Boolean);
  }

  function persistMenuOrder(keys) {
    const api = [global.usualDesk, global.usualDeskShell, global.usualDeskDetached].find(
      (candidate) => candidate && typeof candidate.looseNavReorderProfiles === 'function',
    );
    if (!api || !keys.length) return;
    api.looseNavReorderProfiles(keys).catch(() => {});
  }

  function shiftRow(menu, row, delta) {
    const list = menuRows(menu);
    const index = list.indexOf(row);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= list.length) return;
    const before = menuOrderKeys(menu).join('\n');
    if (delta < 0) list[target].before(row);
    else list[target].after(row);
    pinDefaultSlot(menu);
    markDefaultRow(menu);
    const keys = menuOrderKeys(menu);
    if (keys.join('\n') !== before) persistMenuOrder(keys);
  }

  function bindMenuReorder(menu) {
    /** @type {{ row: HTMLElement, pointerId: number, startY: number, active: boolean, before: string } | null} */
    let drag = null;
    menu.addEventListener('pointerdown', (ev) => {
      const fromArrow = ev.target instanceof Element && ev.target.closest('.profile-rail-menu-arrow');
      if (fromArrow) return;
      const row = ev.target instanceof Element ? ev.target.closest('.profile-rail-menu-item') : null;
      if (!row || ev.button !== 0 || drag) return;
      drag = {
        row,
        pointerId: ev.pointerId,
        startY: ev.clientY,
        active: false,
        before: menuOrderKeys(menu).join('\n'),
      };
      const onMove = (e) => {
        if (!drag || e.pointerId !== drag.pointerId) return;
        if (!drag.active) {
          if (Math.abs(e.clientY - drag.startY) < 5) return;
          drag.active = true;
          drag.row.classList.add('is-dragging');
          menu.classList.add('is-reordering');
        }
        if (e.cancelable) e.preventDefault();
        moveMenuRow(menu, drag.row, e.clientY);
        markDefaultRow(menu);
        markDropHot(menu, e.clientY);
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
        defaultSlot(menu)?.classList.remove('is-hot');
        drag = null;
        if (!moved) return;
        menu.dataset.suppressClick = '1';
        setTimeout(() => {
          delete menu.dataset.suppressClick;
        }, 0);
        const keys = menuOrderKeys(menu);
        if (keys.join('\n') !== before) persistMenuOrder(keys);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    });
  }

  function makeArrows(menu, row) {
    const wrap = document.createElement('span');
    wrap.className = 'profile-rail-menu-arrows';
    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'profile-rail-menu-arrow profile-rail-menu-arrow-up';
    up.setAttribute('aria-label', 'Subir');
    up.innerHTML = ARROW_UP;
    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'profile-rail-menu-arrow profile-rail-menu-arrow-down';
    down.setAttribute('aria-label', 'Bajar');
    down.innerHTML = ARROW_DOWN;
    const onArrow = (delta) => (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      shiftRow(menu, row, delta);
    };
    up.addEventListener('click', onArrow(-1));
    down.addEventListener('click', onArrow(1));
    wrap.append(up, down);
    return wrap;
  }

  function buildMenu(items) {
    const menu = document.createElement('div');
    menu.className = 'profile-rail-menu';
    menu.setAttribute('role', 'menu');
    const slot = document.createElement('div');
    slot.className = 'profile-rail-slot';
    slot.setAttribute('role', 'group');
    slot.setAttribute('aria-label', 'Perfil predeterminado de la búsqueda');
    const kicker = document.createElement('span');
    kicker.className = 'profile-rail-slot-kicker';
    kicker.textContent = 'Perfil predeterminado';
    const hint = document.createElement('span');
    hint.className = 'profile-rail-slot-hint';
    hint.textContent = 'Es el que usa la lupa. Arrastrá otro perfil a esta zona para cambiarlo.';
    slot.append(kicker, hint);
    menu.appendChild(slot);
    items.forEach((item, index) => {
      const btn = document.createElement('div');
      btn.className = 'profile-rail-menu-item';
      btn.setAttribute('role', 'menuitem');
      btn.tabIndex = 0;
      if (item.key) btn.dataset.key = String(item.key);
      if (item.active) btn.classList.add('is-active');
      if (item.shown) btn.classList.add('is-shown');
      if (index === 0) btn.classList.add('is-default');
      const avatar = document.createElement('span');
      avatar.className = 'profile-rail-menu-avatar';
      try {
        const node = item.renderAvatar?.();
        if (node) avatar.appendChild(node);
      } catch {
        /* sin dibujo: queda el nombre */
      }
      const text = document.createElement('span');
      text.className = 'profile-rail-menu-text';
      const label = document.createElement('span');
      label.className = 'profile-rail-menu-label';
      label.textContent = item.label || 'Perfil';
      text.appendChild(label);
      if (index === 0) {
        const badge = document.createElement('span');
        badge.className = 'profile-rail-menu-badge';
        badge.textContent = 'Predeterminado';
        text.appendChild(badge);
        btn.setAttribute('aria-description', 'Perfil predeterminado de la búsqueda');
      }
      if (item.detail) {
        const detail = document.createElement('span');
        detail.className = 'profile-rail-menu-detail';
        detail.textContent = item.detail;
        text.appendChild(detail);
      }
      const check = document.createElement('span');
      check.className = 'profile-rail-menu-check';
      check.setAttribute('aria-hidden', 'true');
      if (item.shown) check.innerHTML = CHECK;
      btn.append(check, avatar, text);
      if (items.length > 1) btn.appendChild(makeArrows(menu, btn));
      btn.addEventListener('click', (ev) => {
        if (ev.target instanceof Element && ev.target.closest('.profile-rail-menu-arrow')) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (menu.dataset.suppressClick === '1') {
          delete menu.dataset.suppressClick;
          return;
        }
        const key = itemKey(item);
        if (btn.classList.contains('is-default')) {
          close();
          item.onSelect?.();
          return;
        }
        if (item.shown) {
          // Tilde de nuevo: se va del riel horizontal.
          close();
          if (key) hideFromRail(key, items);
          notifyRailChanged();
          return;
        }
        close();
        if (key) showInRail(key, items);
        item.onSelect?.();
        notifyRailChanged();
      });
      btn.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        if (ev.target !== btn) return;
        ev.preventDefault();
        btn.click();
      });
      (index === 0 ? slot : menu).appendChild(btn);
    });
    if (items.length > 1) {
      bindMenuReorder(menu);
      refreshArrows(menu);
    }
    return menu;
  }

  function openDom(anchor, items) {
    const menu = buildMenu(items);
    menu.classList.add('is-entering');
    document.body.appendChild(menu);
    openMenu = { menu, anchor };
    anchor.setAttribute('aria-expanded', 'true');
    anchor.classList.add('is-open');
    position(anchor, menu);
    onPointerDown = (ev) => {
      if (!openMenu) return;
      const target = ev.target;
      if (target instanceof Node && (openMenu.menu.contains(target) || openMenu.anchor.contains(target))) return;
      close();
    };
    onKey = (ev) => {
      if (ev.key === 'Escape') close();
    };
    onResize = () => {
      if (!openMenu) return;
      position(openMenu.anchor, openMenu.menu);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    const finishEnter = () => {
      menu.classList.remove('is-entering');
      menu.removeEventListener('animationend', finishEnter);
    };
    menu.addEventListener('animationend', finishEnter);
    requestAnimationFrame(() => {
      if (!openMenu || openMenu.menu !== menu) return;
      position(anchor, menu);
    });
  }

  function applyChoice(items, result) {
    if (result == null || result === '') return;
    const id = typeof result === 'object' ? result.id : result;
    const asDefault = typeof result === 'object' && result.asDefault === true;
    if (id == null || id === '') return;
    const item = items[Number(id)];
    if (!item) return;
    if (asDefault || item.isDefault) {
      item.onSelect?.();
      return;
    }
    const key = itemKey(item);
    if (item.shown) {
      if (key) hideFromRail(key, items);
      notifyRailChanged();
      return;
    }
    if (key) showInRail(key, items);
    item.onSelect?.();
    notifyRailChanged();
  }

  /**
   * Popup hijo sobre el BrowserView (WhatsApp, dock, etc.): mismo slide-in
   * y ancho de columna, sin empujar la página.
   */
  function openOverlay(api, anchor, items) {
    // Por si quedó un inset viejo del menú HTML que empujaba la vista.
    if (typeof global.__dockSetProfileMenuInset === 'function') global.__dockSetProfileMenuInset(0);
    anchor.setAttribute('aria-expanded', 'true');
    anchor.classList.add('is-open');
    const box = columnBox(anchor);
    const root = document.documentElement;
    const payload = {
      x: box.left,
      y: box.top,
      width: box.width,
      uiTheme: root.getAttribute('data-ui-theme') || 'dark',
      canvasTheme: root.getAttribute('data-canvas-theme') || '',
      colorTheme: root.getAttribute('data-color-theme') || '',
      items: items.map((item, index) => ({
        id: index,
        key: item.key || '',
        label: item.label || 'Perfil',
        detail: item.detail || '',
        icon: typeof item.icon === 'string' ? item.icon : '',
        shown: !!item.shown,
        active: !!item.active,
        isDefault: index === 0 || !!item.isDefault,
      })),
    };
    const done = () => {
      anchor.setAttribute('aria-expanded', 'false');
      anchor.classList.remove('is-open');
    };
    api
      .popupProfileRail(payload)
      .then((id) => {
        done();
        applyChoice(items, id);
      })
      .catch(done);
  }

  function toggle(anchor, items) {
    if (!anchor || !items || !items.length) return;
    if (openMenu && openMenu.anchor === anchor) {
      close();
      return;
    }
    close();
    // Sobre BrowserView (WhatsApp / dock navegando) el HTML del strip no tapa
    // la página: usamos popup overlay. Sin API, caemos al menú DOM local.
    const api = popupApi();
    if (api) {
      openOverlay(api, anchor, items);
      return;
    }
    openDom(anchor, items);
  }

  function mountMore(parent, items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'loose-nav-accounts-more';
    btn.setAttribute('aria-label', 'Más perfiles');
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('data-tooltip', 'Más perfiles');
    btn.setAttribute('data-tooltip-placement', 'bottom');
    btn.innerHTML = DOTS;
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      toggle(btn, items);
    });
    parent.appendChild(btn);
    return btn;
  }

  global.UsualDeskProfileRail = {
    VISIBLE,
    adoptShown,
    pickVisible,
    menuItems,
    sortByOrder,
    menuFromRail,
    mountMore,
    close,
    toggle,
    hideFromRail,
    showInRail,
    columnBox,
  };
})(window);
