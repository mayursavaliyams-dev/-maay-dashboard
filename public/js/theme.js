(function () {
  'use strict';
  let theme = 'dark';
  try { const saved = localStorage.getItem('ag-interface-theme'); if (saved === 'light' || saved === 'dark') theme = saved; } catch (_) { /* The default also works without browser storage. */ }
  document.documentElement.dataset.theme = theme;
})();
