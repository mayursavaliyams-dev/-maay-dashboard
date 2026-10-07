'use strict';
/**
 * fo-lanes — ten lanes, and the four that can actually see anything.
 * Run: node test/fo-lanes.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE THING THIS GUARDS
 *
 * `docs/116` found that five of the design's ten tasks have no source in this
 * repository, and the ones that do read Tier B media, which the design itself
 * calls discovery-only.
 *
 * So the danger is not a lane that misses something. It is ten lanes that all
 * LOOK alive while six are blind — because then a quiet run reads as "nothing
 * happened" when it means "I cannot look". For a monitoring system that is the
 * worst possible failure: it is indistinguishable from working, and it is
 * reassuring.
 *
 * Every assertion below is about keeping those two apart.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const L = require(path.join(ROOT, 'fo-lanes.js'));
const M = require(path.join(ROOT, 'fo-monitor.js'));
const { EVENT_TYPES } = require(path.join(ROOT, 'agents-engine.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const uni = new Map([
  ['RELIANCE', { s: 'RELIANCE', f: 1 }],
  ['SUNPHARMA', { s: 'SUNPHARMA', f: 1 }],
  ['NIFTY', { s: 'NIFTY', f: 1 }],
]);
const now = Date.now();
const detect = (x) => x;
const item = (o) => ({ id: o.id, title: o.title, stocks: o.stocks || [], sectors: o.sectors || [],
                       ts: o.ts ?? now, type: o.type, eventWeight: o.w ?? 1, impact: o.impact ?? 90,
                       weight: 1, summary: o.summary || '' });

console.log('fo-lanes\n');

/* ── §1 — the lane definitions are honest about themselves ───────────────────*/
console.log('  §1 — ten lanes, and what each admits');

ok(L.LANES.length === 10, 'there are ten lanes, matching the design');
ok(L.LANES.every((l) => ['LIVE', 'PARTIAL', 'NO_SOURCE'].includes(l.status)),
  'every lane declares one of three source statuses');
ok(L.LANES.every((l) => typeof l.missing === 'string' && l.missing.length > 40),
  'and every lane says at length what source it is MISSING — that list is the build order');

const s = L.laneSummary();
ok(s.live + s.partial + s.noSource === 10, 'the summary accounts for all ten');
ok(s.live < 10, `only ${s.live} of 10 lanes have a real source — the summary does not flatter itself`);
ok(/cannot look/.test(s.note), 'and the summary itself says what a quiet lane means');

/* ── §2 — the lanes reference event classes that EXIST ───────────────────────*/
console.log('\n  §2 — lanes cannot silently match nothing');

const chk = L.assertLaneTypes(EVENT_TYPES);
ok(chk.ok, `every lane's event classes exist in the live detector${chk.ok ? '' : ': ' + chk.unknown.join(', ')}`);
ok(L.assertLaneTypes([{ type: 'SOMETHING ELSE' }]).ok === false,
  'and the check FAILS when the detector no longer has them — a renamed EVENT_TYPE would '
  + 'otherwise make a lane match nothing, silently, forever');

/* ── §3 — NO_SOURCE never produces a candidate, and says why ─────────────────*/
console.log('\n  §3 — a blind lane is not a quiet lane');

/* CHANGED 2026-09-17: brokerage was the fixture for "a NO_SOURCE lane", because it
   was declared NO_SOURCE. It is now PARTIAL on measured evidence ("target price" in
   70 archive headlines, "upgrade" in 53 — fo-lanes.js). Status is now COMPUTED from
   source health, so the guarantee is tested where it now lives: whichever lane the
   computation calls NO_SOURCE returns nothing and says it could not look. */
const loud = [item({ id: 'x', title: 'Jefferies upgrades RELIANCE, target raised to 1800',
                     stocks: ['RELIANCE'], type: 'M&A / STAKE' })];
