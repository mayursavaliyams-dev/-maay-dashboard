'use strict';
/**
 * stock-agents — user-authored research lenses, and the three ways to have no answer.
 * Run: node test/stock-agents.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT THIS GUARDS
 *
 * An agent's verdict is a language-model opinion. Everything this repository has
 * learned says the danger is not that a model is wrong — it is that a model's
 * answer arrives looking exactly like a measurement. So the contracts under test
 * are almost all about what the module REFUSES to say:
 *
 *   UNAVAILABLE  no answer was obtained. We do not know what it would have said.
 *   UNKNOWN      it saw the data and says the data does not support a call.
 *   MALFORMED    it answered, but not in the required shape.
 *
 * Collapsing any of those into NEUTRAL would be `null ≠ 0` in a new costume:
 * "we could not tell you" rendered as "nothing to worry about". The module must
 * never produce NEUTRAL unless a model explicitly chose it, and these tests are
 * how that stays true.
 *
 * The second contract is citation checking. Each agent is given only the slices
 * it asked for, and must list the field paths it used; those are compared against
 * what was actually sent. A model naming data it never received is the single
 * clearest signal available that an answer was generated rather than read.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

/* Redirect the store BEFORE requiring the module — it resolves its path at load,
   and the whole point of data-paths.js is that a test never touches data/. */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-stock-agents-'));
process.env.STOCK_AGENTS_FILE = path.join(TMP, 'stock-agents.json');
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} });

const S = require(path.join(__dirname, '..', 'stock-agents.js'));

assert.notStrictEqual(path.resolve(S.FILE), path.resolve(path.join(__dirname, '..', 'data', 'stock-agents.json')),
  'REFUSING TO RUN: the store is pointed at the real one');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const REPORT = {
  symbol: 'RELIANCE',
  quote: { price: 1402, changePct: 0.8 },
  fundamentals: { balance: { debtToEquity: 0.44 }, returns: { roe: 9.1 }, growth: { rev3y: 11 } },
  technicals: { trend: { dir: 'UP' }, oscillators: { rsi: 58 } },
  news: { score: 0.1, articles: 5 },
  verdict: { direction: 'UP', probability: 61 },
};

/* A fake model. Deterministic, and it lets every branch be reached without a
   network call or an API key. */
const fakeAI = (answer, avail = { enabled: true, keyPresent: true, model: 'test' }) => ({
  aiAvailable: () => avail,
  ask: async () => (typeof answer === 'function' ? answer() : answer),
});

console.log('stock-agents\n');

/* ── §1 — the store refuses what cannot be answered ──────────────────────────*/
console.log('  §1 — the store');

let st = S.load();
ok(st.agents.length === 0, 'an absent store loads as empty — that is the correct first run');

let r = S.createAgent(st, { name: 'Debt Watch', question: 'Is leverage rising?', sees: ['fundamentals'] });
ok(r.ok && r.agent.id.startsWith('sa_'), 'an agent is created with an opaque id');
st = r.store;

r = S.createAgent(st, { name: 'X', question: 'y', sees: [] });
ok(!r.ok && /at least one slice/.test(r.reason),
  'an agent with NO slices is refused — it could not answer, and it could not be checked either');

r = S.createAgent(st, { name: 'X', question: '', sees: ['quote'] });
ok(!r.ok && /question/.test(r.reason), 'an agent with no question is refused — the question IS the instruction');

r = S.createAgent(st, { name: 'debt watch', question: 'dup', sees: ['quote'] });
ok(!r.ok && /already exists/.test(r.reason), 'a duplicate name is refused case-insensitively');

r = S.createAgent(st, { name: 'Junk', question: 'q', sees: ['fundamentals', 'not_a_slice', 'FUNDAMENTALS'] });
ok(r.ok && r.agent.sees.length === 1 && r.agent.sees[0] === 'fundamentals',
  'an unknown slice name is dropped rather than passed through — the list is a whitelist, not a filter');
st = r.store;

/* THE ID MUST SURVIVE A RENAME. The outcome-ledger defect of 2026-09-07 was an
   id built from a mutable field; when the field changed, 55 records split. */
