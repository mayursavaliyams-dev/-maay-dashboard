'use strict';
/**
 * ema-x-engine — the arithmetic of the EMA CROSS ALERT SYSTEM (owner's spec, 30-09-2026).
 *
 * Pure functions only: no clock, no disk, no broker. Given the same candles it always gives
 * the same answer, so a historical replay reproduces the live signals exactly.
 *
 *   EMA_t = close_t × K + EMA_(t-1) × (1 − K),   K = 2 / (n + 1)
 *   seeded with the simple average of the first n closes (the usual chart convention).
 *
 *   BUY CROSS  on candle i :  fast[i-1] <= slow[i-1]  AND  fast[i] > slow[i]
 *   SELL CROSS on candle i :  fast[i-1] >= slow[i-1]  AND  fast[i] < slow[i]
 *
 * Only candles 0..i are ever read to decide candle i (no look-ahead). A cross is allowed only
 * when at least MIN_BARS_FACTOR × slow candles exist up to and including candle i — a young
 * EMA crosses for no reason. Trend (9 > 21 > 50 > 100 > 200) is a SEPARATE field and never
 * hides a cross.
 */

const PERIODS = [9, 21, 50, 100, 200];   // owner's chart (02-10): EMA 9 / 21 / 50 / 100 / 200 (was 80 until 01-10)
const PAIRS = { '9x21': [9, 21], '9x50': [9, 50], '21x50': [21, 50], '50x100': [50, 100], '50x200': [50, 200], '100x200': [100, 200] };
const MIN_BARS_FACTOR = 5;               // 9×21 → 105 closed candles before the first signal
const SHOW_FACTOR = 2;                   // an EMA value is shown once 2 × its period candles exist

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r4 = (v) => (isNum(v) ? Math.round(v * 10000) / 10000 : null);

