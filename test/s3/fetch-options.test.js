'use strict';
/** test/s3/fetch-options.test.js — 504 half-month fallback helpers in backtest-s3/fetch-options.js (pure, offline, 0 Dhan calls). */
const assert = require('assert');
const FO = require('../../backtest-s3/fetch-options.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

ok(JSON.stringify(FO.halves('2026-03-01', '2026-03-31')) === '[["2026-03-01","2026-03-15"],["2026-03-16","2026-03-31"]]', 'March → 1–15 and 16–31');
ok(JSON.stringify(FO.halves('2026-02-01', '2026-02-28')) === '[["2026-02-01","2026-02-15"],["2026-02-16","2026-02-28"]]', 'February → 1–15 and 16–28');
ok(FO.halves('2025-12-20', '2025-12-31').length === 1 && FO.halves('2024-11-01', '2024-11-15').length === 1, 'window starting after the 15th / ending on it → not cut');

const ans = (side, ts, base) => ({ data: { [side]: { timestamp: ts, open: ts.map((_, i) => base + i), high: ts.map((_, i) => base + i + 1), low: ts.map((_, i) => base + i - 1), close: ts.map((_, i) => base + i), volume: ts.map(() => 5), oi: ts.map(() => 7), iv: ts.map(() => 12), spot: ts.map(() => 22000), strike: ts.map(() => 22000) } } });
const a = FO.sideOf(ans('ce', [100, 160, 220], 10), 'CE');
ok(a.bars === 3 && a.c[2] === 12 && a.spot[0] === 22000, 'sideOf: CE side → bars and arrays');
ok(FO.sideOf(ans('ce', [100], 10), 'PE').bars === 0 && FO.sideOf(null, 'CE').bars === 0, 'sideOf: other side or no answer → empty (stored, never guessed)');

const b = FO.sideOf(ans('ce', [220, 280, 340], 50), 'CE');
const j = FO.joinSides(a, b);
ok(j.bars === 5 && JSON.stringify(j.t) === '[100,160,220,280,340]', 'joinSides: minutes in order, the minute in both halves kept once');
ok(j.c[2] === 12 && j.c[3] === 51 && j.oi.length === 5 && j.strike.length === 5, 'joinSides: first half wins on the shared minute, every array the same length');
ok(FO.joinSides(FO.sideOf(null, 'CE'), b).bars === 3 && FO.joinSides(a, FO.sideOf(null, 'CE')).bars === 3, 'joinSides: an empty half → the other half as is');

console.log(`fetch-options.test: ${n} passed`);
