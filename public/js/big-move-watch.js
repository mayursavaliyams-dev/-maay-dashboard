/**
 * big-move-watch.js — T255 part 3: the "Big Move Watch" page (/big-move-watch.html). Pure: builds HTML strings.
 *
 * Contract: docs/261 §3 — GET /api/big-move-watch?limit= → {ok, asOf, stale, staleWhy, session, basis, scoreIs,
 *   rows[{symbol, score (-10..+10 | null), side (CALL | PUT | null, INFO_ONLY), sideIs, reasons[≤3], volRatio, delivPct,
 *   oiQuadrant (LONG_BUILD | SHORT_COVER | SHORT_BUILD | LONG_UNWIND | null), nr7, resultsFlag,
 *   atm{strike, expiry, ce{contractName, ltp}, pe{contractName, ltp}}}]}.
 * Rules: the score is shown exactly as sent and NEVER computed here. Until D1 confirms a cell every score is null:
 *   the page then sorts by volRatio (null last) and says "score waits for D1 confirmation (T253)". Otherwise rows are
 *   ranked by |score| descending, nulls last. Missing → "—", never 0. Contract names go through the contract-name helper
 *   (Copy + ↗ Broker, docs/252 / docs/253) when the page has it. Fixture (/fixtures/big-move-watch.json) only on
 *   404 / 503 — a SAMPLE SHAPE (docs/261 example values, score null), never a measurement.
 * Node: module.exports for test/ui-big-move-watch.test.js. Browser: window.BigMoveWatch.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BigMoveWatch = api;
}(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var API = '/api/big-move-watch', FIXTURE = '/fixtures/big-move-watch.json';
  var WAIT_TEXT = 'score waits for D1 confirmation (T253) — sorted by volume ratio';
  var QUAD = { LONG_BUILD: ['Long build', 'q-up'], SHORT_COVER: ['Short cover', 'q-up'], SHORT_BUILD: ['Short build', 'q-dn'], LONG_UNWIND: ['Long unwind', 'q-dn'] };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function dash(v) { return v === null || v === undefined || v === '' ? '—' : String(v); }
  function f1(v) { return isNum(v) ? v.toFixed(1) : '—'; }
  function f2(v) { return isNum(v) ? v.toFixed(2) : '—'; }
  function useFixture(status) { return status === 404 || status === 503; }
  function rows(body) { return Array.isArray(body && body.rows) ? body.rows : []; }
  function anyScore(body) { return rows(body).some(function (r) { return isNum(r.score); }); }

  /** |score| desc (null last); when no row has a score: volRatio desc (null last). Ties keep the API order. */
  function ranked(body) {
    var by = anyScore(body) ? function (r) { return isNum(r.score) ? Math.abs(r.score) : null; } : function (r) { return isNum(r.volRatio) ? r.volRatio : null; };
    return rows(body).map(function (r, i) { return { r: r, i: i, k: by(r) }; }).sort(function (a, b) {
      if (a.k === null && b.k === null) return a.i - b.i;
      if (a.k === null) return 1;
      if (b.k === null) return -1;
      return b.k - a.k || a.i - b.i;
    });
  }
  function scoreHtml(s) {
    if (!isNum(s)) return '<span class="muted" title="No score until D1 confirms a cell (T253) — never invented">—</span>';
    return '<b class="num ' + (s > 0 ? 'up' : s < 0 ? 'dn' : '') + '">' + (s > 0 ? '+' : s < 0 ? '−' : '±') + Math.abs(s) + '</b>';
  }
  function sideHtml(side) {
    if (side !== 'CALL' && side !== 'PUT') return '<span class="muted">—</span>';
    return '<span class="sd ' + (side === 'CALL' ? 'up' : 'dn') + '">' + side + '</span> <span class="tag dim" title="Information only — not a trade signal">INFO_ONLY</span>';
  }
  function quadHtml(q) { var d = QUAD[q]; return d ? '<span class="' + d[1] + '">' + d[0] + '</span>' : '<span class="muted">—</span>'; }
  function missingHtml(reason) { return '<span class="muted sm" title="' + esc(reason) + '">ડેટા મળ્યો નથી</span>'; }
  function volumeHtml(r) { return isNum(r.volRatio) ? f1(r.volRatio) : (r.volRatioWhy ? missingHtml('વોલ્યુમ સરખાવવા માટેનો આધાર નથી · ' + r.volRatioWhy) : '—'); }
  function oiHtml(r) {
    var out = r.oiQuadrant == null && r.oiQuadrantWhy
      ? missingHtml('એક જ futures contractના ભાવ અને OI જોઈએ · ' + r.oiQuadrantWhy) : quadHtml(r.oiQuadrant);
    if (Object.prototype.hasOwnProperty.call(r, 'optionOiChgPct')) {
      out += '<div class="muted sm" title="ATM CE+PE aggregate; contract/baseline identity unverified here. This is not futures buildup or evidence of option buying/writing.">Options ΔOI: ' // contract-ok: aggregate label, not a contract name
        + (isNum(r.optionOiChgPct) ? esc(f1(r.optionOiChgPct)) + '%' : 'ડેટા મળ્યો નથી') + ' · ATM CE+PE'
        + '<br>coverage ચકાસવાનું બાકી</div>';
    }
    return out;
  }
  /* T304 Dhan news 📰 chip (js/news-chip.js, loaded by rail.js); '' in node tests / when absent */
  function newsChip(sym) {
    var g = typeof window !== 'undefined' ? window : null;
    return g && g.agNews && typeof g.agNews.chip === 'function' && sym ? (g.agNews.chip(sym) || '') : '';
  }
  function flag(v) { return v === true ? 'yes' : v === false ? 'no' : '—'; }
  function reasonsHtml(list) {
    var a = Array.isArray(list) ? list.slice(0, 3) : [];
    return a.length ? '<ol class="rs">' + a.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol>' : '<span class="muted">—</span>';
  }
  /** one leg: contract name through the contract-name helper (Copy + ↗ Broker) when given, else plain text; ltp as sent */
  function legHtml(leg, contract) {
    if (!leg || !leg.contractName) return '<span class="muted">—</span>';
    var name = typeof contract === 'function' ? contract({ contractName: leg.contractName }) : '<span class="cn">' + esc(leg.contractName) + '</span>';
    return name + ' <span class="num muted">₹' + f2(leg.ltp) + '</span>';
  }
  function atmHtml(atm, contract) {
    if (!atm) return '<span class="muted">—</span>';
    return '<div class="leg">' + legHtml(atm.ce, contract) + '</div><div class="leg">' + legHtml(atm.pe, contract) + '</div>';
  }

  function badges(body, src, badge) {
    var b = typeof badge === 'function' ? badge : function (k, t, title) {
      return '<span class="tag" data-badge="' + esc(k) + '" title="' + esc(title || '') + '">' + esc(t || k.toUpperCase()) + '</span>';
    };
    var out = b('info_only', 'INFO_ONLY', 'Score and side are information only — not a trade signal.');
    if (src === 'fixture') out += ' ' + b('fixture', 'FIXTURE', 'GET ' + API + ' is not live (404 / 503) — showing the stored sample ' + FIXTURE + ', not live data.');
    if (body && body.stale === true) out += ' ' + b('stale', 'STALE', body.staleWhy || 'The answer says stale and gives no reason.');
    return out;
  }
  function sortNote(body) { return anyScore(body) ? 'sorted by |score|, strongest first' : WAIT_TEXT; }

  function tableHtml(body, contract) {
    var list = ranked(body);
    if (!list.length) return '<div class="note">No stock in the answer.</div>';
    var h = '<table class="bt"><caption class="sr-only">Big Move Watch, ' + esc(sortNote(body)) + '</caption><thead><tr>'
      + '<th scope="col">#</th><th scope="col">Stock</th><th scope="col" class="num">Score ±</th><th scope="col">Side</th><th scope="col">Top reasons</th>'
      + '<th scope="col" class="num">Vol ×</th><th scope="col" class="num">Deliv %</th><th scope="col">Futures OI / Options ΔOI</th><th scope="col">NR7</th><th scope="col">Results</th>'
      + '<th scope="col">ATM contracts</th></tr></thead><tbody>';
    list.forEach(function (x, k) {
      var r = x.r;
      h += '<tr data-sym="' + esc(r.symbol) + '"><td class="num">' + (k + 1) + '</td><td><b>' + esc(dash(r.symbol)) + '</b>' + newsChip(r.symbol)
        + (r.atm && isNum(r.atm.strike) ? '<div class="muted sm nw">ATM ' + esc(r.atm.strike) + ' · ' + esc(dash(r.atm.expiry)) + '</div>' : '') + '</td>'
        + '<td class="num">' + scoreHtml(r.score) + '</td><td>' + sideHtml(r.side) + '</td><td>' + reasonsHtml(r.reasons) + '</td>'
        + '<td class="num">' + volumeHtml(r) + '</td><td class="num">' + f1(r.delivPct) + '</td><td>' + oiHtml(r) + '</td>'
        + '<td>' + flag(r.nr7) + '</td><td>' + flag(r.resultsFlag) + '</td><td class="atm">' + atmHtml(r.atm, contract) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }
  function cardsHtml(body, contract) {
    return ranked(body).map(function (x, k) {
      var r = x.r;
      return '<article class="bc" data-sym="' + esc(r.symbol) + '"><div class="bh"><b class="num">' + (k + 1) + '.</b> <b>' + esc(dash(r.symbol)) + '</b>' + newsChip(r.symbol) + ' ' + scoreHtml(r.score) + ' ' + sideHtml(r.side) + '</div>'
        + '<div class="kv"><span>Vol × <b class="num">' + volumeHtml(r) + '</b></span><span>Deliv % <b class="num">' + f1(r.delivPct) + '</b></span><span>Futures OI ' + oiHtml(r) + '</span>'
        + '<span>NR7 <b>' + flag(r.nr7) + '</b></span><span>Results <b>' + flag(r.resultsFlag) + '</b></span></div>'
        + reasonsHtml(r.reasons) + '<div class="atm">' + atmHtml(r.atm, contract) + '</div></article>';
    }).join('');
  }
  function metaText(body) {
    if (!body) return '';
    return 'session ' + dash(body.session) + ' · basis ' + dash(body.basis);
  }

  /* ── side filter (owner order 2026-11-05): All / UP side (CALL) / DOWN side (PUT).
       The side is the backend's field, shown as sent; filtering only hides rows, it never
       computes a side. Counts are rows with that side, so a null side is under "All" only. ── */
  var SIDE_FILTERS = [
    { id: 'all', label: 'All' },
    { id: 'call', label: 'UP side (CALL)' },
    { id: 'put', label: 'DOWN side (PUT)' }
  ];
  /** { total, call, put } from the rows as sent; a null side counts under "All" only */
  function sideCounts(body) {
    var n = { total: rows(body).length, call: 0, put: 0 };
    rows(body).forEach(function (r) { if (r && r.side === 'CALL') n.call++; else if (r && r.side === 'PUT') n.put++; });
    return n;
  }
  /** the answer with only the wanted side's rows; 'all' (or anything unknown) → the body untouched */
  function withSide(body, f) {
    if (f !== 'call' && f !== 'put') return body;
    var want = f === 'call' ? 'CALL' : 'PUT';
    var b = {};
    for (var k in body) if (Object.prototype.hasOwnProperty.call(body, k) && k !== 'rows') b[k] = body[k];
    b.rows = rows(body).filter(function (r) { return r && r.side === want; });
    return b;
  }
  /** the segmented control; the active choice comes from the page (persisted by it) */
  function sideFilterHtml(counts, active) {
    var c = counts || { total: 0, call: 0, put: 0 };
    return '<div class="sidef" role="group" aria-label="Side filter" data-sf="' + esc(active || 'all') + '">'
      + SIDE_FILTERS.map(function (f) {
        var n = f.id === 'all' ? c.total : c[f.id];
        var known = f.id === 'all' ? n : 'n=' + n;
        return '<button type="button" class="sfb' + ((active || 'all') === f.id ? ' act' : '') + '" data-sf="' + f.id + '" '
          + 'aria-pressed="' + ((active || 'all') === f.id ? 'true' : 'false') + '"><span>' + esc(f.label) + '</span> <b class="sm">' + esc(known) + '</b></button>';
      }).join('') + '</div>';
  }
  /** honest empty state for a side with no rows yet */
  function noSideNote(f) {
    var want = f === 'put' ? 'DOWN side (PUT)' : 'UP side (CALL)';
    return 'No ' + want + ' rows in this answer. The side is the API\'s own field (INFO_ONLY) — a row carries a side only once D1 confirms one; until then every side stays "—", so a side filter can be empty while All is not.';
  }

  return {
    API: API, FIXTURE: FIXTURE, WAIT_TEXT: WAIT_TEXT, esc: esc, useFixture: useFixture, anyScore: anyScore, ranked: ranked,
    scoreHtml: scoreHtml, sideHtml: sideHtml, quadHtml: quadHtml, volumeHtml: volumeHtml, oiHtml: oiHtml, reasonsHtml: reasonsHtml, legHtml: legHtml,
    badges: badges, sortNote: sortNote, tableHtml: tableHtml, cardsHtml: cardsHtml, metaText: metaText,
    SIDE_FILTERS: SIDE_FILTERS, sideCounts: sideCounts, withSide: withSide, sideFilterHtml: sideFilterHtml, noSideNote: noSideNote
  };
}));
