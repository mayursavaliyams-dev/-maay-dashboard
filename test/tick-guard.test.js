'use strict';
/**
 * tick-guard — a price that is not on the exchange tick never reaches the
 * high/low tracker or the candles.
 * Run: node test/tick-guard.test.js
 *
 * @test:unit @test:regression @test:boundary
 *
 * docs/143: of the invented prices that were not exactly 5.00, 76 of 102 were
 * off the 0.05 tick (139.28, 154.22, 30.37) against 0.27% of ordinary bars.
 * docs/150 #3 asked for the guard at ingest. The predicate below is the one
 * server.js uses, copied here so the arithmetic is tested against the exact
 * cases that matter — including the float artefacts a vendor's JSON produces.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('tick-guard\n');

/* The same expression as server.js _updateOptHL. Refuse when BOTH the cent-level
   test and the twentieths test say off-tick; the second tolerates float noise. */
const offTick = (last) => Math.abs(Math.round(last * 100) % 5) > 0 && Math.abs(last * 20 - Math.round(last * 20)) > 0.08;

for (const p of [5, 12.35, 149.65, 163.8, 0.05, 0.2, 4.95, 12.350000000001, 170]) ok(!offTick(p), `${p} is on the tick`);
for (const p of [139.28, 154.22, 30.37, 45.45 + 0.01, 18.36, 70.42]) ok(offTick(p), `${p} is OFF the tick — the shape of the invented prices in docs/143`);

const src = fs.readFileSync(path.join(path.join(__dirname, '..'), 'server.js'), 'utf8');
const fn = src.slice(src.indexOf('function _updateOptHL('), src.indexOf('\n}', src.indexOf('function _updateOptHL(')));
ok(/off-tick price refused/.test(fn) && fn.indexOf('off-tick') < fn.indexOf('_recordOptCandle('),
  'server.js refuses an off-tick price BEFORE the candle write and before the verifier');
ok(/offTickRefused: _offTick/.test(src), 'and the refusals are counted on /api/fo-monitor/sources');
console.log(`\n${pass} assertions passed`);
