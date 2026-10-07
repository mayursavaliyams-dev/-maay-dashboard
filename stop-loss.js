/* ═══════════════════════════════════════════════════════════════════════════
   stop-loss — where a stop comes from, whether it is real, and when it is not
   trustworthy any more.

   THE DEFECT THIS EXISTS TO REMOVE

   execution-engine.js:698-708 obtains the price the stop is measured against
   like this:

       let ltp = pos.currentPrice;
       try   { ...fetch the chain, set ltp... }
       catch (_) { /* use last known *\/ }

   There is no timestamp and no age. If the option chain call fails — a dead
   feed, an expired token, a broker outage, a rate-limit — `ltp` silently stays
   at the last value that worked, forever. `ltp <= pos.sl` is then evaluated
   against a frozen number and never becomes true.

   The stop does not fail loudly. It reports OPEN, it reports a P&L, it reports
   a stop distance, and none of it is being measured against the market. The
   worst kind of broken control is one that keeps answering.

   So the first rule of this module is:

       A STOP EVALUATED ON A STALE PRICE IS NOT A STOP.
       Staleness produces ESCALATE. It never produces HOLD.

   THE SECOND RULE

   A software stop lives in one process. A process can be killed, hang, run out
   of memory, or be restarted by an operator who does not know a position is
   open — and this repository's engines do not persist open positions
   (server.js:3714-3725, no restore, no file), so a restart makes the process
   believe it is flat while the broker still holds the trade.

       THE ONLY STOP THAT SURVIVES THIS PROCESS IS ONE THE BROKER HOLDS.
       Software stops are a BACKUP to a broker stop, never a substitute.

   `stopOrder()` builds that broker order. No connector in this repository
   implements a stop order type today (docs/130 §F4) — which is exactly why the
   payload is defined here, broker-agnostically, before any connector is asked
   to carry it.

   THE THIRD RULE

   The size of a stop is not a preference. It follows from the money the
   operator is willing to lose on the trade:

       stop distance = allowed risk (₹) ÷ quantity

   Not a percentage of the option premium. `STOP_LOSS_PERCENT=5` says nothing
   about how much money is at stake; the same 5% is ₹300 on one trade and ₹4,000
   on another. If the resulting distance is so tight that ordinary noise would
   take it out, this module REFUSES rather than shrinking the stop or widening
   the risk — the same shape as the specification's "if minimum lot exceeds
   allowed risk, SKIP THE TRADE".
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ── States a position's protection can be in ────────────────────────────────
   UNPROTECTED is a real, named state and not the absence of one. A position
   whose protection state cannot be determined is UNKNOWN, and UNKNOWN is
   treated as UNPROTECTED for every decision — never as PROTECTED. */
const PROTECTION = {
  UNPROTECTED: 'UNPROTECTED',   // no broker stop is known to exist
  PENDING: 'PENDING',           // a stop order was sent, not yet acknowledged
  PROTECTED: 'PROTECTED',       // the broker holds a stop for this exact quantity
  FAILED: 'FAILED',             // the broker refused the stop; the position is naked
  UNKNOWN: 'UNKNOWN',           // could not be determined — treated as UNPROTECTED
};

/* What the caller must do. Deliberately small: this module decides, it does not
   act, so it can be tested without a broker and reasoned about without one. */
const ACTION = {
  HOLD: 'HOLD',
  EXIT: 'EXIT',
  ESCALATE: 'ESCALATE',         // something is wrong; a human or the kill switch decides
};

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* ── Rounding a stop to the instrument's tick ─────────────────────────────────
   Direction matters and is not symmetric. For a long, the stop is BELOW the
   entry: rounding it DOWN widens the distance and therefore the money at risk,
   past the amount that was approved. So it is always rounded in the direction
   that keeps realised risk at or under the budget, and the caller is told the
   rounded distance rather than the requested one. */
function roundStopToTick(stopPrice, tick, side) {
  const t = num(tick);
  if (t === null || t <= 0) return null;
  const p = num(stopPrice);
  if (p === null) return null;
  const ticks = p / t;
  const rounded = side === 'LONG' ? Math.ceil(ticks) * t : Math.floor(ticks) * t;
  return +rounded.toFixed(10);
}

