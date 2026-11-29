'use strict';
// @test:unit @test:regression
/* test/chart-kit-replay.test.js — Pro Chart phase 6 Bar Replay with a fake kit (no browser): the chart holds only the
   past (no look-ahead), step / back / end, intra-bar minute replay, live held off, paper buy/sell P&L, stop restores. */
const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const ctx = { window: {}, Math, JSON, setInterval, clearInterval };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'chart-kit', 'replay.js'), 'utf8'), ctx);
const RP = ctx.window.ChartKitReplay;
// 15-minute bars at 900 s steps; bucketOf maps a minute to its 15m bucket
ctx.window.ChartKit = { bucketOf: (t, tf) => Math.floor(t / (tf * 60)) * tf * 60 };

const full = []; for (let i = 0; i < 10; i++) full.push({ time: 9000 + i * 900, open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i });
const vol = full.map((b) => ({ time: b.time, value: 1000 }));
let repaints = 0, cmpVis = null;
const kit = { state: { data: full.slice(), vol: vol.slice(), tf: 15 }, repaint: () => { repaints++; }, setComparesVisible: (v) => { cmpVis = v; } };
const states = [];
const rp = RP.attach(kit, { onState: (s) => states.push(s) });

ok(rp.start(9000 + 3 * 900), 'replay starts at a chosen bar time');
ok(kit.state.data.length === 4 && kit.state.data[3].time === 9000 + 2700, 'NO LOOK-AHEAD: the chart holds bars 0..3 only');
ok(kit.state.vol.every((v) => v.time <= 9000 + 2700), '…and the volume pane too');
ok(kit.state.hold === true && cmpVis === false, 'live ticks / refresh are held off and compare lines hidden');
rp.step(); ok(kit.state.data.length === 5, 'step adds the next bar');
rp.back(2); ok(kit.state.data.length === 4, 'back never goes before the start bar');
rp.step(100); ok(kit.state.data.length === 10 && rp.state().end, 'a long step stops at the last loaded bar');

// paper trades
rp.back(9); // start frame: 4 bars, close 104
rp.buy(); rp.step(2); rp.sell();           // long 104 → 106 = +2
rp.sell(); rp.step(1); rp.buy();           // short 106 → 107 = −1
let S = rp.summary();
ok(S.trades === 2 && S.wins === 1 && Math.abs(S.points - 1) < 1e-9, 'paper: long +2, short −1 → 2 trades, 1 win, +1 point');
ok(S.rupees === null, 'no lot known → no rupee P&L is invented');
rp.buy(); rp.step(1);
ok(rp.summary().open && rp.summary().open.side === 'LONG' && rp.summary().open.pts === 1, 'an open position shows its running points');
rp.stop();
ok(kit.state.data.length === 10 && kit.state.hold === false && cmpVis === true, 'stop restores every bar, live and compare lines');
ok(states[states.length - 1].on === false && states[states.length - 1].summary.trades === 3, 'stop closes the open position and reports the summary');

// intra-bar: minutes inside the 15m bars
const minutes = []; for (let t = 9000 + 2 * 900; t < 9000 + 4 * 900; t += 60) minutes.push({ time: t, open: 200, high: 200 + (t % 900) / 60, low: 199, close: 200 + (t % 900) / 60, v: 10 });
kit.state.data = full.slice(); kit.state.vol = vol.slice();
rp.start(9000 + 2 * 900, { minutes, lot: 50 });
ok(rp.state().unit === '1m' && rp.state().n === 30, 'minute unit: 30 frames for two 15m bars');
ok(kit.state.data.length === 3 && kit.state.data[2].close === 200 && kit.state.data[2].high === 200, 'frame 0: the start bar is only its first minute (no high from later minutes)');
rp.step(5);
ok(kit.state.data[2].high === 205 && kit.state.vol[kit.state.vol.length - 1].value === 60, 'after 5 more minutes the forming bar has their high and volume');
rp.buy(); rp.step(1); rp.flat();
ok(rp.summary().rupees === 50, 'with lot 50: +1 point = ₹50');
rp.stop();
console.log(`\n${n} assertions passed`);