/** EMA of a close series, chronological; null until n closes exist. */
function emaSeries(closes, n) {
  const out = new Array(closes.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null, acc = 0, cnt = 0;
  for (let i = 0; i < closes.length; i++) {
    const v = closes[i];
    if (!isNum(v)) throw new Error(`ema: close ${i} is not a number — a candle with no close must not reach the engine`);
    if (prev === null) { acc += v; cnt++; if (cnt === n) { prev = acc / n; out[i] = prev; } continue; }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}
/** one step, for incremental use: the same formula as emaSeries */
const emaStep = (prev, close, n) => close * (2 / (n + 1)) + prev * (1 - 2 / (n + 1));

/** The cross rule on two consecutive candles. 'BUY' | 'SELL' | null. */
function crossOf(prevFast, prevSlow, fast, slow) {
  if (![prevFast, prevSlow, fast, slow].every(isNum)) return null;
  if (prevFast <= prevSlow && fast > slow) return 'BUY';
  if (prevFast >= prevSlow && fast < slow) return 'SELL';
  return null;
}

const pairOf = (name) => {
  const p = PAIRS[name]; if (!p) throw new Error(`ema-x: unknown EMA pair ${name}`);
  return { name, fast: p[0], slow: p[1], minBars: p[1] * MIN_BARS_FACTOR };
};

/** All five EMAs over the closes of `bars` (oldest first). */
function emasOf(bars, periods = PERIODS) {
  const closes = bars.map((b) => b.c);
  const out = {};
  for (const n of periods) out[n] = emaSeries(closes, n);
  return out;
}

/** Shown value of EMA n at candle i (null while young). */
const shown = (E, n, i) => (i + 1 >= n * SHOW_FACTOR && E[n] ? E[n][i] : null);

/** Trend alignment from the shown EMAs at candle i — a separate field from the cross. */
function trendAt(E, i) {
  const v = PERIODS.map((n) => shown(E, n, i));
  const have = [];
  for (const x of v) { if (!isNum(x)) break; have.push(x); }
  if (have.length < 3) return { trend: 'INSUFFICIENT HISTORY', have: have.length };
  let up = 0, down = 0;
  for (let j = 1; j < have.length; j++) { if (have[j - 1] > have[j]) up++; else if (have[j - 1] < have[j]) down++; }
  const pairs = have.length - 1, full = have.length === PERIODS.length;
  let trend;
  if (up === pairs) trend = full ? 'FULL BULLISH' : `BULLISH (${PERIODS.slice(0, have.length).join('>')})`;
  else if (down === pairs) trend = full ? 'FULL BEARISH' : `BEARISH (${PERIODS.slice(0, have.length).join('<')})`;
  else if (up > down) trend = 'PARTIAL BULLISH';
  else if (down > up) trend = 'PARTIAL BEARISH';
  else trend = 'MIXED';
  return { trend, have: have.length };
}

/** Context only (never a promise): spread, price vs EMA50/200, volume vs 20-candle average, ATR14, RSI14, distance from the 20-candle high/low. */
function qualityAt(bars, E, i) {
  const b = bars[i], e21 = E[21] && E[21][i], e9 = E[9] && E[9][i];
  const spreadPct = isNum(e9) && isNum(e21) && e21 !== 0 ? ((e9 - e21) / e21) * 100 : null;
  const e50 = shown(E, 50, i), e200 = shown(E, 200, i);
  const prior = bars.slice(Math.max(0, i - 20), i).map((x) => x.v).filter(isNum);
  const avgV = prior.length >= 5 ? prior.reduce((s, x) => s + x, 0) / prior.length : null;
  let atr = null;
  if (i >= 14) { let s = 0; for (let j = i - 13; j <= i; j++) { const pc = bars[j - 1].c; s += Math.max(bars[j].h - bars[j].l, Math.abs(bars[j].h - pc), Math.abs(bars[j].l - pc)); } atr = s / 14; }
  let rsi = null;
  if (i >= 14) { let g = 0, l = 0; for (let j = i - 13; j <= i; j++) { const d = bars[j].c - bars[j - 1].c; if (d > 0) g += d; else l -= d; } rsi = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
  const win = bars.slice(Math.max(0, i - 19), i + 1);
  const hi = Math.max(...win.map((x) => x.h)), lo = Math.min(...win.map((x) => x.l));
  return {
    spreadPct: r4(spreadPct),
    vsEma50: isNum(e50) ? (b.c > e50 ? 'ABOVE' : b.c < e50 ? 'BELOW' : 'AT') : null,
    vsEma200: isNum(e200) ? (b.c > e200 ? 'ABOVE' : b.c < e200 ? 'BELOW' : 'AT') : null,
    volRatio: isNum(b.v) && avgV ? r2(b.v / avgV) : null,
    atr14: r2(atr), rsi14: r2(rsi),
    fromHighPct: isNum(hi) && hi > 0 ? r2(((b.c - hi) / hi) * 100) : null,
    fromLowPct: isNum(lo) && lo > 0 ? r2(((b.c - lo) / lo) * 100) : null,
  };
}

/** Everything about candle i: cross (or null), EMAs, previous EMAs, trend, quality. Reads bars[0..i] only. */
function evaluateAt(bars, i, pairName = '9x21', E = null) {
  const P = pairOf(pairName);
  if (i < 1 || i >= bars.length) return { ok: false, why: 'no previous candle' };
  const upto = E ? E : emasOf(bars.slice(0, i + 1));
  const F = upto[P.fast] || emaSeries(bars.slice(0, i + 1).map((b) => b.c), P.fast);
  const Sl = upto[P.slow] || emaSeries(bars.slice(0, i + 1).map((b) => b.c), P.slow);
  const warm = i + 1 >= P.minBars;
  const cross = warm ? crossOf(F[i - 1], Sl[i - 1], F[i], Sl[i]) : null;
  const t = trendAt(upto, i);
  return {
    ok: true, i, warm, bars: i + 1, minBars: P.minBars, pair: P.name, cross,
    prev: { fast: r4(F[i - 1]), slow: r4(Sl[i - 1]) }, cur: { fast: r4(F[i]), slow: r4(Sl[i]) },
    ema: Object.fromEntries(PERIODS.map((n) => [n, r4(shown(upto, n, i))])),
    trend: t.trend, quality: qualityAt(bars, upto, i),
  };
}

/** Every cross in a series (history / replay). Same rule as live, candle by candle. */
function findCrosses(bars, pairName = '9x21') {
  const P = pairOf(pairName);
  const E = emasOf(bars);
  const out = [];
  for (let i = Math.max(1, P.minBars - 1); i < bars.length; i++) {
    const c = crossOf(E[P.fast][i - 1], E[P.slow][i - 1], E[P.fast][i], E[P.slow][i]);
    if (c) out.push({ i, t: bars[i].t, dir: c, close: bars[i].c, prev: { fast: r4(E[P.fast][i - 1]), slow: r4(E[P.slow][i - 1]) }, cur: { fast: r4(E[P.fast][i]), slow: r4(E[P.slow][i]) },
      ema: Object.fromEntries(PERIODS.map((n) => [n, r4(shown(E, n, i))])), trend: trendAt(E, i).trend });
  }
  return { crosses: out, E };
}

/**
 * Move score 1–10 for a cross on an OPTION contract — context to rank the alerts, never a promise.
 *   start 3
 *   + trend agrees with the cross (BULLISH for BUY, BEARISH for SELL): +2, FULL alignment: +3
 *   + volume of the cross candle vs the 20 before: ≥ 1.5× +1, ≥ 3× +2
 *   + the cross candle's own move in the cross direction (close vs open): ≥ 2% +1, ≥ 5% +2
 *   + EMA9–EMA21 gap already ≥ 0.5% of price: +1
 *   + close on the right side of EMA50: +1
 * Underlying direction: a BUY cross on a CE premium or a SELL cross on a PE premium = + (underlying up);
 * the other two = −. Side: CALL for +, PUT for −, only when the score is 6 or more; else WAIT.
 */
function moveScore({ dir, type, trend, quality, o, c }) {
  const q = quality || {}; let sc = 3; const why = [];
  const agree = trend && ((dir === 'BUY' && /BULLISH/.test(trend)) || (dir === 'SELL' && /BEARISH/.test(trend)));
  if (agree) { const full = /^FULL/.test(trend); sc += full ? 3 : 2; why.push(full ? 'full trend' : 'trend agrees'); }
  if (isNum(q.volRatio)) { if (q.volRatio >= 3) { sc += 2; why.push(`vol ${q.volRatio}×`); } else if (q.volRatio >= 1.5) { sc += 1; why.push(`vol ${q.volRatio}×`); } }
  if (isNum(o) && isNum(c) && o > 0) { const mv = ((c - o) / o) * 100 * (dir === 'BUY' ? 1 : -1); if (mv >= 5) { sc += 2; why.push(`candle ${r2(mv)}%`); } else if (mv >= 2) { sc += 1; why.push(`candle ${r2(mv)}%`); } }
  if (isNum(q.spreadPct) && Math.abs(q.spreadPct) >= 0.5) { sc += 1; why.push('EMA gap'); }
  if ((dir === 'BUY' && q.vsEma50 === 'ABOVE') || (dir === 'SELL' && q.vsEma50 === 'BELOW')) { sc += 1; why.push(dir === 'BUY' ? 'above EMA50' : 'below EMA50'); }
  const score = Math.max(1, Math.min(10, sc));
  const up = (type === 'CE' && dir === 'BUY') || (type === 'PE' && dir === 'SELL');
  const sign = type === 'CE' || type === 'PE' ? (up ? '+' : '−') : (dir === 'BUY' ? '+' : '−');
  const side = score >= 6 ? (sign === '+' ? 'CALL' : 'PUT') : 'WAIT';
  return { score, sign, side, why: why.join(', ') };
}

/**
 * RIGHT SIGNAL (owner, 02-10: "give the right signal, like my chart"). A cross is RIGHT only when
 * every check is true on the cross candle itself (nothing after it is read):
 *   trend    the EMAs are stacked in the cross direction at the close: BUY needs
 *            EMA 9 > 21 > 50 (> 100 > 200 when those are shown); "partial" or "mixed" fails
 *   time     the cross candle closes at or before lastEntry (default 14:45) — later there is
 *            no session left for the move
 *   trade    a real traded candle: a flat candle (open = high = low = close) without volume is
 *            repeated last prices (holiday, no trade) and never decides anything
 *   premium  close ≥ minPremium (₹2) — paise premiums jump on a single trade
 * Why these: measured on the 1,749 real BUY alerts of 30-09 and 01-10 (all 2940 contracts):
 *   all alerts           +10% reached 43% / 40%   closed in profit at the EMA 21 exit 69% / 49%
 *   trend + time (RIGHT) +10% reached 60% / 71%   closed in profit                  82% / 60%
 *   two sessions only — a measurement, not a promise. A check without data is false (never guessed).
 * Crosses that fail are recorded as WEAK: on the page, never alerted.
 */
const RIGHT_DEFAULTS = { lastEntry: '14:45', minPremium: 2 };
function rightOf({ dir, trend, o, h, l, c, v, candleEnd }, opt = {}) {
  const P = { ...RIGHT_DEFAULTS, ...opt }, buy = dir === 'BUY';
  const [lh, lm] = String(P.lastEntry).split(':').map(Number);
  const endMin = isNum(candleEnd) ? (() => { const d = new Date(candleEnd + 5.5 * 3600e3); return d.getUTCHours() * 60 + d.getUTCMinutes(); })() : null;
  const flat = [o, h, l].every((x) => x === c);
  const checks = {
    trend: typeof trend === 'string' && (buy ? /^(FULL BULLISH|BULLISH)/.test(trend) : /^(FULL BEARISH|BEARISH)/.test(trend)),
    time: isNum(endMin) && endMin <= lh * 60 + lm,
    trade: isNum(c) && !(flat && !(isNum(v) && v > 0)),
    premium: isNum(c) && c >= P.minPremium,
  };
  const failed = Object.keys(checks).filter((k) => !checks[k]);
  return { right: failed.length === 0, checks, failed };
}

/**
 * OUTCOME of an alert, candle by candle after it (the owner asked which alerts became a success):
 *   SUCCESS  a later candle's high reached entry × (1 + targetPct %) before the exit
 *   FAILED   a candle closed below EMA 21 (BUY) first — the cross is undone
 *   OPEN     neither by the end of the session (result at the last close)
 * Entry = the close of the alert candle. Pure: give it the alert and the candles after it.
 */
function outcomeStep(o, bar, ema21, targetPct = 10) {
  if (!o || o.result !== 'RUNNING') return o;
  const buy = o.dir !== 'SELL', e = o.entry, hi = isNum(bar.h) ? bar.h : bar.c, lo = isNum(bar.l) ? bar.l : bar.c;
  const best = buy ? hi : lo, movePct = ((best - e) / e) * 100 * (buy ? 1 : -1);
  const n = { ...o, candles: (o.candles || 0) + 1, maxPct: r2(Math.max(o.maxPct ?? 0, movePct)), lastPct: r2(((bar.c - e) / e) * 100 * (buy ? 1 : -1)), at: bar.t };
  if (movePct >= targetPct) return { ...n, result: 'SUCCESS', doneAt: bar.t, exitPct: r2(targetPct) };
  if (isNum(ema21) && (buy ? bar.c < ema21 : bar.c > ema21)) return { ...n, result: 'FAILED', doneAt: bar.t, exitPct: n.lastPct };
  return n;
}

/** Stateful single-alert guard (the store keeps the same keys on disk). */
function signalKey({ symbol, exchange, tf, pair, dir, t }) {
  return [symbol, exchange, `${tf}m`, pair, dir, new Date(t + 5.5 * 3600e3).toISOString().slice(0, 16) + '+05:30'].join('|');
}

module.exports = { moveScore, rightOf, RIGHT_DEFAULTS, outcomeStep, PERIODS, PAIRS, MIN_BARS_FACTOR, SHOW_FACTOR, emaSeries, emaStep, crossOf, pairOf, emasOf, shown, trendAt, qualityAt, evaluateAt, findCrosses, signalKey };
