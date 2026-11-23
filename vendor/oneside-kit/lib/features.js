'use strict';
// Feature math. Every function uses ONLY data up to the current closed bar
// plus statistics from PRIOR completed sessions (passed in as `ctx`).
const { isNum, aggregate, vwapSeries, minuteOfSession } = require('./bars');

// ATR14 (Wilder) from prior completed daily bars [{h,l,c}], oldest first. Today must NOT be included.
function atrWilder(daily, len = 14) {
  if (!daily || daily.length < len + 1) return null;
  const tr = [];
  for (let i = 1; i < daily.length; i++) {
    const d = daily[i], p = daily[i - 1];
    tr.push(Math.max(d.h - d.l, Math.abs(d.h - p.c), Math.abs(d.l - p.c)));
  }
  let atr = tr.slice(0, len).reduce((a, b) => a + b, 0) / len;
  for (let i = len; i < tr.length; i++) atr = (atr * (len - 1) + tr[i]) / len;
  return atr;
}

// Noise band sigma per minute-of-day from prior sessions (array of 1-min bar arrays).
// sigma[m] = mean over days of |close at minute m / day open - 1|.
function noiseSigma(priorSessions, lookback = 14) {
  const days = priorSessions.slice(-lookback);
  if (days.length < lookback) return null;
  const sums = new Array(375).fill(0), counts = new Array(375).fill(0);
  for (const day of days) {
    if (!day.length) continue;
    const open = day[0].o;
    for (const b of day) {
      const m = minuteOfSession(b.t);
      if (m >= 0 && m < 375) { sums[m] += Math.abs(b.c / open - 1); counts[m]++; }
    }
  }
  return sums.map((s, i) => counts[i] ? s / counts[i] : null);
}

// Kaufman efficiency ratio over closes[from..to].
function ker(closes, from, to) {
  if (to - from < 1) return null;
  let path = 0;
  for (let i = from + 1; i <= to; i++) path += Math.abs(closes[i] - closes[i - 1]);
  return path === 0 ? 0 : Math.abs(closes[to] - closes[from]) / path;
}

// Linear regression slope and R² of y over its index.
function regression(ys) {
  const n = ys.length;
  if (n < 3) return { slope: null, r2: null };
  let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
  ys.forEach((y, x) => { sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y; });
  const cov = sxy - sx * sy / n, vx = sxx - sx * sx / n, vy = syy - sy * sy / n;
  if (vx === 0 || vy === 0) return { slope: 0, r2: 0 };
  return { slope: cov / vx, r2: (cov * cov) / (vx * vy) };
}

// Consecutive higher-high/higher-low (dir=+1) or lower-high/lower-low (dir=-1) count on 3-min bars.
function swingRun(bars3, dir) {
  let run = 0;
  for (let i = bars3.length - 1; i > 0; i--) {
    const a = bars3[i], b = bars3[i - 1];
    const ok = dir > 0 ? (a.h > b.h && a.l > b.l) : (a.h < b.h && a.l < b.l);
    if (ok) run++; else break;
  }
  return run;
}

// Relative volume: today's cumulative volume to minute m vs average of prior sessions to the same minute.
function relVolume(todayBars, priorSessions, lookback = 20) {
  const m = minuteOfSession(todayBars[todayBars.length - 1].t);
  let today = 0;
  for (const b of todayBars) { if (!isNum(b.v)) return null; today += b.v; }
  const days = priorSessions.slice(-lookback);
  if (days.length < lookback) return null;
  const cums = days.map(day => day.filter(b => minuteOfSession(b.t) <= m).reduce((s, b) => s + (b.v || 0), 0));
  const avg = cums.reduce((a, b) => a + b, 0) / cums.length;
  return avg > 0 ? today / avg : null;
}

/**
 * Compute all features at the LAST bar of `bars` (today's closed 1-min bars from 09:15).
 * ctx = { atr, sigma, priorSessions, sectorShare }  (all from prior data; may be null)
 * Returns object; any missing input gives null for that feature (never 0).
 */
function computeFeatures(bars, ctx) {
  const n = bars.length;
  if (n < 2) return null;
  const closes = bars.map(b => b.c);
  const last = bars[n - 1];
  const open = bars[0].o;
  const vw = vwapSeries(bars);
  const vwap = vw[n - 1];

  // Direction: sign of move from open (0 → null direction).
  const dir = last.c > open ? 1 : last.c < open ? -1 : 0;

  // Move start = most extreme opposite price so far (running swing start).
  let start = dir >= 0 ? Infinity : -Infinity, best = dir >= 0 ? -Infinity : Infinity;
  let startIdx = 0;
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (dir >= 0) { if (b.l < start) { start = b.l; startIdx = i; best = b.h; } else if (b.h > best) best = b.h; }
    else { if (b.h > start) { start = b.h; startIdx = i; best = b.l; } else if (b.l < best) best = b.l; }
  }
  const atr = isNum(ctx.atr) ? ctx.atr : null;
  const moveATR = (atr && dir !== 0) ? ((last.c - start) * dir) / atr : null;
  const moveSize = (best - start) * (dir || 1);
  const pullback = (dir !== 0 && moveSize > 0 && atr && (moveSize / atr) >= 0.25)
    ? ((best - last.c) * dir) / moveSize : null;

  // Noise band breakout
  let noiseZ = null;
  if (ctx.sigma) {
    const m = minuteOfSession(last.t);
    const s = ctx.sigma[m];
    if (isNum(s) && s > 0) noiseZ = Math.abs(last.c / open - 1) / s;
  }

  const kerSession = ker(closes, 0, n - 1);
  const ker30 = n > 30 ? ker(closes, n - 31, n - 1) : null;

  let vwapSide = null, vwapSlope = null;
  if (vw.every(isNum) && dir !== 0) {
    const k = Math.min(30, n);
    let same = 0;
    for (let i = n - k; i < n; i++) if ((bars[i].c - vw[i]) * dir > 0) same++;
    vwapSide = same / k;
    if (n > 10) vwapSlope = Math.sign(vw[n - 1] - vw[n - 11]);
  }

  const r30 = n >= 30 ? regression(closes.slice(-30)) : { slope: null, r2: null };
  const r60 = n >= 60 ? regression(closes.slice(-60)) : { slope: null, r2: null };
  const bars3 = aggregate(bars, 3);
  const swings = dir !== 0 ? swingRun(bars3, dir) : 0;
  const rvol = ctx.priorSessions ? relVolume(bars, ctx.priorSessions) : null;

  return {
    t: last.t, close: last.c, open, dir, vwap,
    moveStart: start, moveStartIdx: startIdx, best,
    moveATR, pullback, noiseZ,
    kerSession, ker30,
    vwapSide, vwapSlope,
    slope30: r30.slope, r2_30: r30.r2, r2_60: r60.r2,
    swingRun: swings, relVolume: rvol,
    sectorShare: isNum(ctx.sectorShare) ? ctx.sectorShare : null,
  };
}

module.exports = { atrWilder, noiseSigma, ker, regression, swingRun, relVolume, computeFeatures };
