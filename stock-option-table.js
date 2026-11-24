'use strict';
/**
 * stock-option-table — every F&O stock's option chain, one row each, for a page.
 *
 * Pure: no I/O, no clock of its own. The sweep (stock-options.js) owns the data;
 * this only shapes what the sweep already holds.
 *
 * WHAT EACH ROW REFUSES
 *
 *   a stock not swept yet     is a row with `state: NOT_SWEPT` and nulls — never dropped,
 *                             so 210 rows are always 210 rows and a gap stays visible
 *   a failed refresh          keeps the last good numbers, with `lastAttemptFailed` beside them
 *   a stale record            carries its age; `state: STALE` past `staleMin`
 *   "since open"              only when the ATM strike is the SAME contract as the day's
 *                             first record — a strike roll has no percentage (null, and why)
 *   null                      is null. A missing IV is not 0 IV.
 */

const stockGreeks = require('./stock-option-greeks');
const v = (ind, k) => (ind && ind[k] && ind[k].v !== undefined ? ind[k].v : null);
const r2 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const pct = (a, b) => (a !== null && b !== null && b > 0 ? r2(((a - b) / b) * 100) : null);

/**
 * @param {string} symbol
 * @param {object|null} rec    latest record
 * @param {object|null} first  the day's first good record
 * @param {object} ctx         { now, staleMin, meeting }
 */
function row(symbol, rec, first, ctx = {}) {
  const now = ctx.now || Date.now();
  const staleMin = ctx.staleMin || 30;
  const base = { symbol, meeting: ctx.meeting || null };
  if (!rec) return { ...base, state: 'NOT_SWEPT', why: 'not swept yet in this process or today\'s archive' };
  const ind = rec.ind || null;
  const at = Number(rec.at) || null;
  const ageMin = at ? Math.round((now - at) / 60000) : null;
  const m = rec.master || {};
  if (!rec.ok || !ind) {
    return { ...base, state: 'FAILED', why: rec.reason || 'no chain', at, ageMin,
             sector: m.sector || null, lot: m.lot ?? null, ban: m.banToday === true };
  }
  const spot = v(ind, 'spot');
  const ce = v(ind, 'atmCeLtp'), pe = v(ind, 'atmPeLtp');
  const straddle = ce !== null && pe !== null ? r2(ce + pe) : null;
  const expiry = v(ind, 'expiry');
  const dte = expiry && at ? Math.round((Date.parse(`${expiry}T10:00:00Z`) - at) / 86400e3) : null;

  /* since the day's first record — same contract only */
  let sinceOpen = { ce: null, pe: null, ivPts: null, why: null, firstAt: null };
  if (first && first.ok && first.ind && first !== rec && first.day === rec.day) {
    const k0 = v(first.ind, 'atmStrike'), k1 = v(ind, 'atmStrike');
    const sameStrike = k0 !== null && k0 === k1;
    if (sameStrike) {
      sinceOpen = { ce: pct(ce, v(first.ind, 'atmCeLtp')), pe: pct(pe, v(first.ind, 'atmPeLtp')),
                    ivPts: v(ind, 'atmIv') !== null && v(first.ind, 'atmIv') !== null ? r2(v(ind, 'atmIv') - v(first.ind, 'atmIv')) : null,
                    why: null, firstAt: Number(first.at) || null, basis: 'same ATM contract' };
    } else {
      /* THE ATM MOVED — but the first record holds EVERY strike. Measured 10:37 IST
         2026-09-17: 83 of 210 stocks had rolled their ATM strike since 09:15, and
         all 83 read blank. Today's ATM strike's OWN price in the first record is the
         same contract, so it is compared to itself. Only when that strike was not in
         the first record, or had not traded (LTP 0 or null), is it blank — with why. */
      const s0 = k1 !== null ? (first.strikes || []).find((s) => s && s.k === k1) : null;
      const p0 = (x) => (x !== null && x !== undefined && x > 0 ? x : null);
      const ce0 = s0 ? p0(s0.ce && s0.ce.ltp) : null, pe0 = s0 ? p0(s0.pe && s0.pe.ltp) : null;
      const iv0 = s0 && s0.ce && s0.pe && s0.ce.iv > 0 && s0.pe.iv > 0 ? r2((s0.ce.iv + s0.pe.iv) / 2) : null;
      const found = ce0 !== null || pe0 !== null;
      sinceOpen = {
        ce: pct(ce, ce0), pe: pct(pe, pe0),
        ivPts: v(ind, 'atmIv') !== null && iv0 !== null ? r2(v(ind, 'atmIv') - iv0) : null,
        firstAt: Number(first.at) || null,
        basis: found ? `strike ${k1}'s own first price — the ATM moved from ${k0}` : null,
        why: found ? null
          : !s0 ? `ATM strike rolled ${k0} → ${k1}, and strike ${k1} was not in the first record: no price to compare`
            : `ATM strike rolled ${k0} → ${k1}, and strike ${k1} had not traded at the first record (LTP 0): no price to compare`,
      };
    }
  } else if (first === rec || !first) {
    sinceOpen.why = 'only one record today so far';
  }

  return {
    ...base,
    state: ageMin !== null && ageMin > staleMin ? 'STALE' : 'FRESH',
    at, ageMin, restored: !!rec.restored,
    lastAttemptFailed: rec.lastAttemptFailed || null,
    sector: m.sector || null, lot: m.lot ?? null, ban: m.banToday === true,
    spot, expiry, dte,
    atmStrike: v(ind, 'atmStrike'),
    atmIv: v(ind, 'atmIv'), atmIvCe: v(ind, 'atmIvCe'), atmIvPe: v(ind, 'atmIvPe'),
    ce, pe, straddle,
    straddlePct: straddle !== null && spot > 0 ? r2((straddle / spot) * 100) : null,
    ceSpreadPct: v(ind, 'atmCeSpreadPct'), peSpreadPct: v(ind, 'atmPeSpreadPct'),
    ceOi: v(ind, 'ceOi'), peOi: v(ind, 'peOi'),
    ceOiChg: v(ind, 'ceOiChgDay'), peOiChg: v(ind, 'peOiChgDay'),
    ceVol: v(ind, 'ceVol'), peVol: v(ind, 'peVol'),
    pcrOi: v(ind, 'pcrOi'), pcrVol: v(ind, 'pcrVol'),
    maxPain: v(ind, 'maxPain'), maxPainDistPct: v(ind, 'maxPainDistPct'),
    strikes: v(ind, 'strikes'),
    sinceOpen,
    /* option-flow: who is active on each side since the previous read */
    flow: flowRow(rec.flow),
    timing: timingOf(rec, ctx),
    sincePrevRead: sincePrevOf(rec),
    hl: hlOf(ctx.series, v(ind, 'atmStrike')),
    /* the biggest multiple anywhere in this stock's chain today */
    bestX: bestX(ctx.series),
    news: ctx.news || null,
    cost: costOf(m.lot ?? null, ce, pe),
  };
}

