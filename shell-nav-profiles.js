/**
 * Riel de perfiles en la franja de ventanas web (web-shell / detached):
 * mismos iconos que en el dock, a la izquierda del divider de acento.
 * Clic abre la navegación suelta con esa sesión en el dock.
 */
(function initShellNavProfiles(global) {
  const INCOGNITO_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M4 11.5 7.2 6.8A3 3 0 0 1 9.7 5.5h4.6a3 3 0 0 1 2.5 1.3L20 11.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M3.5 11h17" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
    '<circle cx="7.5" cy="16" r="2.6" stroke="currentColor" stroke-width="1.8"/>' +
    '<circle cx="16.5" cy="16" r="2.6" stroke="currentColor" stroke-width="1.8"/>' +
    '<path d="M10.1 16c1.2-.7 2.6-.7 3.8 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
    '</svg>';

  function bridge() {
    if (global.usualDeskShell) return global.usualDeskShell;
    if (global.usualDeskDetached) return global.usualDeskDetached;
    return null;
  }

  function profileHue(seed) {
    const s = String(seed || '');
    let h = 0;
    for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return 20 + (h % 300);
  }

  function profileAvatar(opts) {
    if (opts.incognito) {
      const glyph = document.createElement('span');
      glyph.className = 'loose-nav-account-incognito';
      glyph.innerHTML = INCOGNITO_SVG;
      return glyph;
    }
    if (opts.avatar && String(opts.avatar).startsWith('data:image/')) {
      const img = document.createElement('img');
      img.src = opts.avatar;
      img.alt = '';
      return img;
    }
    const letter = document.createElement('span');
    letter.className = 'loose-nav-account-letter';
    letter.textContent = (opts.label || '?').trim().charAt(0).toUpperCase() || '?';
    letter.style.setProperty('--loose-nav-profile-hue', String(profileHue(opts.seed)));
    return letter;
  }

  function accountButton(opts) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'loose-nav-account';
    if (opts.partition) btn.dataset.partition = opts.partition;
    if (opts.incognito) btn.dataset.incognito = '1';
    btn.title = opts.tooltip;
    btn.setAttribute('aria-label', opts.tooltip);
    btn.setAttribute('aria-pressed', opts.active ? 'true' : 'false');
    if (opts.active) btn.classList.add('is-active');
    if (opts.isDefault) btn.classList.add('is-default');
    btn.appendChild(profileAvatar(opts));

    btn.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.stopPropagation();
      opts.onClick?.();
    });
    if (opts.onSetDefault) {
      btn.addEventListener('contextmenu', (ev) => {
        if (opts.isDefault) return;
        ev.preventDefault();
        ev.stopPropagation();
        opts.onSetDefault();
      });
    }
    return btn;
  }

  function render(state) {
    const rail = document.getElementById('loose-nav-accounts');
    if (!rail) return;
    const accounts = (state && state.accounts && state.accounts.accounts) || [];
    const chrome = (state && state.accounts && state.accounts.chrome) || [];
    const counts = (state && state.tabCounts) || {};
    const defaultPartition = (state && state.defaultProfile && state.defaultProfile.partition) || '';
    const navActive = !!(state && state.active);
    const api = bridge();

    global.UsualDeskProfileRail?.close();
    rail.innerHTML = '';
    const railItems = [];
    const remember = (opts) => {
      railItems.push({
        key: opts.key,
        active: !!opts.active,
        isDefault: !!opts.isDefault,
        partition: typeof opts.partition === 'string' ? opts.partition : '',
        label: opts.label,
        detail: opts.menuDetail || '',
        icon: typeof opts.avatar === 'string' && opts.avatar.startsWith('data:image/') ? opts.avatar : '',
        renderAvatar: () => profileAvatar(opts),
        onSelect: opts.onClick,
        mount: () => accountButton(opts),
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
        menuDetail: [a.incognito ? 'Incógnito' : a.name ? a.email : '', tabsLabel]
          .filter(Boolean)
          .join(' · '),
        tooltip: `${who} · ${tabsLabel} · ${isDefault ? 'perfil principal' : 'clic derecho: dejar como principal'}`,
        avatar: a.avatar,
        seed: a.email || a.partition,
        incognito: !!a.incognito,
        active: navActive && a.partition === state.activePartition,
        isDefault,
        partition: a.partition,
        onClick: () => api?.looseNavUseAccount?.({ partition: a.partition }),
        onSetDefault: () => api?.looseNavSetDefaultProfile?.({ partition: a.partition }),
      });
    }
    for (const c of chrome) {
      const who = c.email || c.name;
      remember({
        key: `chrome:${c.directory}`,
        label: c.email || c.name,
        menuDetail: 'Perfil de Chrome · se trae a inplaize la primera vez que lo usás',
        tooltip: `${who} · traer desde Chrome · clic derecho: dejar como principal`,
        avatar: c.avatar,
        seed: c.email || c.name,
        incognito: false,
        active: false,
        isDefault: false,
        onClick: () => api?.looseNavUseAccount?.({ chromeDirectory: c.directory }),
        onSetDefault: () => api?.looseNavSetDefaultProfile?.({ chromeDirectory: c.directory }),
      });
    }
    const sorted = global.UsualDeskProfileRail?.sortByOrder(railItems, state && state.profileOrder) || railItems;
    const editing = document.documentElement.getAttribute('data-profiles-edit') === 'on';
    const primary = sorted.find((item) => item.isDefault) || sorted[0] || null;
    const rest = primary && !editing ? sorted.filter((item) => item !== primary) : sorted;
    global.UsualDeskStripProfileSearch?.sync({
      profile: editing ? null : primary,
      mountAvatar: primary && !editing ? () => primary.mount() : null,
      onSubmit: (value) => {
        global.UsualDeskStripProfileSearch?.setOpen(false);
        delete document.documentElement.dataset.profileLupa;
        document.querySelector('#strip-profile-search .loose-nav-account')?.classList.add('is-active');
        const partition = primary && primary.partition ? primary.partition : '';
        api?.looseNavNewTab?.(value, partition ? { partition } : undefined);
      },
      editing,
    });
    global.UsualDeskProfileRail?.adoptShown(state && state.railShown);
    const split = global.UsualDeskProfileRail
      ? global.UsualDeskProfileRail.pickVisible(rest, editing, editing ? undefined : 2)
      : { visible: rest, overflow: [] };
    for (const item of split.visible) rail.appendChild(item.mount());
    if (global.UsualDeskProfileRail && sorted.length > 1) {
      global.UsualDeskProfileRail.mountMore(rail, global.UsualDeskProfileRail.menuFromRail(sorted, split));
    }
    document.getElementById('strip-search')?.classList.remove('is-guest-active');
  }

  global.__dockRefreshProfileRail = () => {
    const api = bridge();
    if (typeof api?.looseNavGetState === 'function') {
      api.looseNavGetState()
        .then((s) => {
          if (s) render(s);
        })
        .catch(() => {});
      return;
    }
    render({});
  };

  function init() {
    const api = bridge();
    if (!api) return;
    if (typeof api.onLooseNavState === 'function') {
      api.onLooseNavState((s) => render(s || {}));
    }
    if (typeof api.looseNavGetState === 'function') {
      api.looseNavGetState()
        .then((s) => {
          if (s) render(s);
        })
        .catch(() => {});
    }
  }

  global.UsualDeskShellNavProfiles = { init, render };
})(window);
