'use strict';
/**
 * running-strikes — "RUNNING STRIKES": how cleanly an option premium is running, per contract (S1 T183,
 * owner order 2026-10-13; S2 T182 shows it). docs/255-RUNNING-STRIKES.md
 *
 * PURE: no timer, no disk, no broker call. The caller (running-strikes.mount.js) hands in each contract's
 * CLOSED 1-minute bars of today (ws-bars optionBars(key, 1): FINAL bars built from the Dhan WebSocket trades,
 * NO_TRADE minutes marked untraded) plus what the feed said at the close (OI series, the exchange's session
 * VWAP = atp, best bid/ask), and the "running" block of config/option-system.json. Step 1 (fd70cbf4, 1-min
 * only) is extended here to the owner's full spec:
 *
 *   evaluated on CLOSED 3-min candles (built from the closed 1-min bars, aligned to 09:15; `now` = the
 *   3-min close → a forming minute is never read = no repaint)
 *   continuity    no missing 1-min candle in the last 30 min (it traded every minute)
 *   trend         premium linear-regression R² over 30 and 60 min; higher lows (3-min); % green 3-min candles;
 *                 EMA 9 vs EMA 21 on the 3-min premium closes; premium vs its session VWAP
 *   flow          premium ↑ + OI ↑ = BUYING · premium ↑ + OI ↓ = SHORT_COVERING · premium ↓ + OI ↑ = WRITING ·
 *                 premium ↓ + OI ↓ = LONG_UNWINDING; option volume of the last 3-min bar vs its 20-bar average
 *   liquidity     spread % = (ask − bid) / mid; ≤ running.max_spread_pct (2.5) REQUIRED
 *   outputs       runScore ±1..10 (sign = direction of the 30-min regression; 0 = flat), runningSinceMinutes,
 *                 multipleFromDayLow, contractName (the owner's standard name), every input that made the score
 *
 * INFO_ONLY: a description of the move so far, not a backtested signal. Contracts reaching runScore ≥ 7 are logged
 * as hypothesis H5 (running-strikes.mount.js) and judged at n ≥ 30 against random contracts.
 */

const INFO = 'INFO_ONLY';
const MIN_MS = 60e3;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (x) => (isNum(x) ? Math.round(x * 100) / 100 : null);

/* the weights of the 10 points (fixed, written; the thresholds come from config "running") */
const W = Object.freeze({ continuity: 1, r2Short: 1.5, r2Long: 1, higherLows: 1, green: 1, ema: 1, vwap: 1, flow: 1, volume: 1, multiple: 0.5 });

function ruleText(c) {
  return [
    `Evaluated on CLOSED ${c.tf_min}-min candles built from FINAL 1-min WebSocket bars (a forming minute is never read).`,
    `runScore = direction × round(points), points out of 10: continuity (traded every minute of the last ${c.continuity_window_min} min) ${W.continuity}`,
    `· R² ${c.r2_short_min} min ≥ ${c.r2_good} → ${W.r2Short} (≥ ${c.r2_ok} → half) · R² ${c.r2_long_min} min ≥ ${c.r2_good} → ${W.r2Long} (≥ ${c.r2_ok} → half)`,
    `· higher lows (down: lower highs) in ≥ 60 % of the last ${c.r2_long_min / c.tf_min} candles → ${W.higherLows} (≥ 50 % → half)`,
    `· green (down: red) candles ≥ 60 % → ${W.green} (≥ 50 % → half) · EMA 9 vs EMA 21 on the ${c.tf_min}-min closes → ${W.ema} · premium vs session VWAP → ${W.vwap}`,
    `· flow over ${c.flow_window_min} min: up BUYING ${W.flow} / SHORT_COVERING ¾, down WRITING ${W.flow} / LONG_UNWINDING ¾`,
    `· last candle volume ≥ ${c.vol_ratio_min}× its ${c.vol_avg_bars}-candle average → ${W.volume} (≥ 1× → half) · ≥ 1.5× from the day low (down: day high ÷ close) → ${W.multiple}.`,
    `Direction = sign of the ${c.r2_short_min}-min slope (0 = flat → runScore 0). A run is at least 1.`,
    `Caps: not continuous → |runScore| ≤ ${c.discontinuous_cap}; spread above ${c.max_spread_pct} % or unknown → |runScore| ≤ ${c.illiquid_cap} (liquidity is required).`,
    `Fewer than ${c.min_bars} traded closed 1-min bars → no row (skipped[] says why). A null input scores 0 for its line, never guessed.`,
    'INFO ONLY — describes the move so far; not backtested, not a buy/sell signal.',
  ].join(' ');
}
/* step-1 export kept for its callers/tests: the rule with the current defaults is built per call (build()) */
const RULE = 'see build().rule — the rule text is generated from config/option-system.json "running"';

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
/** premium change × OI change → the owner's flow label (null when either is missing or zero) */
function flowOf(priceChg, oiChg) {
  if (!isNum(priceChg) || !isNum(oiChg) || priceChg === 0 || oiChg === 0) return null;
  if (priceChg > 0) return oiChg > 0 ? 'BUYING' : 'SHORT_COVERING';
  return oiChg > 0 ? 'WRITING' : 'LONG_UNWINDING';
}

