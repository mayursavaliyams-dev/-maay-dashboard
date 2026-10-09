'use strict';
/**
 * ema-scanner/indicators — series indicators that match TradingView's definitions.
 *
 * EVERY FUNCTION RETURNS A SERIES THE SAME LENGTH AS ITS INPUT, with null where the
 * value does not exist yet. Index i uses bars 0..i and nothing after — that is the
 * no-look-ahead property, and the replay test checks it by recomputing every prefix.
 *
 * WHICH DEFINITION, AND WHY
 *
 *   The owner reads these numbers against tv.dhan.co (a TradingView chart), so the
 *   reference is Pine's built-ins, not a textbook variant:
 *
 *   ema     ta.ema: seed = SMA of the first N values, then k = 2/(N+1).
 *           `seed: 'first'` gives server.js _emaSeries' behaviour (seed = first value)
 *           for anyone comparing with the older charts. Config chooses; default 'sma'.
 *   rma     ta.rma (Wilder): seed = SMA of the first N values, then alpha = 1/N.
 *   atr     ta.atr = rma(ta.tr(true)); the first bar's TR is high-low.
 *   rsi     ta.rsi = 100 - 100/(1 + rma(up)/rma(down)); first value at index N.
 *           The stock-technicals.js RSI is the same Wilder rule (its test pins it).
 *   dmi/adx ta.dmi: +DM/-DM from change(high)/-change(low), TR without the first bar,
 *           all smoothed with rma(diLen); ADX = rma(|+DI - -DI| / (+DI + -DI), adxLen)*100.
 *   supertrend  ta.supertrend(factor, atrLen) on hl2, with Pine's band-ratchet rules.
 *           dir 'UP' is Pine's -1 (price above the line), 'DOWN' is Pine's +1.
 *   chop    100 * log10(sum(ATR(1), N) / (highest(N) - lowest(N))) / log10(N).
 *   vwap    session VWAP on hlc3 (config), reset each IST day. A bar with null volume
 *           makes the rest of THAT day's VWAP null — a VWAP that silently skips bars
 *           is a different number wearing the same name.
 *   relVol  volume / SMA of the PREVIOUS N volumes (the current bar is not in its own
 *           average, or a spike would dilute itself).
 *
 * Numbers are never rounded here; display rounds.
 */

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/* Simple moving average, rolling. null until N consecutive numbers are available;
   a null input resets the window (a gap is not averaged across). */
function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0, run = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!isNum(v)) { sum = 0; run = 0; continue; }
    sum += v; run++;
    if (run > n) { sum -= values[i - n]; run = n; }
    if (run === n) out[i] = sum / n;
  }
  return out;
}

/* Shared core of ema / rma: seed with the SMA of the first N numbers (or the first
   number), then recurse with `alpha`. Leading nulls are skipped; a null after the
   seed breaks the chain and the series restarts — silently carrying a value across
   a hole would invent the missing bar. */
function smoothed(values, n, alpha, seed) {
  const out = new Array(values.length).fill(null);
  let prev = null, acc = 0, cnt = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!isNum(v)) { prev = null; acc = 0; cnt = 0; continue; }
    if (prev === null) {
      if (seed === 'first') { prev = v; out[i] = v; continue; }
      acc += v; cnt++;
      if (cnt === n) { prev = acc / n; out[i] = prev; }
      continue;
    }
    prev = alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

function ema(values, n, seed = 'sma') {
  if (seed !== 'sma' && seed !== 'first') throw new Error(`ema: unknown seed '${seed}'`);
  return smoothed(values, n, 2 / (n + 1), seed);
}

function rma(values, n) { return smoothed(values, n, 1 / n, 'sma'); }

/* True range. withFirst = Pine's tr(true): first bar uses high-low. */
function trueRange(bars, withFirst = true) {
  return bars.map((b, i) => {
    if (i === 0) return withFirst ? b.h - b.l : null;
    const pc = bars[i - 1].c;
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  });
}

function atr(bars, n) { return rma(trueRange(bars, true), n); }

