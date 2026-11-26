'use strict';
/**
 * engines/rangeEngine.js — LIVE RANGE + RESULTS SCANNER core (S1, T280).
 *
 * PURE module: no I/O, no network, no Dhan. Every function takes already-loaded
 * data and returns computed fields. That keeps it unit-testable and keeps the
 * I/O (fetch-history, fetch-results, OI, live LTP, snapshot writer) in scripts/.
 *
 * Data contract (all arrays closed daily candles, sorted ascending by date):
 *   history : [{ date, open, high, low, close, volume, futOi, futChgOi, futNearClose, futNearExp }]
 *             OHLC is SPLIT/BONUS-ADJUSTED (continuous). OI + futNearClose stay RAW.
 *   results : { standalone:boolean, quarters:[{ q, end, sales, netProfit, opmPct, eps }] (newest first) }
 *   oi      : { nearMonthClose, futOi, futChgOi, oi1d, oi5d, nearExp } | null
 *   live    : { price, priceAt, stale } | null  (LTP; null = market closed / no quote yet)
 *   corporate: { demerger:boolean, demergerDate, flags:string[] }
 *
 * RULES (order STEP 2): closed daily candles for DMA / H/L; live LTP is used ONLY
 * for "price" and "% below 52W high". Every computed object carries confirmedAtTime;
 * anything that cannot be computed is null WITH a reason — never 0.
 */

const IST = 330 * 60000;
function nowIst() { return new Date(Date.now() + IST).toISOString(); }

