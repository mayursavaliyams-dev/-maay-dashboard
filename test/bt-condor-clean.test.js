'use strict';
/**
 * bt-condor-clean — the condor priced without look-ahead, and what it refuses to price.
 * Run: node test/bt-condor-clean.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT THIS SCRIPT IS FOR
 *
 * `strangle-engine.js` runs a forced iron condor at ₹7 lakh, and until 2026-09-08
 * there was no valid backtest of that structure: `bt-strangle-tailsafe.js`, the
 * only script that prices wings, chooses its strikes from the day's CLOSING level
 * and opens them at the same day's OPEN. `bt-condor-clean.js` is the same question
 * asked correctly — the strike comes from the PRIOR session.
 *
 * WHAT IS TESTED HERE
 *
 * Not the answer. The answer is in docs/115 and it is a measurement, not an
 * invariant — re-running it on more data should be allowed to change it, and a
 * test that pinned "-0.4 points" would make new data look like a regression.
 *
 * What is tested is the machinery that makes the answer trustworthy:
 *
 *   1. the strike is taken from the prior session and NOT from today's close;
 *   2. an unpriced or untraded leg produces null, never a number;
 *   3. the four charge legs are all applied;
 *   4. the weekly/monthly classifier is IMPORTED, not re-derived.
 *
 * (2) is the one that would silently corrupt a result: a contract that never
 * traded has an "open" that is a carried reference price, not a price anyone could
 * transact at. Pricing it produces a plausible number from a fill that could not
 * have happened.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BT = require(path.join(ROOT, 'bt-condor-clean.js'));
const { C, STEP, seriesOf } = require(path.join(ROOT, 'bt-expiry-buy-vs-sell.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* A settling-chain row in UDiFF column order, filled only where the pricer looks. */
const row = (strike, right, { open, close, vol = 1000 }) => {
  const r = new Array(30).fill('');
  r[C.strike] = String(strike); r[C.right] = right;
  r[C.open] = open === null ? '' : String(open);
  r[C.close] = close === null ? '' : String(close);
  r[C.vol] = String(vol);
  return r;
};

/* ATM 24000, otmPct 1.5% → off = round(360/50)*50 = 350. Shorts 24350 / 23650,
   wings 200 points beyond: 24550 / 23450. */
const ATM = 24000;
const OFF = Math.round((ATM * (BT.OTM_PCT / 100)) / STEP) * STEP;

const chain = (over = {}) => ({
  settling: [
    row(ATM + OFF, 'CE', over.sCe || { open: 40, close: 10 }),
    row(ATM - OFF, 'PE', over.sPe || { open: 35, close: 8 }),
    row(ATM + OFF + BT.WING_PTS, 'CE', over.lCe || { open: 12, close: 2 }),
    row(ATM - OFF - BT.WING_PTS, 'PE', over.lPe || { open: 10, close: 1 }),
  ].filter((r, i) => !(over.drop || []).includes(['sCe', 'sPe', 'lCe', 'lPe'][i])),
});

console.log('bt-condor-clean\n');

/* ── §1 — it prices what it can ──────────────────────────────────────────────*/
console.log('  §1 — pricing');

const naked = BT.priceOne(chain(), ATM, { wings: false });
ok(naked !== null, 'a fully priced chain gives a naked result');
ok(Math.abs(naked.perUnit - ((40 - 10) + (35 - 8))) < 1e-9,
  'the short legs collect the open and pay back the close (30 + 27 = 57 points)');
ok(Math.abs(naked.credit - 75) < 1e-9, 'the credit is the two opens (40 + 35)');
ok(naked.charges > 0, 'charges are applied and are positive');

const condor = BT.priceOne(chain(), ATM, { wings: true });
ok(condor !== null, 'and a condor result when the wings exist');
ok(Math.abs(condor.perUnit - (57 + (2 - 12) + (1 - 10))) < 1e-9,
  'the long wings pay the open and recover the close, so they SUBTRACT here (57 − 10 − 9 = 38)');
ok(Math.abs(condor.credit - (75 - 22)) < 1e-9, 'the credit is net of what the wings cost (75 − 22 = 53)');
ok(condor.charges > naked.charges,
  'four legs cost more in charges than two — the wings are not free at the broker either');
ok(Math.abs(condor.capped - (BT.WING_PTS - condor.credit)) < 1e-9,
  'the capped loss is wing width minus net credit — the structural reason wings exist');