/* ── Where a stop comes from ──────────────────────────────────────────────────
   Every input is required and there is no default for any of them. A stop
   computed from an assumed quantity or an assumed risk budget is a number
   nobody chose. Anything missing returns ok:false with the field named. */
function plan({
  side = 'LONG',
  entryPrice,
  quantity,
  allowedRiskRs,
  tick,
  /* The noise floor. A stop closer to entry than this is one that ordinary
     movement removes, converting a strategy into a coin flip with costs. Supply
     an ATR, or a fraction of entry, or both — the WIDER of the two wins, because
     the point is to refuse a stop that noise defeats. */
  noiseFloor = null,
  minStopPctOfEntry = null,
} = {}) {
  const missing = [];
  const e = num(entryPrice); if (e === null || e <= 0) missing.push('entryPrice');
  const q = num(quantity); if (q === null || q <= 0) missing.push('quantity');
  const r = num(allowedRiskRs); if (r === null || r <= 0) missing.push('allowedRiskRs');
  const t = num(tick); if (t === null || t <= 0) missing.push('tick');
  if (side !== 'LONG' && side !== 'SHORT') missing.push('side');
  if (missing.length) {
    return { ok: false, reason: `missing or invalid: ${missing.join(', ')}`, basis: 'INPUTS_INCOMPLETE', stopPrice: null };
  }

  /* THE STOP FOLLOWS THE MONEY. */
  const wanted = r / q;

  /* The floor is the wider of what was supplied. Both are optional; if neither
     is given, the plan says so rather than pretending a floor was checked. */
  const floors = [];
  const nf = num(noiseFloor);
  if (nf !== null && nf > 0) floors.push({ value: nf, from: 'noiseFloor' });
  const mp = num(minStopPctOfEntry);
  if (mp !== null && mp > 0) floors.push({ value: e * mp, from: 'minStopPctOfEntry' });
  const floor = floors.length ? floors.reduce((a, b) => (b.value > a.value ? b : a)) : null;

  if (floor && wanted < floor.value) {
    /* NOT widened, NOT shrunk. Widening spends more than the operator approved;
       shrinking hands the trade to noise. The answer is not to take it. */
    return {
      ok: false,
      basis: 'BELOW_NOISE_FLOOR',
      reason: `risk budget allows a ${wanted.toFixed(2)} stop, but the ${floor.from} is ${floor.value.toFixed(2)}. `
        + 'A stop inside the noise is not a stop. Reduce quantity or skip the trade.',
      stopPrice: null,
      wantedDistance: +wanted.toFixed(2),
      floor: +floor.value.toFixed(2),
      floorFrom: floor.from,
      /* The actionable alternative, stated rather than left to the caller. */
      maxQuantityAtThisFloor: Math.floor(r / floor.value),
    };
  }

  const raw = side === 'LONG' ? e - wanted : e + wanted;
  if (raw <= 0) {
    return {
      ok: false, basis: 'STOP_THROUGH_ZERO', stopPrice: null,
      reason: `a ${wanted.toFixed(2)} stop from ${e} lands at or below zero — the risk budget exceeds the whole premium. `
        + 'The instrument cannot lose more than it costs, so this is a sizing error, not a stop.',
    };
  }

  const stopPrice = roundStopToTick(raw, t, side);
  const distance = Math.abs(e - stopPrice);
  /* THE FLOOR IS CHECKED AGAIN AFTER ROUNDING. Found in review 2026-09-15: the
     check above ran on the unrounded distance, and tick rounding then shrank it
     — a SHORT at 100 with a 0.10 wanted distance and a 0.08 floor rounded to a
     0.05 stop and still reported floorChecked. And a wanted distance under one
     tick rounded to zero: a stop AT the entry, risk ₹0, ok:true. */
  if (distance <= 0) {
    return { ok: false, basis: 'STOP_AT_ENTRY', stopPrice: null,
             reason: `the risk budget allows less than one tick (${wanted.toFixed(4)} vs tick ${t}); after rounding the stop sits at the entry. A stop at the entry is not a stop.` };
  }
  if (floor && distance < floor.value) {
    return { ok: false, basis: 'BELOW_NOISE_FLOOR', stopPrice: null,
             reason: `after rounding to the tick the stop distance is ${distance.toFixed(4)}, inside the ${floor.from} of ${floor.value.toFixed(4)}. Reduce quantity or skip the trade.`,
             wantedDistance: +wanted.toFixed(4), floor: +floor.value.toFixed(4), floorFrom: floor.from,
             maxQuantityAtThisFloor: Math.floor(r / floor.value) };
  }
  const realisedRisk = distance * q;

  return {
    ok: true,
    basis: 'RISK_BUDGET',
    side,
    entryPrice: e,
    quantity: q,
    stopPrice,
    stopDistance: +distance.toFixed(4),
    /* The number the operator actually authorised, and what rounding made of it.
       Reported separately: a risk that quietly grew by a tick is still a risk
       that grew. */
    allowedRiskRs: r,
    riskRs: +realisedRisk.toFixed(2),
    roundedBy: +(wanted - distance).toFixed(4),
    floorChecked: floor ? floor.from : null,
    caveats: floor ? [] : ['No noise floor was supplied, so this stop was not checked against one.'],
  };
}

