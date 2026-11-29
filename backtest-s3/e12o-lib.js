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

const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** parse an opt1m file name for exactly this symbol; null when it belongs to another symbol (e.g. M&M vs M&MFIN). */
function parseName(sym, file) {
  const m = new RegExp(`^${escRe(sym)}(\\d{2})([A-Z]{3})(\\d+(?:\\.\\d+)?)(CE|PE)\\.json$`).exec(file);
  if (!m || !MON[m[2]]) return null;
  return { file, yymm: Number(m[1]) * 100 + MON[m[2]], strike: Number(m[3]), type: m[4] };
}

/**
 * T286B step 2: ATM contract for a signal. dir > 0 -> CE, dir < 0 -> PE; nearest held expiry month; strike nearest
 * to spot (tie -> lower strike). files = names in the opt1m day dir. Returns null when nothing is held (-> ESTIMATE).
 */
function atmContract(sym, spot, dir, files) {
  if (!(Number.isFinite(spot) && spot > 0) || !Array.isArray(files)) return null;
  const type = dir > 0 ? 'CE' : 'PE';
  const c = files.map((f) => parseName(sym, f)).filter((x) => x && x.type === type);
  if (!c.length) return null;
  const yymm = Math.min(...c.map((x) => x.yymm));
  const same = c.filter((x) => x.yymm === yymm).sort((a, b) => (Math.abs(a.strike - spot) - Math.abs(b.strike - spot)) || (a.strike - b.strike));
  return same[0];
}

/**
 * T286B step 3: option leg for one underlying E12 trade. sig = {symbol, spot, dir, entryT, exitT}; files = names in the
 * opt1m day dir; readBars(file) -> bars array or null (caller does the I/O). No contract held -> ESTIMATE (net null).
 */
function optLeg(sig, files, readBars, costPct) {
  const c = atmContract(sig.symbol, sig.spot, sig.dir, files);
  if (!c) return { contract: null, label: 'ESTIMATE', net: null, legs: ['MISSING', 'MISSING'] };
  const bars = readBars(c.file);
  if (!Array.isArray(bars) || !bars.length) return { contract: c.file, label: 'ESTIMATE', net: null, legs: ['MISSING', 'MISSING'] };
  return { contract: c.file, ...optTrade(bars, sig.entryT, sig.exitT, costPct) };
}

/** count legs per label; only OPT1M legs may enter a PF (STALE / ESTIMATE are reported, never mixed in). */
function labelCounts(legs) {
  const n = { OPT1M: 0, STALE: 0, ESTIMATE: 0 };
  for (const l of legs || []) if (l && n[l.label] !== undefined) n[l.label]++;
  return { ...n, total: (legs || []).length, realNets: (legs || []).filter((l) => l && l.label === 'OPT1M').map((l) => l.net) };
}

/**
 * T286B step 5: random-direction baseline. Deterministic coin flip from a key (FNV-1a hash) -> +1 / -1, so a rerun gives
 * the same baseline. The random leg uses the SAME symbol, spot and minutes as the real signal; only CE/PE is random.
 */
function rndDir(key) {
  let h = 0x811c9dc5;
  for (const ch of String(key)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return (h >>> 7) & 1 ? 1 : -1;
}

module.exports = { MIN, barAt, priceAt, optTrade, parseName, atmContract, optLeg, labelCounts, rndDir };
