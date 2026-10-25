/**
 * best-of-best.js - T279: the "BEST OF BEST" page (/best-of-best.html, T278 API layer).
 *
 * Three cards over GET /api/best-of-best/{no-repaint,ticks,ai-agents}:
 *   1. NO-REPAINT SCORECARD - S3 census-rollup per-day recallEarly/lead minutes
 *      + S1 alerts-engine per-rule PF after costs vs random B0 (the join the owner
 *      asked for). A null recall/lead means "not measured that day" and shows an
 *      em dash, never 0.
 *   2. RAW TICK ARCHIVE BROWSER - S3 tick-qa per-day manifest drop counters
 *      (queueFull/backpressure/diskFloor/writeError/shutdown) + the sample line
 *      check. Zero drops is the healthy state; anyFail true -> red.
 *   3. AI AGENTS 5-PIPELINE VISUALIZER - the S1-disclosed pipeline stages +
 *      fixed gate params, next to the S3 PAPER backtest summary and the live
 *      ledger head. PAPER ONLY, no live order.
 *
 * Rules (standing UI rules): values shown exactly as sent, never computed here;
 * null/undefined/empty -> an em dash (never 0); GET only. Fixtures
 * (/fixtures/best-of-best-*.json) are read ONLY on 404/503 from the route and are
 * badged "SAMPLE" - a sample shape, not a measurement.
 * Node: module.exports for test/ui-best-of-best.test.js. Browser: window.BestOfBest.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BestOfBest = api;
}(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var DASH = '\u2014';
  var DOT = '\u00B7';
  var RUPEE = '\u20B9';
  var ARROW = '\u2192';

  var RO = [
    { key: 'no-repaint', path: '/api/best-of-best/no-repaint', fixture: '/fixtures/best-of-best-no-repaint.json', code: 'NO_CENSUS_REPORT' },
    { key: 'ticks', path: '/api/best-of-best/ticks', fixture: '/fixtures/best-of-best-ticks.json', code: 'NO_TICK_REPORT' },
    { key: 'ai-agents', path: '/api/best-of-best/ai-agents', fixture: '/fixtures/best-of-best-ai-agents.json', code: 'NO_AI_AGENTS_REPORT' }
  ];

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function dash(v) { return (v === null || v === undefined || v === '') ? DASH : String(v); }
  function f1(v) { return isNum(v) ? v.toFixed(1) : DASH; }
  function pct(v) { return (v === null || v === undefined) ? DASH : String(v); }
  function useFixture(status) { return status === 404 || status === 503; }
  function chip(label, value, cls) {
    return '<span class="chip ' + (cls || '') + '"><b class="num">' + esc(value) + '</b> ' + esc(label) + '</span>';
  }

  /* -- card 1: no-repaint scorecard -- */
  function nrHtml(body, src) {
    var st = body && body.ok !== false ? body : null;
    var parts = [];
    if (!st) {
      parts.push('<div class="errbox">' + esc((body && (body.error || body.code) || 'no answer'))
        + ' ' + DASH + ' no census report on disk yet (S3 runs backtest-s3/census-rollup.js; the route may also wait for the next after-close restart). The fixture below is a SAMPLE shape, not a measurement.</div>');
      st = { rows: [], aggregate: null, perRule: null, perRuleSource: null, perRuleNote: null, censusDay: null, censusDays: null };
    } else if (src === 'fixture') {
      parts.push('<div class="sample">SAMPLE ' + DASH + ' fixture shape from reports/s3 (2 of 67 census days). Live values appear when the route answers.</div>');
    }
    var agg = st.aggregate || null;
    var chips = [];
    chips.push(chip('census day', dash(st.censusDay || st.asOf || null), 'dim'));
    chips.push(chip('sampled days', isNum(st.censusDays) ? st.censusDays : DASH, 'dim'));
    chips.push(chip('moves 2X total', agg && isNum(agg.totalMoves2x) ? agg.totalMoves2x : DASH, 'dim'));
    chips.push(chip('mean recall early', agg && isNum(agg.meanRecallEarly) ? pct(agg.meanRecallEarly) : DASH, 'dim'));
    chips.push(chip('days beat random', agg && isNum(agg.daysWithBeatsRandom) ? agg.daysWithBeatsRandom : DASH, 'dim'));
    parts.push('<div class="chips">' + chips.join('') + '</div>');
    parts.push('<div class="note">Per-day recall + lead minutes (S3 census-rollup), then the per-rule PF after costs vs random B0 (S1 alerts-engine). A null recall = not measured that day, shown as ' + DASH + ', never 0. INFO ONLY, no trade signal.</div>');
    var rows = Array.isArray(st.rows) ? st.rows : [];
    var head = '<tr><th>day</th><th>bars</th><th>moves 2X</th><th>recall early</th><th>median lead (min)</th><th>vs random</th></tr>';
    var tb = rows.length
      ? rows.map(function (r) {
          var rec = (r.recallEarly === null || r.recallEarly === undefined)
            ? '<td class="num mut" title="Not measured on this sampled day ' + DASH + ' never painted as 0">' + DASH + '</td>'
            : '<td class="num">' + pct(r.recallEarly) + '</td>';
          var lead = (r.medianLeadMin === null || r.medianLeadMin === undefined)
            ? '<td class="num mut">' + DASH + '</td>'
            : '<td class="num">' + dash(r.medianLeadMin) + '</td>';
          var beat = (r.beatsRandom === null || r.beatsRandom === undefined) ? '<td class="mut">' + DASH + '</td>'
            : (r.beatsRandom === true ? '<td class="up">beats</td>' : '<td class="dn">below</td>');
          return '<tr><td>' + esc(r.day) + '</td><td class="num">' + esc(dash(r.bars)) + '</td>'
            + '<td class="num">' + (isNum(r.moves2x) ? r.moves2x : DASH) + '</td>' + rec + lead + beat + '</tr>';
        }).join('')
      : '<tr><td colspan="6" class="note">No per-day rows in this answer ' + DASH + ' nothing measured, not zero.</td></tr>';
    parts.push('<div class="tw" data-fit><table class="bt t"><thead>' + head + '</thead><tbody>' + tb + '</tbody></table></div>');
    parts.push('<h3>per-rule PF vs random B0 (S1 scorecard join)</h3>');
    var pr = st.perRule;
    if (pr && Object.keys(pr).length) {
      var keys = Object.keys(pr).sort();
      var ph = '<tr><th>rule</th><th>alerts</th><th>2X reach</th><th>5X reach</th><th>median lead (2X, min)</th><th>PF (after costs)</th><th>net ' + RUPEE + '</th><th>n</th><th>vs random B0</th></tr>';
      var pb = keys.map(function (k) {
        var v = pr[k] || {};
        var b0 = (v.randomB0 === null || v.randomB0 === undefined) ? DASH : f1(v.randomB0);
        var beats = (v.beatsRandom === null || v.beatsRandom === undefined) ? DASH
          : (v.beatsRandom === true ? '<span class="up">beats</span>' : '<span class="dn">not</span>');
        return '<tr><td>' + esc(dash(v.key || k)) + '</td><td class="num">' + (isNum(v.alerts) ? v.alerts : DASH) + '</td>'
          + '<td class="num">' + ((v.pct2x === null || v.pct2x === undefined) ? DASH : pct(v.pct2x)) + '</td>'
          + '<td class="num">' + ((v.pct5x === null || v.pct5x === undefined) ? DASH : pct(v.pct5x)) + '</td>'
          + '<td class="num">' + (isNum(v.medianMin2x) ? dash(v.medianMin2x) : DASH) + '</td>'
          + '<td class="num">' + f1(v.pf) + '</td>'
          + '<td class="num">' + (isNum(v.netRs) ? v.netRs : DASH) + '</td>'
          + '<td class="num">' + (isNum(v.n) ? v.n : DASH) + '</td>'
          + '<td class="num">' + b0 + ' ' + DOT + ' ' + beats + '</td></tr>';
      }).join('');
      parts.push('<div class="tw" data-fit><table class="bt t"><thead>' + ph + '</thead><tbody>' + pb + '</tbody></table></div>'
        + '<div class="note">PF + random B0 come from the S1 alerts-engine scorecard ('
        + esc(dash(st.perRuleSource || null)) + ', built ' + esc(dash(st.perRuleBuiltAt || null)) + ') ' + DASH + ' a rolling window, not per-day. '
        + esc(st.perRuleNote || '') + '</div>');
    } else {
      parts.push('<div class="note">per-rule PF ' + (st.perRuleSource
        ? 'is on disk (' + esc(st.perRuleSource) + ') but has no per-rule block yet ' + DASH + ' waiting on S1, not an empty measurement'
        : 'is not on disk yet ' + DASH + ' the em dash means "not there", not zero'
        + (st.perRuleBuiltAt ? ' ' + DASH + ' scorecard built ' + esc(dash(st.perRuleBuiltAt)) : '')) + '.</div>');
    }
    return parts.join('');
  }

  /* -- card 2: raw tick archive browser -- */
  var DROP_KEYS = ['queueFull', 'backpressure', 'diskFloor', 'writeError', 'shutdown'];
  function ticksHtml(body, src) {
    var st = body && body.ok !== false ? body : null;
    var parts = [];
    if (!st) {
      parts.push('<div class="errbox">' + esc((body && (body.error || body.code) || 'no answer'))
        + ' ' + DASH + ' no tick-qa report on disk yet (S3 runs backtest-s3/tick-qa.js). The fixture below is a SAMPLE shape.</div>');
      st = { days: [], anyFail: null, day: null, sourceNote: null };
    } else if (src === 'fixture') {
      parts.push('<div class="sample">SAMPLE ' + DASH + ' fixture days from reports/s3 (3 of 11). Live values appear when the route answers.</div>');
    }
    var anyFail = st.anyFail;
    parts.push('<div class="chips">'
      + chip('qa day', dash(st.day), 'dim')
      + chip('days checked', Array.isArray(st.days) ? st.days.length : DASH, 'dim')
      + (anyFail === true
        ? '<span class="chip"><b class="dn">archive check FAILS PRESENT</b> ' + DASH + ' see the day rows</span>'
        : (anyFail === false ? '<span class="chip"><b class="up">drop check passed</b> (all shown days zero drops)</span>'
          : '<span class="chip"><b>drop check</b> ' + DASH + ' not reported</span>'))
      + '</div>');
    parts.push('<div class="note">' + esc(st.sourceNote || 'Per-day drop counters come from the raw-tick manifest.json; the sample check reads 50k lines and counts bad fields per id. Zero drops is the healthy state ' + DASH + ' a counter at 0 means nothing was dropped; a missing counter shows an em dash.') + '</div>');
    var days = Array.isArray(st.days) ? st.days : [];
    var head = '<tr><th>day</th><th>ticks in</th><th>rows out</th><th>drop breakdown</th><th>sample check</th><th>state</th></tr>';
    var tb = days.length
      ? days.map(function (d) {
          var m = d.manifest || {};
          var drops = m.drops || {};
          var dropTxt = DROP_KEYS.map(function (k) {
            return esc(k) + ' ' + (isNum(drops[k]) ? drops[k] : DASH);
          }).join(' ' + DOT + ' ');
          var tc = d.tickCheck || {};
          var badBad = [tc.badJson, tc.badFields, tc.badLtp].some(function (x) { return isNum(x) && x > 0; });
          var stCell = m.rowsMatch === false ? '<td class="dn">rows not equal to manifest</td>'
            : (m.healthy === false ? '<td class="dn">UNHEALTHY</td>' : '<td class="up">OK</td>');
          return '<tr><td>' + esc(d.day) + '</td>'
            + '<td class="num">' + (isNum(m.raw) ? m.raw.toLocaleString('en-IN') : DASH) + '</td>'
            + '<td class="num">' + (isNum(m.rows) ? m.rows.toLocaleString('en-IN') : DASH) + '</td>'
            + '<td class="num sm">' + dropTxt + ' ' + DOT + ' total ' + (isNum(m.totalDrops) ? m.totalDrops : DASH) + '</td>'
            + '<td class="num ' + (badBad ? 'dn' : '') + '">' + (isNum(tc.of) ? tc.of + ' lines' : DASH) + (badBad ? ' ' + DOT + ' bad fields above 0' : ' ' + DOT + ' clean') + '</td>'
            + stCell + '</tr>';
        }).join('')
      : '<tr><td colspan="6" class="note">No per-day manifest rows in this answer ' + DASH + ' nothing checked, not zero drops.</td></tr>';
    parts.push('<div class="tw" data-fit><table class="bt t"><thead>' + head + '</thead><tbody>' + tb + '</tbody></table></div>');
    return parts.join('');
  }

  /* -- card 3: AI Agents 5-pipeline visualizer -- */
  function aiHtml(body, src) {
    var st = body && body.ok !== false ? body : null;
    var parts = [];
    if (!st) {
      parts.push('<div class="errbox">' + esc((body && (body.error || body.code) || 'no answer'))
        + ' ' + DASH + ' no ai-agents-bt report on disk yet (S3 runs backtest-s3/ai-agents-bt.js). The fixture below is a SAMPLE shape.</div>');
      st = { rows: [], summary: null, byInstrument: null, byMonth: null, pipeline: null, params: null, ledgerLive: null, window: null, totalTrades: null, closedTrades: null, openTrades: null };
    } else if (src === 'fixture') {
      parts.push('<div class="sample">SAMPLE ' + DASH + ' fixture rows from reports/s3 (3 of 160 PAPER trades). Live values appear when the route answers.</div>');
    }
    parts.push('<div class="chips">'
      + chip('window', st.window ? esc(dash(st.window.from || null)) + ' ' + ARROW + ' ' + esc(dash(st.window.to || null)) : DASH, 'dim')
      + chip('trades', isNum(st.totalTrades) ? st.totalTrades : DASH, 'dim')
      + chip('closed', isNum(st.closedTrades) ? st.closedTrades : DASH, 'dim')
      + chip('open', isNum(st.openTrades) ? st.openTrades : DASH, 'dim')
      + '<span class="tag paper">PAPER ONLY ' + DOT + ' 0 Dhan calls ' + DOT + ' no live order was ever placed from it</span>'
      + '</div>');
    var stages = Array.isArray(st.pipeline) ? st.pipeline : [];
    if (stages.length) {
      parts.push('<ol class="stages">' + stages.map(function (stg) {
        return '<li><b>' + esc(stg.icon || '') + ' ' + esc(stg.name || '') + '</b><span>' + esc(stg.desc || '') + '</span></li>';
      }).join('') + '</ol>');
    } else {
      parts.push('<div class="note">5-stage pipeline list not in this answer yet ' + DASH + ' it is served by the route (S1 disclosure); the fixture carries backtest rows only.</div>');
    }
    var p = st.params || {};
    if (p.tpPct !== undefined || p.minProb !== undefined || p.maxTradesPerDay !== undefined) {
      var cds = p.condor || {};
      parts.push('<div class="chips">'
        + chip('TP', dash(p.tpPct) + '%', 'dim') + chip('SL', dash(p.slPct) + '%', 'dim')
        + chip('prob floor', dash(p.minProb), 'dim')
        + chip('max trades/day', dash(p.maxTradesPerDay), 'dim')
        + chip('daily-loss stop', RUPEE + dash(p.maxDailyLoss), 'dim')
        + chip('square-off', dash(p.squareOff), 'dim') + chip('last entry', dash(p.lastEntry), 'dim')
        + chip('condor IVP min', cds.ivpMinSell !== undefined ? 'at least ' + dash(cds.ivpMinSell) : DASH, 'dim')
        + '</div>'
        + '<div class="note">' + esc(dash(p.sellEnabled || null))
        + ' ' + DOT + ' ' + esc(st.paramsNote || 'Fixed engine defaults; cfg/env overrides apply at boot; the values shown are the documented defaults, not live-run values.') + '</div>');
    }
    var s2 = st.summary;
    var sumChips = [];
    if (s2) {
      sumChips.push(chip('net ' + RUPEE + ' (after costs)', isNum(s2.totalNet) ? RUPEE + s2.totalNet.toLocaleString('en-IN') : DASH, isNum(s2.totalNet) && s2.totalNet < 0 ? 'dn' : ''));
      sumChips.push(chip('win rate (after costs)', pct(s2.winRateAfterCosts || null), 'dim'));
      sumChips.push(chip('avg net/trade', isNum(s2.avgNetPerTrade) ? RUPEE + s2.avgNetPerTrade : DASH, 'dim'));
      if (s2.exitSplit) sumChips.push(chip('exit split', Object.keys(s2.exitSplit).map(function (k) { return esc(k) + ' ' + s2.exitSplit[k]; }).join(' ' + DOT + ' '), 'dim'));
      var pbs = s2.probSummary;
      if (pbs) sumChips.push(chip('profit by prob band', Object.keys(pbs).map(function (k) {
        var v = pbs[k] || {};
        return esc(k) + ' (n ' + dash(v.n) + ', ' + pct(v.winRate || null) + ')';
      }).join(' ' + DOT + ' '), 'dim'));
    }
    var led = st.ledgerLive;
    if (led) sumChips.push(chip('live ledger', esc(dash(led.total)) + ' trades ' + DOT + ' ' + esc(dash(led.open)) + ' open ' + DOT + ' ' + esc(dash(led.file)), 'dim'));
    if (sumChips.length) parts.push('<div class="chips">' + sumChips.join('') + '</div>');
    var inst = st.byInstrument;
    if (inst && Object.keys(inst).length) {
      parts.push('<div class="chips">' + Object.keys(inst).map(function (k) {
        var v = inst[k] || {};
        var netCls = isNum(v.net) && v.net < 0 ? 'dn' : '';
        return chip(k, 'n ' + dash(v.n) + ' ' + DOT + ' net ' + (isNum(v.net) ? RUPEE + v.net.toLocaleString('en-IN') : DASH) + ' ' + DOT + ' win ' + pct(v.winRate || null), netCls);
      }).join('') + '</div>');
    }
    var rows = Array.isArray(st.rows) ? st.rows : [];
    if (rows.length) {
      var head = '<tr><th>opened</th><th>inst</th><th>side</th><th>strike</th><th>entry ' + ARROW + ' exit</th><th>net ' + RUPEE + '</th><th>ret %</th><th>exit rule</th><th>prob</th></tr>';
      var tb = rows.map(function (r) {
        var net = isNum(r.net) ? RUPEE + r.net.toLocaleString('en-IN') : DASH;
        var cls = isNum(r.net) ? (r.net >= 0 ? 'up' : 'dn') : '';
        return '<tr><td class="sm">' + esc(dash((r.openedAt || '').slice(0, 10))) + '</td><td>' + esc(dash(r.inst)) + '</td>'
          + '<td>' + esc(dash(r.side)) + '</td><td class="num">' + esc(dash(r.strike)) + '</td>'
          + '<td class="num">' + esc(dash(r.entry)) + ' ' + ARROW + ' ' + esc(dash(r.exit)) + '</td>'
          + '<td class="num ' + cls + '">' + net + '</td>'
          + '<td class="num">' + f1(r.retPct) + '</td>'
          + '<td>' + esc(dash(r.exitType)) + '</td><td class="num">' + esc(dash(r.probability)) + '</td></tr>';
      }).join('');
      var more = (st.closedTrades !== null && st.closedTrades !== undefined && rows.length !== st.closedTrades) ? ' of ' + st.closedTrades + ' closed' : '';
      parts.push('<div class="tw" data-fit><table class="bt t"><thead>' + head + '</thead><tbody>' + tb + '</tbody></table></div>'
        + '<div class="note">PAPER backtest rows (S3, window as above) ' + DASH + ' ' + rows.length + ' shown' + more + '. PAPER ONLY: none of these closed by a live order.</div>');
    }
    return parts.join('');
  }

  function cardBody(key, body, src) {
    if (key === 'no-repaint') return nrHtml(body, src);
    if (key === 'ticks') return ticksHtml(body, src);
    return aiHtml(body, src);
  }
  function badgeHtml(src) {
    return src === 'fixture'
      ? '<span class="tag amber" title="Route answered 404/503 or the report is missing ' + DASH + ' shown rows are a sample shape, not a measurement">SAMPLE</span>'
      : '<span class="tag ok" title="Live route answer">LIVE</span>';
  }

  return {
    RO: RO, esc: esc, isNum: isNum, dash: dash, f1: f1, pct: pct,
    useFixture: useFixture, nrHtml: nrHtml, ticksHtml: ticksHtml, aiHtml: aiHtml,
    cardBody: cardBody, badgeHtml: badgeHtml, chip: chip
  };
}));