/* ── §2 — what it REFUSES to price ───────────────────────────────────────────*/
console.log('\n  §2 — refusals');

ok(BT.priceOne(chain({ drop: ['sCe'] }), ATM, { wings: false }) === null,
  'a missing short leg yields null, not a one-legged position');
ok(BT.priceOne(chain({ drop: ['lCe'] }), ATM, { wings: true }) === null,
  'a missing wing yields null for the CONDOR — an unhedged position is a different structure');
ok(BT.priceOne(chain({ drop: ['lCe'] }), ATM, { wings: false }) !== null,
  'while the naked structure is still priceable from the same chain');

ok(BT.priceOne(chain({ sCe: { open: 40, close: 10, vol: 0 } }), ATM, { wings: false }) === null,
  'a leg that never TRADED is refused — its "open" is a carried reference price, not a fill');
ok(BT.priceOne(chain({ sPe: { open: 0, close: 8 } }), ATM, { wings: false }) === null,
  'a zero open is refused rather than treated as a free option');
ok(BT.priceOne(chain({ sPe: { open: 35, close: null } }), ATM, { wings: false }) === null,
  'a missing close is refused — null is not zero, and a zero close is a 100% profit');

/* ── §3 — THE POINT OF THE FILE: no look-ahead ───────────────────────────────
 *
 * Behavioural, not textual. Two runs over the same synthetic dates where only
 * TODAY's underlying differs must produce the SAME strike, because the strike is
 * chosen from yesterday. If it ever reads today's close, these diverge. */
console.log('\n  §3 — the strike comes from yesterday');

const mkDay = (underlying, settling) => ({ underlying, settling });
const build = (todayUnderlying) => {
  const byDate = new Map();
  byDate.set('2026-01-01', mkDay(24000, []));                 // prior session
  byDate.set('2026-01-08', mkDay(todayUnderlying, chain().settling));
  return byDate;
};

const a = BT.run(build(24000));
const b = BT.run(build(26500));      // today's close is wildly different
ok(a.rows.length === 1 && b.rows.length === 1, 'both runs price the one expiry day');
ok(Math.abs(a.rows[0].nakedNet - b.rows[0].nakedNet) < 1e-9,
  "moving TODAY's underlying from 24000 to 26500 changes nothing — the strike came from the prior session. "
  + 'This is the whole difference between this script and the one it replaces');

const noPrior = new Map([['2026-01-08', mkDay(24000, chain().settling)]]);
const c = BT.run(noPrior);
ok(c.rows.length === 0 && c.skippedNoPrev === 0,
  'the first date in the set is never traded — there is no prior session for it, and the loop starts at index 1');

/* ── §4 — the classifier is shared, not copied ───────────────────────────────*/
console.log('\n  §4 — one definition of "weekly"');

const src = fs.readFileSync(path.join(ROOT, 'bt-condor-clean.js'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
ok(/require\('\.\/bt-expiry-buy-vs-sell\.js'\)/.test(src) && /seriesOf/.test(src),
  'the weekly/monthly rule is imported from the twelve-year script');
ok(!/function seriesOf/.test(src),
  'and NOT redefined here — two definitions of "weekly" would eventually disagree, '
  + 'and the disagreement would be read as a finding');
ok(typeof seriesOf === 'function' && seriesOf('2026-01-08', ['2026-01-08', '2026-01-29']) === 'weekly',
  'the shared classifier still works: an expiry with a later one in its month is weekly');
ok(seriesOf('2026-01-29', ['2026-01-08', '2026-01-29']) === 'monthly',
  'and the last expiry of a month is monthly');

/* ── §5 — the engine's parameters, not the script's ──────────────────────────*/
console.log('\n  §5 — it measures what is running');

const eng = fs.readFileSync(path.join(ROOT, 'strangle-engine.js'), 'utf8');
const otm = eng.match(/STRANGLE_OTM_PCT \?\? ([\d.]+)/);
const wing = eng.match(/STRANGLE_WING_PTS \?\? (\d+)/);
ok(otm && Number(otm[1]) === BT.OTM_PCT,
  `the backtest's OTM% (${BT.OTM_PCT}) matches strangle-engine's default (${otm && otm[1]})`);
ok(wing && Number(wing[1]) === BT.WING_PTS,
  `and the wing width (${BT.WING_PTS}) matches (${wing && wing[1]}) — a backtest of different parameters `
  + 'would measure a structure nobody runs');

console.log(`\n${pass} assertions passed`);
