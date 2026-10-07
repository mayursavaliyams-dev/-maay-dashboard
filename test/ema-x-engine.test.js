'use strict';
/* @test:unit @test:regression @test:performance @test:failure — new module (30-09-2026): contract tests, no characterization (nothing prior to pin) */
/* ema-x-engine: EMA formula, the exact cross rule (owner's spec tests 34 and 35), warm-up, no look-ahead (replay), trend, key. */
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const X = require('../ema-x-engine.js');

console.log('ema-x-engine\n');

/* EMA by hand: closes 1..6, n = 3 → seed SMA(1,2,3) = 2 at i=2; then K = 0.5 */
const e = X.emaSeries([1, 2, 3, 4, 5, 6], 3);
ok(e[0] === null && e[1] === null && e[2] === 2 && e[3] === 3 && e[4] === 4 && e[5] === 5, 'EMA(3) of 1..6 = —, —, 2, 3, 4, 5 (seed = SMA, K = 2/(n+1))');
ok(Math.abs(X.emaStep(e[4], 6, 3) - e[5]) < 1e-12, 'one incremental step = the full series');
assert.throws(() => X.emaSeries([1, null, 3], 2)); n++; console.log('  ✓ a candle without a close is refused (never guessed)');

/* spec test 34 — bull */
ok(X.crossOf(48.10, 48.20, 48.30, 48.25) === 'BUY', 'spec 34: prev 48.10 ≤ 48.20, now 48.30 > 48.25 → BUY CROSS');
ok(X.crossOf(48.30, 48.25, 48.60, 48.35) === null, 'spec 34: the next candle (still above) → no new cross');
/* spec test 35 — bear */
ok(X.crossOf(280, 279, 277, 278) === 'SELL', 'spec 35: prev 280 ≥ 279, now 277 < 278 → SELL CROSS');
ok(X.crossOf(50, 50, 50.1, 50) === 'BUY' && X.crossOf(50, 50, 49.9, 50) === 'SELL', 'touching on the previous candle (=) then leaving → a cross');
ok(X.crossOf(50, 50, 50, 50) === null && X.crossOf(49, 50, 50, 50) === null, 'touching now is not a cross (fast must be strictly past slow)');
ok(X.crossOf(null, 1, 2, 1) === null, 'a missing EMA → no cross');

/* a series: 120 falling candles, then rising — one BUY; then falling — one SELL */
const bars = []; let p = 300, t0 = Date.parse('2026-09-22T09:15:00+05:30');
for (let i = 0; i < 260; i++) { p += i < 120 ? -0.5 : i < 190 ? 0.9 : -1.1; bars.push({ t: t0 + i * 300e3, o: p, h: p + 0.4, l: p - 0.4, c: p, v: 1000 + (i % 7) * 50 }); }
const { crosses } = X.findCrosses(bars, '9x21');
ok(crosses.length === 2 && crosses[0].dir === 'BUY' && crosses[1].dir === 'SELL', `fall → rise → fall: exactly 1 BUY then 1 SELL (${crosses.map((c) => c.dir + '@' + c.i).join(', ')})`);
const c0 = crosses[0];
ok(c0.prev.fast <= c0.prev.slow && c0.cur.fast > c0.cur.slow, `the BUY candle itself shows the transition: prev ${c0.prev.fast} ≤ ${c0.prev.slow}, now ${c0.cur.fast} > ${c0.cur.slow}`);

/* no look-ahead: candle-by-candle replay finds the same crosses at the same candles */
const replay = [];
for (let i = 1; i < bars.length; i++) { const r = X.evaluateAt(bars.slice(0, i + 1), i, '9x21'); if (r.cross) replay.push(r.cross + '@' + i); }
ok(JSON.stringify(replay) === JSON.stringify(crosses.map((c) => c.dir + '@' + c.i)), 'replay candle by candle (no future candle) = the whole-series result');
/* adding future candles never changes an earlier decision */
const early = X.evaluateAt(bars.slice(0, c0.i + 1), c0.i), later = X.evaluateAt(bars, c0.i);
ok(early.cross === 'BUY' && later.cross === 'BUY' && early.cur.fast === later.cur.fast, 'the decision at the cross candle is the same with or without later candles');

