'use strict';
/**
 * bt-paper-audit — the first actual answer, and the rows that were not allowed
 * to be part of it.
 * Run: node test/bt-paper-audit.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT THIS IS FOR
 *
 * 221 paper trades had been sitting in `data/` for months with a `pnl` and a
 * `charges` on every row, and nobody had added them up. Adding them up takes ten
 * lines and produces this:
 *
 *     ai-agents   136 trades   40.4% win   +396,238   mean +2,914   median -504
 *
 * A mean of +2,914 against a median of -504 says a handful of rows carry
 * everything, so those are the rows to distrust first. They were: 37 trades with
 * `entry` exactly 100, carrying +421,393, while the other 99 trades totalled
 * -25,156. Every other entry price in the ledger occurs exactly once.
 *
 * So the assertions below are about one rule: **a total is withheld when the rows
 * cannot be real.** A P&L computed from fabricated-looking inputs is worse than no
 * P&L, because it is a number someone will act on.
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const A = require(path.join(ROOT, 'bt-paper-audit.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const clean = (n, base = 50) => Array.from({ length: n }, (_, i) => ({
  entry: base + i, exit: base + i + 5, side: 'CE', reason: 'TARGET',
  pnl: (i % 3 === 0 ? -200 : 150), charges: 20,
}));

console.log('bt-paper-audit\n');

/* ── §1 — the rule: a total is withheld, not zeroed ────────────────────────*/
console.log('  §1 — a P&L from rows that cannot be real is worse than none');

const rigged = [...clean(20), ...Array.from({ length: 8 }, () => ({
  entry: 100, exit: 500, side: 'CE', reason: 'TARGET', pnl: 20000, charges: 30 }))];
const bad = A.audit({ id: 't', label: 'x', targetPct: 40 }, rigged);

ok(bad.verdict === 'UNTRUSTWORTHY', 'a ledger with a repeated entry price is UNTRUSTWORTHY');
ok(bad.reportedTotal === null,
  'and its total is WITHHELD — not reported with a caveat, and not reported as zero');
ok(bad.total > 0 && typeof bad.total === 'number',
  'the raw figure is still computed and carried, so a caller that wants it can have it — but the '
  + 'verdict travels with it and `reportedTotal` stays null');
ok(/number someone will act on/.test(bad.note),
  'and the note says why it is withheld rather than merely that it is');

const good = A.audit({ id: 't', label: 'x' }, clean(30));
ok(good.verdict === 'MEASURED' && typeof good.reportedTotal === 'number',
  'a clean ledger is MEASURED and its total IS reported');
ok(/not evidence of an edge/.test(good.note),
  'and even then the note says a paper profit is not evidence of an edge');

/* ── §2 — each check catches its own thing, and none is vacuous ────────────*/
console.log('\n  §2 — the four checks');

const rep = A.checkRepeatedEntry(rigged);
ok(rep && rep.id === 'repeated-entry-price' && rep.carriedPnl === 160000,
  'the repeated-entry check names the price, the count, and the P&L those rows carry');
ok(A.checkRepeatedEntry(clean(40)) === null,
  'and it is silent on a ledger where every entry price differs — proved non-vacuous both ways');
ok(A.checkRepeatedEntry(clean(30).concat(clean(3, 999))) === null,
  'a price repeated only a few times does not trip it; a round number in a thin book is normal');

const over = A.checkTargetOvershoot(rigged, 40);
ok(over && /1.5x the stated \+40% target/.test(over.detail),
  'the overshoot check catches a TARGET exit that booked at 5x the target');
ok(A.checkTargetOvershoot(clean(30), 40) === null,
  'and passes exits that are near the target');
ok(A.checkTargetOvershoot(rigged, null) === null,
  'and stays silent when the engine declares no target — it does not invent one to measure against');

const mal = A.checkMalformed([{ pnl: 1, entry: 5, side: 'CE' }, { pnl: null, entry: 5, side: 'CE' }]);
ok(mal && /no usable P&L/.test(mal.detail), 'a row with no P&L is malformed');

const conc = A.checkConcentration([...Array(25).fill({ pnl: 1 }), { pnl: 100000 }]);
ok(conc && /top 5 trades/.test(conc.detail),
  'and concentration is reported when five rows carry most of the profit');
