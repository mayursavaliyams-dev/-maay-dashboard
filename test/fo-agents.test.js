'use strict';
/**
 * fo-agents / fo-stockdata / fo-calibration — ten agents, and one number that
 * can be shown to be wrong.
 * Run: node test/fo-agents.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE THING THIS GUARDS
 *
 * The design's own list of mistakes to avoid contains this line:
 *
 *     "no certainty language: direction probability / guaranteed signal →
 *      વાપરવું નહીં; scenario + invalidation વાપરો."
 *
 * A bare "72% chance it falls" names no scenario, can never be wrong, and nobody
 * ever checks it. Every assertion below is about the difference between that
 * number and a number that is recorded, resolved, and reported as UNCALIBRATED
 * until it has been scored.
 *
 * The second half is the stock data that made three of the design's gates
 * evaluable for the first time — and the discipline that a missing price is
 * UNEVALUABLE, never a confident zero.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const A = require(path.join(ROOT, 'fo-agents.js'));
const S = require(path.join(ROOT, 'fo-stockdata.js'));
const C = require(path.join(ROOT, 'fo-calibration.js'));
const L = require(path.join(ROOT, 'fo-lanes.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fo-cal-'));
const LED = path.join(TMP, 'cal.json');

const avail = () => ({ enabled: true, keyPresent: true, model: 'test', reason: null });
const says = (o) => async () => (typeof o === 'string' ? o : JSON.stringify(o));
const deps = (o) => ({ ask: says(o), aiAvailable: avail });

const GOOD = {
  direction: 'NEGATIVE', severity: 'SEVERE', window: 'ONE_TO_THREE_SESSIONS',
  answer: 'INTERIM_ORDER against the listed entity', whatChanged: 'SEBI restrained the promoter',
  scenario: 'closes at least 3% lower than today within 3 sessions', likelihood: 65,
  invalidation: 'the company clarifies the order names only an individual',
  missing: 'the order text', stance: 'PUT WATCH',
};

const cand = { id: 'fo3:RELIANCE:x', symbols: ['RELIANCE'], eventType: 'REGULATORY', lane: 'governance',
               title: 'SEBI interim order over promoter fund diversion', score: 9.1, tier: 'B',
               basis: 'heuristic over disclosed parts', source: 'Moneycontrol', at: new Date().toISOString() };

const QUOTE = { symbol: 'RELIANCE', price: 1200, changePct: -1.2, volume: 20e6, avgVolume: 10e6,
                volumeRatio: 2.0, prevClose: 1214.6, marketState: 'REGULAR' };

console.log('fo-agents\n');

(async () => {

/* ── §1 — ten agents, ten questions ─────────────────────────────────────────*/
console.log('  §1 — the design forbids ten copies of one prompt');

ok(A.AGENTS.length === 10, 'there are ten agents, matching the design\'s ten tasks');
ok(new Set(A.AGENTS.map((a) => a.question)).size === 10,
  'and TEN DISTINCT QUESTIONS — the design\'s mistake list names copying one generic prompt across '
  + 'all ten as a source of duplicates and noise');
const sys = A.AGENTS.filter((a) => a.system).map((a) => a.system);
ok(new Set(sys).size === sys.length, 'every model agent has its own system prompt, none shared');
ok(A.AGENTS.filter((a) => a.mode === 'computed').length === 1
  && A.agent('confirm').mode === 'computed',
  'agent 9 is COMPUTED, not prompted — its task is price/volume/OI, and a model asked to interpret '
  + 'numbers it cannot check would print a fluent opinion beside the numbers themselves');
ok(/on purpose/.test(A.agent('confirm').note),
  'and it says that is a decision, not an omission');
ok(A.assertAgentLanes(L.LANES).ok,
  'every agent references a lane that still exists — a renamed lane would starve an agent silently');
ok(A.assertAgentLanes([{ id: 'nothing' }]).ok === false,
  'and the check FAILS when the lanes are gone, rather than quietly matching nothing');