/** the session open (09:15 IST) of the day of `ms` */
function openOf(ms) {
  const IST = 5.5 * 3600e3;
  const d = Math.floor((ms + IST) / 864e5) * 864e5 - IST;
  return d + (9 * 60 + 15) * MIN_MS;
}

/** closed tf-min candles from closed 1-min bars, aligned to 09:15. A candle is closed when its end ≤ now. */
function candles(traded, tf, now) {
  if (!traded.length) return [];
  const open = openOf(traded[0].t), out = [];
  let cur = null;
  for (const b of traded) {
    const s = open + Math.floor((b.t - open) / (tf * MIN_MS)) * tf * MIN_MS;
    if (s + tf * MIN_MS > now) break;
    if (!cur || cur.t !== s) { cur = { t: s, o: b.o, h: b.h, l: b.l, c: b.c, v: isNum(b.v) ? b.v : null, n: 1 }; out.push(cur); }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v = isNum(b.v) ? (cur.v || 0) + b.v : cur.v; cur.n++; }
  }
  return out;
}

/** the OI change over the window ending at `now`, from [{t, oi}] samples (null when not both ends) */
function oiChangeOf(series, now, windowMin) {
  if (!Array.isArray(series) || !series.length) return null;
  const s = series.filter((x) => x && isNum(x.t) && isNum(x.oi) && x.oi > 0 && x.t <= now);
  if (s.length < 2) return null;
  const end = s[s.length - 1];
  const from = now - windowMin * MIN_MS;
  let start = null; for (const x of s) { if (x.t >= from - 2 * MIN_MS) { start = x; break; } }
  if (!start || start === end || end.t - start.t < (windowMin / 2) * MIN_MS) return null;
  return end.oi - start.oi;
}

/**
 * metrics of one contract. bars: [{t (minute open, ms), o,h,l,c,v | untraded:true}], o: { now, cfg, oiSeries | oiChg,
 * spreadPct, vwap (exchange atp), bid, ask } → { ok:false, why } or { ok:true, ...metrics, runScore, points[] }
 */
