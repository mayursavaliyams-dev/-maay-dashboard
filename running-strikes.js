'use strict';
/**
 * running-strikes — "RUNNING STRIKES" rows for S2 T182 (owner order 2026-10-13, MAILBOX S2 16:58). S1 row T183.
 *
 * PURE: no timer, no disk, no broker call. The caller hands in each contract's CLOSED 1-minute bars of today
 * (ws-bars optionBars(key, 1): FINAL bars with OHLCV, NO_TRADE bars marked untraded) + its contract fields; this
 * module measures how the premium is running and scores it with ONE fixed, written rule (RULE below).
 * INFO_ONLY: the score is a description of the move so far, not a backtested signal (never a BUY/SELL).
 *
 * Mount + GET /api/running-strikes come later (S1 T183 step 2, at a restart); the answer shape is build()'s.
 */

const INFO = 'INFO_ONLY';
const MIN_BARS = 10;          // fewer traded closed bars → skipped with a reason, never a score
const WIDE_SPREAD_PCT = 5;    // spreadPct above this → flag 'WIDE_SPREAD' (score unchanged; the row says so)

const RULE = [
  'runScore = sign × points (0..10). sign = + when the last 30 traded 1-min closes slope up, − when down, 0 when flat or unknown.',
  'Points for an UP run: xFromDayLow ≥ 2 → 2 (≥ 1.5 → 1) · r2_30m ≥ 0.8 → 2 (≥ 0.6 → 1) · EMA9 > EMA21 → 2 · close > VWAP → 2 · volX ≥ 2 → 1 · flow BUYING or COVERING → 1.',
  'A DOWN run mirrors it: xFromDayHigh (day high ÷ close) · EMA9 < EMA21 · close < VWAP · flow WRITING. r2_30m and volX count the same.',
  `Only CLOSED bars are read (a forming minute never). Fewer than ${MIN_BARS} traded bars → no row (skipped[] says why). A null input scores 0 for its line.`,
  'INFO ONLY — describes the move so far; not backtested, not a buy/sell signal.',
].join(' ');

const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

function emaLast(xs, n) {
  if (xs.length < n) return null;
  const k = 2 / (n + 1); let e = xs.slice(0, n).reduce((a, b) => a + b, 0) / n;
  for (let i = n; i < xs.length; i++) e = xs[i] * k + e * (1 - k);
  return e;
}
/** least-squares slope + R² of ys against 0..n-1 */
function fit(ys) {
  const n = ys.length; if (n < 3) return { slope: null, r2: null };
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < n; i++) { sx += i; sy += ys[i]; sxx += i * i; sxy += i * ys[i]; syy += ys[i] * ys[i]; }
  const vx = n * sxx - sx * sx, vy = n * syy - sy * sy, cxy = n * sxy - sx * sy;
  const slope = vx ? cxy / vx : 0;
  return { slope, r2: vx && vy ? (cxy * cxy) / (vx * vy) : 0 };
}
/** price up/down × OI up/down → flow (null when either is missing or zero) */
function flowOf(priceChg, oiChg) {
  if (!isNum(priceChg) || !isNum(oiChg) || priceChg === 0 || oiChg === 0) return null;
  if (priceChg > 0) return oiChg > 0 ? 'BUYING' : 'COVERING';
  return oiChg > 0 ? 'WRITING' : null;   // price down + OI down = long unwinding: not one of the three owner labels
}

/**
 * metrics of one contract. bars: [{t (minute open, ms), state, o,h,l,c,v | untraded}], o: { now, oiChg, spreadPct }
 * → { ok:false, why } or { ok:true, ...metrics, runScore, points[] }
 */
