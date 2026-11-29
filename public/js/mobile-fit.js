/* mobile-fit.js — phone layout for every wide table (owner 28-11-2026, feature list #10).
   One loader: rail.js. Only on a phone (≤ 600 px wide): measured 28-11 at 390 px, 66 tables on 42 pages were
   wider than the screen and had to be dragged sideways. Such a table is handed to the shared table helper
   (UIKit.table → /js/ui-table.js, docs/231), whose phone view turns each row into a CARD: title, key numbers and
   a chevron that unfolds every other column (nothing is dropped). The page keeps its data, sort and filters;
   the helper follows every re-render. Desktop is not touched. Tables a page already enhanced (.uit) are skipped.
   Phone extras: inputs at 16 px (no zoom-on-focus), tap targets ≥ 32 px, images/canvas never wider than the screen.
   Opt out per browser: localStorage 'ag-mobile-cards' = 'off'. Read only — no fetch, no write.

   Feature #3 (owner 28-11, "દરેક table માં એકસરખાં સાધનો"): on a DESKTOP the same helper is given to every data
   table (≥ 4 header cells, ≥ 5 rows) that does not have it yet, so each one carries the same toolbar: quick row
   filter, column chooser, density, CSV of what is shown, sticky header + first column, and click-to-sort on the
   headers — sort only when the page does not sort itself (its headers already show a pointer / data-k / data-sort).
   A table marked data-no-tools is left alone. Opt out per browser: localStorage 'ag-table-tools' = 'off'. */
