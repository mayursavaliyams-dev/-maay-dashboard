'use strict';
/**
 * T183 — running-strikes.js (pure) for S2 T182 "RUNNING STRIKES". Run: node test/running-strikes-t183.test.js
 *
 * @test:unit
 *
 * Synthetic 1-min option bars only (no network, no disk). Pins: only CLOSED bars are read, untraded bars are
 * skipped, < MIN_BARS → skipped with a reason, the fixed RULE scores a clean up-run +10 / a down-run negative /
 * flat 0, flow labels, WIDE_SPREAD flag, sort by |runScore|, INFO_ONLY answer shape.
 */
const assert = require('assert');
const RS = require('../running-strikes.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const T0 = Date.parse('2026-10-13T09:15:00+05:30');
const bar = (i, c, v = 100, extra = {}) => ({ t: T0 + i * 60e3, state: 'FINAL', o: c, h: c * 1.01, l: c * 0.99, c, v, ...extra });
const series = (len, f, vol = () => 100) => Array.from({ length: len }, (_, i) => bar(i, f(i), vol(i)));
const nowAfter = (len) => T0 + len * 60e3 + 5e3;   // every bar closed

console.log('§1 metrics');
const upBars = series(40, (i) => 10 + i * 0.5, (i) => (i >= 35 ? 400 : 100));   // 10 → 29.5, volume burst last 5
const up = RS.metricsOf(upBars, { now: nowAfter(40), oiChg: 5000, spreadPct: 1 });
ok(up.ok && up.runScore === 10 && up.ema9Above21 === true && up.aboveVwap === true && up.r2_30m === 1 && up.flow === 'BUYING',
  `a clean rising premium with OI up and a volume burst scores +10 (points: ${up.points.map((p) => p.why).join(', ')})`);
ok(up.xFromDayLow === 2.98 && up.runningSinceMin === 39 && up.volX === 2.91 && up.candleCloseAt === new Date(T0 + 40 * 60e3).toISOString(),
  'xFromDayLow = last close ÷ day low, runningSinceMin from the low bar, volX = last-5 avg ÷ session avg, candleCloseAt = last closed bar end');

const down = RS.metricsOf(series(40, (i) => 30 - i * 0.5), { now: nowAfter(40), oiChg: 8000 });
ok(down.ok && down.runScore < 0 && down.flow === 'WRITING' && down.ema9Above21 === false && down.aboveVwap === false,
  `a falling premium with OI up is a negative run with flow WRITING (runScore ${down.runScore})`);

const flat = RS.metricsOf(series(40, () => 20), { now: nowAfter(40) });
ok(flat.ok && flat.runScore === 0 && flat.points.length === 0 && flat.runningSinceMin === null, 'a flat premium scores 0 (no direction, no points)');

console.log('§2 point-in-time + data gaps');
const forming = RS.metricsOf([...upBars, bar(40, 100, 99999)], { now: nowAfter(40), oiChg: 5000 });
ok(forming.ok && forming.barsUsed === 40 && forming.runScore === up.runScore, 'the forming minute (not closed yet) is never read, even an extreme one');
const gappy = RS.metricsOf([...series(9, (i) => 10 + i), { t: T0 + 9 * 60e3, state: 'NO_TRADE', untraded: true }], { now: nowAfter(10) });
ok(!gappy.ok && /9 traded closed 1-min bars \(< 10\)/.test(gappy.why), 'untraded bars do not count; fewer than 10 traded bars → no score, with the reason');
const noVol = RS.metricsOf(series(40, (i) => 10 + i * 0.5, () => null), { now: nowAfter(40) });
ok(noVol.ok && noVol.aboveVwap === null && noVol.volX === null && noVol.flow === null && noVol.runScore === 6,
  'no volume → VWAP and volX null (score 0 for those lines, never guessed); no OI → flow null; the rest still scores (6)');
const wide = RS.metricsOf(upBars, { now: nowAfter(40), spreadPct: 7.5 });
ok(wide.flags.join() === 'WIDE_SPREAD' && wide.runScore === up.runScore - 1, 'spread > 5 % is flagged WIDE_SPREAD (score unchanged by it; minus only the missing OI flow point)');
ok(RS.flowOf(2, -100) === 'COVERING' && RS.flowOf(-2, -100) === null && RS.flowOf(0, 100) === null, 'flow: price up + OI down = COVERING; price down + OI down = null (not an owner label); no move = null');

console.log('§3 answer shape');
const out = RS.build([
  { key: 'a', contractName: 'NIFTY 14 OCT 2026 CE 25000.00', securityId: 111, underlying: 'NIFTY', expiry: '2026-10-14', strike: 25000, optionType: 'CE', segment: 'INDEX', bars: series(40, () => 20), src: 'ws' },
  { key: 'b', contractName: 'ABC 27 OCT 2026 CE 100.00', securityId: 222, underlying: 'ABC', expiry: '2026-10-27', strike: 100, optionType: 'CE', segment: 'STOCK', bars: upBars, oiChg: 10, src: 'ws' },
  { key: 'c', contractName: 'ABC 27 OCT 2026 PE 100.00', bars: series(5, () => 3), src: 'sampled' },
], { now: nowAfter(40) });
ok(out.ok && out.info === 'INFO_ONLY' && /not backtested/.test(out.rule) && out.n === 2 && out.rows[0].contractName === 'ABC 27 OCT 2026 CE 100.00' && out.rows[0].runScore === 10 && out.rows[1].runScore === 0,
  'build: INFO_ONLY + the rule text, rows sorted by |runScore| (ABC CE +10 first, NIFTY flat 0 second)');
ok(out.skipped.length === 1 && out.skipped[0].key === 'c' && /< 10/.test(out.skipped[0].why), 'a contract with too few bars is listed in skipped[] with the reason, never as a 0 row');
const keys = 'contractName,securityId,underlying,expiry,strike,optionType,segment,runScore,points,runningSinceMin,xFromDayLow,r2_30m,ema9Above21,aboveVwap,flow,spreadPct,volX,flags,candleCloseAt,bars,barsUsed';
ok(Object.keys(out.rows[0]).join() === keys && out.rows[0].bars === 'ws' && out.rows[0].segment === 'STOCK', 'row fields = S2 T182 list (+ points, flags, barsUsed); bars = the source label');

console.log(`\nrunning-strikes-t183: ${n} passed`);
