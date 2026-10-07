/**
 * SPREAD VERDICT — Antigravity Pro · Module
 *
 * One question, answered honestly: CAN THIS TRADE CLEAR ITS OWN COSTS?
 *
 * ── WHAT THIS IS NOT ───────────────────────────────────────────────────────
 * This is not a prediction, a signal, a recommendation, or a probability that
 * the trade makes money. It cannot see the future and it does not try. It
 * answers a much narrower question that happens to be the one that kills most
 * stock-option trades before direction ever matters:
 *
 *     the spread and the charges take a fixed bite out of this position.
 *     Has this exact contract, today, moved far enough to pay that bite?
 *
 * A trade can pass every check here and still lose — the underlying goes the
 * other way. A trade that FAILS here, though, is one where being right about
 * direction is not enough, and that is worth knowing before entering, not after.
 * Every verdict string below is written to keep that distinction visible.
 *
 * ── WHERE THE THRESHOLDS COME FROM ─────────────────────────────────────────
 * Not from a textbook. From this bot's own chain archive for 2026-09-18 —
 * 210 stocks, 5,565 sweeps, 320,814 quote reads, 316,475 of them two-sided:
 *
 *   spread as % of mid      p25 3.2% · median 7.3% · p75 15.4% · p90 73.3%
 *   by premium              under Rs.1 → 28.6% median; Rs.5-25 → ~2.9%
 *   by moneyness            ATM (<2%) 1.9% · far OTM (>10%) 10.3%
 *   by volume at that read  zero volume 10.6% · over 1 lakh 2.7%
 *   ATM top-of-book askQty  p25 325 shares · median 850
 *
 * And the fact that made this panel worth building: of 1,065 strike-sides whose
 * last-traded high was 2x their low today, 413 (38.8%) never offered a real
 * ask-to-later-bid round trip that cleared costs. The 2x lived inside the
 * quote. A "2X" badge that does not net the spread is reporting the spread.
 *
 * ── THE ANCHOR ─────────────────────────────────────────────────────────────
 * The hurdle is compared against THIS CONTRACT'S OWN measured range today, not
 * against an assumed volatility. `dayRangePct` comes from the sweep store's
 * high/low tracker, which only counts a side that has actually traded today.
 * When that anchor is missing the verdict is UNKNOWN — never a pass by default.
 *
 * Pure: no I/O, no clock beyond what is handed in.
 */
'use strict';

const num = (v) => (v === null || v === undefined || !isFinite(Number(v))) ? null : Number(v);
const r2 = (v) => v === null ? null : +Number(v).toFixed(2);

/* Rank order, worst first. `worst()` folds a list of levels to the lowest. */
const ORDER = ['NO-GO', 'UNKNOWN', 'TIGHT', 'WORKABLE'];
const worst = (levels) => ORDER.find(l => levels.includes(l)) || 'UNKNOWN';

/**
 * Check one leg's book: can it be entered and, more importantly, LEFT?
 *
 * The exit is the half that gets skipped. A leg you can buy but cannot sell is
 * not a position, it is a donation, so the quantity that matters on entry is the
 * ask side and on exit the bid side — and both are checked.
 */
