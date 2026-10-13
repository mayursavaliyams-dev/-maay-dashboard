'use strict';
/**
 * T170 — characterization FIRST (2026-10-13, market hours, no live code changed). Design: docs/250.
 * Run: node test/ws-hole-t170.test.js
 *
 * @test:characterization @test:regression @test:unit @test:boundary
 *
 * Measured 10-13: a ~4 s Dhan WebSocket reconnect at 10:33 (tick-archive gaps 3.8 s + 4.5 s, ws lastBreak 10:33:06
 * "feed not live") made the 10:30–10:35 bar UNCOVERED for every stock → REST door → 4 stock alerts 96–337 s late.
 * Pinned here on the real CandleBuilder: a 4-second break inside ONE minute, after which the cumulative volume shows
 * that NO trade was missed, still leaves the whole 5-min bar UNCOVERED. docs/250 option B bridges exactly this case.
 * §1 must survive the fix; §2 pins today (the fix flips it).
 */
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const DAY = '2026-10-13';
const T = (h, m, s = 0, ms = 0) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}+05:30`);
let clock = T(10, 0); const realNow = Date.now; Date.now = () => clock;
const C = require('../ema-scanner/candles.js');
const SCFG = require('../ema-scanner/config.js').load();

/* one stock trading every 10 s from 10:29:50; cum volume +100 per trade */
function feed(B) {
  let cum = 10000, px = 500;
  B.wsTick({ exch: T(10, 29, 50), recv: T(10, 29, 50, 200), ltp: px, cum });          // baseline
  for (let t = T(10, 30, 0); t <= T(10, 35, 10); t += 10e3) {
    cum += 100; px += 0.05;
    B.wsTick({ exch: t, recv: t + 200, ltp: Math.round(px * 100) / 100, cum });
  }
}

console.log('§1 must survive T170');
{
  const B = new C.CandleBuilder(SCFG, 'SIEMENS');
  feed(B);
  const f = B.wsFinal(5, T(10, 30), T(10, 35, 5), { feedAt: T(10, 35, 4) });
  ok(f.state === 'FINAL' && f.bar.src === 'ws' && f.bar.v === 3000, `no break → the 10:30–10:35 bar is FINAL from the WebSocket at close + grace (v ${f.bar && f.bar.v})`);
}
{
  const B = new C.CandleBuilder(SCFG, 'JSWSTEEL');
  feed(B);
  B.wsBreak(T(10, 31, 30), 'feed not live');                                             // a long hole: 10:31:30 → 10:33:20
  const r = B.wsTick({ exch: T(10, 33, 20), recv: T(10, 33, 20, 200), ltp: 501, cum: 99999 });
  ok(r === 'baseline', 'after a break the first packet is a new baseline, never a trade (no invented volume)');
  ok(B.wsFinal(5, T(10, 30), T(10, 35, 5), { feedAt: T(10, 35, 4) }).state === 'UNCOVERED', 'a ~2-minute hole across minute boundaries stays UNCOVERED → REST door (docs/250 keeps this)');
}

console.log('§2 today (T170 flips this)');
{
  const B = new C.CandleBuilder(SCFG, 'ADANIGREEN');
  // 10:33:01 → 10:33:05 hole: the 10:33:00 trade is seen, then the socket drops for 4 s; the next packet at 10:33:10
  let cum = 10000, px = 500;
  B.wsTick({ exch: T(10, 29, 50), recv: T(10, 29, 50, 200), ltp: px, cum });
  for (let t = T(10, 30, 0); t <= T(10, 33, 0); t += 10e3) { cum += 100; px += 0.05; B.wsTick({ exch: t, recv: t + 200, ltp: Math.round(px * 100) / 100, cum }); }
  const cumBefore = cum;
  B.wsBreak(T(10, 33, 1), 'feed closed');
  const first = B.wsTick({ exch: T(10, 33, 0), recv: T(10, 33, 5), ltp: Math.round(px * 100) / 100, cum });   // reconnect snapshot: same last trade, same cum
  for (let t = T(10, 33, 10); t <= T(10, 35, 10); t += 10e3) { cum += 100; px += 0.05; B.wsTick({ exch: t, recv: t + 200, ltp: Math.round(px * 100) / 100, cum }); }
  ok(first === 'baseline' && cumBefore === 10000 + 19 * 100, 'the reconnect snapshot repeats the last trade with the SAME cumulative volume → provably no trade was missed in the 4 s');
  const f = B.wsFinal(5, T(10, 30), T(10, 35, 5), { feedAt: T(10, 35, 4) });
  ok(f.state === 'UNCOVERED',
    'BUG (T170): a 4 s same-minute hole with continuous volume still makes the whole 10:30–10:35 bar UNCOVERED → REST door → 96–337 s late alerts — fix (docs/250 B): FINAL from the WebSocket, hole flagged');
}

Date.now = realNow;
console.log(`\nws-hole-t170: ${n} passed`);