/* ── The broker order that makes the stop real ────────────────────────────────
   Broker-agnostic on purpose. Every field an Indian broker needs for a stop is
   here; the adapter maps names. `SL-M` is the default because a stop that is a
   LIMIT order can be jumped in exactly the move it exists for. */
function stopOrder({ plan: p, securityId, exchangeSegment, productType = 'INTRADAY', orderType = 'SL-M', limitOffset = null } = {}) {
  if (!p || !p.ok) {
    return { ok: false, reason: 'no valid stop plan — a protective order is never built from a failed plan' };
  }
  if (!securityId) return { ok: false, reason: 'securityId required' };
  if (orderType !== 'SL-M' && orderType !== 'SL-L') {
    return { ok: false, reason: `orderType must be SL-M or SL-L, got ${orderType}` };
  }

  const order = {
    securityId,
    exchangeSegment: exchangeSegment || null,
    productType,
    /* A protective order for a long is a SELL, and vice versa. Getting this
       backwards doubles the position instead of closing it, which is why it is
       derived here and never passed in. */
    transactionType: p.side === 'LONG' ? 'SELL' : 'BUY',
    orderType,
    quantity: p.quantity,
    triggerPrice: p.stopPrice,
    price: 0,
    /* Marks this as protection rather than an entry. It must be sent through the
       REDUCING approval path (risk-guard approveReducing, as flatten.js and the
       engine exits do) — never through place-guarded, which evaluates entries and
       has no way to verify a caller's claim that an order reduces exposure. */
    reducesExposure: true,
    purpose: 'PROTECTIVE_STOP',
  };

  if (orderType === 'SL-L') {
    const off = num(limitOffset);
    if (off === null || off < 0) {
      return { ok: false, reason: 'SL-L requires a non-negative limitOffset — a limit equal to the trigger may never fill' };
    }
    order.price = p.side === 'LONG'
      ? +(p.stopPrice - off).toFixed(4)
      : +(p.stopPrice + off).toFixed(4);
    order.caveat = 'SL-L can be jumped in a gap. The position is protected only if the limit is reached.';
  }

  return { ok: true, order };
}

/* ── Is the position actually protected? ──────────────────────────────────────
   Answered from what the BROKER says it holds, not from what this process
   remembers sending. A local record of a sent order is not protection; the
   difference between those two is the entire subject.

   `brokerStops` is whatever the adapter read back. `undefined` means nobody
   asked — UNKNOWN. An empty array means the broker was asked and holds none —
   that is UNPROTECTED, a real and much worse answer. */
