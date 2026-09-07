/* pop-auto-safety — the two things auto paper must never do.
 * Run: node test/pop-auto-safety.test.js
 *
 * @test:regression @test:failure @test:unit
 *
 * WHY THIS EXISTS (inspected 2026-09-02, docs/110)
 *
 *   F1  /api/pop/auto-paper builds a deterministic autoKey, sellPoP() stored it,
 *       and nothing read it back. sellPoP ended in an unconditional _book.push().
 *       The route's instrument-level guard caught the common case; a re-fired
 *       alert after the first structure CLOSED, and two requests that both read
 *       an empty book, were not caught.
 *
 *   F2  The route opened legs in a loop and returned 403 BLOCKED on the first
 *       refusal — leaving already-opened legs in the book. A two-leg strangle
 *       became a NAKED SHORT while the caller was told nothing had happened.
 *       This is the inverse of the discipline execution-layer.test.js already
 *       holds ("one failed leg makes the whole run PARTIAL, not a success with a
 *       footnote"), and it is the more dangerous direction.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

/* Point the ledger at a disposable file BEFORE requiring the module — it reads
   the book at load time. The first run of this file wrote into the real
   data/pop-book.json and left an UNWOUND test row in the operator's ledger. */
process.env.POP_BOOK_FILE = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), 'popbook-')), 'pop-book.json');

const P = require('../pop-seller.js');

let failures = 0;
function t(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failures++; console.log(`  ✗ ${name}\n      ${e.message}`); }
}

/* NIFTY is registry-enabled, so lotSize() resolves and these open for real in
 * the module-global book. Every test closes what it opens. */
const INST = 'NIFTY';
const open = (over = {}) => P.sellPoP({
  inst: INST, side: 'SELL_CE', strike: 25000, type: 'CE', premium: 40,
  tradeMode: 'paper', auto: true, source: 'test', ...over,
});
const cleanup = (ids) => ids.forEach((id) => P.closePoP(id, 0));

console.log('\n§1 — duplicate autoKey');

t('a second structure under an open autoKey is refused with DUPLICATE', () => {
  const key = `dup-${Date.now()}`;
  const first = open({ autoKey: key });
  assert.ok(first.ok, `the first open should succeed: ${first.reason || ''}`);

  const second = open({ autoKey: key, strike: 25100 });
  assert.strictEqual(second.ok, false, 'the second is refused');
  assert.strictEqual(second.code, 'DUPLICATE', 'and is refused AS a duplicate, not as some other failure');
  assert.ok(second.existing.includes(first.position.id), 'the reason names the id already open, so it can be acted on');

  cleanup([first.position.id]);
});

t('once the first structure is closed the same autoKey may open again', () => {
  const key = `reuse-${Date.now()}`;
  const a = open({ autoKey: key });
  cleanup([a.position.id]);
  const b = open({ autoKey: key });
  assert.ok(b.ok, 'a closed structure no longer blocks its key — the guard is about OPEN positions, not history');
  cleanup([b.position.id]);
});

t('the legs of ONE structure share the key on purpose', () => {
  const key = `legs-${Date.now()}`;
  const l1 = open({ autoKey: key, allowDuplicateAutoKey: true, structureId: 's1', legIndex: 0, legCount: 2 });
  const l2 = open({ autoKey: key, allowDuplicateAutoKey: true, structureId: 's1', legIndex: 1, legCount: 2, type: 'PE', side: 'SELL_PE', strike: 24000 });
  assert.ok(l1.ok && l2.ok, 'both legs open — sharing a key is what the key is FOR');
  assert.strictEqual(l1.position.structureId, l2.position.structureId, 'and they are joinable');
  assert.strictEqual(l1.position.legCount, 2, 'each leg knows how many there should be');
  cleanup([l1.position.id, l2.position.id]);
});

console.log('\n§2 — an over-long autoKey is refused, not trimmed');

t('a key past the stored width is refused rather than silently truncated', () => {
  const long = 'x'.repeat(P.AUTOKEY_MAX + 1);
  const r = open({ autoKey: long });
  assert.strictEqual(r.ok, false, 'refused');
  assert.ok(/refused rather than truncated/.test(r.reason),
    'two alerts agreeing for the first 200 characters would otherwise become one structure');
  assert.strictEqual(P.validateSell({ inst: INST, premium: 40, autoKey: long }).ok, false,
    'and validateSell refuses it too, so the route never opens leg 1 before finding out');
});

console.log('\n§3 — validate before opening');

