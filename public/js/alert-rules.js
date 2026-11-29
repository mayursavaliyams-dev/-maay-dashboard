/* alert-rules.js — every alert source the Scanner Scorecard scores, in plain words, + the verdict / improvement logic.
   Shared by /alert-report.html (browser) and tools/improve-research.js (node). Owner 29-11: "dar alert no rule, ketlu
   sachu padyu, shu kare che — jethi improvement kari shakie". Scoring (same as the scorecard): entry = next 1-min open
   after the alert; the stock / index must move ≥ 0.3 % (index 0.15 %) in the alert's direction = RIGHT, against = WRONG,
   in between = UNCLEAR, at +15 / +30 / +60 min and 15:15. */
(function (root) {
  'use strict';
  var R = [
    { source: 'EMA 9/21 3m', bt: 'ema3', page: '/ema-scanner.html', name: 'EMA 9/21 cross · 3-min',
      rule: 'On a CLOSED 3-min candle EMA9 crosses EMA21. Up = CALL, down = PUT. Counts only if the gap ≥ 0.10 × ATR14, no opposite cross in the last 6 candles, 3-candle cooldown, max 4 per stock per day, 09:30–15:00.',
      gu: '3 મિનિટની બંધ candle પર EMA9 એ EMA21 ને કાપે: ઉપર = CALL, નીચે = PUT.' },
    { source: 'EMA 9/21 5m', bt: 'ema5', page: '/ema-scanner.html', name: 'EMA 9/21 cross · 5-min', rule: 'The same EMA 9/21 cross rule on closed 5-min candles.', gu: '5 મિનિટની candle પર એ જ EMA 9/21 cross.' },
    { source: 'EMA 9/21 15m', bt: 'ema15', page: '/ema-scanner.html', name: 'EMA 9/21 cross · 15-min', rule: 'The same EMA 9/21 cross rule on closed 15-min candles.', gu: '15 મિનિટની candle પર એ જ EMA 9/21 cross.' },
    { source: 'SUPERTREND+EMA', bt: 'st-ema', page: '/stock-paper.html', name: 'SuperTrend + EMA agree · 3-min',
      rule: 'On closed 3-min candles SuperTrend(10, 2) and EMA9-vs-EMA21 newly point the same way. Up = CALL, down = PUT. One alert per new agreement.', gu: 'SuperTrend(10,2) અને EMA 9/21 બંને નવી રીતે એક જ દિશા બતાવે.' },
    { source: 'ONE-SIDE', bt: null, page: '/live-edge.html', name: 'ONE-SIDE move (kit)',
      rule: 'The one-side kit marks a stock STARTING / RUNNING one way (score, RVOL, move in ATR, VWAP side). Up = CALL, down = PUT. Phone lane 09:30–10:00 (ONE-SIDE) and 10:00–15:00 (LATE).', gu: 'એક તરફી ચાલ શરૂ / ચાલુ — score, RVOL, ATR ચાલ.' },
    { source: 'ALERT milestone', bt: null, page: '/alerts.html', name: 'Premium milestone from day low',
      rule: 'An option premium reaches k× its lowest price of the day (a FACT, not a forecast). Scored on the underlying in the option side.', gu: 'Option premium દિવસના low થી k ગણું થયું.' },
    { source: 'ALERT cand5x', bt: null, page: '/alerts.html', name: '5X candidate',
      rule: 'The probability model rates a contract a 5X candidate (premium could reach 5× its day low). Scored on the underlying in the option side.', gu: 'Model મુજબ premium 5X થઈ શકે એવો contract.' },
    { source: 'ALERT cand2x', bt: null, page: '/alerts.html', name: '2X candidate', rule: 'The same model, 2X level.', gu: 'Model મુજબ premium 2X થઈ શકે.' },
    { source: 'ALERT oiWallSqueeze', bt: null, page: '/alerts.html', name: 'OI wall squeeze', rule: 'A big OI wall at a strike starts to unwind while price presses on it.', gu: 'મોટી OI દીવાલ ખૂલવા લાગે અને ભાવ તેના પર દબાય.' },
    { source: 'ALERT trailExit', bt: null, page: '/alerts.html', name: 'Trail exit (open position)', rule: 'Exit warning on an open paper position: 5-min close crosses EMA21 or SuperTrend flips. Not a direction call → not scored.', gu: 'ખુલ્લી position માટે exit ચેતવણી — દિશા નહીં.' },
    { source: 'ALERT posPremium', bt: null, page: '/alerts.html', name: 'Position +40 / +60 / −30 %', rule: 'Book half / target / stop-loss on an open paper position. Not a direction call → not scored.', gu: 'Position નો target / SL — દિશા નહીં.' },
    { source: 'ALERT ivCrush', bt: null, page: '/alerts.html', name: 'IV crush (open position)', rule: 'IV of an open position falls sharply. Not a direction call → not scored.', gu: 'ખુલ્લી position નું IV ઝડપથી ઘટ્યું.' },
    { source: 'EARLY 9:15 WATCH', bt: null, page: '/early915.html', name: 'EARLY 9:15 WATCH', rule: 'A1–A7 checks + C1 build-up on the 09:15–09:30 candles → WATCH CALL / PUT at 09:30.', gu: '09:15–09:30 ની તપાસ પછી 09:30 એ WATCH CALL / PUT.' },
    { source: 'EARLY 9:15 candidate', bt: null, page: '/early915.html', name: 'EARLY 9:15 candidate', rule: 'A stock passing most A1–A7 checks before the WATCH decision.', gu: 'WATCH પહેલાંનો ઉમેદવાર stock.' },
    { source: 'NEWS Dhan', bt: null, page: '/dhan-news.html', name: 'Dhan news sentiment', rule: 'A Dhan F&O news item with a positive / negative reading for the stock.', gu: 'Dhan news — stock માટે સારું / ખરાબ.' },
    { source: 'NEWS 🧠 indirect', bt: null, page: '/dhan-news.html', name: 'Indirect news (bot reading)', rule: 'A world / commodity headline mapped to a stock (e.g. crude up → OMC down).', gu: 'દુનિયાના સમાચાર પરથી stock પર અસર.' },
    { source: 'NEWS 🧠 headline', bt: null, page: '/dhan-news.html', name: 'Headline rule (bot reading)', rule: 'A headline keyword rule with a measured history.', gu: 'Headline ના શબ્દ પરથી અસર.' },
    { source: 'NEWS paste', bt: null, page: '/dhan-news.html', name: 'Pasted news', rule: 'News the owner pasted and verified.', gu: 'તમે paste કરેલા સમાચાર.' },
  ];
  var BY = {}; R.forEach(function (r) { BY[r.source] = r; });
  var HZ = ['15', '30', '60', 'close'];
  function num(x) { return typeof x === 'number' && isFinite(x); }
  /** edge (right − wrong, % of scored) and z (right vs wrong as a fair coin) of one horizon block {CORRECT, WRONG, BREAKEVEN} */
  function stat(b) {
    if (!b) return null;
    var c = b.CORRECT || 0, w = b.WRONG || 0, be = b.BREAKEVEN || 0, sc = c + w + be, d = c + w;
    return { scored: sc, right: sc ? c / sc * 100 : null, wrong: sc ? w / sc * 100 : null, unclear: sc ? be / sc * 100 : null, edge: sc ? (c - w) / sc * 100 : null, z: d ? (c - d / 2) / Math.sqrt(d / 4) : null, decisive: d };
  }
  /** verdict from a summary {h:{'15':{…},'60':…,'close':…}}; uses the better of 60 min / close */
  function verdict(h) {
    var a = stat(h && h['60']), b = stat(h && h.close);
    var best = [a, b].filter(function (x) { return x && x.scored; }).sort(function (x, y) { return Math.abs(y.z || 0) - Math.abs(x.z || 0); })[0];
    if (!best) return { code: 'NOT_SCORED', label: 'NOT SCORED', why: 'Not a direction call (exit / info) — no right / wrong.' };
    if (best.decisive < 30) return { code: 'TOO_FEW', label: 'TOO FEW', why: 'Only ' + best.decisive + ' right-or-wrong alerts — not enough to judge.', s: best };
    if (best.edge >= 5 && best.z >= 2) return { code: 'WORKS', label: 'WORKS', why: 'Right clearly more often than wrong.', s: best };
    if (best.edge <= -5 && best.z <= -2) return { code: 'WRONG_WAY', label: 'WRONG WAY', why: 'Wrong clearly more often than right.', s: best };
    if (best.z >= 2) return { code: 'WEAK', label: 'WEAK EDGE', why: 'A small but real edge.', s: best };
    if (best.z <= -2) return { code: 'WEAK_WRONG', label: 'SLIGHTLY WRONG', why: 'Slightly more wrong than right.', s: best };
    return { code: 'NO_EDGE', label: 'NO EDGE', why: 'Right ≈ wrong — like a coin toss.', s: best };
  }
  /** improvement actions for one rule from its live summary (+ optional backtest summary by side) */
  function actions(src, h, extra) {
    var v = verdict(h), out = [], s15 = stat(h && h['15']), rule = BY[src] || {};
    if (v.code === 'WRONG_WAY') out.push({ p: 1, k: 'wrong-way', t: 'Goes the wrong way more often: re-check the rule (direction, entry candle); backtest the opposite side; mark INFO only until fixed.' });
    if (v.code === 'WEAK_WRONG') out.push({ p: 2, k: 'weak-wrong', t: 'Slightly more wrong than right: add a trend / volume filter and backtest it before trusting the alert.' });
    if (v.code === 'NO_EDGE') out.push({ p: 2, k: 'no-edge', t: 'Coin toss: add one filter (trend with EMA50 / VWAP side, RVOL ≥ 1.5, time window) and backtest the change before using it.' });
    if (v.code === 'WEAK') out.push({ p: 3, k: 'weak', t: 'Small edge: backtest by side / hour / stock and keep only the part that works.' });
    if (v.code === 'WORKS') out.push({ p: 4, k: 'works', t: 'Works: keep; re-check weekly; consider phone alert / paper trade only after an out-of-sample check.' });
    if (v.code === 'TOO_FEW') out.push({ p: 4, k: 'too-few', t: 'Too few alerts to judge: keep collecting; review again after 30+ right-or-wrong alerts.' });
    if (s15 && s15.unclear != null && s15.unclear > 70) out.push({ p: 3, k: 'unclear-15', t: Math.round(s15.unclear) + '% of alerts move < 0.3 % in 15 min: judge it at 60 min / close, or require a stronger move before alerting.' });
    if (extra && extra.firstShare != null && extra.firstShare < 0.4) out.push({ p: 3, k: 'repeats', t: 'Only ' + Math.round(extra.firstShare * 100) + '% are first-time alerts: many repeats for the same stock — de-duplicate.' });
    if (extra && extra.noDataShare != null && extra.noDataShare > 0.1) out.push({ p: 2, k: 'no-data', t: Math.round(extra.noDataShare * 100) + '% of alerts have no minute data to score: fix the bar recording for these stocks.' });
    if (extra && extra.side) {
      var c = stat(extra.side.CALL && extra.side.CALL.h && extra.side.CALL.h.close), p = stat(extra.side.PUT && extra.side.PUT.h && extra.side.PUT.h.close);
      if (c && p && c.edge != null && p.edge != null && Math.abs(c.edge - p.edge) >= 10) out.push({ p: 2, k: 'side-split', t: 'CALL and PUT behave differently in the backtest (CALL ' + c.edge.toFixed(1) + ' vs PUT ' + p.edge.toFixed(1) + ' points): keep only the side that works or add a market-trend filter.' });
    }
    if (rule.bt && !extra) out.push({ p: 4, k: 'run-bt', t: 'Run the backtest (Backtest tab) for this rule over the full held period to confirm.' });
    return { verdict: v, actions: out.sort(function (a, b) { return a.p - b.p; }) };
  }
  /** how to CHECK that an action is done — shown on the Improvement Task page (owner 30-11: make the tab clear) */
  var HOW = {
    'wrong-way': 'Alert Report → Backtest the rule; the fix is done when the close edge is above 0 on both periods.',
    'weak-wrong': 'Alert Report → Improvement → Filter study: a filter that helps on LEARN and TEST; then the live record turns positive.',
    'no-edge': 'Alert Report → Improvement → Filter study (if the rule is backtestable) or a filter tag on the live alert for 2 weeks.',
    weak: 'Alert Report → Backtest → By side / By hour / Best and worst stocks: keep the part with edge > 0 on both periods.',
    works: 'Alert Report → Live record: the verdict stays WORKS week after week.',
    'too-few': 'Alert Report → Live record: wait for 30+ right-or-wrong alerts.',
    'unclear-15': 'Alert Report → Live record: compare 15 min vs 60 min / close for this rule.',
    repeats: 'Alert Report → Live record: First-time column close to the Alerts column.',
    'no-data': 'Alert Report → Live record → click the rule → Result = NO DATA should be near 0.',
    'side-split': 'Alert Report → Backtest → By side: CALL and PUT edge both above 0.',
    'run-bt': 'Alert Report → Backtest: run the rule over All held.',
  };
  var api = { RULES: R, HOW: HOW, bySource: function (s) { return BY[s] || null; }, HZ: HZ, stat: stat, verdict: verdict, actions: actions };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.agAlertRules = api;
})(typeof window !== 'undefined' ? window : this);
