'use strict';
/** test/s3/lake-corp-actions.test.js — backtest-s3/lake/corp-actions-lake.js rowOf (offline, synthetic ladders). */
const assert = require('assert');
const { rowOf } = require('../../backtest-s3/lake/corp-actions-lake.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const lad = (strikes, oi) => strikes.flatMap((k) => ['CE', 'PE'].map((t) => ({ expiry: '2024-01-25', strike: k, type: t, oi })));
const before = lad([100, 110, 120, 130, 140, 150, 160], 1000);
const split = rowOf({ sym: 'ABC', exDate: '2024-01-10', prevOpt: '2024-01-09', gapRatio: 0.51, before, ex: lad([50, 55, 60, 65, 70, 75, 80], 2000) });
ok(split.verdict === 'VERIFIED' && split.verified === true && split.factor === 0.5 && split.kind === null, '1:2 split: ladder × 0.5, OI × 2 carried → VERIFIED 0.5, kind NULL');
const crash = rowOf({ sym: 'ABC', exDate: '2024-01-10', prevOpt: '2024-01-09', gapRatio: 0.7, before, ex: lad([100, 110, 120, 130, 140, 150, 160], 1500) });
ok(crash.verdict === 'NOT_ADJUSTED' && crash.verified === false, 'a plain −30 % move leaves the strikes unchanged → NOT_ADJUSTED');
const none = rowOf({ sym: 'ABC', exDate: '2024-01-10', prevOpt: null, gapRatio: 0.5, before: [], ex: [] });
ok(none.verdict === 'NO_FO_DATA' && none.factor === null && none.prev_opt_date === null, 'no option rows → NO_FO_DATA, factor NULL');
console.log(`lake-corp-actions: ${n}/${n} passed`);