function metricsOf(bars, o = {}) {
  const c = o.cfg;
  if (!c) throw new Error('running-strikes: cfg (config/option-system.json "running") is required');
  /* every window is anchored to the last minute boundary, never to the clock: the same closed bars give the same answer
     whether they are read at 10:45:00 or 10:45:40 (no repaint) */
  const now = Math.floor((isNum(o.now) ? o.now : Date.now()) / MIN_MS) * MIN_MS;
  const closed = (bars || []).filter((b) => b && isNum(b.t) && b.t + MIN_MS <= now).sort((a, b) => a.t - b.t);
  const traded = closed.filter((b) => !b.untraded && isNum(b.c) && isNum(b.l) && isNum(b.h) && isNum(b.o));
  if (traded.length < c.min_bars) return { ok: false, why: `${traded.length} traded closed 1-min bars (< ${c.min_bars})` };
  const last = traded[traded.length - 1];
  const tf = c.tf_min;
  const C3 = candles(traded, tf, now);
  if (!C3.length) return { ok: false, why: `no closed ${tf}-min candle yet` };

  /* continuity: every minute of the window traded (closed bars only) */
  const winStart = now - c.continuity_window_min * MIN_MS;
  const sinceOpen = Math.max(0, Math.floor((now - openOf(last.t)) / MIN_MS));
  const tradedIn = new Set(traded.filter((b) => b.t >= winStart).map((b) => b.t)).size;
  const need = Math.min(c.continuity_window_min, sinceOpen);
  const continuity = { windowMin: c.continuity_window_min, tradedMinutes: tradedIn, missingMinutes: Math.max(0, need - tradedIn), ok: need >= c.continuity_window_min && tradedIn >= need };

  /* trend */
  const closesSince = (min) => traded.filter((b) => b.t >= now - min * MIN_MS).map((b) => b.c);
  const fS = fit(closesSince(c.r2_short_min)), fL = fit(closesSince(c.r2_long_min));
  const dir = isNum(fS.slope) && fS.slope > 0 ? 1 : isNum(fS.slope) && fS.slope < 0 ? -1 : 0;
  const longN = Math.max(2, Math.round(c.r2_long_min / tf));
  const recent = C3.slice(-longN);
  let hl = 0, lh = 0; for (let i = 1; i < recent.length; i++) { if (recent[i].l > recent[i - 1].l) hl++; if (recent[i].h < recent[i - 1].h) lh++; }
  const steps = Math.max(0, recent.length - 1);
  const green = recent.filter((x) => x.c > x.o).length, red = recent.filter((x) => x.c < x.o).length;
  const greenPct = recent.length ? r2((100 * green) / recent.length) : null;
  const redPct = recent.length ? r2((100 * red) / recent.length) : null;
  const closes3 = C3.map((x) => x.c);
  const e9 = emaLast(closes3, 9), e21 = emaLast(closes3, 21);
  const ema9Above21 = e9 !== null && e21 !== null ? e9 > e21 : null;
  let vwap = isNum(o.vwap) && o.vwap > 0 ? o.vwap : null, vwapSource = vwap !== null ? 'exchange-atp' : null;
  if (vwap === null) {
    let pv = 0, vs = 0; for (const b of traded) if (isNum(b.v) && b.v > 0) { pv += ((b.h + b.l + b.c) / 3) * b.v; vs += b.v; }
    if (vs > 0) { vwap = pv / vs; vwapSource = 'computed-from-ws-bars'; }
  }
  const aboveVwap = vwap !== null ? last.c > vwap : null;

  /* flow */
  const flowFrom = traded.find((b) => b.t >= now - c.flow_window_min * MIN_MS) || traded[0];
  const priceChg = last.c - flowFrom.o;
  const oiChg = isNum(o.oiChg) ? o.oiChg : oiChangeOf(o.oiSeries, now, c.flow_window_min);
  const flow = flowOf(priceChg, oiChg);
  const lastC = C3[C3.length - 1];
  const prevV = C3.slice(-1 - c.vol_avg_bars, -1).map((x) => x.v).filter(isNum);
  const volAvg = prevV.length >= Math.min(5, c.vol_avg_bars) ? prevV.reduce((a, b) => a + b, 0) / prevV.length : null;
  const volRatio = volAvg > 0 && isNum(lastC.v) ? r2(lastC.v / volAvg) : null;

  /* liquidity */
  let spreadPct = isNum(o.spreadPct) ? o.spreadPct : null;
  if (spreadPct === null && isNum(o.bid) && isNum(o.ask) && o.bid > 0 && o.ask >= o.bid) spreadPct = (100 * (o.ask - o.bid)) / ((o.ask + o.bid) / 2);
  const liquidity = { spreadPct: r2(spreadPct), maxPct: c.max_spread_pct, ok: spreadPct !== null && spreadPct <= c.max_spread_pct, known: spreadPct !== null };

  /* day extremes */
  let low = traded[0], high = traded[0];
  for (const b of traded) { if (b.l < low.l) low = b; if (b.h > high.h) high = b; }
  const multipleFromDayLow = low.l > 0 ? r2(last.c / low.l) : null;
  const multipleFromDayHigh = last.c > 0 ? r2(high.h / last.c) : null;

  /* points */
  const points = [];
  const add = (p, why) => { if (p > 0) points.push({ p, why }); };
  if (dir !== 0) {
    const up = dir > 0;
    add(continuity.ok ? W.continuity : 0, `traded every minute of the last ${c.continuity_window_min} min`);
    const lvl = (f) => (isNum(f.r2) && isNum(f.slope) && Math.sign(f.slope) === dir ? (f.r2 >= c.r2_good ? 1 : f.r2 >= c.r2_ok ? 0.5 : 0) : 0);
    add(W.r2Short * lvl(fS), `R² ${c.r2_short_min} min ${r2(fS.r2)}`);
    add(W.r2Long * lvl(fL), `R² ${c.r2_long_min} min ${r2(fL.r2)}`);
    const stepPct = steps ? (100 * (up ? hl : lh)) / steps : null;
    add(stepPct === null ? 0 : W.higherLows * (stepPct >= 60 ? 1 : stepPct >= 50 ? 0.5 : 0), `${up ? 'higher lows' : 'lower highs'} ${up ? hl : lh} of ${steps}`);
    const colPct = up ? greenPct : redPct;
    add(colPct === null ? 0 : W.green * (colPct >= 60 ? 1 : colPct >= 50 ? 0.5 : 0), `${up ? 'green' : 'red'} candles ${colPct}%`);
    add(ema9Above21 === up ? W.ema : 0, up ? 'EMA 9 > EMA 21' : 'EMA 9 < EMA 21');
    add(aboveVwap === up ? W.vwap : 0, up ? 'premium > session VWAP' : 'premium < session VWAP');
    const fv = up ? (flow === 'BUYING' ? 1 : flow === 'SHORT_COVERING' ? 0.75 : 0) : (flow === 'WRITING' ? 1 : flow === 'LONG_UNWINDING' ? 0.75 : 0);
    add(W.flow * fv, `flow ${flow}`);
    add(volRatio === null ? 0 : W.volume * (volRatio >= c.vol_ratio_min ? 1 : volRatio >= 1 ? 0.5 : 0), `volume ${volRatio}× its ${c.vol_avg_bars}-candle average`);
    const mult = up ? multipleFromDayLow : multipleFromDayHigh;
    add(isNum(mult) && mult >= 1.5 ? W.multiple : 0, up ? `${multipleFromDayLow}× from the day low` : `day high ${multipleFromDayHigh}× the close`);
  }
  const raw = points.reduce((a, b) => a + b.p, 0);
  let mag = dir === 0 ? 0 : Math.max(1, Math.min(10, Math.round(raw)));
  const caps = [];
  if (dir !== 0 && !continuity.ok && mag > c.discontinuous_cap) { mag = c.discontinuous_cap; caps.push(`not continuous (${continuity.missingMinutes} untraded min in ${c.continuity_window_min}) → ≤ ${c.discontinuous_cap}`); }
  if (dir !== 0 && !liquidity.ok && mag > c.illiquid_cap) { mag = c.illiquid_cap; caps.push(liquidity.known ? `spread ${liquidity.spreadPct}% > ${c.max_spread_pct}% → ≤ ${c.illiquid_cap}` : `spread unknown (no bid/ask) → ≤ ${c.illiquid_cap}`); }

  const runningSinceMinutes = dir > 0 ? Math.round((last.t + MIN_MS - low.t) / MIN_MS) : dir < 0 ? Math.round((last.t + MIN_MS - high.t) / MIN_MS) : null;
  return {
    ok: true, runScore: dir * mag, direction: dir > 0 ? 'UP' : dir < 0 ? 'DOWN' : 'FLAT', points: points.map((x) => ({ p: r2(x.p), why: x.why })), rawPoints: r2(raw), caps,
    close: last.c, tf, candleCloseAt: new Date(lastC.t + tf * MIN_MS).toISOString(),
    runningSinceMinutes, multipleFromDayLow, multipleFromDayHigh,
    continuity, r2_30m: r2(fS.r2), r2_60m: r2(fL.r2), slope_30m: r2(fS.slope), higherLows: hl, lowerHighs: lh, candlesRead: recent.length,
    greenPct, ema9Above21, vwap: r2(vwap), vwapSource, aboveVwap,
    flow, oiChg: isNum(oiChg) ? oiChg : null, volRatio, liquidity,
    /* step-1 names (S2 T182 was built on them) */
    runningSinceMin: runningSinceMinutes, xFromDayLow: multipleFromDayLow, volX: volRatio, spreadPct: liquidity.spreadPct,
    flags: liquidity.known && !liquidity.ok ? ['WIDE_SPREAD'] : [],
    barsUsed: traded.length,
  };
}