(function () {
  'use strict';
  if (window.agMobileFit || location.pathname === '/hub.html' || document.documentElement.hasAttribute('data-retired')) return;
  window.agMobileFit = true;
  var agc = function (tag, e, why) { if (window.agCatch) window.agCatch(tag, e, why); };
  var PHONE = window.matchMedia ? window.matchMedia('(max-width:600px)') : null;
  var off = false;
  var offDesk = false;
  try { off = localStorage.getItem('ag-mobile-cards') === 'off'; offDesk = localStorage.getItem('ag-table-tools') === 'off'; } catch (e) { agc('mobile-fit.read', e, 'storage blocked: cards and table tools stay on'); }

  function css() {
    if (document.getElementById('ag-mf-css')) return;
    var s = document.createElement('style'); s.id = 'ag-mf-css';
    s.textContent = '@media (max-width:600px){' +
      'input,select,textarea{font-size:16px!important}' +
      'button,.btn,select{min-height:32px}' +
      'img,canvas,video{max-width:100%;height:auto}' +
      'pre{white-space:pre-wrap;word-break:break-word}' +
      /* S2 29-11 table standard: a table with no data rows (weekend / before the open) shows its message, not 16 headers */
      'table.ag-mf-empty thead{display:none}table.ag-mf-empty{width:100%!important;min-width:0!important}table.ag-mf-empty td{white-space:normal!important}' +
      /* light cards (S2 29-11): pages without the shared kit — each row a block, each cell "label  value" */
      'table.ag-mf-cards{width:100%!important;min-width:0!important;border-collapse:separate!important}table.ag-mf-cards thead,table.ag-mf-cards tr.ag-mf-hd{display:none!important}' +
      'table.ag-mf-cards,table.ag-mf-cards tbody,table.ag-mf-cards tr,table.ag-mf-cards td{display:block!important;width:100%!important;box-sizing:border-box}' +
      'table.ag-mf-cards tr{border:1px solid var(--line,var(--border,#8884));border-radius:8px;margin:0 0 8px;padding:4px 8px;background:var(--panel,transparent)}' +
      'table.ag-mf-cards td{display:flex!important;justify-content:space-between;align-items:baseline;gap:10px;border:0!important;padding:3px 0!important;text-align:right!important;white-space:normal!important;overflow-wrap:anywhere}' +
      'table.ag-mf-cards td[data-label]::before{content:attr(data-label);color:var(--muted,#888);font-size:11px;text-align:left;flex:0 0 40%;white-space:normal}' +
      'table.ag-mf-cards td:first-child{font-weight:700}table.ag-mf-cards tr.ag-mf-msg td{display:block!important;text-align:left!important}table.ag-mf-cards tr.ag-mf-msg td::before{content:none}' +
      '}';
    document.head.appendChild(s);
  }

  /* the card rules live in /css/app.css (UI-TABLE block). Many pages load only tokens.css, so the helper ran but no
     card showed. Copy just that block from the one source (no second copy to drift); a page with app.css needs nothing. */
  var cardCss = null;
  function ensureCardCss() {
    if (cardCss) return cardCss;
    if (document.querySelector('link[href*="/css/app.css"]')) return (cardCss = Promise.resolve(true));
    cardCss = fetch('/css/app.css', { cache: 'force-cache' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
      var a = t.indexOf('table.uit thead th{'), b = t.indexOf('@media print{ .uic-drawer', a), c = t.indexOf('table.uit tr.uit-spacer');
      if (a < 0 || b < 0) return false;
      var s = document.createElement('style'); s.id = 'ag-mf-uit-css';
      s.textContent = t.slice(a, b) + (c > 0 ? t.slice(c, t.indexOf('\n', t.indexOf('\n', c) + 1)) : '');
      document.head.appendChild(s);
      return true;
    }).catch(function (e) { agc('mobile-fit.css', e, 'card rules not loaded: tables stay tables'); return false; });
    return cardCss;
  }


  /* the width a table really has: its nearest clipping / scrolling box (a card, a panel), not the whole screen */
  function boxWidth(t) {
    for (var a = t.parentElement; a && a !== document.body; a = a.parentElement) { var o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') return a.clientWidth; }
    return window.innerWidth;
  }
  function candidates(phone) {
    var W = window.innerWidth, out = [], ts = document.querySelectorAll('table:not(.uit):not([data-ag-mf]):not([data-no-tools])');
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i];
      if (!t.offsetParent || t.closest('.ag-ls,.uit-card')) continue;
      var head = (t.tHead && t.tHead.rows[0]) || null;
      if (!head || head.cells.length < 4) continue;                       // needs real headers for the card labels; a 3-column CE | strike | PE ladder stays a ladder (sideways is right there)
      var rows = 0; for (var b = 0; b < t.tBodies.length; b++) rows += t.tBodies[b].rows.length;
      var wide = t.getBoundingClientRect().width > Math.min(W, boxWidth(t)) + 4;
      if (rows < (phone ? 1 : wide ? 1 : 5)) continue;     // phone: one real row; desktop: 5 rows, or 1 when it is too wide (S2 29-11)
      if (phone && !wide) continue;                         // phone: a table that fits its box stays a table
      out.push(t);
    }
    return out;
  }
  /* a phone table wider than the screen with no data row (only an empty-message row, or none) — its header row alone
     pushed pages sideways (ema-scanner +541 px on a Sunday). Marked .ag-mf-empty → the header hides; unmarked again
     as soon as real rows arrive (then the card path below takes over). */
  function markEmpty(phone) {
    var W = window.innerWidth, ts = document.querySelectorAll('table');
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i], data = 0;
      for (var b = 0; b < t.tBodies.length; b++) for (var r = 0; r < t.tBodies[b].rows.length; r++) { var row = t.tBodies[b].rows[r]; if (!(row.cells.length === 1 && row.cells[0].colSpan > 1)) data++; }
      var was = t.classList.contains('ag-mf-empty');
      var want = phone && !data && !!t.tHead && (was || t.getBoundingClientRect().width > W + 4);
      if (want !== was) t.classList.toggle('ag-mf-empty', want);
    }
  }
  /* a page WITHOUT the shared kit (no UIKit): on a phone, a wide table becomes light cards — the cells get their
     column name (data-label) and CSS stacks them. Pure DOM + CSS: no data change; re-applied after every re-render. */
  function light() {
    var W = window.innerWidth, ts = document.querySelectorAll('table:not(.uit):not([data-no-tools])');
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i]; if (!t.offsetParent || t.closest('.ag-ls')) continue;
      var hr = t.tHead && t.tHead.rows.length ? t.tHead.rows[t.tHead.rows.length - 1] : (t.rows[0] && t.rows[0].querySelector('th') ? t.rows[0] : null);
      if (!hr || hr.cells.length < 3) continue;
      var on = t.classList.contains('ag-mf-cards');
      if (!on && t.getBoundingClientRect().width <= W + 4) continue;
      var L = [].map.call(hr.cells, function (c) { return (c.textContent || '').replace(/[▲▼⇅↕]/g, '').trim(); });
      if (!t.tHead) hr.classList.add('ag-mf-hd');
      [].forEach.call(t.tBodies, function (tb) { [].forEach.call(tb.rows, function (tr) {
        if (tr === hr) return;
        if (tr.cells.length === 1 && tr.cells[0].colSpan > 1) { tr.classList.add('ag-mf-msg'); return; }
        [].forEach.call(tr.cells, function (c, k) { if (L[k] && c.getAttribute('data-label') !== L[k]) c.setAttribute('data-label', L[k]); });
      }); });
      if (!on) t.classList.add('ag-mf-cards');
    }
  }
  function scan() {
    if (!window.UIKit || !window.UIKit.table) { if (PHONE && PHONE.matches && !off) { markEmpty(true); light(); } return; }
    var phone = !!(PHONE && PHONE.matches);
    if (phone ? off : offDesk) return;
    markEmpty(phone);
    if (phone && document.querySelector('table.uit')) ensureCardCss();   // a page's own helper tables need the card rules too (S2 29-11)
    var list = candidates(phone);
    if (!list.length) return;
    ensureCardCss().then(function (ok) { if (ok) enhance(list); });
  }
  /* card layout from the real header labels: the stock / contract is the title (not "#" or a score), a score and a
     side chip when the table has them, and the change / price / move numbers as the three keys */
  function cardOf(t) {
    var hr = t.tHead.rows[t.tHead.rows.length - 1], L = [];
    for (var i = 0; i < hr.cells.length; i++) L.push((hr.cells[i].textContent || '').replace(/[▲▼⇅↕]/g, '').trim());
    var find = function (re, not) { for (var k = 0; k < L.length; k++) if (L[k] && re.test(L[k]) && !(not && not.test(L[k]))) return L[k]; return null; };
    var title = find(/^(stock|symbol|contract|શેર|name|scrip|instrument|strike|index|underlying|કંપની)/i)
      || find(/^[^#\d]/, /^(score|સ્કોર|rank|#|time|સમય)/i) || L[0];
    var score = find(/^(score|સ્કોર|prediction)/i);
    var side = find(/^(side|dir|direction|દિશા|બાજુ|call\s*\/\s*put|ce\s*\/\s*pe|signal|bias)/i);
    var keys = [], add = function (x) { if (x && x !== title && x !== score && x !== side && keys.indexOf(x) < 0 && keys.length < 3) keys.push(x); };
    add(find(/(chg|chng|change|ફેરફાર|move|gap|ચાલ|%)/i, /(oi|vol|iv|spread)/i));
    add(find(/^(ltp|price|spot|ભાવ|share price|close|now)/i));
    add(find(/^(oi|volume|vol)/i));
    for (var j = 0; j < L.length && keys.length < 3; j++) if (!/^(#|)$/.test(L[j])) add(L[j]);
    var c = { title: [title], keys: keys };
    if (score) c.score = [score];
    if (side) c.side = [side];
    return c;
  }
  /* the page sorts by itself when its header cells already look clickable (pointer cursor) or carry sort keys */
  function ownSort(t) {
    var hr = t.tHead && t.tHead.rows[t.tHead.rows.length - 1]; if (!hr) return false;
    for (var i = 0; i < hr.cells.length; i++) {
      var th = hr.cells[i];
      if (th.hasAttribute('data-k') || th.hasAttribute('data-sort') || th.hasAttribute('onclick') || /sort/i.test(th.className)) return true;
      try { if (getComputedStyle(th).cursor === 'pointer') return true; } catch (e) { agc('mobile-fit.sort', e, 'cursor not readable: treated as no own sort'); }
    }
    return false;
  }
  function enhance(list) {
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      t.setAttribute('data-ag-mf', '1');
      try {
        window.UIKit.table(t, { key: 'mf' + location.pathname.replace(/\W+/g, '-') + '-' + Array.prototype.indexOf.call(document.querySelectorAll('table'), t), sort: ownSort(t) ? false : 'dom', stick: 1, card: cardOf(t) })
          .catch(function (e) { agc('mobile-fit.table', e, 'table left as it was'); });
      } catch (e) { agc('mobile-fit.table', e, 'table left as it was'); }
    }
  }

  css();
  var tm = 0;
  function later() { clearTimeout(tm); tm = setTimeout(scan, 500); }
  if (document.body) new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
  if (PHONE && PHONE.addEventListener) PHONE.addEventListener('change', later);
  later();
})();