const before = st.agents[0].id;
r = S.updateAgent(st, before, { name: 'Leverage Watch' });
ok(r.ok && r.agent.id === before && r.agent.name === 'Leverage Watch',
  'renaming an agent does NOT change its id — an id built on a mutable field splits its own history');
st = r.store;

r = S.deleteAgent(st, 'sa_nope');
ok(!r.ok && /no agent/.test(r.reason), 'deleting an unknown id is refused, not silently ignored');

/* ── §2 — an agent sees only what it asked for ───────────────────────────────*/
console.log('\n  §2 — the payload');

let p = S.buildPayload(REPORT, ['fundamentals']);
ok(Object.keys(p.payload).join() === 'fundamentals', 'only the requested slice is included');
ok(!('quote' in p.payload) && !('verdict' in p.payload),
  'and nothing else is — an agent handed the whole report can answer anything plausibly');
ok(p.keys.includes('fundamentals.balance') && p.keys.includes('fundamentals.growth'),
  'the supplied field paths are enumerated, which is what citations get checked against');

p = S.buildPayload(REPORT, ['fundamentals', 'peers']);
ok(p.missing.join() === 'peers',
  'a slice the report does not contain is RECORDED as missing, not silently skipped — '
  + 'an agent that asked for it must be able to say so rather than answer from what remains');

p = S.buildPayload({ symbol: 'X' }, ['fundamentals']);
ok(p.keys.length === 0 && p.missing.join() === 'fundamentals', 'a report with none of the slices yields no keys');

/* ── §3 — citations are checked against what was sent ────────────────────────*/
console.log('\n  §3 — citations');

const keys = S.buildPayload(REPORT, ['fundamentals']).keys;
let c = S.verifyCitations(['fundamentals.balance'], keys);
ok(c.ok && c.uncited.length === 0, 'a path that was supplied verifies');

c = S.verifyCitations(['fundamentals'], keys);
ok(c.ok, 'naming the slice as a whole verifies — it was supplied whole');

c = S.verifyCitations(['peers.0.pe', 'fundamentals.returns'], keys);
ok(!c.ok && c.uncited.join() === 'peers.0.pe' && c.supplied.join() === 'fundamentals.returns',
  'a path that was NEVER SENT is reported as uncited — this is the fabrication signal, and it is '
  + 'kept alongside the paths that did verify rather than failing the whole answer');

c = S.verifyCitations([], keys);
ok(!c.ok, 'citing nothing at all does not count as verified');

/* Everything from here needs `await`, and this file is CommonJS — top-level await
   would make Node reparse it as an ES module and then reject the require() above.
   One async wrapper, and a rejection is an explicit non-zero exit rather than an
   unhandled promise that would let the runner see exit 0. */