function protectionState({ position, brokerStops } = {}) {
  if (!position) return { state: PROTECTION.UNKNOWN, reason: 'no position supplied' };

  if (brokerStops === undefined) {
    return {
      state: PROTECTION.UNKNOWN,
      reason: 'broker stop orders were not read; protection is undetermined',
      treatedAs: PROTECTION.UNPROTECTED,
    };
  }
  if (!Array.isArray(brokerStops)) {
    return {
      state: PROTECTION.UNKNOWN,
      reason: `broker stop list was ${typeof brokerStops}, not an array`,
      treatedAs: PROTECTION.UNPROTECTED,
    };
  }

  const qty = num(position.quantity);
  const mine = brokerStops.filter((o) => o && String(o.securityId) === String(position.securityId));

  if (!mine.length) {
    return { state: PROTECTION.UNPROTECTED, reason: 'the broker holds no stop order for this security' };
  }
  if (qty === null) {
    return { state: PROTECTION.UNKNOWN, reason: 'position quantity is unreadable, so coverage cannot be compared', treatedAs: PROTECTION.UNPROTECTED };
  }

  /* ONLY AN ORDER THE BROKER STILL HOLDS IS COVERAGE. Found in review 2026-09-15:
     when no order matched the pending pattern this fell back to counting every
     order for the security — so a REJECTED or CANCELLED stop was summed as live
     protection and the position reported PROTECTED. An order with no status is
     not assumed live either: an unknown status is not a working stop. */
  const live = mine.filter((o) => /PEND|TRANSIT|TRIGGER_PENDING|OPEN/i.test(String(o.status || '')));
  if (!live.length) {
    return { state: PROTECTION.UNPROTECTED,
             reason: `the broker holds ${mine.length} order(s) for this security but none is pending — `
               + `statuses: ${mine.map((o) => o.status || 'none').join(', ')}` };
  }
  const covered = live.reduce((sum, o) => sum + (num(o.quantity) || 0), 0);

  if (covered < qty) {
    /* PARTIAL PROTECTION IS NOT PROTECTION. Reporting PROTECTED here would be
       true of some of the position and fatal for the rest. */
    return {
      state: PROTECTION.UNPROTECTED,
      reason: `broker stops cover ${covered} of ${qty} — the uncovered ${qty - covered} has no stop`,
      covered, required: qty,
    };
  }

  return {
    state: PROTECTION.PROTECTED,
    reason: `broker holds stop coverage for ${covered} of ${qty}`,
    covered, required: qty,
    triggerPrices: live.map((o) => num(o.triggerPrice)).filter((x) => x !== null),
  };
}

/* ── The trail, as a ratchet ──────────────────────────────────────────────────
   A trailing stop may only ever move in the protective direction. Allowing it
   to move the other way — even by rounding, even by one tick, even "just to let
   the trade breathe" — turns a stop into a suggestion and is how a small loss
   becomes the whole day.

   Returns the stop UNCHANGED when the proposal would loosen it, and says so. */
function trail({ side = 'LONG', currentStop, proposedStop, tick } = {}) {
  const cur = num(currentStop);
  const prop = num(proposedStop);
  if (cur === null) return { stop: null, moved: false, reason: 'current stop is unreadable — a trail never invents one' };
  if (prop === null) return { stop: cur, moved: false, reason: 'proposed stop is unreadable; the existing stop stands' };

  const t = num(tick);
  const snapped = t && t > 0 ? roundStopToTick(prop, t, side) : prop;

  const tighter = side === 'LONG' ? snapped > cur : snapped < cur;
  if (!tighter) {
    return {
      stop: cur, moved: false,
      reason: `proposed ${snapped} does not tighten a ${side} stop at ${cur}; a stop never moves away from price`,
    };
  }
  return { stop: snapped, moved: true, reason: `stop tightened ${cur} → ${snapped}` };
}

/* ── Evaluating the software stop ─────────────────────────────────────────────
   The backup. It needs a price AND the time that price was observed, because
   the whole failure this module exists for is a price with no age attached. */
