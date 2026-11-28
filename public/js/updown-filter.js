/* updown-filter.js — "બધા / ▲ ઉપર / ▼ નીચે" filter on every table that shows a direction
   (owner 28-11-2026: "અમુક જગ્યાએ up and down ના filter બોટમાં નથી — બધી જગ્યાએ ચેક કરીને filter એડ કરો").
   One loader: rail.js (same rule as news-chip / export-kit / scroll-jump).

   Which table gets it — only when a column clearly says a direction, found from the header:
     1. a side column   (Side / Dir / Direction / Bias / Signal / Trend / Type / દિશા / બાજુ …) whose cells read
        UP / DOWN / BULL / BEAR / LONG / SHORT / CALL / PUT / CE / PE / ▲ / ▼ / BUY / SELL
     2. otherwise a change column (Chg / Change / % / Move / Return / ફેરફાર …, not OI / volume / IV)
        whose cells carry a sign (+ / − / ▲ / ▼, or the page's up / dn colour class).
   A column counts only when ≥ 50 % of its rows read a direction and it has at least one signed value,
   so an always-positive "Move %" column is never treated as "all up".
   A page that already has its own side filter (EMA Scanner, Big Move Watch …) is left alone.
   Hides rows with a class only — no fetch, no write to the server; choice remembered per page/table. */
