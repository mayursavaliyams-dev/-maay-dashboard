/* ═══════════════════════════════════════════════════════════════════════════
   home-books — T57 "Paper books" card on /home.html (docs/233-UI-FOLLOWUPS.md "T57 Paper books card").
   Pure functions, no DOM, so test/ui-paper-books.test.js checks them in node.
   <script src="/js/home-books.js"></script> → window.HomeBooks

   Source: GET /api/paper/books (S1 T44, paper-books.js, docs/242), read only →
     { ok, day, mode:'paper', readOnly:true, totals:{ status, statusRule, unreadable[], absent[], notInTotal[{id,reason}],
       booksInTotal, todayRealizedRs|weekRealizedRs|totalRealizedRs|todayUnrealizedRs|openPositions|tradesN:
       { value|null, status, booksCounted, missing[{id,reason}] } }, books[], stateBooks[] }
   THE RULE: the page never computes a total. Every total and every status on the card is the backend's own
   (totals.*.value / totals.status / totals.*.status). The chip is COMPLETE / PARTIAL exactly as sent;
   no answer / ok:false → UNAVAILABLE. Books are listed, never summed.
   Rules: ₹ in English digits with the sign; null → "—" (never ₹0); unreadable book → "— unreadable: <reason>";
          ABSENT → "not running today"; notInTotal books in their own list with the reason, never in the total.
   Every string from the API is escaped before it reaches innerHTML.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HomeBooks = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var EP = '/api/paper/books';
  var UNAVAILABLE = 'paper books unavailable';
  var READ_FAIL = { UNREADABLE: 1, BAD_SHAPE: 1, RECOVERED_FROM_BAK: 1 };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { return v != null && v !== '' && typeof v !== 'boolean' && isFinite(v) ? Number(v) : null; }

  /** "+₹1,23,456.70" / "−₹893.30" / "₹0.00"; English digits, Indian grouping, sign shown; null → "—" */
  function rs(v) {
    var n = num(v); if (n == null) return '—';
    var s = Math.abs(n).toFixed(2), i = s.slice(0, -3), d = s.slice(-3);
    if (i.length > 3) { var last = i.slice(-3), rest = i.slice(0, -3); i = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + last; }
    var sign = Number(s) === 0 ? '' : n < 0 ? '−' : '+';
    return sign + '₹' + i + d;
  }
  function count(v) { var n = num(v); return n == null ? '—' : String(Math.round(n)); }
  function cls(v) { var n = num(v); return n == null || n === 0 ? 'mu' : n > 0 ? 'up' : 'dn'; }
  function usable(j) { return !!(j && j.ok !== false && j.totals && typeof j.totals === 'object'); }

  /** the card chip: the backend's totals.status as sent; no answer → UNAVAILABLE */
  function chip(j) {
    if (!usable(j)) return { label: 'UNAVAILABLE', cls: '', title: (j && j.error) ? String(j.error) : 'GET ' + EP + ' did not answer' };
    var s = j.totals.status;
    if (s === 'COMPLETE') return { label: 'COMPLETE', cls: 'ok', title: j.totals.statusRule || '' };
    if (s === 'PARTIAL') return { label: 'PARTIAL', cls: 'warn', title: j.totals.statusRule || '' };
    return { label: '—', cls: '', title: 'backend sent no status' };
  }
  function badge(j) {
    var c = chip(j);
    return '<span class="pill' + (c.cls ? ' ' + c.cls : '') + '" id="pbStatus" title="' + esc(c.title) + '">' + esc(c.label) + '</span>';
  }

  /** id → display name, from books[] / stateBooks[] */
  function nameOf(j, id) {
    var all = [].concat((j && j.books) || [], (j && j.stateBooks) || []);
    for (var i = 0; i < all.length; i++) if (all[i] && all[i].id === id) return all[i].name || id;
    return id;
  }

  /** one totals measure → { text, value, partial, missing:"a (why); b (why)" }. The value is the backend's, untouched. */
  function measure(j, key, fmt) {
    var m = j.totals[key];
    if (!m || typeof m !== 'object') return { text: '—', value: null, partial: false, status: null, missing: '' };
    var miss = (m.missing || []).map(function (x) { return nameOf(j, x.id) + (x.reason ? ' (' + x.reason + ')' : ''); });
    return { text: (fmt || rs)(m.value), value: num(m.value), partial: m.status === 'PARTIAL', status: m.status || null, missing: miss.join('; '), names: (m.missing || []).map(function (x) { return nameOf(j, x.id); }).join(', '), counted: m.booksCounted };
  }

  /** the book's own status cell: OK / not running today / — unreadable: reason */
  function bookState(b) {
    if (!b) return { text: '—', cls: '' };
    if (b.status === 'ABSENT') return { text: 'not running today', cls: 'mu', title: b.reason || '' };
    if (READ_FAIL[b.status] || (b.status && b.status !== 'OK')) return { text: '— unreadable: ' + (b.reason || b.status), cls: 'dn', title: b.status };
    var pm = (b.today && num(b.today.pnlMissingN)) || 0;
    if (pm > 0) return { text: 'OK · ' + pm + ' trade(s) with no ₹ P&L', cls: 'warn', title: 'counted as missing, not ₹0' };
    return { text: 'OK', cls: 'ok', title: '' };
  }

  function bookRow(b) {
    var st = bookState(b), t = b.today || null, readable = b.status === 'OK';
    var real = readable && t ? t.realizedRs : null, unr = readable && t ? t.unrealizedRs : null, open = readable ? b.open : null;
    var unrTitle = t && t.unrealizedNote ? t.unrealizedNote : '', openTitle = b.openNote || '';
    return '<tr data-book="' + esc(b.id) + '">'
      + '<th scope="row" title="' + esc(b.engine || b.id) + '">' + esc(b.name || b.id) + '</th>'
      + '<td class="num ' + cls(real) + '">' + esc(rs(real)) + '</td>'
      + '<td class="num ' + cls(unr) + '"' + (unr == null && unrTitle ? ' title="' + esc(unrTitle) + '"' : '') + '>' + esc(rs(unr)) + '</td>'
      + '<td class="num"' + (num(open) == null && openTitle ? ' title="' + esc(openTitle) + '"' : '') + '>' + esc(count(open)) + '</td>'
      + '<td class="pb-st ' + st.cls + '"' + (st.title ? ' title="' + esc(st.title) + '"' : '') + '>' + esc(st.text) + '</td></tr>';
  }

  /** escaped HTML for the card body. j = API body (null on 404 / network error) */
  function html(j) {
    if (!usable(j)) {
      var why = j && j.error ? String(j.error) : 'GET ' + EP + ' did not answer';
      return '<div class="mu" title="' + esc(why) + '">' + esc(UNAVAILABLE) + ' — no total is shown</div>';
    }
    var T = j.totals;
    var rows = [
      ['Realized today', measure(j, 'todayRealizedRs'), true],
      ['Unrealized (open, last saved mark)', measure(j, 'todayUnrealizedRs'), false],
      ['Open positions', measure(j, 'openPositions', count), false],
      ['Realized this week', measure(j, 'weekRealizedRs'), false],
      ['Realized, all the ledgers hold', measure(j, 'totalRealizedRs'), false]
    ];
    var h = '<div class="kv pb-kv">';
    rows.forEach(function (r, i) {
      var m = r[1], id = ['pbToday', 'pbUnreal', 'pbOpen', 'pbWeek', 'pbAll'][i];
      h += '<span class="l">' + esc(r[0]) + (m.partial ? ' <b class="pill warn" title="' + esc('not counted: ' + (m.missing || '—')) + '">PARTIAL</b>' : '') + '</span>'
        + '<span class="v ' + (r[2] ? 'big ' : '') + (i === 2 ? '' : cls(m.value)) + '" id="' + id + '">' + esc(m.text) + '</span>'
        + '<span class="mu pb-m">' + (m.counted != null ? esc(m.counted + ' book(s)') : '') + '</span>';
    });
    h += '</div>';
    /* each PARTIAL measure: the left-out books on a full-width line (names; the backend reasons in the tooltip) */
    rows.forEach(function (r) { var m = r[1]; if (m.partial) h += '<div class="pb-s pb-miss" title="' + esc(m.missing || 'backend named no book') + '"><b>' + esc(r[0]) + '</b> PARTIAL — not counted: ' + esc(m.names || '—') + '</div>'; });

    var unread = (T.unreadable || []).map(function (u) { return nameOf(j, u.id) + ': ' + (u.reason || u.status || 'unreadable'); });
    if (unread.length) h += '<div class="dn pb-s">— unreadable (left out of the total): ' + esc(unread.join('; ')) + '</div>';

    var inBooks = (j.books || []).filter(function (b) { return b && b.inTotal; });
    h += '<table class="pb-t" id="pbBooks"><caption class="mu">Books in the total (' + esc(count(T.booksInTotal)) + ') · today, ' + esc(j.day || '—') + '</caption>'
      + '<thead><tr><th scope="col">Book</th><th scope="col">Realized</th><th scope="col">Unrealized</th><th scope="col">Open</th><th scope="col">Status</th></tr></thead><tbody>'
      + inBooks.map(bookRow).join('') + '</tbody></table>';

    var nit = T.notInTotal || [];
    if (nit.length) {
      h += '<div class="pb-s mu"><b>Not in the total</b> (listed, never added):</div><ul class="pb-n" id="pbNotIn">'
        + nit.map(function (x) { return '<li><b>' + esc(nameOf(j, x.id)) + '</b> — ' + esc(x.reason || 'no reason sent') + '</li>'; }).join('') + '</ul>';
    }
    return h;
  }

  /** footer text: endpoint, day, paper/read-only, generated time */
  function foot(j, hm) {
    if (!usable(j)) return EP;
    var t = j.generatedAt != null && hm ? ' · generated ' + hm(j.generatedAt) + ' IST' : '';
    return EP + ' · ' + (j.mode || 'paper') + (j.readOnly ? ', read only' : '') + ' · broker calls ' + count(j.brokerCalls) + t + (j.cached ? ' (cached)' : '');
  }

  return { EP: EP, UNAVAILABLE: UNAVAILABLE, esc: esc, rs: rs, count: count, chip: chip, badge: badge, measure: measure, bookState: bookState, html: html, foot: foot };
});
