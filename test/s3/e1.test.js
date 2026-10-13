'use strict';
/** test/s3/e1.test.js — STRATEGY-S3-E §E1 pricing pieces of backtest-s3/e1-earnings.js (offline). */
const assert = require('assert');
const E = require('../../backtest-s3/e1-earnings.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const T = 30 / 365;
const c = E.bs(100, 100, T, 0.065, 0.3, 'CE'), p = E.bs(100, 100, T, 0.065, 0.3, 'PE');
ok(Math.abs(c - p - (100 - 100 * Math.exp(-0.065 * T))) < 1e-6, 'put–call parity holds');
ok(Math.abs(E.iv(c, 100, 100, T, 0.065, 'CE') - 0.3) < 1e-6, 'IV round-trips (30 %)');
ok(E.iv(0.0001, 100, 50, T, 0.065, 'CE') === null, 'price below intrinsic → IV unsolvable (null)');
ok(Math.abs(E.yearsTo('2024-01-01', '2024-01-31') - 30 / 365) < 1e-9, 'year fraction to expiry 15:30');
const flat = E.straddlePnl(10, 10, 10, 10);
ok(flat < 0 && flat > -25000 * 0.03, `flat straddle loses slippage + charges only (${flat.toFixed(0)} ₹)`);
ok(E.straddlePnl(10, 10, 15, 10) > 0, 'straddle worth +25 % → profit after costs');
ok(E.median([3, 1, 2]) === 2 && E.median([1, 2, 3, 4]) === 2.5 && E.median([]) === null, 'median');
console.log(`e1.test: ${n} passed`);