/**
 * What one lot actually costs to BUY, in rupees.
 *
 * An option is quoted per share and traded in lots, so a put price of 3.85 is 3.85 ×
 * the lot size — for POWERGRID's lot of 1,900 that is ₹7,315, not ₹3.85. The quantity
 * is the exchange's current lot size from the instrument master, and a missing lot
 * size gives null with a reason, never a guessed 1. Measured 2026-09-17: 207 of the
 * 210 F&O stocks have a lot size in the master; ATHERENERG, MAHABANK and SAGILITY
 * do not, and those three show no rupee figure at all.
 *
 * BUYING only. What it costs to SELL an option is the broker's margin, which is
 * neither in the option chain nor in the master, so it is not shown here at all
 * rather than shown as a premium credit that looks like the requirement.
 */
function costOf(lot, ce, pe) {
  if (!(lot > 0)) return { lot: null, ce: null, pe: null, both: null, why: 'lot size not in the instrument master — the rupee cost cannot be worked out' };
  const c = ce > 0 ? Math.round(ce * lot) : null;
  const p = pe > 0 ? Math.round(pe * lot) : null;
  return { lot, ce: c, pe: p, both: c !== null && p !== null ? c + p : null,
    basis: `1 lot = ${lot} shares; cost = price × ${lot}, buying only (selling needs broker margin, which the chain does not give)` };
}

/* ── when it was read, and what changed ───────────────────────────────────── */

/* The size of the miss is ESTIMATED on 44 days of NIFTY/BANKNIFTY/SENSEX 1-minute option
   candles (tools/audit-stock-option-hl.js, docs/173) — index options, not stock options. */
