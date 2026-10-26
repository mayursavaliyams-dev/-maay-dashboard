'use strict';
/* test/ui-fno-suite.test.js — F&O SUITE page module (public/js/fno-suite.js), the owner's
   "all feature screener + AI bot" board. Node checks: pure HTML builders only, no DOM.
   Run: node test/ui-fno-suite.test.js
// @test:unit @test:regression @test:failure */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../public/js/fno-suite.js');
const DASH = '—';

let n = 0;
function ok(name, fn) { n++; try { fn(); console.log('  ok ' + n + '  ' + name); } catch (e) { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; } }

const PUB = path.join(__dirname, '..', 'public');
const fx = (f) => JSON.parse(fs.readFileSync(path.join(PUB, 'fixtures', f), 'utf8'));
const SC = fx('fno-suite-screener.json');
const LT = fx('fno-suite-lots.json');
const EN = fx('fno-suite-earnings.json');
const AG = fx('fno-suite-agents.json');

ok('module exports the four card builders + the route map', () => {
  assert.ok(typeof M.screenHtml === 'function' && typeof M.lotsHtml === 'function' && typeof M.earnHtml === 'function' && typeof M.agentsHtml === 'function');
  assert.strictEqual(M.RO.length, 4);
  assert.ok(M.RO.every((r) => typeof r.path === 'string' && r.path.startsWith('/api/') && r.fixture.indexOf('/fixtures/') === 0));
});

ok('screener: null cells show the em dash, never 0', () => {
  const h = M.screenHtml(SC, 'api');
  // NIFTY row: iv.pctile null + sector null + potential null + vwap.side-only
  assert.ok(h.indexOf('INDEX') >= 0, 'the index row carries the INDEX pill');
  assert.ok(/<td class="num">—<\/td>/.test(h), 'null numeric cells render the em dash, not 0');
  assert.ok(h.indexOf('gate(s) not passed') >= 0, 'a WAIT side names how many gates failed, as sent');
  assert.ok(/STALE/.test(h), 'a stale row is badged with its age, not hidden');
});

ok('screener: filter/sort run client-side on the sent values (no recompute)', () => {
  const all = M.screenRows(SC, {});
  assert.strictEqual(all.length, SC.rows.length, 'no filter = every row the route sent');
  assert.strictEqual(M.screenRows(SC, { side: 'CALL' }).length, 1, 'side=CALL keeps only the call row');
  assert.strictEqual(M.screenRows(SC, { kind: 'index' }).length, 1, 'kind=index keeps only the index row');
  assert.strictEqual(M.screenRows(SC, { minScore: 6 }).length, 2, 'minScore=6 keeps the two rows at 6 or more');
  const sorted = M.screenRows(SC, { sort: 'score' });
  assert.ok(sorted[0].symbol === 'INDUSTOWER' && sorted[2].symbol === 'M&M', 'sort=score orders by the sent score.shown, best first');
  assert.deepStrictEqual(M.sectorsOf(SC), ['Automobiles', 'Infrastructure'], 'the sector dropdown lists the sectors the route sent, sorted');
});

ok('screener: no answer -> the honest error box, fixture badged SAMPLE', () => {
  const h = M.screenHtml({ ok: false, error: 'NO_TABLE', why: 'scanner not run yet' }, 'none');
  assert.ok(h.indexOf('errbox') >= 0 && /NO_TABLE/.test(h), 'the route error is shown, not invented rows');
  const hf = M.screenHtml({ rows: [] }, 'fixture');
  assert.ok(/SAMPLE/.test(hf), 'a fixture answer is badged SAMPLE, not presented as a measurement');
});