t('validateSell decides everything sellPoP would, and opens nothing', () => {
  const before = P.getBook().length;
  assert.strictEqual(P.validateSell({ inst: INST, premium: 40 }).ok, true, 'a good leg validates');
  assert.strictEqual(P.validateSell({ inst: INST, premium: 0 }).ok, false, 'a zero premium is refused');
  assert.strictEqual(P.validateSell({ inst: 'NOSUCHINDEX', premium: 40 }).ok, false, 'an unknown instrument is refused');
  assert.strictEqual(P.validateSell({ inst: INST, premium: 40, tradeMode: 'live' }).ok, false, 'live is refused');
  assert.strictEqual(P.getBook().length, before, 'and NOTHING was opened while deciding');
});

t('a zero premium is refused, because every later rupee is priced off it', () => {
  const r = open({ premium: 0 });
  assert.strictEqual(r.ok, false);
  assert.ok(/positive number/.test(r.reason));
});

console.log('\n§4 — unwind leaves an audit trail, not a hole');

t('unwinding marks the rows UNWOUND and never deletes them', () => {
  const sid = `s-${Date.now()}`;
  const l1 = open({ autoKey: `u-${Date.now()}`, allowDuplicateAutoKey: true, structureId: sid, legIndex: 0, legCount: 2 });
  const before = P.getBook().length;

  const r = P.unwindStructure(sid, 'leg 2 refused: test');
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.ids, [l1.position.id], 'the open leg was unwound');
  assert.strictEqual(P.getBook().length, before,
    'the row count is unchanged — a ledger that deletes its mistakes cannot be audited');

  const row = P.getBook().find((p) => p.id === l1.position.id);
  assert.strictEqual(row.status, 'UNWOUND', 'the row says what happened to it');
  assert.ok(row.unwindReason.includes('leg 2 refused'), 'and why');
  assert.ok(row.unwoundAt, 'and when');

  assert.strictEqual(P.openByAutoKey(row.autoKey).length, 0,
    'an unwound structure no longer blocks its own key — it is not open');
});

console.log('\n§5 — undefined risk reaches the LEDGER, not just the screen');

t('the builder declares what it actually is', () => {
  const s = P.buildIronCondor({ inst: INST, spot: 24000, chainStrikes: [], minPoP: 70 });
  assert.ok(s && s.legs.length === 2, 'two legs');
  assert.ok(s.legs.every((l) => l.action === 'SELL'), 'both SELL — there are no protective wings');
  assert.strictEqual(s.structureType, 'SHORT_STRANGLE', 'so it says short strangle, whatever the function is called');
  assert.strictEqual(s.definedRisk, false, 'and that the risk is not defined');
  assert.strictEqual(s.maxLoss, null,
    'maxLoss is null, not a big number and not 0 — with no wings there is no wing width to compute it from');
});

t('an uncovered short is labelled in the position row itself', () => {
  const r = open({ autoKey: `risk-${Date.now()}`, definedRisk: false });
  assert.strictEqual(r.position.definedRisk, false, 'the row records it');
  assert.ok(/not capped/.test(r.position.riskNote), 'with a sentence a reader does not have to decode');
  cleanup([r.position.id]);
});

t('a row with no risk information says nothing rather than guessing', () => {
  const r = open({ autoKey: `norisk-${Date.now()}` });
  assert.strictEqual('definedRisk' in r.position, false,
    'an absent label is absent — defaulting it to true would mark every legacy row as safe, '
    + 'and defaulting to false would invent a risk claim nobody made');
  cleanup([r.position.id]);
});

console.log('\n§6 — the route, by inspection');

t('/api/pop/auto-paper validates every leg before opening any', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const route = src.slice(src.indexOf("app.post('/api/pop/auto-paper'"), src.indexOf("app.post('/api/pop/payoff'"));

  assert.ok(/validateSell\(/.test(route), 'it calls validateSell');
  assert.ok(route.indexOf('validateSell(') < route.indexOf('popSeller.sellPoP('),
    'and it does so BEFORE the first sellPoP — the order is the whole fix');
  assert.ok(/action: 'PARTIAL_UNWOUND'/.test(route) && /unwindStructure\(/.test(route),
    'a mid-way failure unwinds and says PARTIAL_UNWOUND, never BLOCKED with legs left open');
  assert.ok(/action: 'DUPLICATE'/.test(route), 'a repeat structure answers DUPLICATE');
  assert.ok(/structureId/.test(route) && /legCount: structure\.legs\.length/.test(route),
    'every opened leg carries its structure and its size');
});

t('the auto route is paper-only, and the literal is pinned here', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const route = src.slice(src.indexOf("app.post('/api/pop/auto-paper'"), src.indexOf("app.post('/api/pop/payoff'"));
  assert.ok(/tradeMode: 'paper'/.test(route), "the route hardcodes tradeMode: 'paper'");
  assert.ok(!/tradeMode: *['\"]live/.test(route), 'and never names live');
  assert.ok(!/confirmLive/.test(route), 'and cannot pass the second live key even if asked to');
});

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} — ${failures} failing`);
process.exit(failures === 0 ? 0 : 1);