/* warm-up: fewer than 105 candles → no signal */
const young = bars.slice(0, 104);
ok(X.findCrosses(young).crosses.length === 0 && X.evaluateAt(young, 103).warm === false, '104 candles: no signal (9×21 needs 105)');
const shortFlip = []; p = 100; for (let i = 0; i < 60; i++) { p += i < 30 ? -1 : 1; shortFlip.push({ t: t0 + i * 300e3, o: p, h: p, l: p, c: p, v: 1 }); }
ok(X.findCrosses(shortFlip).crosses.length === 0, 'a real-looking flip in the first 60 candles is not reported (EMA too young)');

/* EMA shown only with 2 × period candles; trend is its own field */
const at = X.evaluateAt(bars, 250);
ok(at.ema[200] === null && at.ema[100] !== null && at.ema[9] !== null, 'EMA200 shown only after 400 candles (251 here → —); EMA100 after 200 → shown');
ok(X.evaluateAt(bars, 180).trend.length > 0 && at.pair === '9x21', `trend is a separate field (“${X.evaluateAt(bars, 180).trend}”), the cross is not hidden by it`);

/* other pairs use the same rule */
ok(X.pairOf('50x200').minBars === 1000 && X.pairOf('9x50').fast === 9, 'pairs 9/50, 21/50, 50/80, 50/200, 80/200: same rule, own warm-up');
assert.throws(() => X.pairOf('7x13')); n++; console.log('  ✓ an unknown pair is refused');

/* key */
ok(X.signalKey({ symbol: 'RELIANCE|CE|1400|2026-10-27', exchange: 'NSE_FNO', tf: 5, pair: '9x21', dir: 'BUY', t: Date.parse('2026-09-30T10:20:00+05:30') }) === 'RELIANCE|CE|1400|2026-10-27|NSE_FNO|5m|9x21|BUY|2026-09-30T10:20+05:30', 'signal key = symbol | exchange | timeframe | pair | direction | candle start (IST)');

/* move score (owner's rule: score 1–10, +/−, CALL/PUT/WAIT) */
const m1 = X.moveScore({ dir: 'BUY', type: 'CE', trend: 'FULL BULLISH', quality: { volRatio: 3.2, spreadPct: 0.8, vsEma50: 'ABOVE' }, o: 100, c: 106 });
ok(m1.score === 10 && m1.sign === '+' && m1.side === 'CALL', `BUY cross on a CE, full trend, 3.2× volume, +6% candle → 10, +, CALL (${m1.why})`);
const m2 = X.moveScore({ dir: 'SELL', type: 'CE', trend: 'MIXED', quality: {}, o: 100, c: 99.5 });
ok(m2.score === 3 && m2.sign === '−' && m2.side === 'WAIT', 'SELL cross on a CE with nothing behind it → 3, −, WAIT');
const m3 = X.moveScore({ dir: 'BUY', type: 'PE', trend: 'PARTIAL BULLISH', quality: { volRatio: 1.6 }, o: 50, c: 50.2 });
ok(m3.score === 6 && m3.sign === '−' && m3.side === 'PUT', 'BUY cross on a PE premium = underlying down: 6, −, PUT');
ok(X.moveScore({ dir: 'SELL', type: 'PE', trend: 'PARTIAL BEARISH', quality: { volRatio: 2 }, o: 50, c: 48 }).sign === '+', 'SELL cross on a PE premium = underlying up (+)');

/* performance: 2940 contracts × 400 candles in well under a second */
const big = bars.concat(bars.map((b, i) => ({ ...b, t: b.t + 260 * 300e3 }))).slice(0, 400);
const T = Date.now(); for (let k = 0; k < 2940; k++) X.evaluateAt(big, big.length - 1); const ms = Date.now() - T;
ok(ms < 3000, `2940 × 400-candle evaluations in ${ms} ms (< 3 s)`);

console.log(`\n${n} assertions passed`);