function rsi(closes, n) {
  const up = closes.map((c, i) => (i === 0 ? null : Math.max(c - closes[i - 1], 0)));
  const dn = closes.map((c, i) => (i === 0 ? null : Math.max(closes[i - 1] - c, 0)));
  const ru = rma(up, n), rd = rma(dn, n);
  return closes.map((_, i) => {
    if (ru[i] === null || rd[i] === null) return null;
    if (rd[i] === 0) return ru[i] === 0 ? 50 : 100;   // flat = 50 (see stock-technicals test)
    return 100 - 100 / (1 + ru[i] / rd[i]);
  });
}

/* ta.dmi(diLen, adxLen) → { plusDI, minusDI, adx } series. */
function dmi(bars, diLen, adxLen) {
  const plusDM = bars.map((b, i) => {
    if (i === 0) return null;
    const up = b.h - bars[i - 1].h, down = bars[i - 1].l - b.l;
    return up > down && up > 0 ? up : 0;
  });
  const minusDM = bars.map((b, i) => {
    if (i === 0) return null;
    const up = b.h - bars[i - 1].h, down = bars[i - 1].l - b.l;
    return down > up && down > 0 ? down : 0;
  });
  const tr = rma(trueRange(bars, false), diLen);
  const p = rma(plusDM, diLen), m = rma(minusDM, diLen);
  const plusDI = bars.map((_, i) => (tr[i] === null || p[i] === null || tr[i] === 0 ? null : (100 * p[i]) / tr[i]));
  const minusDI = bars.map((_, i) => (tr[i] === null || m[i] === null || tr[i] === 0 ? null : (100 * m[i]) / tr[i]));
  const dx = bars.map((_, i) => {
    if (plusDI[i] === null || minusDI[i] === null) return null;
    const s = plusDI[i] + minusDI[i];
    return Math.abs(plusDI[i] - minusDI[i]) / (s === 0 ? 1 : s);
  });
  const adx = rma(dx, adxLen).map((v) => (v === null ? null : 100 * v));
  return { plusDI, minusDI, adx };
}

/* ta.supertrend(factor, atrLen) → { line, dir } series. dir: 'UP' | 'DOWN' | null. */
function supertrend(bars, atrLen, factor) {
  const a = atr(bars, atrLen);
  const line = new Array(bars.length).fill(null);
  const dir = new Array(bars.length).fill(null);
  let prevUpper = null, prevLower = null, prevSt = null, prevDir = null;
  for (let i = 0; i < bars.length; i++) {
    if (a[i] === null) { prevUpper = prevLower = prevSt = prevDir = null; continue; }
    const src = (bars[i].h + bars[i].l) / 2;
    let upper = src + factor * a[i];
    let lower = src - factor * a[i];
    const pc = i > 0 ? bars[i - 1].c : null;
    if (prevLower !== null) lower = lower > prevLower || pc < prevLower ? lower : prevLower;
    if (prevUpper !== null) upper = upper < prevUpper || pc > prevUpper ? upper : prevUpper;
    let d;                                   // Pine: 1 = down, -1 = up
    if (prevSt === null) d = 1;              // na(atr[1]) → 1
    else if (prevSt === prevUpper) d = bars[i].c > upper ? -1 : 1;
    else d = bars[i].c < lower ? 1 : -1;
    const st = d === -1 ? lower : upper;
    line[i] = st; dir[i] = d === -1 ? 'UP' : 'DOWN';
    prevUpper = upper; prevLower = lower; prevSt = st; prevDir = d;
  }
  return { line, dir };
}

/* Choppiness index. 100 = choppy, low = trending. null when the range is zero. */
function chop(bars, n) {
  const tr = trueRange(bars, true);
  const out = new Array(bars.length).fill(null);
  for (let i = n - 1; i < bars.length; i++) {
    let s = 0, hi = -Infinity, lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) { s += tr[j]; if (bars[j].h > hi) hi = bars[j].h; if (bars[j].l < lo) lo = bars[j].l; }
    const range = hi - lo;
    out[i] = range > 0 ? (100 * Math.log10(s / range)) / Math.log10(n) : null;
  }
  return out;
}

/* Session VWAP, reset when bar.day changes. */
function vwap(bars, source = 'hlc3') {
  const out = new Array(bars.length).fill(null);
  let day = null, pv = 0, vol = 0, broken = false;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.day !== day) { day = b.day; pv = 0; vol = 0; broken = false; }
    if (broken || !isNum(b.v)) { broken = true; continue; }
    const p = source === 'hlc3' ? (b.h + b.l + b.c) / 3 : b.c;
    pv += p * b.v; vol += b.v;
    out[i] = vol > 0 ? pv / vol : null;
  }
  return out;
}

