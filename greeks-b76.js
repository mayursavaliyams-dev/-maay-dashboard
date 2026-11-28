'use strict';
/**
 * greeks-b76.js — end-of-day implied volatility and Greeks for NSE options, Black-76 on the option's own forward.
 * Port of tej-bazaar pipeline/fo_greeks.py (MIT, github tejhq/tej-bazaar), 26-11-2026 owner "badhu kaam chalu karo".
 * RESEARCH ONLY: the bot's live greeks are NOT replaced by this file.
 *
 *   forward  = same-expiry future close when it traded (contracts > 0, close > 0), else its settle price;
 *              no future → put-call parity at the strike where call and put closes are nearest: K + (C − P)·e^(rT)
 *   T        = calendar days date→expiry / 365; expiry-day rows (T = 0) and untraded rows are skipped
 *   r        = RBI policy repo rate in force that day (REPO_RATES, effective date → %)
 *   IV       = bisection on Black-76 inside [0.005, 5]; null outside the no-arbitrage bounds (never invented)
 *   delta/gamma w.r.t. the forward, theta per calendar day, vega per 1 vol point
 */

const IV_LOW = 0.005, IV_HIGH = 5.0;
const REPO_RATES = [
  ['2009-04-21', 4.75], ['2010-03-19', 5.00], ['2010-04-20', 5.25], ['2010-07-02', 5.50], ['2010-07-27', 5.75], ['2010-09-16', 6.00],
  ['2010-11-02', 6.25], ['2011-01-25', 6.50], ['2011-03-17', 6.75], ['2011-05-03', 7.25], ['2011-06-16', 7.50], ['2011-07-26', 8.00],
  ['2011-09-16', 8.25], ['2011-10-25', 8.50], ['2012-04-17', 8.00], ['2013-01-29', 7.75], ['2013-03-19', 7.50], ['2013-05-03', 7.25],
  ['2013-09-20', 7.50], ['2013-10-29', 7.75], ['2014-01-28', 8.00], ['2015-01-15', 7.75], ['2015-03-04', 7.50], ['2015-06-02', 7.25],
  ['2015-09-29', 6.75], ['2016-04-05', 6.50], ['2016-10-04', 6.25], ['2017-08-02', 6.00], ['2018-06-06', 6.25], ['2018-08-01', 6.50],
  ['2019-02-07', 6.25], ['2019-04-04', 6.00], ['2019-06-06', 5.75], ['2019-08-07', 5.40], ['2019-10-04', 5.15], ['2020-03-27', 4.40],
  ['2020-05-22', 4.00], ['2022-05-04', 4.40], ['2022-06-08', 4.90], ['2022-08-05', 5.40], ['2022-09-30', 5.90], ['2022-12-07', 6.25],
  ['2023-02-08', 6.50], ['2025-02-07', 6.25], ['2025-04-09', 6.00], ['2025-06-06', 5.50], ['2025-12-05', 5.25],
];

/** repo rate (decimal) in force on ISO day `d`; null before the table starts */
function repoRate(d) {
  let r = null;
  for (const [from, pct] of REPO_RATES) { if (from <= d) r = pct / 100; else break; }
  return r;
}

function npdf(x) { return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI); }
/* Abramowitz & Stegun 26.2.17, |error| < 7.5e-8 — the same approximation as the source */
function ncdf(x) {
  const a = Math.abs(x), t = 1 / (1 + 0.2316419 * a);
  const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = npdf(a) * poly;
  return x >= 0 ? 1 - tail : tail;
}

function black76(f, k, t, r, sigma, isCall) {
  const sq = sigma * Math.sqrt(t);
  const d1 = (Math.log(f / k) + 0.5 * sq * sq) / sq, d2 = d1 - sq, df = Math.exp(-r * t);
  return isCall ? df * (f * ncdf(d1) - k * ncdf(d2)) : df * (k * ncdf(-d2) - f * ncdf(-d1));
}