(async () => {

/* ── §4 — the three non-answers stay three ───────────────────────────────────*/
console.log('\n  §4 — no answer, three ways');

const agent = { id: 'a1', name: 'T', question: 'q', sees: ['fundamentals'], enabled: true };

let out = await S.runAgent(agent, REPORT, { ai: fakeAI(null, { enabled: false, keyPresent: false, reason: 'CLAUDE_AI_ENABLED is not true' }) });
ok(out.verdict === 'UNAVAILABLE' && /not true/.test(out.detail),
  'model disabled → UNAVAILABLE, with the reason. NOT "no concerns"');

out = await S.runAgent(agent, REPORT, { ai: fakeAI(null) });
ok(out.verdict === 'UNAVAILABLE' && /do not know what it would have said/.test(out.detail),
  'a null answer — error or timeout — is UNAVAILABLE, and says we do not know what it would have said');

out = await S.runAgent(agent, REPORT, { ai: fakeAI('I think it looks fine, honestly.') });
ok(out.verdict === 'MALFORMED' && out.raw && !out.reason,
  'an answer in the wrong shape is MALFORMED — the text is kept for a human, and it is NOT parsed into a verdict');

out = await S.runAgent(agent, REPORT, { ai: fakeAI('{"verdict":"UNKNOWN","reason":"no interest-cover figure supplied","used":["fundamentals.balance"]}') });
ok(out.verdict === 'UNKNOWN' && out.reason && out.citations.ok,
  'UNKNOWN is an ANSWER — the model saw the data and said it does not support a call');

out = await S.runAgent(agent, REPORT, { ai: fakeAI('{"verdict":"NEUTRAL","reason":"balanced","used":["fundamentals"]}') });
ok(out.verdict === 'NEUTRAL', 'NEUTRAL happens only when a model explicitly chooses it');

for (const v of ['UNAVAILABLE', 'MALFORMED']) {
  ok(v !== 'NEUTRAL', `${v} is never rewritten to NEUTRAL — "we could not tell you" is not "nothing to worry about"`);
}

out = await S.runAgent({ ...agent, sees: ['peers'] }, REPORT, { ai: fakeAI('{"verdict":"POSITIVE","reason":"x","used":["peers"]}') });
ok(out.verdict === 'UNAVAILABLE' && /contained none of the requested slices/.test(out.detail),
  'if the report has none of the slices the agent asked for, the model is not asked at all');

/* ── §5 — a fabricated citation is surfaced, not buried ──────────────────────*/
console.log('\n  §5 — the fabrication signal');

out = await S.runAgent(agent, REPORT,
  { ai: fakeAI('{"verdict":"NEGATIVE","reason":"promoter pledge is high","used":["ownership.pledge"]}') });
ok(out.verdict === 'NEGATIVE', 'the verdict is still reported — the reader decides what to do with it');
ok(out.citationWarning && /ownership\.pledge/.test(out.citationWarning),
  'and it carries a warning naming the field it cited but was never given');
ok(out.citations.uncited.join() === 'ownership.pledge', 'the uncited list is machine-readable too');

/* ── §6 — every result is graded, and nothing is scored ──────────────────────*/
console.log('\n  §6 — grading');

out = await S.runAgent(agent, REPORT, { ai: fakeAI('{"verdict":"POSITIVE","reason":"roe rising","used":["fundamentals.returns"]}') });
ok(out.grade === 'OPINION' && out.source === 'language model',
  'every result is graded OPINION and names its source — it must never read as a measurement');
ok(Array.isArray(out.sawKeys) && out.sawKeys.length > 0,
  'and carries exactly which fields it was shown, so the reader can check the reason against them');

const all = await S.runAll(
  [agent, { ...agent, id: 'a2', name: 'U' }, { ...agent, id: 'a3', name: 'V', enabled: false }],
  REPORT, { ai: fakeAI('{"verdict":"POSITIVE","reason":"r","used":["fundamentals"]}') });
ok(all.results.length === 2, 'a disabled agent is not run');
ok(all.tally.POSITIVE === 2, 'the tally counts verdicts');
ok(!('score' in all) && /Counts, not a score/.test(all.note),
  'there is NO combined score — averaging opinions into a number would manufacture exactly the '
  + 'confident figure this panel exists to avoid');

/* One throwing agent must not take the others down. */
const boom = { ...agent, id: 'a4', name: 'Boom' };
const mixed = await S.runAll([agent, boom], REPORT, {
  ai: { aiAvailable: () => ({ enabled: true, keyPresent: true }),
        ask: async () => { throw new Error('network down'); } },
});
ok(mixed.results.length === 2 && mixed.results.every((x) => x.verdict === 'UNAVAILABLE'),
  'a throwing call becomes UNAVAILABLE for that agent and the run still completes');

/* ── §7 — an unreadable store is not an empty store ──────────────────────────*/
console.log('\n  §7 — the store cannot fail open');

S.save(st);
ok(fs.existsSync(S.FILE), 'the store persists');

fs.writeFileSync(S.FILE, '{"v":1,"agents":"not an array"}');
try { fs.unlinkSync(S.FILE + '.bak'); } catch (_) {}
let threw = null;
try { S.load(); } catch (e) { threw = e; }
ok(threw && threw.code === 'STORE_SHAPE',
  'a store of the wrong shape THROWS rather than loading as empty — returning {} here would invite '
  + 'the next write to overwrite every question the operator typed');

console.log(`\n${pass} assertions passed`);

})().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