ok('lots: null month = blank cell, not 0', () => {
  const h = M.lotsHtml(LT, 'api');
  // BAJAJHLDNG has NOV_26/DEC_26 null
  assert.ok(h.indexOf('BAJAJHLDNG') >= 0, 'the BAJAJHLDNG row is present');
  const row = h.split('\n').find((l) => l.indexOf('BAJAJHLDNG') >= 0) || '';
  assert.ok((row.match(/75/g) || []).length >= 1, 'the known lot 75 is shown');
  assert.ok(row.indexOf(DASH) >= 0, 'the missing months show —, not 0');
  assert.ok(/as of 2026-10-24/.test(h), 'the as-of is named so a stale sheet is visible');
});

ok('earnings: date/subject come from the NSE filing, null date -> dash + upcoming filter is client-side', () => {
  const h = M.earnHtml(EN, 'api');
  assert.ok(h.indexOf('Extension of Financial Year') >= 0, 'the filing subject is shown as sent');
  assert.ok(h.indexOf('Q2 FY27 results') >= 0, 'the real earnings date row is present');
  const axe = h.split('\n').find((l) => l.indexOf('AXISBANK') >= 0) || '';
  assert.ok(axe.indexOf(DASH) >= 0, 'a not-announced date shows —, never a guessed date');
  assert.ok(h.indexOf('nsearchives.nseindia.com') >= 0, 'the source link is the NSE one, not a mirror');
});

ok('agents: the five stages + disclosed gate + PAPER ledger (no recompute of the peak multiple)', () => {
  const trades = { ok: true, trades: [
    { inst: 'NIFTY', kind: 'INDEX', side: 'CALL', strike: 25900, entry: 120, last: 140, peak: 185, qty: 1, openMins: 42, probability: 71, mode: 'PAPER', exit: null },
    { inst: 'NIFTY', kind: 'INDEX', side: 'CALL', strike: 25800, entry: 90, last: 70, peak: 101, openMins: 60, exit: true, pnl: -4000 }
  ] };
  const h = M.agentsHtml(AG, trades, 'api');
  assert.ok(h.indexOf('PAPER ONLY') >= 0, 'the page says PAPER ONLY, as the route sends');
  ['News Scout', 'Impact Analyst', 'Signal Agent', 'Risk Manager', 'Executor'].forEach((nm) => assert.ok(h.indexOf(nm) >= 0, 'stage ' + nm + ' is present'));
  assert.ok(/min prob 65/.test(h) && /max daily loss/.test(h), 'the disclosed gate params are shown as sent');
  assert.ok(h.indexOf('₹') >= 0, 'the ledger net is formatted in rupees');
  assert.ok(/42 min/.test(h), 'the open position age is shown as sent (openMins)');
  assert.ok(h.indexOf('HOLD/NO-GO') >= 0 || /NO-GO/.test(h), 'a non-GO risk stage is labelled, not hidden');
});

ok('agents: empty ledger -> "no open paper positions", not a zero row', () => {
  const h = M.agentsHtml(AG, { ok: true, trades: [] }, 'api');
  assert.ok(h.indexOf('No open paper positions') >= 0, 'an empty ledger says so in words');
});

ok('agents: no answer -> the honest box', () => {
  const h = M.agentsHtml({ ok: false, error: 'NO_AGENTS' }, null, 'none');
  assert.ok(h.indexOf('errbox') >= 0 && /NO_AGENTS/.test(h), 'the not-mounted case is named, not filled');
});

ok('feature map: every vendor row is classified, vendor-only rows are not claimed', () => {
  const h = M.featureMapHtml();
  assert.ok(M.FEATURE_MAP.length >= 8, 'the feature map carries the vendor-sheet rows');
  assert.ok(/vendor-only/.test(h), 'vendor-only features are badged as such');
  assert.ok(/not available/.test(h), 'missing features say not available');
  assert.ok(M.FEATURE_MAP.every((f) => f.status === 'covered' || f.status === 'vendor-only' || f.status === 'not-available'), 'every row carries one of the three honest statuses');
  const push = M.FEATURE_MAP.find((f) => /Email|phone/i.test(f.pro));
  assert.ok(push && push.status === 'not-available', 'the removed push channel is "not available", not implied');
});

console.log(`\nui-fno-suite: ${n} passed`);