function impliedVol(price, f, k, t, r, isCall, iters = 80) {
  if (!(price > 0) || !(f > 0) || !(k > 0) || !(t > 0)) return null;
  let lo = IV_LOW, hi = IV_HIGH;
  if (!(price > black76(f, k, t, r, lo, isCall) && price < black76(f, k, t, r, hi, isCall))) return null;
  for (let i = 0; i < iters; i++) {
    const mid = 0.5 * (lo + hi);
    if (black76(f, k, t, r, mid, isCall) > price) hi = mid; else lo = mid;
  }
  return 0.5 * (lo + hi);
}

function greeks(f, k, t, r, sigma, isCall) {
  const sqt = Math.sqrt(t);
  const d1 = (Math.log(f / k) + 0.5 * sigma * sigma * t) / (sigma * sqt);
  const df = Math.exp(-r * t), pdf = npdf(d1), price = black76(f, k, t, r, sigma, isCall);
  return {
    delta: isCall ? df * ncdf(d1) : -df * ncdf(-d1),
    gamma: df * pdf / (f * sigma * sqt),
    vega: f * df * pdf * sqt / 100,
    theta: (r * price - f * df * pdf * sigma / (2 * sqt)) / 365,
  };
}

const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);

/**
 * rows: [{date, instrument ('OPTSTK'|'OPTIDX'|'FUTSTK'|'FUTIDX'), symbol, expiry, strike, optionType ('CE'|'PE'|'CA'|'PA'),
 *         close, settle, contracts}] — one day or many. Returns one row per TRADED option with forward, source, iv and greeks.
 */
function computeGreeks(rows) {
  const isOpt = (x) => x.instrument === 'OPTIDX' || x.instrument === 'OPTSTK';
  const ot = (x) => (x.optionType === 'CA' ? 'CE' : x.optionType === 'PA' ? 'PE' : x.optionType);
  const key = (x) => `${x.date}|${x.symbol}|${x.expiry}`;
  const fut = new Map();
  for (const x of rows) {
    if (x.instrument !== 'FUTIDX' && x.instrument !== 'FUTSTK') continue;
    const v = x.contracts > 0 && x.close > 0 ? x.close : x.settle;
    if (v > 0 && !fut.has(key(x))) fut.set(key(x), v);
  }
  const opt = rows.filter((x) => isOpt(x) && x.contracts > 0 && x.close > 0 && x.strike > 0 && x.expiry > x.date);
  /* parity: per date/symbol/expiry the strike with both CE and PE traded and the smallest |C − P| */
  const pair = new Map();
  for (const x of opt) {
    const k = key(x) + '|' + x.strike; const p = pair.get(k) || {};
    if (ot(x) === 'CE' && p.c === undefined) p.c = x.close;
    if (ot(x) === 'PE' && p.p === undefined) p.p = x.close;
    p.base = key(x); p.strike = x.strike; p.date = x.date; p.expiry = x.expiry; pair.set(k, p);
  }
  const par = new Map();
  for (const p of pair.values()) {
    if (p.c === undefined || p.p === undefined) continue;
    const gap = Math.abs(p.c - p.p), cur = par.get(p.base);
    if (!cur || gap < cur.gap) par.set(p.base, { gap, strike: p.strike, c: p.c, p: p.p, date: p.date, expiry: p.expiry });
  }
  const out = [];
  for (const x of opt) {
    const r = repoRate(x.date); if (r == null) continue;
    let forward = fut.get(key(x)) || null, source = forward ? 'future' : null;
    if (!forward) {
      const q = par.get(key(x));
      if (q) { const t0 = daysBetween(q.date, q.expiry) / 365; forward = q.strike + (q.c - q.p) * Math.exp(r * t0); source = 'parity'; }
    }
    if (!(forward > 0)) continue;
    const days = daysBetween(x.date, x.expiry), t = days / 365, call = ot(x) === 'CE';
    const iv = impliedVol(x.close, forward, x.strike, t, r, call);
    const g = iv == null ? { delta: null, gamma: null, theta: null, vega: null } : greeks(forward, x.strike, t, r, iv, call);
    out.push({ date: x.date, symbol: x.symbol, instrument: x.instrument, expiry: x.expiry, strike: x.strike, optionType: ot(x), close: x.close,
      forward, forwardSource: source, days, rate: r, iv, ...g });
  }
  return out;
}

module.exports = { black76, impliedVol, greeks, computeGreeks, repoRate, ncdf, REPO_RATES, IV_LOW, IV_HIGH };
