// @test:unit @test:regression
'use strict';
/* test/ui-bigmove.test.js — T257 Home "Big Move Watch" card (public/js/home-bigmove.js, docs/261 §3).
   Node checks: pure functions only, no DOM. Run: node test/ui-bigmove.test.js */
const assert = require('assert');
const M = require('../public/js/home-bigmove.js');

let n = 0;
function ok(name, fn) { n++; try { fn(); console.log('  ok ' + n + '  ' + name); } catch (e) { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; } }

const QUOTE = String.fromCharCode(34);   // "
const APOS  = String.fromCharCode(39);   // '
const DANGEROUS = '<' + '>' + '&' + QUOTE + APOS;

/* top5 — |score| desc, nulls last, ties by symbol */
ok('top5: sorts by |score| desc', () => {
  const rows = [{ symbol: 'A', score: 2 }, { symbol: 'B', score: -5 }, { symbol: 'C', score: 1 }, { symbol: 'D', score: null }, { symbol: 'E', score: 0 }, { symbol: 'F', score: 3 }];
  const top = M.top5(rows);
  assert.strictEqual(top[0].symbol, 'B');
  assert.strictEqual(top[1].symbol, 'F');
  assert.strictEqual(top[2].symbol, 'A');
  assert.strictEqual(top[3].symbol, 'C');
  assert.strictEqual(top[4].symbol, 'E');
});
ok('top5: nulls last', () => {
  const top = M.top5([{ symbol: 'A', score: null }, { symbol: 'B', score: 1 }, { symbol: 'C', score: null }, { symbol: 'D', score: 2 }]);
  assert.strictEqual(top[0].symbol, 'D');
  assert.strictEqual(top[3].symbol, 'C');
});
ok('top5: caps at 5 even when > 5 rows', () => {
  const rows = []; for (let i = 0; i < 9; i++) rows.push({ symbol: 'S' + i, score: i - 4 });
  assert.strictEqual(M.top5(rows).length, 5);
});

ok('allScoresNull: true when every score is null', () => {
  assert.strictEqual(M.allScoresNull([{ score: null }, { score: null }]), true);
});
ok('allScoresNull: false when any score exists', () => {
  assert.strictEqual(M.allScoresNull([{ score: -2 }, { score: null }]), false);
});
ok('allScoresNull: false on empty rows', () => {
  assert.strictEqual(M.allScoresNull([]), false);
});

ok('html: 404 shape → UNAVAILABLE, no fake rows', () => {
  const h = M.html(M.unavailable());
  assert.ok(h.includes(M.UNAVAILABLE));
  assert.ok(!h.includes('mv-rows'));
});
ok('html: all-null scores → WAIT note + volRatio sort, no "live" badge', () => {
  const j = { ok: true, session: '2026-10-24', asOf: 'now', rows: [
    { symbol: 'AAA', score: null, side: null, volRatio: 3.2, reasons: [] },
    { symbol: 'BBB', score: null, side: null, volRatio: 9.1, reasons: [] },
  ] };
  const h = M.html(j);
  assert.ok(h.includes(M.WAIT));
  assert.ok(h.indexOf('BBB') < h.indexOf('AAA'));
  assert.strictEqual(M.badge(j).includes('bd-ok'), false);
});
ok('html: live score → INFO_ONLY chip, top5 in |score| order', () => {
  const j = { ok: true, session: '2026-10-24', asOf: 'now', scoreIs: 'INFO_ONLY: sum of CONFIRMED D1 cells', rows: [
    { symbol: 'ADANIPOWER', score: -2, side: 'PUT', reasons: ['results_near (−)'], volRatio: 6.64, oiQuadrant: 'LONG_UNWIND' },
    { symbol: 'TCS', score: 3, side: 'CALL', reasons: ['expiry_week (+)'], volRatio: 1.1, oiQuadrant: null },
    { symbol: 'HDFC', score: null, side: null, reasons: [], volRatio: 2.0, oiQuadrant: null },
  ] };
  const h = M.html(j);
  assert.ok(h.indexOf('TCS') < h.indexOf('ADANIPOWER'));
  assert.ok(h.includes('INFO_ONLY'));
  assert.ok(h.includes('PUT'));
  assert.strictEqual(M.badge(j).includes('bd-ok'), true);
});
ok('html: escaping — no raw dangerous chars from symbol/side/reasons', () => {
  const j = { ok: true, session: 'x', asOf: 'x', rows: [
    { symbol: '<script>', score: -1, side: 'CALL', reasons: ['<b>x</b>'], volRatio: 1, oiQuadrant: null },
  ] };
  const h = M.html(j);
  assert.ok(!h.includes('<script>'));
  assert.ok(!h.includes('<b>x</b>'));
  assert.ok(h.includes('&lt;script&gt;'));
});
ok('html: null side → "—" marker, not 0 or empty', () => {
  const j = { ok: true, session: 'x', asOf: 'x', rows: [
    { symbol: 'AAA', score: 1, side: null, reasons: [], volRatio: 1, oiQuadrant: null },
  ] };
  assert.ok(M.html(j).includes('mv-none'));
});

ok('badge: unavailable → bd-off', () => {
  assert.ok(M.badge(null).includes('bd-off'));
});
ok('badge: waiting → bd-warn "waiting for D1"', () => {
  const j = { ok: true, rows: [{ score: null }, { score: null }] };
  assert.ok(M.badge(j).includes('bd-warn'));
  assert.ok(M.badge(j).includes('waiting for D1'));
});
ok('badge: live → bd-ok', () => {
  const j = { ok: true, rows: [{ score: -2 }, { score: null }] };
  assert.ok(M.badge(j).includes('bd-ok'));
});

ok('esc: escapes all five dangerous chars', () => {
  assert.strictEqual(M.esc(DANGEROUS), '&lt;&gt;&amp;&quot;&#39;');
});

console.log('\n' + n + ' checks' + (process.exitCode ? ' — SOME FAILED' : ' pass'));
