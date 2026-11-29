'use strict';
/**
 * backtest-s3/e12o-lib.js — T286B step 1: pure opt1m bar lookup + labelling for the weekly E12 option rerun.
 * No I/O, no Dhan. Format of an opt1m file: JSON array of 1-min bars {t (ms epoch, bar start), o, h, l, c, v, oi},
 * first bar may carry firstFromCum:true (volume from a cumulative counter -> UNVERIFIED).
 * Labels (reports/s3/T286B-SCOPE-2026-11-29.md):
 *   OPT1M    real bar at that minute with v > 0
 *   STALE    bar exists but v = 0 (carried-forward price, not a fill)
 *   MISSING  no file / no bar at that minute -> caller must use the E14 ESTIMATE and label it
 * A first bar with firstFromCum is OPT1M_UNVERIFIED_VOL (price usable, volume not).
 */
const MIN = 60e3;

function barAt(bars, t) {
  if (!Array.isArray(bars) || !Number.isFinite(t)) return null;
  const m = Math.floor(t / MIN) * MIN;
  for (const b of bars) if (b && Math.floor(b.t / MIN) * MIN === m) return b;
  return null;
}

/** price of the contract at minute t, field 'o' (entry/exit at bar open, same as e12-run trade()). */
function priceAt(bars, t, field = 'o') {
  const b = barAt(bars, t);
  if (!b) return { label: 'MISSING', price: null };
  const p = b[field];
  if (!(Number.isFinite(p) && p > 0)) return { label: 'MISSING', price: null };
  if (!(b.v > 0)) return { label: 'STALE', price: p };
  return { label: b.firstFromCum ? 'OPT1M_UNVERIFIED_VOL' : 'OPT1M', price: p };
}

/** long option trade entry at entryT, exit at exitT; costPct deducted once. Real only when both legs are real fills. */
function optTrade(bars, entryT, exitT, costPct) {
  const a = priceAt(bars, entryT), b = priceAt(bars, exitT);
  const real = (l) => l === 'OPT1M' || l === 'OPT1M_UNVERIFIED_VOL';
  const label = real(a.label) && real(b.label) ? 'OPT1M' : (a.label === 'MISSING' || b.label === 'MISSING') ? 'ESTIMATE' : 'STALE';
  if (label === 'ESTIMATE') return { label, entry: a.price, exit: b.price, net: null, legs: [a.label, b.label] };
  const net = (b.price - a.price) / a.price * 100 - costPct;
  return { label, entry: a.price, exit: b.price, net: +net.toFixed(4), legs: [a.label, b.label] };
}

module.exports = { MIN, barAt, priceAt, optTrade };