const HL_NOTE = 'highest/lowest premium AT OUR READS (about every 14 minutes) — not the exchange\'s traded high/low, which the chain does not send. '
  + 'Estimated on index options: a 14-minute read shows a high a median 1.8% below the true one (1 time in 10, 12.7% or more) '
  + 'and a low a median 1.2% above it, and catches the exact high only about 35% of the time';

/** When this stock was read, the read before, and when the next read is due. */
function timingOf(rec, ctx = {}) {
  const at = Number(rec.at) || null;
  const s = ctx.series;
  const reads = s && Array.isArray(s.reads) ? s.reads : [];
  const idx = at ? reads.findIndex((x) => x.at === at) : -1;
  const prevAt = idx > 0 ? reads[idx - 1].at : (rec.delta && rec.delta.sinceMs ? at - rec.delta.sinceMs : null);
  const roundMs = ctx.roundMin ? ctx.roundMin * 60000 : null;
  return {
    lastReadAt: at, prevReadAt: prevAt,
    minutesBetweenReads: at && prevAt ? Math.round((at - prevAt) / 60000) : null,
    readsToday: reads.length || null, firstReadAt: reads.length ? reads[0].at : null,
    nextReadDueAt: ctx.marketOpen && at && roundMs ? at + roundMs : null,
    nextReadWhy: ctx.marketOpen ? (roundMs ? 'one full round of all stocks after the last read' : null)
      : 'market closed — the sweep reads only during market hours; the next read is after the next open',
  };
}

/** What changed since the previous read (the sweep's own delta, same ATM contract only). */
function sincePrevOf(rec) {
  const d = rec.delta;
  if (!d) return { available: false, why: 'first read of the day for this stock — nothing to compare' };
  return { available: true, minutes: d.sinceMs ? Math.round(d.sinceMs / 60000) : null, sameAtm: !!d.sameAtm,
           ceLtpPct: d.atmCeLtpPct ?? null, peLtpPct: d.atmPeLtpPct ?? null, ivPts: d.atmIv ?? null,
           ceOi: d.ceOi ?? null, peOi: d.peOi ?? null,
           why: d.sameAtm ? null : 'the ATM strike changed between reads — premium change is not comparable' };
}

/** Today's call and put high/low for one strike, with the time of each. */
/* "X" — how many times the premium multiplied today.
 *
 *   x          the day's HIGH divided by the day's LOW, at our reads
 *   fromFirst  the HIGH divided by the FIRST traded price of the day
 *   lowCameFirst  whether the low happened BEFORE the high. When it did not, nobody
 *                 could have bought at that low and sold at that high — the number is
 *                 arithmetic about the day, not a trade that existed.
 *
 * MEASURED on 2026-09-17 over 7,805 strike-sides (tools/audit-stock-option-hl.js and
 * docs/177): 12.2% reached 2X, but only 3.7% reached 2X with the low first; 5X was
 * 0.45% (0.22% with the low first) and 10X was 7 sides in the whole day, 3 of them
 * catchable. The median strike-side did 1.41X high-to-low and 1.05X from its first
 * price. The biggest, SAIL 195 CE at 40X, moved from 2 paise to 80 paise.
 */
const X_NOTE = 'X = the day\'s high divided by its low AT OUR READS (about every 14 min). '
  + 'It is not a trade: catching it needs buying at the exact low and selling at the exact high, and when the high came FIRST that was impossible. '
  + 'Measured 2026-09-17: 12.2% of strike-sides did 2X, 3.7% did 2X with the low first, 0.45% did 5X.';

const xSide = (v) => {
  if (!v || !(v.low > 0) || !(v.high > 0)) return { x: null, fromFirst: null, lowCameFirst: null };
  return { x: r2(v.high / v.low), fromFirst: v.first > 0 ? r2(v.high / v.first) : null,
           lowCameFirst: v.lowAt !== null && v.highAt !== null ? v.lowAt < v.highAt : null };
};

/** The biggest multiple anywhere in this stock's chain today. */
function bestX(series) {
  if (!series || !series.hl) return null;
  let best = null;
  for (const [k, h] of series.hl) {
    for (const side of ['ce', 'pe']) {
      const v = h[side];
      if (!v || !(v.low > 0) || !(v.high > 0) || v.reads < 2) continue;
      const x = xSide(v);
      if (!best || x.x > best.x) best = { ...x, strike: k, side: side.toUpperCase(), low: v.low, high: v.high,
                                          lowAt: v.lowAt, highAt: v.highAt, reads: v.reads };
    }
  }
  return best ? { ...best, note: X_NOTE } : null;
}

