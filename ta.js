'use strict';
/**
 * ta — the few series indicators the option strategy needs (EMA, RMA, ATR, DMI/ADX,
 * Supertrend), copied VERBATIM from the EMA scanner's indicator file so both scanners
 * compute identical numbers (Pine / TradingView definitions: EMA seeded with the SMA of
 * the first N values, ATR = RMA of true range, Supertrend with Pine's band ratchet).
 *
 * A copy, not a require: the EMA scanner is built to be removable in one step (its own
 * test forbids other modules from depending on its folder). A parity test in test/
 * proves the two copies give the same numbers on the same bars.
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

module.exports = { sma, ema, rma, trueRange, atr, rsi, dmi, supertrend };
