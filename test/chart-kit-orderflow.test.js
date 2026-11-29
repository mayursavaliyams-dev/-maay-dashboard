'use strict';
// @test:unit @test:regression
/* test/chart-kit-orderflow.test.js — Pro Chart phase 7: footprint side rules (quote, else tick, else unknown), delta /
   CVD / POC per bar, the session profile; and the page helpers volume profile, value area and TPO letters. */
const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const OF = require('../chart-kit/orderflow');

// 2026-11-27 09:15:00 IST = 1795753800 s
const T = 1795753800000;
// [tMs, p, q, cumVol, bid, ask]
const ticks = [
  [T, 100, 1, 1000, null, null],           // first packet: baseline (no volume difference yet)
  [T + 1000, 100.2, 1, 1010, 100.1, 100.2], // at ask → BUY 10 (quote rule)
  [T + 2000, 100.1, 1, 1015, 100.1, 100.2], // at bid → SELL 5 (quote rule)
  [T + 3000, 100.3, 1, 1035, null, null],   // no quote, up → BUY 20 (tick rule)
  [T + 4000, 100.3, 1, 1040, null, null],   // equal → previous side BUY 5 (tick rule)
  [T + 5000, 100.15, 1, 1042, 100.1, 100.2],// inside the spread, down vs prev → SELL 2 (tick rule)
  [T + 300000, 101, 1, 1100, 100.9, 101],   // next 5m bar: at ask → BUY 58
  [T + 301000, 101, 1, 900, 100.9, 101],    // cumulative reset → no volume, never negative
];
const fp = OF.footprint(ticks, 5, 0.1);
ok(fp.bars.length === 2 && fp.bars[0].t === 1795753800 && fp.bars[1].t === 1795753800 + 300, 'two 5-minute bars anchored at 09:15 IST');
const b0 = fp.bars[0];
ok(b0.buy === 35 && b0.sell === 7, 'bar 1: buy 10+20+5 = 35, sell 5+2 = 7');
ok(fp.rules.quote === 15 + 58 && fp.rules.tick === 27, 'volume classed by quote rule 73, by tick rule 27');
ok(b0.delta === 28 && fp.bars[1].cvd === 28 + 58, 'delta and cumulative delta');
ok(b0.levels[0][0] === 100.3 && b0.levels[0][1] === 25 && b0.poc === 100.3, 'price rows high→low; 100.3 has buy 25 and is the POC');
ok(fp.bars[1].levels.length === 1 && fp.bars[1].sell === 0, 'a cumulative-volume reset adds nothing');
ok(OF.stepFor(1388) === 1 && OF.stepFor(120) === 0.1 && OF.stepFor(25000) === 25, 'readable footprint step ≈ 0.05 % of price');
const pr = OF.profile(ticks, 0.1);
ok(pr.reduce((a, x) => a + x[1], 0) === 100, 'session profile holds all traded volume (100)');
const fp0 = OF.footprint([[T, 50, 1, 10, null, null], [T + 1000, 50, 1, 20, null, null]], 1, 0.05);
ok(fp0.rules.unknown === 10 && fp0.bars[0].unknown === 10, 'no quote and no earlier price move → UNKNOWN side (not guessed)');

// page helpers
const ctx = { window: {}, Math, JSON, document: { documentElement: {} }, getComputedStyle: () => ({ getPropertyValue: () => '' }) };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'chart-kit', 'orderflow.js'), 'utf8'), ctx);
const F = ctx.window.ChartKitFlow;
const bars = [{ time: 1, low: 100, high: 110 }, { time: 2, low: 100, high: 101 }, { time: 3, low: 109, high: 110 }];
const vol = { 1: 100, 2: 1000, 3: 50 };
const P = F.volumeProfile(bars, (t) => vol[t], 10);
ok(P && P.total === 1150 && P.poc === 0, 'volume profile: the heavy bar at 100–101 makes the lowest bin the POC');
ok(Math.abs(P.bins.reduce((a, x) => a + x, 0) - 1150) < 1e-9, '…and every unit of volume lands in a bin');
const va = F.valueArea([1, 2, 10, 3, 1], 0.7);
ok(va.poc === 2 && va.lo === 2 && va.hi === 3, 'value area grows from the POC to the bigger neighbour (3 over 2) until 70 %');
const day = []; for (let i = 0; i < 12; i++) day.push({ time: 1000 + i * 300, low: 100 + i, high: 101 + i });  // 12 × 5m = 2 periods
const TP = F.tpo(day, 1800, 12);
ok(TP.cells[0].indexOf('A') === 0 && TP.cells[11].indexOf('B') >= 0 && TP.cells[11].indexOf('A') < 0, 'TPO: period A marks the low rows, B the high rows');
console.log(`\n${n} assertions passed`);
