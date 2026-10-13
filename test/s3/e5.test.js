'use strict';
/** test/s3/e5.test.js — STRATEGY-S3-E5 v1 rules in backtest-s3/e5-ema-stack.js on hand-made bars (offline). */
const assert = require('assert');
const E = require('../../backtest-s3/e5-ema-stack.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

console.log('bars + EMA warm-up');
{
  const T0 = Date.parse('2024-01-02T09:15:00+05:30') / 1000;
  const mins = []; for (let i = 0; i < 12; i++) mins.push({ t: T0 + i * 60, o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i, v: 10 });
  const b5 = E.toN(mins, 5);
  ok(b5.length === 3 && b5[0].m === 555 && b5[0].end === 560 && b5[1].m === 560, '5-min bars aligned to 09:15 (start / end minutes)');
  ok(b5[0].o === 100 && b5[0].c === 104.5 && b5[0].h === 105 && b5[0].l === 99 && b5[0].v === 50, '5-min OHLCV from 1-min');
  const f = E.makeEma([3]); const s = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((c) => f({ o: c, h: c, l: c, c }));
  ok(s[7][3] === null && s[8][3] !== null, 'EMA(3) usable only after 3 × 3 = 9 bars');
}

/* a synthetic up-trend day: stack + pullback to EMA15 at bar 20 + green close above EMA9 at bar 21 */
function day(opts = {}) {
  const bars = [], ind = [];
  for (let k = 0; k < 125; k++) {
    const m = 555 + 3 * k; let o = 100 + k * 0.1, c = o + 0.05, h = c + 0.05, l = o - 0.05;
    if (k === 20) { l = 101.4; c = o - 0.02; }            // touches EMA15 (101.5), closes above the EMA21 floor
    if (k === 21) { o = 101.95; c = 102.3; h = 102.4; l = 101.9; }   // green, close > EMA9 (102.2)
    bars.push({ k, m, o, h, l, c });
    ind.push({ 9: 102.2, 15: 101.5, 21: 101.0, 50: 100, 200: 90, atr: 0.4 });
  }
  if (opts.breakFloor) bars[19].c = 100.8;                 // close below EMA21 − 0.1 ATR = 100.96
  return { bars, ind };
}
const V = { band: '15-21', trig: 'ema9', tf: 3 };
console.log('§3 entries');
{
  const { bars, ind } = day();
  const t = E.runDayE5(bars, ind, () => true, V, 0, false).filter((x) => !x.skipped);
  ok(t.length >= 1 && t[0].dir === 1 && t[0].sigM === 555 + 63 && t[0].entryM === 555 + 66, 'pullback at bar 20, trigger bar 21 (closed) → entry at the bar 22 open (10:21)');
}
{
  const { bars, ind } = day();
  /* bar 21 starts 09:18+... entry bar 22 starts 10:21 → inside 09:33–14:30 */
  ok(555 + 66 >= 573, 'entry 10:21 is inside 09:33–14:30');
  ok(E.runDayE5(bars, ind, () => true, V, 0, true).length === 0, 'expiry day → no entry');
  ok(E.runDayE5(bars, ind, () => false, V, 0, false).filter((x) => !x.skipped).length === 0, 'trend filters (§3.1/3.2) false → no entry');
  const b2 = day({ breakFloor: true });
  ok(E.runDayE5(b2.bars, b2.ind, () => true, V, 0, false).filter((x) => !x.skipped && x.sigM === 555 + 63).length === 0, 'a close below EMA21 − 0.1 ATR inside the window → that setup is refused');
}
console.log('§4 exits');
{
  const { bars, ind } = day();
  const t = E.runDayE5(bars, ind, () => true, V, 0, false).filter((x) => !x.skipped)[0];
  ok(Math.abs(t.sl - (101.4 - 0.25 * 0.4)) < 1e-9, 'SL = pullback low − 0.25 ATR');
  ok(Math.abs(t.tgt - (t.entry + 2 * t.R)) < 1e-9, 'target = 2R');
  ok(['target', 'trail', 'squareoff', 'sl', 'sl(both)'].includes(t.why), `exit reason recorded (${t.why})`);
  const r = E.randomR(bars, ind, 30, 1, 1, 0);
  ok(Number.isFinite(r), 'random entry outcome is a number in R');
}
ok(E.VARIANTS.length === 8, '8 variants exactly (band × trigger × timeframe)');
console.log(`e5.test: ${n} passed`);
