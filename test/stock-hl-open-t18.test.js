'use strict';
/* @test:unit — T18: stock-hl 'open' outside the shown low–high (46 of 213 on 10-09, 17 on 10-12).
   Measured 21:19 (tmp/s1-t18-open-2120.js vs NSE bhav-equity): the open is the official open in 63 of 63 cases;
   the low/high from one snapshot a minute is too narrow. The open is a traded price, so the stock's low/high
   include it, named by lowFrom/highFrom 'open' (else 'snapshots'). Pure: DayBook.ingest on text, no file. */
const assert = require('assert');
const M = require('../stock-hl.js');
let n = 0; const eq = (a, b, m) => { assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); n++; console.log('  ✓ ' + m); };

console.log('stock-hl-open-t18\n');
const IST = 5.5 * 3600e3, DAY = '2026-10-09';
const T = (m) => Date.parse(DAY + 'T00:00:00Z') - IST + m * 60e3 + 5e3;
const keys = ['S:KOT', 'KOT|CE|440|2026-10-27', 'S:BOB', 'BOB|CE|235|2026-10-27', 'S:MID', 'MID|CE|100|2026-10-27'];
const lines = [
  { keys, o: [438, 5, 237.77, 3, 100, 2], at: T(555) },
  { m: 556, t: T(556), p: [438.25, 5, 237.15, 3, 101, 2], v: [100, 10, 100, 10, 100, 10], oi: [null, 1, null, 1, null, 1] },
  { m: 557, t: T(557), p: [445.1, 6, 233.52, 2, 99, 2], v: [200, 20, 200, 20, 200, 20], oi: [null, 1, null, 1, null, 1] },
];
const book = new M.DayBook(DAY, '/nonexistent');
book.ingest(lines.map((x) => JSON.stringify(x)).join('\n'));
const out = M.build(book, {});
const spot = (s) => out.stocks.find((r) => r.sym === s).spot;

const k = spot('KOT');
eq([k.open, k.low, k.high], [438, 438, 445.1], 'KOTAKBANK-like: open 438 below the sampled low 438.25 → low 438 (= the official low side), high 445.1');
eq([k.lowFrom, k.lowHm, k.highFrom], ['open', '09:15', 'snapshots'], 'the widened low is named: lowFrom open at 09:15; high from snapshots');
eq(k.lowAt, Date.parse(`${DAY}T09:15:00+05:30`), 'lowAt = the session open time (09:15 IST) of that day');
const b = spot('BOB');
eq([b.open, b.low, b.high, b.highFrom, b.highHm], [237.77, 233.52, 237.77, 'open', '09:15'], 'open above the sampled high → high = open, highFrom open');
const m = spot('MID');
eq([m.low, m.high, m.lowFrom, m.highFrom, m.lowHm], [99, 101, 'snapshots', 'snapshots', '09:17'], 'open inside the sampled range → nothing changes, both from snapshots');
eq(m.chgPct, 1 * (Math.round(((99 - 100) / 100) * 1e4) / 100), 'change from the open is unchanged by the rule');
console.log(`\n${n} passed`);
