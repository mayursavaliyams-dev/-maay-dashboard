'use strict';
/* @test:unit — bt-opening-drive.js price-basis guard (T197, S3 19:3x FYI 2273c36a).
   Dhan stock 1-min is back-adjusted for LATER splits/bonuses, bhav-stocks is raw → B3 must not pick a raw strike
   for an adjusted price. Pure checks + source pins; no data read, no Dhan, no write. */
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const B = require('../bt-opening-drive.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

console.log('opening-drive-basis-t197\n');
ok(B.basisOf(1000, 1000).mismatch === false && B.basisOf(1000, 1000).r === 1, 'same basis → no mismatch, r 1');
ok(B.basisOf(1100, 1000).mismatch === false && B.basisOf(900, 1000).mismatch === false, 'a normal ±10 % overnight gap is not a mismatch');
ok(B.basisOf(501, 1000).mismatch === true, 'LICI-like r 0.50 (adjusted 1-min vs raw bhav) → mismatch');
ok(B.basisOf(196, 1000).mismatch === true && B.basisOf(658, 1000).mismatch === true, 'MCX 0.20 / TRENT 0.66 → mismatch');
ok(B.basisOf(NaN, 1000).mismatch === true && B.basisOf(1000, 0).mismatch === true && B.basisOf(undefined, 1000).mismatch === true, 'a missing open or spot → mismatch (never a silent pass)');
ok(B.basisOf(1000 * B.CA_LO, 1000).mismatch === false && B.basisOf(1000 * B.CA_HI, 1000).mismatch === false, 'band edges are inside (same [CA_LO, CA_HI] as the volume reset)');

const src = fs.readFileSync(path.join(__dirname, '..', 'bt-opening-drive.js'), 'utf8');
const iGuard = src.indexOf('basisOf(g.o, ctx.eveSpot)'), iStrike = src.indexOf('Math.abs(k - g.entry)');
ok(iGuard > 0 && iStrike > iGuard, 'the guard runs before the strike is picked from the bhav grid');
ok(/st: 'priceBasisMismatch'/.test(src) && /cnt\.basisMismatch/.test(src), 'a dropped trade is named and listed (sym, day, basis), never rebased');
ok(/PRICE BASIS \(added 2026-10-13, S1 T197\)/.test(src), 'the deviation is written into the result DEVIATIONS');
ok(/if \(require\.main === module\) main\(\);/.test(src), 'requiring the module does not run the backtest');
console.log(`\n${n} passed`);
