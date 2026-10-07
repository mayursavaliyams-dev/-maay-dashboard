'use strict';
/* @test:unit @test:integration @test:failure @test:performance — new module (29-09-2026): contract tests, no characterization (nothing prior to pin) */
/* ta.js (used by the option strategy) must equal ema-scanner/indicators.js number for number. */
const assert = require('assert');
const A = require('../ta.js'), B = require('../ema-scanner/indicators.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const bars = []; let p = 100;
for (let i = 0; i < 700; i++) { const o = p; p = Math.max(1, p + (rnd() - 0.5) * 3); const h = Math.max(o, p) + rnd(), l = Math.min(o, p) - rnd(); bars.push({ o, h, l, c: p, v: Math.round(rnd() * 1000) }); }
const closes = bars.map((b) => b.c);
const same = (x, y) => x.length === y.length && x.every((v, i) => (v === null && y[i] === null) || Math.abs(v - y[i]) < 1e-12);
for (const k of [9, 21, 50, 200]) ok(same(A.ema(closes, k), B.ema(closes, k)), `EMA${k} identical over 700 bars`);
const s1 = A.supertrend(bars, 10, 3), s2 = B.supertrend(bars, 10, 3);
ok(same(s1.line, s2.line) && s1.dir.every((d, i) => d === s2.dir[i]), 'Supertrend(10, 3) line and direction identical');
ok(same(A.atr(bars, 14), B.atr(bars, 14)), 'ATR(14) identical');
ok(same(A.dmi(bars, 14, 14).adx, B.dmi(bars, 14, 14).adx), 'ADX(14) identical');
ok(A.ema(closes.slice(0, 199), 200).every((v) => v === null), 'EMA200 with 199 bars is null (not a guess)');
console.log(`\n${n} assertions passed`);
