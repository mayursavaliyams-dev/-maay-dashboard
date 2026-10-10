'use strict';
/**
 * PHASE 4 real-premium backtest — the trade simulator (bt-phase4-sim.js) and the harness's pure pieces
 * (bt-phase4.js: B0 seeding, no look-ahead helpers).
 *
 * @test:unit @test:regression @test:failure
 *
 * Offline: synthetic candles only. The backtest itself is not run here (it reads bt-data/phase4/cache).
 */
const assert = require('assert');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const near = (a, b, m, tol = 1e-6) => { n++; assert.ok(Math.abs(a - b) <= tol, `${m} (got ${a}, want ${b})`); console.log(`  ✓ ${m}`); };
const S = require('../bt-phase4-sim.js');
const H = require('../bt-phase4.js');
const CH = require('../charges.js');

const IST = 5.5 * 3600e3;
const DAY = '2026-06-15';
const at = (hm) => Date.parse(DAY + 'T00:00:00Z') - IST + (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))) * 60e3;
const mins = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
/** 5-min bars from 'from' with [o,h,l,c] tuples */
const bars = (from, list) => list.map((x, i) => ({ t: at(from) + i * 300e3, m: mins(from) + 5 * i, o: x[0], h: x[1], l: x[2], c: x[3] }));
const CFG = { slPct: 30, targetPct: 60, partialPct: 40, partialQtyPct: 50, squareOffMin: mins('15:15'), tfMin: 5 };
const base = { ref: 100, half: 0, tick: 0.05, slipTicks: 0, lot: 50, capital: 25000, cfg: CFG, entryMs: at('10:00') };

console.log('\nfills, ticks and lots');
{
  eq(S.buyFill(100, 0.005, 0.05, 2), 100.6, 'buy = ref × (1 + half) + 2 ticks = 100.5 + 0.10 → 100.60');
  eq(S.buyFill(10.01, 0, 0.05, 0), 10.05, 'buy rounds UP to the tick');
  eq(S.sellFill(100, 0.005, 0.05, 2), 99.4, 'sell = ref × (1 − half) − 2 ticks = 99.5 − 0.10 → 99.40');
  eq(S.sellFill(10.04, 0, 0.05, 0), 10, 'sell rounds DOWN to the tick');
  eq(S.sellFill(0.05, 0.1, 0.05, 2), 0, 'a sell is never below 0');
  eq(S.buyFill(null, 0, 0.05, 2), null, 'no reference price → null, never 0');
  eq(S.lotsFor(25000, 100, 50), 5, 'lots = floor(25000 / (100 × 50)) = 5');
  eq(S.lotsFor(25000, 600, 50), 0, '1 lot dearer than the capital → 0 lots');
  eq(S.lotsFor(25000, 100, null), null, 'lot unknown → null');
}

console.log('\n0-lot trades are skipped and counted, never sized up');
{
  const r = S.simulate({ ...base, ref: 600, path: bars('10:00', [[600, 610, 590, 600]]) });
  ok(/0-lot/.test(r.skipped), 'skipped with the 0-lot reason');
  eq(r.lots, 0, 'lots reported as 0');
  eq(r.netRs, null, 'no P&L for a skipped trade');
}

console.log('\nSL first when SL and target are inside the same candle (owner rule)');
{
  const r = S.simulate({ ...base, path: bars('10:00', [[100, 170, 65, 120], [120, 130, 110, 125]]) });
  eq(r.exitWhy, 'SL', 'exit = SL although the high reached +70 %');
  eq(r.legs.length, 1, 'one leg, no partial');
  eq(r.legs[0].ref, 70, 'SL fills at the −30 % level');
  ok(r.R < -0.99 && r.R > -1.2, `R ≈ −1 after costs (${r.R.toFixed(3)})`);
}
{
  const r = S.simulate({ ...base, path: bars('10:00', [[60, 62, 55, 58]]) });
  eq(r.exitWhy, 'SL (gap through)', 'a candle that opens below the SL exits at its open');
  eq(r.legs[0].ref, 60, 'gap fill = the open (60), worse than the level (70)');
}

console.log('\npartial booking, target, trail');
{
  /* 5 lots: +40 % touched in candle 1 → 2 lots booked at 140; candle 2 reaches +60 % → 3 lots at 160 */
  const r = S.simulate({ ...base, path: bars('10:00', [[100, 141, 99, 138], [138, 161, 137, 150]]) });
  eq(r.legs.map((l) => [l.lots, l.ref, l.why]), [[2, 140, 'partial +40%'], [3, 160, 'target +60%']], 'floor(5 × 50 %) = 2 lots at +40 %, the other 3 at +60 %');
  eq(r.exitWhy, 'target', 'exit why = target');
  const gross = (140 - 100) * 100 + (160 - 100) * 150;
  near(r.grossRs, gross, 'gross ₹ = 40×100 + 60×150');
  const ch = CH.roundTripCharges(100, 140, 100).total + CH.roundTripCharges(100, 160, 150).total - 20 * 1.18;
  near(r.chargesRs, ch, 'charges = two charges.js legs minus one duplicate buy brokerage (+GST)', 1e-6);
}
{
  /* partial then the trail closes the rest at the candle close; trail is NOT consulted before the partial */
  let asked = [];
  const trail = (b, i) => { asked.push(i); return i >= 1; };
  const r = S.simulate({ ...base, trail, path: bars('10:00', [[100, 110, 95, 105], [105, 145, 104, 130], [130, 132, 120, 121]]) });
  eq(asked, [1], 'trail asked only from the candle where the partial happened');
  eq(r.legs.map((l) => [l.lots, l.ref, l.why]), [[2, 140, 'partial +40%'], [3, 130, 'trail']], 'trail exit at that candle\'s close');
}
{
  /* a single lot is never split: +40 % only arms the trail */
  const r = S.simulate({ ...base, lot: 200, ref: 100, path: bars('10:00', [[100, 141, 99, 139], [139, 139, 120, 125]]), trail: () => true });
  eq(r.lots, 1, '1 lot (25000 / 20000)');
  ok(r.armed, 'armed at +40 % without a booking');
  eq(r.legs.map((l) => [l.lots, l.why]), [[1, 'trail']], 'the whole lot leaves on the trail');
}
{
  const r = S.simulate({ ...base, path: bars('15:00', [[100, 105, 95, 101], [101, 103, 99, 102], [102, 104, 100, 103], [103, 110, 100, 108]]) });
  eq(r.exitWhy, 'square-off', 'square-off when nothing else hits');
  eq(r.legs[0].ref, 103, 'square-off = close of the candle ending 15:15 (15:10-15:15); the 15:15-15:20 candle is never used');
}

