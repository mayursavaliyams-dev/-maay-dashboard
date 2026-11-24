'use strict';
/** @test:unit E14 EARLY 9:15 backtest helpers (pure; no data, no network). */
const assert = require('assert');
const E = require('../../backtest-s3/e14-run');
const R = require('../../early915/rules');
let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; };
const day = '2026-11-20', t = (hhmm) => R.istMs(day, +hhmm.slice(0, 2) * 60 + +hhmm.slice(3));
const bar = (hhmm, o, h, l, c) => ({ t: t(hhmm), o, h, l, c, v: 100 });
const flat = []; for (let m = 9 * 60 + 15; m < 15 * 60 + 30; m++) flat.push({ t: R.istMs(day, m), o: 100, h: 100.2, l: 99.8, c: 100, v: 100 });
// time exit, UP, flat price: net = -cost
let r = E.simTrade(flat, 'UP', t('09:31'), 2, t('15:15'));
ok(r.how === 'TIME' && r.entry === 100 && r.exit === 100 && Math.abs(r.net + E.FROZEN.costPct) < 1e-9, 'flat time exit costs 0.06%');
// stop = 0.5 x ATR: ATR 2 -> 1.0 below entry for UP
const dip = flat.map((b) => (b.t === t('10:00') ? { ...b, l: 98.9 } : b));
r = E.simTrade(dip, 'UP', t('09:31'), 2, t('15:15'));
ok(r.how === 'STOP' && r.exit === 99 && Math.abs(r.R - (-1 - E.FROZEN.costPct) / 1) < 0.1, 'UP stop fills at stop price, R about -1');
// gap through the stop exits at the (worse) open
const gap = flat.map((b) => (b.t === t('10:00') ? { ...b, o: 97, h: 97.5, l: 96.5, c: 97 } : b));
ok(E.simTrade(gap, 'UP', t('09:31'), 2, t('15:15')).exit === 97, 'gap through stop exits at the open');
// DOWN mirror
const spike = flat.map((b) => (b.t === t('10:00') ? { ...b, h: 101.1 } : b));
r = E.simTrade(spike, 'DOWN', t('09:31'), 2, t('15:15'));
ok(r.how === 'STOP' && r.exit === 101, 'DOWN stop mirrors');
ok(E.simTrade(flat, 'UP', t('09:31') + 1, 2, t('15:15')) === null && E.simTrade(flat, 'UP', t('09:31'), null, t('15:15')) === null, 'missing entry bar / ATR -> no trade (skipped, not invented)');
// stats / PF / months
const tr = [{ net: 2, R: 1, optPct: 1, day: '2026-06-01' }, { net: -1, R: -1, optPct: -1, day: '2026-06-02' }, { net: 1, R: 1, optPct: 1, day: '2026-07-01' }];
const s = E.stats(tr); ok(s.n === 3 && Math.abs(s.pf - 3) < 1e-9 && Math.abs(s.win - 200 / 3) < 1e-9 && s.monthsPos === 1, 'PF 3, win 66.7%, all months positive');
ok(E.pf([1, 2]) === Infinity && E.pf([]) === null, 'PF no-loss / empty');
// dropped-check candidacy
const side = (checks, tabCount) => ({ side: 'UP', checks, tabCount, candidate: false });
const allT = { A1: true, A2: true, A3: true, A4: true, A5: true, A6: true, A7: true };
ok(E.candSide({ up: side({ ...allT, A5: false }, 2), down: side({ ...allT, A1: false }, 0) }, 'A5'), 'drop A5: candidate without RVOL check');
ok(E.candSide({ up: side({ ...allT, A5: false }, 2), down: side({ ...allT, A1: false }, 0) }, null) === null, 'no drop: A5 false -> not a candidate');
ok(E.candSide({ up: side({ ...allT, A7: false }, 1), down: side(allT, 0) }, 'A7') === null, 'tabs rule (>=2) still applies when a check is dropped');
// deterministic seeded random
const a = E.mulberry32(1409), b = E.mulberry32(1409); ok(a() === b() && a() === b(), 'seeded random reproducible');
console.log(`e14: ${n} checks PASS`);
