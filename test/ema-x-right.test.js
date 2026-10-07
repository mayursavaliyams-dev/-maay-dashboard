'use strict';
/* @test:unit @test:regression — 02-10-2026: the RIGHT-signal rule and the alert outcome (ema-x-engine). */
/* The owner's chart: a premium flat near 45–48 for a long time, then EMA 9 crosses above EMA 21 at
   48.25 and the premium runs to 270. That cross must be RIGHT and end as SUCCESS; a cross in a
   choppy range must be WEAK; a cross after 14:45, a flat candle without volume and a paise
   premium must not alert. */
const assert = require('assert');
const X = require('../ema-x-engine.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

/* 5-min candles over past sessions (75 a day) then today's breakout */
function sessionBars(days, today, todayCloses) {
  const out = []; let k = 0;
  for (const d of days) for (let j = 0; j < 75; j++) {
    const c = 46.5 + Math.sin(k++ / 3) * 1.2;                 // the flat base, 45.3–47.7
    out.push({ t: at(d, 9, 15) + j * 300e3, o: c - 0.1, h: c + 0.3, l: c - 0.3, c, v: 500, day: d });
  }
  todayCloses.forEach(([o, c], j) => out.push({ t: at(today, 9, 15) + j * 300e3, o, h: Math.max(o, c) + 0.5, l: Math.min(o, c) - 0.5, c, v: 4000, day: today }));
  return out;
}
console.log('ema-x right signal\n');
const days = ['2026-09-23', '2026-09-24', '2026-09-25', '2026-09-28', '2026-09-29', '2026-09-30'];
const flat = Array.from({ length: 21 }, (_, j) => { const c = 46.5 + Math.sin((450 + j) / 3) * 1.2; return [c - 0.1, c]; });
const run = [[47, 58], [58, 75], [75, 96], [96, 120], [120, 150], [150, 185], [185, 230], [230, 272]];
const bars = sessionBars(days, '2026-10-01', flat.concat(run));
const { crosses, E } = X.findCrosses(bars, '9x21');
const cx = crosses.filter((c) => bars[c.i].day === '2026-10-01' && c.dir === 'BUY').find((c) => c.i >= 6 * 75 + 21);
ok(cx && cx.i === 6 * 75 + 21, `the breakout candle is the cross candle (EMA 9 ${cx && cx.cur.fast} > EMA 21 ${cx && cx.cur.slow}, before ${cx && cx.prev.fast} ≤ ${cx && cx.prev.slow})`);
const r = X.evaluateAt(bars, cx.i, '9x21', E), b = bars[cx.i];
ok(/^(FULL BULLISH|BULLISH)/.test(r.trend), `EMAs stacked at the cross: ${r.trend}`);
const rt = X.rightOf({ dir: 'BUY', trend: r.trend, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, candleEnd: b.t + 300e3 });
ok(rt.right && rt.failed.length === 0, 'the owner\'s chart cross is a RIGHT signal (trend, time, trade, premium all pass)');
let o = { result: 'RUNNING', dir: 'BUY', entry: b.c, maxPct: 0 };
for (let j = cx.i + 1; j < bars.length; j++) o = X.outcomeStep(o, bars[j], E[21][j], 10);
ok(o.result === 'SUCCESS' && o.candles === 1, `followed after the alert: ${o.result} on the next candle (+10% reached)`);

/* a cross inside a choppy range: EMAs not stacked → WEAK */
const chop = sessionBars(days, '2026-10-01', Array.from({ length: 40 }, (_, j) => { const c = 46.5 + Math.sin((450 + j) / 3) * 1.2; return [c - 0.1, c]; }));
const cc = X.findCrosses(chop, '9x21').crosses.filter((c) => chop[c.i].day === '2026-10-01' && c.dir === 'BUY');
const rc = cc.map((c) => { const rr = X.evaluateAt(chop, c.i, '9x21'); const x = chop[c.i]; return X.rightOf({ dir: 'BUY', trend: rr.trend, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v, candleEnd: x.t + 300e3 }); });
ok(cc.length >= 1 && rc.every((x) => !x.right && x.failed.includes('trend')), `${cc.length} cross(es) in a flat range: all WEAK (trend not stacked)`);

/* each other check on its own */
const base = { dir: 'BUY', trend: 'FULL BULLISH', o: 50, h: 56, l: 49, c: 55, v: 1000, candleEnd: at('2026-10-01', 11, 0) };
ok(X.rightOf(base).right, 'all checks true → RIGHT');
ok(X.rightOf({ ...base, candleEnd: at('2026-10-01', 14, 50) }).failed.join() === 'time', 'candle closing 14:50 (after 14:45) → not right: time');
ok(X.rightOf({ ...base, candleEnd: at('2026-10-01', 14, 45) }).right, 'candle closing exactly 14:45 → still right');
ok(X.rightOf({ ...base, o: 55, h: 55, l: 55, c: 55, v: null }).failed.join() === 'trade', 'flat candle without volume (holiday / no trade) → not right: trade');
ok(X.rightOf({ ...base, o: 55, h: 55, l: 55, c: 55, v: 300 }).right, 'flat candle WITH traded volume is a real candle → right');
ok(X.rightOf({ ...base, o: 1.5, h: 1.9, l: 1.4, c: 1.8 }).failed.join() === 'premium', 'premium ₹1.80 (< ₹2) → not right: premium');
ok(X.rightOf({ ...base, trend: 'PARTIAL BULLISH' }).failed.join() === 'trend' && X.rightOf({ ...base, trend: 'BULLISH (9>21>50)' }).right, 'PARTIAL BULLISH fails; BULLISH (9>21>50) passes');
ok(X.rightOf({ ...base, trend: 'INSUFFICIENT HISTORY' }).failed.join() === 'trend', 'unknown trend → not right (never guessed)');

/* outcome rules */
const s0 = { result: 'RUNNING', dir: 'BUY', entry: 100, maxPct: 0 };
ok(X.outcomeStep(s0, { t: 1, o: 100, h: 109, l: 99, c: 108 }, 95, 10).result === 'RUNNING', '+9% high, close above EMA 21 → RUNNING');
ok(X.outcomeStep(s0, { t: 1, o: 100, h: 110, l: 92, c: 93 }, 95, 10).result === 'SUCCESS', '+10% high in the candle → SUCCESS even if it closes lower');
const f = X.outcomeStep(s0, { t: 1, o: 100, h: 103, l: 90, c: 94 }, 95, 10);
ok(f.result === 'FAILED' && f.exitPct === -6, 'close below EMA 21 before +10% → FAILED, result −6%');
ok(X.outcomeStep({ ...s0, result: 'SUCCESS' }, { t: 2, h: 50, l: 40, c: 45 }, 95, 10).result === 'SUCCESS', 'a finished result never changes');

console.log(`\n${n} assertions passed`);
