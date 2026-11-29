'use strict';
// @test:unit @test:regression
/* test/chart-kit-indicators.test.js — Pro Chart phase 2 indicator engine.
   PARITY: EMA, RSI, ATR, ADX/DMI, SuperTrend and session VWAP must equal ema-scanner/indicators.js (the bot's own numbers)
   on the same bars. Plus known-value checks for the rest. Synthetic bars, no network, no disk writes. */
const assert = require('assert');
const I = require('../public/js/chart-kit/indicators.js');
const B = require('../ema-scanner/indicators.js');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const close = (a, b, eps = 1e-9) => (a === null && b === null) || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)));
const same = (x, y) => x.length === y.length && x.every((v, i) => close(v, y[i]));

// 3 sessions of 75 five-minute bars, deterministic random walk with volume
let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const t = [], o = [], h = [], l = [], c = [], v = []; let p = 1000;
for (let d = 0; d < 3; d++) for (let k = 0; k < 75; k++) {
  const ts = Date.parse(`2026-11-2${4 + d}T09:15:00+05:30`) / 1000 + k * 300;
  const op = p, cl = op * (1 + (rnd() - 0.5) * 0.01); const hi = Math.max(op, cl) * (1 + rnd() * 0.003), lo = Math.min(op, cl) * (1 - rnd() * 0.003);
  t.push(ts); o.push(op); h.push(hi); l.push(lo); c.push(cl); v.push(Math.round(1000 + rnd() * 5000)); p = cl;
}
const data = { t, o, h, l, c, v };
const bars = t.map((ts, i) => ({ h: h[i], l: l[i], c: c[i], v: v[i], day: new Date((ts + 19800) * 1000).toISOString().slice(0, 10) }));

console.log('§1 parity with the bot (ema-scanner/indicators.js)');
ok(same(I.compute('ema', data, { n: 9 }).ma, B.ema(c, 9, 'sma')) && same(I.compute('ema', data, { n: 21 }).ma, B.ema(c, 21, 'sma')), 'EMA 9 and 21 = the bot\'s EMA (SMA seed)');
const ec = I.compute('emacross', data, {}); ok(same(ec.fast, B.ema(c, 9, 'sma')) && same(ec.slow, B.ema(c, 21, 'sma')), 'EMA 9/21 (bot) preset = the bot');
ok(same(I.compute('rsi', data, { n: 14 }).rsi, B.rsi(c, 14)), 'RSI 14 = the bot');
ok(same(I.compute('atr', data, { n: 14 }).atr, B.atr(bars, 14)), 'ATR 14 = the bot');
const dm = I.compute('adx', data, { di: 14, adx: 14 }), bd = B.dmi(bars, 14, 14);
ok(same(dm.adx, bd.adx) && same(dm.plus, bd.plusDI) && same(dm.minus, bd.minusDI), 'ADX / +DI / −DI = the bot');
const st = I._core.supertrend(data, 10, 2), bs = B.supertrend(bars, 10, 2);
ok(same(st.line, bs.line) && st.dir.every((d, i) => (d === null ? bs.dir[i] === null : (d === 1 ? 'UP' : 'DOWN') === bs.dir[i])), 'SuperTrend 10/2 line and direction = the bot');
const sv = I.compute('st', data, { n: 10, f: 2 });
ok(sv.up.every((x, i) => x === null || bs.dir[i] === 'UP') && sv.down.every((x, i) => x === null || bs.dir[i] === 'DOWN'), 'SuperTrend drawn green only in UP, red only in DOWN');
const vw = I.compute('vwap', data, { k: 1, src: 'hlc3' }), bv = B.vwapBands(bars, 1, 'hlc3');
ok(same(vw.vwap, bv.vwap) && same(vw.upper, bv.upper) && same(vw.lower, bv.lower), 'session VWAP ± 1σ = the bot (resets every session)');
ok(same(I.compute('chop', data, { n: 14 }).chop, B.chop(bars, 14)), 'Choppiness 14 = the bot');

console.log('§2 known values and honesty');
const flat = { t: [1, 2, 3, 4, 5], o: [1, 2, 3, 4, 5], h: [1, 2, 3, 4, 5], l: [1, 2, 3, 4, 5], c: [1, 2, 3, 4, 5], v: [1, 1, 1, 1, 1] };
ok(JSON.stringify(I.compute('sma', flat, { n: 3 }).ma) === '[null,null,2,3,4]', 'SMA 3 of 1..5 = [—, —, 2, 3, 4] (null, never 0, before it can be computed)');
ok(JSON.stringify(I.compute('wma', flat, { n: 3 }).ma.map((x) => x && Math.round(x * 1000) / 1000)) === '[null,null,2.333,3.333,4.333]', 'WMA 3 weights 1:2:3');
ok(close(I.compute('roc', flat, { n: 1 }).roc[4], 25), 'ROC(1) from 4 to 5 = 25 %');
const m = I.compute('macd', data, { f: 12, s: 26, sig: 9 });
ok(m.hist.every((x, i) => x === null || close(x, m.macd[i] - m.signal[i])), 'MACD histogram = MACD − signal');
const bb = I.compute('bb', data, { n: 20, k: 2 });
ok(bb.upper.every((x, i) => x === null || (x > bb.basis[i] && bb.lower[i] < bb.basis[i])), 'Bollinger: upper > basis > lower');
const ob = I.compute('obv', data, {}).obv; ok(ob[1] === (c[1] > c[0] ? v[1] : c[1] < c[0] ? -v[1] : 0), 'OBV adds volume on an up close, subtracts on a down close');
ok(I.compute('oi', data, {})._note === 'no open interest in these bars', 'OI on bars without OI says so — never a flat zero line');
ok(I.compute('oi', { ...data, oi: v.map((x) => x * 10) }, {}).oi[5] === v[5] * 10, 'OI on option bars is drawn as given');
const piv = I.compute('pivots', data, {});
ok(piv.p.slice(0, 75).every((x) => x === null) && piv.p[75] !== null, 'pivot points start on the 2nd session (from the previous day only — no look-ahead)');
// indicator on indicator: EMA of RSI
const r = I.compute('rsi', data, { n: 14 }).rsi;
ok(same(I.compute('ema', data, { n: 5 }, r).ma, B.ema(r, 5, 'sma')), 'indicator-on-indicator: EMA 5 of RSI 14 = EMA applied to the RSI series');
ok(I.LIST.length >= 50 && I.LIST.every((d) => d.outputs.length > 0 && d.group), `${I.LIST.length} indicators, each with outputs and a group`);
assert.throws(() => I.compute('nope', data, {}), /unknown indicator/); n++; console.log('  ✓ an unknown indicator id is refused');
const pr = I.params(I.LIST.find((d) => d.id === 'rsi'), { n: 100000, src: 'bogus' });
ok(pr.n === 500 && pr.src === 'close', 'inputs are clamped to their range and an unknown source falls back to close');
console.log(`\n${n} assertions passed`);
