'use strict';
/**
 * WS switch plan steps A + C (docs/258) — tools/ws-mismatch-report.js classes and tools/l1-replay.js leg-B minutes.
 *
 * @test:unit
 *
 * MEASURED 2026-10-13 (the full session): gate B FAIL (option tf1 close-miss 10.68 %, real-miss 7.81 %; stock tf5
 * close-miss 3.79 %); gate C FAIL (strict 71.71 %, lenient 86.75 % identical decisions). The rebuilt WS stock 5-min bars
 * equal the live builder's logged bars 5,762 / 5,762. Offline: fixtures only, no network, no data files.
 */
const assert = require('assert');
const R = require('../tools/ws-mismatch-report.js');
const L = require('../tools/l1-replay.js');
const C = require('../ema-scanner/candles.js');
const CFG = require('../ema-scanner/config.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

console.log('A — mismatch classes');
const off = (v) => ({ o: 10, h: 11, l: 9, c: 10.5, v });
ok(R.classify({ kind: 'OPTION', fields: ['traded'], ws: null, official: off(150) }) === 'REAL_MISS', 'WS no bar + exchange volume > 0 → REAL_MISS');
ok(R.classify({ kind: 'OPTION', fields: ['traded'], ws: null, official: off(0) }) === 'ZERO_VOL_FILL', 'WS no bar + exchange volume 0 → ZERO_VOL_FILL (not a trade)');
ok(R.classify({ kind: 'OPTION', fields: ['traded'], ws: off(5), official: null }) === 'WS_EXTRA', 'WS bar + no exchange minute → WS_EXTRA');
const late = new Set(['NIFTY|CE|22100@1000']);
ok(R.classify({ kind: 'OPTION', key: 'NIFTY|CE|22100|2026-10-20', t: 1000, fields: ['h'] }, late) === 'LATE_TICK', 'a late tick in that minute → LATE_TICK (key matched without the expiry)');
ok(R.classify({ kind: 'OPTION', key: 'X|CE|1', t: 1, fields: ['o', 'c'] }, late) === 'CLOSE', 'close differs → CLOSE');
ok(R.classify({ kind: 'STOCK', key: 'ABB', t: 1, fields: ['o'] }) === 'OPEN_ONLY', 'only the open → OPEN_ONLY');
ok(R.classify({ kind: 'STOCK', key: 'ABB', t: 1, fields: ['o', 'h'] }) === 'HIGH_LOW', 'open + high, close equal → HIGH_LOW');
ok(R.classify({ kind: 'STOCK', key: 'ABB', t: 1, fields: ['v'] }) === 'VOLUME_ONLY', 'only volume → VOLUME_ONLY');

console.log('\nC — leg B minutes (L1)');
const cfg = CFG.load();
const day = '2026-10-13';
const open = C.istMs(day, cfg._derived.openMin, cfg), MIN = 60e3;
const b = new C.CandleBuilder(cfg, 'T');
b.wsTick({ exch: open - 5000, recv: open - 5000, ltp: 100, cum: 1000 });                 // baseline before the open
b.wsTick({ exch: open + 1000, recv: open + 1200, ltp: 101, cum: 1100 });                 // minute 0 traded
b.wsTick({ exch: open + 2 * MIN + 1000, recv: open + 2 * MIN + 1200, ltp: 102, cum: 1200 });   // minute 1 no trade, minute 2 traded
const rest = [0, 1, 2].map((i) => ({ t: open + i * MIN, o: 100, h: 103, l: 99, c: 100.5, v: i === 1 ? 0 : 50 }));
const end = C.istMs(day, cfg._derived.closeMin, cfg) + 3600e3;
const s = L.l1Minutes(b, rest, day, cfg, end);
ok(s.rows[0].c === 101 && s.rows[0].t === open, 'a covered traded minute takes the WS bar, not REST');
ok(!s.rows.some((r) => r.t === open + MIN) && s.n.noTrade >= 1, 'strict: a covered minute with no WS trade has no minute');
const l = L.l1Minutes(b, rest, day, cfg, end, true);
ok(l.rows.some((r) => r.t === open + MIN && r.c === 100.5), 'lenient: the no-trade minute takes the REST minute');
const u = L.l1Minutes(null, rest, day, cfg, end);
ok(u.n.uncoveredRest === 3 && u.rows.every((r) => r.c === 100.5), 'no WS builder (uncovered) → every REST minute, the REST door stays open');

console.log(`\nws-switch-gates: ${n} passed`);