function checkLeg(leg, opts = {}) {
  const notes = [];
  const qtyNeeded = num(leg.qty) || 0;
  const sp = num(leg.spreadPct);
  const vol = num(leg.vol);
  const entryQty = num(leg.side === 'BUY' ? leg.askQty : leg.bidQty);
  const exitQty = num(leg.side === 'BUY' ? leg.bidQty : leg.askQty);
  const fill = num(leg.fill);
  let level = 'WORKABLE';
  const down = (l, msg) => { notes.push({ level: l, msg }); if (ORDER.indexOf(l) < ORDER.indexOf(level)) level = l; };

  const name = `${leg.side} ${leg.type} ${leg.strike}`;

  if (leg.forced) {
    down('NO-GO', `${name}: no two-sided quote — one side of the book is empty, so there is no price to enter or leave at. Priced off LTP, which is a fact about the past.`);
  } else if (sp === null) {
    down('UNKNOWN', `${name}: spread could not be measured.`);
  } else if (sp > 25) {
    down('NO-GO', `${name}: spread is ${sp}% of mid. You give up about ${r2(sp / 2)}% the moment you enter and the same again to leave — over a quarter of the premium, before the stock moves at all.`);
  } else if (sp > 10) {
    down('TIGHT', `${name}: spread is ${sp}% of mid — in the wide tail (only a quarter of quotes we measured are above 15.4%). A real part of any move is inside this quote.`);
  } else if (sp > 3) {
    notes.push({ level: 'WORKABLE', msg: `${name}: spread ${sp}% — middling, near the 7.3% median of this universe. Survivable, but it is a cost, not a rounding error.` });
  } else {
    notes.push({ level: 'WORKABLE', msg: `${name}: spread ${sp}% — the liquid band, comparable to the ATM quotes we measured at 1.9%.` });
  }

  /* A cheap premium is a blocker on a leg you BUY and merely a note on one you
     SELL, and collapsing the two was wrong: the first sinks the trade, the
     second is just a small credit.

     On a bought leg the premium IS the position — at Rs.0.05 the 5-paisa tick is
     a 100% move, so the quote's own width swamps anything the stock does. On a
     sold leg inside a defined spread the same Rs.0.55 is simply a credit that
     barely dents the cost while still capping the upside. Worth saying; not
     worth blocking. The earlier version refused a perfectly ordinary ITC bull
     call spread because its short wing was cheap. */
  const tickShare = (fill !== null && fill > 0) ? (0.05 / fill) * 100 : null;
  if (fill !== null && fill < 1) {
    const measured = sp !== null ? `Its measured spread is ${sp}%` : 'Under Rs.1 the median spread on this universe is 28.6%';
    if (leg.side === 'BUY') {
      down('NO-GO', `${name}: premium is Rs.${fill} — the whole position is this number. ${measured}, and one 5-paisa tick alone is ${r2(tickShare)}% of it. A "2X" at this price is usually the bid and the ask, not a move.`);
    } else {
      down('TIGHT', `${name}: sold for Rs.${fill}. ${measured}. The credit is small enough that this leg barely reduces the cost while still capping the upside — check it is worth writing at all.`);
    }
  } else if (fill !== null && fill < 2 && leg.side === 'BUY') {
    down('TIGHT', `${name}: premium Rs.${fill} — the Rs.1-2 band, median spread 9.5%. One tick is ${r2(tickShare)}% of this price.`);
  }

  if (vol === 0) {
    down('NO-GO', `${name}: zero volume today. Nothing has traded in this contract, so the quote is an offer nobody has taken. Exiting means being the first trade of the day, at whatever price is there.`);
  } else if (vol !== null && vol < 10000) {
    down('TIGHT', `${name}: only ${vol.toLocaleString('en-IN')} traded today — thin. Median spread in this volume band is 7.2%.`);
  }

  if (qtyNeeded > 0 && entryQty !== null) {
    if (entryQty < qtyNeeded) {
      down('TIGHT', `${name}: you need ${qtyNeeded.toLocaleString('en-IN')} but only ${entryQty.toLocaleString('en-IN')} is showing at the ${leg.side === 'BUY' ? 'ask' : 'bid'}. The rest fills deeper in the book, worse than the price quoted here.`);
    }
  }
  if (qtyNeeded > 0 && exitQty !== null && exitQty < qtyNeeded) {
    down('TIGHT', `${name}: the EXIT side shows only ${exitQty.toLocaleString('en-IN')} against the ${qtyNeeded.toLocaleString('en-IN')} you would need to get out. Entry depth is not exit depth.`);
  }

  return { name, level, spreadPct: sp, vol, entryQty, exitQty, qtyNeeded, notes };
}

/**
 * The whole position.
 *
 * @param {object} a
 *   costs        the `costs` block from payoff-engine.buildPayoff
 *   hurdlePct    break-even as % of outlay if exited in the market
 *   hurdleHeldPct break-even as % of outlay if held to expiry
 *   legs         [{ side,type,strike,qty,fill,spreadPct,forced,vol,bidQty,askQty,
 *                   dayHigh,dayLow,dayReads }]
 *   lotSizeKnown false when the lot size had to be defaulted
 */
