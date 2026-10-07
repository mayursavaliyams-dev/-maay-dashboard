/* test/stop-loss.test.js
 *
 * The stop is the control the operator asked to be "very manageable". These
 * tests exist so that the ways it can quietly stop working stay expensive to
 * reintroduce — above all the one live today: a stop measured against a price
 * with no age.
 *
 * @test:unit      every function is exercised directly with injected inputs
 * @test:failure   missing, null, unreadable, stale, future-dated and partial inputs
 * @test:boundary  tick rounding in both directions, stop through zero, noise floor
 * @test:regression the stale-price defect at execution-engine.js:698-708 is pinned
 *
 * NOT claimed: characterization (this module is new — there is no prior behaviour
 * to pin, and a characterization test written today could only agree with itself),
 * performance, memory-leak, integration, rollback.
 */
'use strict';

const {
  plan, stopOrder, protectionState, trail, evaluate, mayOpen,
  roundStopToTick, PROTECTION, ACTION,
} = require('../stop-loss');

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error('  FAIL: ' + m); } };
const eq = (a, b, m) => ok(a === b, `${m} — expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);

/* ── 1. the stop follows the money ────────────────────────────────────────── */
console.log('\n1. the stop follows the risk budget, not a premium percentage');
{
  // ₹1,250 allowed, 75 contracts → ₹16.67 per contract
  const p = plan({ side: 'LONG', entryPrice: 100, quantity: 75, allowedRiskRs: 1250, tick: 0.05 });
  eq(p.ok, true, 'a complete plan succeeds');
  eq(p.basis, 'RISK_BUDGET', 'and says the stop came from the risk budget');
  ok(p.riskRs <= 1250, `realised risk ₹${p.riskRs} never exceeds the ₹1250 approved`);
  ok(p.stopPrice < 100, 'a long stop is below entry');
  ok(p.stopDistance > 16 && p.stopDistance < 17, `distance ${p.stopDistance} ≈ 1250/75`);
}
{
  const long = plan({ side: 'LONG', entryPrice: 100, quantity: 50, allowedRiskRs: 1000, tick: 0.05 });
  const short = plan({ side: 'SHORT', entryPrice: 100, quantity: 50, allowedRiskRs: 1000, tick: 0.05 });
  ok(long.stopPrice < 100 && short.stopPrice > 100, 'a short stop is above entry');
  ok(long.riskRs <= 1000 && short.riskRs <= 1000, 'both stay inside the budget');
}

/* ── 2. rounding never spends more than was approved ──────────────────────── */
console.log('\n2. rounding is not symmetric');
{
  /* 1000/33 = 30.303. A long stop at 100-30.303 = 69.697. Rounded DOWN to a
     0.05 tick that is 69.65, which risks MORE than ₹1000. It must round up. */
  const p = plan({ side: 'LONG', entryPrice: 100, quantity: 33, allowedRiskRs: 1000, tick: 0.05 });
  ok(p.riskRs <= 1000, `₹${p.riskRs} stays at or under budget after rounding`);
  ok(p.roundedBy >= 0, 'and rounding only ever tightened the distance');
  eq(roundStopToTick(69.697, 0.05, 'LONG'), 69.7, 'a long stop rounds UP to the tick');
  eq(roundStopToTick(130.303, 0.05, 'SHORT'), 130.3, 'a short stop rounds DOWN to the tick');
  eq(roundStopToTick(69.697, 0, 'LONG'), null, 'a zero tick is not a tick');
  eq(roundStopToTick(69.697, null, 'LONG'), null, 'and neither is a missing one');
}

/* ── 3. a stop inside the noise is refused, not shrunk ────────────────────── */
console.log('\n3. the noise floor refuses instead of adjusting');
{
  // ₹1,250 over 750 contracts → ₹1.67 per contract, well inside an ATR of 6
  const p = plan({ side: 'LONG', entryPrice: 100, quantity: 750, allowedRiskRs: 1250, tick: 0.05, noiseFloor: 6 });
  eq(p.ok, false, 'a stop tighter than the noise floor is refused');
  eq(p.basis, 'BELOW_NOISE_FLOOR', 'and named');
  eq(p.stopPrice, null, 'no stop price is offered');
  ok(/Reduce quantity or skip the trade/.test(p.reason), 'the refusal states the two real options');
  eq(p.maxQuantityAtThisFloor, Math.floor(1250 / 6),
    'and computes the quantity that WOULD fit, so the operator is not left guessing');
}
{
  /* CORRECTED. This case first used 1250 over 10 contracts, which is ₹125 a
     contract against a ₹100 premium — a stop below zero. The code refused it
     with STOP_THROUGH_ZERO and the test was the thing that was wrong.
     ₹300 over 10 is ₹30, clear of both floors and clear of zero. */
  const p = plan({ side: 'LONG', entryPrice: 100, quantity: 10, allowedRiskRs: 300, tick: 0.05,
    noiseFloor: 6, minStopPctOfEntry: 0.20 });
  eq(p.ok, true, 'a comfortable stop passes both floors');
  eq(p.stopPrice, 70, 'a ₹30 distance from 100 lands at 70');
  eq(p.floorChecked, 'minStopPctOfEntry', 'the WIDER floor is the one recorded (20 of 100 beats an ATR of 6)');
}
{
  const p = plan({ side: 'LONG', entryPrice: 100, quantity: 50, allowedRiskRs: 1000, tick: 0.05 });
  ok(p.caveats.some((c) => /not checked against one/.test(c)),
    'with no floor supplied the plan SAYS it was not checked, rather than implying it passed');
}

/* ── 4. a stop that eats the whole premium is a sizing error ──────────────── */
console.log('\n4. through zero');
{
  const p = plan({ side: 'LONG', entryPrice: 10, quantity: 5, allowedRiskRs: 1000, tick: 0.05 });
  eq(p.ok, false, 'a stop below zero is refused');
  eq(p.basis, 'STOP_THROUGH_ZERO', 'and named as a sizing error, not a stop');
}

/* ── 5. nothing is defaulted ──────────────────────────────────────────────── */
console.log('\n5. every input is required');
{
  for (const [field, args] of [
    ['entryPrice', { quantity: 10, allowedRiskRs: 100, tick: 0.05 }],
    ['quantity', { entryPrice: 100, allowedRiskRs: 100, tick: 0.05 }],
    ['allowedRiskRs', { entryPrice: 100, quantity: 10, tick: 0.05 }],
    ['tick', { entryPrice: 100, quantity: 10, allowedRiskRs: 100 }],
  ]) {
    const p = plan(args);
    eq(p.ok, false, `${field} missing is refused`);
    ok(new RegExp(field).test(p.reason), `and the refusal names ${field}`);
  }
  const zero = plan({ entryPrice: 100, quantity: 0, allowedRiskRs: 100, tick: 0.05 });
  eq(zero.ok, false, 'a quantity of zero is not a quantity');
  const nulled = plan({ entryPrice: 100, quantity: null, allowedRiskRs: 100, tick: 0.05 });
  eq(nulled.ok, false, 'and null is not zero — it is missing');
}

/* ── 6. THE CENTRAL RULE: a stale price never yields HOLD ─────────────────── */
console.log('\n6. a stop evaluated on a stale price is not a stop');
{
  const now = 1_000_000;
  const fresh = evaluate({ side: 'LONG', stopPrice: 90, price: 95, priceAt: now - 2000, now, maxAgeMs: 15000,
    protection: PROTECTION.PROTECTED });
  eq(fresh.action, ACTION.HOLD, 'a fresh price above the stop holds');
  eq(fresh.trusted, true, 'and is trusted');

  const stale = evaluate({ side: 'LONG', stopPrice: 90, price: 95, priceAt: now - 60000, now, maxAgeMs: 15000,
    protection: PROTECTION.PROTECTED });
  eq(stale.action, ACTION.ESCALATE, 'the SAME price, 60s old, escalates');
  eq(stale.trusted, false, 'and is not trusted');
  ok(/absence of evidence/.test(stale.reason),
    'because a stale price is not evidence the stop was NOT hit');
}
{
  const now = 1_000_000;
  /* This is execution-engine.js today: `let ltp = pos.currentPrice` with no
     timestamp anywhere. */
  const r = evaluate({ side: 'LONG', stopPrice: 90, price: 95, now });
  eq(r.action, ACTION.ESCALATE, 'a price with NO observation time escalates');
  ok(/cannot be told apart from a frozen one/.test(r.reason), 'and says exactly why');
}
{
  const now = 1_000_000;
  const future = evaluate({ side: 'LONG', stopPrice: 90, price: 95, priceAt: now + 30000, now });
  eq(future.action, ACTION.ESCALATE, 'a price from the future escalates — a wrong clock is not tradeable');
}
{
  const now = 1_000_000;
  const hit = evaluate({ side: 'LONG', stopPrice: 90, price: 89.5, priceAt: now - 1000, now,
    protection: PROTECTION.PROTECTED });
  eq(hit.action, ACTION.EXIT, 'a fresh price through the stop exits');
  const shortHit = evaluate({ side: 'SHORT', stopPrice: 110, price: 110.5, priceAt: now - 1000, now,
    protection: PROTECTION.PROTECTED });
  eq(shortHit.action, ACTION.EXIT, 'and the comparison flips for a short');
  const shortHold = evaluate({ side: 'SHORT', stopPrice: 110, price: 105, priceAt: now - 1000, now,
    protection: PROTECTION.PROTECTED });
  eq(shortHold.action, ACTION.HOLD, 'a short below its stop holds');
}
{
  const now = 1_000_000;
  const naked = evaluate({ side: 'LONG', stopPrice: 90, price: 95, priceAt: now - 1000, now,
    protection: PROTECTION.UNPROTECTED });
  eq(naked.action, ACTION.ESCALATE,
    'a healthy price on an UNPROTECTED position still escalates — not losing yet is not the same as safe');
  ok(/poll loop in one process/.test(naked.reason), 'and names what is actually holding the position up');
}
{
  const now = 1_000_000;
  const noStop = evaluate({ side: 'LONG', price: 95, priceAt: now - 1000, now });
  eq(noStop.action, ACTION.ESCALATE, 'a position with no stop price at all escalates');
}

/* ── 7. the trail is a ratchet ────────────────────────────────────────────── */
console.log('\n7. a stop never moves away from price');
{
  const up = trail({ side: 'LONG', currentStop: 90, proposedStop: 95, tick: 0.05 });
  eq(up.moved, true, 'a long stop may be raised');
  eq(up.stop, 95, 'to the proposed level');

  const down = trail({ side: 'LONG', currentStop: 95, proposedStop: 90, tick: 0.05 });
  eq(down.moved, false, 'a long stop may NEVER be lowered');
  eq(down.stop, 95, 'the existing stop stands');
  ok(/never moves away from price/.test(down.reason), 'and the refusal says why');

  const same = trail({ side: 'LONG', currentStop: 95, proposedStop: 95, tick: 0.05 });
  eq(same.moved, false, 'an equal stop is not a tightening');

  const sDown = trail({ side: 'SHORT', currentStop: 110, proposedStop: 105, tick: 0.05 });
  eq(sDown.moved, true, 'a short stop may be lowered');
  const sUp = trail({ side: 'SHORT', currentStop: 105, proposedStop: 110, tick: 0.05 });
  eq(sUp.moved, false, 'and may never be raised');
}
{
  /* Rounding must not be a back door: a proposal one tick tighter must not
     round back to looser than the current stop. */
  const r = trail({ side: 'LONG', currentStop: 95, proposedStop: 95.01, tick: 0.05 });
  ok(r.stop >= 95, `rounding never loosens a stop (got ${r.stop})`);
  const bad = trail({ side: 'LONG', currentStop: 95, proposedStop: null, tick: 0.05 });
  eq(bad.stop, 95, 'an unreadable proposal leaves the stop alone');
  eq(bad.moved, false, 'and does not count as a move');
  const none = trail({ side: 'LONG', currentStop: null, proposedStop: 95, tick: 0.05 });
  eq(none.stop, null, 'a trail never INVENTS a stop where there was none');
}

/* ── 8. protection is what the broker holds, not what we sent ─────────────── */
console.log('\n8. protection is read back, never assumed');
{
  const pos = { securityId: 'X1', quantity: 75 };
  const notAsked = protectionState({ position: pos });
  eq(notAsked.state, PROTECTION.UNKNOWN, 'not reading the broker gives UNKNOWN');
  eq(notAsked.treatedAs, PROTECTION.UNPROTECTED, 'and UNKNOWN is treated as UNPROTECTED, never as protected');

  const asked = protectionState({ position: pos, brokerStops: [] });
  eq(asked.state, PROTECTION.UNPROTECTED,
    'asking and being told NONE is UNPROTECTED — a different and worse answer than not asking');

  const full = protectionState({ position: pos, brokerStops: [{ securityId: 'X1', quantity: 75, triggerPrice: 83.3, status: 'PENDING' }] });
  eq(full.state, PROTECTION.PROTECTED, 'full coverage is protected');
  eq(full.covered, 75, 'and reports the covered quantity');
}
{
  const pos = { securityId: 'X1', quantity: 75 };
  const partial = protectionState({ position: pos, brokerStops: [{ securityId: 'X1', quantity: 50, status: 'PENDING' }] });
  eq(partial.state, PROTECTION.UNPROTECTED,
    'PARTIAL COVERAGE IS NOT PROTECTION — 50 of 75 leaves 25 naked');
  ok(/uncovered 25/.test(partial.reason), 'and the naked quantity is named');

  const other = protectionState({ position: pos, brokerStops: [{ securityId: 'SOMETHING_ELSE', quantity: 75 }] });
  eq(other.state, PROTECTION.UNPROTECTED, 'a stop on a different security protects nothing');

  const junk = protectionState({ position: pos, brokerStops: 'ok' });
  eq(junk.state, PROTECTION.UNKNOWN, 'a non-array reply is UNKNOWN, not empty');
  eq(junk.treatedAs, PROTECTION.UNPROTECTED, 'and still treated as unprotected');

  const badQty = protectionState({ position: { securityId: 'X1', quantity: null }, brokerStops: [{ securityId: 'X1', quantity: 75 }] });
  eq(badQty.state, PROTECTION.UNKNOWN, 'an unreadable position quantity cannot be compared');
}

/* ── 9. the protective order ──────────────────────────────────────────────── */
console.log('\n9. the order that makes the stop real');
{
  const p = plan({ side: 'LONG', entryPrice: 100, quantity: 75, allowedRiskRs: 1250, tick: 0.05 });
  const o = stopOrder({ plan: p, securityId: 'X1', exchangeSegment: 'NFO' });
  eq(o.ok, true, 'a valid plan produces an order');
  eq(o.order.transactionType, 'SELL', 'protection for a LONG is a SELL — derived, never passed in');
  eq(o.order.orderType, 'SL-M', 'SL-M by default, because a limit can be jumped in the move it exists for');
  eq(o.order.triggerPrice, p.stopPrice, 'the trigger is the planned stop');
  eq(o.order.quantity, 75, 'for the whole position');
  eq(o.order.reducesExposure, true, 'and it is marked as reducing, so the risk layer never refuses it');

  const s = stopOrder({ plan: plan({ side: 'SHORT', entryPrice: 100, quantity: 75, allowedRiskRs: 1250, tick: 0.05 }), securityId: 'X1' });
  eq(s.order.transactionType, 'BUY', 'protection for a SHORT is a BUY');
}
{
  const p = plan({ side: 'LONG', entryPrice: 100, quantity: 75, allowedRiskRs: 1250, tick: 0.05 });
  const noOffset = stopOrder({ plan: p, securityId: 'X1', orderType: 'SL-L' });
  eq(noOffset.ok, false, 'SL-L without a limit offset is refused');
  const withOffset = stopOrder({ plan: p, securityId: 'X1', orderType: 'SL-L', limitOffset: 0.5 });
  eq(withOffset.ok, true, 'with one it is allowed');
  ok(withOffset.order.price < withOffset.order.triggerPrice, 'and the limit sits below the trigger for a long');
  ok(/can be jumped in a gap/.test(withOffset.order.caveat), 'carrying the caveat that it may not fill');

  const bad = stopOrder({ plan: { ok: false }, securityId: 'X1' });
  eq(bad.ok, false, 'a failed plan never becomes a protective order');
  const noId = stopOrder({ plan: p });
  eq(noId.ok, false, 'and neither does a missing securityId');
  const weird = stopOrder({ plan: p, securityId: 'X1', orderType: 'MARKET' });
  eq(weird.ok, false, 'a MARKET order is not protection');
}

/* ── 10. if it cannot be protected, it is not opened ──────────────────────── */
console.log('\n10. the entry gate');
{
  const p = plan({ side: 'LONG', entryPrice: 100, quantity: 75, allowedRiskRs: 1250, tick: 0.05 });
  const unknown = mayOpen({ plan: p });
  eq(unknown.allowed, false, 'an unverified broker stop capability BLOCKS the entry');
  ok(/UNKNOWN is not YES/.test(unknown.reason), 'because presence is not capability');

  const cannot = mayOpen({ plan: p, brokerSupportsStopOrders: false });
  eq(cannot.allowed, false, 'a broker that cannot hold a stop blocks the entry');
  ok(/does not persist open positions/.test(cannot.reason),
    'and the reason names why a software-only stop is not enough here');

  const can = mayOpen({ plan: p, brokerSupportsStopOrders: true });
  eq(can.allowed, true, 'a plannable stop on a capable broker is allowed');
  ok(/risking ₹/.test(can.reason), 'and the approval states the money at risk');

  const noPlan = mayOpen({ plan: plan({ entryPrice: 100, quantity: 750, allowedRiskRs: 1250, tick: 0.05, noiseFloor: 6 }), brokerSupportsStopOrders: true });
  eq(noPlan.allowed, false, 'no stop plan means no entry, however capable the broker is');
}


/* ── 11. found in review, 2026-09-15 ──────────────────────────────────────── */
console.log('\n11. review findings');
{
  const pos = { securityId: 'X1', quantity: 75 };
  const rej = protectionState({ position: pos, brokerStops: [{ securityId: 'X1', quantity: 75, status: 'REJECTED' }] });
  eq(rej.state, PROTECTION.UNPROTECTED, 'a REJECTED stop order is NOT protection — no fallback to counting every order');
  ok(/none is pending/.test(rej.reason) && /REJECTED/.test(rej.reason), 'and the reason lists the statuses it saw');
  const noStatus = protectionState({ position: pos, brokerStops: [{ securityId: 'X1', quantity: 75 }] });
  eq(noStatus.state, PROTECTION.UNPROTECTED, 'an order with no status is not assumed live');
}
{
  const now = 1_000_000;
  const r = evaluate({ side: 'LONG', stopPrice: 90, price: 95, priceAt: now - 1000, now });
  eq(r.action, ACTION.ESCALATE, 'protection omitted → unknown → ESCALATE, never HOLD');
}
{
  const s = plan({ side: 'SHORT', entryPrice: 100, quantity: 50, allowedRiskRs: 5, tick: 0.05, noiseFloor: 0.08 });
  eq(s.ok, false, 'a stop that ROUNDS to inside the floor is refused');
  eq(s.basis, 'BELOW_NOISE_FLOOR', 'and named as a floor refusal');
  const z = plan({ side: 'LONG', entryPrice: 100, quantity: 50, allowedRiskRs: 1, tick: 0.05 });
  eq(z.ok, false, 'a budget under one tick cannot produce a stop');
  eq(z.basis, 'STOP_AT_ENTRY', 'a stop at the entry is not a stop');
  eq(plan({ side: 'LONG', entryPrice: 100, quantity: 75, allowedRiskRs: 1250, tick: 0.05 }).ok, true, 'an ordinary plan still succeeds');
}


/* ── 12. freshness(): the one question the monitor loop asks every tick ────── */
console.log('\n12. freshness');
{
  const { freshness } = require('../stop-loss');
  eq(freshness({ priceAt: 1000, now: 2000, maxAgeMs: 5000 }).trusted, true, 'a recent price is trusted');
  eq(freshness({ priceAt: null }).trusted, false, 'no observation time is untrusted');
  eq(freshness({ priceAt: 0, now: 100000, maxAgeMs: 45000 }).trusted, false, 'an old price is untrusted');
  eq(freshness({ priceAt: 0, now: 100000, maxAgeMs: 45000 }).ageMs, 100000, 'and its age is reported');
  eq(freshness({ priceAt: 5000, now: 1000 }).trusted, false, 'a future-dated price is untrusted');
  ok(/frozen/.test(freshness({}).reason), 'a missing timestamp names the frozen-price hazard');
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
