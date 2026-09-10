'use strict';
/**
 * fo-monitor — the gate every task in the monitoring design opens with.
 * Run: node test/fo-monitor.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT IS UNDER TEST
 *
 * Not a detector — `agents-engine.detectDealEvents` already is one, and
 * `news-engine` already scores. What is under test is the gate the design opens
 * every one of its ten tasks with: *"only cover stocks currently eligible for NSE
 * equity derivatives"* — and the honesty that has to travel with the result.
 *
 * THE THREE OUTCOMES, AND WHY THE THIRD MATTERS MOST
 *
 *   ELIGIBLE   f === 1
 *   NOT_FO     in the instrument master, f !== 1 — the design says reject
 *   UNKNOWN    not in the master at all
 *
 * UNKNOWN is almost always a RENAME the alias table has not caught. Measured
 * 2026-09-08: `news-engine` still recognises TATAMOTORS and ZOMATO, which are now
 * TMPV and ETERNAL. So the detector alerts under a dead symbol AND is blind to
 * the live one. Folding UNKNOWN into NOT_FO would hide a fixable defect inside a
 * correct-looking rejection.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'fo-monitor.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* A tiny synthetic universe: the behaviour under test is the gate, not the file. */
const uni = new Map([
  ['RELIANCE', { s: 'RELIANCE', f: 1 }],
  ['TMPV', { s: 'TMPV', f: 1 }],
  ['ETERNAL', { s: 'ETERNAL', f: 1 }],
  ['IRCTC', { s: 'IRCTC', f: 0 }],
]);

console.log('fo-monitor\n');

/* ── §1 — the gate ───────────────────────────────────────────────────────────*/
console.log('  §1 — three outcomes, kept apart');

ok(M.gate('RELIANCE', uni).status === 'ELIGIBLE', 'an F&O-eligible symbol passes');
ok(M.gate('reliance', uni).status === 'ELIGIBLE', 'and case does not matter — feeds are inconsistent');
ok(M.gate('IRCTC', uni).status === 'NOT_FO', 'a listed but non-F&O symbol is rejected, as the design requires');
ok(M.gate('TATAMOTORS', uni).status === 'UNKNOWN',
  'a symbol absent from the instrument master is UNKNOWN — NOT merged into NOT_FO');
ok(/renamed/.test(M.gate('TATAMOTORS', uni).reason),
  'and the reason names the likely cause, because a rename is fixable and an ineligibility is not');
ok(M.gate('', uni).status === 'UNKNOWN', 'an empty symbol is refused rather than passed through');

/* ── §2 — the id must survive a re-scan ──────────────────────────────────────*/
console.log('\n  §2 — the id carries nothing mutable');

const detect = (evs) => evs;
const base = { id: 'n1', type: 'M&A / STAKE', eventWeight: 1, impact: 90, weight: 1,
               title: 'ABC to acquire XYZ', stocks: ['RELIANCE'], ts: Date.now() };

const a = M.scan([{ ...base }], detect, uni, { minScore: 0 }).candidates[0];
const b = M.scan([{ ...base, impact: 40 }], detect, uni, { minScore: 0 }).candidates[0];
ok(a && b && a.id === b.id,
  'the SAME event scored differently keeps the SAME id — a score in the id would alert twice for one '
  + 'headline, which is the defect that split 55 records in the outcome ledger on 2026-09-07');
ok(a.score !== b.score, 'while the score itself does move, as it should');
ok(!/\d+\.\d/.test(a.id), 'and no decimal score appears anywhere in the id');

const c = M.scan([{ ...base, stocks: ['TMPV'] }], detect, uni, { minScore: 0 }).candidates[0];
ok(c.id !== a.id, 'a different company is a different alert');

/* ── §3 — the gate actually gates ────────────────────────────────────────────*/
console.log('\n  §3 — what does not get through');

let out = M.scan([{ ...base, stocks: ['IRCTC'] }], detect, uni, { minScore: 0 });
ok(out.candidates.length === 0, 'an event about a non-F&O stock produces NO candidate — not a low-scoring one');
ok(out.rejected.NOT_FO.length === 1, 'and the rejection is recorded, not dropped');

out = M.scan([{ ...base, stocks: ['ZOMATO'] }], detect, uni, { minScore: 0 });
ok(out.candidates.length === 0 && out.rejected.UNKNOWN.length === 1,
  'and a stale alias is rejected AND recorded under its own reason');

out = M.scan([{ ...base, stocks: ['RELIANCE', 'IRCTC'] }], detect, uni, { minScore: 0 });
ok(out.candidates.length === 1 && out.candidates[0].symbols.join() === 'RELIANCE',
  'a mixed event keeps only the eligible symbols');
