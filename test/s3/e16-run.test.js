'use strict';
/** @test:unit E16 set selection (pure; no data, no network). */
const assert = require('assert');
const X = require('../../backtest-s3/e16-run');
let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; };
const at = (hhmm) => Date.parse(`2026-06-01T${hhmm}:00+05:30`);
const ev = (symbol, hhmm, o) => ({ symbol, closeT: at(hhmm), dir: 1, lane: 'ONE-SIDE', state: 'STARTING', score: 5, relVolume: 2, ...o });
const evs = [ev('A', '10:30', { relVolume: 3.5 }), ev('B', '11:05', { relVolume: 4 }), ev('B', '11:20', { relVolume: 5 }), ev('C', '09:40', { dir: -1, score: 9 })];
const p = X.pickSets(evs);
ok(p['E16-H1'].map((e) => e.symbol).join() === 'B' && p['E16-H1'][0].closeT === at('11:05'), 'H1: 11:00-15:00 only, first alert per symbol');
ok(p['E16-H1-ref'].map((e) => e.symbol).join() === 'A,B', 'H1 ref: 10:00-15:00');
ok(p['E16-H2-UP'].length === 2 && p['E16-H2-DOWN'].map((e) => e.symbol).join() === 'C', 'H2 side split');
const many = Array.from({ length: 14 }, (_, i) => ev('S' + String(i).padStart(2, '0'), `10:${String(10 + i).padStart(2, '0')}`, { score: i, relVolume: 14 - i }));
const q = X.pickSets(many);
ok(q['E16-H3a'].length === 10 && q['E16-H3a'][0].symbol === 'S00', 'rank a = time order, top 10');
ok(q['E16-H3b'][0].symbol === 'S13' && q['E16-H3c'][0].symbol === 'S00', 'rank b = score desc, c = RVOL desc');
ok(q['E16-H3-ALL'].length === 14, 'reference set keeps all alerts');
ok(X.SETS.filter((s) => s[4]).length === 7, '7 gated rows = ledger trials');
console.log(`e16-run: ${n} checks pass`);