console.log('\nmax multiple and minutes to 2X / 5X (from the fill, to the candle END)');
{
  const r = S.simulate({ ...base, ref: 10, entryMs: at('10:00'), path: bars('10:00', [[10, 12, 9, 11], [11, 21, 11, 20], [20, 52, 20, 50], [50, 50, 40, 45]]) });
  eq(r.min2x, 10, '2X reached in the candle 10:05-10:10 → 10 minutes');
  eq(r.min5x, 15, '5X reached in the candle 10:10-10:15 → 15 minutes');
  near(r.maxMult, 5.2, 'max multiple 52 / 10 = 5.2');
  eq(r.exitWhy, 'target', 'the trade itself still follows the exit plan (target +60 %)');
}

console.log('\nno look-ahead: the harness hands the simulator only candles AFTER the signal candle');
{
  const legBars = bars('09:15', Array.from({ length: 20 }, (_, i) => [100 + i, 101 + i, 99 + i, 100 + i]));
  const sig = legBars[5];
  const p = H.pathAfter(legBars, sig.t);
  ok(p.length === 14 && p.every((b) => b.t > sig.t), 'pathAfter returns only later candles');
  eq(H.barEndingAt(legBars, sig.t + 300e3).t, sig.t, 'barEndingAt finds the CLOSED candle that ends at the decision time');
  eq(H.barEndingAt(legBars, sig.t + 200e3), null, 'a candle still forming at the decision time is not returned');
}

console.log('\nB0 seeding: same entry times, seeded random side, reproducible');
{
  const a = H.b0Sides('F1|RELIANCE|2026-06-15|10:05', 20), b = H.b0Sides('F1|RELIANCE|2026-06-15|10:05', 20), c = H.b0Sides('F1|RELIANCE|2026-06-15|10:10', 20);
  eq(a, b, 'the same key gives the same 20 sides');
  ok(JSON.stringify(a) !== JSON.stringify(c), 'another entry time gives another draw');
  ok(a.every((s) => s === 'CE' || s === 'PE'), 'sides are CE / PE');
  const many = []; for (let i = 0; i < 400; i++) many.push(...H.b0Sides(`k${i}`, 20));
  const ce = many.filter((s) => s === 'CE').length / many.length;
  ok(ce > 0.47 && ce < 0.53, `coin is fair over 8,000 draws (${(ce * 100).toFixed(1)} % CE)`);
}

console.log('\nstatistics');
{
  const w = S.wilson(58, 100);
  ok(Math.abs(w.lo - 48.2) < 0.2 && Math.abs(w.hi - 67.2) < 0.2, `Wilson 58/100 → ${w.lo.toFixed(1)}-${w.hi.toFixed(1)}`);
  eq(S.wilson(0, 0).pct, null, 'n = 0 → null');
  near(S.profitFactor([100, -50, 50, -25]), 2, 'PF = 150 / 75');
  eq(S.profitFactor([10, 20]), null, 'no losing trade → PF null (not infinity)');
  eq(S.drawdown([100, -50, -80, 30, -10]), { total: -10, maxDD: 130, longestLosing: 2 }, 'max DD and longest losing streak');
  eq(H.decide({ n: 40, pf: 1.5, exp: 100, days: 35 }, { pf: 1.1, exp: 20 }).decision, 'PAPER ON', 'PF ≥ 1.3, n ≥ 30, beats B0 → PAPER ON');
  eq(H.decide({ n: 29, pf: 2, exp: 100, days: 29 }, { pf: 1, exp: 0 }).decision, 'INFO ONLY', 'n < 30 → INFO ONLY');
  eq(H.decide({ n: 40, pf: 1.4, exp: 100, days: 35 }, { pf: 1.5, exp: 120 }).decision, 'INFO ONLY', 'does not beat B0 → INFO ONLY');
  eq(H.decide({ n: 400, pf: 1.4, exp: 100, days: 12 }, { pf: 1.0, exp: 0 }).decision, 'INFO ONLY', 'fewer than 30 underlying-days (pre-registered) → INFO ONLY');
}

console.log(`\nphase4-sim: ${n} assertions passed`);
