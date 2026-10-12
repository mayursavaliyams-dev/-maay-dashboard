/**
 * PAYOFF ENGINE — Antigravity Pro · Module (strategy builder)
 *
 * Multi-leg option strategy → expiry payoff curve, breakevens, max P/L, net
 * credit/debit, combined Greeks (Black-Scholes), and Probability-of-Profit (PoP,
 * lognormal at expiry). PURE — no I/O; the server supplies leg premiums/IV/spot.
 *
 * leg = { type:'CE'|'PE', side:'BUY'|'SELL', strike, premium, lots, iv?, bid?, ask? }
 * ctx = { spot, dteDays, lotSize, riskFreeRate=0.06, pricing, applyCosts }
 *
 * ── WHY LEGS ARE PRICED AT ASK/BID AND NOT AT LTP ──────────────────────────
 * This builder used to price every leg at the last traded price. That is the
 * single most flattering assumption an options tool can make, and on this
 * universe it is wrong by a lot. Measured on our own chain archive for
 * 2026-09-18 — 210 stocks, 5,565 sweeps, 316,475 two-sided quotes:
 *
 *     median (ask − bid) / mid ............  7.3%
 *     ATM (within 2% of spot) .............  1.9%
 *     premium under Rs.1 .................. 28.6%
 *     strike-side with zero volume ........ 10.6%
 *
 * Against that, the whole round-trip charge bill is ~0.42% of a Rs.20,000
 * premium. The spread is not a rounding error next to charges; it is 15x the
 * charges and it is the entire question. A payoff curve drawn at LTP shows a
 * profit that the book never offered.
 *
 * So: a BUY leg fills at the ASK, a SELL leg fills at the BID. `pricing:'ltp'`
 * restores the old behaviour, and is labelled optimistic wherever it is shown,
 * because it is. When a leg carries no two-sided quote we fall back to LTP and
 * say so per leg in `costs.legs[].priced` — we do not invent a spread.
 *
 * ── WHICH COSTS LAND WHERE ─────────────────────────────────────────────────
 * Entry spread is already inside the fill price, so it is not subtracted again.
 * At expiry an option settles at intrinsic and there is no book to cross, so a
 * held-to-expiry curve carries charges only. Exiting early crosses the spread a
 * second time, which is `costs.exitAtMarket`. Both are reported; the curve is
 * drawn on the expiry basis because that is what a payoff diagram means.
 */
'use strict';

const { roundTripCharges } = require('./charges');

const round = (v, d = 2) => +(+v).toFixed(d);
const npdf = x => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
// Abramowitz-Stegun normal CDF
function ncdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.319381530 * t - 0.356563782 * t * t + 1.781477937 * t ** 3 - 1.821255978 * t ** 4 + 1.330274429 * t ** 5;
  const p = 1 - npdf(x) * d;
  return x >= 0 ? p : 1 - p;
}

const n = v => (v === null || v === undefined || !isFinite(Number(v))) ? null : Number(v);

/** payoff of a single leg at expiry spot S, per unit (before ×lots×lotSize). */
function legPayoff(leg, S) {
  const intrinsic = leg.type === 'CE' ? Math.max(S - leg.strike, 0) : Math.max(leg.strike - S, 0);
  const prem = Number(leg.premium) || 0;
  return leg.side === 'BUY' ? (intrinsic - prem) : (prem - intrinsic);
}

/** Black-Scholes greeks for one leg (r default 0.06, per-day theta, per-1%-vol vega). */
function legGreeks(leg, spot, dteDays, r) {
  const K = leg.strike, sigma = (Number(leg.iv) || 12) / 100, T = Math.max(0.5, dteDays) / 365;
  if (!(spot > 0 && K > 0 && sigma > 0 && T > 0)) return { delta: 0, gamma: 0, theta: 0, vega: 0 };
  const d1 = (Math.log(spot / K) + (r + sigma * sigma / 2) * T) / (sigma * Math.sqrt(T));
  const d2 = d1 - sigma * Math.sqrt(T);
  const delta = leg.type === 'CE' ? ncdf(d1) : ncdf(d1) - 1;
  const gamma = npdf(d1) / (spot * sigma * Math.sqrt(T));
  const vega = spot * npdf(d1) * Math.sqrt(T) / 100;
  const thetaAnnual = leg.type === 'CE'
    ? -(spot * npdf(d1) * sigma) / (2 * Math.sqrt(T)) - r * K * Math.exp(-r * T) * ncdf(d2)
    : -(spot * npdf(d1) * sigma) / (2 * Math.sqrt(T)) + r * K * Math.exp(-r * T) * ncdf(-d2);
  return { delta, gamma, theta: thetaAnnual / 365, vega };
}

