/* ═══════════════════════════════════════════════════════════════════════════
   ui-table.js — the shared table helper (UI Step 7, docs/231-SHARED-CHART-AND-TABLES.md)

   UIKit.table(tableEl, opts)   (ui-kit.js loads this file on first use)

   It ENHANCES a table the page already renders — the page keeps its own data, IDs, filters and
   (if it has one) its own sort. Every page re-render is picked up by a MutationObserver and
   re-decorated, so nothing here owns the rows.

     sticky header · sticky first column(s) · right-aligned tabular numbers · column chooser ·
     sort (only when the page has none) · quick filter · density toggle · CSV of what is shown ·
     row → chart (Step 4 drawer) · at ≤ 600 px the rows become CARDS: title, score chip, side chip,
     three key numbers and a chevron that unfolds EVERY other column (nothing is dropped).

   opts
     key        storage key for hidden columns + density (localStorage, try/catch — per viewer only)
     sort       'dom' = this helper sorts by clicking a header; false (default) = the page sorts
     stick      number of leading columns that stay put while scrolling sideways (default 1)
     toolbar    element the toolbar is appended to (default: inserted before the table's scroll box)
     rowChart   function (tr, td) → { symbol, tf, at, layers, opts } | null  — a row click opens the chart
     card       { title:[header labels], score:[…], side:[…], keys:[…] }  matched case-insensitively by
                the header text's start; unmatched → first column is the title, next three are keys
     skip       function (tr) → true for rows that are not data (detail rows, empty-state rows);
                default: a row whose only cell spans several columns, or class "detail" / "full"

   HONESTY: CSV writes the cell text as shown ("—" stays "—", never 0). Hidden columns are left out
   of the CSV and the file says how many rows were filtered out.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.UITable) return;

  var MOBILE = '(max-width:600px)';
  var seq = 0;
  function store(k, v) {
    try { if (v === undefined) return JSON.parse(localStorage.getItem('ag-uit-' + k) || 'null'); localStorage.setItem('ag-uit-' + k, JSON.stringify(v)); }
    catch (e) { return null; }
    return v;
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function txt(el) { return el ? String(el.textContent || '').replace(/[▲▼⇅]/g, '').replace(/\s+/g, ' ').trim() : ''; }
  /* a cell's sort / number value, read the way the pages print numbers: "16,723", "+3.00 L", "−2.36%", "2.15×", "₹1,200" */
  function numOf(raw) {
    var t = String(raw).replace(/[▲▼⇅₹✓✗]/g, '').replace(/−/g, '-').replace(/,/g, '').trim();
    if (t === '' || t === '—' || t === '-') return null;
    var m = /^([+-]?\d+(?:\.\d+)?)\s*(%|L|Cr|K|k|X|x|×|min|pts)?(?:\s*\/\s*\d+)?(?:\s.*)?$/.exec(t);
    if (!m) return NaN;
    var n = Number(m[1]), u = (m[2] || '').toLowerCase();
    if (u === 'l') n *= 1e5; else if (u === 'cr') n *= 1e7; else if (u === 'k') n *= 1e3;
    return n;
  }

  function Table(table, opts) {
    this.t = table; this.o = opts || {};
    if (!table.id) table.id = 'uit' + (++seq);
    this.id = table.id;
    this.key = this.o.key || (location.pathname.replace(/\W+/g, '') + '-' + this.id);
    this.hidden = store(this.key + '-hide') || [];          // header LABELS hidden
    this.dense = store(this.key + '-dense') === true;
    this.sort = null;                                       // { label, dir }
    this.q = '';
    this.sig = '';
    this.style = document.createElement('style');
    document.head.appendChild(this.style);
    table.classList.add('uit');
    table.classList.toggle('uit-dense', this.dense);
    this.toolbar();
    this.wire();
    this.decorate();
    var self = this, pending = false;
    this.mo = new MutationObserver(function (list) {
      if (self.busy) return;
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (r.type === 'childList' && (r.target === table || r.target.tagName === 'TBODY' || r.target.tagName === 'THEAD' || r.target.tagName === 'TR')) {
          if (pending) return; pending = true;
          requestAnimationFrame(function () { pending = false; self.decorate(); });
          return;
        }
      }
    });
    this.mo.observe(table, { childList: true, subtree: true });
    window.addEventListener('resize', function () { self.sig = ''; self.decorate(); });
  }

  Table.prototype.labels = function () {
    var th = this.t.tHead ? this.t.tHead.rows[this.t.tHead.rows.length - 1] : null;
    return th ? [].map.call(th.cells, txt) : [];
  };
  Table.prototype.rows = function () {
    var self = this, sk = this.o.skip;
    if (this.pool) return this.pool.filter(function (tr) { return !self.isSkip(tr, sk); });   // virtual: every row, drawn or not
    var out = [];
    [].forEach.call(this.t.tBodies, function (tb) { [].forEach.call(tb.rows, function (tr) { if (!tr.classList.contains('uit-spacer')) out.push(tr); }); });
    return out.filter(function (tr) { return !self.isSkip(tr, sk); });
  };

  /* ── Step 8: virtual rows. Above VMIN data rows the helper keeps EVERY row the page rendered in
     this.pool (in page order) and puts only the rows near the viewport into the tbody, between two
     spacer rows that hold the height of the rest. Filter, sort, CSV and the card view work on the
     pool, so nothing is lost; the page keeps rendering the whole table exactly as before.
     A page re-render (tbody content replaced → the spacers are gone) starts a fresh pool. ── */
  var VMIN = 200, OVERSCAN = 30;
  Table.prototype.capture = function () {
    var tb = this.t.tBodies[0]; if (!tb || this.o.virtual === false) { this.pool = null; return; }
    var dom = [].filter.call(tb.rows, function (tr) { return !tr.classList.contains('uit-spacer'); });
    var spacers = this.vTop && this.vTop.parentNode === tb;
    var self = this, sk = this.o.skip;
    var count = function (list) { var n = 0; for (var i = 0; i < list.length; i++) if (!self.isSkip(list[i], sk)) n++; return n; };
    if (!this.pool || !spacers) {
      this.pool = count(dom) > VMIN ? dom : null;
      if (!this.pool && this.vTop) { this.vTop.remove(); this.vBot.remove(); }
      return;
    }
    /* spacers still there: the page inserted / removed single rows — merge by DOM position */
    var inPool = new Set(this.pool), cur = new Set(dom);
    var drawn = this.drawn || new Set();
    this.pool = this.pool.filter(function (tr) { return cur.has(tr) || !drawn.has(tr); });   // a drawn row the page removed is gone
    dom.forEach(function (tr) {
      if (inPool.has(tr)) return;
      var prev = tr.previousElementSibling;
      while (prev && (prev.classList.contains('uit-spacer') || !inPool.has(prev))) prev = prev.previousElementSibling;
      var at = prev ? self.pool.indexOf(prev) + 1 : 0;
      self.pool.splice(at, 0, tr); inPool.add(tr);
    });
    if (count(this.pool) <= VMIN) { var all = this.pool; this.pool = null; this.vTop.remove(); this.vBot.remove(); all.forEach(function (tr) { tb.appendChild(tr); }); }
  };
  Table.prototype.scroller = function () {
    if (this.sc && document.contains(this.sc)) return this.sc;
    for (var n = this.t.parentElement; n && n !== document.body; n = n.parentElement) {
      var oy = getComputedStyle(n).overflowY;
      if (oy === 'auto' || oy === 'scroll') { this.sc = n; break; }
    }
    if (!this.sc) this.sc = window;
    var self = this, ticking = false;
    this.sc.addEventListener('scroll', function () {
      if (!self.pool || ticking) return; ticking = true;
      requestAnimationFrame(function () { ticking = false; self.vwin(false); });
    }, { passive: true });
    return this.sc;
  };
  Table.prototype.vwin = function (force) {
    var tb = this.t.tBodies[0]; if (!tb || !this.pool) return;
    var vis = this.pool.filter(function (tr) { return !tr.classList.contains('uit-hide'); });
    var sc = this.scroller(), avg = this.avg || 30;
    var top = sc === window ? 0 : sc.getBoundingClientRect().top;
    var vh = sc === window ? window.innerHeight : sc.clientHeight;
    var into = this.vTop && this.vTop.parentNode === tb ? top - tb.getBoundingClientRect().top : 0;
    var start = Math.max(0, Math.floor(into / avg) - OVERSCAN);
    var end = Math.min(vis.length, start + Math.ceil(vh / avg) + 2 * OVERSCAN);
    if (!force && this.vRange && Math.abs(this.vRange[0] - start) < OVERSCAN / 2 && this.vRange[1] >= Math.min(vis.length, end) && this.vRange[2] === vis.length) return;
    this.busy = true;
    try {
      if (!this.vTop) {
        this.vTop = document.createElement('tr'); this.vTop.className = 'uit-spacer'; this.vTop.setAttribute('aria-hidden', 'true'); this.vTop.innerHTML = '<td colspan="99"></td>';
        this.vBot = this.vTop.cloneNode(true);
      }
      var frag = document.createDocumentFragment(), drawn = new Set();
      frag.appendChild(this.vTop);
      for (var i = start; i < end; i++) { frag.appendChild(vis[i]); drawn.add(vis[i]); }
      frag.appendChild(this.vBot);
      while (tb.firstChild) tb.removeChild(tb.firstChild);
      tb.appendChild(frag);
      /* measure the real height of what was drawn (cards on a phone are taller and carry a margin) */
      if (end > start) {
        var a = vis[start].getBoundingClientRect(), b = vis[end - 1].getBoundingClientRect();
        var h = (b.bottom - a.top) / (end - start);
        if (h > 4) this.avg = this.avg ? this.avg * 0.5 + h * 0.5 : h;
      }
      avg = this.avg || avg;
      this.vTop.firstChild.style.height = Math.round(start * avg) + 'px';
      this.vBot.firstChild.style.height = Math.round((vis.length - end) * avg) + 'px';
      this.drawn = drawn; this.vRange = [start, end, vis.length];
      this.t.setAttribute('data-uit-virtual', vis.length + ' rows, ' + (end - start) + ' drawn');
      this.t.setAttribute('aria-rowcount', String(vis.length + 1));
      for (var r = start; r < end; r++) { this.decorateRow(vis[r]); vis[r].setAttribute('aria-rowindex', String(r + 2)); }
    } finally { this.mo && this.mo.takeRecords(); this.busy = false; }
  };
  Table.prototype.isSkip = function (tr, sk) {
    if (sk) return sk(tr);
    if (tr.classList.contains('detail') || tr.classList.contains('full')) return true;
    return tr.cells.length === 1 && (tr.cells[0].colSpan || 1) > 1;
  };
  function match(labels, wants) {
    if (!wants) return -1;
    for (var w = 0; w < wants.length; w++) {
      var want = String(wants[w]).toLowerCase();
      for (var i = 0; i < labels.length; i++) if (labels[i].toLowerCase().indexOf(want) === 0) return i;
    }
    return -1;
  }

  /* ── one pass over the table: labels, roles, generated CSS, filter, sort ── */
  Table.prototype.decorate = function () {
    this.busy = true;
    try {
      this.capture();
      var L = this.labels(), rows = this.rows(), self = this, id = '#' + this.id;
      var sig = L.join('|') + '#' + (rows.length ? rows[0].cells.length : 0) + '#' + window.matchMedia(MOBILE).matches;
      if (sig !== this.sig) {
        this.sig = sig;
        /* number columns: most non-empty cells read as numbers */
        var num = L.map(function (_, i) {
          var n = 0, k = 0;
          for (var r = 0; r < rows.length && r < 60; r++) { var c = rows[r].cells[i]; if (!c) continue; var v = numOf(txt(c)); if (v === null) continue; k++; if (!isNaN(v)) n++; }
          return k > 0 && n / k >= 0.7;
        });
        var C = this.o.card || {};
        var title = match(L, C.title); if (title < 0) title = 0;
        var score = match(L, C.score), side = match(L, C.side);
        var keys = (C.keys || []).map(function (k) { return match(L, [k]); }).filter(function (i) { return i >= 0 && i !== title && i !== score && i !== side; });
        if (!keys.length) for (var i = 0; i < L.length && keys.length < 3; i++) if (i !== title && i !== score && i !== side && num[i]) keys.push(i);
        keys = keys.slice(0, 3);
        this.roles = { title: title, score: score, side: side, keys: keys };
        var css = '', hide = this.hidden;
        L.forEach(function (lab, i) {
          var n = i + 1;
          if (num[i]) css += id + ' > * > tr > :nth-child(' + n + '){text-align:right;font-variant-numeric:tabular-nums}';
          if (lab && hide.indexOf(lab) >= 0) css += id + ' > * > tr > :nth-child(' + n + '){display:none !important}';
        });
        /* sticky leading columns: left offsets measured from the header cells */
        var stick = this.o.stick == null ? 1 : this.o.stick, left = 0;
        var hr = this.t.tHead ? this.t.tHead.rows[this.t.tHead.rows.length - 1] : null;
        if (hr && !window.matchMedia(MOBILE).matches) for (var s = 0; s < stick && s < hr.cells.length; s++) {
          var hc = hr.cells[s];
          if (hide.indexOf(L[s]) >= 0) continue;
          css += id + ' > tbody > tr > td:nth-child(' + (s + 1) + '){position:sticky;left:' + left + 'px;z-index:1;background:var(--panel)}'
            + id + ' > thead > tr > th:nth-child(' + (s + 1) + '){position:sticky;left:' + left + 'px;z-index:3}';
          if (s === stick - 1) css += id + ' > tbody > tr > td:nth-child(' + (s + 1) + '){box-shadow:1px 0 0 var(--border)}';
          left += hc.getBoundingClientRect().width;
        }
        this.style.textContent = css;
        this.paintChooser();
      }
      /* per row: labels for the card view, roles, the chevron (virtual: only the rows drawn) */
      this.L = L;
      if (!this.pool) rows.forEach(function (tr) { self.decorateRow(tr); });
      this.applyFilter(rows);
      if (this.sort) this.applySort(rows);
      if (this.pool) { this.vRange = null; this.vwin(true); }
      else if (this.t.hasAttribute('data-uit-virtual')) { this.t.removeAttribute('data-uit-virtual'); this.t.removeAttribute('aria-rowcount'); }
      var info = this.bar && this.bar.querySelector('.uit-n');
      if (info) { var shown = rows.filter(function (r) { return !r.classList.contains('uit-hide'); }).length; info.textContent = this.q ? shown + ' of ' + rows.length : ''; }
    } finally {
      this.mo && this.mo.takeRecords();
      this.busy = false;
    }
  };

  Table.prototype.decorateRow = function (tr) {
    var L = this.L || this.labels(), R = this.roles || { keys: [] };
    for (var i = 0; i < tr.cells.length; i++) {
      var td = tr.cells[i], lab = L[i] || '';
      if (td.getAttribute('data-label') !== lab) td.setAttribute('data-label', lab);
      var role = i === R.title ? 'uit-title' : i === R.score ? 'uit-score' : i === R.side ? 'uit-side' : R.keys.indexOf(i) >= 0 ? 'uit-key' : '';
      if (td.getAttribute('data-uit') !== role) { if (role) td.setAttribute('data-uit', role); else td.removeAttribute('data-uit'); }
    }
    if (this.isSkip(tr, this.o.skip)) return;
    if (!tr.querySelector(':scope > button.uit-chev')) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'uit-chev'; b.setAttribute('aria-expanded', 'false'); b.setAttribute('aria-label', 'Show every column of this row'); b.textContent = '›';
      tr.appendChild(b);                       // after the cells: no column index shifts, CSV (tr.cells) ignores it
    }
    if (!tr.classList.contains('uit-row')) tr.classList.add('uit-row');
    if (this.o.rowChart && !tr.classList.contains('uit-click')) tr.classList.add('uit-click');
  };
  Table.prototype.applyFilter = function (rows) {
    var q = this.q.toUpperCase();
    rows.forEach(function (tr) {
      var hit = !q || String(tr.textContent).toUpperCase().indexOf(q) >= 0;
      tr.classList.toggle('uit-hide', !hit);
      /* an attached detail row follows its row */
      var nx = tr.nextElementSibling;
      while (nx && (nx.classList.contains('detail') || nx.classList.contains('full'))) { nx.classList.toggle('uit-hide', !hit); nx = nx.nextElementSibling; }
    });
  };
  Table.prototype.applySort = function (rows) {
    var L = this.labels(), i = L.indexOf(this.sort.label), dir = this.sort.dir;
    if (i < 0 || !rows.length) return;
    var tb = rows[0].parentNode;
    var groups = rows.map(function (tr) {
      var g = [tr], nx = tr.nextElementSibling;
      while (nx && (nx.classList.contains('detail') || nx.classList.contains('full'))) { g.push(nx); nx = nx.nextElementSibling; }
      var raw = txt(tr.cells[i]), n = numOf(raw);
      return { g: g, v: n === null ? null : isNaN(n) ? raw.toUpperCase() : n };
    });
    groups.sort(function (a, b) {
      if (a.v === b.v) return 0;
      if (a.v === null) return 1; if (b.v === null) return -1;           // "unknown" sinks in BOTH directions
      if (typeof a.v !== typeof b.v) return typeof a.v === 'number' ? -1 : 1;
      return (typeof a.v === 'string' ? a.v.localeCompare(b.v) : a.v - b.v) * dir;
    });
    var cur = [].slice.call(tb.children), want = [];
    groups.forEach(function (x) { want = want.concat(x.g); });
    var same = true; for (var k = 0; k < want.length; k++) if (cur.indexOf(want[k]) !== k) { same = false; break; }
    if (!same) want.forEach(function (tr) { tb.appendChild(tr); });
    var hr = this.t.tHead && this.t.tHead.rows[this.t.tHead.rows.length - 1];
    if (hr) [].forEach.call(hr.cells, function (th, j) {
      th.classList.toggle('uit-s-asc', j === i && dir > 0); th.classList.toggle('uit-s-desc', j === i && dir < 0);
      if (j === i) th.setAttribute('aria-sort', dir > 0 ? 'ascending' : 'descending'); else th.removeAttribute('aria-sort');
    });
  };

  /* ── toolbar: filter · columns · density · CSV ─────────────────────────── */
  Table.prototype.toolbar = function () {
    var bar = document.createElement('span');
    bar.className = 'uit-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Table tools');
    bar.innerHTML = '<input type="search" class="uit-q" placeholder="Filter rows" aria-label="Filter the rows of this table" spellcheck="false">'
      + '<span class="uit-n" aria-live="polite"></span>'
      + '<span class="uit-cols-w"><button type="button" class="uit-b uit-cols-b" aria-haspopup="true" aria-expanded="false" title="Choose the columns shown">Columns</button><div class="uit-cols" hidden></div></span>'
      + '<button type="button" class="uit-b uit-dense-b" aria-pressed="' + this.dense + '" title="Compact / comfortable rows">Density</button>'
      + '<button type="button" class="uit-b uit-csv-b" title="Download the rows and columns shown as CSV">CSV</button>';
    if (this.o.toolbar) this.o.toolbar.appendChild(bar);
    else { var host = this.t.parentNode; host.parentNode.insertBefore(bar, host); bar.classList.add('uit-bar-own'); }
    this.bar = bar;
  };
  Table.prototype.paintChooser = function () {
    var box = this.bar.querySelector('.uit-cols'), L = this.labels(), hide = this.hidden;
    box.innerHTML = '<div class="uit-cols-hd">Columns</div>' + L.map(function (l, i) {
      if (!l) return '';
      return '<label><input type="checkbox" data-l="' + esc(l) + '"' + (hide.indexOf(l) < 0 ? ' checked' : '') + (i === 0 ? ' disabled' : '') + '> ' + esc(l) + '</label>';
    }).join('') + '<button type="button" class="uit-b uit-cols-all">Show all</button>';
  };
  Table.prototype.wire = function () {
    var self = this, bar = this.bar, t = this.t;
    var qt = null;
    bar.querySelector('.uit-q').addEventListener('input', function (e) { clearTimeout(qt); var v = e.target.value; qt = setTimeout(function () { self.q = v.trim(); self.decorate(); }, 120); });
    var cb = bar.querySelector('.uit-cols-b'), box = bar.querySelector('.uit-cols');
    cb.addEventListener('click', function () { var on = box.hidden; box.hidden = !on; cb.setAttribute('aria-expanded', on ? 'true' : 'false'); });
    document.addEventListener('click', function (e) { if (!box.hidden && !e.target.closest('.uit-cols-w')) { box.hidden = true; cb.setAttribute('aria-expanded', 'false'); } });
    box.addEventListener('change', function (e) {
      var l = e.target.getAttribute('data-l'); if (!l) return;
      var i = self.hidden.indexOf(l);
      if (e.target.checked && i >= 0) self.hidden.splice(i, 1); else if (!e.target.checked && i < 0) self.hidden.push(l);
      store(self.key + '-hide', self.hidden); self.sig = ''; self.decorate();
    });
    box.addEventListener('click', function (e) { if (e.target.closest('.uit-cols-all')) { self.hidden = []; store(self.key + '-hide', []); self.sig = ''; self.decorate(); } });
    bar.querySelector('.uit-dense-b').addEventListener('click', function (e) {
      self.dense = !self.dense; store(self.key + '-dense', self.dense); t.classList.toggle('uit-dense', self.dense);
      e.target.setAttribute('aria-pressed', self.dense ? 'true' : 'false'); self.sig = ''; self.decorate();
    });
    bar.querySelector('.uit-csv-b').addEventListener('click', function () { self.csv(); });
    if (this.o.sort === 'dom' && t.tHead) t.tHead.addEventListener('click', function (e) {
      var th = e.target.closest('th'); if (!th) return;
      var lab = txt(th); if (!lab) return;
      self.sort = { label: lab, dir: self.sort && self.sort.label === lab ? -self.sort.dir : -1 };
      self.decorate();
    });
    /* rows: chevron unfolds the card; a click elsewhere opens the chart (if the page asked) */
    t.addEventListener('click', function (e) {
      var ch = e.target.closest('button.uit-chev');
      if (ch) { var tr = ch.parentNode, on = !tr.classList.contains('uit-open'); tr.classList.toggle('uit-open', on); ch.setAttribute('aria-expanded', on ? 'true' : 'false'); e.stopPropagation(); e.preventDefault(); return; }
      if (!self.o.rowChart) return;
      if (e.target.closest('a,button,input,select,label,summary')) return;
      var row = e.target.closest('tbody > tr'); if (!row || self.isSkip(row, self.o.skip)) return;
      var spec = self.o.rowChart(row, e.target.closest('td'));
      if (spec && spec.symbol && window.UIKit && UIKit.openChart) { e.stopPropagation(); UIKit.openChart(spec.symbol, spec.tf, spec.at, spec.layers, spec.opts); }
    }, true);
  };
  Table.prototype.csv = function () {
    var L = this.labels(), hide = this.hidden, all = this.rows();
    var cols = L.map(function (l, i) { return hide.indexOf(l) < 0 ? i : -1; }).filter(function (i) { return i >= 0; });
    var clean = window.__agCsv && __agCsv.cleanCell ? __agCsv.cleanCell : function (s) { return s; };
    var field = window.__agCsv && __agCsv.csvField ? __agCsv.csvField : function (s) { s = String(s == null ? '' : s); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var shown = all.filter(function (tr) { return !tr.classList.contains('uit-hide'); });
    var out = [['Antigravity', document.title], ['Page', location.pathname], ['Exported', new Date().toLocaleString('en-IN')],
      ['Rows', shown.length + ' shown of ' + all.length + (this.q ? ' (filter "' + this.q + '")' : '') + (hide.length ? ' · hidden columns: ' + hide.join(', ') : '')], [],
      cols.map(function (i) { return L[i]; })];
    shown.forEach(function (tr) { out.push(cols.map(function (i) { var c = tr.cells[i]; return c ? clean(c.innerText != null && c.innerText !== '' ? c.innerText : c.textContent) : ''; })); });
    var body = out.map(function (r) { return r.map(field).join(','); }).join('\r\n') + '\r\n';
    var blob = new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'), d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    a.href = URL.createObjectURL(blob);
    a.download = (location.pathname.split('/').pop() || 'page').replace(/\.html$/, '') + '_' + this.key.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 30) + '_' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + '.csv';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    this.lastCsv = body;
    return body;
  };

  var registry = [];
  function enhance(table, opts) {
    if (!table) return null;
    for (var i = 0; i < registry.length; i++) if (registry[i].t === table) return registry[i];
    var T = new Table(table, opts);
    registry.push(T);
    return T;
  }
  window.UITable = { enhance: enhance, numOf: numOf, all: registry };
})();