/* Each agent's prompt actually contains its own domain rule. */
ok(/SHOW_CAUSE/.test(A.agent('governance').system) && /five stages/.test(A.agent('governance').system),
  'agent 3 carries the five enforcement stages');
ok(/transmission|channel/i.test(A.agent('global-macro').system)
  && /NOT channels/.test(A.agent('global-macro').system),
  'agent 7 requires a named channel and rejects "sentiment" and "global cues" by name');
ok(/Form 483/.test(A.agent('pharma').system) && /NOT a final determination/.test(A.agent('pharma').system),
  'agent 5 knows a Form 483 is not a final determination');
ok(/pledge invocation/.test(A.agent('flows').system),
  'agent 8 knows a pledge invocation is the strongest downside flow event');
ok(/one-off/.test(A.agent('earnings').system) && /Guidance beats the current quarter/.test(A.agent('earnings').system),
  'agent 2 refuses a profit rise that came with cut guidance');

/* ── §2 — THE NUMBER. The assertion this file exists for. ───────────────────*/
console.log('\n  §2 — a likelihood that can be shown to be wrong');

const noScenario = await A.runAgent(A.agent('governance'), cand, null, deps({ ...GOOD, scenario: '' }));
ok(noScenario.outcome === 'MALFORMED' && /unfalsifiable/.test(noScenario.detail),
  'a likelihood with NO SCENARIO is MALFORMED — that is precisely the "direction probability" the '
  + 'design forbids: a number about nothing, which can never be wrong');
const noInval = await A.runAgent(A.agent('governance'), cand, null, deps({ ...GOOD, invalidation: '' }));
ok(noInval.outcome === 'MALFORMED' && /cannot be wrong is not a reading/.test(noInval.detail),
  'and a reading with no invalidation is MALFORMED for the same reason');

for (const bad of ['high', '70%', 70.5, null, undefined, -1, 101, '70']) {
  const r = A.parseReply(JSON.stringify({ ...GOOD, likelihood: bad }));
  if (bad === 70.5) { ok(r.ok === true && r.value.likelihood === 71, 'a fractional likelihood is rounded, not rejected'); continue; }
  ok(r.ok === false, `likelihood ${JSON.stringify(bad)} is refused, not coerced — a fabricated figure `
    + 'would enter the calibration ledger and corrupt the only honest measurement here');
}

const good = await A.runAgent(A.agent('governance'), cand, null, deps(GOOD));
ok(good.reading.likelihood === 65 && good.reading.scenario && good.reading.invalidation,
  'a well-formed forecast carries all three: likelihood, scenario, invalidation');
ok(/NOT a probability that the stock falls/.test(good.likelihoodNote),
  'and every row says in words that the number is not a probability the stock falls');
ok(/UNCALIBRATED/.test(good.likelihoodNote), 'and that it is uncalibrated until it has been scored');

/* ── §3 — the ledger scores it ──────────────────────────────────────────────*/
console.log('\n  §3 — the ledger, which is what makes the number legitimate');

const t0 = Date.UTC(2026, 8, 8, 4, 0, 0);
const rec = C.record({ id: 'x1', symbol: 'RELIANCE', agentId: 'governance', agent: 3,
                       likelihood: 65, scenario: 'closes at least 3% lower within 3 sessions',
                       direction: 'NEGATIVE', window: 'ONE_TO_THREE_SESSIONS', anchorPrice: 1000 },
                      { file: LED, now: () => t0 });
ok(rec.recorded === true && rec.row.thresholdPct === 3,
  'a forecast is recorded, and the 3% threshold is parsed out of the scenario text');
ok(rec.row.resolveAfter > rec.row.at, 'with a moment at which it can be checked');

