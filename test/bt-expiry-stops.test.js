/* bt-expiry-stops.test.js
 *
 * The property under test is that the stop fires on the day's HIGH — the worst
 * point a short ever saw — and not on the close. Getting that backwards would
 * report a stop rule that never triggers on the days it exists for, and every
 * number downstream would look like a clean improvement.
 */

'use strict';

const assert = require('assert');
const { roundTripCharges } = require('../charges');
const S = require('../bt-expiry-stops.js');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const near = (a, b, m) => { n++; assert.ok(Math.abs(a - b) < 1e-6, `${m} (${a} vs ${b})`); };

// sold at 100; it spiked to 260 intraday and settled back at 40
const SPIKED = { entry: 100, high: 260, close: 40, lot: 50 };
// sold at 100; never went above 120, closed at 40
const CALM = { entry: 100, high: 120, close: 40, lot: 50 };

// ── @test:unit — the stop triggers on the HIGH, not the close ────────────────
{
  const r = S.shortPnl(SPIKED, 1.00);
  eq(r.stopped, true,
     'a short sold at 100 that traded to 260 was stopped at 200 — the close of 40 is irrelevant to whether it was hit');
  ok(r.pnl < 0, 'and it is a loss, because the position was closed at 200 against an entry of 100');

  const calm = S.shortPnl(CALM, 1.00);
  eq(calm.stopped, false, 'a high of 120 never reaches a 200 trigger');
  ok(calm.pnl > 0, 'so it rode to the close of 40 and kept the premium');

  ok(S.shortPnl(SPIKED, null).pnl > 0,
     'WITHOUT a stop the same spiked day is a WINNER — the profit hides an excursion that would '
     + 'have closed the position, which is exactly what docs/104 could not see');
}

// ── @test:unit — the boundary is inclusive, and tighter stops fire more ──────
{
  eq(S.shortPnl({ entry: 100, high: 200, close: 40, lot: 50 }, 1.00).stopped, true,
     'a high exactly at the trigger counts as hit — assuming it missed would flatter every borderline day');
  eq(S.shortPnl({ entry: 100, high: 199, close: 40, lot: 50 }, 1.00).stopped, false,
     'and one tick below does not');
  eq(S.shortPnl(CALM, 0.10).stopped, true, 'a 10% stop fires on the same day a 100% stop ignores');
}

/* ── @test:unit — the fill assumption is at the trigger, and it favours stops ──
 *
 * A real stop order fills at market, at or worse than its trigger. Assuming the
 * trigger is the one bias in this file. It is asserted here so that if anyone
 * later adds slippage, this test fails and forces them to say so. */
{
  const r = S.shortPnl(SPIKED, 1.00);
  const exit = 200, costLot = 50;
  const cost = roundTripCharges(exit, SPIKED.entry, costLot).total / costLot;
  near(r.pnl, (SPIKED.entry - exit) - cost,
       'the stopped exit is priced exactly at the trigger, with costs charged per unit and STT on the entry');
}

// ── @test:unit — statistics are computed per EXPIRY, and refuse a thin sample ─
{
  const m = new Map([['2026-01-01', 10], ['2026-01-08', -5], ['2026-01-15', 20], ['2026-01-22', 5]]);
  const s = S.stats(m);
  eq(s.n, 4, 'the unit of observation is the expiry, not the trade');
  near(s.mean, 7.5, 'mean per expiry');
  eq(s.winPct, 75, 'three of four expiries profitable');
  eq(s.worst, -5, 'the worst expiry is reported, because that is where the risk lives');
  eq(S.stats(new Map([['a', 1], ['b', 2]])), null,
     'two expiries decide nothing, and a t computed on them would be noise wearing a number');
}

// ── @test:unit — the ladder keeps a no-stop baseline ────────────────────────
{
  ok(S.STOPS.includes(null),
     'the ladder carries a no-stop rung — without the baseline there is nothing to say the stop improved on');
  ok(S.STOPS.filter((x) => x !== null).every((x) => x > 0), 'every other rung is a positive fraction');
}

console.log(`\n${n} assertions passed`);