const brokerage = M.runLane(L.lane('brokerage'), loud, detect, uni, { now, status: 'NO_SOURCE' });
ok(brokerage.candidates.length === 0, 'a lane computed NO_SOURCE returns no candidate even for a matching headline');
ok(brokerage.cannotLook === true, 'and it says cannotLook — the flag a reader needs');
ok(/NO SOURCE/.test(brokerage.note), 'and the note says so in words');
const brkPartial = M.runLane(L.lane('brokerage'), loud, detect, uni, { now });
ok(brkPartial.candidates.length === 0 && !brkPartial.cannotLook,
  'and while PARTIAL it still takes NOTHING that was not built for it — an M&A-typed headline is not a broker event');

const reg30 = M.runLane(L.lane('reg30'), [], detect, uni, { now });
ok(reg30.candidates.length === 0 && !reg30.cannotLook,
  'while a LIVE lane with no news returns no candidate and does NOT claim it could not look — '
  + 'that is the distinction the whole file exists for');

/* ── §4 — lanes filter to their own subject ─────────────────────────────────*/
console.log('\n  §4 — each lane sees its own events');

const mixed = [
  item({ id: 'a', title: 'ABC to acquire XYZ for 5000 cr', stocks: ['RELIANCE'], type: 'M&A / STAKE' }),
  item({ id: 'b', title: 'SEBI probe into promoter fund diversion', stocks: ['RELIANCE'], type: 'REGULATORY', w: 0.85 }),
  item({ id: 'c', title: 'USFDA issues Form 483 at Halol plant', stocks: ['SUNPHARMA'], type: 'REGULATORY', w: 0.85 }),
];

const r1 = M.runLane(L.lane(1), mixed, detect, uni, { now });
ok(r1.candidates.length === 1 && /acquire/.test(r1.candidates[0].title),
  'lane 1 takes the M&A headline and not the two regulatory ones');

const r3 = M.runLane(L.lane(3), mixed, detect, uni, { now });
ok(r3.candidates.length === 1 && /SEBI probe/.test(r3.candidates[0].title),
  'lane 3 takes the SEBI probe — the REGULATORY class is shared, so it narrows by keyword');
ok(!r3.candidates.some((c) => /Form 483/.test(c.title)),
  'and does NOT take the FDA one, which is an approval-shaped event in the same class');

const r5 = M.runLane(L.lane(5), mixed, detect, uni, { now });
ok(r5.candidates.length === 1 && /483/.test(r5.candidates[0].title),
  'lane 5 takes the FDA one, from the same shared class');

ok(r1.candidates[0].id.startsWith('fo1:') && r3.candidates[0].id.startsWith('fo3:'),
  'ids are namespaced per lane, so the same headline in two lanes is two alerts and not one collision');

/* ── §5 — a PARTIAL lane says its silence means nothing ─────────────────────*/
console.log('\n  §5 — PARTIAL says so on every run');

/* CHANGED 2026-09-17: lane 3 was the PARTIAL fixture; SEBI orders now reach it, so
   it is declared LIVE. The PARTIAL fixture is lane 2, which has no primary source. */
const r2 = M.runLane(L.lane('earnings'), [], detect, uni, { now });
ok(L.lane('earnings').status === 'PARTIAL' && /cannot look/.test(r2.note),
  'a PARTIAL lane\'s note says a quiet run means "I cannot look"');