/** Black-Scholes price per unit (r annual, T years). T ≤ 0 or σ ≤ 0 → intrinsic. Null when spot/strike invalid. */
function bsPrice(type, spot, K, sigma, T, r = 0.06) {
  if (!(spot > 0 && K > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(spot - K, 0) : Math.max(K - spot, 0);
  if (!(T > 0) || !(sigma > 0)) return intrinsic;
  const sT = sigma * Math.sqrt(T);
  const d1 = (Math.log(spot / K) + (r + sigma * sigma / 2) * T) / sT;
  const d2 = d1 - sT;
  const disc = K * Math.exp(-r * T);
  return type === 'CE' ? spot * ncdf(d1) - disc * ncdf(d2) : disc * ncdf(-d2) - spot * ncdf(-d1);
}

/* T74 (S2 T110, 2026-10-12): WHAT-IF SCENARIOS.
   Input  scenarios[] = { dSpotPct, dIvPts, days }  — spot shifted by dSpotPct %, every leg's IV
          by dIvPts vol points, and `days` calendar days elapsed (DTE shrinks; at 0 the leg is
          worth its intrinsic). Capped at MAX_SCENARIOS; anything malformed is refused with the
          index, never coerced.
   Output rows = { dSpotPct, dIvPts, days, spot, dteDays, pnl, pnlNet, legs[] } — Black-Scholes
          re-price of every leg (the same model legGreeks uses, same r) minus its FILL price,
          signed by side, × lots × lotSize, in ₹. `pnl` is null when any leg has no premium (a
          fill of 0 is not a price). `pnlNet` also takes off the exit-at-market cost (charges +
          crossing the book again) when costs are applied, else null.
   A leg with no IV of its own is priced at 12% — the same fallback legGreeks uses — and is
   marked ivAssumed:true on the leg, because then the model's "today" price can sit far from
   the fill and every scenario inherits that gap (`basisGap` reports it at dSpot 0 / dIv 0 / 0 d). */
const MAX_SCENARIOS = 50;
function validateScenarios(list) {
  if (list === undefined || list === null) return { ok: true, rows: null };
  if (!Array.isArray(list)) return { ok: false, error: 'scenarios must be an array of {dSpotPct, dIvPts, days}' };
  if (list.length > MAX_SCENARIOS) return { ok: false, error: `at most ${MAX_SCENARIOS} scenarios (got ${list.length})` };
  const rows = [];
  const field = (o, k, lo, hi, i) => {
    if (o[k] === undefined || o[k] === null || o[k] === '') return { v: 0 };
    const v = Number(o[k]);
    if (!Number.isFinite(v)) return { err: `scenarios[${i}].${k} is not a number` };
    if (v < lo || v > hi) return { err: `scenarios[${i}].${k} = ${v} is outside ${lo}..${hi}` };
    return { v };
  };
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, error: `scenarios[${i}] must be an object` };
    const a = field(o, 'dSpotPct', -50, 50, i), b = field(o, 'dIvPts', -50, 100, i), c = field(o, 'days', 0, 365, i);
    const err = a.err || b.err || c.err;
    if (err) return { ok: false, error: err };
    rows.push({ dSpotPct: a.v, dIvPts: b.v, days: c.v });
  }
  return { ok: true, rows };
}

function scenarioRows(L, ctx, rows) {
  const { spot, dteDays, lotSize, r, exitCost } = ctx;
  const legIv = (l) => (Number(l.iv) || 12);
  const priceAt = (l, S, ivPts, days) => {
    const T = Math.max(0, dteDays - days) / 365;
    const sigma = Math.max(0.5, legIv(l) + ivPts) / 100;   // a vol below 0.5 % is floored, not negative
    return bsPrice(l.type, S, l.strike, sigma, T, r);
  };
  const one = (sc) => {
    const S = spot * (1 + sc.dSpotPct / 100);
    let pnl = 0, missing = false;
    const legs = L.map((l) => {
      const q = l.lots * lotSize, sgn = l.side === 'BUY' ? 1 : -1;
      const px = priceAt(l, S, sc.dIvPts, sc.days);
      if (!(l.premium > 0) || px === null) { missing = true; return { price: px === null ? null : round(px), pnl: null }; }
      const p = (px - l.premium) * sgn * q;
      pnl += p;
      return { price: round(px), pnl: round(p) };
    });
    return {
      dSpotPct: sc.dSpotPct, dIvPts: sc.dIvPts, days: sc.days,
      spot: round(S), dteDays: round(Math.max(0, dteDays - sc.days), 2),
      pnl: missing ? null : round(pnl),
      pnlNet: missing || exitCost === null ? null : round(pnl - exitCost),
      legs,
    };
  };
  const base = one({ dSpotPct: 0, dIvPts: 0, days: 0 });
  return { rows: rows.map(one), basisGap: base.pnl };
}

