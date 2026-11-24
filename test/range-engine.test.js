// @test:unit @test:regression
'use strict';
/**
 * test/range-engine.test.js — S1 T280: engines/rangeEngine.js
 * Pure-function tests: 52W/5Y extremes, DMA, returns, fiscal quarters,
 * split/demerger adjustment + split-bug detector, results trend,
 * status/direction/score, OI class, nulls-with-reasons.
 */
const assert = require('assert');
const E = require('../engines/rangeEngine.js');

function day(i, base = 100, drift = 0) {
  const d = new Date(Date.UTC(2024, 0, 1 + i * 1));
  return {
    date: d.toISOString().slice(0, 10),
    open: base + i * drift, high: base + i * drift + 2,
    low: base + i * drift - 2, close: base + i * drift + 1,
    volume: 1000 + i, futOi: null,
  };
}
const nDays = (n, base = 100, drift = 0) => Array.from({ length: n }, (_, i) => day(i, base, drift));

/* 1. extremes: 252-day window over an ascending series */
{
  const h = nDays(300);
  const w52 = E.extremes(h, 252);
  assert.strictEqual(w52.n, 252);
  assert.strictEqual(w52.high, h[299].high, 'max at the last bar');
  assert.strictEqual(w52.low, h[48].low, 'min at the first bar of the 252 window');
  assert.strictEqual(E.extremes(h, 1260), null, 'not enough candles → null, never 0');
}
/* 2. sma + null on a short series */
{
  assert.strictEqual(E.sma([1, 2, 3, 4, 5], 3), 4);
  assert.strictEqual(E.sma([1, 2, 3], 5), null);
}
/* 3. fiscal quarter keys (Indian FY ends March; Apr–Sep → FY ends in y; Oct–Dec → y+1) */
{
  // FY is labelled by the year it ENDS (March): Jun-25 & Dec-25 are both in FY2026
  assert.strictEqual(E.fiscalQuarterOf('2025-06-30').key, '2026Q1', 'Jun-25 = Q1 of FY ending Mar-2026');
  assert.strictEqual(E.fiscalQuarterOf('2025-09-30').key, '2026Q2');
  assert.strictEqual(E.fiscalQuarterOf('2025-12-31').key, '2026Q3', 'Dec-25 = Q3 of the SAME FY2026');
  assert.strictEqual(E.fiscalQuarterOf('2026-03-31').key, '2026Q4');
  assert.strictEqual(E.fiscalQuarterOf('2026-06-30').key, '2027Q1', 'Jun-26 starts FY2027');
}
/* 4. priceQuarters: QTD flag on the last quarter only */
{
  const h = nDays(1000, 100, 0.1);   // ~2.7 years → 10-11 fiscal quarters
  const q = E.priceQuarters(h, 12, true);
  assert.ok(q.length >= 9, `expected 9+ fiscal quarters, got ${q.length}`);
  assert.strictEqual(q[q.length - 1].qtd, true);
  assert.ok(q.slice(0, -1).every(x => x.qtd === false));
}
/* 5. split adjustment: a 1:2 split must not read as a −50 % move */
{
  const h = nDays(600, 100, 0.0);
  for (let i = 300; i < h.length; i++) { h[i].open /= 2; h[i].high /= 2; h[i].low /= 2; h[i].close /= 2; }
  const rawMove = (h[300].close - h[299].close) / h[299].close * 100;
  assert.ok(rawMove < -40, 'raw series looks like a collapse');
  const adj = h.map((c, i) => i < 300
    ? { ...c, open: c.open / 2, high: c.high / 2, low: c.low / 2, close: c.close / 2 } : c);
  const adjMove = (adj[300].close - adj[299].close) / adj[299].close * 100;
  assert.ok(Math.abs(adjMove) < 0.1, 'adjusted series is continuous across the split');
}
/* 6. split-bug detector (order STEP 1): 1-day move ≤ −22 % matching a split ratio within 6 % */
{
  assert.strictEqual(E.isSplitMove(-50, 0.5), true, '−50 % matches a 1:2 split within 6 %');
  assert.strictEqual(E.isSplitMove(-33.33, 0.6667), true, '−33.3 % matches a 2:3 bonus');
  assert.strictEqual(E.isSplitMove(-24, 0.9), false, '−24 % vs ratio 0.9 (expected −10 %) → 14 pt off, not a split');
  assert.strictEqual(E.isSplitMove(-20, 0.5), false, '−20 % is above the −22 % floor');
  assert.strictEqual(E.isSplitMove(-50, 1.0), false, 'ratio ≥ 1 is not a shrink');
}
/* 7. results trend UP / DOWN / MIXED + YoY null when last-year profit ≤ 0 */
{
  const up = E.resultsTrend({ standalone: false, quarters: [
    { q: '2025Q3', end: '2025-12-31', netProfit: 100 },
    { q: '2025Q2', end: '2025-09-30', netProfit: 90 },
    { q: '2024Q3', end: '2024-12-31', netProfit: 80 },
    { q: '2024Q2', end: '2024-09-30', netProfit: 70 }] });
  assert.strictEqual(up.trend, 'UP', 'both NP YoY grew');
  assert.strictEqual(up.npLoss, false);

  const down = E.resultsTrend({ standalone: false, quarters: [
    { q: '2025Q3', end: '2025-12-31', netProfit: -10 },
    { q: '2025Q2', end: '2025-09-30', netProfit: -5 },
    { q: '2024Q3', end: '2024-12-31', netProfit: 80 },
    { q: '2024Q2', end: '2024-09-30', netProfit: 50 }] });
  assert.strictEqual(down.trend, 'DOWN');

  const nul = E.resultsTrend({ standalone: false, quarters: [
    { q: '2025Q3', end: '2025-12-31', netProfit: 50 },
    { q: '2025Q2', end: '2025-09-30', netProfit: 40 },
    { q: '2024Q3', end: '2024-12-31', netProfit: -80 },
    { q: '2024Q2', end: '2024-09-30', netProfit: 50 }] });
  assert.strictEqual(nul.yoyLatest, null, 'YoY null when last-year profit ≤ 0');

  const standalone = E.resultsTrend({ standalone: true, quarters: [
    { q: '2025Q3', end: '2025-12-31', netProfit: 1 }, { q: '2024Q3', end: '2024-12-31', netProfit: 2 }] });
  assert.strictEqual(standalone.standalone, true, 'RESULTS_STANDALONE carried');
}
/* 8. status/direction/score/side: the five Method-sheet rules */
{
  // A: UP + 30 % below high; dir + (above 50DMA) → score 5 + 4 aligned = 9 → CALL WATCH
  const a = E.statusScore(30, 100, 95, 90,
    { trend: 'UP', yoyLatest: 1.4, yoyPrev: 1.5, salesYoYLatest: 1.3 }, 5, []);
  assert.strictEqual(a.status, 'A');
  assert.strictEqual(a.dir, '+');
  assert.strictEqual(a.score, 9, '5 + both-YoY + 200DMA + sales + 3M (distance not aligned at 30 % below)');
  assert.strictEqual(a.side, 'CALL WATCH');

  // B: DOWN + below 200DMA → dir −
  const b = E.statusScore(40, 80, 95, 100,
    { trend: 'DOWN', yoyLatest: 0.6, yoyPrev: 0.5, salesYoYLatest: 0.7 }, -5, []);
  assert.strictEqual(b.status, 'B');
  assert.strictEqual(b.dir, '-');

  // ± default 3 when 50/200 agree; 4 when they disagree
  const plus = E.statusScore(20, 110, 100, 90, { trend: 'MIXED' }, 0, []);   // above both → agree
  assert.strictEqual(plus.dir, '±');
  assert.strictEqual(plus.score, 3);
  const dis = E.statusScore(20, 95, 90, 100, { trend: 'MIXED' }, 0, []);    // above 50, below 200 → disagree
  assert.strictEqual(dis.dir, '±');
  assert.strictEqual(dis.score, 4);

  // C / D / E
  assert.strictEqual(E.statusScore(5, 100, 95, 90, { trend: 'UP' }, 0, []).status, 'C', 'UP + within 10 % of high');
  // D: DOWN + within 10 % of high, but NOT below 200DMA (else B would win, first-match order A→B→C→D→E)
  assert.strictEqual(E.statusScore(5, 100, 95, 90, { trend: 'DOWN' }, 0, []).status, 'D');
  // and confirm the precedence itself: DOWN + near high + below 200DMA → B, not D
  assert.strictEqual(E.statusScore(5, 80, 95, 100, { trend: 'DOWN' }, 0, []).status, 'B', 'B is listed before D');
  assert.strictEqual(E.statusScore(15, 100, 95, 90, { trend: 'MIXED' }, 0, []).status, 'E', 'rest');

  // a price flag (DEMERGER / STALE_LTP) costs exactly 1 point
  const base = { trend: 'UP', yoyLatest: 1.5, yoyPrev: 1.5, salesYoYLatest: 1.2 };
  const noflag = E.statusScore(5, 100, 95, 90, base, 3, []).score;
  const flag = E.statusScore(5, 100, 95, 90, base, 3, ['STALE_LTP']).score;
  assert.strictEqual(flag, noflag - 1, 'one price flag → −1');
}
/* 9. OI 4-quadrant class */
{
  assert.strictEqual(E.classifyOI(2, 100), 'LB');
  assert.strictEqual(E.classifyOI(-2, 100), 'SB');
  assert.strictEqual(E.classifyOI(2, -50), 'SC');
  assert.strictEqual(E.classifyOI(-2, -50), 'LU');
  assert.strictEqual(E.classifyOI(null, 100), null, 'missing → null');
}
/* 10. computeRange: nulls-with-reasons (never 0), live price only for price + % below high */
{
  const h = nDays(1300, 100, 0.05);
  const out = E.computeRange({ symbol: 'TEST', history: h, results: null, oi: null, live: null, todayIso: h[1299].date });
  assert.strictEqual(out.price, h[1299].close, 'no live → price = last close');
  assert.strictEqual(out.pctBelow52HighLive, null, 'live absent → live-only field is null, not 0');
  assert.ok(out.r52w && out.r5y, '5-year data present → both ranges computed');
  assert.strictEqual(out.infoOnly, 'INFO_ONLY — needs live VWAP/OI/IV confirmation');
  assert.ok(out.confirmedAtTime, 'confirmedAtTime set');

  const short = E.computeRange({ symbol: 'T2', history: nDays(300), live: null, todayIso: h[299].date });
  assert.strictEqual(short.r5y, null, '5Y null when history < 1260 days');
  assert.strictEqual(short.data.missing5Y, true);
}
console.log('range-engine.test.js: all assertions passed');