ok(/LIVE \(0 primary, 1 media/.test(r1.note),
  'and a LIVE lane says how many of this run\'s events were primary and how many media — a LIVE badge over media-only events is stated, not hidden');

/* ── §6 — sector lanes do not pretend to be gated ───────────────────────────*/
console.log('\n  §6 — the lanes that are not about symbols');

const macro = [item({ id: 'm', title: 'RBI holds repo rate, signals liquidity support',
                      sectors: ['Banks'], stocks: [], type: 'REGULATORY', w: 0.85 })];
const r6 = M.runLane(L.lane('india-macro'), macro, detect, uni, { now });
ok(r6.candidates.length === 1, 'a sector lane produces a hit with no F&O symbol at all');
ok(/NOT APPLICABLE/.test(r6.candidates[0].gate),
  'and states that the F&O gate does not apply, rather than quietly skipping it — '
  + 'a reader who knows every other lane is gated will assume this one is too');

/* ── §7 — lane 9 refuses to confirm what it cannot see ──────────────────────*/
console.log('\n  §7 — confirmation, and its honest limit');

const stockCand = [{ id: 'fo1:RELIANCE:x', symbols: ['RELIANCE'] }];
const c1 = M.confirmLane(stockCand, { index: { NIFTY: { changePct: 1.2 } } });
ok(c1.rows[0].verdict === 'UNEVALUABLE',
  'a SINGLE-STOCK catalyst is UNEVALUABLE — this repository has an index chain only');
ok(/not "not confirmed"/.test(c1.rows[0].reason),
  'and the reason distinguishes "not measured" from "not confirmed", which are different claims');

const idxCand = [{ id: 'fo1:NIFTY:x', symbols: ['NIFTY'] }];
ok(M.confirmLane(idxCand, { index: { NIFTY: { changePct: 0.05 } } }).rows[0].verdict === 'NOT_CONFIRMED',
  'an index catalyst with a flat index is NOT_CONFIRMED');
const moving = M.confirmLane(idxCand, { index: { NIFTY: { changePct: 1.4 } } }).rows[0];
ok(moving.verdict === 'MOVING', 'and with a real move it is MOVING');
ok(moving.verdict !== 'CONFIRMED' && /not CONFIRMED/.test(moving.note),
  'MOVING is deliberately NOT called CONFIRMED — direction agreement is not computed, and pairing '
  + 'two weak signals would produce a confident-looking one');
ok(M.confirmLane(idxCand, null).rows[0].verdict === 'UNEVALUABLE',
  'and with no quote at all it is UNEVALUABLE, not NOT_CONFIRMED');

/* ── §8 — the commander carries the field it ranked over ────────────────────*/
console.log('\n  §8 — ranking, with the blindness attached');

const laneResults = [
  { lane: { n: 1, id: 'reg30', status: 'LIVE' }, candidates: [
      { id: 'a', symbols: ['RELIANCE'], score: 9.1, lane: 'reg30' },
      { id: 'b', symbols: ['SUNPHARMA'], score: 8.7, lane: 'reg30' },
      { id: 'c', symbols: ['RELIANCE'], score: 8.2, lane: 'reg30' }] },
  { lane: { n: 4, id: 'brokerage', status: 'NO_SOURCE' }, candidates: [], cannotLook: true },
  { lane: { n: 5, id: 'pharma', status: 'PARTIAL' }, candidates: [] },
];
const cmd = M.commanderLane(laneResults, { minScore: 8.5 });
ok(cmd.top.length === 2, 'it returns at most two');
ok(cmd.top[0].score >= cmd.top[1].score, 'ranked by score');
ok(!cmd.top.some((c) => c.score < 8.5), 'and nothing below the 8.5 threshold reaches the top');
ok(cmd.afterDedupe < cmd.consideredCandidates,
  'two candidates on the same symbol collapse to one — the same event reaching two lanes is one alert');
ok(cmd.field.blindLanes.length === 2 && /brokerage/.test(cmd.field.blindLanes.join()),
  'the field names which lanes could not look');
ok(/could not look/.test(cmd.note),
  'and the note says so beside the ranking — a confident top-2 from a blind field is the most '
  + 'misleading thing this system could produce');

const none = M.commanderLane([laneResults[1]], { minScore: 8.5 });
ok(none.top.length === 0 && /not\s+evidence that nothing happened/.test(none.note),
  'and an empty top-2 explicitly refuses to mean "nothing happened"');

/* ── §9 — the wiring uses symbols that EXIST ────────────────────────────────
 *
 * Two invented names were caught here while writing this: a `_lastIndexQuotes`
 * variable that is in no file, and `getMeta().underlyingKey`, which getMeta does
 * not return. Both would have produced a lane 9 that looked wired and was
 * permanently UNEVALUABLE. */
console.log('\n  §9 — no invented symbols');

const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const code = server.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

ok(!/_lastIndexQuotes/.test(code), 'server.js does not read a _lastIndexQuotes that exists nowhere');
ok(/instrumentRegistry\.INSTRUMENTS/.test(code),
  'it takes underlyingKey from INSTRUMENTS, which carries it');
ok(!/getMeta\([^)]*\)\s*\|\|\s*\{\}\)\.underlyingKey/.test(code),
  'and NOT from getMeta, which returns a curated subset without it');