/**
 * Decide what one leg actually fills at, and what crossing the book costs.
 *
 * Returns { fill, mid, spread, spreadPct, priced, why } where `priced` is one of
 * 'ask' | 'bid' | 'ltp' — the caller shows it, so a leg that silently fell back
 * to LTP is visible as such instead of passing for a real quote.
 */
function priceLeg(leg, pricing) {
  const bid = n(leg.bid), ask = n(leg.ask), ltp = n(leg.premium) ?? n(leg.ltp) ?? 0;
  const twoSided = bid !== null && ask !== null && bid > 0 && ask > 0 && ask >= bid;

  if (pricing === 'ltp' || !twoSided) {
    return {
      fill: ltp, mid: twoSided ? round((bid + ask) / 2, 4) : ltp,
      spread: twoSided ? round(ask - bid, 4) : null,
      spreadPct: twoSided ? round((ask - bid) / ((ask + bid) / 2) * 100, 2) : null,
      priced: 'ltp',
      /* `forced` separates "this strike side has no book" from "you asked for LTP".
         Both end up at the LTP, but only the first is a data gap worth warning
         about; counting a deliberate LTP run as 2 unpriced legs told the user
         their quotes were missing when they were sitting right there. */
      forced: !twoSided,
      why: !twoSided
        ? 'no two-sided quote on this strike side — fell back to LTP, spread unknown (not assumed zero)'
        : 'priced at LTP because you asked for it — optimistic, the book may not be there',
    };
  }
  const mid = (bid + ask) / 2;
  const buy = leg.side === 'BUY';
  return {
    forced: false,
    fill: buy ? ask : bid,
    mid: round(mid, 4),
    spread: round(ask - bid, 4),
    spreadPct: round((ask - bid) / mid * 100, 2),
    priced: buy ? 'ask' : 'bid',
    why: buy ? 'a buy lifts the ask' : 'a sell hits the bid',
  };
}

/**
 * Money, per leg and in total: what leaves the account, what comes back, what
 * the spread took, what the exchange took.
 *
 * `buyAmount` is the headline number — the gross rupees the long legs cost at
 * the ask. It is NOT netted against the short legs' credit, because that credit
 * does not reduce the cash the broker blocks on a debit spread's long leg, and
 * netting it is how a Rs.40,000 position gets described as a Rs.9,000 one.
 */
function computeCosts(L, lotSize, pricing) {
  const qty = l => l.lots * lotSize;
  const legs = [];
  let buyAmount = 0, sellCredit = 0, entrySpread = 0, charges = 0, unpriced = 0;

  for (const l of L) {
    const p = priceLeg(l, pricing);
    const q = qty(l);
    const gross = p.fill * q;
    if (l.side === 'BUY') buyAmount += gross; else sellCredit += gross;
    if (p.forced) unpriced++;
    // distance from mid, per unit, times quantity — what crossing cost on entry
    if (p.spread !== null) entrySpread += (p.spread / 2) * q;
    // each leg is its own contract and its own pair of orders
    charges += roundTripCharges(p.fill, p.fill, q).total;

    legs.push({
      side: l.side, type: l.type, strike: l.strike, lots: l.lots, qty: q,
      bid: n(l.bid), ask: n(l.ask), ltp: n(l.premium),
      fill: round(p.fill), mid: p.mid, spread: p.spread, spreadPct: p.spreadPct,
      priced: p.priced, forced: !!p.forced, why: p.why,
      gross: round(gross),
    });
  }

  const netDebit = buyAmount - sellCredit;
  return {
    legs,
    buyAmount: round(buyAmount),
    sellCredit: round(sellCredit),
    netDebit: round(netDebit),
    netType: netDebit >= 0 ? 'DEBIT' : 'CREDIT',
    entrySpread: round(entrySpread),
    exitSpread: round(entrySpread),          // crossing back costs the same, if the book is unchanged
    charges: round(charges),
    // held to expiry: entry spread is already inside the fill price, and an
    // expiring option settles at intrinsic — there is no book to cross.
    heldToExpiry: round(charges),
    // closed in the market before expiry: you cross the book a second time.
    exitAtMarket: round(charges + entrySpread),
    unpricedLegs: unpriced,
    pricing: pricing === 'ltp' ? 'ltp' : 'ask-bid',
    note: pricing === 'ltp'
      ? 'Legs priced at LTP. The spread is NOT in these numbers — treat every figure here as the best case that the book may never have offered.'
      : 'Buy legs filled at the ask, sell legs at the bid. Entry spread is already inside the fill price, so it is not charged twice. "Exit at market" adds crossing the book a second time.',
  };
}