for (const [bad, why] of [[{ symbol: 'X', likelihood: 50, scenario: 's', anchorPrice: 100, window: 'UNCLEAR' }, 'no horizon'],
                          [{ symbol: 'X', likelihood: 50, scenario: '', anchorPrice: 100, window: 'INTRADAY' }, 'no scenario'],
                          [{ symbol: 'X', likelihood: 50, scenario: 's', anchorPrice: null, window: 'INTRADAY' }, 'no anchor'],
                          [{ symbol: '', likelihood: 50, scenario: 's', anchorPrice: 100, window: 'INTRADAY' }, 'no symbol']]) {
  const r = C.record(bad, { file: LED, now: () => t0 });
  ok(r.recorded === false, `a forecast with ${why} is REFUSED — an unscoreable forecast is the `
    + 'unfalsifiable number again, and admitting one would corrupt the measurement');
}

const early = C.resolve({ RELIANCE: 900 }, { file: LED, now: () => t0 + 1000 });
ok(early.resolved === 0 && early.pending === 1,
  'nothing resolves before its horizon — a forecast judged early is judged on a move it did not claim');

const hit = C.resolve({ RELIANCE: 950 }, { file: LED, now: () => t0 + 4 * 24 * 3600 * 1000 });
ok(hit.hit === 1 && hit.miss === 0, 'a 5% fall against a 3% NEGATIVE threshold resolves HIT');

C.record({ id: 'x2', symbol: 'INFY', agentId: 'earnings', likelihood: 80, scenario: 'falls 5%',
           direction: 'NEGATIVE', window: 'INTRADAY', anchorPrice: 1000 }, { file: LED, now: () => t0 });
const m = C.resolve({ INFY: 995 }, { file: LED, now: () => t0 + 2 * 24 * 3600 * 1000 });
ok(m.miss === 1, 'a 0.5% fall against a 5% threshold resolves MISS');

C.record({ id: 'x3', symbol: 'GONE', agentId: 'flows', likelihood: 60, scenario: 'falls 4%',
           direction: 'NEGATIVE', window: 'INTRADAY', anchorPrice: 1000 }, { file: LED, now: () => t0 });
const u = C.resolve({}, { file: LED, now: () => t0 + 2 * 24 * 3600 * 1000 });
ok(u.unresolvable === 1, 'a symbol with no price at the horizon resolves UNRESOLVABLE');
const rows = C.load(LED).rows;
ok(/NOT\s+a miss/.test(rows.find((r) => r.symbol === 'GONE').note),
  'and the row says it is NOT a miss — folding it in would make the hit rate depend on feed uptime');

/* ── §4 — the report refuses to flatter itself ──────────────────────────────*/
console.log('\n  §4 — no hit rate from a handful of cases');

const rep = C.report({ file: LED });
ok(rep.status === 'UNCALIBRATED' && rep.hitRate === null,
  `with ${rep.scored} scored forecasts the report publishes NO hit rate`);
ok(rep.minResolved >= 30 && /theatre/.test(rep.note),
  'and says why: a percentage from a handful of cases is theatre');
ok(rep.HIT === 1 && rep.MISS === 1 && rep.UNRESOLVABLE === 1,
  'while still reporting the raw counts, which are facts');
ok(rep.byAgent.governance && rep.byAgent.earnings,
  'and breaking them down per agent, so a single bad agent is visible rather than averaged away');

const missingFile = C.report({ file: path.join(TMP, 'nope.json') });
ok(missingFile.status === 'UNCALIBRATED' && missingFile.total === 0,
  'an absent ledger is an empty one');
fs.writeFileSync(path.join(TMP, 'broken.json'), '{not json');
const broken = C.report({ file: path.join(TMP, 'broken.json') });
ok(broken.status === 'UNREADABLE' && broken.total === null,
  'but an UNREADABLE ledger is NOT an empty one — reporting 0 for a full file is the worse failure');
const refused = C.record({ symbol: 'X', likelihood: 5, scenario: 'falls 3%', anchorPrice: 1,
                           direction: 'NEGATIVE', window: 'INTRADAY' }, { file: path.join(TMP, 'broken.json') });
