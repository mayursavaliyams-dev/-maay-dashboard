'use strict';
/**
 * ema-scanner/verify — the two gates Step 2 has to pass, as pure functions.
 *
 *   Gate A (candles)     bars WE build from 1-min vs the bars DHAN builds itself
 *                        (/v2/charts/intraday with interval 5 and 15).
 *                        Pass = OHLC identical on >= verify.ohlcMatchMinPct of the
 *                        common slots, AND volume within verify.volumeTolPct on
 *                        >= the same share of slots.
 *   Gate B (indicators)  our last values vs numbers the owner reads off tv.dhan.co
 *                        for the same bar. Pass = every value within
 *                        verify.indicatorTolPct.
 *
 * Nothing here fetches. tools/ema-scanner-verify.js fetches and calls these, so the
 * comparison logic is tested without a token or a market.
 *
 * A slot present on one side and absent on the other is REPORTED, never counted as a
 * match, and never silently dropped from the denominator without being listed.
 */

const round2 = (x) => Math.round(x * 100) / 100;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function compareBars(built, reference, cfg) {
  const tol = cfg.verify.priceTolAbs;
  const volTol = cfg.verify.volumeTolPct / 100;
  const ref = new Map(reference.map((b) => [b.t, b]));
  const ours = new Map(built.map((b) => [b.t, b]));
  const mismatches = [];
  let common = 0, ohlcOk = 0, volOk = 0, volUnknown = 0;
  for (const [t, b] of ours) {
    const r = ref.get(t);
    if (!r) continue;
    common++;
    const diffs = {};
    for (const k of ['o', 'h', 'l', 'c']) {
      if (!(Math.abs(round2(b[k]) - round2(r[k])) <= tol)) diffs[k] = [b[k], r[k]];
    }
    const priceOk = Object.keys(diffs).length === 0;
    if (priceOk) ohlcOk++;
    let vOk;
    if (!isNum(b.v) || !isNum(r.v)) { vOk = null; volUnknown++; }
    else if (r.v === 0) vOk = b.v === 0;
    else vOk = Math.abs(b.v - r.v) / r.v <= volTol;
    if (vOk) volOk++;
    if (!priceOk || vOk === false) mismatches.push({ t, n: b.n, full: b.full, diffs, v: [b.v, r.v] });
  }
  const onlyBuilt = [...ours.keys()].filter((t) => !ref.has(t));
  const onlyRef = [...ref.keys()].filter((t) => !ours.has(t));
  const pct = (x) => (common ? (100 * x) / common : null);
  const ohlcPct = pct(ohlcOk), volPct = pct(volOk);
  const min = cfg.verify.ohlcMatchMinPct;
  return {
    common, ohlcMatched: ohlcOk, ohlcPct, volMatched: volOk, volPct, volUnknown,
    onlyBuilt, onlyRef, mismatches,
    pass: common > 0 && ohlcPct >= min && volPct >= min,
    reason: common === 0 ? 'no common slots — nothing was compared' : null,
  };
}

/**
 * tvRows: [{ key: 'emaFast', value: 2450.35 }, ...] read by the owner off the chart
 * for one symbol/timeframe/bar; ours: computeAll().last.
 */
function compareIndicators(ours, tvRows, cfg) {
  const tolPct = cfg.verify.indicatorTolPct;
  const rows = tvRows.map(({ key, value }) => {
    const mine = ours ? ours[key] : undefined;
    if (!isNum(value)) return { key, tv: value, ours: mine, diffPct: null, ok: null, note: 'no TradingView value' };
    if (!isNum(mine)) return { key, tv: value, ours: mine === undefined ? null : mine, diffPct: null, ok: false, note: 'we have no value' };
    const diffPct = value === 0 ? (mine === 0 ? 0 : Infinity) : (100 * Math.abs(mine - value)) / Math.abs(value);
    return { key, tv: value, ours: mine, diffPct, ok: diffPct <= tolPct };
  });
  const judged = rows.filter((r) => r.ok !== null);
  return { rows, pass: judged.length > 0 && judged.every((r) => r.ok), judged: judged.length };
}

/**
 * Replay: the value at bar i computed from bars[0..i] must equal the value at i in the
 * full-series run. Any difference is look-ahead or repaint. Returns the first offence
 * per series key, or [] when clean. `fn(barsPrefix)` must return { series }.
 */
function replayCheck(bars, fn, { from = 0, step = 1 } = {}) {
  const full = fn(bars).series;
  const offences = [];
  const seen = new Set();
  for (let i = from; i < bars.length; i += step) {
    const part = fn(bars.slice(0, i + 1)).series;
    for (const k of Object.keys(full)) {
      if (seen.has(k)) continue;
      const a = part[k][i], b = full[k][i];
      const same = a === b || (isNum(a) && isNum(b) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)));
      if (!same) { offences.push({ key: k, i, prefix: a, full: b }); seen.add(k); }
    }
  }
  return offences;
}

module.exports = { compareBars, compareIndicators, replayCheck };