function buildPayoff(legs, ctx = {}) {
  const L = (legs || []).filter(l => l && l.strike > 0 && (l.type === 'CE' || l.type === 'PE'))
    .map(l => ({ type: l.type, side: l.side === 'SELL' ? 'SELL' : 'BUY', strike: +l.strike, premium: Number(l.premium) || 0, lots: Math.max(1, Number(l.lots) || 1), iv: Number(l.iv) || null, bid: n(l.bid), ask: n(l.ask) }));
  if (!L.length) return { available: false, reason: 'no valid legs' };
  const spot = Number(ctx.spot) || 0;
  const lotSize = Math.max(1, Number(ctx.lotSize) || 1);
  const dteDays = Math.max(0.5, Number(ctx.dteDays) || 3);
  const r = ctx.riskFreeRate != null ? ctx.riskFreeRate : 0.06;
  const pricing = ctx.pricing === 'ltp' ? 'ltp' : 'ask-bid';
  const applyCosts = ctx.applyCosts !== false;
  if (!(spot > 0)) return { available: false, reason: 'spot required' };

  const costs = computeCosts(L, lotSize, pricing);

  /* The curve is drawn on the fill price, not the LTP. Overwriting `premium`
     here rather than threading a second field through legPayoff keeps one
     definition of "what this leg cost" for every number below it. */
  costs.legs.forEach((c, i) => { L[i].premium = c.fill; });

  const qty = l => l.lots * lotSize;
  // charges ride on the whole position, so they shift the curve, they do not tilt it
  const drag = applyCosts ? costs.heldToExpiry : 0;
  const total = S => L.reduce((s, l) => s + legPayoff(l, S) * qty(l), 0) - drag;

  // net credit(+)/debit(-) at the fill price
  const netCredit = round(L.reduce((s, l) => s + (l.side === 'SELL' ? l.premium : -l.premium) * qty(l), 0));

  // curve ±35% of spot
  const lo = spot * 0.65, hi = spot * 1.35, steps = 121;
  const curve = [];
  for (let i = 0; i <= steps; i++) {
    const S = round(lo + (hi - lo) * i / steps);
    curve.push({ spot: S, payoff: round(total(S)) });
  }
  // breakevens — zero-crossings on the curve (linear interpolation)
  const breakevens = [];
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1], b = curve[i];
    if ((a.payoff <= 0 && b.payoff > 0) || (a.payoff >= 0 && b.payoff < 0)) {
      const t = a.payoff / (a.payoff - b.payoff);
      breakevens.push(round(a.spot + t * (b.spot - a.spot)));
    }
  }
  // max profit / loss over the plotted range
  let maxProfit = -Infinity, maxLoss = Infinity;
  for (const p of curve) { if (p.payoff > maxProfit) maxProfit = p.payoff; if (p.payoff < maxLoss) maxLoss = p.payoff; }

  // unbounded-risk flags — net short calls = unbounded upside loss; net short puts = large downside loss
  const netCE = L.reduce((s, l) => s + (l.type === 'CE' ? (l.side === 'SELL' ? 1 : -1) * l.lots : 0), 0);
  const netPE = L.reduce((s, l) => s + (l.type === 'PE' ? (l.side === 'SELL' ? 1 : -1) * l.lots : 0), 0);
  const unbounded = { upside: netCE > 0, downside: netPE > 0 };

  // Probability of Profit — lognormal S_T, mass over the profit intervals
  const sigmaAtm = ((L.find(l => l.iv) || {}).iv || ctx.ivPct || 12) / 100;
  const T = dteDays / 365, s = sigmaAtm * Math.sqrt(T);
  const mu = Math.log(spot) + (-0.5 * sigmaAtm * sigmaAtm) * T;
  const lnCdf = x => (x <= 0 ? 0 : ncdf((Math.log(x) - mu) / s));
  const bounds = [spot * 0.01, ...breakevens.slice().sort((a, b) => a - b), spot * 5];
  let pop = 0;
  for (let i = 1; i < bounds.length; i++) {
    const a = bounds[i - 1], b = bounds[i], mid = (a + b) / 2;
    if (total(mid) > 0) pop += lnCdf(b) - lnCdf(a);
  }
  pop = Math.max(0, Math.min(1, pop));

  // combined greeks
  const g = { delta: 0, gamma: 0, theta: 0, vega: 0 };
  const legGreekRows = [];
  for (const l of L) {
    const lg = legGreeks(l, spot, dteDays, r), sgn = l.side === 'BUY' ? 1 : -1;
    g.delta += lg.delta * sgn * qty(l); g.gamma += lg.gamma * sgn * qty(l);
    g.theta += lg.theta * sgn * qty(l); g.vega += lg.vega * sgn * qty(l);
    /* T74: per leg, ₹ position and signed (a short leg's delta is negative). */
    legGreekRows.push({
      greeks: { delta: round(lg.delta * sgn * qty(l), 2), gamma: round(lg.gamma * sgn * qty(l), 4),
                theta: round(lg.theta * sgn * qty(l)), vega: round(lg.vega * sgn * qty(l)) },
      ivAssumed: !(Number(l.iv) > 0),
    });
  }
  legGreekRows.forEach((x, i) => { L[i].greeks = x.greeks; L[i].ivAssumed = x.ivAssumed; });

  let scenarios = null, scenarioBasisGap = null;
  if (Array.isArray(ctx.scenarios) && ctx.scenarios.length) {
    const s2 = scenarioRows(L, { spot, dteDays, lotSize, r, exitCost: applyCosts ? costs.exitAtMarket : null }, ctx.scenarios);
    scenarios = s2.rows; scenarioBasisGap = s2.basisGap;
  }

  // rough margin: defined-risk → max loss; else ~12% notional per naked short leg
  const nakedShorts = L.filter(l => l.side === 'SELL').reduce((s, l) => s + l.lots, 0);
  const marginEst = (unbounded.upside || unbounded.downside)
    ? round(nakedShorts * spot * lotSize * 0.12)
    : round(Math.abs(maxLoss));

  /* How far the position has to travel before it is even. Expressed against the
     money actually at risk, because "you need +18% on the premium" is the number
     that decides whether a 2% ATM spread is survivable and a 29% far-OTM one is
     not. Null when nothing was paid (a pure credit position). */
  const atRisk = costs.buyAmount > 0 ? costs.buyAmount : Math.abs(costs.netDebit);
  const breakEvenPctOfOutlay = atRisk > 0 ? round(costs.heldToExpiry / atRisk * 100, 2) : null;
  const breakEvenPctIfExited = atRisk > 0 ? round(costs.exitAtMarket / atRisk * 100, 2) : null;

  return {
    available: true,
    legs: L, spot: round(spot), lotSize, dteDays: round(dteDays, 1),
    netCredit, netType: netCredit >= 0 ? 'CREDIT' : 'DEBIT',
    maxProfit: round(maxProfit), maxLoss: round(maxLoss),
    maxProfitLabel: unbounded.upside ? 'limited (rises with drop)' : round(maxProfit),
    maxLossLabel: (unbounded.upside || unbounded.downside) ? 'UNBOUNDED (naked short)' : round(Math.abs(maxLoss)),
    breakevens, unbounded,
    probabilityOfProfit: round(pop * 100, 1),
    greeks: { delta: round(g.delta, 2), gamma: round(g.gamma, 4), theta: round(g.theta), vega: round(g.vega) },
    marginEst,
    riskReward: (isFinite(maxProfit) && maxLoss < 0 && !(unbounded.upside || unbounded.downside)) ? round(maxProfit / Math.abs(maxLoss), 2) : null,
    curve,
    costs,
    costsApplied: applyCosts,
    breakEvenPctOfOutlay, breakEvenPctIfExited,
    scenarios, scenarioBasisGap,
    note: 'PoP is a lognormal estimate at expiry, not a guarantee. Greeks are Black-Scholes (r=' + r + '). '
      + (applyCosts
        ? 'The curve already has ' + costs.heldToExpiry + ' of charges subtracted, and every leg is filled at ' + (pricing === 'ltp' ? 'LTP' : 'the ask/bid') + '.'
        : 'Costs are NOT subtracted from this curve.'),
  };
}

module.exports = { buildPayoff, legPayoff, legGreeks, ncdf, computeCosts, priceLeg, bsPrice, validateScenarios, MAX_SCENARIOS };
