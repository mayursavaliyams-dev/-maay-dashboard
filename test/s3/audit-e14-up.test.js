'use strict';
/** @test:unit audit-e14-up mirror helpers: a reflected session must swap UP and DOWN checks (pure; no data, no network). */
const assert = require('assert');
const A = require('../../backtest-s3/audit-e14-up');
const R = require('../../early915/rules');
let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; };
const day = '2026-11-20';
const C = 100, piv = R.pivots(101, 98, C);
const prior = []; for (let i = 0; i < 40; i++) prior.push(99 + (i % 5) * 0.1);
// rvol baseline: 12 earlier days of 09:15-09:29 bars with small volume
const earlier = [];
for (let d = 0; d < 12; d++) { const iso = new Date(Date.parse('2026-10-01T00:00:00Z') + d * 86400e3).toISOString().slice(0, 10); for (let m = 9 * 60 + 15; m < 9 * 60 + 30; m++) earlier.push({ t: R.istMs(iso, m), o: 1, h: 1, l: 1, c: 1, v: 50 }); }
const rvol = R.rvolBaseline(earlier, day);
const lv = { prevClose: C, pivots: piv, rvol, prior5mCloses: prior };
// a clean UP session: opens at the low, climbs ~1.6 %
const bars = []; let p = 100.4;
for (let m = 9 * 60 + 15; m <= 9 * 60 + 29; m++) { const o = p, c = p + 0.08; bars.push({ t: R.istMs(day, m), o, h: c + 0.01, l: m === 9 * 60 + 15 ? o : o - 0.01, c, v: 400 }); p = c; }
const ev = R.evaluate(bars, lv);
const evM = R.evaluate(A.mirrorBars(bars, C), A.mirrorLevels(lv));
ok(ev.up.checks.A1 && ev.up.checks.A4, 'synthetic UP session passes A1 and A4 on the UP side');
ok(A.sideDiff(evM.down, ev.up).length === 0, 'mirror DOWN == original UP for A1-A7 and tabs: ' + A.sideDiff(evM.down, ev.up).join(','));
ok(A.sideDiff(evM.up, ev.down).length === 0, 'mirror UP == original DOWN');
ok(evM.down.candidate === ev.up.candidate, 'candidate flag swaps sides');
const lvM = A.mirrorLevels(lv);
ok(Math.abs(lvM.pivots.R1 - (2 * C - piv.S1)) < 1e-9 && Math.abs(lvM.pivots.S2 - (2 * C - piv.R2)) < 1e-9, 'pivots reflect R1<->S1, R2<->S2');
console.log(`audit-e14-up: ${n} checks pass`);
