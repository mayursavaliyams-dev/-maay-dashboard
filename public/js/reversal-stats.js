/* ═══════════════════════════════════════════════════════════════════════════
   reversal-stats — the REVERSAL STATS view of /iv-oi-ema.html (T69, spec
   PROMPT-OPTION-SYSTEM §1E last line + §5 tab REVERSAL; docs/233 "T69 Reversal stats").
   Pure functions, no DOM, so test/ui-reversal-stats.test.js checks them in node.
   <script src="/js/reversal-stats.js"></script> → window.RVStats

   Data: GET /api/iv-oi-ema/reversal/stats → { ok, stats: { generatedAt, backtest: { verdict,
   families{SPEC|AVAIL|CONFIRMED|TRAINSEL: {oos{n,days,stock,ATM,OTM1}, verdict, perFold[]}},
   breakdowns{FAM: {combination, scoreBucket, timeframe, timeOfDay, stock, topBottom,
   indexVsStock}[]}, realPrices }, paper{days, rollingDays, summary, line, trades?}, definitions } }

   Rules (owner + spec):
     · the backend's verdict / gate is shown first and big. A "good" colour (green) is used ONLY
       when that family's verdict.pass === true. Live 2026-10-12: SPEC PF after costs 0.576 → NO EDGE.
     · any cell whose own n < 30 (or enough === false) shows "—" with "n=… < 30" in its tooltip.
     · best / worst setups use only combinations with n ≥ 30; fewer than 2 → "not enough data".
     · the equity curve is drawn only from backend paper trades (stats.paper.trades[]); the page
       adds the R values in the order the backend gives them, nothing else. No list → it says so.
     · INFO ONLY / paper. The extreme is named TOP / BOTTOM — no trade-direction words.
     · every backend string is escaped.
   ═══════════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RVStats = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var MIN_N = 30;
  var FAMS = ['SPEC', 'AVAIL', 'CONFIRMED', 'TRAINSEL'];
  var FAM_LABEL = { SPEC: 'SPEC rule (/14)', AVAIL: 'Available points', CONFIRMED: 'Every confirmed', TRAINSEL: 'Train-selected combos' };
  var DIMS = [
    ['combination', 'Signal combination'], ['scoreBucket', 'Score bucket'], ['timeOfDay', 'Time of day'],
    ['topBottom', 'TOP / BOTTOM'], ['indexVsStock', 'Index vs stock'], ['timeframe', 'Timeframe'],
    ['stock', 'Symbol'], ['fold', 'Walk-forward fold']
  ];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { return v !== null && v !== undefined && v !== '' && isFinite(v); }
  function fx(v, d) { return num(v) ? Number(v).toFixed(d == null ? 2 : d) : '—'; }
  function sgn(v, d) { return num(v) ? (v > 0 ? '+' : '') + Number(v).toFixed(d == null ? 2 : d) : '—'; }
  /** a cell is shown only when its own n ≥ 30 and the backend did not say enough:false */
  function enough(o) { return !!(o && num(o.n) && o.n >= MIN_N && o.enough !== false); }
  function small(o) { return '<span class="mut" title="' + esc('n=' + (o && num(o.n) ? o.n : 0) + ' < ' + MIN_N + ' — not enough data') + '">—</span>'; }

  function famOf(stats, fam) { var b = stats && stats.backtest; return b && b.families ? b.families[fam] || null : null; }
  function verdictOf(stats, fam) {
    var f = famOf(stats, fam);
    if (f && f.verdict) return f.verdict;
    return fam === 'SPEC' && stats && stats.backtest ? stats.backtest.verdict || null : null;
  }
  /** the ONLY switch for a good colour */
  function gatePass(stats, fam) { var v = verdictOf(stats, fam); return !!(v && v.pass === true); }
  /** class for a value: red when it loses; green only when the backend gate passed and it wins */
  function tone(v, gate, goodAbove) { if (!num(v)) return 'mut'; if (v < (goodAbove == null ? 0 : goodAbove)) return 'dn'; return gate && v > (goodAbove == null ? 0 : goodAbove) ? 'up' : ''; }

  /** card form: the % big, "n=…, lo–hi%" (Wilson 95%, from the backend) small */
  function pctBig(o) { return enough(o) ? fx(o.pct, 0) + '%' : small(o); }
  function rangeTxt(o) { return enough(o) ? 'n=' + esc(o.n) + ', ' + fx(o.lo, 0) + '–' + fx(o.hi, 0) + '%' : ''; }
  function pctTxt(o) { return enough(o) ? esc(o.text || (fx(o.pct, 1) + '%')) : small(o); }

  /* ── verdict banner ─────────────────────────────────────────────────── */
  function verdictHtml(stats, fam) {
    var v = verdictOf(stats, fam), pass = gatePass(stats, fam);
    if (!v) return '<div class="rv-verdict none"><b>NO VERDICT</b> — the backend sent no gate for this family. INFO ONLY · paper.</div>';
    return '<div class="rv-verdict ' + (pass ? 'pass' : 'fail') + '" data-gate="' + (pass ? 'pass' : 'fail') + '">' +
      '<b>' + (pass ? 'GATE PASSED (backend)' : 'NO EDGE — gate not passed') + '</b> ' +
      '<span>' + esc(v.text || '') + '</span>' +
      '<span class="mut"> · out-of-sample n=' + esc(num(v.n) ? v.n : '—') + ' · PF after costs ' + fx(v.pf, 3) + (num(v.pfAdj) ? ' (bias-adjusted ' + fx(v.pfAdj, 3) + ')' : '') + '</span>' +
      '<span class="rv-info">INFO ONLY · paper · walk-forward research, not advice</span></div>';
  }

  /* ── summary cards ──────────────────────────────────────────────────── */
  function card(label, value, sub, cls, title) {
    return '<div class="rv-card"' + (title ? ' title="' + esc(title) + '"' : '') + '><div class="k">' + esc(label) + '</div><div class="v ' + (cls || '') + '">' + value + '</div><div class="s mut">' + (sub || '') + '</div></div>';
  }
  function cardsHtml(stats, fam, leg) {
    var f = famOf(stats, fam), gate = gatePass(stats, fam);
    if (!f || !f.oos) return '<div class="mut">No out-of-sample result for ' + esc(fam) + '.</div>';
    var o = f.oos, s = o.stock, L = o[leg], P = stats.paper || {}, ps = P.summary || {};
    var out = [];
    out.push(card('Signals (out-of-sample)', esc(num(o.n) ? o.n : '—'), esc((num(o.days) ? o.days : '—') + ' days · ' + ((f.perFold || []).length || '—') + ' folds'), '', 'Only test-window trades count (walk-forward: train 6 months, test 2, roll).'));
    out.push(card('Stock success', pctBig(s), enough(s) ? rangeTxt(s) + ' · before costs' : '', '', s && s.note ? s.note : ''));
    out.push(card(leg + ' win %', pctBig(L), enough(L) ? rangeTxt(L) + ' · median max ' + fx(L.medianMaxMult, 2) + '×' : '', '', 'OPTION success = premium +40% before −30% (definitions below)'));
    out.push(card(leg + ' avg R after costs', enough(L) ? sgn(L.avgR, 3) : small(L), enough(L) && L.adj ? 'bias-adjusted ' + sgn(L.adj.avgR, 3) : '', enough(L) ? tone(L.avgR, gate) : 'mut', L && L.adj ? L.adj.note : ''));
    out.push(card(leg + ' PF after costs', enough(L) ? fx(L.pf, 3) : small(L), enough(L) ? 'adj ' + fx(L.adj && L.adj.pf, 3) + ' · stress ' + fx(L.stress && L.stress.pf, 3) : '', enough(L) ? tone(L.pf, gate, 1) : 'mut', 'PF < 1 loses money. Gate needs ≥ 1.3 (spec Phase 4).'));
    out.push(card(leg + ' total / max DD', enough(L) ? sgn(L.totalR, 1) + ' R' : small(L), enough(L) ? 'max drawdown ' + fx(L.maxDdR, 1) + ' R' : '', enough(L) ? tone(L.totalR, gate) : 'mut', '1 trade = 1 R of risk, trades in decision order'));
    out.push(card('Paper (rolling ' + esc(num(P.rollingDays) ? P.rollingDays : '—') + 'd)', esc(num(ps.n) ? ps.n : 0) + ' trades', esc((num(P.days) ? P.days : 0) + ' day file(s) · ' + (P.line || '')), 'mut'));
    return '<div class="rv-cards">' + out.join('') + '</div>';
  }

  /* ── breakdowns ─────────────────────────────────────────────────────── */
  function rowsOf(stats, fam, dim) {
    if (dim === 'fold') {
      var f = famOf(stats, fam);
      return ((f && f.perFold) || []).map(function (r) { return { key: 'Fold ' + r.fold + ' · ' + (r.test || ''), n: r.n, days: r.days, stock: r.stock, ATM: r.ATM, OTM1: r.OTM1 }; });
    }
    var b = stats && stats.backtest && stats.backtest.breakdowns && stats.backtest.breakdowns[fam];
    var rows = (b && b[dim]) || [];
    if (dim === 'stock' || dim === 'combination') rows = rows.slice().sort(function (a, c) { return (c.n || 0) - (a.n || 0); });
    return rows;
  }
  function breakdownHtml(stats, fam, dim, leg) {
    var gate = gatePass(stats, fam), rows = rowsOf(stats, fam, dim);
    var head = '<tr><th class="l">Group</th><th>n</th><th>days</th><th>Stock success</th><th>' + esc(leg) + ' win %</th><th>' + esc(leg) + ' avg R</th><th>' + esc(leg) + ' PF</th><th>PF adj</th></tr>';
    if (!rows.length) return '<table class="rv-t"><thead>' + head + '</thead><tbody><tr><td class="l mut" colspan="8">The backend sent no rows for this breakdown.</td></tr></tbody></table>';
    var body = rows.map(function (r) {
      var L = r[leg], s = r.stock, ok = enough(L);
      return '<tr data-n="' + esc(num(r.n) ? r.n : 0) + '"' + (num(r.n) && r.n < MIN_N ? ' class="small"' : '') + '><td class="l">' + esc(r.key) + '</td><td>' + esc(num(r.n) ? r.n : '—') + '</td><td>' + esc(num(r.days) ? r.days : '—') + '</td>' +
        '<td>' + pctTxt(s) + '</td><td>' + pctTxt(L) + '</td>' +
        '<td class="' + (ok ? tone(L.avgR, gate) : '') + '">' + (ok ? sgn(L.avgR, 3) : small(L)) + '</td>' +
        '<td class="' + (ok ? tone(L.pf, gate, 1) : '') + '">' + (ok ? fx(L.pf, 3) : small(L)) + '</td>' +
        '<td>' + (ok && L.adj ? fx(L.adj.pf, 3) : (ok ? '—' : small(L))) + '</td></tr>';
    }).join('');
    return '<table class="rv-t"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
  }

  /* ── best / worst setups (signal combinations, n ≥ 30 only, ranked by avg R after costs) ── */
  function bestWorst(stats, fam, leg) {
    var rows = rowsOf(stats, fam, 'combination').filter(function (r) { return enough(r[leg]) && num(r[leg].avgR); });
    var q = rows.length;
    if (q < 2) return { enough: false, qualified: q, best: [], worst: [] };
    rows = rows.slice().sort(function (a, b) { return b[leg].avgR - a[leg].avgR; });
    var k = Math.min(3, Math.floor(q / 2));
    return { enough: true, qualified: q, best: rows.slice(0, k), worst: rows.slice(q - k).reverse() };
  }
  function bestWorstHtml(stats, fam, leg) {
    var gate = gatePass(stats, fam), bw = bestWorst(stats, fam, leg);
    if (!bw.enough) return '<div class="rv-bw"><h4>Best / worst setups</h4><div class="mut" data-bw="none">Not enough data — ' + bw.qualified + ' signal combination(s) with n ≥ ' + MIN_N + ' for ' + esc(leg) + ' (need 2).</div></div>';
    var li = function (r) { var L = r[leg]; return '<li><span class="combo">' + esc(r.key) + '</span> <span class="mut">n=' + esc(L.n) + '</span> · avg R <span class="' + tone(L.avgR, gate) + '">' + sgn(L.avgR, 3) + '</span> · PF <span class="' + tone(L.pf, gate, 1) + '">' + fx(L.pf, 3) + '</span> · win ' + esc(L.text || '') + '</li>'; };
    var allLose = bw.best.every(function (r) { return r[leg].avgR < 0; });
    return '<div class="rv-bw"><h4>Best / worst setups <span class="mut">(' + bw.qualified + ' combos with n ≥ ' + MIN_N + ', ' + esc(leg) + ', ranked by avg R after costs)</span></h4>' +
      (allLose ? '<div class="rv-warn">Even the best setup loses after costs.</div>' : '') +
      '<div class="rv-bw-g"><div><b>Best</b><ol>' + bw.best.map(li).join('') + '</ol></div><div><b>Worst</b><ol>' + bw.worst.map(li).join('') + '</ol></div></div>' +
      '<div class="mut rv-sel">Picked after the fact from ' + bw.qualified + ' combos — the best of many is partly luck. ' + selNote(stats, leg) + '</div></div>';
  }
  /** what choosing combos on the train window did out-of-sample (TRAINSEL family), as the backend measured it */
  function selNote(stats, leg) {
    var t = famOf(stats, 'TRAINSEL'), L = t && t.oos && t.oos[leg];
    return enough(L) ? 'Choosing combos on the train window and testing them later gave PF ' + fx(L.pf, 3) + ' (n=' + esc(L.n) + ', family TRAINSEL).' : '';
  }

  /* ── paper equity curve (backend trades only) ───────────────────────── */
  function equityPoints(trades, leg) {
    var pts = [0];
    (trades || []).forEach(function (t) { var o = t && t.opt && t.opt[leg]; if (o && o.outcome && num(o.R)) pts.push(pts[pts.length - 1] + Number(o.R)); });
    return pts;
  }
  function equityHtml(stats, fam, leg) {
    var P = (stats && stats.paper) || {}, ps = P.summary || {}, gate = gatePass(stats, fam);
    var h = '<div class="rv-eq"><h4>Paper equity curve <span class="mut">(' + esc(leg) + ', cumulative R, rolling ' + esc(num(P.rollingDays) ? P.rollingDays : '—') + ' days)</span></h4>';
    if (!Array.isArray(P.trades)) {
      return h + '<div class="mut" data-eq="nolist">No curve: ' + (num(ps.n) && ps.n > 0 ? 'the API sends ' + esc(ps.n) + ' paper trade(s) only as a summary — the per-trade list (paper.trades[]) is requested from the backend.' : 'no paper trade yet (' + esc(num(P.days) ? P.days : 0) + ' of ' + esc(num(P.rollingDays) ? P.rollingDays : '—') + ' days recorded), and the API has no per-trade list yet.') + '</div></div>';
    }
    var pts = equityPoints(P.trades, leg);
    if (pts.length < 2) return h + '<div class="mut" data-eq="empty">No resolved paper trade for ' + esc(leg) + ' yet.</div></div>';
    var W = 320, H = 110, pad = 6, lo = Math.min.apply(null, pts), hi = Math.max.apply(null, pts);
    if (hi === lo) { hi += 1; lo -= 1; }
    var X = function (i) { return (pad + i * (W - 2 * pad) / (pts.length - 1)).toFixed(1); };
    var Y = function (v) { return (pad + (hi - v) * (H - 2 * pad) / (hi - lo)).toFixed(1); };
    var last = pts[pts.length - 1];
    var line = gate && last > 0 ? 'var(--green)' : last < 0 ? 'var(--red)' : 'var(--blue)';
    var svg = '<svg class="rv-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Paper equity curve">' +
      '<line class="zero" x1="' + pad + '" x2="' + (W - pad) + '" y1="' + Y(0) + '" y2="' + Y(0) + '" stroke="var(--line)" stroke-dasharray="3 3"/>' +
      '<polyline class="eq" fill="none" stroke="' + line + '" stroke-width="1.6" points="' + pts.map(function (v, i) { return X(i) + ',' + Y(v); }).join(' ') + '"/></svg>';
    return h + svg + '<div class="mut" data-eq="drawn">' + (pts.length - 1) + ' trade(s) · end <b class="' + tone(last, gate) + '">' + sgn(last, 2) + ' R</b> · paper, INFO ONLY</div></div>';
  }

  /* ── controls + whole view ──────────────────────────────────────────── */
  function controlsHtml(stats, st) {
    var fams = FAMS.filter(function (k) { return famOf(stats, k); });
    var seg = function (key, opts, cur) { return '<span class="rv-seg">' + opts.map(function (o) { return '<button data-rv="' + key + '" data-v="' + esc(o[0]) + '" class="' + (o[0] === cur ? 'on' : '') + '">' + esc(o[1]) + '</button>'; }).join('') + '</span>'; };
    return '<div class="rv-ctl">' +
      '<label class="mut">Family <select data-rv="fam">' + fams.map(function (k) { return '<option value="' + esc(k) + '"' + (k === st.fam ? ' selected' : '') + '>' + esc(FAM_LABEL[k] || k) + '</option>'; }).join('') + '</select></label>' +
      seg('leg', [['ATM', 'ATM'], ['OTM1', 'OTM1']], st.leg) +
      '<button data-rv="reload" title="Re-read /api/iv-oi-ema/reversal/stats">⟳</button>' +
      '<span class="mut">backtest built ' + esc(stats && stats.generatedAt ? String(stats.generatedAt).replace('T', ' ').slice(0, 16) + ' UTC' : '—') + '</span></div>';
  }
  function dimsHtml(st) {
    return '<div class="rv-dims">' + DIMS.map(function (d) { return '<button data-rv="dim" data-v="' + d[0] + '" class="' + (d[0] === st.dim ? 'on' : '') + '">' + esc(d[1]) + '</button>'; }).join('') + '</div>';
  }
  function viewHtml(resp, st) {
    st = st || {}; st.fam = st.fam || 'SPEC'; st.leg = st.leg || 'ATM'; st.dim = st.dim || 'combination';
    if (!resp || resp.ok === false || !resp.stats) return '<div class="rv-verdict none">Reversal stats not available: ' + esc((resp && (resp.error || resp.note)) || 'no answer') + '</div>';
    var stats = resp.stats;
    if (!stats.backtest) return '<div class="rv-verdict none">' + esc(stats.backtestWhy || 'no backtest result yet') + '</div>';
    if (!famOf(stats, st.fam)) st.fam = FAMS.filter(function (k) { return famOf(stats, k); })[0] || 'SPEC';
    var D = stats.definitions || {};
    return verdictHtml(stats, st.fam) + controlsHtml(stats, st) + cardsHtml(stats, st.fam, st.leg) +
      '<div class="rv-grid"><div class="rv-bd">' + dimsHtml(st) + '<div class="rv-bd-t">' + breakdownHtml(stats, st.fam, st.dim, st.leg) + '</div></div>' +
      '<div class="rv-side">' + equityHtml(stats, st.fam, st.leg) + bestWorstHtml(stats, st.fam, st.leg) + '</div></div>' +
      '<div class="rv-defs mut">' + [D.stock, D.option, D.nRule].filter(Boolean).map(esc).join(' ') + ' "—" = n &lt; ' + MIN_N + ' or no data, never 0.</div>';
  }

  return {
    MIN_N: MIN_N, FAMS: FAMS, DIMS: DIMS, esc: esc, enough: enough, gatePass: gatePass, verdictOf: verdictOf, tone: tone,
    verdictHtml: verdictHtml, cardsHtml: cardsHtml, rowsOf: rowsOf, breakdownHtml: breakdownHtml, bestWorst: bestWorst,
    bestWorstHtml: bestWorstHtml, equityPoints: equityPoints, equityHtml: equityHtml, viewHtml: viewHtml
  };
});