ok(out.candidates[0].rejectedSymbols.length === 1,
  'and carries what it dropped, so a reader can see the gate worked rather than trusting that it did');

out = M.scan([{ ...base, impact: 0, eventWeight: 0.1, ts: Date.now() - 40 * 3600000 }], detect, uni, { minScore: 8 });
ok(out.candidates.length === 0 && out.rejected.BELOW_THRESHOLD.length === 1,
  'a weak, stale event falls below the threshold and is counted rather than silently discarded');

/* ── §4 — every alert says what tier it came from ────────────────────────────*/
console.log('\n  §4 — the source tier, never omitted');

ok(a.tier === 'B', 'every candidate is labelled Tier B');
ok(/not traced to an exchange/i.test(a.tierNote),
  'and says in words that it is a media headline, not a filing — the design calls Tier B discovery-only');
ok(/NOT a measured/.test(a.basis),
  'and the score says it is a heuristic, not a measured probability of a move');
ok(a.parts && typeof a.parts.eventClass === 'number',
  'and the parts are published, so a reader can disagree with the weighting rather than with a number');

/* ── §5 — materiality behaves ────────────────────────────────────────────────*/
console.log('\n  §5 — the score');

const hi = M.materiality({ eventWeight: 1, impact: 95, sourceWeight: 1, ageMs: 0, symbols: 1 });
const lo = M.materiality({ eventWeight: 0.1, impact: 5, sourceWeight: 0.5, ageMs: 40 * 3600000, symbols: 6 });
ok(hi.score > lo.score, 'a fresh single-name M&A headline outscores a stale six-name sector piece');
ok(hi.score <= 10 && lo.score >= 0, 'the score stays inside 0-10');
ok(M.materiality({ eventWeight: 1, impact: 95, ageMs: 0, symbols: 1 }).score
   > M.materiality({ eventWeight: 1, impact: 95, ageMs: 0, symbols: 5 }).score,
  'and naming five companies scores LOWER than naming one — a sector piece is not a Reg-30 catalyst');

/* ── §6 — coverage is measured, not assumed ──────────────────────────────────*/
console.log('\n  §6 — how much of the universe this can even see');

const cov = M.coverage(uni, ['RELIANCE', 'TATAMOTORS', 'IRCTC']);
ok(cov.fnoTotal === 3, 'the F&O total comes from the universe (RELIANCE, TMPV, ETERNAL)');
ok(cov.detectable === 1 && cov.pct === 33.3, 'and coverage is the fraction actually reachable, computed not stated');
ok(cov.staleAliases.join() === 'TATAMOTORS', 'stale aliases are named');
ok(cov.detectableButNotFo.join() === 'IRCTC', 'and so are detectable symbols that are not F&O');
ok(cov.blindTo === 2, 'and the count it is blind to is reported — 2 of 3 here');

/* The real one, against the real files. Not pinned to a number: the alias table
   and the universe both move, and a test that froze 21.9% would fail the day
   someone improved it. What is pinned is that it is MEASURED and REPORTED. */
const { map } = M.loadUniverse();
const src = fs.readFileSync(path.join(ROOT, 'news-engine.js'), 'utf8');
const aliasSyms = [...src.match(/const STOCKS = \[([\s\S]*?)\n\];/)[1].matchAll(/\['([A-Z0-9&-]+)'/g)].map((x) => x[1]);
const real = M.coverage(map, aliasSyms);
console.log(`      real coverage: ${real.detectable}/${real.fnoTotal} = ${real.pct}%  `
  + `stale: ${real.staleAliases.join(', ') || 'none'}`);
ok(real.fnoTotal > 100, `the real universe has ${real.fnoTotal} F&O names`);
ok(real.pct !== null && real.pct < 100,
  `and the news pipeline reaches ${real.pct}% of them — the number exists and is not 100`);

/* ── §7 — it is wired, without a new clock ───────────────────────────────────*/
console.log('\n  §7 — the wiring');

const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const code = server.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
ok(/require\('\.\/fo-monitor'\)/.test(code), 'server.js requires the monitor');
ok(/\/api\/fo-monitor/.test(code), 'and exposes it, so a run can be read without waiting an hour');
ok(/_foTick % FO_SCAN_EVERY_TICKS/.test(code),
  'and it runs off a COUNTER on the existing 60s tick, not a new setInterval');
ok((code.match(/setInterval\(/g) || []).length <= 16,
  `the timer count did not rise (${(code.match(/setInterval\(/g) || []).length}) — `
  + 'a system with fourteen independent clocks is one nobody can reason about');
ok(/telegram\.send\(/.test(code), 'and a candidate is delivered through the alerter, not console.log');

console.log(`\n${pass} assertions passed`);