/* Session VWAP ± k standard deviations (Phase 1E, docs/211). Added 2026-10-09; nothing above
   changed and computeAll does not call it, so every existing number is untouched.
   The centre line IS vwap() (called, not re-derived). The deviation is the volume-weighted
   standard deviation of the source price around the VWAP since the session start, as
   TradingView's "VWAP" study with stdev bands draws it:
       sd = sqrt( Σ(v·p²)/Σv − vwap² )
   Same session reset and the same null rule as vwap(): a bar with null volume makes the rest
   of THAT day null. Prefix-only: index i uses bars of its own day up to i. */
function vwapBands(bars, k, source = 'hlc3') {
  const mid = vwap(bars, source);
  const sd = new Array(bars.length).fill(null);
  const upper = new Array(bars.length).fill(null);
  const lower = new Array(bars.length).fill(null);
  let day = null, p2v = 0, vol = 0, broken = false;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.day !== day) { day = b.day; p2v = 0; vol = 0; broken = false; }
    if (broken || !isNum(b.v)) { broken = true; continue; }
    const p = source === 'hlc3' ? (b.h + b.l + b.c) / 3 : b.c;
    p2v += p * p * b.v; vol += b.v;
    if (mid[i] === null || !(vol > 0)) continue;
    const variance = p2v / vol - mid[i] * mid[i];
    sd[i] = Math.sqrt(variance > 0 ? variance : 0);       // float noise can make a flat day −1e-12
    upper[i] = mid[i] + k * sd[i];
    lower[i] = mid[i] - k * sd[i];
  }
  return { vwap: mid, sd, upper, lower };
}

/* Volume average of the PREVIOUS n bars, and current volume relative to it. */
function volume(bars, n) {
  const vols = bars.map((b) => (isNum(b.v) ? b.v : null));
  const avg = sma(vols, n);
  const prevAvg = vols.map((_, i) => (i === 0 ? null : avg[i - 1]));
  const rel = vols.map((v, i) => (v === null || prevAvg[i] === null || prevAvg[i] === 0 ? null : v / prevAvg[i]));
  return { avgPrev: prevAvg, rel };
}

/**
 * All Step-2 indicators for one timeframe's CLOSED bars.
 * Returns { series: {...}, last: {...}, warm: bool, bars: n }.
 * `warm` is false until the bar count reaches warmup.minBars — callers must show '—'
 * (not the number) while it is false.
 */
function computeAll(bars, cfg) {
  const I = cfg.indicators;
  const closes = bars.map((b) => b.c);
  const d = dmi(bars, I.adxDiPeriod, I.adxSmoothing);
  const st = supertrend(bars, I.supertrendAtrPeriod, I.supertrendFactor);
  const vol = volume(bars, I.volAvgPeriod);
  const series = {
    emaFast: ema(closes, I.emaFast, I.emaSeed),
    emaSlow: ema(closes, I.emaSlow, I.emaSeed),
    emaTrend: ema(closes, I.emaTrend, I.emaSeed),
    rsi: rsi(closes, I.rsiPeriod),
    atr: atr(bars, I.atrPeriod),
    plusDI: d.plusDI, minusDI: d.minusDI, adx: d.adx,
    stLine: st.line, stDir: st.dir,
    chop: chop(bars, I.chopPeriod),
    vwap: vwap(bars, I.vwapSource),
    volAvgPrev: vol.avgPrev, relVol: vol.rel,
  };
  const i = bars.length - 1;
  const warm = bars.length >= cfg.warmup.minBars;
  const last = { t: i >= 0 ? bars[i].t : null, close: i >= 0 ? bars[i].c : null };
  /* VWAP and volume reset or roll on their own short windows; they are not held back
     by the 200-bar warmup, which exists for the recursive averages. */
  const SESSION_KEYS = new Set(['vwap', 'volAvgPrev', 'relVol']);
  for (const k of Object.keys(series)) {
    last[k] = i >= 0 && (warm || SESSION_KEYS.has(k)) ? series[k][i] : null;
  }
  return { series, last, warm, bars: bars.length };
}

module.exports = { sma, ema, rma, trueRange, atr, rsi, dmi, supertrend, chop, vwap, vwapBands, volume, computeAll };