function verdict(a = {}) {
  const costs = a.costs || {};
  const legs = (a.legs || []).map(l => checkLeg(l, a));
  const hurdle = num(a.hurdlePct);
  const hurdleHeld = num(a.hurdleHeldPct);
  const blockers = [], warnings = [], ok = [];

  for (const L of legs) for (const nte of L.notes) {
    (nte.level === 'NO-GO' ? blockers : nte.level === 'TIGHT' || nte.level === 'UNKNOWN' ? warnings : ok).push(nte.msg);
  }

  /* The anchor: how far did the legs we are BUYING actually travel today?
     Long legs only — that is the side whose move has to pay for the position.
     Each leg's range is (high − low) / low on its own traded prices. */
  const ranges = (a.legs || [])
    .filter(l => l.side === 'BUY')
    .map(l => {
      const hi = num(l.dayHigh), lo = num(l.dayLow);
      return (hi !== null && lo !== null && lo > 0) ? { pct: (hi - lo) / lo * 100, reads: num(l.dayReads) || 0, name: `${l.type} ${l.strike}` } : null;
    })
    .filter(Boolean);

  /* The SMALLEST long-leg range, not the largest. A spread only pays if the
     structure moves, and quoting the best leg would flatter a position whose
     other leg never budged. */
  const anchor = ranges.length ? ranges.reduce((b, x) => (x.pct < b.pct ? x : b)) : null;
  const headroom = (anchor && hurdle && hurdle > 0) ? anchor.pct / hurdle : null;

  const anchorPreview = anchor;
  let level, headline, anchorLine;
  if (!a.legs || !a.legs.length) {
    level = 'UNKNOWN'; headline = 'No legs to judge.';
  } else if (blockers.length) {
    level = 'NO-GO';
    headline = `This position cannot clear its own costs on the book as it stands — ${blockers.length} blocking problem${blockers.length > 1 ? 's' : ''}.`;
    /* A big measured range sitting under a NO-GO is exactly the trap this panel
       exists for: on 2026-09-18, 413 of the 1,065 strike-sides that printed a 2x
       high/low never offered a round trip that cleared costs. Say so, or the
       range number quietly argues against the verdict beside it. */
    if (anchorPreview && anchorPreview.pct >= 50) {
      headline += ` Its ${r2(anchorPreview.pct)}% high-to-low today is not a move you could have taken — at this width the range is mostly the gap between the bid and the ask.`;
    }
  } else if (hurdle === null) {
    level = 'UNKNOWN';
    headline = 'The cost hurdle could not be computed, so there is nothing to judge against.';
  } else if (!anchor) {
    level = 'UNKNOWN';
    headline = `You need +${hurdle}% on the outlay to break even if you exit in the market — but none of the long legs has traded enough today for us to say whether that much movement is on offer.`;
  } else if (headroom < 1) {
    level = 'NO-GO';
    headline = `The hurdle is bigger than the move. Breaking even needs +${hurdle}% on the outlay; the long leg's entire high-to-low range today was ${r2(anchor.pct)}%. Catching the whole of today's move, perfectly timed, still would not have paid the costs.`;
  } else if (headroom < 2) {
    level = 'TIGHT';
    headline = `Break-even needs +${hurdle}%, and the long leg's whole range today was ${r2(anchor.pct)}% — about ${r2(headroom)}x the hurdle. You would have to catch most of the day's move, both ends, to come out ahead.`;
  } else {
    level = 'TIGHT';
    headline = `Break-even needs +${hurdle}%, against a ${r2(anchor.pct)}% range on the long leg today — roughly ${r2(headroom)}x the hurdle. The costs are payable out of a move this size.`;
    if (headroom >= 3 && !warnings.length) {
      level = 'WORKABLE';
      headline = `The costs are small next to the movement on offer: break-even needs +${hurdle}%, and the long leg ranged ${r2(anchor.pct)}% today — about ${r2(headroom)}x. Nothing in the book blocks this trade.`;
    }
  }

  if (level !== 'NO-GO' && warnings.length && level === 'WORKABLE') level = 'TIGHT';

  if (anchor) {
    anchorLine = `Measured on ${anchor.name}: high/low ${r2(anchor.pct)}% across ${anchor.reads} read${anchor.reads === 1 ? '' : 's'} today. `
      + (anchor.reads < 5
        ? `Only ${anchor.reads} reads — the sweep reaches each stock about every 14 minutes, so this range is a floor, not the true day range.`
        : `The sweep reads each stock about every 14 minutes, so the true intraday range is at least this wide and probably wider.`);
  }

  if (a.lotSizeKnown === false) {
    warnings.unshift('Lot size is unknown for this symbol, so the quantities every depth check above used are per single share. Treat the depth verdict as unproven.');
    if (level === 'WORKABLE') level = 'TIGHT';
  }
  if (costs.pricing === 'ltp') {
    warnings.unshift('Legs are priced at LTP, not at the book. The spread is not in the hurdle, so the hurdle shown is too low and this verdict is more generous than the market is.');
    if (level === 'WORKABLE') level = 'TIGHT';
  }

  return {
    level, headline, anchorLine,
    hurdlePct: hurdle, hurdleHeldPct: hurdleHeld,
    anchorPct: anchor ? r2(anchor.pct) : null,
    anchorLeg: anchor ? anchor.name : null,
    anchorReads: anchor ? anchor.reads : null,
    headroom: headroom === null ? null : r2(headroom),
    blockers, warnings, ok,
    legs,
    disclaimer: 'This judges COSTS ONLY — whether the spread and charges are payable out of the movement this contract has actually shown today. It is not a forecast and says nothing about direction. A trade that passes here can still lose; one that fails here needs more than a correct call to come out ahead.',
  };
}

module.exports = { verdict, checkLeg, worst };
