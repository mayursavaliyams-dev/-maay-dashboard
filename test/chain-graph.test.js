'use strict';
// @test:unit @test:regression
/* test/chain-graph.test.js — pieces of the 2001→ chain-to-chain backtest that decide its honesty (owner 29-11-2026). */
const assert = require('assert');
const T = require('../tools/chain-graph-backtest');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

// z-scores use ONLY the past: changing a future value must not change today's z
const series = []; for (let i = 0; i < 400; i++) series.push(['d' + String(i).padStart(4, '0'), Math.sin(i) / 100]);
const z1 = T.zScores(series);
const s2 = series.map((r, i) => (i === 399 ? [r[0], 0.5] : r));
const z2 = T.zScores(s2);
ok(z1.get('d0300').z === z2.get('d0300').z, 'a z-score is computed from the previous days only (no look-ahead)');
ok(!z1.has('d0010'), 'no z-score before 60 days of history');
ok(Math.abs(z2.get('d0399').z) > 10, 'a move 50× the usual size gets a huge z');
ok(Math.abs(T.corr([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30], [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 44, 46, 48, 50, 52, 54, 56, 58, 60]) - 1) < 1e-9, 'correlation of two straight lines is 1');
ok(T.corr([1, 2, 3], [1, 2, 3]) === null, 'fewer than 30 pairs → no correlation claimed');
ok(T.tstat([0.01, 0.012, 0.009, 0.011]) > 5 && T.tstat([0.01]) === null, 't-stat: consistent positive → large; one value → none');
console.log(`\n${n} assertions passed`);
