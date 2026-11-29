'use strict';
// @test:unit @test:regression
/* test/chart-kit-options.test.js — Pro Chart phase 9 option helpers: chain normalising, ATM straddle (expected move),
   max pain, PCR, Black-Scholes price / implied-vol round trip, strategy payoff (max profit / loss, breakevens,
   unlimited sides); and the spread-symbol parser in core.js. */
const assert = require('assert');
const vm = require('vm');
const fs = require('fs');
const path = require('path');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-6);

const ctx = { window: {}, Math, JSON, document: { documentElement: {} }, getComputedStyle: () => ({ getPropertyValue: () => '' }) };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'chart-kit', 'options.js'), 'utf8'), ctx);
const O = ctx.window.ChartKitOpt;

const c = O.normChain({ ok: true, spot: 1012, expiry: '2026-12-29', lot: 500, rows: [
  { strike: 1020, ce: { ltp: 18, oi: 3000 }, pe: { ltp: 24, oi: 1000 } },
  { strike: 980, ce: { ltp: 40, oi: 500 }, pe: { ltp: 8, oi: 4000 } },
  { strike: 1000, ce: { ltp: 26, oi: 2000 }, pe: { ltp: 13, oi: 2500 } },
  { strike: 1040, ce: { ltp: 9, oi: 5000 }, pe: { ltp: 36, oi: 200 } },
] });
ok(c.rows.map((r) => r.strike).join() === '980,1000,1020,1040', 'chain rows are sorted by strike');
const sd = O.straddle(c);
ok(sd.strike === 1020 && sd.value === 42 && near(sd.pct, 42 / 1012 * 100), 'ATM straddle = CE + PE at the strike nearest spot (1020: 18 + 24 = 42)');
ok(O.pcr(c) === 7700 / 10500, 'PCR = put OI / call OI');
ok(O.maxPain(c) === 1000 || O.maxPain(c) === 1020, 'max pain is a listed strike where option buyers collect least (' + O.maxPain(c) + ')');
ok(O.straddle(O.normChain({ ok: true, spot: 100, rows: [{ strike: 100, ce: { ltp: 5 }, pe: null }] })) === null, 'no straddle when one side has no price (not 0)');

const p = O.bsPrice('CE', 100, 100, 0.25, 0.065, 0.2);
ok(near(p, 4.79, 0.05), 'Black-Scholes ATM call (S 100, 3 months, 20 %) ≈ 4.79 (' + p.toFixed(3) + ')');
ok(near(O.impliedVol('CE', p, 100, 100, 0.25, 0.065), 0.2, 1e-4), 'implied vol recovers 20 % from that price');
ok(O.impliedVol('PE', 0.5, 100, 120, 0.1, 0.065) === null, 'a price below intrinsic has no IV (null, not a guess)');
const putCall = O.bsPrice('CE', 100, 105, 0.5, 0.065, 0.3) - O.bsPrice('PE', 100, 105, 0.5, 0.065, 0.3);
ok(near(putCall, 100 - 105 * Math.exp(-0.065 * 0.5), 1e-3), 'put-call parity holds');

const bcs = O.payoff([{ type: 'CE', side: 1, strike: 100, premium: 5, qty: 1 }, { type: 'CE', side: -1, strike: 110, premium: 2, qty: 1 }], 105, 0.3);
ok(near(bcs.maxProfit, 7, 0.01) && near(bcs.maxLoss, -3, 0.01), 'bull call spread 100/110 for 3: max profit 7, max loss 3');
ok(bcs.breakevens.length === 1 && near(bcs.breakevens[0], 103, 0.05), '…breakeven 103');
const ss = O.payoff([{ type: 'CE', side: -1, strike: 110, premium: 3, qty: 1 }, { type: 'PE', side: -1, strike: 90, premium: 3, qty: 1 }], 100, 0.3);
ok(ss.maxLoss === -Infinity && near(ss.maxProfit, 6, 0.01) && ss.breakevens.length === 2, 'short strangle: profit 6, loss unlimited, two breakevens');
ok(O.payoff([{ type: 'CE', side: 1, strike: 100, premium: 4, qty: 1 }], 100).maxProfit === Infinity, 'a long call has unlimited profit');

// spread parser lives inside core.js — check its two forms by source
const core = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'chart-kit', 'core.js'), 'utf8');
const m = /function parseSpread\(sym\) \{[\s\S]*?\n  \}/.exec(core);
const parse = new Function(m[0] + '\nreturn parseSpread;')();
ok(JSON.stringify(parse('HDFCBANK/ICICIBANK')) === JSON.stringify({ a: 'HDFCBANK', b: 'ICICIBANK', op: '/' }), 'A/B is a ratio spread');
ok(parse('NIFTY - BANKNIFTY').op === '-' && parse('BAJAJ-AUTO') === null && parse('M&M - BAJAJ-AUTO').b === 'BAJAJ-AUTO', 'A − B needs spaces, so BAJAJ-AUTO stays one symbol');
console.log(`\n${n} assertions passed`);