const reg = require(path.join(ROOT, 'instrument-registry.js'));
for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX']) {
  ok(!!((reg.INSTRUMENTS || {})[inst] || {}).underlyingKey,
    `${inst} resolves to a real broker key through the path server.js actually uses`);
  ok(!((reg.getMeta(inst) || {}).underlyingKey),
    `and getMeta(${inst}) does NOT carry it — which is why the first version would have failed silently`);
}

ok(/foLanes\.assertLaneTypes/.test(code),
  'and the scan re-checks every run that its lanes reference event classes the detector still has');

/* ── §10 — the status is computed from the sources, not typed ──────────────────
 *
 * Until 2026-09-17 the page said "PARTIAL — missing: SEBI orders / RBI press
 * releases" about feeds that were answering every scan. */
console.log('\n  §10 — status follows the sources');

ok(L.assertLaneSources().ok, 'every source a lane declares exists — a typo would read as a permanently failing source');
ok(L.LANES.filter((l) => !l.confirmLane && !l.commanderLane).every((l) => Array.isArray(l.sources) && l.sources.length),
  'every detection lane declares the sources it reads');

const allOk = Object.fromEntries(Object.keys(L.SOURCES).map((k) => [k, { ok: true, lastOkAt: now }]));
const gov = L.laneStatusNow(L.lane('governance'), allOk);
ok(gov.status === 'LIVE' && gov.evaluated && /SEBI/.test(gov.why), 'with SEBI answering, governance is LIVE and says which source made it so');

const sebiDown = { ...allOk, sebi: { ok: false, reason: 'HTTP_503' } };
const govDown = L.laneStatusNow(L.lane('governance'), sebiDown);
ok(govDown.status === 'PARTIAL' && govDown.degraded === true,
  'with SEBI failing and media answering it drops to PARTIAL, flagged degraded — a LIVE badge does not outlive its source');
ok(/^NOT READING NOW — SEBI/.test(govDown.missingNow) && /HTTP_503/.test(govDown.missingNow),
  'and the failing source leads the missing sentence, with its reason');

const nothing = Object.fromEntries(Object.keys(L.SOURCES).map((k) => [k, { ok: false, reason: 'down' }]));
ok(L.laneStatusNow(L.lane('flows'), nothing).status === 'NO_SOURCE', 'with nothing answering, a lane is NO_SOURCE');

ok(L.laneStatusNow(L.lane('earnings'), allOk).status === 'PARTIAL',
  'earnings can NOT be LIVE even with every source healthy — it has no primary source, and a working NSE feed does not change that');
ok(L.laneStatusNow(L.lane('brokerage'), allOk).status === 'PARTIAL', 'nor can brokerage: media only');

const unevaluated = L.laneStatusNow(L.lane('governance'), null);
ok(unevaluated.evaluated === false && /NOT EVALUATED/.test(unevaluated.why),
  'before any scan the declared status is shown AND marked not evaluated — a claim about the design, not about now');

const sum = L.laneSummary({ governance: 'PARTIAL', flows: 'NO_SOURCE' });
ok(sum.computed === true && sum.noSource >= 1 && /answering at the last scan/.test(sum.note),
  'the summary counts computed statuses when given them, and says so');

/* ── §11 — keywords are whole words (regressions from the 64-day archive) ─────
 *
 * Substring matching let in 274 of lane 3's 357 events and 111 of lane 7's 147. */
console.log('\n  §11 — a keyword is a word, not a fragment');