function evaluate({
  side = 'LONG',
  stopPrice,
  price,
  priceAt,
  now = Date.now(),
  maxAgeMs = 15000,
  /* No default of "fine". A caller that never read broker stops does not know
     the position is protected, and evaluate() must not pretend it does. Found in
     review 2026-09-15: null here produced HOLD, the one answer the module rule
     forbids for an undetermined state. */
  protection = PROTECTION.UNKNOWN,
} = {}) {
  const s = num(stopPrice);
  const p = num(price);
  const at = priceAt === undefined || priceAt === null ? null : (typeof priceAt === 'number' ? priceAt : Date.parse(priceAt));

  if (s === null) {
    return { action: ACTION.ESCALATE, trusted: false, reason: 'no stop price — a position with no stop is not one this module will call safe' };
  }
  if (p === null) {
    return { action: ACTION.ESCALATE, trusted: false, reason: 'no price — the stop cannot be evaluated, and "cannot evaluate" is not "not hit"' };
  }
  if (at === null || !Number.isFinite(at)) {
    /* THE CENTRAL RULE. execution-engine.js carries no timestamp at all, so a
       frozen price is indistinguishable from a fresh one. Here it is refused. */
    return {
      action: ACTION.ESCALATE, trusted: false,
      reason: 'the price carries no observation time. A price with no age cannot be told apart from a frozen one.',
    };
  }

  const ageMs = now - at;
  if (ageMs > maxAgeMs) {
    return {
      action: ACTION.ESCALATE, trusted: false, ageMs, maxAgeMs,
      reason: `the price is ${Math.round(ageMs / 1000)}s old (limit ${Math.round(maxAgeMs / 1000)}s). `
        + 'A stale price is not evidence the stop was not hit — it is the absence of evidence either way.',
    };
  }
  if (ageMs < 0) {
    return {
      action: ACTION.ESCALATE, trusted: false, ageMs,
      reason: 'the price is timestamped in the future; the clock or the feed is wrong, and neither is a thing to trade through',
    };
  }

  const hit = side === 'LONG' ? p <= s : p >= s;
  const base = { trusted: true, ageMs, stopPrice: s, price: p };

  if (hit) return { ...base, action: ACTION.EXIT, reason: `stop hit: ${p} ${side === 'LONG' ? '<=' : '>='} ${s}` };

  /* Not hit — but if the broker holds no stop, HOLD would mean "this position is
     fine", and it is not fine. It is merely not yet losing. */
  if (protection !== PROTECTION.PROTECTED) {
    return {
      ...base, action: ACTION.ESCALATE,
      reason: `stop not hit, but protection is ${protection}. The only thing standing between this position and an `
        + 'unbounded loss is a poll loop in one process.',
    };
  }

  return { ...base, action: ACTION.HOLD, reason: `stop not hit (${p} vs ${s})` };
}

/* ── How old is this price? ───────────────────────────────────────────────────
   The narrow question an engine's monitor loop needs answered every tick, kept
   apart from evaluate() so the loop does not have to assert a protection state
   it does not know. `trusted: false` with a reason is the whole answer; the
   caller decides what to do with an unobservable position. */
function freshness({ priceAt, now = Date.now(), maxAgeMs = 45000 } = {}) {
  const at = priceAt === undefined || priceAt === null ? null
    : (typeof priceAt === 'number' ? priceAt : Date.parse(priceAt));
  if (at === null || !Number.isFinite(at)) {
    return { trusted: false, ageMs: null, reason: 'the price carries no observation time; it cannot be told apart from a frozen one' };
  }
  const ageMs = now - at;
  if (ageMs < 0) return { trusted: false, ageMs, reason: 'the price is timestamped in the future; the clock or the feed is wrong' };
  if (ageMs > maxAgeMs) {
    return { trusted: false, ageMs, reason: `the price is ${Math.round(ageMs / 1000)}s old (limit ${Math.round(maxAgeMs / 1000)}s)` };
  }
  return { trusted: true, ageMs, reason: null };
}

/* ── May this position be opened at all? ──────────────────────────────────────
   The rule the specification states and the current engine inverts: if the
   position cannot be protected, it is not opened. Called BEFORE the entry, so
   the refusal costs nothing. */
function mayOpen({ plan: p, brokerSupportsStopOrders = null } = {}) {
  if (!p || !p.ok) {
    return { allowed: false, reason: p && p.reason ? p.reason : 'no valid stop plan' };
  }
  if (brokerSupportsStopOrders === null) {
    return {
      allowed: false,
      reason: 'whether the broker accepts stop orders was not established. UNKNOWN is not YES, and an entry '
        + 'taken on an unverified protection promise is an unprotected entry.',
    };
  }
  if (brokerSupportsStopOrders === false) {
    return {
      allowed: false,
      reason: 'the broker cannot hold a protective stop. The only available stop would live in this process, '
        + 'and this process does not persist open positions.',
    };
  }
  return { allowed: true, reason: `stop planned at ${p.stopPrice} risking ₹${p.riskRs}, and the broker can hold it` };
}

module.exports = {
  plan, stopOrder, protectionState, trail, evaluate, mayOpen, freshness,
  roundStopToTick, PROTECTION, ACTION,
};