(function () {
  'use strict';
  if (window.agUpDown || location.pathname === '/hub.html' || document.documentElement.hasAttribute('data-retired')) return;
  window.agUpDown = true;
  var agc = function (tag, e, why) { if (window.agCatch) window.agCatch(tag, e, why); };

  var SIDE_H = /^(side|dir\.?|direction|bias|signal|trend|type|call\s*\/\s*put(\s*\/\s*wait)?|ce\s*\/\s*pe|view|દિશા|બાજુ|સંકેત|ઝોક)(\s|$|\b)/i;
  var CHG_H = /(chg|chng|change|move|return|gain|ફેરફાર|બદલાવ|ત્યારથી|ચાલ|gap|^(price|rs|day|open થી)\s*%|^%$|±|^\+\s*\/\s*[−-]$)/i;
  var NOT_CHG = /(\boi\b|vol|\biv\b|spread|ratio|pcr|win|mwpl|used|weight|coverage|conf|prob|hit|avg|mean|median|સરેરાશ|within|tick|lead|atr|rate|%ile|=)/i;
  var UP_W = /^(▲|↑|up|bull|bullish|long|call|ce|positive|ઉપર|તેજી)(\b|\s|$)/i;
  var DN_W = /^(▼|↓|down|dn|bear|bearish|short|put|pe|negative|નીચે|મંદી)(\b|\s|$)/i;
  var FLAT_W = /^(wait|neutral|flat|none|mixed|±|સપાટ|રાહ)(\b|\s|$)/i;
  var EMPTY = /^(—|-|–|n\/?a|)$/i;
  var MIN_ROWS = 5;

  function css() {
    var s = document.createElement('style'); s.id = 'ag-ud-css';
    s.textContent =
      '.ag-ud{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin:6px 0;font:12px/1.3 var(--font-ui,system-ui,sans-serif)}' +
      '.ag-ud button{background:var(--panel,#fff);color:var(--text,#111);border:1px solid var(--line,#8886);border-radius:999px;padding:3px 10px;cursor:pointer;font:inherit}' +
      '.ag-ud button.on{border-color:var(--info,#2563eb);font-weight:700}' +
      '.ag-ud button.u{color:var(--up-text,#15803d)}.ag-ud button.d{color:var(--down-text,#b91c1c)}' +
      '.ag-ud button:focus-visible{outline:2px solid var(--info,#2563eb);outline-offset:1px}' +
      '.ag-ud small{color:var(--muted,#777)}' +
      'tr.ag-ud-hide{display:none!important}' +
      '@media print{.ag-ud{display:none!important}}';
    document.head.appendChild(s);
  }

  function firstText(td) {
    var w = document.createTreeWalker(td, NodeFilter.SHOW_TEXT, null), n;
    while ((n = w.nextNode())) { var t = n.nodeValue.replace(/^[^\w઀-૿▲▼↑↓+\-−–±₹.—]+/, '').trim(); if (t && !(n.parentNode.closest && n.parentNode.closest('.ag-news'))) return t; }
    return '';
  }
  function headers(t) {
    var row = (t.tHead && t.tHead.rows[t.tHead.rows.length - 1]) || (t.rows[0] && t.rows[0].querySelector('th') ? t.rows[0] : null);
    if (!row) return null;
    var out = [], i = 0;
    for (var c = 0; c < row.cells.length; c++) { out.push({ i: i, text: (row.cells[c].textContent || '').replace(/[▲▼⇅↕]/g, '').trim() }); i += row.cells[c].colSpan || 1; }
    return out;
  }
  function bodyRows(t) {
    var out = [];
    for (var b = 0; b < t.tBodies.length; b++) for (var r = 0; r < t.tBodies[b].rows.length; r++) {
      var tr = t.tBodies[b].rows[r]; if (tr.cells.length < 2 || tr.querySelectorAll('td').length < 2) continue; out.push(tr);   // a row-header <th> is fine
    }
    return out;
  }
  function cellAt(tr, idx) {
    var i = 0;
    for (var c = 0; c < tr.cells.length; c++) { if (i === idx) return tr.cells[c]; i += tr.cells[c].colSpan || 1; if (i > idx) return null; }
    return null;
  }
  /* {d: +1 up / −1 down / 0 flat, signed: the value itself said so, k: token kind} — null = not a direction */
  function dirSide(td) {
    var t = firstText(td).toUpperCase();
    if (UP_W.test(t)) return { d: 1, signed: true, k: /^(CE|PE)\b/.test(t) ? 'cepe' : /^(CALL|PUT)\b/.test(t) ? 'cp' : 'ud' };
    if (DN_W.test(t)) return { d: -1, signed: true, k: /^(CE|PE)\b/.test(t) ? 'cepe' : /^(CALL|PUT)\b/.test(t) ? 'cp' : 'ud' };
    if (FLAT_W.test(t)) return { d: 0, signed: true, k: '' };
    if (EMPTY.test(t)) return { d: 0, empty: true };
    if (/^\+$/.test(t)) return { d: 1, signed: true, k: 'ud' };              // a "Dir" column written as + / − / ±
    if (/^[−\-–]$/.test(t)) return { d: -1, signed: true, k: 'ud' };
    return null;
  }
  function dirChg(td) {
    var t = firstText(td).replace(/,/g, '');
    if (EMPTY.test(t)) return { d: 0, empty: true };
    var cls = (td.querySelector('.up,.pos,.green,.gain') ? 1 : 0) - (td.querySelector('.dn,.down,.neg,.red,.loss') ? 1 : 0)
      || (/\b(up|pos)\b/.test(td.className) ? 1 : /\b(dn|down|neg)\b/.test(td.className) ? -1 : 0);
    if (/^[▲↑]/.test(t)) return { d: 1, signed: true, k: 'ud' };
    if (/^[▼↓]/.test(t)) return { d: -1, signed: true, k: 'ud' };
    if (/^±$/.test(t)) return { d: 0, signed: true, k: 'ud' };
    if (/^\+$/.test(t)) return { d: 1, signed: true, k: 'ud' };
    if (/^[−\-–]$/.test(t)) return { d: -1, signed: true, k: 'ud' };
    var m = /^([+\-−–])?\s*₹?\s*(\d+(\.\d+)?)/.exec(t);
    if (!m) return null;
    var v = Number(m[2]); if (m[1] && m[1] !== '+') v = -v;
    if (cls && v !== 0) return { d: cls, signed: true, k: 'ud' };
    return { d: v > 0 ? 1 : v < 0 ? -1 : 0, signed: !!m[1] || !!cls, k: 'ud' };
  }
  /* a price cell that carries its day change inside, e.g. "₹19,450 +6.58%" (Stock High Low "Spot") */
  var PRICE_H = /^(spot|price|ltp|share price|ભાવ|stock price|underlying)(\s|$|\b)/i;
  function dirInPrice(td) {
    var t = (td.textContent || '').replace(/,/g, '').trim();
    if (EMPTY.test(t) || /^not read/i.test(t)) return { d: 0, empty: true };
    var m = /([+\-−–])\s*(\d+(\.\d+)?)\s*%/.exec(t);
    if (!m) return null;
    var v = Number(m[2]); return { d: v === 0 ? 0 : m[1] === '+' ? 1 : -1, signed: true, k: 'ud' };
  }
  var LABELS = { ud: ['▲ ઉપર', '▼ નીચે'], cp: ['▲ CALL', '▼ PUT'], cepe: ['CE', 'PE'] };

  function pick(t) {
    var hs = headers(t); if (!hs) return null;
    var rows = bodyRows(t); if (rows.length < MIN_ROWS) return null;
    var cands = hs.filter(function (h) { return SIDE_H.test(h.text); }).map(function (h) { return { h: h, f: dirSide }; })
      .concat(hs.filter(function (h) { return !SIDE_H.test(h.text) && CHG_H.test(h.text) && !NOT_CHG.test(h.text); }).map(function (h) { return { h: h, f: dirChg }; }))
      .concat(hs.filter(function (h) { return PRICE_H.test(h.text); }).map(function (h) { return { h: h, f: dirInPrice, strict: true }; }));
    for (var k = 0; k < cands.length; k++) {
      var c = cands[k], got = 0, full = 0, signed = 0, ups = 0, dns = 0, kinds = {};
      for (var r = 0; r < rows.length; r++) {
        var td = cellAt(rows[r], c.h.i); var x = td && c.f(td);
        if (!td || (x && x.empty)) continue;                                   // a colspan "not read yet" row = no data
        full++; if (!x) continue; got++;
        if (x.signed) signed++; if (x.d > 0) ups++; if (x.d < 0) dns++; if (x.k) kinds[x.k] = (kinds[x.k] || 0) + 1;
      }
      /* the market is shut or data is not in yet: every cell empty → keep the filter ready on a clear header */
      var ok = full === 0 ? !c.strict : got >= full * 0.5 && (signed > 0 || (ups && dns));
      if (!ok) continue;
      var kind = Object.keys(kinds).sort(function (a, b) { return kinds[b] - kinds[a]; })[0] || 'ud';
      return { idx: c.h.i, f: c.f, label: c.h.text, kind: kind };
    }
    return null;
  }

  function ownFilter() {
    return !!document.querySelector('[data-v="UP"],[data-v="DOWN"],[data-side-filter],#aSide,.side-filter,.sfb[data-sf]');
  }

  var tables = [];   // { t, box, mode, col }
  function key(n) { return 'ag-ud:' + location.pathname + ':' + n; }
  function apply(e) {
    var rows = bodyRows(e.t), n = { all: rows.length, up: 0, dn: 0 };
    for (var r = 0; r < rows.length; r++) {
      var td = cellAt(rows[r], e.col.idx), x = td && e.col.f(td), d = x ? x.d : 0;
      if (d > 0) n.up++; else if (d < 0) n.dn++;
      var hide = (e.mode === 'up' && !(d > 0)) || (e.mode === 'dn' && !(d < 0));
      if (rows[r].classList.contains('ag-ud-hide') !== hide) rows[r].classList.toggle('ag-ud-hide', hide);
    }
    var b = e.box.querySelectorAll('button');
    b[0].innerHTML = 'બધા <small>' + n.all + '</small>';
    var L = LABELS[e.col.kind] || LABELS.ud;
    b[1].innerHTML = L[0] + ' <small>' + n.up + '</small>';
    b[2].innerHTML = L[1] + ' <small>' + n.dn + '</small>';
    for (var i = 0; i < b.length; i++) { var on = b[i].getAttribute('data-m') === e.mode; b[i].classList.toggle('on', on); b[i].setAttribute('aria-pressed', on ? 'true' : 'false'); }
  }
  function attach(t, col) {
    var n = tables.length, mode = 'all';
    try { mode = localStorage.getItem(key(n)) || 'all'; } catch (x) { agc('updown.read', x, 'storage blocked'); }
    var box = document.createElement('div'); box.className = 'ag-ud'; box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Up / down filter (' + col.label + ')');
    box.title = 'દિશા "' + col.label + '" column પરથી. ફક્ત દેખાવ — data બદલાતો નથી.';
    box.innerHTML = '<button type="button" data-m="all">બધા</button><button type="button" data-m="up" class="u">▲ ઉપર</button><button type="button" data-m="dn" class="d">▼ નીચે</button>';
    var host = t, p = t.parentElement;
    if (p && p !== document.body && p.children.length === 1) host = p;       // the table's scroll wrapper
    host.parentNode.insertBefore(box, host);
    var e = { t: t, box: box, mode: mode, col: col, n: n };
    box.addEventListener('click', function (ev) {
      var btn = ev.target.closest('button'); if (!btn) return;
      e.mode = btn.getAttribute('data-m');
      try { localStorage.setItem(key(e.n), e.mode); } catch (x) { agc('updown.write', x, 'storage blocked'); }
      apply(e);
    });
    t.setAttribute('data-ag-ud', '1');
    tables.push(e); apply(e);
    new MutationObserver(function () { clearTimeout(e.tm); e.tm = setTimeout(function () { var c = pick(t); if (c) e.col = c; apply(e); }, 60); })
      .observe(t, { childList: true, subtree: true, characterData: true });
  }

  function scan() {
    if (ownFilter()) return;
    var ts = document.querySelectorAll('table:not([data-ag-ud])');
    for (var i = 0; i < ts.length; i++) {
      try { var c = pick(ts[i]); if (c) attach(ts[i], c); } catch (x) { agc('updown.scan', x, 'table skipped'); }
    }
  }

  css();
  var st = 0;
  new MutationObserver(function () { clearTimeout(st); st = setTimeout(scan, 400); })
    .observe(document.body, { childList: true, subtree: true });
  scan();
  window.agUpDownScan = scan; window.agUpDownPick = function (t) { return [headers(t), bodyRows(t).length, pick(t)]; };   // test hooks
})();