const ev = (title, type) => ({ id: title.slice(0, 20), title, type });
ok(!M.laneMatches(L.lane('governance'), ev('Kratikal Tech IPO day 1: GMP signals over 20% listing pop, subscription status, price band', 'REGULATORY')),
  '"price band" is not "ban" — lane 3 no longer takes IPO headlines');
ok(!M.laneMatches(L.lane('governance'), ev('Fino Payments Bank gets RBI nod for extension of tenure', 'REGULATORY')),
  '"Bank" is not "ban"');
ok(M.laneMatches(L.lane('governance'), ev('Sebi bans 221 entities for up to 7 years', 'REGULATORY')),
  'while "Sebi bans" still is');
ok(!M.laneMatches(L.lane('global-macro'), ev('Tamil Nadu based Stalwart People Services files DRHP for Rs 150 crore IPO')),
  '"Stalwart" is not "war"');
ok(!M.laneMatches(L.lane('global-macro'), ev('Sebi imposes Rs 1 crore penalty on CDSL over 2022 malware attack')),
  'nor is "malware"');
ok(!M.laneMatches(L.lane('global-macro'), ev('Fedbank Financial board raises borrowing limit to Rs 23,000 crore')),
  '"Fedbank" is not "fed"');
ok(!M.laneMatches(L.lane('india-macro'), ev('Triveni Turbine drops after Q1 PAT declines 21% YoY to Rs 51 cr')),
  '"Turbine" is not "rbi"');
ok(!M.laneMatches(L.lane('india-macro'), ev('Smallcap company announces 1:10 stock split 7 days after listing on market')),
  '"split" is not "pli"');
ok(M.laneMatches(L.lane('flows'), ev('Y Combinator sells Meesho shares worth Rs 970 crore in block deals', 'CAPITAL')),
  'but the plural "block deals" IS flows — the first whole-word list lost five of these until plurals were listed');
ok(!M.laneMatches(L.lane('flows'), ev('Aditya Infotech up 3% as MOFSL turns bullish on growing surveillance mkt', 'CAPITAL')),
  '"MOFSL" is not "OFS"');

/* ── §12 — a source that states its lane is not re-guessed ──────────────────── */
console.log('\n  §12 — laneHint');

const deal = { id: 'nsedeal:x', title: 'BLOCK DEAL — RELIANCE BUY 100 @ 2500 (X)', type: 'CAPITAL', eventType: 'CAPITAL', laneHint: 'flows' };
ok(M.laneMatches(L.lane('flows'), deal) && !M.laneMatches(L.lane('reg30'), deal),
  'an NSE deal reaches flows and NOT lane 1 — a third party\'s trade is not the company\'s corporate action');
const rbiEv = { id: 'rbi:x', title: 'RBI — Reserve Bank of India (Priority Sector Lending) Third Amendment Directions, 2026', laneHint: 'india-macro', tier: 'A1' };
const r6b = M.runLane(L.lane('india-macro'), [rbiEv], detect, uni, { now });
ok(r6b.candidates.length === 1 && r6b.candidates[0].tier === 'A1',
  'an RBI direction reaches lane 6 carrying tier A1 — the sector lane no longer stamps every hit "media headline"');
ok(r6b.candidates[0].rule && r6b.candidates[0].rule.answer === 'DECIDED',
  'and carries its rule reading: an amendment direction is DECIDED');
ok(r6b.ruleTally && r6b.ruleTally.read === 1 && r6b.ruleTally.byAnswer.DECIDED === 1,
  'the lane tallies what it read, so a quiet lane still says what it saw');
const brkEv = { id: 'brk:1', title: 'Apollo Tyres shares jump after UBS upgrades stock to Buy from Neutral', laneHint: 'brokerage' };
ok(M.laneMatches(L.lane('brokerage'), brkEv) && !M.laneMatches(L.lane('reg30'), brkEv),
  'a broker event reaches lane 4 only');

console.log(`\n${pass} assertions passed`);