function metricsOf(bars, o = {}) {
  const now = isNum(o.now) ? o.now : Date.now();
  const closed = (bars || []).filter((b) => b && isNum(b.t) && b.t + 60e3 <= now);
  const traded = closed.filter((b) => !b.untraded && isNum(b.c) && isNum(b.l) && isNum(b.h));
  if (traded.length < MIN_BARS) return { ok: false, why: `${traded.length} traded closed 1-min bars (< ${MIN_BARS})` };
  const last = traded[traded.length - 1];
  const closes = traded.map((b) => b.c);
  let low = traded[0], high = traded[0];
  for (const b of traded) { if (b.l < low.l) low = b; if (b.h > high.h) high = b; }
  const w = closes.slice(-30); const f = fit(w);
  const e9 = emaLast(closes, 9), e21 = emaLast(closes, 21);
  let pv = 0, vs = 0; for (const b of traded) if (isNum(b.v) && b.v > 0) { pv += ((b.h + b.l + b.c) / 3) * b.v; vs += b.v; }
  const vwap = vs > 0 ? pv / vs : null;
  const vols = traded.map((b) => (isNum(b.v) ? b.v : null));
  const known = vols.filter((v) => v !== null);
  const avgAll = known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
  const tail = vols.slice(-5).filter((v) => v !== null);
  const volX = avgAll > 0 && tail.length ? r2(tail.reduce((a, b) => a + b, 0) / tail.length / avgAll) : null;
  const flow = flowOf(last.c - traded[0].o, o.oiChg);
  const up = isNum(f.slope) && f.slope > 0, down = isNum(f.slope) && f.slope < 0;
  const xFromDayLow = low.l > 0 ? r2(last.c / low.l) : null;
  const xFromDayHigh = last.c > 0 ? r2(high.h / last.c) : null;
  const ema9Above21 = e9 !== null && e21 !== null ? e9 > e21 : null;
  const aboveVwap = vwap !== null ? last.c > vwap : null;
  const r2_30m = r2(f.r2);

  const points = [];
  const add = (cond, p, why) => { if (cond) points.push({ p, why }); };
  if (up || down) {
    const x = up ? xFromDayLow : xFromDayHigh;
    add(isNum(x) && x >= 2, 2, up ? 'xFromDayLow ≥ 2' : 'xFromDayHigh ≥ 2');
    add(isNum(x) && x >= 1.5 && x < 2, 1, up ? 'xFromDayLow ≥ 1.5' : 'xFromDayHigh ≥ 1.5');
    add(isNum(r2_30m) && r2_30m >= 0.8, 2, 'r2_30m ≥ 0.8');
    add(isNum(r2_30m) && r2_30m >= 0.6 && r2_30m < 0.8, 1, 'r2_30m ≥ 0.6');
    add(ema9Above21 === up, 2, up ? 'EMA9 > EMA21' : 'EMA9 < EMA21');
    add(aboveVwap === up, 2, up ? 'close > VWAP' : 'close < VWAP');
    add(isNum(volX) && volX >= 2, 1, 'volX ≥ 2');
    add(up ? flow === 'BUYING' || flow === 'COVERING' : flow === 'WRITING', 1, `flow ${flow}`);
  }
  const mag = Math.min(10, points.reduce((a, b) => a + b.p, 0));
  const spreadPct = isNum(o.spreadPct) ? r2(o.spreadPct) : null;
  return {
    ok: true, runScore: up ? mag : down ? -mag : 0, points,
    runningSinceMin: up ? Math.round((last.t - low.t) / 60e3) : down ? Math.round((last.t - high.t) / 60e3) : null,
    xFromDayLow, r2_30m, ema9Above21, aboveVwap, flow, spreadPct, volX,
    flags: spreadPct !== null && spreadPct > WIDE_SPREAD_PCT ? ['WIDE_SPREAD'] : [],
    candleCloseAt: new Date(last.t + 60e3).toISOString(), barsUsed: traded.length,
  };
}

/**
 * the API answer. contracts: [{ key, contractName, securityId, underlying, expiry, strike, optionType, segment,
 * bars, oiChg, spreadPct, src: 'ws'|'sampled'|'official' }]
 */
function build(contracts, o = {}) {
  const now = isNum(o.now) ? o.now : Date.now();
  const rows = []; const skipped = [];
  for (const c of contracts || []) {
    const m = metricsOf(c.bars, { now, oiChg: c.oiChg, spreadPct: c.spreadPct });
    if (!m.ok) { skipped.push({ key: c.key || null, contractName: c.contractName || null, why: m.why }); continue; }
    const { ok, barsUsed, ...rest } = m;
    rows.push({ contractName: c.contractName || null, securityId: c.securityId ?? null, underlying: c.underlying || null, expiry: c.expiry || null,
      strike: isNum(c.strike) ? c.strike : null, optionType: c.optionType || null, segment: c.segment === 'INDEX' || c.segment === 'STOCK' ? c.segment : null,
      ...rest, bars: c.src || null, barsUsed });
  }
  rows.sort((a, b) => Math.abs(b.runScore) - Math.abs(a.runScore) || b.runScore - a.runScore);
  return { ok: true, asOf: new Date(now).toISOString(), info: INFO, rule: RULE, n: rows.length, rows, skipped };
}

module.exports = { INFO, RULE, MIN_BARS, WIDE_SPREAD_PCT, metricsOf, build, fit, emaLast, flowOf };
