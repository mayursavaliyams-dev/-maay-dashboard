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
   T153 (owner A17 / S1 T130, docs/244 §6/§10): when the body carries preLimits / postLimits, splitHtml shows the
   FROZEN pre-limits archive and the gated post-limits figures side by side — never summed, never 0 for "no entry yet".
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

    h += splitHtml(j);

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

  /* ── T153 (owner A17, S1 T130, docs/244 §6/§10): pre-limits and post-limits SIDE BY SIDE, never summed.
       preLimits  = FROZEN archive (totals, books, counterfactual replay) exactly as sent.
       postLimits = gated entries only, from `since`; NO_ENTRY_YET / NO_GATE / UNREADABLE say so (never a fake 0).
       The page adds nothing up: every figure is a backend field. ── */
  var POST_STATE = {
    COUNTING: { label: 'COUNTING', cls: 'ok' }, NO_ENTRY_YET: { label: 'NO GATED ENTRY YET', cls: 'warn' },
    NO_GATE: { label: 'NO GATE', cls: 'warn' }, UNREADABLE: { label: 'UNREADABLE', cls: 'dn' }
  };
  var RULE_NAME = {
    max_open_trades: 'Open at once', max_trades_per_day: 'Entries today', max_daily_loss_rs: 'Daily loss (₹ realised)',
    stop_after_consecutive_losses: 'Losses in a row', one_position_per_underlying: 'One per underlying'
  };
  function hasSplit(j) { return !!(j && (j.preLimits || j.postLimits)); }
  function stamp(iso) { if (!iso) return '—'; var d = new Date(iso); if (isNaN(d)) return String(iso); return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST'; }
  /** a rule value: number → digits (₹ for the loss rule), true/false → on/off, {NIFTY:1} → "NIFTY 1", {} → "none" */
  function ruleVal(k, v, isLimit) {
    if (v == null) return '—';
    if (typeof v === 'boolean') return v ? 'on' : 'off';
    if (typeof v === 'object') { var ks = Object.keys(v); return ks.length ? ks.map(function (u) { return u + ' ' + count(v[u]); }).join(', ') : 'none'; }
    if (k !== 'max_daily_loss_rs') return count(v);
    return isLimit ? rs(v).replace(/^[+−]/, '') : rs(v); /* a limit is a size, not a gain: no sign */
  }
  function preHtml(p, notIn) {
    if (!p) return '<div class="mu">pre-limits: not sent by the backend</div>';
    if (p.status !== 'FROZEN') return '<div class="dn">pre-limits ' + esc(p.status || '—') + (p.reason ? ' — ' + esc(p.reason) : '') + '</div>';
    var T = p.totals || {}, R = T.realizedRs || {}, N = T.tradesN || {};
    var h = '<div class="kv pb-kv">'
      + '<span class="l">Realised, all the archive holds' + (R.status === 'PARTIAL' ? ' <b class="pill warn">PARTIAL</b>' : '') + '</span><span class="v big ' + cls(R.value) + '" id="pbPreRs">' + esc(rs(R.value)) + '</span><span class="mu pb-m">' + (R.booksCounted != null ? esc(R.booksCounted + ' book(s)') : '') + '</span>'
      + '<span class="l">Trades</span><span class="v" id="pbPreN">' + esc(count(N.value)) + '</span><span class="mu pb-m"></span></div>'
      + '<div class="pb-s mu">Frozen ' + esc(stamp(p.archivedAt)) + ' · last day ' + esc(p.lastDay || '—') + ' · ' + esc(p.dir || '') + '</div>';
    var bs = (p.books || []).filter(function (b) { return b && b.status === 'OK' && b.total; });
    if (bs.length) {
      h += '<table class="pb-t" id="pbPreBooks"><caption class="mu">Per book (archive, never recomputed)</caption><thead><tr><th scope="col">Book</th><th scope="col">Realised</th><th scope="col">Trades</th></tr></thead><tbody>'
        + bs.map(function (b) {
          var why = notIn[b.id];
          return '<tr data-pre="' + esc(b.id) + '"><th scope="row">' + esc(b.name || b.id) + (why ? ' <span class="mu" title="' + esc(why) + '">(not in total)</span>' : '') + '</th>'
            + '<td class="num ' + cls(b.total.realizedRs) + '">' + esc(rs(b.total.realizedRs)) + '</td><td class="num">' + esc(count(b.total.tradesN)) + '</td></tr>';
        }).join('') + '</tbody></table>';
    }
    var cf = p.counterfactual;
    if (cf && cf.length) {
      h += '<table class="pb-t" id="pbCf"><caption class="mu">Replay: the same entries through the new limits (report only)</caption><thead><tr><th scope="col">Day</th><th scope="col">Taken</th><th scope="col">₹</th><th scope="col">Limits would take</th><th scope="col">₹</th><th scope="col">Refused</th></tr></thead><tbody>'
        + cf.map(function (d) {
          return '<tr><th scope="row">' + esc(d.day) + '</th><td class="num">' + esc(count(d.actualN)) + '</td><td class="num ' + cls(d.actualRealizedRs) + '">' + esc(rs(d.actualRealizedRs)) + '</td>'
            + '<td class="num">' + esc(count(d.wouldTakeN)) + '</td><td class="num ' + cls(d.wouldTakeRealizedRs) + '">' + esc(rs(d.wouldTakeRealizedRs)) + '</td><td class="num">' + esc(count(d.refusedN)) + '</td></tr>';
        }).join('') + '</tbody></table>'
        + '<div class="pb-s mu">A replay shows the limits bind; a few trades on one day are not evidence of an edge.</div>';
    }
    return h;
  }
  function postHtml(q) {
    if (!q) return '<div class="mu">post-limits: not sent by the backend</div>';
    var st = POST_STATE[q.status] || { label: q.status || '—', cls: '' };
    var h = '<div class="pb-s">Gate: <b class="pill ' + st.cls + '" id="pbPostSt">' + esc(st.label) + '</b>'
      + (q.enforced === true ? ' <span class="pill ok">ENFORCED</span>' : q.enforced === false ? ' <span class="pill warn">NOT ENFORCED</span>' : '')
      + (q.reason ? ' <span class="dn">' + esc(q.reason) + '</span>' : '') + '</div>';
    if (q.status === 'NO_GATE' || q.status === 'UNREADABLE') return h + '<div class="mu" id="pbPostNone">no post-limits figures — nothing is shown as ₹0</div>';
    var T = q.totals || {};
    if (q.status === 'COUNTING') {
      var unk = num(T.pnlUnknown) || 0;
      h += '<div class="kv pb-kv">'
        + '<span class="l">Realised since the limits' + (unk > 0 ? ' <b class="pill warn" title="trades with unknown ₹ P&amp;L are counted, not added as ₹0">PARTIAL</b>' : '') + '</span><span class="v big ' + cls(T.realizedRs) + '" id="pbPostRs">' + esc(rs(T.realizedRs)) + '</span><span class="mu pb-m">' + esc(count(T.closed) + ' closed') + '</span>'
        + '<span class="l">Entries · open</span><span class="v" id="pbPostN">' + esc(count(T.entries) + ' · ' + count(T.open)) + '</span><span class="mu pb-m"></span>'
        + '<span class="l">Wins · losses</span><span class="v">' + esc(count(T.wins) + ' · ' + count(T.losses)) + '</span><span class="mu pb-m"></span>'
        + (unk > 0 ? '<span class="l">Unknown ₹ P&amp;L</span><span class="v warn" id="pbPostUnk">' + esc(count(unk)) + '</span><span class="mu pb-m">not added</span>' : '')
        + '</div>'
        + '<div class="pb-s mu">Since ' + esc(stamp(q.since && q.since.firstEntryIso)) + (q.since && q.since.engine ? ' (first: ' + esc(q.since.engine) + ')' : '') + (q.days != null ? ' · ' + esc(count(q.days)) + ' day(s)' : '') + '</div>';
      var by = q.byEngine || {}, ids = Object.keys(by).sort();
      if (ids.length) {
        h += '<table class="pb-t" id="pbPostBooks"><caption class="mu">Per engine (gated entries only)</caption><thead><tr><th scope="col">Engine</th><th scope="col">Entries</th><th scope="col">Open</th><th scope="col">Realised</th><th scope="col">Unknown</th></tr></thead><tbody>'
          + ids.map(function (e) { var b = by[e] || {}; return '<tr data-post="' + esc(e) + '"><th scope="row">' + esc(e) + '</th><td class="num">' + esc(count(b.entries)) + '</td><td class="num">' + esc(count(b.open)) + '</td><td class="num ' + cls(b.realizedRs) + '">' + esc(rs(b.realizedRs)) + '</td><td class="num' + (num(b.pnlUnknown) > 0 ? ' warn' : '') + '">' + esc(count(b.pnlUnknown)) + '</td></tr>'; }).join('')
          + '</tbody></table>';
      }
    } else {
      h += '<div class="mu" id="pbPostNone">no gated entry yet — post-limits figures start at the first entry the limits allow (nothing counted, not ₹0)</div>';
    }
    h += limitsHtml(q);
    return h;
  }
  /** today: each limit vs its current value, refusals and pre-limits exits per engine — as sent */
  function limitsHtml(q) {
    var L = q.limits, t = q.today || {}, h = '';
    if (L && typeof L === 'object') {
      var ks = Object.keys(L);
      h += '<table class="pb-t" id="pbLimits"><caption class="mu">Limits now' + (t.day ? ' · ' + esc(t.day) : '') + '</caption><thead><tr><th scope="col">Rule</th><th scope="col">Limit</th><th scope="col">Now</th><th scope="col">State</th></tr></thead><tbody>'
        + ks.map(function (k) {
          var r = L[k] || {}, wb = r.wouldBlock;
          return '<tr data-rule="' + esc(k) + '"><th scope="row">' + esc(RULE_NAME[k] || k) + '</th><td class="num">' + esc(ruleVal(k, r.limit, true)) + '</td><td class="num">' + esc(ruleVal(k, r.current)) + '</td>'
            + '<td class="pb-st ' + (wb === true ? 'dn' : wb === false ? 'ok' : '') + '">' + (wb === true ? 'BLOCKS new entries' : wb === false ? 'room' : '—') + '</td></tr>';
        }).join('') + '</tbody></table>';
    } else h += '<div class="pb-s mu">Limits now: — (not sent)</div>';
    var be = t.byEngine || {}, eids = Object.keys(be).sort();
    if (eids.length) {
      h += '<table class="pb-t" id="pbRefused"><caption class="mu">Today per engine</caption><thead><tr><th scope="col">Engine</th><th scope="col">Allowed</th><th scope="col">Refused</th><th scope="col">Exits</th><th scope="col">Last refusal</th></tr></thead><tbody>'
        + eids.map(function (e) { var b = be[e] || {}; return '<tr data-eng="' + esc(e) + '"><th scope="row">' + esc(e) + '</th><td class="num">' + esc(count(b.allowed)) + '</td><td class="num' + (num(b.refused) > 0 ? ' warn' : '') + '" title="' + esc(count(b.refusedDistinct) + ' distinct') + '">' + esc(count(b.refused)) + '</td><td class="num">' + esc(count(b.exits)) + '</td><td class="pb-st">' + esc(b.lastReason || '—') + '</td></tr>'; }).join('')
        + '</tbody></table>';
    } else h += '<div class="pb-s mu" id="pbRefusedNone">Today per engine: no entry attempt yet</div>';
    var px = t.preLimitsExits || {}, pids = Object.keys(px).sort();
    if (pids.length) {
      h += '<div class="pb-s mu" id="pbPreExits"><b>Exits of positions opened before the limits</b> (not gated trades): '
        + esc(pids.map(function (e) { var x = px[e] || {}; return e + ' ' + count(x.n) + ' · ' + rs(x.pnlRs) + (num(x.pnlUnknown) > 0 ? ' (+' + count(x.pnlUnknown) + ' unknown)' : ''); }).join('; ')) + '</div>';
    }
    return h;
  }
  /** the two periods side by side (stack on phone); empty string when the backend sends neither */
  function splitHtml(j) {
    if (!hasSplit(j)) return '';
    var notIn = {}; ((j.totals && j.totals.notInTotal) || []).forEach(function (x) { if (x && x.id) notIn[x.id] = x.reason || 'not in the total'; });
    return '<div class="pb-s pb-scope" id="pbScope">' + esc(j.booksScope || 'the totals above mix both periods') + '</div>'
      + '<div class="pb-split" id="pbSplit" role="group" aria-label="Paper results before and after the risk limits (never added together)">'
      + '<section class="pb-col" id="pbPre"><h3>Before the limits <span class="pill">FROZEN</span><span class="mu pb-gu"> · જૂના paper આંકડા</span></h3>' + preHtml(j.preLimits, notIn) + '</section>'
      + '<section class="pb-col" id="pbPost"><h3>After the limits<span class="mu pb-gu"> · નવા નિયમ પછી</span></h3>' + postHtml(j.postLimits) + '</section>'
      + '</div><div class="pb-s mu">The two columns are separate periods — never added together.</div>';
  }

  /** footer text: endpoint, day, paper/read-only, generated time */
  function foot(j, hm) {
    if (!usable(j)) return EP;
    var t = j.generatedAt != null && hm ? ' · generated ' + hm(j.generatedAt) + ' IST' : '';
    return EP + ' · ' + (j.mode || 'paper') + (j.readOnly ? ', read only' : '') + ' · broker calls ' + count(j.brokerCalls) + t + (j.cached ? ' (cached)' : '');
  }

  return { EP: EP, UNAVAILABLE: UNAVAILABLE, esc: esc, rs: rs, count: count, chip: chip, badge: badge, measure: measure, bookState: bookState, html: html, foot: foot, splitHtml: splitHtml, ruleVal: ruleVal };
});
