'use strict';

/**
 * Vista de la barra (juntas o clásica) y esquinas de la interfaz.
 * El CSS lee data-tab-layout y data-tab-shape en <html>.
 * El preload pinta esos atributos antes del primer frame; este script
 * los mantiene y deja apply/get para Configuración.
 */
(function () {
  const root = document.documentElement;
  let layout = root.getAttribute('data-tab-layout') === 'stack' ? 'stack' : 'side';
  let shape = root.getAttribute('data-tab-shape') === 'rounded' ? 'rounded' : 'square';

  if (!root.hasAttribute('data-tab-layout')) {
    try {
      const storedLayout = localStorage.getItem('inplaize.tabBarLayout');
      const storedShape = localStorage.getItem('inplaize.tabShape');
      if (storedLayout === 'stack' || storedLayout === 'side') layout = storedLayout;
      if (storedShape === 'rounded' || storedShape === 'square') shape = storedShape;
    } catch {
      /* sin almacenamiento: la vista de hoy */
    }
  }

  function paint() {
    root.setAttribute('data-tab-layout', layout);
    root.setAttribute('data-tab-shape', shape);
    try {
      localStorage.setItem('inplaize.tabBarLayout', layout);
      localStorage.setItem('inplaize.tabShape', shape);
    } catch {
      /* el valor igual queda en el documento */
    }
  }

  paint();

  function get() {
    return { tabBarLayout: layout, tabShape: shape };
  }

  function apply(prefs) {
    const src = prefs && typeof prefs === 'object' ? prefs : {};
    if (src.tabBarLayout === 'stack' || src.tabBarLayout === 'side') layout = src.tabBarLayout;
    if (src.tabShape === 'rounded' || src.tabShape === 'square') shape = src.tabShape;
    paint();
    return get();
  }

  window.InplaizeTabChrome = { get, apply };
})();