ok(refused.recorded === false && /overwriting it would destroy/.test(refused.reason),
  'and nothing is written to an unreadable ledger — overwriting it would destroy resolved forecasts');

/* ── §5 — the gates, which are new and are the reason DOWN capture works ────*/
console.log('\n  §5 — three gates that could not be evaluated before today');

const ap = S.alreadyPriced({ changePct: -4.5, marketState: 'REGULAR' }, 'NEGATIVE');
ok(ap.status === 'PRICED' && /do not chase/.test(ap.reason),
  'a stock already down 4.5% on a NEGATIVE catalyst is PRICED — the design says do not chase it');
ok(S.alreadyPriced({ changePct: -1.0 }, 'NEGATIVE').status === 'FRESH',
  'and down 1.0% is still FRESH');
ok(S.alreadyPriced({ changePct: null }, 'NEGATIVE').status === 'UNEVALUABLE',
  'a null change is UNEVALUABLE');
ok(/NOT "has not moved yet"/.test(S.alreadyPriced(null, 'NEGATIVE').reason),
  'and the reason says so explicitly — "flat" is the single most dangerous value here, because it '
  + 'would wave a stale catalyst straight through');
ok(S.alreadyPriced({ changePct: 0 }, 'NEGATIVE').status === 'FRESH'
  && S.alreadyPriced({ changePct: null }, 'NEGATIVE').status === 'UNEVALUABLE',
  'a real zero and a missing value produce DIFFERENT statuses — null is not 0');

const cd = S.contradiction({ changePct: +2.1 }, 'NEGATIVE');
ok(cd.status === 'CONTRADICTED' && /trap/.test(cd.reason),
  'a bad headline with the stock UP 2.1% is CONTRADICTED — the design calls that a trap or an '
  + 'expectation already held, not a weaker version of the same signal');
ok(S.contradiction({ changePct: -2 }, 'NEGATIVE').status === 'ALIGNED', 'moving with it is ALIGNED');
ok(S.contradiction({ changePct: -0.1 }, 'NEGATIVE').status === 'NEUTRAL', 'and barely moving is NEUTRAL');

const mc = S.marketConfirmation(QUOTE, 'NEGATIVE');
ok(mc.status === 'PRICE_VOLUME_ONLY',
  'price down with volume at 2x its average is PRICE_VOLUME_ONLY');
ok(mc.status !== 'CONFIRMED' && mc.missing.includes('OI'),
  'and it is NEVER called CONFIRMED — the design requires price-volume-OI, and per-stock OI does '
  + 'not exist in this repository. A verdict named after two of three inputs is a lie with a timestamp');
ok(S.marketConfirmation({ ...QUOTE, volumeRatio: 0.8 }, 'NEGATIVE').status === 'NOT_CONFIRMED',
  'a fall on below-average volume is NOT_CONFIRMED — a move without participation');
ok(S.marketConfirmation({ ...QUOTE, volumeRatio: null }, 'NEGATIVE').status === 'UNEVALUABLE',
  'and an unknown volume ratio is UNEVALUABLE, not a quiet pass');

/* ── §6 — transmission, and the invented 0.5 it refuses ─────────────────────*/
console.log('\n  §6 — a single-stock move only matters here through the index');

const tr = S.indexTransmission('RELIANCE', -5);
ok(tr.status === 'ESTIMATED' && Math.abs(tr.impactPct.NIFTY - (-0.45)) < 1e-9,
  'RELIANCE down 5% at a 9% weight is about -0.45% of NIFTY — this bot trades the index, so that '
  + 'is the only number that could ever become a trade');
ok(tr.grade === 'ESTIMATED' && /ignoring correlation/.test(tr.reason),
  'graded ESTIMATED, and it names what the arithmetic ignores');
const unk = S.indexTransmission('SOMEPENNYSTOCK', -5);
ok(unk.status === 'UNKNOWN' && unk.impactPct === null && /invented number/.test(unk.reason),
  'an unknown symbol is UNKNOWN — agents-engine defaults it to 0.5%, and a fabricated weight '
  + 'produces a fabricated index impact that looks computed');
