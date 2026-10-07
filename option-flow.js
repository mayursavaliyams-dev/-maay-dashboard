'use strict';
/**
 * option-flow — is one side of a stock's options being BOUGHT while sellers have
 * stepped away?
 *
 * Pure. Given one chain record and the previous record of the same day, per side
 * (calls, puts) over the strikes around the ATM, it measures three things and only
 * then names a state.
 *
 *   1. WHO IS WAITING IN THE QUEUE — the broker's best bid quantity against its best
 *      ask quantity on each strike. `buyPressure` = bidQty ÷ (bidQty + askQty).
 *      This is the TOP of the book only, at the moment of the read — not the whole
 *      order book, and not a trade.
 *   2. SELLERS NOT QUOTING — strikes with a live bid and no ask at all (no ask price,
 *      or an ask quantity of zero).
 *   3. WHAT HAPPENED SINCE THE LAST READ, strike by strike on the SAME contract:
 *        premium up,   OI up    → NEW_BUYING        (buyers opening)
 *        premium up,   OI down  → SELLERS_COVERING  (sellers closing — buying back)
 *        premium down, OI up    → NEW_SELLING       (sellers opening)
 *        premium down, OI down  → BUYERS_EXITING    (buyers closing)
 *      weighted by how much OI moved, and only where contracts actually traded.
 *
 * THE STATE
 *
 *   ONLY_BUYERS     queue leans to buyers (≥ MIN_PRESSURE), the premium rose, contracts
 *                   traded, and ≥ MIN_SIDE_SHARE of the OI that moved was on the buying
 *                   side (new buying + sellers covering)
 *   ONLY_SELLERS    the mirror image
 *   MIXED           measured, and neither side dominates
 *   NOT_EVALUABLE   no previous read today, nothing traded between the reads, or no
 *                   queue quantities — with the reason; never MIXED by default
 *
 * WHAT THIS IS NOT. A description of the last ~15 minutes of one side's order flow,
 * from snapshots. It has no measured predictive value, it is not a direction, and the
 * thresholds below are judgements, stated as such. A NEW_BUYING reading on calls and
 * a SELLERS_COVERING reading are different stories and are kept apart.
 */

/* Judgement, not measurement — visible on the page and in every result. */
const WINDOW = 2;             // strikes each side of the ATM → up to 5 strikes
const MIN_PRESSURE = 0.75;    // bid quantity at least 3× ask quantity
const MIN_SIDE_SHARE = 0.8;   // 80% of the OI that moved was on one side

const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const r2 = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

function windowOf(strikes, atmK) {
  const s = (strikes || []).filter((x) => x && x.k !== null && x.k !== undefined).slice().sort((a, b) => a.k - b.k);
  const i = s.findIndex((x) => x.k === atmK);
  if (i < 0) return [];
  return s.slice(Math.max(0, i - WINDOW), i + WINDOW + 1);
}