function hlOf(series, strike) {
  if (!series || !series.hl || strike === null || strike === undefined) return null;
  const h = series.hl.get(strike);
  if (!h) return null;
  const side = (x) => (x ? { high: x.high, highAt: x.highAt, low: x.low, lowAt: x.lowAt, first: x.first, last: x.last, reads: x.reads, ...xSide(x) } : null);
  return { strike, ce: side(h.ce), pe: side(h.pe), note: HL_NOTE, xNote: X_NOTE };
}

/** The biggest single-read change in the ATM premium today (same ATM strike both reads). */
function biggestMove(series) {
  const reads = series && Array.isArray(series.reads) ? series.reads : [];
  let best = null;
  for (let i = 1; i < reads.length; i++) {
    const a = reads[i - 1], b = reads[i];
    if (a.atm === null || a.atm !== b.atm) continue;
    for (const side of ['ce', 'pe']) {
      if (!(a[side] > 0) || !(b[side] > 0)) continue;
      const pct = r2(((b[side] - a[side]) / a[side]) * 100);
      if (!best || Math.abs(pct) > Math.abs(best.pct)) best = { side: side.toUpperCase(), strike: b.atm, pct, fromAt: a.at, at: b.at, from: a[side], to: b[side] };
    }
  }
  return best;
}

const flowSide = (f) => (f ? { state: f.state, why: f.why || null, buyPressure: f.buyPressure ?? null,
  sellersNotQuoting: f.sellersNotQuoting ?? null, premiumChangePct: f.premiumChangePct ?? null,
  buySideShare: f.buySideShare ?? null, leading: f.leading ?? null } : { state: 'NOT_EVALUABLE', why: 'no flow reading on this record' });
function flowRow(flow) {
  if (!flow) return { sinceMin: null, ce: flowSide(null), pe: flowSide(null) };
  return { sinceMin: flow.sinceMin ?? null, ce: flowSide(flow.ce), pe: flowSide(flow.pe) };
}

/**
 * @param {object} args
 * @param {string[]} args.symbols   the full universe, in the sweep's order
 * @param {Map} args.latest         symbol → record
 * @param {Map} args.dayFirst       symbol → the day's first good record
 * @param {Map} [args.meetings]     symbol → { date, kind } for scheduled board meetings
 */
/**
 * @param {object} [args.seriesOf]   symbol → the store's day series (reads + per-strike high/low)
 * @param {Map}    [args.newsBySymbol] symbol → { count, official, latestAt }
 * @param {number} [args.roundMin]   minutes for one sweep round; @param {boolean} [args.marketOpen]
 */
function table({ symbols = [], latest = new Map(), dayFirst = new Map(), meetings = new Map(), now = Date.now(), staleMin = 30,
                 seriesOf = null, newsBySymbol = null, roundMin = null, marketOpen = false } = {}) {
  const rows = symbols.map((s) => row(s, latest.get(s) || null, dayFirst.get(s) || null, {
    now, staleMin, meeting: meetings.get(s) || null, roundMin, marketOpen,
    series: typeof seriesOf === 'function' ? seriesOf(s) : null,
    news: newsBySymbol && newsBySymbol.get ? newsBySymbol.get(s) || { count: 0, official: 0, latestAt: null } : null,
  }));
  const counts = rows.reduce((a, r) => { a[r.state] = (a[r.state] || 0) + 1; return a; }, {});
  const ages = rows.filter((r) => r.ageMin !== null && r.ageMin !== undefined).map((r) => r.ageMin).sort((a, b) => a - b);
  const flowCounts = { ce: {}, pe: {} };
  for (const r of rows) for (const s of ['ce', 'pe']) {
    const st = r.flow && r.flow[s] ? r.flow[s].state : 'NOT_EVALUABLE';
    flowCounts[s][st] = (flowCounts[s][st] || 0) + 1;
  }
  return {
    at: new Date(now).toISOString(),
    total: rows.length, counts, flowCounts,
    oldestMin: ages.length ? ages[ages.length - 1] : null,
    medianAgeMin: ages.length ? ages[Math.floor(ages.length / 2)] : null,
    staleMin,
    rows,
  };
}

