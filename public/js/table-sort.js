/* table-sort.js — ▲ / ▼ on every column of a table (owner, 03-10-2026: "upside downside clickable ready karo all").
   Add class="sortable" to a <table>. Each header gets ▲ (low → high) and ▼ (high → low), each clickable; clicking
   the header text flips the order. Numbers are read the way the pages print them: "16,723", "+3.00 L", "−2.36%",
   "1.2 Cr", "9/10". Text sorts A → Z. The choice is remembered per table and re-applied when the page refreshes
   its rows (the pages redraw every few seconds). A row with class "full" (an opened detail) stays under its row. */
(function () {
  'use strict';
  /* agCatch (PERF-DEBT T23): no catch in this file is silent. agCatch(tag, e) counts the failure in
     window.agCatch.counts and console.warns it (first time, then at most once per 10 min per tag: the
     server.js _noteCatch pattern). agCatch(tag, e, why) counts it WITHOUT a console line, only for a
     failure that is expected and harmless; `why` says so in code and is kept with the count. */
  var agCatch = window.agCatch || (function () {
    var f = function (tag, e, why) {
      var r = f.counts[tag] || (f.counts[tag] = { n: 0, last: '', why: why || null, warnedAt: 0 });
      r.n++; r.last = String((e && e.message) || e).slice(0, 200);
      if (!why && (r.n === 1 || Date.now() - r.warnedAt >= 600000) && typeof console !== 'undefined') {
        r.warnedAt = Date.now(); console.warn('[caught] ' + tag + ': ' + r.last + ' (x' + r.n + ')');
      }
    };
    f.counts = {}; window.agCatch = f; return f;
  })();
  if (window.__tableSort) return; window.__tableSort = true;
  const css = document.createElement('style');
  css.textContent = 'table.sortable th .tsar{display:inline-flex;flex-direction:column;vertical-align:middle;margin-left:5px;line-height:.75}'
    + 'table.sortable th .tsar b{font-size:.6rem;padding:1px 4px;border-radius:3px;color:var(--muted,#8291a8);cursor:pointer;font-weight:900}'   /* T53: was #64748b (3.7–3.9:1 dark, 4.3 light) */
    + 'table.sortable th .tsar b:hover{color:var(--text,#e5e7eb);background:var(--panel2,#1f2937)} table.sortable th .tsar b.on{color:var(--info-text,#5b8cff);background:var(--blue-dim,rgba(91,140,255,.15))}'
    + 'table.sortable th{cursor:pointer;user-select:none}';
  document.head.appendChild(css);
  const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { agCatch('table-sort.store', e, 'browser storage blocked or full: the sort choice is not remembered, sorting still works'); } } };
  /* a cell's sort value: a number when the cell is a number as the pages print it, else its text */
  function parseCell(raw) {
    const t = String(raw).replace(/[▲▼⇅]/g, '').replace(/\u2212/g, '-').replace(/,/g, '').trim();
    if (t === '' || t === '—' || t === '-') return null;
    const m = /^([+-]?\d+(?:\.\d+)?)\s*(%|L|Cr|k|pts|×|x)?(?:\s*\/\s*\d+)?(?:\s*\(.*\))?$/i.exec(t);
    if (!m) return t.toUpperCase();
    let n = Number(m[1]); const u = (m[2] || '').toLowerCase();
    if (u === 'l') n *= 1e5; else if (u === 'cr') n *= 1e7; else if (u === 'k') n *= 1e3;
    return n;
  }
  window.__tsParse = parseCell;
  function val(td) { return td ? parseCell(td.getAttribute('data-v') ?? td.textContent) : null; }
  function keyOf(table) { return 'tsort:' + location.pathname + ':' + (table.id || [...document.querySelectorAll('table.sortable')].indexOf(table)); }
  function sortBody(table) {
    const st = table.__ts; if (!st || st.col == null) return;
    const tb = table.tBodies[0]; if (!tb) return;
    const groups = []; let g = null;
    for (const tr of [...tb.rows]) { if (tr.classList.contains('full') && g) { g.push(tr); continue; } g = [tr]; groups.push(g); }
    if (groups.length < 2 || groups.some((x) => x[0].cells.length < 2)) return;
    const d = st.dir;
    groups.sort((a, b) => {
      const x = val(a[0].cells[st.col]), y = val(b[0].cells[st.col]);
      if (x === null && y === null) return 0; if (x === null) return 1; if (y === null) return -1;
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * d;
      return String(x).localeCompare(String(y)) * d;
    });
    /* only move rows when the order is different — the observer below sees our own moves, and this stops the loop */
    const want = groups.flat(), have = [...tb.rows];
    if (want.length === have.length && want.every((tr, i) => tr === have[i])) return;
    const frag = document.createDocumentFragment(); for (const tr of want) frag.appendChild(tr);
    tb.appendChild(frag);
  }
  function paint(table) {
    const st = table.__ts || {};
    [...table.tHead.rows[0].cells].forEach((th, i) => {
      let ar = th.querySelector('.tsar');
      if (!ar) { ar = document.createElement('span'); ar.className = 'tsar'; ar.innerHTML = '<b data-d="1" title="Low → high">▲</b><b data-d="-1" title="High → low">▼</b>'; th.appendChild(ar); }
      ar.children[0].classList.toggle('on', st.col === i && st.dir === 1);
      ar.children[1].classList.toggle('on', st.col === i && st.dir === -1);
    });
  }
  function setup(table) {
    if (table.__tsReady || !table.tHead || !table.tHead.rows.length) return;
    table.__tsReady = true;
    table.__ts = store.get(keyOf(table)) || { col: null, dir: 1 };
    paint(table);
    table.tHead.addEventListener('click', (e) => {
      const th = e.target.closest('th'); if (!th) return;
      const i = [...th.parentNode.cells].indexOf(th), b = e.target.closest('b[data-d]');
      const st = table.__ts;
      if (b) { st.col = i; st.dir = Number(b.dataset.d); } else if (st.col === i) st.dir = -st.dir; else { st.col = i; st.dir = 1; }
      store.set(keyOf(table), st); paint(table); sortBody(table);
    });
    /* the page redraws its rows: sort again (and keep the arrows if the header was redrawn too) */
    new MutationObserver(() => { if (table.tHead && table.tHead.rows[0] && !table.tHead.querySelector('.tsar')) paint(table); sortBody(table); })
      .observe(table, { childList: true, subtree: true });
    sortBody(table);
  }
  function scan() { document.querySelectorAll('table.sortable').forEach(setup); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
})();
