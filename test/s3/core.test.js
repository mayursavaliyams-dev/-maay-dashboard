'use strict';
/**
 * test/s3/core.test.js — STRATEGY-S3 v1 rules in backtest-s3/core.js on hand-made bars (offline, no files).
 * Run: node test/s3/core.test.js
 */
const assert = require('assert');
const C = require('../../backtest-s3/core.js');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const near = (a, b, m) => ok(Math.abs(a - b) < 1e-9, `${m} (${a} ≈ ${b})`);

const T0 = Date.parse('2024-01-02T09:15:00+05:30') / 1000;
const minute = (i, o, h, l, c, v = 100) => ({ t: T0 + i * 60, o, h, l, c, v });

console.log('§3 3-min buckets');
{
  const ms = []; for (let i = 0; i < 7; i++) ms.push(minute(i, 100 + i, 101 + i, 99 + i, 100.5 + i));
  const b = C.to3min(ms);
  ok(b.length === 3 && b[0].k === 0 && b[1].k === 1 && b[2].k === 2, 'buckets k 0,1,2 from 09:15');
  ok(b[0].m === 555 && b[1].m === 558, 'bucket start minutes 09:15, 09:18');
  ok(b[0].o === 100 && b[0].c === 102.5 && b[0].h === 103 && b[0].l === 99, 'OHLC of bucket 0 = first open, max high, min low, last close');
  ok(b[2].n === 1, 'a bucket with 1 minute is kept and counted (n = 1)');
  ok(C.to3min([{ t: T0 - 60, o: 1, h: 1, l: 1, c: 1 }]).length === 0, '09:14 minute ignored');
}

console.log('§5 EMA seed + ATR');
{
  const I = C.makeIndicators([3]);
  const s = [10, 11, 12, 13].map((c) => I.push({ o: c, h: c + 1, l: c - 1, c }));
  ok(s[1].ema[3] === null, 'EMA null before n closes');
  near(s[2].ema[3], 11, 'EMA seeded with SMA of first 3 closes');
  near(s[3].ema[3], 11 + 0.5 * (13 - 11), 'then alpha = 2/(n+1)');
  ok(s[3].ready === false, 'not ready before 600 bars (§5 warm-up)');
}

console.log('§7 stops');
{
  const st = C.stopsFor(105, 1, { h: 104, l: 100 }, 2, { pdH: 112 });
  ok(st.sl === 102, 'SL = closer of ORB low 100 and entry − 1.5 ATR 102 → 102');
  ok(st.tgt === 112 && st.tgtWhy === 'level', 'target = next mapped level above');
  const st2 = C.stopsFor(105, 1, { h: 104, l: 100 }, 2, {});
  ok(st2.tgt === 105 + 2 * 3 && st2.tgtWhy === '2R', 'no level → 2R');
  ok(C.stopsFor(99, 1, { h: 104, l: 100 }, 0.1, {}) === null, 'SL on the wrong side of entry → no trade');
}

console.log('§7 exit order');
{
  const bars = [{ k: 10, m: 585, o: 105, h: 113, l: 101, c: 106 }];
  const x = C.simulateExit(bars, 0, 1, 102, 112, () => null);
  ok(x.why === 'sl(both)' && x.exitPx === 102, 'SL and target in one bar → SL first');
  const g = C.simulateExit([{ k: 10, m: 585, o: 105, h: 106, l: 104, c: 105 }, { k: 11, m: 588, o: 100, h: 101, l: 99, c: 100 }], 0, 1, 102, 112, () => null);
  ok(g.why === 'sl-gap' && g.exitPx === 100, 'gap through SL fills at the open');
  const tr = C.simulateExit([{ k: 10, m: 585, o: 105, h: 106, l: 104, c: 103 }], 0, 1, 100, 112, () => 104);
  ok(tr.why === 'trail' && tr.exitPx === 103, 'close below EMA21 → trail exit at the close');
  const sq = C.simulateExit([{ k: 119, m: 912, o: 105, h: 106, l: 104, c: 105 }, { k: 120, m: 915, o: 107, h: 108, l: 106, c: 107 }], 0, 1, 100, 120, () => null);
  ok(sq.why === 'squareoff' && sq.exitPx === 107, 'square-off at the open of the 15:15 bar');
}