/** One stock's full chain, strike by strike, for the detail view. */
function chainOf(rec, series = null) {
  if (!rec || !rec.ok) return null;
  const spot = v(rec.ind, 'spot');
  const greekEvidence = stockGreeks.evidenceOf(rec);
  const reads = series && Array.isArray(series.reads) ? series.reads : [];
  const lot = rec.master && rec.master.lot > 0 ? rec.master.lot : null;
  const money = (p) => (lot && p > 0 ? Math.round(p * lot) : null);
  return {
    symbol: rec.symbol, at: Number(rec.at) || null, restored: !!rec.restored, greeksEvidence: greekEvidence,
    spot, expiry: v(rec.ind, 'expiry'), atmStrike: v(rec.ind, 'atmStrike'), maxPain: v(rec.ind, 'maxPain'),
    strikes: (rec.strikes || []).map((s) => {
      const fc = rec.flow && rec.flow.ce && Array.isArray(rec.flow.ce.strikes) ? rec.flow.ce.strikes.find((x) => x.k === s.k) : null;
      const fp = rec.flow && rec.flow.pe && Array.isArray(rec.flow.pe.strikes) ? rec.flow.pe.strikes.find((x) => x.k === s.k) : null;
      const h = series && series.hl ? series.hl.get(s.k) : null;
      const hlSide = (x) => (x ? { high: x.high, highAt: x.highAt, low: x.low, lowAt: x.lowAt, ...xSide(x) } : null);
      return {
        k: s.k,
        hl: h ? { ce: hlSide(h.ce), pe: hlSide(h.pe) } : null,
        /* cost = price x lot size: what one lot of THIS strike costs to buy */
        ce: { ltp: s.ce.ltp, cost: money(s.ce.ltp), oi: s.ce.oi, oiChg: s.ce.oi !== null && s.ce.prevOi !== null ? s.ce.oi - s.ce.prevOi : null, vol: s.ce.vol, iv: s.ce.iv, ...stockGreeks.values(s.ce), greekSources: stockGreeks.sources(s.ce, greekEvidence),
              bidQty: s.ce.bidQty ?? null, askQty: s.ce.askQty ?? null, flow: fc ? fc.class : null },
        pe: { ltp: s.pe.ltp, cost: money(s.pe.ltp), oi: s.pe.oi, oiChg: s.pe.oi !== null && s.pe.prevOi !== null ? s.pe.oi - s.pe.prevOi : null, vol: s.pe.vol, iv: s.pe.iv, ...stockGreeks.values(s.pe), greekSources: stockGreeks.sources(s.pe, greekEvidence),
              bidQty: s.pe.bidQty ?? null, askQty: s.pe.askQty ?? null, flow: fp ? fp.class : null },
      };
    }),
    flow: rec.flow ? { sinceMin: rec.flow.sinceMin ?? null, ce: flowSide(rec.flow.ce), pe: flowSide(rec.flow.pe), rules: rec.flow.rules || null } : null,
    /* the day, read by read, and the single biggest ATM premium change between two reads */
    reads: reads.map((x) => ({ at: x.at, spot: x.spot, atm: x.atm, ce: x.ce, pe: x.pe, atmIv: x.atmIv, restored: !!x.restored })),
    biggestMove: biggestMove(series),
    sincePrevRead: sincePrevOf(rec),
    hlNote: HL_NOTE,
    xNote: X_NOTE,
    bestX: bestX(series),
    cost: costOf(lot, v(rec.ind, 'atmCeLtp'), v(rec.ind, 'atmPeLtp')),
    /* the day's traded value on this chain, both sides: contracts x price x lot */
    tradedValue: (() => {
      if (!lot) return { ce: null, pe: null, why: 'lot size unknown' };
      const sum = (side) => (rec.strikes || []).reduce((t, x) => (x[side] && x[side].vol > 0 && x[side].ltp > 0 ? t + x[side].vol * x[side].ltp : t), 0);
      return { ce: Math.round(sum('ce')), pe: Math.round(sum('pe')),
        basis: 'contracts traded x last price (the exchange already counts volume in shares, so the lot size is not multiplied again)' };
    })(),
    note: rec.restored ? 'restored from today\'s archive after a restart — fields missing from older archive layouts remain null; strike-by-strike flow is recomputed only on the next live read' : null,
  };
}

module.exports = { row, table, chainOf, biggestMove, timingOf, sincePrevOf, hlOf, costOf, bestX, xSide, HL_NOTE, X_NOTE };
