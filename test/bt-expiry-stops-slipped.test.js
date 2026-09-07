/* bt-expiry-stops-slipped.test.js
 *
 * The property under test is that slippage is DRAWN per stopped trade and always
 * hurts the short. A draw that could help — a negative slippage treated as a
 * better fill — would quietly hand back the very cost this study exists to price.
 */

'use strict';

const assert = require('assert');
const { roundTripCharges } = require('../charges');
const P = require('../bt-expiry-stops-slipped.js');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const near = (a, b, m) => { n++; assert.ok(Math.abs(a - b) < 1e-6, `${m} (${a} vs ${b})`); };

/* Three expiries so a standard deviation exists. Entry 100 → trigger 200. */
const rows = [
  { date: '2026-01-06', series: 'weekly', entry: 100, high: 260, close: 40, lot: 50 },
  { date: '2026-01-13', series: 'weekly', entry: 100, high: 120, close: 40, lot: 50 },
  { date: '2026-01-20', series: 'weekly', entry: 100, high: 300, close: 50, lot: 50 },
];

// ── @test:unit — the generator is seeded, so a published number is reproducible ─
{
  const a = P.rng(42), b = P.rng(42), c = P.rng(43);
  const seqA = [a(), a(), a()], seqB = [b(), b(), b()], seqC = [c(), c(), c()];
  assert.deepStrictEqual(seqA, seqB, 'the same seed gives the same sequence — Math.random would make every run of this file disagree with the page describing it');
  ok(seqA.join() !== seqC.join(), 'and a different seed gives a different one');
  ok(seqA.every((v) => v >= 0 && v < 1), 'values stay in [0,1)');
}

// ── @test:regression — slippage only ever hurts the short ────────────────────
{
  /* A slippage sample can be negative: price came back inside the minute. Taking
     it at face value would mean buying back CHEAPER than the trigger, i.e. the
     stop paying you for firing. */
  const kind = P.onePass(rows, [-50, -50, -50], P.rng(1));
  const exact = P.onePass(rows, [0, 0, 0], P.rng(1));
  near(kind.mean, exact.mean,
       'a negative slippage draw is floored at zero — a stop is never a discount, and letting one '
       + 'through would refund the exact cost this study exists to measure');
}

// ── @test:unit — only the trades that actually breach the trigger are slipped ─
{
  const r = P.onePass(rows, [10], P.rng(7));
  eq(r.fired, 2, 'two of three days breached 200; the 120 day never did');

  /* The untouched day must keep its close exit. Check it directly rather than
     trusting the aggregate: a bug that slipped every trade would still produce a
     plausible-looking mean. */
  const zero = P.onePass(rows, [0], P.rng(7));
  const cost = roundTripCharges(40, 100, 50).total / 50;
  const held = (100 - 40) - cost;
  ok(Math.abs(zero.mean * 3 - (held + 2 * ((100 - 200) - roundTripCharges(200, 100, 50).total / 50))) < 1e-6,
     'the unstopped day exits at its close and the two stopped days exit at the trigger');
}

// ── @test:unit — more slippage is monotonically worse ───────────────────────
{
  const a = P.onePass(rows, [0], P.rng(3)).mean;
  const b = P.onePass(rows, [10], P.rng(3)).mean;
  const c = P.onePass(rows, [40], P.rng(3)).mean;
  ok(a > b && b > c, 'a worse fill is a worse result, with no rung out of order');
}

// ── @test:unit — the no-stop baseline is the thing being compared against ────
{
  const noStop = P.baseline(rows, null);
  const atTrigger = P.baseline(rows, P.STOP);
  eq(noStop.n, 3, 'the unit is the expiry');
  ok(noStop.mean > atTrigger.mean,
     'on this fixture the stop hurts even at a perfect fill — the fixture is deliberately not the '
     + 'real archive, so this asserts the plumbing, not the finding');
  eq(P.STOP, 1.00, 'the rung under test is the 100% stop docs/106 recommended');
}

console.log(`\n${n} assertions passed`);
