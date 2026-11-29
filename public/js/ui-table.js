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
     defaultHidden  header labels hidden until the viewer picks columns (T104); the chooser gets a "Default" button.
                Nothing stored → this list; a stored list (even []) wins. T.view(name, defaults) switches to a
                separate hidden-columns list per view of the same table (one page, several tabs sharing a <table>).
     sort       'dom' = this helper sorts by clicking a header; false (default) = the page sorts
     stick      number of leading columns that stay put while scrolling sideways (default 1)
     toolbar    element the toolbar is appended to (default: inserted before the table's scroll box)
     rowChart   function (tr, td) → { symbol, tf, at, layers, opts } | null  — a row click opens the chart
     card       { title:[header labels], score:[…], side:[…], keys:[…] }  matched case-insensitively by
                the header text's start; unmatched → first column is the title, next three are keys
     skip       function (tr) → true for rows that are not data (detail rows, empty-state rows);
                default: a row whose only cell spans several columns, or class "detail" / "full"

     source     DATA-SOURCE VIRTUAL MODE (T68, docs/233 "T68 opt-watch virtual table"). For a table too big
                to render at all (opt-watch: 2,982 rows × 18 cells, re-priced every 3 s) the page does NOT
                render rows; the helper draws only the rows near the viewport, straight from the page's data:
                  count()      → number of rows in the page's current order (search/sort already applied)
                  key(i)       → a stable id for row i (decides whether a tick can patch rows in place)
                  row(i)       → the <td> HTML of row i (the page escapes its own values)
                  patch(tr,i)  → optional: update a drawn row in place on a data tick (e.g. a price flash)
                  csv(i)       → optional: the cell texts of row i — CSV then covers EVERY row, not only drawn
                  empty()      → optional: the text shown when count() is 0
                  overscan     → rows drawn beyond each edge of the viewport (default 15)
                The page calls T.refresh('order') after a new search/sort (back to the top) and
                T.refresh('data') after a data tick. The quick filter is hidden (the page has its own search,
                which runs over the FULL data set). Sticky header, sticky first column, column chooser,
                density, CSV and phone cards work exactly as in the other modes.

   HONESTY: CSV writes the cell text as shown ("—" stays "—", never 0). Hidden columns are left out
   of the CSV and the file says how many rows were filtered out.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.UITable) return;
  /* agCatch: no catch in this file is silent (same contract as ui-kit.js; ui-kit defines it first) */
  var agCatch = window.agCatch || function (tag, e, why) { if (!why && typeof console !== 'undefined') console.warn('[caught] ' + tag + ': ' + ((e && e.message) || e)); };

  var MOBILE = '(max-width:600px)';
  var seq = 0;
  function store(k, v) {
    try { if (v === undefined) return JSON.parse(localStorage.getItem('ag-uit-' + k) || 'null'); localStorage.setItem('ag-uit-' + k, JSON.stringify(v)); }
    catch (e) { agCatch('ui-table.store', e, 'storage blocked (private window / cleared site data): the default columns and density are used'); return null; }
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
    this.hideKey = this.key + '-hide';
    this.defHidden = Array.isArray(this.o.defaultHidden) ? this.o.defaultHidden.slice() : [];
    var hs = store(this.hideKey);
    this.hidden = Array.isArray(hs) ? hs : this.defHidden.slice();   // header LABELS hidden
    /* table standard v1 (S2 29-11, owner: "table aam-tem jay, scrolling issue"):
       autoHidden = columns hidden ONLY so a too-wide table fits its box on a desktop (rightmost first, never the
       sticky ones). Not stored: once the viewer picks columns themself, their choice wins and auto-fit stops.
       page / per = row pages for a long DOM table (> PAGE_FROM rows): 100 per page, "all" on choice. */
    this.userChose = Array.isArray(hs);
    this.autoHidden = [];
    this.page = 0; this.per = store(this.key + '-per'); if (this.per !== 0 && this.per !== 50 && this.per !== 100 && this.per !== 200) this.per = 100;
    this.pgSig = '';
    this.dense = store(this.key + '-dense') === true;
    this.sort = null;                                       // { label, dir }
    this.q = '';
    this.sig = '';
    this.src = this.o.source && typeof this.o.source.count === 'function' && typeof this.o.source.row === 'function' ? this.o.source : null;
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
    window.addEventListener('resize', function () { self.sig = ''; self.decorate(); if (self.src) { self.sw = null; self.swin('resize'); } });
    if (this.src) {
      /* WHICH box scrolls is not fixed: /js/fit.js bounds the table's own box on a desktop but may bound an
         ancestor on a phone (it climbs when the box cannot keep its floor). So listen to every scroll (capture)
         and compute the visible band from all clipping ancestors (band()), instead of trusting one box. */
      var sTick = false;
      document.addEventListener('scroll', function () {
        if (sTick) return; sTick = true;
        requestAnimationFrame(function () { sTick = false; self.swin('scroll'); });
      }, { capture: true, passive: true });
      /* fit.js resizes the box after the first paint: a taller box needs more rows */
      var box = this.t.parentElement;
      if (window.ResizeObserver && box) { var ro = new ResizeObserver(function () { self.swin('resize'); }); ro.observe(box); if (box.parentElement) ro.observe(box.parentElement); }
      this.swin('order');
    }
  }
  /* the part of the window where table rows can be seen: the window clipped by every ancestor that clips */
  Table.prototype.band = function () {
    var top = 0, bottom = window.innerHeight, clips = [];
    for (var n = this.t.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      var cs = getComputedStyle(n);
      if (cs.overflowY === 'visible' && cs.overflowX === 'visible') continue;
      var r = n.getBoundingClientRect(); clips.push(n);
      if (r.top > top) top = r.top; if (r.bottom < bottom) bottom = r.bottom;
    }
    return { top: top, h: Math.max(0, bottom - top), clips: clips };
  };

  /* ── data-source virtual mode (opts.source): only the rows near the viewport exist in the DOM ── */
  function spacerRow(h) { return '<tr class="uit-spacer" aria-hidden="true"><td colspan="99" style="height:' + Math.max(0, Math.round(h)) + 'px"></td></tr>'; }
  Table.prototype.refresh = function (kind) { if (this.src) this.swin(kind || 'data'); };
  Table.prototype.swin = function (kind) {
    var src = this.src, tb = this.t.tBodies[0], self = this;
    if (!src || !tb) return;
    var n = Math.max(0, src.count() | 0);
    this.t.setAttribute('aria-rowcount', String(n + 1));
    if (!n) {
      this.busy = true;
      try { tb.innerHTML = '<tr><td colspan="99" class="uit-empty">' + esc(src.empty ? src.empty() : 'no rows') + '</td></tr>'; }
      finally { this.mo && this.mo.takeRecords(); this.busy = false; }
      this.sw = { start: 0, end: 0, n: 0, keys: '' };
      this.t.setAttribute('data-uit-virtual', '0 rows, 0 drawn');
      return;
    }
    var bd = this.band();
    /* a new order starts at its first row: un-scroll the boxes that hold the table (they are all ours or the page's frame) */
    if (kind === 'order') bd.clips.forEach(function (c) { if (c.scrollTop > 0) c.scrollTop = 0; });
    if (kind === 'order') bd = this.band();
    var rh = this.rh || 40, over = src.overscan || 15;
    var vh = bd.h;
    var into = Math.max(0, bd.top - tb.getBoundingClientRect().top);            // pixels of the body scrolled past
    var vs = Math.max(0, Math.min(n - 1, Math.floor(into / rh))), ve = Math.min(n, Math.ceil((into + vh) / rh) + 1);
    var d = this.sw, keysOf = function (a, b) { var k = ''; for (var i = a; i < b; i++) k += src.key(i) + '|'; return k; };
    var covered = !!d && d.n === n && d.end > d.start && d.start <= vs && d.end >= ve;
    /* a scroll inside the drawn band: nothing to do (hysteresis — the band is rebuilt only when an edge is reached) */
    if (covered && (kind === 'scroll' || kind === 'resize')) return;
    if (covered && kind === 'data' && src.patch && keysOf(d.start, d.end) === d.keys) {
      var trs = tb.querySelectorAll(':scope > tr[data-i]');
      for (var p = 0; p < trs.length; p++) src.patch(trs[p], Number(trs[p].getAttribute('data-i')));
      return;
    }
    var start = Math.max(0, vs - over), end = Math.min(n, ve + over);
    var h = spacerRow(start * rh);
    for (var i = start; i < end; i++) h += '<tr data-i="' + i + '" aria-rowindex="' + (i + 2) + '">' + src.row(i) + '</tr>';
    h += spacerRow((n - end) * rh);
    this.busy = true;
    try { tb.innerHTML = h; }
    finally { this.mo && this.mo.takeRecords(); this.busy = false; }
    this.sw = { start: start, end: end, n: n, keys: keysOf(start, end) };
    this.t.setAttribute('data-uit-virtual', n + ' rows, ' + (end - start) + ' drawn');
    this.decorate();                                                              // labels, roles, chevrons on the drawn rows
    /* the real row height (cards on a phone are taller): measured over the drawn band, not assumed */
    /* measured ONCE per layout (width + card/table mode): re-averaging on every rebuild would move every spacer and
       make the rows under the reader's finger jump; a card that is a few px off the average only shifts its own band */
    var drawn = tb.querySelectorAll(':scope > tr[data-i]'), lay = window.innerWidth + (window.matchMedia(MOBILE).matches ? 'c' : 't') + (this.dense ? 'd' : '');
    if (this.rhLay === lay) drawn = [];
    else if (drawn.length) this.rhLay = lay;
    if (drawn.length) {
      var a = drawn[0].getBoundingClientRect(), b = drawn[drawn.length - 1].getBoundingClientRect();
      var m = (b.bottom - a.top) / drawn.length;
      if (m > 4 && Math.abs(m - rh) > 0.5 && !this._remeasure) { this.rh = m; this._remeasure = true; try { this.sw = null; this.swin('resize'); } finally { this._remeasure = false; } return; }
    }
    /* columns only ever widen, so they do not jitter while the drawn band changes (not on a phone: cards) */
    var hr = this.t.tHead && this.t.tHead.rows[this.t.tHead.rows.length - 1];
    if (hr && !window.matchMedia(MOBILE).matches) [].forEach.call(hr.cells, function (th) { var w = th.offsetWidth; if (w > (th._uitW || 0)) { th._uitW = w; th.style.minWidth = w + 'px'; } });
    if (src.onDraw) src.onDraw(this.sw);
  };
  /* how many rows are drawn right now (for a page footer) */
  Table.prototype.drawnCount = function () { return this.sw ? this.sw.end - this.sw.start : 0; };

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
    var tb = this.t.tBodies[0]; if (!tb || this.o.virtual === false || this.src) { this.pool = null; return; }   // source mode: the page's data is the pool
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
    /* 2026-10-12: with the full-page rule most tables have no scrolling ancestor, so sc is `window` — and
       document.contains(window) throws ("parameter 1 is not of type 'Node'"), seen on alerts + writing-board. */
    if (this.sc && (this.sc === window || document.contains(this.sc))) return this.sc;
    for (var n = this.t.parentElement; n && n !== document.body; n = n.parentElement) {
      var oy = getComputedStyle(n).overflowY;
      if (oy === 'auto' || oy === 'scroll') { this.sc = n; break; }
    }
    if (!this.sc) this.sc = window;
    var self = this, ticking = false;
    this.sc.addEventListener('scroll', function () {
      if ((!self.pool && !self.src) || ticking) return; ticking = true;
      requestAnimationFrame(function () { ticking = false; if (self.src) self.swin('scroll'); else self.vwin(false); });
    }, { passive: true });
    return this.sc;
  };
  Table.prototype.vwin = function (force) {
    var tb = this.t.tBodies[0]; if (!tb || !this.pool) return;
    var vis = this.pool.filter(function (tr) { return !tr.classList.contains('uit-hide'); });
    if (this.pgSlice) vis = vis.slice(this.pgSlice[0], this.pgSlice[1]);   // row pages (S2 29-11)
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

  /* the generated CSS (number alignment, hidden columns, sticky leading columns) from the EFFECTIVE hidden list */
  Table.prototype.hiddenAll = function () { return this.hidden.concat(this.autoHidden || []); };
  Table.prototype.restyle = function () {
    var L = this.L || this.labels(), num = this.num || [], id = '#' + this.id, css = '', hide = this.hiddenAll();
    L.forEach(function (lab, i) {
      var n = i + 1;
      if (num[i]) css += id + ' > * > tr > :nth-child(' + n + '){text-align:right;font-variant-numeric:tabular-nums}';
      if (lab && hide.indexOf(lab) >= 0) css += id + ' > * > tr > :nth-child(' + n + '){display:none !important}';
    });
    css += id + ' > tbody > tr.uit-pg-hide{display:none !important}';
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
  };
  /* desktop auto-fit: while the table is wider than its scrolling box, hide the rightmost visible non-sticky column */
  Table.prototype.fit = function () {
    var mobile = window.matchMedia(MOBILE).matches;
    if (this.o.autoFit === false || this.userChose || mobile) { if (this.autoHidden.length) { this.autoHidden = []; this.restyle(); } this.chip(); return; }
    var box = null; for (var a = this.t.parentElement; a && a !== document.body; a = a.parentElement) { var ox = getComputedStyle(a).overflowX; if (ox === 'auto' || ox === 'scroll') { box = a; break; } }
    if (!box) { this.chip(); return; }
    var L = this.L || this.labels(), stick = this.o.stick == null ? 1 : this.o.stick, guard = 0, skip = [];
    while (box.scrollWidth > box.clientWidth + 2 && guard++ < 60) {
      var hide = this.hiddenAll(), j = -1;
      for (var k = L.length - 1; k >= Math.max(stick, 1); k--) if (L[k] && hide.indexOf(L[k]) < 0 && skip.indexOf(L[k]) < 0) { j = k; break; }
      if (j < 0) break;
      var before = box.scrollWidth;
      this.autoHidden.push(L[j]); this.restyle();
      if (box.scrollWidth >= before) { this.autoHidden.pop(); this.restyle(); skip.push(L[j]); }   // hiding this one did not narrow the table (fixed width / tiny column): keep it, try the next
    }
    this.chip();
  };
  /* the "N columns hidden to fit" chip beside Columns (click = open the chooser) */
  Table.prototype.chip = function () {
    if (!this.bar) return;
    var c = this.bar.querySelector('.uit-fit');
    var n = (this.autoHidden || []).length;
    if (!n) { if (c) c.hidden = true; return; }
    if (!c) { c = document.createElement('button'); c.type = 'button'; c.className = 'uit-b uit-fit'; var self = this;
      c.addEventListener('click', function (e) { e.stopPropagation(); var b = self.bar.querySelector('.uit-cols-b'); if (b) b.click(); });
      var w = this.bar.querySelector('.uit-cols-w'); w.parentNode.insertBefore(c, w.nextSibling); }
    c.hidden = false; c.textContent = '+' + n + ' column' + (n > 1 ? 's' : '') + ' hidden to fit';
    c.title = 'Hidden so the table fits the screen: ' + this.autoHidden.join(', ') + '. Click → Columns to show any of them.';
  };
  /* long DOM tables: pages of 100 (50 / 200 / all). Rows hidden by the filter do not count; detail rows follow their row. */
  var PAGE_FROM = 150;
  Table.prototype.paginate = function (rows) {
    var self = this, vis = rows.filter(function (tr) { return !tr.classList.contains('uit-hide'); });
    var on = !this.src && this.o.pages !== false && rows.length > PAGE_FROM && this.per > 0;
    var sig = this.q + '|' + (this.sort ? this.sort.label + this.sort.dir : '') + '|' + rows.length;
    if (sig !== this.pgSig) { this.pgSig = sig; this.page = 0; }
    var pages = on ? Math.max(1, Math.ceil(vis.length / this.per)) : 1;
    if (this.page > pages - 1) this.page = pages - 1;
    var a = this.page * this.per, b = a + this.per;
    /* pool mode (the helper draws only the rows near the screen): vwin() draws from this page's slice */
    this.pgSlice = on && this.pool ? [a, b] : null;
    if (this.pool) { rows.forEach(function (tr) { if (tr.classList.contains('uit-pg-hide')) tr.classList.remove('uit-pg-hide'); }); this.pager(on || (rows.length > PAGE_FROM && this.per === 0), vis.length, pages); return; }
    vis.forEach(function (tr, i) {
      var out = on && (i < a || i >= b);
      tr.classList.toggle('uit-pg-hide', out);
      var nx = tr.nextElementSibling;
      while (nx && (nx.classList.contains('detail') || nx.classList.contains('full'))) { nx.classList.toggle('uit-pg-hide', out); nx = nx.nextElementSibling; }
    });
    if (!on) rows.forEach(function (tr) { if (tr.classList.contains('uit-pg-hide')) tr.classList.remove('uit-pg-hide'); });
    this.pager(on || (rows.length > PAGE_FROM && this.per === 0), vis.length, pages);
  };
  Table.prototype.pager = function (show, n, pages) {
    if (!this.bar) return;
    var g = this.bar.querySelector('.uit-pg'), self = this;
    if (!show) { if (g) g.hidden = true; return; }
    if (!g) {
      g = document.createElement('span'); g.className = 'uit-pg'; this.bar.appendChild(g);
      g.addEventListener('click', function (e) { var b = e.target.closest('[data-pg]'); if (!b || b.disabled) return; self.page += Number(b.getAttribute('data-pg')); self.decorate(); var top = self.bar.getBoundingClientRect().top; if (top < 0) self.bar.scrollIntoView({ block: 'start' }); });
      g.addEventListener('change', function (e) { if (!e.target.hasAttribute('data-per')) return; self.per = Number(e.target.value) || 0; store(self.key + '-per', self.per); self.page = 0; self.decorate(); });
    }
    g.hidden = false;
    var a = n ? (this.per ? this.page * this.per : 0) + 1 : 0, b = this.per ? Math.min(n, (this.page + 1) * this.per) : n;
    var html = '<button type="button" class="uit-b" data-pg="-1"' + (this.page <= 0 ? ' disabled' : '') + ' aria-label="Previous page">◀</button>'
      + '<span class="uit-pg-t">' + a.toLocaleString('en-IN') + '–' + b.toLocaleString('en-IN') + ' of ' + n.toLocaleString('en-IN') + '</span>'
      + '<button type="button" class="uit-b" data-pg="1"' + (this.page >= pages - 1 ? ' disabled' : '') + ' aria-label="Next page">▶</button>'
      + '<select data-per aria-label="Rows per page">' + [50, 100, 200, 0].map(function (v) { return '<option value="' + v + '"' + (v === self.per ? ' selected' : '') + '>' + (v ? v + ' / page' : 'all rows') + '</option>'; }).join('') + '</select>';
    if (g.__h !== html) { g.innerHTML = html; g.__h = html; }
  };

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
        this.num = num; this.fitDone = false; this.L = L;
        this.autoHidden = [];                                   // labels / width changed: fit again from scratch
        this.restyle();
        this.paintChooser();
      }
      /* per row: labels for the card view, roles, the chevron (virtual: only the rows drawn) */
      this.L = L;
      if (!this.pool) rows.forEach(function (tr) { self.decorateRow(tr); });
      if (!this.src) { this.applyFilter(rows); if (this.sort) this.applySort(rows); this.paginate(rows); }   // source mode: the page filters + sorts its full data
      this.fit();                                             // every pass: rows arrive after the first (empty) draw
      if (this.pool) { this.vRange = null; this.vwin(true); }
      else if (!this.src && this.t.hasAttribute('data-uit-virtual')) { this.t.removeAttribute('data-uit-virtual'); this.t.removeAttribute('aria-rowcount'); }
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
    if (this.src) { bar.querySelector('.uit-q').hidden = true; bar.classList.add('uit-bar-src'); }   // the page's own search runs over every row
    if (this.o.toolbar) this.o.toolbar.appendChild(bar);
    else { var host = this.t.parentNode; host.parentNode.insertBefore(bar, host); bar.classList.add('uit-bar-own'); }
    this.bar = bar;
  };
  Table.prototype.paintChooser = function () {
    var box = this.bar.querySelector('.uit-cols'), L = this.labels(), hide = this.hiddenAll();
    box.innerHTML = '<div class="uit-cols-hd">Columns</div>' + L.map(function (l, i) {
      if (!l) return '';
      return '<label><input type="checkbox" data-l="' + esc(l) + '"' + (hide.indexOf(l) < 0 ? ' checked' : '') + (i === 0 ? ' disabled' : '') + '> ' + esc(l) + '</label>';
    }).join('') + '<button type="button" class="uit-b uit-cols-all">Show all</button>'
      + (this.defHidden.length ? '<button type="button" class="uit-b uit-cols-def" title="Back to the readable default set">Default</button>' : '');
  };
  /* T104: hidden-column state — one stored list per view (this.hideKey); every write goes through store() (try/catch) */
  Table.prototype.setHidden = function (label, hide) {
    if (this.autoHidden && this.autoHidden.length) { this.hidden = this.hiddenAll(); this.autoHidden = []; }
    this.userChose = true;
    var i = this.hidden.indexOf(label);
    if (!hide && i >= 0) this.hidden.splice(i, 1); else if (hide && i < 0) this.hidden.push(label);
    store(this.hideKey, this.hidden); this.sig = ''; this.decorate();
  };
  Table.prototype.resetHidden = function (list) {
    this.autoHidden = []; this.userChose = true;
    this.hidden = (list || []).slice(); store(this.hideKey, this.hidden); this.sig = ''; this.decorate();
  };
  Table.prototype.view = function (name, defaults) {
    this.hideKey = name ? this.key + '-' + name + '-hide' : this.key + '-hide';
    this.defHidden = Array.isArray(defaults) ? defaults.slice() : [];
    var h = store(this.hideKey);
    this.hidden = Array.isArray(h) ? h : this.defHidden.slice();
    this.sig = ''; this.decorate();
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
      self.setHidden(l, !e.target.checked);
    });
    box.addEventListener('click', function (e) {
      if (e.target.closest('.uit-cols-all')) self.resetHidden([]);
      else if (e.target.closest('.uit-cols-def')) self.resetHidden(self.defHidden);
    });
    bar.querySelector('.uit-dense-b').addEventListener('click', function (e) {
      self.dense = !self.dense; store(self.key + '-dense', self.dense); t.classList.toggle('uit-dense', self.dense);
      e.target.setAttribute('aria-pressed', self.dense ? 'true' : 'false'); self.sig = ''; self.decorate(); if (self.src) { self.sw = null; self.swin('resize'); }   // source mode: a new row height, a new band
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
    var L = this.labels(), hide = this.hiddenAll(), all = this.rows();
    var cols = L.map(function (l, i) { return hide.indexOf(l) < 0 ? i : -1; }).filter(function (i) { return i >= 0; });
    var clean = window.__agCsv && __agCsv.cleanCell ? __agCsv.cleanCell : function (s) { return s; };
    var field = window.__agCsv && __agCsv.csvField ? __agCsv.csvField : function (s) { s = String(s == null ? '' : s); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var shown = all.filter(function (tr) { return !tr.classList.contains('uit-hide'); });
    var src = this.src && typeof this.src.csv === 'function' ? this.src : null;
    var rowsNote = src ? src.count() + ' rows (every row of the page\'s current search and sort, not only the rows drawn on screen)'
      : shown.length + ' shown of ' + all.length + (this.q ? ' (filter "' + this.q + '")' : '');
    var out = [['Antigravity', document.title], ['Page', location.pathname], ['Exported', new Date().toLocaleString('en-IN')],
      ['Rows', rowsNote + (hide.length ? ' · hidden columns: ' + hide.join(', ') : '')], [],
      cols.map(function (i) { return L[i]; })];
    if (src) { for (var r = 0, n = src.count(); r < n; r++) { var v = src.csv(r) || []; out.push(cols.map(function (i) { return clean(v[i] == null ? '' : String(v[i])); })); } }
    else shown.forEach(function (tr) { out.push(cols.map(function (i) { var c = tr.cells[i]; return c ? clean(c.innerText != null && c.innerText !== '' ? c.innerText : c.textContent) : ''; })); });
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
  window.UITable = { enhance: enhance, numOf: numOf, all: registry, Table: Table };   // Table: for test/ui-optwatch.test.js (swin on a stub DOM)
})();
