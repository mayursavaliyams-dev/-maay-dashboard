/**
 * early915-view.js — T281E "EARLY 9:15" board (public/early915.html). INFO_ONLY.
 * Pure builders (no DOM, no fetch) so test/ui-early915.test.js can run them in node.
 *
 * Data: GET /api/early915/board?day=YYYY-MM-DD  +  GET /api/early915/status   (S1, early915/engine.js rows()).
 * Row fields used exactly as sent: symbol, score, sign, call, result, side, candidate, checks{A1..A7},
 * tabs{move1pct,levelBreak,rvol2}, tabCount, buildup[], option{expiry,strike,type,securityId,contract,ltp,spreadPct},
 * confirm{C1,C2,C3}, oneSide{direction,at,verdict}, reasons[], flags[], excluded, asOf.
 * A missing number is "—", never 0. Nothing is recomputed here (score, side and result come from the API).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Early915View = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var DASH = '—';
  var MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /** Dhan news 📰 chip (js/news-chip.js, loaded by rail.js); '' when absent (node tests, no snapshot, no fresh news). */
  function dhanNews(sym) {
    var g = typeof window !== 'undefined' ? window : null; return g && g.agNews && typeof g.agNews.chip === 'function' ? (g.agNews.chip(sym) || '') : '';
  }
  function isNum(x) { return typeof x === 'number' && isFinite(x); }
  function num(x, d) { return isNum(x) ? x.toFixed(d == null ? 2 : d) : DASH; }

  /* A1..A7 — the rule behind each chip (hover). UP side; DOWN mirrors (early915/rules.js header). */
  var RULES = {
    UP: {
      A1: 'A1 · Open price = day low so far (0 tick)',
      A2: 'A2 · LTP above pivot R1',
      A3: 'A3 · LTP below pivot R2',
      A4: 'A4 · Change from previous close between 0.5% and 2.5%',
      A5: 'A5 · RVOL ≥ 1.5 (volume vs the same-minute 20-day average)',
      A6: 'A6 · Last closed 5-min close above EMA20 (5 min)',
      A7: 'A7 · LTP above VWAP'
    },
    DOWN: {
      A1: 'A1 · Open price = day high so far (0 tick)',
      A2: 'A2 · LTP below pivot S1',
      A3: 'A3 · LTP above pivot S2',
      A4: 'A4 · Change from previous close between −0.5% and −2.5%',
      A5: 'A5 · RVOL ≥ 1.5 (volume vs the same-minute 20-day average)',
      A6: 'A6 · Last closed 5-min close below EMA20 (5 min)',
      A7: 'A7 · LTP below VWAP'
    }
  };
  var A_KEYS = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'];
  var TAB_NAMES = { move1pct: 'Move ≥ 1% from the open-side extreme', levelBreak: 'Pivot R1 / S1 break', rvol2: 'RVOL ≥ 2' };
  var BUILDUP = { LONG_BUILDUP: 'Long build-up', SHORT_BUILDUP: 'Short build-up', SHORT_COVERING: 'Short covering', LONG_UNWINDING: 'Long unwinding' };

  /* ---- time / phase (IST) ---- */
  function istParts(ms) {
    var t = new Date(ms + 19800000);
    return { day: t.toISOString().slice(0, 10), min: t.getUTCHours() * 60 + t.getUTCMinutes(), sec: t.getUTCSeconds(), wd: t.getUTCDay() };
  }
  function addDays(iso, n) { var d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  /** Days to try, newest first: today, then back over weekends / holidays (24-11 holiday → 23-11). */
  function candidateDays(todayIso, n) {
    var out = [], d = todayIso;
    for (var i = 0; i < 40 && out.length < (n || 7); i++) { var wd = new Date(d + 'T00:00:00Z').getUTCDay(); if (wd !== 0 && wd !== 6) out.push(d); d = addDays(d, -1); }
    return out;
  }
  /** PRE · LIVE 09:15–09:30 · CONFIRM · DONE.  A board of another day is DONE; a finalized board is DONE. */
  function phase(board, nowMs) {
    if (!board) return { id: 'NONE', label: 'NO BOARD' };
    var n = istParts(nowMs);
    if (board.finalized || (board.day && board.day < n.day)) return { id: 'DONE', label: 'DONE' };
    if (board.day && board.day > n.day) return { id: 'PRE', label: 'PRE' };
    if (n.min < 9 * 60 + 15) return { id: 'PRE', label: 'PRE' };
    if (n.min < 9 * 60 + 30) return { id: 'LIVE', label: 'LIVE 09:15–09:30' };
    return { id: 'CONFIRM', label: 'CONFIRM' };
  }
  /** 5 s between 09:15 and 09:31 IST, 60 s otherwise. */
  function refreshMs(nowMs) {
    var n = istParts(nowMs);
    return n.wd !== 0 && n.wd !== 6 && n.min >= 9 * 60 + 15 && n.min <= 9 * 60 + 31 ? 5000 : 60000;
  }
  function hm(iso) {
    if (!iso) return DASH; var t = Date.parse(iso); if (!isFinite(t)) return DASH;
    var p = istParts(t); return p.day.slice(5) + ' ' + ('0' + Math.floor(p.min / 60)).slice(-2) + ':' + ('0' + (p.min % 60)).slice(-2) + ':' + ('0' + p.sec).slice(-2) + ' IST';
  }

  /* ---- rows ---- */
  var RANK = { 'WATCH CALL': 0, 'WATCH PUT': 0, 'WATCH-CANDIDATE': 1, WAIT: 2, EXCLUDED: 3 };
  function isWatch(r) { return r.result === 'WATCH CALL' || r.result === 'WATCH PUT'; }
  /** WATCH first (CALL and PUT together), then the grey candidate rows, then WAIT; inside a group by score, then symbol. */
  function sortRows(rows) {
    return (rows || []).slice().sort(function (a, b) {
      var ra = RANK[a.result] == null ? 2 : RANK[a.result], rb = RANK[b.result] == null ? 2 : RANK[b.result];
      if (ra !== rb) return ra - rb;
      var sa = isNum(a.score) ? a.score : -1, sb = isNum(b.score) ? b.score : -1;
      if (sa !== sb) return sb - sa;
      return String(a.symbol) < String(b.symbol) ? -1 : 1;
    });
  }
  /** WATCH / candidate rows and any row carrying a lateness flag. */
  function isInteresting(r) { return isWatch(r) || r.result === 'WATCH-CANDIDATE' || !!r.candidate || !!(r.flags && r.flags.length); }
  function counts(rows) {
    rows = rows || [];
    return { rows: rows.length, candidates: rows.filter(function (r) { return r.candidate; }).length, watch: rows.filter(isWatch).length };
  }

  function aChips(r) {
    var rules = RULES[r.side === 'DOWN' ? 'DOWN' : 'UP'], ch = r.checks || {};
    var h = '<span class="e9-chips">';
    A_KEYS.forEach(function (k) {
      var v = ch[k];
      var cls = v === true ? 'ok' : v === false ? 'no' : 'na';
      h += '<span class="e9-a ' + cls + '" title="' + esc(rules[k] + (v == null ? ' — not sent' : v ? ' — passed' : ' — failed')) + '" aria-label="' + esc(k + (v == null ? ' not sent' : v ? ' passed' : ' failed')) + '">'
        + k + (v === true ? '✓' : v === false ? '✗' : '—') + '</span>';
    });
    return h + '</span>';
  }
  function tabsCell(r) {
    if (r.tabs == null && !isNum(r.tabCount)) return DASH;
    var t = r.tabs || {}, names = Object.keys(TAB_NAMES).map(function (k) { return TAB_NAMES[k] + ': ' + (t[k] === true ? 'yes' : t[k] === false ? 'no' : DASH); }).join(' · ');
    return '<span title="' + esc(names) + '">' + (isNum(r.tabCount) ? r.tabCount : DASH) + '/3</span>';
  }
  function buildupCell(r) {
    var iv = r.buildup;
    if (!Array.isArray(iv) || !iv.length) return DASH;
    var names = iv.map(function (x) { return BUILDUP[x] || String(x); });
    var same = names.every(function (x) { return x === names[0]; });
    var txt = same ? names[0] + ' ×' + names.length : names.join(' → ');
    var pass = r.confirm && r.confirm.C1;
    return '<span class="' + (pass === true ? 'okc' : pass === false ? 'noc' : '') + '" title="C1 · futures build-up over the last two 5-min intervals (' + esc(pass === true ? 'passed' : pass === false ? 'failed' : 'not decided') + ')">' + esc(txt) + '</span>';
  }
  /** "AMBUJACEM 29 DEC 2026 CE 280.00" — the contract formatter of the other tabs (contract-name.js) when loaded. */
  function contractText(sym, o) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(o.expiry || ''));
    if (!m || !o.type || !isNum(o.strike)) return String(sym) + ' — ' + (o.type || DASH) + ' ' + num(o.strike) + ' (expiry unknown)';
    return String(sym) + ' ' + m[3] + ' ' + MON[+m[2] - 1] + ' ' + m[1] + ' ' + o.type + ' ' + o.strike.toFixed(2);
  }
  function optionCell(r, deps) {
    var o = r.option;
    if (!o) return DASH;
    var name;
    var input = { symbol: r.symbol, expiry: o.expiry, type: o.type, strike: o.strike };
    if (deps && typeof deps.contractHtml === 'function') name = deps.contractHtml(input);
    if (!name) name = '<span class="ag-ctr" data-contract="' + esc(contractText(r.symbol, o)) + '">' + esc(contractText(r.symbol, o)) + '</span>';
    var sp = isNum(o.spreadPct) ? num(o.spreadPct, 2) + '%' : DASH;
    return name + '<div class="e9-q">LTP <b>' + num(o.ltp) + '</b> · spread <b>' + sp + '</b></div>';
  }
  function oneSideCell(r) {
    var o = r.oneSide;
    if (!o || !o.verdict) return DASH;
    var agree = o.verdict === 'agree';
    return '<span class="e9-chip ' + (agree ? 'g' : 'a') + '" title="ONE-SIDE detector said ' + esc(o.direction || DASH) + (o.at ? ' at ' + esc(String(o.at)) : '') + '">' + (agree ? 'agree' : 'disagree') + '</span>'
      + (o.at ? ' <span class="mu">' + esc(String(o.at).replace(/^.*T(\d\d:\d\d).*$/, '$1')) + '</span>' : '');
  }
  function flagChips(r) {
    var h = '';
    (r.flags || []).forEach(function (f) { h += '<span class="e9-chip a" title="' + esc(f === 'DATA_LATE' ? 'The 09:29 bar was not final in time — judged WAIT, not on older data' : f === 'C1_LATE' ? 'The futures 09:25 5-min bar was not served in time — judged WAIT' : f) + '">' + esc(f) + '</span> '; });
    /* PARTIAL = a candidate / WATCH row whose confirmation checks were not all decided (replay: C2/C3 need the live chain) */
    if ((r.candidate || isWatch(r)) && r.confirm && (r.confirm.C1 == null || r.confirm.C2 == null || r.confirm.C3 == null))
      h += '<span class="e9-chip a" title="C1 ' + esc(String(r.confirm.C1)) + ' · C2 ' + esc(String(r.confirm.C2)) + ' · C3 ' + esc(String(r.confirm.C3)) + ' — null = not decided">PARTIAL</span> ';
    return h;
  }
  function callChip(r) {
    var c = r.call === 'CALL' || r.call === 'PUT' ? r.call : 'WAIT';
    var cls = isWatch(r) ? (c === 'CALL' ? 'up' : 'dn') : 'wt';
    var label = r.result === 'WATCH-CANDIDATE' ? 'candidate' : r.result === 'EXCLUDED' ? 'excluded' : (isWatch(r) ? 'WATCH ' + c : 'WAIT');
    return '<span class="e9-chip ' + cls + '" title="' + esc(r.result || DASH) + '">' + esc(label) + '</span>';
  }
  function reasonsCell(r) {
    var a = Array.isArray(r.reasons) ? r.reasons.filter(function (x) { return x != null && x !== ''; }) : [];
    if (r.excluded && !a.length) a = [r.excluded];
    return a.length ? esc(a.join(' · ')) : DASH;
  }

  function rowHtml(r, deps) {
    var cls = isWatch(r) ? 'w ' + (r.call === 'PUT' ? 'put' : 'call') : (r.result === 'WATCH-CANDIDATE' ? 'cand' : 'wait');
    var sign = r.sign === '+' || r.sign === '−' || r.sign === '±' ? r.sign : DASH;
    return '<tr class="e9-row ' + cls + '" data-sym="' + esc(r.symbol) + '" data-result="' + esc(r.result || '') + '">'
      + '<td class="sym" data-l="Stock"><b>' + esc(r.symbol) + '</b>' + dhanNews(r.symbol) + ' ' + flagChips(r) + '</td>'
      + '<td class="n" data-l="Score 1–10">' + (isNum(r.score) ? r.score : DASH) + '</td>'
      + '<td class="n sg" data-l="±">' + esc(sign) + '</td>'
      + '<td data-l="Side">' + callChip(r) + '</td>'
      + '<td data-l="A1–A7">' + aChips(r) + '</td>'
      + '<td class="n" data-l="Live tabs">' + tabsCell(r) + '</td>'
      + '<td data-l="Buildup (C1)">' + buildupCell(r) + '</td>'
      + '<td class="ctr" data-l="ATM contract">' + optionCell(r, deps) + '</td>'
      + '<td data-l="ONE-SIDE">' + oneSideCell(r) + '</td>'
      + '<td class="why" data-l="Reasons">' + reasonsCell(r) + '</td>'
      + '<td class="n mu" data-l="asOf">' + esc(r.asOf || DASH) + '</td>'
      + '</tr>';
  }
  var HEAD = '<tr><th>Stock</th><th class="n" title="Passed checks of 10 (A1–A7, C1–C3). Evidence count, not a probability.">Score 1–10</th><th class="n">±</th><th>Side</th><th>A1–A7</th><th class="n">Live tabs</th><th>Buildup (C1)</th><th>ATM contract</th><th>ONE-SIDE</th><th>Reasons</th><th class="n">asOf</th></tr>';
  /** opts.all = every row; default = WATCH / candidate / flagged rows only (the 217 plain WAIT rows hide behind the checkbox). */
  function tableHtml(rows, opts, deps) {
    opts = opts || {};
    var list = sortRows(rows);
    if (!opts.all) list = list.filter(isInteresting);
    if (!list.length) return '<div class="e9-empty">No row to show.</div>';
    return '<table class="e9-tbl"><thead>' + HEAD + '</thead><tbody>' + list.map(function (r) { return rowHtml(r, deps); }).join('') + '</tbody></table>';
  }

  /** Header model: { day, phase, candidates, watch, lastUpdate, source }. */
  function headerModel(board, status, nowMs, source) {
    var c = counts(board && board.rows);
    var upd = (board && board.live && status && status.lastTick) || (board && (board.savedAt || board.finalAt)) || null;  /* never another day's status tick for a saved / replay board */
    return { day: board ? board.day : null, phase: phase(board, nowMs), candidates: board ? c.candidates : null, watch: board ? c.watch : null, rows: board ? c.rows : null, lastUpdate: hm(upd), source: source || 'api' };
  }

  return {
    DASH: DASH, RULES: RULES, A_KEYS: A_KEYS, esc: esc, num: num,
    candidateDays: candidateDays, phase: phase, refreshMs: refreshMs, istParts: istParts, hm: hm,
    sortRows: sortRows, isWatch: isWatch, isInteresting: isInteresting, counts: counts,
    aChips: aChips, tabsCell: tabsCell, buildupCell: buildupCell, optionCell: optionCell, oneSideCell: oneSideCell,
    flagChips: flagChips, callChip: callChip, contractText: contractText, rowHtml: rowHtml, dhanNews: dhanNews, tableHtml: tableHtml, headerModel: headerModel
  };
}));