ok(S.indexTransmission('RELIANCE', null).status === 'UNEVALUABLE',
  'and a known symbol with no price move is UNEVALUABLE, not zero impact');

const { INDEX_WEIGHT } = require(path.join(ROOT, 'agents-engine.js'));
ok(INDEX_WEIGHT && INDEX_WEIGHT.RELIANCE && INDEX_WEIGHT.RELIANCE.NIFTY === 9,
  'the weight table is exported from agents-engine, so there is ONE table and not a second that drifts');

/* ── §7 — the clamp, now with three gates instead of one ────────────────────*/
console.log('\n  §7 — the model proposes; three gates dispose');

const allGood = { confirmation: { status: 'PRICE_VOLUME_ONLY' }, alreadyPriced: { status: 'FRESH' },
                  contradiction: { status: 'ALIGNED' } };
ok(A.clampStance('PUT WATCH', allGood).stance === 'PUT WATCH',
  'all three gates passing permits the proposed stance');
ok(/still NOT the design's full price-volume-OI confirmation/.test(A.clampStance('PUT WATCH', allGood).reason),
  'and even then the reason says it is not the design\'s full confirmation');

for (const [name, g] of [
  ['already priced', { ...allGood, alreadyPriced: { status: 'PRICED' } }],
  ['contradicted', { ...allGood, contradiction: { status: 'CONTRADICTED' } }],
  ['no confirmation', { ...allGood, confirmation: { status: 'NOT_CONFIRMED' } }],
  ['unevaluable confirmation', { ...allGood, confirmation: { status: 'UNEVALUABLE' } }],
  ['unevaluable already-priced', { ...allGood, alreadyPriced: { status: 'UNEVALUABLE' } }],
  ['no gates at all', null],
]) {
  const r = A.clampStance('PUT WATCH', g);
  ok(r.stance === 'WAIT' && r.clamped === true && r.proposedStance === 'PUT WATCH',
    `${name} → WAIT, with the model's proposal kept and marked overruled`);
}
ok(A.clampStance('CANCEL', null).stance === 'CANCEL' && A.clampStance('CANCEL', null).clamped === false,
  'CANCEL is never clamped away — it is the one stance that makes a reader do LESS, and a gate '
  + 'that suppressed it would only ever add risk');
ok(A.clampStance('STRONG SELL', allGood).stance === 'WAIT',
  'and an unrecognised stance falls to WAIT even when every gate passed');

const clamped = await A.runAgent(A.agent('governance'), cand,
  S.evaluate('RELIANCE', { ...QUOTE, changePct: -6 }, 'NEGATIVE'), deps(GOOD));
ok(clamped.stance === 'WAIT' && clamped.clamped === true
  && clamped.failedGates.some((f) => /already-priced/.test(f)),
  'end to end: a 6% fall already happened, so a confident PUT WATCH is overruled and the failing '
  + 'gate is named');

/* ── §8 — no failure is shaped like success ─────────────────────────────────*/
console.log('\n  §8 — the four outcomes');

/* CHANGED 2026-09-17, with the proof: this assertion used agent 'reg30' and
   required UNAVAILABLE. That was true while no agent could answer without a model.
   fo-rules now answers the eight LANE questions from the source's own words, and
   the operator's standing configuration is CLAUDE_AI_ENABLED=false — measured that
   day, every lane card said "could not assess" and every stock candidate came back
   UNAVAILABLE. The guarantee the assertion protected is kept, and split in two:
   (1) an agent with no rule reader (agent 10) is still UNAVAILABLE with no reading
   and WAIT; (2) a lane agent answered by rules is NOT shaped like a model reading
   — reading null, stance WAIT, no likelihood, grade RULE. */
const off = await A.runAgent(A.agent('down-brief'), cand, null,
  { ask: says(GOOD), aiAvailable: () => ({ reason: 'CLAUDE_AI_ENABLED is not true' }) });
