'use strict';
/* @test:unit — bt-ema-scanner-12m.js price-basis guard (T197, same bug class as bt-opening-drive B3).
   Pure checks + source pins; no data read, no Dhan, no write. */
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const B = require('../bt-ema-scanner-12m.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

console.log('ema-scanner-12m-basis-t197\n');
ok(B.basisOf(1000, 1000).mismatch === false && B.basisOf(1150, 1000).mismatch === false, 'same basis / a normal move → no mismatch');
ok(B.basisOf(500, 1000).mismatch === true && B.basisOf(200, 1000).mismatch === true, 'a back-adjusted Dhan price vs raw bhav spot (r 0.5 / 0.2) → mismatch');
ok(B.basisOf(NaN, 1000).mismatch === true && B.basisOf(1000, 0).mismatch === true, 'missing price or spot → mismatch, never a silent pass');
ok(B.BASIS_LO === 0.8 && B.BASIS_HI === 1.25, 'band [0.80, 1.25] (same as bt-opening-drive CA band)');
const src = fs.readFileSync(path.join(__dirname, '..', 'bt-ema-scanner-12m.js'), 'utf8');
const iGuard = src.indexOf('basisOf(c.o.entry, ctx.eveSpot)'), iStrike = src.indexOf('Math.abs(k - c.o.entry)');
ok(iGuard > 0 && iStrike > iGuard, 'the guard runs before the strike is picked from the bhav grid');
ok(/optDrop\.priceBasisMismatch/.test(src), 'a dropped option trade is counted under its own name in drops');
ok(/if \(require\.main === module\) main\(\);/.test(src), 'requiring the module does not run the backtest');
console.log(`\n${n} passed`);
