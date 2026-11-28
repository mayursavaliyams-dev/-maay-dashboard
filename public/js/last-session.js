/* last-session.js — "📼 છેલ્લું session" on a closed-market page (owner 28-11-2026, feature list #1).
   Include in <head> BEFORE the page's own script (it must wrap fetch before the first load).
   Server side: last-session.js keeps the last non-empty market-session answer of the paths in
   config/last-session.json. Here: when the market is closed, a GET to one of those paths is answered from
   that saved copy, and a banner says so with the time it was saved. "Live જુઓ" switches back to the live
   answer (remembered in this browser). Market open → nothing changes. Read only: no write, no Dhan. */
(function () {
  'use strict';
  if (window.agLastSession || !window.fetch) return;
  window.agLastSession = true;
  var orig = window.fetch.bind(window);
  var KEY = 'ag-ls-mode';
  var mode = 'auto';
  try { mode = localStorage.getItem(KEY) || 'auto'; } catch (e) { mode = 'auto'; }
  var status = orig('/api/last-session/status', { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; });
  var shown = { savedAt: null, missing: false, live: false };

  function urlOf(input) {
    var u = typeof input === 'string' ? input : (input && input.url) || (input && input.href) || '';
    try { var x = new URL(u, location.href); return x.origin === location.origin ? x : null; } catch (e) { return null; }
  }
  var ist = function (iso) {
    var t = Date.parse(iso); if (!isFinite(t)) return '—';
    var d = new Date(t + 330 * 60e3).toISOString(); return d.slice(8, 10) + '-' + d.slice(5, 7) + ' ' + d.slice(11, 16) + ' IST';
  };

  function css() {
    if (document.getElementById('ag-ls-css')) return;
    var s = document.createElement('style'); s.id = 'ag-ls-css';
    s.textContent = '.ag-ls{position:sticky;top:0;z-index:8000;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:6px 12px;' +
      'background:var(--warn-bg,#fff7e0);color:var(--warn-text,#8a5a00);border-bottom:1px solid var(--line,#8886);font:12px/1.4 var(--font-ui,system-ui,sans-serif)}' +
      '.ag-ls button{background:var(--panel,#fff);color:var(--text,#111);border:1px solid var(--line,#8886);border-radius:999px;padding:2px 10px;cursor:pointer;font:inherit}' +
      '.ag-ls button:focus-visible{outline:2px solid var(--info,#2563eb);outline-offset:1px}@media print{.ag-ls{display:none}}';
    document.head.appendChild(s);
  }
  function banner() {
    if (!document.body) { document.addEventListener('DOMContentLoaded', banner); return; }
    css();
    var b = document.getElementById('ag-ls');
    if (!b) { b = document.createElement('div'); b.id = 'ag-ls'; b.className = 'ag-ls'; b.setAttribute('role', 'status'); document.body.insertBefore(b, document.body.firstChild); }
    if (shown.live) {
      b.innerHTML = '<span>🔴 બજાર બંધ છે — તમે Live data જુઓ છો (ખાલી હોઈ શકે).</span><button type="button" data-m="auto">📼 છેલ્લું session જુઓ</button>';
    } else if (shown.savedAt) {
      b.innerHTML = '<span>📼 <b>બજાર બંધ છે</b> — આ page <b>છેલ્લા session</b> નો data બતાવે છે (સચવાયો ' + ist(shown.savedAt) + '). Live ભાવ નથી.</span><button type="button" data-m="live">Live જુઓ</button>';
    } else {
      b.innerHTML = '<span>📼 બજાર બંધ છે — છેલ્લા session નો data હજુ સચવાયો નથી (આગલા market session દરમિયાન સચવાશે).</span>';
    }
    b.onclick = function (e) {
      var t = e.target.closest && e.target.closest('button'); if (!t) return;
      try { localStorage.setItem(KEY, t.getAttribute('data-m')); } catch (x) { mode = t.getAttribute('data-m'); }
      location.reload();
    };
  }

  window.fetch = function (input, init) {
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var u = urlOf(input);
    if (method !== 'GET' || !u || u.pathname.indexOf('/api/') !== 0 || u.pathname.indexOf('/api/last-session') === 0) return orig(input, init);
    return status.then(function (st) {
      if (!st || st.open || !st.paths || st.paths.indexOf(u.pathname) < 0) return orig(input, init);
      if (mode === 'live') { shown.live = true; banner(); return orig(input, init); }
      return orig('/api/last-session/get?u=' + encodeURIComponent(u.pathname + u.search), { cache: 'no-store' }).then(function (r) {
        if (!r.ok) { if (!shown.savedAt) { shown.missing = true; banner(); } return orig(input, init); }
        return r.json().then(function (j) {
          if (!shown.savedAt || j.savedAt > shown.savedAt) shown.savedAt = j.savedAt;
          banner();
          return new Response(JSON.stringify(j.body), { status: 200, headers: { 'Content-Type': 'application/json', 'X-Last-Session': String(j.savedAt) } });
        });
      }).catch(function () { return orig(input, init); });
    });
  };
})();