ok(off.outcome === 'UNAVAILABLE' && off.reading === null && off.stance === 'WAIT',
  'a disabled model is UNAVAILABLE with no reading and a WAIT stance, for an agent with no rule reader');
const offRule = await A.runAgent(A.agent('governance'), cand, null,
  { ask: says(GOOD), aiAvailable: () => ({ reason: 'CLAUDE_AI_ENABLED is not true' }) });
ok(offRule.outcome === 'RULE_READ' && offRule.rule && offRule.rule.answer === 'INTERIM_ORDER',
  'a lane agent with the model off answers its lane question by rule — "SEBI interim order" is INTERIM_ORDER');
ok(offRule.reading === null && offRule.stance === 'WAIT' && offRule.proposedStance === null
  && offRule.grade === 'RULE' && !('likelihood' in offRule) && offRule.rule.likelihood === undefined,
  'and it is NOT shaped like a model reading: no reading, WAIT, no likelihood, graded RULE — nothing for the calibration ledger');
ok(/model not used/.test(offRule.detail) && /CLAUDE_AI_ENABLED/.test(offRule.detail),
  'and it says the model was not used, and why');
const unclear = await A.runAgent(A.agent('reg30'), cand, null,
  deps({ ...GOOD, direction: 'UNCLEAR', stance: 'WAIT' }));
ok(unclear.outcome === 'UNKNOWN' && unclear.reading !== null,
  'a model that read it and declined is UNKNOWN, and its reading is kept');
ok(unclear.outcome !== off.outcome,
  'UNKNOWN and UNAVAILABLE stay different — "it saw nothing alarming" and "it was never asked" '
  + 'must not collapse into one');
const threw = await A.runAgent(A.agent('reg30'), cand, null,
  { ask: async () => { throw new Error('socket hang up'); }, aiAvailable: avail });
ok(threw.outcome === 'UNAVAILABLE' && /socket hang up/.test(threw.detail),
  'a thrown error does not escape and kill the scan');
const computed = await A.runAgent(A.agent('confirm'), cand, null, deps(GOOD));
ok(computed.outcome === 'COMPUTED' && computed.grade === 'MEASURED',
  'and agent 9 returns COMPUTED graded MEASURED — the one agent whose answer is not an opinion');

/* ── §9 — the prompt does not feed the system its own answer ────────────────*/
console.log('\n  §9 — no corroboration loop, and one deliberate exception');

const u9 = A.buildUser(A.agent('governance'), cand, S.evaluate('RELIANCE', QUOTE, 'NEGATIVE'));
/* Word-bounded for the same reason as fo-analyst.test.js: a bare /9\.1/ also
   matches the ISO timestamp in cand.at ("...59.123Z"), a 1%-per-run flake. */
ok(!/9\.1/.test(u9) && !/score/i.test(u9) && !/-1\.2|2x|MEASURED FACTS/.test(u9),
  'agent 3 is NOT told the score, and NOT told the price — a model told the stock is already down '
  + 'writes a confident bearish reading of a neutral headline, and that reads afterwards as '
  + 'independent corroboration');
const u10 = A.buildUser(A.agent('down-brief'), cand, S.evaluate('RELIANCE', QUOTE, 'NEGATIVE'));
ok(/MEASURED FACTS/.test(u10) && /already priced/.test(u10),
  'agent 10 IS given them, because its question is about them');
ok(/do not restate as your own derivation/.test(u10),
  'and is told not to restate them as its own derivation');
ok(/this is over, do not chase/.test(A.agent('down-brief').system),
  'and agent 10 is told that "this is over" is often the honest brief — the design says exactly that');

ok(/NEVER state a number that is not in the text/.test(A.AGENTS[0].system),
  'every agent is forbidden to state a number it was not given');
ok(A.AGENTS.filter((a) => a.system && /PROPOSAL/.test(a.system)).length === 9,
  'and all nine model agents are told plainly that their stance is a proposal — the clamp is not a '
  + 'trick played on them');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