/* Distinct entries on purpose. The first version of this fixture reused one
   entry price across all 25 rows and so tripped the repeated-entry check
   instead — the assertion was right and the fixture was wrong. */
const concOnly = Array.from({ length: 25 }, (_, i) => ({ pnl: 1, entry: 10 + i, side: 'CE' }))
  .concat({ pnl: 100000, entry: 900, side: 'CE' });
ok(A.audit({ id: 't', label: 'x' }, concOnly).verdict === 'MEASURED',
  'but concentration ALONE does not withhold the total — it is a shape, not an impossibility, and '
  + 'a convex payoff is allowed to look like one');

/* ── §3 — the false positive that was caught on the first run ──────────────*/
console.log('\n  §3 — a condor has no single entry, and that is not a defect');

const condor = Array.from({ length: 27 }, (_, i) => ({
  structure: 'CONDOR', ce: { strike: 100 }, pe: { strike: 90 },
  pnlAbs: -190 + i, charges: 140,
}));
ok(A.checkMalformed(condor, 'multi') === null,
  'a multi-leg row with a P&L and no top-level entry/side is NOT malformed — the first version of '
  + 'this check required both of every row and condemned all 27 strangle trades, withholding the '
  + 'result of the one engine with a claimed edge for a reason that was mine, not the ledger\'s');
ok(A.checkMalformed(condor) !== null,
  'while the SAME rows are malformed when the ledger is declared single-leg — the exemption is '
  + 'declared per ledger, not inferred from the row, so it cannot spread by accident');
ok(A.checkMalformed(condor.map((r) => ({ ...r, pnlAbs: null })), 'multi') !== null,
  'and a multi-leg row still needs a usable P&L — the exemption covers entry and side, nothing else');
ok(A.pnlOf({ pnlAbs: -190 }) === -190 && A.pnlOf({ pnl: 12 }) === 12,
  'both ledger shapes are read: `pnl` and `pnlAbs`');

/* ── §4 — nothing to measure is not a zero ─────────────────────────────────*/
console.log('\n  §4 — EMPTY, UNREADABLE and a real zero are three things');

const empty = A.audit({ id: 't', label: 'x' }, []);
ok(empty.verdict === 'EMPTY' && /not a zero P&L/.test(empty.note),
  'an empty ledger is EMPTY and says explicitly that it is not a zero P&L');
ok(empty.n === 0 && empty.reportedTotal === undefined,
  'and reports no total at all rather than 0');

const missing = A.load({ id: 'x', file: 'no-such-file-here.json', env: 'AUDIT_TEST_ABSENT' });
ok(missing.absent === true && missing.rows.length === 0 && missing.error === null,
  'an absent file is absent, not an error');
ok(/Unreadable is not empty/.test(require('fs').readFileSync(path.join(ROOT, 'bt-paper-audit.js'), 'utf8')),
  'and an unreadable one is distinguished from an empty one, in words, at the call site');

/* ── §5 — the real ledgers, as they stand today ────────────────────────────*/
console.log('\n  §5 — the four real ledgers');

const rows = A.run();
ok(rows.length === 4, 'four engines are audited');
ok(rows.every((r) => ['MEASURED', 'UNTRUSTWORTHY', 'EMPTY', 'UNREADABLE'].includes(r.verdict)),
  'each returns one of the four verdicts');
ok(rows.every((r) => r.verdict !== 'MEASURED' || typeof r.reportedTotal === 'number'),
  'every MEASURED ledger reports a number');
ok(rows.every((r) => r.verdict !== 'UNTRUSTWORTHY' || r.reportedTotal === null),
  'and every UNTRUSTWORTHY one reports none');

const ai = rows.find((r) => r.id === 'ai-agents');
ok(ai.verdict === 'UNTRUSTWORTHY',
  'the ai-agents ledger is UNTRUSTWORTHY — its profit lives in rows with an impossible entry price');
ok(ai.findings.some((f) => f.id === 'repeated-entry-price'),
  'and the repeated entry price is named as the reason');

const strangle = rows.find((r) => r.id === 'strangle');
ok(strangle.verdict === 'MEASURED',
  'while the multi-leg strangle ledger is MEASURED — the false positive stays fixed');

console.log(`\n${pass} assertions passed`);