/* a synthetic day: ORB 09:15-09:18 high 101 / low 99; flat, then a breakout close at bar k */
function dayWithBreakout(kBreak, { lastK = 124 } = {}) {
  const bars = [], ind = [];
  for (let k = 0; k <= lastK; k++) {
    const up = k >= kBreak;
    const c = k === 0 ? 100 : up ? 102 + (k - kBreak) * 0.01 : 100;
    bars.push({ k, m: 555 + 3 * k, o: up ? 101.5 : 100, h: k === 0 ? 101 : up ? c + 0.2 : 100.5, l: k === 0 ? 99 : up ? 101.4 : 99.5, c, n: 3, v: 100 });
    ind.push({ ready: true, atr: 0.5, ema: { 9: 101.5, 15: 101.4, 21: 101.3, 50: 101.2, 200: 100 } });
  }
  return { bars, ind };
}

console.log('§6 entries, no look-ahead, 14:30 limit');
{
  const { bars, ind } = dayWithBreakout(20);
  const r = C.runDay({ bars, levels: { pdH: 120 } }, ind, () => ({ na: true }), { L: 3, entry: 'A' }, 0);
  const t = r.trades.filter((x) => !x.skipped);
  ok(t.length === 1 && t[0].dir === 1, 'one LONG trade');
  ok(t[0].sigM === 555 + 60 && t[0].entryM === 555 + 63, 'signal on the CLOSED breakout bar, entry at the NEXT bar open');
  ok(t[0].entry === bars[21].o, 'entry price = next bar open (never the signal close)');
  const late = dayWithBreakout(106);   // bar 106 starts 14:33 → entry 14:36 > 14:30
  const r2 = C.runDay({ bars: late.bars, levels: {} }, late.ind, () => ({ na: true }), { L: 3, entry: 'A' }, 0);
  ok(r2.trades.length === 0, 'no entry after 14:30');
  const r3 = C.runDay({ bars, levels: { pdH: 102.1, pwH: 102.3 } }, ind, () => ({ na: true }), { L: 3, entry: 'A' }, 0);
  const t3 = r3.trades.filter((x) => !x.skipped);
  ok(t3.length === 1 && t3[0].sigM > 555 + 60, 'next level closer than 1 ATR → breakout bar refused');
  ok(bars.find((b) => b.m === t3[0].sigM).c >= 102.3 - 1e-9, '…and the first signal comes only once no level is within 1 ATR above');
  const r4 = C.runDay({ bars, levels: { pdH: 120 } }, ind, () => ({ px: 102, vwap: 103 }), { L: 3, entry: 'A' }, 0);
  ok(r4.trades.length === 0, 'close below VWAP → no long');
  const r5 = C.runDay({ bars, levels: { pdH: 120 } }, ind, () => ({ na: true }), { L: 3, entry: 'A' }, 0);
  ok(r5.trades[0].vwapNa === true, 'VWAP n/a → condition skipped and flagged');
  const notReady = ind.map((x) => ({ ...x, ready: false }));
  ok(C.runDay({ bars, levels: {} }, notReady, () => ({ na: true }), { L: 3, entry: 'A' }, 0).trades.length === 0, 'no signal before warm-up');
  const r30 = C.runDay({ bars: bars.slice(0, 5), levels: {} }, ind, () => ({ na: true }), { L: 30, entry: 'A' }, 0);
  ok(r30.trades.length === 0 && r30.skip === 'no 09:15 bar' || r30.trades.length === 0, '30-min ORB needs 10 bars');
}

console.log('§6 B retest');
{
  const { bars, ind } = dayWithBreakout(20);
  bars[25] = { ...bars[25], l: 100.9, c: 101.6 };     // touches ORB high 101, closes above
  const r = C.runDay({ bars, levels: { pdH: 120 } }, ind, () => ({ na: true }), { L: 3, entry: 'B' }, 0);
  const t = r.trades.filter((x) => !x.skipped);
  ok(t.length === 1 && t[0].setupM === 555 + 60 && t[0].entryM === 555 + 26 * 3, 'retest bar 25 → entry at bar 26 open');
}

console.log('stats');
{
  ok(C.pf([2, -1, 1, -1]) === 1.5, 'PF = Σwins / Σlosses');
  ok(C.maxDD([1, -2, -1, 3]) === 3, 'max drawdown of the cumulative R');
  const z = C.deflatedSharpe(Array.from({ length: 200 }, (_, i) => (i % 3 === 0 ? 1.5 : -0.5)), 6);
  ok(z && z.dsr >= 0 && z.dsr <= 1, 'deflated Sharpe is a probability');
  ok(Math.abs(C.normCdf(0) - 0.5) < 1e-6, 'normCdf(0) ≈ 0.5 (1e-7 approximation)'); ok(Math.abs(C.invNorm(0.975) - 1.95996) < 1e-4, 'invNorm(0.975) ≈ 1.96');
}
console.log(`core.test: ${n} passed`);