/* ── date helpers ─────────────────────────────────────────────────────────── */
/** trading days back → index of the last close on/before that date (history ascending). */
function closeOnOrBefore(history, isoDate) {
  let ans = null;
  for (const c of history) if (c.date <= isoDate) ans = c; else break;
  return ans;
}
/** last close on/before (today - N calendar months). */
function closeNMonthsAgo(history, months, todayIso) {
  const d = new Date(todayIso + 'T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() - months);
  return closeOnOrBefore(history, d.toISOString().slice(0, 10));
}
function pct(cur, base) { return (cur == null || base == null || base === 0) ? null : (cur - base) / base * 100; }
function round(n, p = 2) { if (n == null) return null; const f = Math.pow(10, p); return Math.round(n * f) / f; }

/* ── 52-week / 5-year extremes (closed candles) ───────────────────────────── */
function extremes(history, days) {
  const cutoff = history.length - days;
  if (cutoff < 0) return null; // not enough closed candles yet
  let hi = null, lo = null, hiD = null, loD = null;
  for (let i = cutoff; i < history.length; i++) {
    const c = history[i];
    if (c.high != null && (hi == null || c.high > hi)) { hi = c.high; hiD = c.date; }
    if (c.low != null && (lo == null || c.low < lo)) { lo = c.low; loD = c.date; }
  }
  return hi == null ? null : { high: hi, low: lo, highDate: hiD, lowDate: loD, n: days };
}

/* ── DMA ──────────────────────────────────────────────────────────────────── */
function sma(values, n) {
  if (values.length < n) return null;
  let s = 0;
  for (let i = values.length - n; i < values.length; i++) s += values[i];
  return s / n;
}

/* ── returns (closed candles; base = last close) ─────────────────────────── */
function returns(history, livePrice, todayIso) {
  const out = {};
  const base = history[history.length - 1];
  out.baseClose = base ? base.close : null;
  const P = base ? base.close : null;
  const map = { ret1M: 1, ret3M: 3, ret6M: 6, ret1Y: 12 };
  for (const [k, m] of Object.entries(map)) {
    const a = closeNMonthsAgo(history, m, todayIso);
    out[k] = a && a.close != null && P != null ? { value: round(pct(P, a.close)), asOf: a.date } : null;
  }
  // live-price variant for the two headline % fields only
  out.pctBelow52High = null; // filled by caller with live price
  out.livePrice = livePrice != null ? livePrice : P;
  return out;
}

/* ── calendar-year H/L/C + return, 2022 → YTD (closed candles) ───────────── */
function yearlyBreakdown(history, baseYear) {
  const years = [];
  const curYear = new Date().getUTCFullYear();
  for (let y = baseYear; y <= curYear; y++) {
    const rows = history.filter(c => c.date.slice(0, 4) === String(y));
    if (!rows.length) { years.push({ year: y, high: null, low: null, close: null, retPct: null, reason: 'no candles' }); continue; }
    let hi = -Infinity, lo = Infinity;
    for (const c of rows) { hi = Math.max(hi, c.high); lo = Math.min(lo, c.low); }
    const openFirst = rows[0].open;
    const closeLast = rows[rows.length - 1].close;
    years.push({ year: y, high: round(hi), low: round(lo), close: round(closeLast), retPct: round(pct(closeLast, openFirst)), ytd: y === curYear });
  }
  return years;
}

/* ── Indian fiscal quarter (Apr–Mar) price H/L/C + return ───────────────── */
// qKey for a calendar month (0-11) → fiscal-quarter end month + label.
/** Indian fiscal quarter, labelled by the YEAR the FY ENDS (March).
 *  FY2026 = Apr-2025 … Mar-2026.  Calendar months → quarter of that FY:
 *    Jan–Mar (m 1-3)   → Q4, FY end = y
 *    Apr–Jun (m 4-6)   → Q1, FY end = y+1
 *    Jul–Sep (m 7-9)   → Q2, FY end = y+1
 *    Oct–Dec (m 10-12) → Q3, FY end = y+1
 *  Key = `${fyEndYear}Q${n}`, so quarters sort chronologically:
 *  2026Q1 (Jun 25), 2026Q2 (Sep 25), 2026Q3 (Dec 25), 2026Q4 (Mar 26), 2027Q1 (Jun 26)… */
function fiscalQuarterOf(dateIso) {
  const m = Number(dateIso.slice(5, 7));      // 1..12
  const y = Number(dateIso.slice(0, 4));
  let fy, qn;
  if (m >= 1 && m <= 3)      { fy = y;    qn = 4; }
  else if (m >= 4  && m <= 6) { fy = y+1; qn = 1; }
  else if (m >= 7  && m <= 9) { fy = y+1; qn = 2; }
  else                        { fy = y+1; qn = 3; }   // Oct–Dec
  return { key: `${fy}Q${qn}`, fy, qn };
}
function priceQuarters(history, n, qtd = true) {
  const base = history[history.length - 1];
  if (!base) return [];
  // last N complete fiscal quarters by end-month
  const seen = {};
  for (const c of history) { const q = fiscalQuarterOf(c.date); seen[q.key] = q; }
  const keys = Object.keys(seen).sort();            // e.g. "2025Q2","2025Q4",…
  const last = keys.slice(-(n + 1));                // +1 to allow a QTD
  const out = [];
  for (const k of last) {
    const q = seen[k];
    const inQ = history.filter(c => fiscalQuarterOf(c.date).key === k);
    if (!inQ.length) continue;
    let hi = -Infinity, lo = Infinity;
    for (const c of inQ) { hi = Math.max(hi, c.high); lo = Math.min(lo, c.low); }
    const open = inQ[0].open, close = inQ[inQ.length - 1].close;
    const isLast = k === keys[keys.length - 1];
    out.push({
      q: k,
      high: round(hi), low: round(lo), close: round(close),
      retPct: round(pct(close, open)),
      qtd: isLast && qtd,
    });
  }
  return out;
}

/* ── results: last-2-quarter NP YoY trend (STEP 4) ─────────────────────── */
// quarters[] is newest first: [{ q, end:'YYYY-MM-DD', sales, netProfit, opmPct, eps }]
function sameQuarterPrior(list, cur) {
  const em = Number(String(cur.end).slice(5, 7));
  const ey = Number(String(cur.end).slice(0, 4));
  return list.find(x => Number(String(x.end).slice(5, 7)) === em && Number(String(x.end).slice(0, 4)) === ey - 1) || null;
}
function yoyOf(cur, prior, field) {
  const c = cur[field], p = prior ? prior[field] : null;
  // YoY = same quarter last year; null when last-year value is ≤ 0 (order STEP 3)
  if (c == null || p == null || p <= 0) return null;
  return c / p;                                  // growth ratio (1.0 = flat)
}
function resultsTrend(results) {
  if (!results || !Array.isArray(results.quarters) || results.quarters.length < 2)
    return { trend: 'UNKNOWN', reason: 'need ≥2 reported quarters', standalone: !!(results && results.standalone) };
  const q = results.quarters;
  const a = q[0], b = q[1];
  const pa = sameQuarterPrior(q, a), pb = sameQuarterPrior(q, b);
  const yoyA = yoyOf(a, pa, 'netProfit'), yoyB = yoyOf(b, pb, 'netProfit');
  const salesYoY = yoyOf(a, pa, 'sales');
  const grew = (v) => v != null && v > 1;
  const fell = (v) => v != null && v < 1;
  const loss = (x) => x.netProfit != null && x.netProfit < 0;
  let trend;
  if (grew(yoyA) && grew(yoyB)) trend = 'UP';
  else if (fell(yoyA) && fell(yoyB) || loss(a) || loss(b)) trend = 'DOWN';
  else trend = 'MIXED';
  return {
    trend, yoyLatest: yoyA != null ? round(yoyA) : null, yoyPrev: yoyB != null ? round(yoyB) : null,
    salesYoYLatest: salesYoY != null ? round(salesYoY) : null,
    npLoss: loss(a), standalone: !!(results && results.standalone),
  };
}

/* ── OI 4-quadrant class (STEP 5) ───────────────────────────────────────── */
function classifyOI(priceChg, oiChg) {
  if (priceChg == null || oiChg == null) return null;
  const up = priceChg > 0, oiUp = oiChg > 0;
  if (up && oiUp) return 'LB';      // long buildup
  if (!up && oiUp) return 'SB';     // short buildup
  if (up && !oiUp) return 'SC';      // short covering
  return 'LU';                       // long unwinding
}

/* ── split-move detector (STEP 1's "fail on any 1-day move ≤ −22 % that matches a
 * split ratio within 6 %" — the Yahoo MOTILALOFS/CONCOR/TRENT unadjusted bug) ──
 * A known split/bonus factor f<1 shrinks the price by (1−f): 1:2 split → f=0.5 → −50 %.
 * A real −22 %+ crash that ALSO matches a known factor within 6 % is a split, not a crash. */
function isSplitMove(movePct, splitRatio) {
  if (movePct == null || splitRatio == null || splitRatio >= 1) return false;
  const expected = (1 - splitRatio) * 100;      // 0.5 → 50
  return movePct <= -22 && Math.abs(expected + movePct) <= 6;
}

/* ── STATUS / DIRECTION / SCORE / SIDE (STEP 4, exactly as the Method sheet; INFO_ONLY) ──
 *   Status  A = UP and ≥25 % below 52W high · B = DOWN and below 200DMA ·
 *           C = UP and within 10 % of 52W high · D = DOWN and within 10 % of high · E = rest
 *   Direction  + = UP and above 50DMA · − = DOWN and below both 50 & 200DMA · ± else
 *   Score  ± → 3 (4 when 50/200DMA disagree). +/− start at 5, +1 per aligned signal:
 *           (1) both NP YoY beyond ±15 % in the direction · (2) 200DMA side ·
 *           (3) last Sales YoY sign · (4) 3M return sign · (5) distance from 52W high
 *           −1 when a price flag exists (DEMERGER / STALE_LTP — range data unreliable).
 *   Side   CALL WATCH (+ , score ≥ 9) · PUT WATCH (−, score ≥ 9) · WAIT. */
function statusScore(side52HighPct, base, dma50, dma200, trend, ret3M, priceFlags) {
  const belowHigh = side52HighPct;
  const below200 = base != null && dma200 != null && base < dma200;
  const above50 = base != null && dma50 != null && base > dma50;
  const below50 = base != null && dma50 != null && base < dma50;
  const nearHigh = belowHigh != null && belowHigh <= 10;
  const farBelowHigh = belowHigh != null && belowHigh >= 25;

  let status;
  if (trend.trend === 'UP' && farBelowHigh) status = 'A';
  else if (trend.trend === 'DOWN' && below200) status = 'B';
  else if (trend.trend === 'UP' && nearHigh) status = 'C';
  else if (trend.trend === 'DOWN' && nearHigh) status = 'D';
  else status = 'E';

  let dir;
  if (trend.trend === 'UP' && above50) dir = '+';
  else if (trend.trend === 'DOWN' && below50 && below200) dir = '-';
  else dir = '±';

  let score;
  const priceFlagHit = (priceFlags || []).some(f => f === 'DEMERGER' || f === 'STALE_LTP');
  if (dir === '±') {
    score = (dma50 != null && dma200 != null && above50 !== (base != null && dma200 != null && base > dma200)) ? 4 : 3;
  } else {
    score = 5;
    const bull = dir === '+';
    // (1) both NP YoY beyond ±15 % in the direction: UP → both grew ≥15 %; DOWN → both fell ≥15 %
    const grewBoth = trend.yoyLatest != null && trend.yoyPrev != null
      && (bull ? (trend.yoyLatest - 1) > 0.15 && (trend.yoyPrev - 1) > 0.15
               : (1 - trend.yoyLatest) > 0.15 && (1 - trend.yoyPrev) > 0.15);
    if (grewBoth) score++;
    // (2) 200DMA side aligned
    if ((bull && !below200 && base != null && base > dma200) || (!bull && below200)) score++;
    // (3) last Sales YoY sign aligned
    if (trend.salesYoYLatest != null && (bull ? trend.salesYoYLatest > 1 : trend.salesYoYLatest < 1)) score++;
    // (4) 3M return sign aligned
    if (ret3M != null && (bull ? ret3M > 0 : ret3M < 0)) score++;
    // (5) distance from 52W high aligned: + is near the high (≤10 %), − is away (>10 %)
    if (belowHigh != null && (bull ? nearHigh : !nearHigh)) score++;
    if (priceFlagHit) score--;
    score = Math.max(1, Math.min(10, score));
  }

  let side = 'WAIT';
  if (dir === '+' && score >= 9) side = 'CALL WATCH';
  else if (dir === '-' && score >= 9) side = 'PUT WATCH';

  return { status, dir, score, side, flags: priceFlags || [] };
}

/* ── main compute ────────────────────────────────────────────────────────── */
function computeRange(input) {
  const confirmedAtTime = nowIst();
  const history = (input.history || []).slice().sort((a, b) => a.date < b.date ? -1 : 1);
  const n = history.length;
  const live = input.live || null;
  const base = history[n - 1] || null;
  const todayIso = input.todayIso || new Date().toISOString().slice(0, 10);
  const P = base ? base.close : null;

  const w52 = extremes(history, 252);
  const w5y = extremes(history, 1260);

  const closes = history.map(c => c.close).filter(v => v != null);
  const dma50 = sma(closes, 50);
  const dma200 = sma(closes, 200);

  const ret = returns(history, live ? live.price : null, todayIso);

  const below52HighLive = (w52 && live && live.price != null) ? round(pct(live.price, w52.high)) : null;
  const results = input.results || null;
  const trend = resultsTrend(results);
  const oi = input.oi || null;

  const flags = [];
  if (input.corporate && input.corporate.demerger) flags.push('DEMERGER');
  if (oi && oi.oiInflatedNewFno) flags.push('OI_INFLATED_NEW_FNO');
  if (live && live.stale) flags.push('STALE_LTP');
  if (results && results.standalone) flags.push('RESULTS_STANDALONE');
  if (trend.npLoss) flags.push('NP_LOSS_LATEST');

  const s = statusScore(below52HighLive, P, dma50, dma200, trend, ret.ret3M ? ret.ret3M.value : null, flags);

  return {
    symbol: input.symbol,
    confirmedAtTime,
    data: {
      historyDays: n,
      oldestDate: history[0] ? history[0].date : null,
      newestDate: base ? base.date : null,
      missing5Y: n < 1260,                       // 5-year fields are null when short
      hasLive: !!(live && live.price != null),
      liveStale: !!(live && live.stale),
    },
    price: live && live.price != null ? live.price : P,   // live LTP; fallback last close
    priceAt: live ? live.priceAt : null,
    baseClose: P,
    r52w: w52 ? {
      high: round(w52.high), low: round(w52.low), highDate: w52.highDate, lowDate: w52.lowDate,
      pctBelowHigh: w52 ? round(pct(P, w52.high)) : null,
      pctAboveLow: round(pct(P, w52.low)),
      positionInRange: round((w52.high - w52.low) ? (P - w52.low) / (w52.high - w52.low) * 100 : null),
    } : null,
    r5y: w5y ? {
      high: round(w5y.high), low: round(w5y.low), highDate: w5y.highDate, lowDate: w5y.lowDate,
      pctBelowHigh: round(pct(P, w5y.high)),
    } : null,
    pctBelow52HighLive: below52HighLive,
    returns: {
      ret1M: ret.ret1M, ret3M: ret.ret3M, ret6M: ret.ret6M, ret1Y: ret.ret1Y,
    },
    dma: {
      dma50: round(dma50), dma200: round(dma200),
      vs50Pct: round(pct(P, dma50)), vs200Pct: round(pct(P, dma200)),
    },
    yearly: yearlyBreakdown(history, 2022),
    priceQuarters: priceQuarters(history, 12, true),
    resultsTrend: trend,
    results: results ? {
      standalone: results.standalone,
      quarters: (results.quarters || []).slice(0, 12).map(q => ({
        q: q.q, end: q.end, sales: q.sales != null ? round(q.sales) : null,
        netProfit: q.netProfit != null ? round(q.netProfit) : null,
        opmPct: q.opmPct != null ? round(q.opmPct, 1) : null,
        eps: q.eps != null ? round(q.eps, 2) : null,
      })),
    } : null,
    oi: oi ? {
      nearMonthClose: oi.nearMonthClose, nearExp: oi.nearExp, futOi: oi.futOi,
      oi1d: oi.oi1d, oi5d: oi.oi5d,
      class1d: oi.class1d, class5d: oi.class5d,
      inflatedNewFno: !!oi.oiInflatedNewFno,
    } : null,
    ...s,
    infoOnly: 'INFO_ONLY — needs live VWAP/OI/IV confirmation',
  };
}

module.exports = { computeRange, classifyOI, sma, extremes, resultsTrend, statusScore, isSplitMove,
                   priceQuarters, yearlyBreakdown, fiscalQuarterOf, _closeOnOrBefore: closeOnOrBefore };
