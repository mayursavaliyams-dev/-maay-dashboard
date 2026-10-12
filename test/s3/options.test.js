'use strict';
/** test/s3/options.test.js — §7 option exits in backtest-s3/options.js on hand-made premiums (offline). */
const assert = require('assert');
const O = require('../../backtest-s3/options.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const day = (rows) => { const D = new Map(); for (const [m, K, o, h, l, c] of rows) { if (!D.has(m)) D.set(m, new Map()); D.get(m).set(K, { o, h, l, c }); } return D; };
const M = 600;   // 10:00

{
  const r = O.optionTrade(day([[M, 100, 100, 101, 99, 100], [M + 1, 100, 100, 175, 60, 100]]), 100, M);
  ok(r.why === 'sl' && r.pnlRs < 0, 'SL and target inside one minute → SL first');
  const lossPct = r.pnlRs / 25000;
  ok(lossPct < -0.3 && lossPct > -0.33, `SL loss ≈ −30 % plus costs (${(lossPct * 100).toFixed(2)} %)`);
}
{
  const r = O.optionTrade(day([[M, 100, 100, 101, 99, 100], [M + 1, 100, 101, 145, 100, 140], [M + 2, 100, 140, 170, 139, 165]]), 100, M);
  ok(r.why === 'target(after partial)', 'book half at +40 %, rest at +60 %');
  ok(r.pnlRs > 0.45 * 25000 && r.pnlRs < 0.5 * 25000, `≈ +50 % of ₹25,000 minus costs (${r.pnlRs.toFixed(0)})`);
}
{
  const r = O.optionTrade(day([[M, 100, 100, 101, 99, 100], [M + 1, 150, 80, 81, 79, 80]]), 100, M);
  ok(/left ATM±3/.test(r.unmeasured || ''), 'held strike missing while other strikes print → unmeasured, no ₹');
}
{
  const r = O.optionTrade(day([[M, 100, 100, 101, 99, 100], [915, 100, 110, 111, 109, 110]]), 100, M);
  ok(r.why === 'squareoff' && r.pnlRs > 0, 'square-off at the 15:15 open');
}
ok(O.optionTrade(day([[M, 100, 0, 0, 0, 0]]), 100, M).unmeasured, 'no premium at entry → unmeasured');
console.log(`options.test: ${n} passed`);
