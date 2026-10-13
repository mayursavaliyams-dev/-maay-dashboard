#!/usr/bin/env node
/**
 * bt-opening-drive.js — ROUTE B of docs/195 (binding pre-registration): catch the move once it starts.
 *
 *   node --max-old-space-size=8192 bt-opening-drive.js
 *
 * QUESTION  When a stock has already moved >= 1.5% in the first 30 minutes on >= 2x its usual volume, does
 *           riding that direction to the close pay (future-equivalent), and does the ATM option version pay?
 *
 * DATA  bt-data/stock-1min/<SYM>.json.gz = {sym, from, to, fetchedAt, bars}; bars as dhan-history.intraday
 *       returned them: [{ts, day, time, open, high, low, close, volume, oi}], ts = epoch ms (UTC), day/time =
 *       IST strings ('2025-10-07', '09:15:00'); a bar is labelled by its START minute (09:15 bar = 09:15:00-09:15:59).
 *       Verified 2026-10-08: ts 1759808700000 = 2025-10-07 03:45Z = 09:15 IST; prices are NOT adjusted (BSE
 *       2025-10-10 09:15 open 2335 = NSE bhavcopy open). The script checks ts vs day/time on every bar.
 *       MEASURED: from 2026-08-03 Dhan's bars stop at 15:14 (no 15:15+ bars); before that they run to 15:29.
 *       The fetch (bt-fetch-stock-1min.js) may still be adding files: this script uses whatever files exist
 *       and are readable when it runs (unreadable / half-written files are skipped and listed).
 *       bt-data/bhav-stocks/stk-*.csv.gz: the PREVIOUS session's file gives near expiry, strike grid, lot and the
 *       evening ATM IV for B3. No broker calls.
 *
 * SIGNAL at 09:45 (per stock, per session): m = close(09:44 bar)/open(09:15 bar) - 1; |m| >= 1.5% AND
 *   vol(09:15..09:44) >= 2 x median of that window over the prior 20 sessions of the calendar (>= 15 present).
 *   Direction = sign(m). Sensitivity thresholds 1.0% / 2.0% reported, not gated.
 * B1  stock price (future-equivalent), entry = open of the 09:45 bar, stop = opposite end of the 09:15-09:44 range
 *     (bar opens through the stop -> exit at that open; else bar low/high touches it -> exit at the stop), else
 *     exit at 15:15 (see DEVIATIONS 1). Cost 0.10% round trip (0.05 / 0.20 shown).
 * B2  same, no stop.
 * B3  ATM option of the direction (up CE, down PE), near expiry (first expiry >= D), strike nearest the 09:45 entry
 *     price, Black-Scholes along the stock path with the PREVIOUS evening's ATM IV held constant (APPROXIMATION:
 *     no expired-option intraday data exists; IV moves intraday are NOT modelled). Entry 09:45, exit 15:15.
 *     B3s = B3 exited at the B1 stop. Cost 4% of entry premium (2 / 6 shown; 1% descriptive, route D measured ~1%
 *     on top names away from expiry). Expiry day and the session before it are excluded from B3/B3s (route D:
 *     spreads 8-22% there) and reported separately.
 * STATISTICS  covered calendar split first 50% / last 50% by date (train / test). Mean per trade; circular
 *   moving-block bootstrap over the half's sessions (blocks 5, 20; 2000 resamples; seeded) of sum(net)/sum(n);
 *   per-month table; deflated Sharpe (bt-validate.js) on the per-day series with nTrials = every evaluation made.
 *   PASS (test, base cost, 1.5%): mean > 0, both CIs above 0, positive in a MAJORITY OF TEST MONTHS (the data
 *   covers ~12 months, so "years" -> months; months with >= 1 trade), DSR >= 0.95.
 *
 * Writes bt-data/opening-drive-result.json (OD_OUT to override).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const V = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-validate.js');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const MIN_DIR = path.join(ROOT, 'bt-data', 'stock-1min');
const ST_DIR = path.join(ROOT, 'bt-data', 'bhav-stocks');
const OUT = process.env.OD_OUT || path.join(ROOT, 'bt-data', 'opening-drive-result.json');
const BOOT = 2000, SEED = 195, BLOCKS = [5, 20];
const THRESHOLDS = [0.010, 0.015, 0.020], TH_GATE = 0.015;
const VOL_MULT = 2, VOL_LOOKBACK = 20, VOL_MIN_HIST = 15;
const MIN_WIN_BARS = 25;              // of the 30 one-minute bars 09:15..09:44
const CA_LO = 0.8, CA_HI = 1.25;      // overnight open/prevClose outside -> corporate action suspected, volume history reset
const LIQ = 25;                       // contracts for an option leg to count (docs/195 common data rules)
const FUT_COSTS = [0.0005, 0.0010, 0.0020], FUT_BASE = 0.0010;
const OPT_COSTS = [0.01, 0.02, 0.04, 0.06], OPT_BASE = 0.04;
const MUHURAT = ['2015-11-11', '2017-10-19', '2018-11-07', '2021-11-04', '2022-10-24', '2024-11-01', '2025-10-21'];
const R = 0.065;

/* ── copied from bt-greek-buy-12y-stocks.js (unchanged) ── */
const N = (x) => V.normCdf(x);
function bs(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  return type === 'CE' ? S * N(d1) - K * Math.exp(-R * T) * N(d2) : K * Math.exp(-R * T) * N(-d2) - S * N(-d1);
}
function iv(type, S, K, price, T) {
  if (!(price > 0) || !(T > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(0, S - K * Math.exp(-R * T)) : Math.max(0, K * Math.exp(-R * T) - S);
  if (price <= intrinsic + 1e-6 || bs(type, S, K, 5, T) < price) return null;
  let lo = 0.005, hi = 5;
  for (let i = 0; i < 70; i++) { const m = (lo + hi) / 2; if (bs(type, S, K, m, T) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
const T_OF = (exp, day) => (Date.parse(exp + 'T15:30:00+05:30') - Date.parse(day + 'T15:30:00+05:30')) / (365 * 86400e3);
const T_AT = (exp, day, hhmm) => (Date.parse(exp + 'T15:30:00+05:30') - Date.parse(`${day}T${hhmm}:00+05:30`)) / (365 * 86400e3);

/* ── helpers ── */
const num = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (s === '') return null; const x = Number(s); return Number.isFinite(x) ? x : null; };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
function median(a) { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function quantile(sorted, p) { const n = sorted.length; if (!n) return NaN; const h = (n - 1) * p, f = Math.floor(h); return f + 1 < n ? sorted[f] + (h - f) * (sorted[f + 1] - sorted[f]) : sorted[f]; }
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r4 = (x) => (fin(x) ? +x.toFixed(4) : null);
const r3 = (x) => (fin(x) ? +x.toFixed(3) : null);
const pct = (x, d = 2) => (fin(x) ? (x * 100).toFixed(d) + '%' : 'n/a');
const hm = (t) => t.slice(0, 5);                       // '09:15:00' -> '09:15'
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hmOf = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const M915 = mins('09:15'), M944 = mins('09:44'), M945 = mins('09:45'), M1514 = mins('15:14');

/* ── 1-minute files ── */
const unreadable = [];
function loadMinute() {
  const out = [];
  const files = fs.existsSync(MIN_DIR) ? fs.readdirSync(MIN_DIR).filter((f) => f.endsWith('.json.gz')).sort() : [];
  let tsMismatch = 0, barsTotal = 0;
  for (const f of files) {
    let d;
    try { d = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(MIN_DIR, f))).toString()); } catch (e) { unreadable.push(f); continue; }
    if (!d || !Array.isArray(d.bars) || !d.bars.length) { unreadable.push(f); continue; }
    const byDay = new Map();
    for (const b of d.bars) {
      if (!b || !b.day || !b.time || !(b.open > 0) || !(b.close > 0)) continue;
      barsTotal++;
      if (fin(b.ts)) { const ist = new Date(b.ts + 5.5 * 3600e3).toISOString(); if (ist.slice(0, 10) !== b.day || ist.slice(11, 16) !== hm(b.time)) tsMismatch++; }
      let a = byDay.get(b.day); if (!a) { a = []; byDay.set(b.day, a); }
      a.push({ m: mins(b.time), o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume || 0 });
    }
    for (const a of byDay.values()) a.sort((x, y) => x.m - y.m);
    out.push({ sym: d.sym || f.replace(/\.json\.gz$/, ''), file: f, from: d.from, to: d.to, byDay });
  }
  return { stocks: out, tsMismatch, barsTotal };
}

/* ── per stock-session summary of the opening window and the rest of the day ── */
function summarise(bars) {
  const b915 = bars.find((b) => b.m === M915);
  if (!b915) return { st: 'no0915' };
  const win = bars.filter((b) => b.m >= M915 && b.m <= M944);
  const last944 = win.length ? win[win.length - 1] : null;
  if (win.length < MIN_WIN_BARS) return { st: 'thinWindow', winBars: win.length };
  if (!last944 || last944.m < mins('09:40')) return { st: 'no0944' };
  const entryBar = bars.find((b) => b.m >= M945 && b.m <= mins('09:49'));
  if (!entryBar) return { st: 'noEntryBar' };
  const exitBar = bars.filter((b) => b.m <= M1514 && b.m >= mins('15:10')).pop();
  if (!exitBar) return { st: 'noExitBar' };
  let vol = 0, hi = -Infinity, lo = Infinity;
  for (const b of win) { vol += b.v; if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
  const o = b915.o, m = last944.c / o - 1;
  /* first minute whose close is beyond each threshold (time of the move) */
  const firstCross = {};
  for (const th of THRESHOLDS) { const x = win.find((b) => Math.abs(b.c / o - 1) >= th && Math.sign(b.c / o - 1) === Math.sign(m)); firstCross[th] = x ? x.m : null; }
  const path = bars.filter((b) => b.m >= entryBar.m && b.m <= exitBar.m);
  return { st: 'ok', o, c944: last944.c, m944: last944.m, m, vol, hi, lo, firstCross, entry: entryBar.o, entryM: entryBar.m, exit: exitBar.c, exitM: exitBar.m + 1, path,
    fallback: (last944.m !== M944 ? 1 : 0) | (entryBar.m !== M945 ? 2 : 0) | (exitBar.m !== M1514 ? 4 : 0), dayClose: bars[bars.length - 1].c };
}

/* B1 stop walk: stop at the opposite end of the opening range */
function stopWalk(s, dir) {
  const stop = dir > 0 ? s.lo : s.hi;
  for (const b of s.path) {
    if (dir > 0) {
      if (b.o <= stop) return { px: b.o, m: b.m, hit: true, gap: true };
      if (b.l <= stop) return { px: stop, m: b.m + 1, hit: true, gap: false };
    } else {
      if (b.o >= stop) return { px: b.o, m: b.m, hit: true, gap: true };
      if (b.h >= stop) return { px: stop, m: b.m + 1, hit: true, gap: false };
    }
  }
  return { px: s.exit, m: s.exitM, hit: false, gap: false };
}

/* ── bhav-stocks (previous evening) ── */
const stkCache = new Map();
function loadStk(day) {
  if (stkCache.has(day)) return stkCache.get(day);
  const f = path.join(ST_DIR, `stk-${day.replace(/-/g, '')}.csv.gz`);
  let by = null;
  if (fs.existsSync(f)) {
    try {
      const lines = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n');
      const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
      by = new Map();
      for (let i = 1; i < lines.length; i++) {
        const L = lines[i].trim(); if (!L) continue;
        const c = L.split(','); const t = c[ix.type]; if (t !== 'CE' && t !== 'PE') continue;
        const sym = c[ix.sym]; let a = by.get(sym); if (!a) { a = []; by.set(sym, a); }
        a.push({ exp: c[ix.expiry], k: num(c[ix.strike]), type: t, close: num(c[ix.close]), vol: num(c[ix.vol]), under: num(c[ix.under]), src: c[ix.underSrc], lot: ix.lot !== undefined ? num(c[ix.lot]) : null });
      }
    } catch (e) { unreadable.push(path.basename(f)); by = null; }
  }
  stkCache.set(day, by);
  return by;
}
/* Dhan 1-min is back-adjusted for LATER splits/bonuses, bhav is raw (S3 2273c36a): a raw strike grid on an adjusted price
   picks a wrong strike. r = 09:15 open (Dhan) / previous-evening bhav spot; outside [CA_LO, CA_HI] or not a number = mismatch. */
function basisOf(open, eveSpot) { const r = open / eveSpot; return { r, mismatch: !(r >= CA_LO && r <= CA_HI) }; }
/* near expiry (first >= D), strike grid, lot and evening ATM IV from the session before D */
function optionContext(rows, prevDay, D) {
  if (!rows || !rows.length) return { st: 'noOptionRows' };
  let near = null; for (const r of rows) if (r.exp >= D && (near === null || r.exp < near)) near = r.exp;
  if (!near) return { st: 'noNearExpiry' };
  const nr = rows.filter((r) => r.exp === near && r.k !== null);
  const S0 = rows.find((r) => r.under > 0); if (!S0) return { st: 'noUnderlying' };
  const S = S0.under;
  if (S0.src === 'future') return { st: 'underIsFuture' };   // not expected after 2024-07; refuse rather than mix models
  const strikes = [...new Set(nr.map((r) => r.k))].sort((a, b) => a - b);
  if (!strikes.length) return { st: 'noStrikes' };
  let atm = strikes[0]; for (const k of strikes) if (Math.abs(k - S) < Math.abs(atm - S)) atm = k;
  const T = T_OF(near, prevDay);
  const ivs = [];
  for (const type of ['CE', 'PE']) {
    const L = nr.find((r) => r.k === atm && r.type === type);
    if (!L || !(L.vol >= LIQ) || !(L.close > 0)) continue;
    const s = iv(type, S, atm, L.close, T); if (s !== null) ivs.push(s);
  }
  if (!ivs.length) return { st: 'noLiquidAtmIv', exp: near };
  return { st: 'ok', exp: near, strikes, sigma: mean(ivs), ivLegs: ivs.length, lot: (nr.find((r) => r.lot > 0) || {}).lot || null, eveSpot: S };
}

/* ═════════════════════════════ main ═════════════════════════════ */
function main() {
  const t0 = Date.now();
  const { stocks, tsMismatch, barsTotal } = loadMinute();
  if (!stocks.length) { console.log('no readable files in bt-data/stock-1min'); process.exit(1); }

  /* calendar = sessions with a 09:15 bar in any file, minus Muhurat */
  const daySet = new Set();
  for (const s of stocks) for (const [d, a] of s.byDay) if (a.some((b) => b.m === M915) && !MUHURAT.includes(d)) daySet.add(d);
  const days = [...daySet].sort(), D = days.length, di = new Map(days.map((d, i) => [d, i]));
  const half = Math.floor(D / 2), SPLIT = days[half];      // train = days[0..half-1], test = days[half..]
  const bhavDays = fs.readdirSync(ST_DIR).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort().map((f) => `${f.slice(4, 8)}-${f.slice(8, 10)}-${f.slice(10, 12)}`);
  const prevBhav = (d) => { let lo = 0, hi = bhavDays.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (bhavDays[m] < d) { ans = bhavDays[m]; lo = m + 1; } else hi = m - 1; } return ans; };
  const nextSession = (d) => { const j = bhavDays.indexOf(d); if (j >= 0 && j + 1 < bhavDays.length) return bhavDays[j + 1]; const k = di.get(d); if (k !== undefined && k + 1 < D) return days[k + 1];
    const x = new Date(d + 'T00:00:00Z'); do { x.setUTCDate(x.getUTCDate() + 1); } while (x.getUTCDay() === 0 || x.getUTCDay() === 6); return x.toISOString().slice(0, 10); };

  const cnt = { stockFiles: stocks.length, stockSessions: 0, no0915: 0, thinWindow: 0, no0944: 0, noEntryBar: 0, noExitBar: 0, fallback0944: 0, fallbackEntry: 0, fallbackExit: 0,
    noVolHistory: 0, evaluable: 0, caResets: [], b3Drop: {} };
  const signals = [];                                   // one per stock-session with |m| >= min threshold and vol ok
  for (const s of stocks) {
    const volHist = new Map();                          // day index -> window volume
    let prevClose = null, caFrom = -1;
    const sDays = [...s.byDay.keys()].filter((d) => di.has(d)).sort();
    for (const d of sDays) {
      const i = di.get(d), bars = s.byDay.get(d);
      cnt.stockSessions++;
      if (prevClose && bars[0] && bars[0].m === M915) {
        const ratio = bars[0].o / prevClose;
        if (ratio < CA_LO || ratio > CA_HI) { caFrom = i; cnt.caResets.push({ sym: s.sym, day: d, ratio: r4(ratio) }); }
      }
      prevClose = bars[bars.length - 1].c;
      const x = summarise(bars);
      if (x.st !== 'ok') { cnt[x.st]++; continue; }
      if (x.fallback & 1) cnt.fallback0944++; if (x.fallback & 2) cnt.fallbackEntry++; if (x.fallback & 4) cnt.fallbackExit++;
      const hist = []; for (let j = Math.max(i - VOL_LOOKBACK, caFrom); j < i; j++) if (volHist.has(j)) hist.push(volHist.get(j));
      volHist.set(i, x.vol);
      if (hist.length < VOL_MIN_HIST) { cnt.noVolHistory++; continue; }
      cnt.evaluable++;
      const volRatio = x.vol / median(hist);
      if (!(volRatio >= VOL_MULT) || !(Math.abs(x.m) >= THRESHOLDS[0])) continue;
      signals.push({ sym: s.sym, day: d, i, ...x, volRatio, dir: x.m > 0 ? 1 : -1 });
    }
  }

  /* trades: B1, B2, B3, B3s per signal */
  for (const g of signals) {
    const dir = g.dir;
    const st = stopWalk(g, dir);
    g.b2 = dir * (g.exit / g.entry - 1);
    g.b1 = dir * (st.px / g.entry - 1);
    g.stop = { hit: st.hit, gap: st.gap, m: st.m, level: dir > 0 ? g.lo : g.hi };
    const pd = prevBhav(g.day);
    const ctx = pd ? optionContext((loadStk(pd) || new Map()).get(g.sym), pd, g.day) : { st: 'noPrevBhav' };
    if (ctx.st !== 'ok') { g.opt = { st: ctx.st }; cnt.b3Drop[ctx.st] = (cnt.b3Drop[ctx.st] || 0) + 1; continue; }
    const basis = basisOf(g.o, ctx.eveSpot);
    if (basis.mismatch) { g.opt = { st: 'priceBasisMismatch', basis: r4(basis.r) }; cnt.b3Drop.priceBasisMismatch = (cnt.b3Drop.priceBasisMismatch || 0) + 1; (cnt.basisMismatch = cnt.basisMismatch || []).push({ sym: g.sym, day: g.day, basis: r4(basis.r) }); continue; }
    const type = dir > 0 ? 'CE' : 'PE';
    let K = ctx.strikes[0]; for (const k of ctx.strikes) if (Math.abs(k - g.entry) < Math.abs(K - g.entry)) K = k;
    const T1 = T_AT(ctx.exp, g.day, hmOf(g.entryM)), T2 = T_AT(ctx.exp, g.day, hmOf(g.exitM)), T3 = T_AT(ctx.exp, g.day, hmOf(st.m));
    const v1 = bs(type, g.entry, K, ctx.sigma, T1), v2 = bs(type, g.exit, K, ctx.sigma, Math.max(T2, 1e-7)), v3 = bs(type, st.px, K, ctx.sigma, Math.max(T3, 1e-7));
    if (!(v1 > 0.05)) { g.opt = { st: 'premiumTooSmall' }; cnt.b3Drop.premiumTooSmall = (cnt.b3Drop.premiumTooSmall || 0) + 1; continue; }
    const expAdj = g.day === ctx.exp ? 'expiryDay' : nextSession(g.day) === ctx.exp ? 'dayBefore' : null;
    g.opt = { st: 'ok', type, K, exp: ctx.exp, sigma: ctx.sigma, dte: T1 * 365, entry: v1, exit: v2, exitStop: v3, lot: ctx.lot, expAdj };
    g.b3 = v2 / v1 - 1; g.b3s = v3 / v1 - 1;
  }

  /* ── evaluation plan (every evaluation counts as a trial) ── */
  const VAR = [
    { id: 'B1', name: 'stock (future-equivalent), stop at opposite end of 09:15-09:44 range, else 15:15', kind: 'fut', key: 'b1', costs: FUT_COSTS, base: FUT_BASE },
    { id: 'B2', name: 'stock (future-equivalent), no stop, 09:45 -> 15:15', kind: 'fut', key: 'b2', costs: FUT_COSTS, base: FUT_BASE },
    { id: 'B3', name: 'ATM option of the direction, BS with previous-evening IV held constant (APPROX), 09:45 -> 15:15, excl. expiry day & day before', kind: 'opt', key: 'b3', costs: OPT_COSTS, base: OPT_BASE },
    { id: 'B3s', name: 'B3 exited at the B1 stop (APPROX)', kind: 'opt', key: 'b3s', costs: OPT_COSTS, base: OPT_BASE },
  ];
  const tradesOf = (v, th, filt = null) => signals.filter((g) => Math.abs(g.m) >= th && (v.kind === 'fut' || (g.opt && g.opt.st === 'ok' && (filt === 'expAdj' ? g.opt.expAdj : !g.opt.expAdj))) && fin(g[v.key]))
    .map((g) => ({ i: g.i, g: g[v.key], s: g }));
  const bucketOf = (g, th) => { const m = g.firstCross[th]; return m === null ? null : m < mins('09:25') ? 'early 09:15-09:24' : m < mins('09:35') ? 'mid 09:25-09:34' : 'late 09:35-09:44'; };
  const CUTS = [['up', (g) => g.dir > 0], ['down', (g) => g.dir < 0], ...['early 09:15-09:24', 'mid 09:25-09:34', 'late 09:35-09:44'].map((b) => [`move first crossed ${b}`, (g) => bucketOf(g, TH_GATE) === b])];
  const plan = [];
  for (const th of THRESHOLDS) for (const v of VAR) for (const c of v.costs) plan.push({ th, v, cost: c, cut: null });
  for (const v of VAR) for (const [cn] of CUTS) plan.push({ th: TH_GATE, v, cost: v.base, cut: cn });
  for (const v of VAR.filter((x) => x.kind === 'opt')) plan.push({ th: TH_GATE, v, cost: v.base, cut: 'expiry day + day before (excluded from B3)' });
  const nTrials = plan.length;

  /* bootstrap weights per half */
  const periods = { train: days.slice(0, half).map((d) => di.get(d)), test: days.slice(half).map((d) => di.get(d)) };
  const rng = mulberry32(SEED), WB = {}, pos = new Int32Array(D).fill(-1);
  for (const p of ['train', 'test']) {
    periods[p].forEach((d, k) => { pos[d] = k; });
    const nD = periods[p].length; WB[p] = {};
    for (const Lb of BLOCKS) {
      WB[p][Lb] = [];
      for (let b = 0; b < BOOT; b++) { const w = new Uint16Array(nD); let c = 0; while (c < nD) { const s0 = Math.floor(rng() * nD); for (let k = 0; k < Lb && c < nD; k++, c++) w[(s0 + k) % nD]++; } WB[p][Lb].push(w); }
    }
  }
  function stats(trades, p, cost) {
    const T = trades.filter((t) => (p === 'train' ? days[t.i] < SPLIT : days[t.i] >= SPLIT));
    if (!T.length) return { n: 0 };
    const nets = T.map((t) => t.g - cost), win = nets.filter((x) => x > 0), loss = nets.filter((x) => x <= 0);
    const nD = periods[p].length, sumD = new Float64Array(nD), nDay = new Float64Array(nD);
    for (const t of T) { const k = pos[t.i]; sumD[k] += t.g - cost; nDay[k]++; }
    const out = { n: T.length, stocks: new Set(T.map((t) => t.s.sym)).size, mean: mean(nets), median: median(nets), grossMean: mean(T.map((t) => t.g)),
      hitRate: win.length / nets.length, avgWinner: win.length ? mean(win) : null, avgLoser: loss.length ? mean(loss) : null,
      stopHitRate: T.filter((t) => t.s.stop.hit).length / T.length };
    const series = []; for (let k = 0; k < nD; k++) if (nDay[k]) series.push(sumD[k] / nDay[k]);
    out.days = series.length;
    out.ci95 = {};
    for (const Lb of BLOCKS) {
      const res = [];
      for (let b = 0; b < BOOT; b++) { const w = WB[p][Lb][b]; let s = 0, n = 0; for (let k = 0; k < nD; k++) { const ww = w[k]; if (ww && nDay[k]) { s += ww * sumD[k]; n += ww * nDay[k]; } } if (n) res.push(s / n); }
      const srt = Float64Array.from(res).sort();
      out.ci95[Lb] = [quantile(srt, 0.025), quantile(srt, 0.975)];
    }
    const dsr = series.length >= 4 ? V.deflatedSharpe(series, nTrials) : null;
    out.dsr = dsr && dsr.dsr !== undefined ? { dsr: dsr.dsr, sr: dsr.sr, srBenchmark: dsr.srBenchmark, n: dsr.n, nTrials } : null;
    const by = {};
    for (const t of T) { const mo = days[t.i].slice(0, 7); (by[mo] = by[mo] || []).push(t.g - cost); }
    out.byMonth = Object.fromEntries(Object.keys(by).sort().map((mo) => [mo, { n: by[mo].length, mean: r4(mean(by[mo])), win: r3(by[mo].filter((x) => x > 0).length / by[mo].length) }]));
    const ms = Object.values(out.byMonth); out.monthsPositive = ms.filter((m) => m.mean > 0).length; out.months = ms.length;
    return out;
  }
  const verdict = (o) => {
    if (!o || !o.n) return { pass: false, why: ['no test trades'] };
    const why = [];
    if (!(o.mean > 0)) why.push('mean <= 0');
    for (const Lb of BLOCKS) if (!(o.ci95[Lb][0] > 0)) why.push(`b${Lb} CI lower <= 0`);
    if (!(o.monthsPositive > o.months / 2)) why.push(`positive months ${o.monthsPositive}/${o.months} not a majority`);
    if (!(o.dsr && o.dsr.dsr >= 0.95)) why.push(`DSR ${o.dsr ? o.dsr.dsr : 'n/a'} < 0.95`);
    return { pass: why.length === 0, why };
  };
  const slim = (o) => (o && o.n ? { ...o, mean: r4(o.mean), median: r4(o.median), grossMean: r4(o.grossMean), hitRate: r3(o.hitRate), avgWinner: r4(o.avgWinner), avgLoser: r4(o.avgLoser),
    stopHitRate: r3(o.stopHitRate), ci95: Object.fromEntries(Object.entries(o.ci95).map(([k, v]) => [k, v.map(r4)])) } : o);

  const evals = [];
  for (const e of plan) {
    let T;
    if (e.cut && e.cut.startsWith('expiry day')) T = tradesOf(e.v, e.th, 'expAdj');
    else { T = tradesOf(e.v, e.th); if (e.cut) { const f = CUTS.find((c) => c[0] === e.cut)[1]; T = T.filter((t) => f(t.s)); } }
    evals.push({ id: e.v.id, th: e.th, cost: e.cost, cut: e.cut, train: slim(stats(T, 'train', e.cost)), test: slim(stats(T, 'test', e.cost)) });
  }

  /* gated lines: threshold 1.5%, base cost, no cut */
  const gated = VAR.map((v) => { const e = evals.find((x) => x.id === v.id && x.th === TH_GATE && x.cost === v.base && !x.cut); return { id: v.id, name: v.name, cost: v.base, test: e.test, train: e.train, verdict: verdict(e.test) }; });

  /* descriptive extras */
  const sig15 = signals.filter((g) => Math.abs(g.m) >= TH_GATE);
  const stopHours = {}; for (const g of sig15) if (g.stop.hit) { const h = hmOf(g.stop.m).slice(0, 2) + ':00'; stopHours[h] = (stopHours[h] || 0) + 1; }
  const optOk = sig15.filter((g) => g.opt && g.opt.st === 'ok');
  const descriptive = {
    signalsByThreshold: Object.fromEntries(THRESHOLDS.map((th) => [th, signals.filter((g) => Math.abs(g.m) >= th).length])),
    at15: { n: sig15.length, up: sig15.filter((g) => g.dir > 0).length, down: sig15.filter((g) => g.dir < 0).length,
      stopHit: sig15.filter((g) => g.stop.hit).length, stopGapThrough: sig15.filter((g) => g.stop.gap).length, stopHitByHour: stopHours,
      medianVolRatio: r3(median(sig15.map((g) => g.volRatio))), medianAbsMove: r4(median(sig15.map((g) => Math.abs(g.m)))),
      medianOpeningRangePct: r4(median(sig15.map((g) => (g.hi - g.lo) / g.o))),
      b3: { priced: optOk.length, expiryAdjacent: optOk.filter((g) => g.opt.expAdj).length, medianIv: r3(median(optOk.map((g) => g.opt.sigma))), medianDte: r3(median(optOk.map((g) => g.opt.dte))),
        medianPremiumPctOfSpot: r4(median(optOk.map((g) => g.opt.entry / g.entry))), medianPremiumPerLotRs: r3(median(optOk.filter((g) => g.opt.lot).map((g) => g.opt.entry * g.opt.lot))),
        drops: cnt.b3Drop } },
  };

  const DEVIATIONS = [
    'EXIT TIME: Dhan 1-minute stock bars stop at the 15:14 bar from 2026-08-03 (measured; no 15:15 bar exists in most of the test half), so "15:15" = the CLOSE OF THE 15:14 BAR (price at 15:15:00) on EVERY day, not the 15:15 bar close, to keep one definition across both halves.',
    'MISSING BARS: signal needs the 09:15 bar and >= 25 of the 30 window bars; the "09:44 close" falls back to the last bar 09:40-09:44, the entry to the first bar 09:45-09:49, the exit to the last bar 15:10-15:14 (counts in counts.fallback*).',
    'CORPORATE ACTIONS: prices are unadjusted; returns are intraday (one session) so price CAs do not touch P&L, but a split would fake a 2x volume. Rule: overnight open(09:15)/previous last close outside [0.80, 1.25] resets the stock\'s volume history (needs 15 new sessions); every reset is listed (counts.caResets). bt-premove.js CA logic was not needed.',
    'SPLIT: first 50% / last 50% of the COVERED calendar (sessions with a 09:15 bar in any file, Muhurat removed); the first ~15-20 sessions of train are volume-history warm-up and produce no signal.',
    'PASS "majority of test years" -> majority of TEST MONTHS with >= 1 trade (strictly more than half), because the data covers ~12 months.',
    'FUTURE-EQUIVALENT = the stock price itself (no basis, no carry, no futures-roll); the 0.10% cost stands in for futures costs.',
    'B3 is a MODEL, not a price: Black-Scholes (R 6.5%, calendar-time T to 15:30 of expiry) on the stock path with the previous evening\'s ATM IV (mean of the ATM CE/PE IVs that traded >= 25 contracts at the previous bhav close, near expiry, spot = bhav "under") held constant; intraday IV changes (often a drop after a big opening move, or a rise on panic) are NOT modelled; strike grid and lot from the previous evening\'s file; near expiry = first expiry >= D. LIKELY OPTIMISTIC: by 09:45 a stock that moved >= 1.5% on 2x volume usually trades at a HIGHER IV than the evening before, so the real entry premium is dearer than modelled, and the realised-vs-implied gamma gain on a big day is credited at the stale (lower) IV. Calendar-time T charges only ~5.5/24 of a day\'s theta for the session.',
    'B3 excludes the expiry day and the session before it (route D spreads 8-22%); those trades are reported separately (counted as trials).',
    'STOP FILL: a bar that OPENS through the stop exits at its open; otherwise a touch exits exactly at the stop (no slippage beyond the cost assumption); B3s values the option at the stop price at the end of that minute.',
    'TIME OF THE MOVE = the first minute in 09:15-09:44 whose close is beyond the threshold in the signal direction (early / mid / late buckets).',
    'nTrials counts every evaluation: 3 thresholds x (B1, B2 x 3 fut costs + B3, B3s x 4 opt costs incl. the 1% descriptive) + 4 variants x 5 descriptive cuts at base cost + 2 expiry-adjacent lines.',
    `PRICE BASIS (added 2026-10-13, S1 T197): Dhan stock 1-min is back-adjusted for LATER splits/bonuses while bhav-stocks (strike grid, evening spot, IV) is raw (S3 2273c36a). B3/B3s trades whose 09:15 open / previous-evening bhav spot is outside [${CA_LO}, ${CA_HI}] are dropped as priceBasisMismatch (listed in counts.basisMismatch); never rebased. B1/B2 are one-session returns and unaffected.`,
  ];

  const result = { generatedAt: new Date().toISOString(), script: 'bt-opening-drive.js', preregistration: 'docs/195 route B',
    data: { files: stocks.length, symbols: stocks.map((s) => s.sym), unreadable, barsTotal, tsMismatch, calendar: { first: days[0], last: days[D - 1], sessions: D, split: SPLIT, trainSessions: half, testSessions: D - half },
      partial: stocks.length < 100 },
    counts: cnt, nTrials, gated, routeVerdict: gated.some((x) => x.verdict.pass) ? 'PASS (at least one gated line) -> independent review (step 8)' : 'FAIL', descriptive, evaluations: evals, DEVIATIONS,
    trades: signals.map((g) => ({ sym: g.sym, day: g.day, half: g.day < SPLIT ? 'train' : 'test', dir: g.dir, move: r4(g.m), volRatio: r3(g.volRatio), o915: g.o, c944: g.c944, rangeLo: g.lo, rangeHi: g.hi,
      entry: g.entry, exit: g.exit, b1: r4(g.b1), b2: r4(g.b2), stopHit: g.stop.hit, stopGap: g.stop.gap, stopAt: g.stop.hit ? hmOf(g.stop.m) : null,
      opt: g.opt && g.opt.st === 'ok' ? { type: g.opt.type, K: g.opt.K, exp: g.opt.exp, iv: r4(g.opt.sigma), entry: r3(g.opt.entry), exit: r3(g.opt.exit), exitStop: r3(g.opt.exitStop), expAdj: g.opt.expAdj, b3: r4(g.b3), b3s: r4(g.b3s) } : { st: g.opt ? g.opt.st : null } })) };
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1));

  /* ── console ── */
  console.log(`bt-opening-drive.js (docs/195 route B)  files ${stocks.length}${stocks.length < 100 ? ' — PARTIAL DATA' : ''}  unreadable ${unreadable.length}  ts/day-time mismatches ${tsMismatch}/${barsTotal}`);
  console.log(`calendar ${days[0]}..${days[D - 1]} (${D} sessions)  train < ${SPLIT} <= test   evaluable stock-sessions ${cnt.evaluable}/${cnt.stockSessions}  CA resets ${cnt.caResets.length}  nTrials ${nTrials}`);
  console.log(`signals: ${Object.entries(descriptive.signalsByThreshold).map(([k, v]) => `${(k * 100).toFixed(1)}%: ${v}`).join('  ')}   at 1.5%: up ${descriptive.at15.up} down ${descriptive.at15.down}, stop hit ${descriptive.at15.stopHit} (${pct(descriptive.at15.stopHit / (descriptive.at15.n || 1), 0)})`);
  console.log(`B3 priced ${descriptive.at15.b3.priced} (expiry-adjacent ${descriptive.at15.b3.expiryAdjacent}), median IV ${descriptive.at15.b3.medianIv}, DTE ${descriptive.at15.b3.medianDte}, drops ${JSON.stringify(cnt.b3Drop)}`);
  const fmt = (o) => (o && o.n ? `n ${o.n} mean ${pct(o.mean)} (gross ${pct(o.grossMean)}) hit ${pct(o.hitRate, 0)} W ${pct(o.avgWinner)} L ${pct(o.avgLoser)} b5 [${pct(o.ci95[5][0])},${pct(o.ci95[5][1])}] b20 [${pct(o.ci95[20][0])},${pct(o.ci95[20][1])}] DSR ${o.dsr ? o.dsr.dsr : 'n/a'} mo+ ${o.monthsPositive}/${o.months}` : 'n 0');
  console.log('\nGATED (threshold 1.5%, base cost):');
  for (const gl of gated) console.log(`  ${gl.id.padEnd(4)} TEST ${fmt(gl.test)}\n       train ${fmt(gl.train)}\n       -> ${gl.verdict.pass ? 'PASS' : 'FAIL'}${gl.verdict.why.length ? ' (' + gl.verdict.why.join('; ') + ')' : ''}`);
  console.log('\nall costs / thresholds (test mean net | train mean net | n test):');
  for (const th of THRESHOLDS) for (const v of VAR) console.log(`  ${(th * 100).toFixed(1)}% ${v.id.padEnd(4)} ` + v.costs.map((c) => { const e = evals.find((x) => x.id === v.id && x.th === th && x.cost === c && !x.cut); return `${(c * 100).toFixed(2)}%: ${pct(e.test.mean)} | ${pct(e.train.mean)} | ${e.test.n || 0}`; }).join('   '));
  console.log('\ndescriptive cuts at 1.5%, base cost (test mean | train mean | n test):');
  for (const e of evals.filter((x) => x.cut)) console.log(`  ${e.id.padEnd(4)} ${e.cut.padEnd(44)} ${pct(e.test.mean)} | ${pct(e.train.mean)} | ${e.test.n || 0}`);
  console.log(`\nROUTE B: ${result.routeVerdict}`);
  console.log('\nDEVIATIONS:'); DEVIATIONS.forEach((d, k) => console.log(`  ${k + 1}. ${d}`));
  console.log(`\nwrote ${OUT}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

if (require.main === module) main();
module.exports = { basisOf, CA_LO, CA_HI };