/**
 * the API answer. contracts: [{ key, contractName, securityId, underlying, expiry, strike, optionType, segment 'INDEX'|'STOCK',
 * bars, oiSeries | oiChg, spreadPct | bid+ask, vwap, src }]; o: { now, cfg }
 */
function build(contracts, o = {}) {
  const now = isNum(o.now) ? o.now : Date.now();
  const rows = []; const skipped = [];
  for (const k of contracts || []) {
    const m = metricsOf(k.bars, { now, cfg: o.cfg, oiSeries: k.oiSeries, oiChg: k.oiChg, spreadPct: k.spreadPct, bid: k.bid, ask: k.ask, vwap: k.vwap });
    if (!m.ok) { skipped.push({ key: k.key || null, contractName: k.contractName || null, why: m.why }); continue; }
    const { ok, ...rest } = m;
    rows.push({ key: k.key || null, contractName: k.contractName || null, securityId: k.securityId ?? null, underlying: k.underlying || null, expiry: k.expiry || null,
      strike: isNum(k.strike) ? k.strike : null, optionType: k.optionType || null, segment: k.segment === 'INDEX' || k.segment === 'STOCK' ? k.segment : null,
      ...rest, bars: k.src || null, info: INFO });
  }
  rows.sort((a, b) => Math.abs(b.runScore) - Math.abs(a.runScore) || b.runScore - a.runScore || String(a.contractName).localeCompare(String(b.contractName)));
  return { ok: true, asOf: new Date(now).toISOString(), info: INFO, rule: ruleText(o.cfg), n: rows.length, rows, skipped };
}

module.exports = { INFO, RULE, W, ruleText, metricsOf, build, fit, emaLast, flowOf, candles, oiChangeOf, openOf };
