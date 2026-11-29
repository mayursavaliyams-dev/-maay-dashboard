'use strict';
// @test:unit @test:regression @test:failure
/* test/chart-kit-screener.test.js — Pro Chart phase 10: the formula language (fields, functions, offsets, crosses,
   and/or/not, clear errors, no eval), EMA/RSI parity with the chart's indicator engine, candle patterns, zig-zag and
   chart patterns (double top, head & shoulders, ascending triangle). */
const assert = require('assert');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const P = require('../public/js/chart-kit/patterns.js');
global.ChartKitPat = P;
const F = require('../public/js/chart-kit/formula.js');
const IND = require('../public/js/chart-kit/indicators.js');

const bars = []; for (let i = 0; i < 60; i++) { const c = 100 + Math.sin(i / 5) * 5 + i * 0.2; bars.push({ o: c - 0.5, h: c + 1, l: c - 1, c, v: 1000 + i * 10 }); }
const run = (f, b) => { const x = F.compile(f); if (!x.ok) throw new Error(x.error); return x.run(b || bars); };

ok(run('close') === bars[59].c && run('close[1]') === bars[58].c, 'fields and [k] offsets');
ok(Math.abs(run('chg') - (bars[59].c / bars[58].c - 1) * 100) < 1e-9, 'chg = % vs previous close');
ok(run('close > 50 and volume > 1000') === 1 && run('not (close > 50)') === 0 && run('close < 50 or 1') === 1, 'and / or / not');
ok(run('2 + 3 * 4') === 14 && run('(2 + 3) * 4') === 20 && run('-close') === -bars[59].c, 'operator precedence and unary minus');
const data = { t: bars.map((_, i) => i), o: bars.map((b) => b.o), h: bars.map((b) => b.h), l: bars.map((b) => b.l), c: bars.map((b) => b.c), v: bars.map((b) => b.v), oi: null };
const emaRef = IND.compute('ema', data, { n: 20 }).ma, rsiRef = IND.compute('rsi', data, { n: 14 });
ok(Math.abs(run('ema(close,20)') - emaRef[59]) < 1e-9, 'ema() matches the chart\'s EMA exactly (SMA seed)');
const rk = Object.keys(rsiRef).find((k) => Array.isArray(rsiRef[k]));
ok(Math.abs(run('rsi(close,14)') - rsiRef[rk][59]) < 1e-6, 'rsi() matches the chart\'s RSI (RMA)');
ok(run('rsi(14)') === run('rsi(close,14)'), 'rsi(n) is rsi(close,n)');
ok(run('highest(high,10)') === Math.max(...bars.slice(50).map((b) => b.h)) && run('lowest(low,10)') === Math.min(...bars.slice(50).map((b) => b.l)), 'highest / lowest windows');
const xb = [{ o: 10, h: 10, l: 10, c: 10 }, { o: 10, h: 10, l: 10, c: 9 }, { o: 9, h: 12, l: 9, c: 12 }];
ok(run('crossup(close, 10)', xb) === 1 && run('crossdown(close, 10)', xb) === 0, 'crossup / crossdown on the last bar');
ok(run('close / 0', xb) === null, 'division by zero is unknown (null), not infinity');
const st = run('supertrend(10,3)');
ok(st === 1 || st === -1, 'supertrend() gives direction 1 / −1');

let e = F.compile('close > ema(close 20)'); ok(!e.ok && /,|\)/.test(e.error), 'a missing comma is reported: ' + e.error);
e = F.compile('foo(close)'); ok(!e.ok && /foo/.test(e.error), 'an unknown function is named in the error');
e = F.compile('process.exit()'); ok(!e.ok, 'no JavaScript gets through (no eval): ' + e.error);
e = F.compile('close >'); ok(!e.ok, 'an unfinished formula is an error');
let threw = false; try { run('sma(close, close)'); } catch (er) { threw = /length/.test(er.message); } ok(threw, 'a non-number length is refused at run time');

// candle patterns
const eng = [{ open: 105, high: 106, low: 99, close: 100 }, { open: 99, high: 108, low: 98, close: 107 }];
ok(P.CANDLE.bullengulf.fn(eng, 1) && !P.CANDLE.bearengulf.fn(eng, 1), 'bullish engulfing found; bearish not');
const down = []; for (let i = 0; i < 7; i++) down.push({ open: 120 - i * 2, high: 121 - i * 2, low: 117 - i * 2, close: 118 - i * 2 });
down.push({ open: 104, high: 104.3, low: 97, close: 104.2 });
ok(P.CANDLE.hammer.fn(down, 7), 'hammer after a fall (long lower shadow, small body at the top)');
ok(run('bullengulf', eng.map((b) => ({ o: b.open, h: b.high, l: b.low, c: b.close }))) === 1, 'patterns are names in the formula language');
ok(P.candles(eng).some((x) => x.id === 'bullengulf' && x.side === 1), 'candles() lists what each bar completes');

// chart patterns from a path through given points (linear between them)
const path = (pts) => { const out = []; for (let k = 1; k < pts.length; k++) { const [a, b] = [pts[k - 1], pts[k]]; for (let s = 0; s < 6; s++) { const p = a + (b - a) * s / 6; out.push({ open: p, high: p * 1.002, low: p * 0.998, close: p }); } } const l = pts[pts.length - 1]; out.push({ open: l, high: l * 1.002, low: l * 0.998, close: l }); return out; };
const dt = P.chart(path([100, 120, 108, 120.5, 104]), 4);
ok(dt.some((x) => x.id === 'doubletop' && x.confirmed), 'double top: two equal highs, close below the middle low = confirmed');
const hs = P.chart(path([100, 115, 106, 125, 106.5, 114.5, 100]), 4);
ok(hs.some((x) => x.id === 'hs'), 'head & shoulders: higher middle peak, shoulders about equal');
const at = P.chart(path([100, 120, 104, 120.2, 110, 116]), 4);
ok(at.some((x) => x.id === 'asctri'), 'ascending triangle: flat highs, rising lows');
console.log(`\n${n} assertions passed`);
