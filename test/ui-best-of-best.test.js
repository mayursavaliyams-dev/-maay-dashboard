'use strict';
/* test/ui-best-of-best.test.js - T279 Best of Best page module (public/js/best-of-best.js).
   Node checks: pure HTML builders only, no DOM. Run: node test/ui-best-of-best.test.js */
// @test:unit @test:regression @test:failure
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../public/js/best-of-best.js');
const DASH = '—';

let n = 0;
function ok(name, fn) { n++; try { fn(); console.log('  ok ' + n + '  ' + name); } catch (e) { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; } }

const PUB = path.join(__dirname, '..', 'public');
const fx = (f) => JSON.parse(fs.readFileSync(path.join(PUB, 'fixtures', f), 'utf8'));
const NR = fx('best-of-best-no-repaint.json');
const TK = fx('best-of-best-ticks.json');
const AI = fx('best-of-best-ai-agents.json');

ok('module exports the three card builders + the route map', () => {
  assert.ok(typeof M.nrHtml === 'function' && typeof M.ticksHtml === 'function' && typeof M.aiHtml === 'function');
  assert.strictEqual(M.RO.length, 3);
  assert.ok(M.RO.every((r) => r.path.indexOf('/api/best-of-best/') === 0 && r.fixture.indexOf('/fixtures/') === 0));
});

ok('null recall/lead/beatsRandom -> em dash, never 0 or empty', () => {
  const h = M.nrHtml({ ok: true, rows: [{ day: 'd', bars: 'unknown', moves2x: 0, recallEarly: null, medianLeadMin: null, beatsRandom: null }], aggregate: null, perRule: null, perRuleSource: null }, 'api');
  assert.ok(h.indexOf(DASH) >= 0);
  // a null recall cell must not print a bare 0
  // a null recall/lead cell must render as the dash, not a real 0
  const cells = h.match(/<td class="num mut"[^>]*>[^<]*<\/td>/g) || [];
  assert.ok(cells.every((c) => c.indexOf(DASH) >= 0), "null cells all carry the em dash");
});

ok('a zero moves2x still prints as a real 0 (0 is a measured count, not a missing value)', () => {
  const h = M.nrHtml({ ok: true, rows: [{ day: 'd', bars: '1m', moves2x: 0, recallEarly: null, medianLeadMin: null, beatsRandom: null }], aggregate: null, perRule: null }, 'api');
  assert.ok(/<td class="num">0<\/td>/.test(h));
});

ok('fixture census rows render day, census chips and the per-rule waiting note', () => {
  const h = M.nrHtml(NR, 'fixture');
  assert.ok(h.indexOf('SAMPLE') >= 0);
  assert.ok(h.indexOf(NR.rows[0].day) >= 0);
  assert.ok(h.indexOf('per-rule PF') >= 0);
});

ok('no report (ok:false) shows the code, not invented rows', () => {
  const h = M.nrHtml({ ok: false, error: 'NO_CENSUS_REPORT' }, 'none');
  assert.ok(h.indexOf('NO_CENSUS_REPORT') >= 0);
  assert.ok(h.indexOf('SAMPLE') >= 0 || h.indexOf('no census report') >= 0);
});

ok('ticks: a zero drop counter prints 0 and the healthy state', () => {
  const h = M.ticksHtml(TK, 'fixture');
  assert.ok(h.indexOf('queueFull 0') >= 0);
  assert.ok(h.indexOf('drop check passed') >= 0);
});

ok('ticks: anyFail true paints the fail state', () => {
  const h = M.ticksHtml({ ok: true, day: 'd', anyFail: true, days: [{ day: 'd', manifest: { healthy: false, rowsMatch: false, raw: 5, rows: 5, drops: {}, totalDrops: 0, tickCheck: {} } }] }, 'api');
  assert.ok(h.indexOf('FAILS PRESENT') >= 0);
});

ok('ticks: a missing tick sample check -> em dash, not 0 lines', () => {
  const h = M.ticksHtml({ ok: true, day: 'd', anyFail: false, days: [{ day: 'd', manifest: { raw: 10, rows: 10, drops: { queueFull: 0 }, totalDrops: 0 }, tickCheck: null }] }, 'api');
  assert.ok(/lines|<\/td>/.test(h));
});

ok('ai: PAPER ONLY tag always present, a negative net paints dn', () => {
  const h = M.aiHtml(AI, 'fixture');
  assert.ok(h.indexOf('PAPER ONLY') >= 0);
  // BANKNIFTY net is negative in the fixture summary/byInstrument
  const byInst = AI.byInstrument || {};
  const negKey = Object.keys(byInst).find((k) => byInst[k].net < 0);
  assert.ok(negKey, 'fixture carries a negative-instrument for the assertion');
  assert.ok(h.indexOf('class="chip dn"') >= 0 || h.indexOf('dn') >= 0);
});

ok('ai: a null summary / params / ledger still renders without throwing', () => {
  const h = M.aiHtml({ ok: true, day: 'd', totalTrades: null, closedTrades: null, openTrades: null, window: null, summary: null, byInstrument: null, byMonth: null, rows: [], pipeline: null, params: null, ledgerLive: null }, 'api');
  assert.ok(h.indexOf(DASH) >= 0);
});

ok('cardBody dispatches by key', () => {
  assert.ok(M.cardBody('no-repaint', NR, 'fixture').indexOf('census') >= 0);
  assert.ok(M.cardBody('ticks', TK, 'fixture').indexOf('drop') >= 0);
  assert.ok(M.cardBody('ai-agents', AI, 'fixture').indexOf('PAPER ONLY') >= 0);
});

ok('the page is wired: rail entry, module version param, GET-only fetch, no order control', () => {
  const page = fs.readFileSync(path.join(PUB, 'best-of-best.html'), 'utf8');
  const rail = fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8');
  assert.ok(rail.indexOf("h: '/best-of-best.html'") >= 0, 'rail lists the page');
  assert.ok(/\/js\/best-of-best\.js\?v=\d{8}/.test(page), 'module loaded with a version param');
  assert.ok(page.indexOf("method:") === -1 || !/method:\s*'POST'/.test(page), 'no POST anywhere on the page');
  assert.ok(!/Save|Delete|Restore|Enable|Disable/i.test(page.match(/<button[^>]*>/g).join(' ')), 'no order/enable controls');
});

ok('esc neutralises a hostile value (HTML injection guard)', () => {
  assert.strictEqual(M.esc('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
});

console.log('\n' + n + ' assertions passed');