function side(cur, prevByK, key) {
  let bidQty = 0, askQty = 0, quoted = 0, noAsk = 0;
  const classes = { NEW_BUYING: 0, SELLERS_COVERING: 0, NEW_SELLING: 0, BUYERS_EXITING: 0 };
  let traded = 0, premNum = 0, premDen = 0, compared = 0;
  const strikes = [];
  for (const s of cur) {
    const o = s[key] || {};
    const bid = num(o.bid), ask = num(o.ask), bq = num(o.bidQty), aq = num(o.askQty);
    if (bq !== null && aq !== null && (bq > 0 || aq > 0)) { bidQty += bq; askQty += aq; quoted++; }
    const sellersAway = bid !== null && bid > 0 && (ask === null || ask <= 0 || aq === 0);
    if (sellersAway) noAsk++;

    let cls = null, dOi = null, dVol = null, dPremPct = null;
    const p = prevByK.get(s.k);
    const po = p ? (p[key] || {}) : null;
    if (po) {
      const ltp = num(o.ltp), pltp = num(po.ltp), oi = num(o.oi), poi = num(po.oi), vol = num(o.vol), pvol = num(po.vol);
      dVol = vol !== null && pvol !== null ? vol - pvol : null;
      dOi = oi !== null && poi !== null ? oi - poi : null;
      if (ltp !== null && pltp !== null && pltp > 0 && ltp > 0) dPremPct = ((ltp - pltp) / pltp) * 100;
      if (dVol !== null && dVol > 0 && dOi !== null && dOi !== 0 && dPremPct !== null && dPremPct !== 0) {
        cls = dPremPct > 0 ? (dOi > 0 ? 'NEW_BUYING' : 'SELLERS_COVERING') : (dOi > 0 ? 'NEW_SELLING' : 'BUYERS_EXITING');
        classes[cls] += Math.abs(dOi);
      }
      if (dVol !== null && dVol > 0) traded += dVol;
      if (dPremPct !== null && dVol !== null && dVol > 0) { premNum += dPremPct * dVol; premDen += dVol; compared++; }
    }
    strikes.push({ k: s.k, bidQty: bq, askQty: aq, sellersAway, class: cls, dOi, dVol, dPremPct: r2(dPremPct) });
  }
  const moved = Object.values(classes).reduce((a, b) => a + b, 0);
  const buyShare = moved > 0 ? (classes.NEW_BUYING + classes.SELLERS_COVERING) / moved : null;
  const pressure = quoted > 0 && bidQty + askQty > 0 ? bidQty / (bidQty + askQty) : null;
  const premAvg = premDen > 0 ? premNum / premDen : null;

  let state, why;
  if (!prevByK.size) { state = 'NOT_EVALUABLE'; why = 'no earlier read today to compare with'; }
  else if (!compared || traded <= 0) { state = 'NOT_EVALUABLE'; why = 'nothing traded near the ATM since the last read'; }
  else if (pressure === null) { state = 'NOT_EVALUABLE'; why = 'the broker sent no queue quantities for these strikes'; }
  else if (moved === 0) { state = 'NOT_EVALUABLE'; why = 'contracts traded but open interest did not move — who opened or closed cannot be told'; }
  else if (pressure >= MIN_PRESSURE && premAvg > 0 && buyShare >= MIN_SIDE_SHARE) {
    state = 'ONLY_BUYERS';
    why = classes.SELLERS_COVERING > classes.NEW_BUYING ? 'sellers are closing (buying back) and the ask queue is thin' : 'new buying, and the ask queue is thin';
  } else if (pressure <= 1 - MIN_PRESSURE && premAvg < 0 && buyShare <= 1 - MIN_SIDE_SHARE) {
    state = 'ONLY_SELLERS';
    why = classes.BUYERS_EXITING > classes.NEW_SELLING ? 'buyers are closing and the bid queue is thin' : 'new selling, and the bid queue is thin';
  } else { state = 'MIXED'; why = 'both sides active — neither dominates'; }

  const lead = moved > 0 ? Object.entries(classes).sort((a, b) => b[1] - a[1])[0][0] : null;
  return {
    state, why,
    buyPressure: r2(pressure), bidQty: quoted ? bidQty : null, askQty: quoted ? askQty : null,
    sellersNotQuoting: noAsk, strikesInWindow: cur.length,
    premiumChangePct: r2(premAvg), tradedSinceLastRead: traded > 0 ? traded : null,
    oiMoved: moved || null, buySideShare: r2(buyShare), leading: lead, byClass: classes,
    strikes,
  };
}

/**
 * @param {object} rec    { strikes, ind: { atmStrike:{v} }, day, at }
 * @param {object|null} prev  the previous record of the same day
 */
function assess(rec, prev) {
  const atmK = rec && rec.ind && rec.ind.atmStrike ? rec.ind.atmStrike.v : null;
  const base = { rules: { window: WINDOW, minPressure: MIN_PRESSURE, minSideShare: MIN_SIDE_SHARE,
                          grade: 'thresholds are judgement, not measured; top-of-book quantities at the moment of the read' } };
  if (atmK === null || !rec.strikes || !rec.strikes.length) {
    const na = { state: 'NOT_EVALUABLE', why: 'no ATM strike (no spot or no strikes)' };
    return { ...base, ce: na, pe: na, sinceMin: null };
  }
  const cur = windowOf(rec.strikes, atmK);
  const same = prev && prev.ok && prev.day === rec.day && Array.isArray(prev.strikes);
  const prevByK = new Map(same ? prev.strikes.filter((s) => s && s.k !== null).map((s) => [s.k, s]) : []);
  return {
    ...base,
    sinceMin: same ? Math.round((Number(rec.at) - Number(prev.at)) / 60000) : null,
    ce: side(cur, prevByK, 'ce'),
    pe: side(cur, prevByK, 'pe'),
  };
}

module.exports = { assess, WINDOW, MIN_PRESSURE, MIN_SIDE_SHARE };
