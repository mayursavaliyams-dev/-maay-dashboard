#!/usr/bin/env node
/**
 * bt-ema-scanner-12m.js — T1 of docs/208 (binding pre-registration; common rules docs/195).
 *
 *   node --max-old-space-size=6144 bt-ema-scanner-12m.js            full run
 *   EMA12_LIMIT=3 node bt-ema-scanner-12m.js                          first 3 stocks only (smoke test)
 *
 * QUESTION  The EMA 9/21 scanner v0.5 (ema-scanner/, closed candles, §9 gates) on 12 months of 1-minute bars of 100
 *           liquid F&O stocks: do its ELIGIBLE cards make money in the card's direction, on the stock
 *           (futures-equivalent) and on the ATM option (Black-Scholes model)?
 *
 * WHAT IT DRIVES — the scanner's OWN code, never a re-implementation (the approach of tools/no-repaint-verify.js):
 *   ema-scanner/config.js      config/ema-scanner.json with the option-system layer applied (applyOptionSystem, as
 *                              load() does), then ivoi.enabled = false (no intraday IV/OI history exists) → validate()
 *   ema-scanner/candles.js     CandleBuilder: per decision day D, a FRESH builder fed Dhan 1-minute rows from
 *                              D − warmupPlan.intradayCalendarDays .. D (what warmOne() asks for each morning), with
 *                              its own trim / archive (maxBars1mPerSymbol, maxBarsPerTf); build(), finality(), orb()
 *   ema-scanner/indicators.js  computeAll on the timeframe's closed bars (causal; verified batch == event in docs/199)
 *   ema-scanner/signals.js     crossAt, trendContext, dailyContext and ONE SignalEngine per symbol kept across days
 *                              (cooldown / whipsaw / day cap continue as in the live engine, which persists its state)
 *   The loop is index.js replayStock()/evalBar() (the production last-session replay): every closed bar of D that
 *   ends at or before 15:15, FINAL and without a DATA GAP, that is a cross → engine.onBars(...) with nowMs =
 *   bar end + finalizeLagSec, the 15-minute context from closed 15-minute bars, the daily context from sessions
 *   before D, ctx { banned: false, eventToday: board meeting of the symbol on D, news: null, orb, ivoi: null }.
 *
 * DATA (read-only): bt-data/stock-1min/<SYM>.json.gz (2025-10-07..2026-10-07), bt-data/od-forward-1min/<SYM>.json.gz
 *   (only the days it adds for these 100 symbols: 2026-10-08), bt-data/bhav-equity (daily closes for the daily EMA50,
 *   corporate-action adjusted point-in-time from NSE prevClose), bt-data/board-meetings.json (event-day gate),
 *   bt-data/bhav-stocks (previous evening: near expiry, strike grid, ATM IV). No broker call, no write outside OUT.
 *
 * Writes bt-data/ema-scanner-12m-result.json (EMA12_OUT to override).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const V = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-validate.js');
const CFGMOD = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/ema-scanner/config.js');
const OC = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/option-config.js');
const C = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/ema-scanner/candles.js');
const I = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/ema-scanner/indicators.js');
const S = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/ema-scanner/signals.js');

const MIN_DIR = path.join(ROOT, 'bt-data', 'stock-1min');
const FWD_DIR = path.join(ROOT, 'bt-data', 'od-forward-1min');
const EQ_DIR = path.join(ROOT, 'bt-data', 'bhav-equity');
const ST_DIR = path.join(ROOT, 'bt-data', 'bhav-stocks');
const BM_FILE = path.join(ROOT, 'bt-data', 'board-meetings.json');
const OUT = process.env.EMA12_OUT || path.join(ROOT, 'bt-data', 'ema-scanner-12m-result.json');
const LIMIT = Number(process.env.EMA12_LIMIT || 0);

const BOOT = 2000, SEED = 208, BLOCKS = [5, 20];
const SPLIT = '2026-04-07';                     // first 6 months train (< SPLIT), last 6 months test (>= SPLIT)
const LIQ = 25;                                 // contracts for an option leg to count (docs/195)
const FUT_COSTS = [0.0005, 0.0010, 0.0020], FUT_BASE = 0.0010;
const OPT_COSTS = [0.01, 0.02, 0.04, 0.06], OPT_BASE = 0.04;
const MODEL_BIAS = 0.020;                       // docs/201: BS model ≈ 2.0 pp optimistic per trade
const HORIZONS = [15, 30, 60];                  // minutes after entry; plus 'close' = the 15:14 bar close
const MUHURAT = ['2015-11-11', '2017-10-19', '2018-11-07', '2021-11-04', '2022-10-24', '2024-11-01', '2025-10-21'];
const R = 0.065;

/* ── the scanner's config: option-system layer (as load()), then ivoi off ── */
const RAW = JSON.parse(fs.readFileSync(CFGMOD.DEFAULT_FILE, 'utf8'));
const LAYER = CFGMOD.applyOptionSystem(RAW, OC.load());
LAYER.raw.ivoi.enabled = false;
const cfg = CFGMOD.validate(LAYER.raw);
const lagMs = cfg.candles.finalizeLagSec * 1000;
const DEC_TFS = [...cfg.timeframes.signalMin].sort((a, b) => a - b);     // index.js DEC_TFS
const lastDecMin = cfg._derived.equityEndMin;                              // index.js lastDecMin
const WARM_DAYS = C.warmupPlan(cfg, 'equity').intradayCalendarDays;       // what warmOne() asks for
const DAILY_CAL_DAYS = C.warmupPlan(cfg, 'equity').dailyCalendarDays;
const minOf = (ms) => C.istParts(ms, cfg).minOfDay;

/* ── copied from bt-greek-buy-12y-stocks.js (unchanged, as in bt-opening-drive.js) ── */
const N = (x) => V.normCdf(x);
function bs(type, Sx, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(Sx / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  return type === 'CE' ? Sx * N(d1) - K * Math.exp(-R * T) * N(d2) : K * Math.exp(-R * T) * N(-d2) - Sx * N(-d1);
}
function iv(type, Sx, K, price, T) {
  if (!(price > 0) || !(T > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(0, Sx - K * Math.exp(-R * T)) : Math.max(0, K * Math.exp(-R * T) - Sx);
  if (price <= intrinsic + 1e-6 || bs(type, Sx, K, 5, T) < price) return null;
  let lo = 0.005, hi = 5;
  for (let i = 0; i < 70; i++) { const m = (lo + hi) / 2; if (bs(type, Sx, K, m, T) > price) hi = m; else lo = m; }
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
/* T197 (S3 2273c36a): Dhan stock 1-min is back-adjusted for LATER splits/bonuses, bhav-stocks is raw. r = entry (Dhan) / previous-evening bhav
   spot; outside [0.80, 1.25] or not a number = mismatch → the option trade is dropped (named, never rebased). */
const BASIS_LO = 0.8, BASIS_HI = 1.25;
function basisOf(px, eveSpot) { const r = px / eveSpot; return { r, mismatch: !(r >= BASIS_LO && r <= BASIS_HI) }; }
const r3 = (x) => (fin(x) ? +x.toFixed(3) : null);
const pct = (x, d = 2) => (fin(x) ? (x * 100).toFixed(d) + '%' : 'n/a');
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hmOf = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const M1514 = mins('15:14'), M1515 = mins('15:15');
const unreadable = [];

/* ── 1-minute rows of one symbol: stock-1min + the days od-forward adds ── */
function readGz(f) { try { const d = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()); return d && Array.isArray(d.bars) ? d : null; } catch (e) { unreadable.push(path.basename(f)); return null; } }
function loadSym(file) {
  const d = readGz(path.join(MIN_DIR, file));
  if (!d || !d.bars.length) return null;
  const byDay = new Map();
  let tsMismatch = 0, n = 0;
  const add = (b, src) => {
    if (!b || !b.day || !b.time || !fin(b.ts) || !(b.open > 0) || !(b.close > 0)) return;
    const ist = new Date(b.ts + 5.5 * 3600e3).toISOString();
    if (ist.slice(0, 10) !== b.day || ist.slice(11, 16) !== b.time.slice(0, 5)) { tsMismatch++; return; }
    let a = byDay.get(b.day); if (!a) { a = []; byDay.set(b.day, a); }
    a.push({ ts: b.ts, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, m: mins(b.time), src });
    n++;
  };
  for (const b of d.bars) add(b, 'stock-1min');
  const own = new Set(byDay.keys());
  const added = [];
  const ff = path.join(FWD_DIR, file);
  if (fs.existsSync(ff)) {
    const f = readGz(ff);
    if (f) { for (const b of f.bars) if (b && b.day && !own.has(b.day)) { add(b, 'od-forward'); if (!added.includes(b.day)) added.push(b.day); } }
  }
  for (const a of byDay.values()) a.sort((x, y) => x.ts - y.ts);
  return { sym: d.sym || file.replace(/\.json\.gz$/, ''), byDay, days: [...byDay.keys()].sort(), tsMismatch, n, fwdDays: added };
}

/* ── daily closes from bhav-equity, corporate-action factors from NSE prevClose ── */
function loadDaily(symSet, fromDay) {
  const files = fs.readdirSync(EQ_DIR).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort()
    .filter((f) => `${f.slice(3, 7)}-${f.slice(7, 9)}-${f.slice(9, 11)}` >= fromDay);
  const by = new Map();
  for (const f of files) {
    let lines;
    try { lines = zlib.gunzipSync(fs.readFileSync(path.join(EQ_DIR, f))).toString().split('\n'); } catch (e) { unreadable.push(f); continue; }
    const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
    for (let i = 1; i < lines.length; i++) {
      const L = lines[i]; if (!L) continue;
      const c = L.trim().split(','); const sym = c[ix.sym];
      if (!symSet.has(sym)) continue;
      const close = num(c[ix.close]), prev = num(c[ix.prevClose]);
      if (!(close > 0)) continue;
      let a = by.get(sym); if (!a) { a = []; by.set(sym, a); }
      a.push({ day: c[ix.date], close, prevClose: prev });
    }
  }
  /* factor r_t = prevClose(t) / close(t−1); r outside [0.85, 1.18] → a price corporate action (split / bonus) on t */
  const out = new Map();
  for (const [sym, a] of by) {
    a.sort((x, y) => (x.day < y.day ? -1 : 1));
    const F = [1]; const cas = [];
    for (let i = 1; i < a.length; i++) {
      const r = a[i].prevClose > 0 ? a[i].prevClose / a[i - 1].close : 1;
      const isCa = r < 0.85 || r > 1.18;           // splits / bonuses; a 2-5% gap is a missing session (e.g. 2026-02-01 budget Sunday), not a CA
      if (isCa) cas.push({ day: a[i].day, factor: r4(r) });
      F.push(F[i - 1] * (isCa ? r : 1));
    }
    out.set(sym, { rows: a, F, cas });
  }
  return out;
}
/* daily rows as known on D: every close before D adjusted for the corporate actions with ex-date <= D */
function dailyRowsAsOf(dd, D) {
  if (!dd) return [];
  const a = dd.rows; let j = a.length - 1;
  while (j >= 0 && a[j].day > D) j--;
  const FD = j >= 0 && a[j].day === D ? dd.F[j] : (j >= 0 ? dd.F[j] : 1);
  /* if D itself is an ex-date its factor is in F at D's index (a[j].day === D): prices on D are post-CA */
  const out = [];
  for (let k = 0; k < a.length && a[k].day < D; k++) out.push({ day: a[k].day, close: a[k].close * FD / dd.F[k] });
  return out;
}

/* ── board meetings (event-day gate): meeting on D, announced before D 09:15 IST ── */
function loadMeetings() {
  const a = JSON.parse(fs.readFileSync(BM_FILE, 'utf8'));
  const m = new Map();
  for (const r of a) {
    if (!r || !r.sym || !r.meetingDate) continue;
    const ann = Date.parse(r.announcedAt || r.receivedAt || '');
    const key = `${r.meetingDate}|${r.sym}`;
    const prev = m.get(key);
    if (prev === undefined || (fin(ann) && ann < prev)) m.set(key, fin(ann) ? ann : -Infinity);
  }
  return (sym, D) => { const ann = m.get(`${D}|${sym}`); return ann !== undefined && ann < Date.parse(`${D}T09:15:00+05:30`); };
}

/* ── bhav-stocks (previous evening) — route B's optionContext, unchanged ── */
function loadStkFor(day, symSet) {
  const f = path.join(ST_DIR, `stk-${day.replace(/-/g, '')}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  try {
    const lines = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n');
    const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
    const by = new Map();
    for (let i = 1; i < lines.length; i++) {
      const L = lines[i].trim(); if (!L) continue;
      const c = L.split(','); const t = c[ix.type]; if (t !== 'CE' && t !== 'PE') continue;
      const sym = c[ix.sym]; if (!symSet.has(sym)) continue;
      let a = by.get(sym); if (!a) { a = []; by.set(sym, a); }
      a.push({ exp: c[ix.expiry], k: num(c[ix.strike]), type: t, close: num(c[ix.close]), vol: num(c[ix.vol]), under: num(c[ix.under]), src: c[ix.underSrc], lot: ix.lot !== undefined ? num(c[ix.lot]) : null });
    }
    return by;
  } catch (e) { unreadable.push(path.basename(f)); return null; }
}
function optionContext(rows, prevDay, D) {
  if (!rows || !rows.length) return { st: 'noOptionRows' };
  let near = null; for (const r of rows) if (r.exp >= D && (near === null || r.exp < near)) near = r.exp;
  if (!near) return { st: 'noNearExpiry' };
  const nr = rows.filter((r) => r.exp === near && r.k !== null);
  const S0 = rows.find((r) => r.under > 0); if (!S0) return { st: 'noUnderlying' };
  const Sx = S0.under;
  if (S0.src === 'future') return { st: 'underIsFuture' };
  const strikes = [...new Set(nr.map((r) => r.k))].sort((a, b) => a - b);
  if (!strikes.length) return { st: 'noStrikes' };
  let atm = strikes[0]; for (const k of strikes) if (Math.abs(k - Sx) < Math.abs(atm - Sx)) atm = k;
  const T = T_OF(near, prevDay);
  const ivs = [];
  for (const type of ['CE', 'PE']) {
    const L = nr.find((r) => r.k === atm && r.type === type);
    if (!L || !(L.vol >= LIQ) || !(L.close > 0)) continue;
    const s = iv(type, Sx, atm, L.close, T); if (s !== null) ivs.push(s);
  }
  if (!ivs.length) return { st: 'noLiquidAtmIv', exp: near };
  return { st: 'ok', exp: near, strikes, sigma: mean(ivs), ivLegs: ivs.length, lot: (nr.find((r) => r.lot > 0) || {}).lot || null, eveSpot: Sx };
}

/* ── stock outcome path of one card: entry at the first minute at/after the decision, exits at +h and 15:14 ── */
function stockOutcome(dayRows, endMin) {
  const e = dayRows.find((b) => b.m >= endMin && b.m <= endMin + 4);
  if (!e) return null;
  const upto = (mx) => { let last = null; for (const b of dayRows) { if (b.m >= mx || b.m > M1514) break; last = b; } return last; };
  const exitBar = upto(M1515);
  if (!exitBar || exitBar.m < mins('15:10') || exitBar.m < e.m) return null;
  const out = { entry: e.open, entryM: e.m, close: exitBar.close, closeM: exitBar.m + 1, h: {} };
  for (const h of HORIZONS) {
    const mx = e.m + h;
    if (mx >= M1515) { out.h[h] = { px: exitBar.close, m: exitBar.m + 1, capped: true }; continue; }
    const b = upto(mx);
    out.h[h] = b && b.m >= e.m ? { px: b.close, m: b.m + 1, capped: false } : null;
  }
  return out;
}

/* ═════════════════════════════ main ═════════════════════════════ */
function main() {
  const t0 = Date.now();
  let files = fs.readdirSync(MIN_DIR).filter((f) => f.endsWith('.json.gz')).sort();
  if (LIMIT > 0) files = files.slice(0, LIMIT);
  const symSet = new Set(files.map((f) => f.replace(/\.json\.gz$/, '')));
  const DAILY = loadDaily(symSet, plusDays('2025-10-07', -(DAILY_CAL_DAYS + 30)));
  const isEvent = loadMeetings();
  const cfgEcho = { emaFast: cfg.indicators.emaFast, emaSlow: cfg.indicators.emaSlow, emaTrend: cfg.indicators.emaTrend, emaSeed: cfg.indicators.emaSeed,
    crossMinGapAtr: cfg.signals.crossMinGapAtr, slowSlopeBars: cfg.signals.slowSlopeBars, maxBarsSinceCross: cfg.signals.maxBarsSinceCross,
    trendMin: cfg.timeframes.trendMin, signalMin: cfg.timeframes.signalMin, eligibleMin: cfg.score.eligibleMin, minCoveragePct: cfg.score.minCoveragePct,
    window: `${cfg.gates.firstSignalHHMM}-${cfg.gates.lastSignalHHMM}`, finalizeLagSec: cfg.candles.finalizeLagSec, warmupMinBars: cfg.warmup.minBars,
    ivoiEnabled: cfg.ivoi.enabled, warmCalendarDays: WARM_DAYS, optionSystemTradeMin: OC.load().score.trade_min, optionSystemRawMax: OC.load().score.raw_max,
    held: LAYER.held.map((h) => `${h.from} → ${h.to}: kept ${h.kept} (wanted ${h.wanted})`) };
  console.log(`config (option-system layered, ivoi off): ${JSON.stringify(cfgEcho)}`);

  const cards = [];                      // every card (any state, any tf) with its stock outcome
  const cnt = { files: files.length, symbols: 0, stockSessions: 0, decisionDays: 0, tsMismatch: 0, fwdDaysAdded: 0, crossesEvaluated: 0, waitGap: 0, waitNotFinal: 0,
    noOutcome: 0, eventDayCards: 0, dailyMissing: 0, caWindowCards: 0 };
  const calendar = new Set();
  const caBySym = {};
  for (const file of files) {
    const st = loadSym(file);
    if (!st) continue;
    cnt.symbols++; cnt.tsMismatch += st.tsMismatch; cnt.fwdDaysAdded += st.fwdDays.length;
    const sym = st.sym, dd = DAILY.get(sym);
    if (!dd) cnt.dailyMissing++;
    if (dd && dd.cas.length) caBySym[sym] = dd.cas.filter((c) => c.day >= '2025-09-01');
    const eng = new S.SignalEngine(cfg);  // one engine per symbol, kept across days (live persists it)
    /* overnight jumps (unadjusted 1-min) that put a corporate action inside the warm-up window */
    const jumpDays = [];
    for (let k = 1; k < st.days.length; k++) {
      const a = st.byDay.get(st.days[k - 1]), b = st.byDay.get(st.days[k]);
      const r = b[0].open / a[a.length - 1].close; if (r < 0.8 || r > 1.25) jumpDays.push(st.days[k]);
    }
    for (let k = 0; k < st.days.length; k++) {
      const D = st.days[k];
      cnt.stockSessions++;
      if (MUHURAT.includes(D)) continue;
      calendar.add(D);
      cnt.decisionDays++;
      const from = plusDays(D, -WARM_DAYS);
      const rows = [];
      for (let j = k; j >= 0 && st.days[j] >= from; j--) { const a = st.byDay.get(st.days[j]); for (let q = a.length - 1; q >= 0; q--) rows.push(a[q]); }
      rows.reverse();
      const b = new C.CandleBuilder(cfg, sym);
      b.upsert1m(rows);
      const t = Date.parse(`${D}T16:00:00+05:30`);
      const daily = S.dailyContext(dailyRowsAsOf(dd, D), D, cfg);
      const orb = C.orb(b.bars1m(), D, cfg);
      const ev = isEvent(sym, D);
      const caInWindow = jumpDays.some((x) => x > from && x <= D);
      const b15 = b.build(cfg.timeframes.trendMin, t);
      const dayRows = st.byDay.get(D);
      for (const tf of DEC_TFS) {
        const bars = b.build(tf, t).filter((x) => x.day <= D);
        if (bars.length < 2) continue;
        let full = null;
        for (let i = 1; i < bars.length; i++) {
          const bar = bars[i];
          if (bar.day !== D) continue;
          const end = C.barEnd(bar);
          if (minOf(end) > lastDecMin) continue;
          const f = b.finality(bar);
          if (!f.final) { cnt.waitNotFinal++; continue; }
          if (f.gap) { cnt.waitGap++; continue; }
          if (!full) full = I.computeAll(bars, cfg);
          if (!S.crossAt(full.series.emaFast, full.series.emaSlow, i)) continue;
          cnt.crossesEvaluated++;
          const r = eng.onBars({ symbol: sym, kind: 'equity', tf, bars: bars.slice(0, i + 1),
            ind: { series: full.series, warm: i + 1 >= cfg.warmup.minBars, bars: i + 1, last: {} },
            t15: S.trendContext(b15, end, cfg), daily, nowMs: end + lagMs,
            ctx: { banned: false, eventToday: ev, news: null, orb, ivoi: null } });
          if (!r) continue;
          const c = r.card;
          const o = stockOutcome(dayRows, minOf(end));
          if (!o) { cnt.noOutcome++; continue; }
          if (ev) cnt.eventDayCards++;
          if (caInWindow) cnt.caWindowCards++;
          cards.push({ sym, day: D, tf, endM: minOf(end), dir: c.cross === 'UP' ? 1 : -1, state: c.state, score: c.score, coverage: c.coveragePct,
            blockedBy: c.blockedBy, ev, ca: caInWindow, o });
        }
      }
    }
    if (cnt.symbols % 10 === 0) console.log(`  ${cnt.symbols}/${files.length} symbols, ${cards.length} cards, ${((Date.now() - t0) / 1000).toFixed(0)} s, heap ${(process.memoryUsage().heapUsed / 1e6).toFixed(0)} MB`);
  }

  /* ── stock returns ── */
  for (const c of cards) {
    c.fut = { close: c.dir * (c.o.close / c.o.entry - 1) };
    for (const h of HORIZONS) c.fut[h] = c.o.h[h] ? c.dir * (c.o.h[h].px / c.o.entry - 1) : null;
  }

  /* ── calendar ── */
  const days = [...calendar].sort(), D = days.length, di = new Map(days.map((d, i) => [d, i]));
  const bhavDays = fs.readdirSync(ST_DIR).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort().map((f) => `${f.slice(4, 8)}-${f.slice(8, 10)}-${f.slice(10, 12)}`);
  const prevBhav = (d) => { let lo = 0, hi = bhavDays.length - 1, ans = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (bhavDays[m] < d) { ans = bhavDays[m]; lo = m + 1; } else hi = m - 1; } return ans; };
  const nextSession = (d) => { const j = bhavDays.indexOf(d); if (j >= 0 && j + 1 < bhavDays.length) return bhavDays[j + 1]; const k = di.get(d); if (k !== undefined && k + 1 < D) return days[k + 1];
    const x = new Date(d + 'T00:00:00Z'); do { x.setUTCDate(x.getUTCDate() + 1); } while (x.getUTCDay() === 0 || x.getUTCDay() === 6); return x.toISOString().slice(0, 10); };

  /* ── options: ELIGIBLE cards, priced from the previous evening's bhav ── */
  const optDrop = {};
  const elig = cards.filter((c) => c.state === 'ELIGIBLE');
  const byDay = new Map(); for (const c of elig) { let a = byDay.get(c.day); if (!a) { a = []; byDay.set(c.day, a); } a.push(c); }
  for (const [day, list] of [...byDay.entries()].sort()) {
    const pd = prevBhav(day);
    const stk = pd ? loadStkFor(pd, new Set(list.map((c) => c.sym))) : null;
    const ctxCache = new Map();
    for (const c of list) {
      let ctx = ctxCache.get(c.sym);
      if (!ctx) { ctx = !pd ? { st: 'noPrevBhav' } : !stk ? { st: 'noBhavFile' } : optionContext(stk.get(c.sym), pd, day); ctxCache.set(c.sym, ctx); }
      if (ctx.st !== 'ok') { c.opt = { st: ctx.st }; optDrop[ctx.st] = (optDrop[ctx.st] || 0) + 1; continue; }
      const basis = basisOf(c.o.entry, ctx.eveSpot);   // T197: raw bhav strike grid vs a back-adjusted Dhan price picks a wrong strike
      if (basis.mismatch) { c.opt = { st: 'priceBasisMismatch', basis: r4(basis.r) }; optDrop.priceBasisMismatch = (optDrop.priceBasisMismatch || 0) + 1; continue; }
      const type = c.dir > 0 ? 'CE' : 'PE';
      let K = ctx.strikes[0]; for (const k of ctx.strikes) if (Math.abs(k - c.o.entry) < Math.abs(K - c.o.entry)) K = k;
      const T1 = T_AT(ctx.exp, day, hmOf(c.o.entryM));
      const v1 = bs(type, c.o.entry, K, ctx.sigma, T1);
      if (!(v1 > 0.05)) { c.opt = { st: 'premiumTooSmall' }; optDrop.premiumTooSmall = (optDrop.premiumTooSmall || 0) + 1; continue; }
      const val = (px, m) => bs(type, px, K, ctx.sigma, Math.max(T_AT(ctx.exp, day, hmOf(m)), 1e-7));
      const ret = { close: val(c.o.close, c.o.closeM) / v1 - 1 };
      for (const h of HORIZONS) ret[h] = c.o.h[h] ? val(c.o.h[h].px, c.o.h[h].m) / v1 - 1 : null;
      const expAdj = day === ctx.exp ? 'expiryDay' : nextSession(day) === ctx.exp ? 'dayBefore' : null;
      c.opt = { st: 'ok', type, K, exp: ctx.exp, sigma: ctx.sigma, dte: T1 * 365, entry: v1, lot: ctx.lot, expAdj, ret };
    }
  }

  /* ── units: one trade per stock per day per direction (first card), per tf and state ── */
  const firstOf = (list) => { const seen = new Set(), out = []; for (const c of list.slice().sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.endM - b.endM))) { const k = `${c.sym}|${c.day}|${c.dir}`; if (seen.has(k)) continue; seen.add(k); out.push(c); } return out; };
  const pool = {};
  for (const tf of DEC_TFS) for (const s of ['ELIGIBLE', 'WATCH', 'BLOCKED']) {
    const raw = cards.filter((c) => c.tf === tf && c.state === s);
    pool[`${tf}|${s}|raw`] = raw; pool[`${tf}|${s}`] = firstOf(raw);
  }

  /* ── evaluation plan (every evaluation is a trial) ── */
  const EXITS = [...HORIZONS, 'close'];
  const VAR = [];
  for (const x of EXITS) VAR.push({ id: `F${x}`, kind: 'fut', exit: x, name: `stock (futures-equivalent), exit ${x === 'close' ? '15:14 close' : '+' + x + ' min'}`, costs: FUT_COSTS, base: FUT_BASE, bias: 0 });
  for (const x of EXITS) VAR.push({ id: `O${x}`, kind: 'opt', exit: x, name: `ATM option BS (prev-evening IV), raw, exit ${x === 'close' ? '15:14 close' : '+' + x + ' min'}`, costs: OPT_COSTS, base: OPT_BASE, bias: 0 });
  for (const x of EXITS) VAR.push({ id: `O${x}b`, kind: 'opt', exit: x, name: `ATM option BS minus 2.0 pp model bias, exit ${x === 'close' ? '15:14 close' : '+' + x + ' min'}`, costs: OPT_COSTS, base: OPT_BASE, bias: MODEL_BIAS });
  const gOf = (v, c, expAdjOnly = false) => {
    if (v.kind === 'fut') return c.fut[v.exit];
    if (!c.opt || c.opt.st !== 'ok') return null;
    if (expAdjOnly ? !c.opt.expAdj : c.opt.expAdj) return null;
    const g = c.opt.ret[v.exit]; return fin(g) ? g - v.bias : null;
  };
  const hourOf = (c) => hmOf(c.endM).slice(0, 2);
  const scoreB = (c) => (c.score >= 90 ? '90-100' : c.score >= 80 ? '80-89' : c.score >= 70 ? '70-79' : '60-69');
  const CUTS = [['up', (c) => c.dir > 0], ['down', (c) => c.dir < 0],
    ...['09', '10', '11', '12', '13', '14'].map((h) => [`decided ${h}:xx`, (c) => hourOf(c) === h]),
    ...['60-69', '70-79', '80-89', '90-100'].map((s) => [`score ${s}`, (c) => scoreB(c) === s])];
  const plan = [];
  for (const tf of [5, 15, 3]) for (const v of VAR) for (const cost of v.costs) plan.push({ tf, state: 'ELIGIBLE', v, cost, cut: null });
  for (const tf of [5, 15]) for (const v of VAR.filter((x) => ['Fclose', 'Oclose', 'Ocloseb'].includes(x.id))) {
    for (const [cn] of CUTS) plan.push({ tf, state: 'ELIGIBLE', v, cost: v.base, cut: cn });
    plan.push({ tf, state: 'ELIGIBLE', v, cost: v.base, cut: 'all cards (no one-per-stock-day-direction)' });
    if (v.kind === 'opt') plan.push({ tf, state: 'ELIGIBLE', v, cost: v.base, cut: 'expiry day + day before (excluded above)' });
  }
  for (const tf of [5, 15]) for (const s of ['WATCH', 'BLOCKED']) plan.push({ tf, state: s, v: VAR.find((x) => x.id === 'Fclose'), cost: FUT_BASE, cut: null });
  const nTrials = plan.length;

  /* ── bootstrap weights per half ── */
  const periods = { train: days.filter((d) => d < SPLIT), test: days.filter((d) => d >= SPLIT) };
  const rng = mulberry32(SEED), WB = {}, pos = new Map();
  for (const p of ['train', 'test']) {
    periods[p].forEach((d, k) => pos.set(d, k));
    const nD = periods[p].length; WB[p] = {};
    for (const Lb of BLOCKS) {
      WB[p][Lb] = [];
      for (let b = 0; b < BOOT; b++) { const w = new Uint16Array(nD); let c = 0; while (c < nD) { const s0 = Math.floor(rng() * nD); for (let k = 0; k < Lb && c < nD; k++, c++) w[(s0 + k) % nD]++; } WB[p][Lb].push(w); }
    }
  }
  function stats(trades, p, cost) {
    const T = trades.filter((t) => (p === 'train' ? t.c.day < SPLIT : t.c.day >= SPLIT));
    if (!T.length) return { n: 0 };
    const nets = T.map((t) => t.g - cost), win = nets.filter((x) => x > 0), loss = nets.filter((x) => x <= 0);
    const nD = periods[p].length, sumD = new Float64Array(nD), nDay = new Float64Array(nD);
    for (const t of T) { const k = pos.get(t.c.day); sumD[k] += t.g - cost; nDay[k]++; }
    const sw = win.reduce((s, x) => s + x, 0), sl = -loss.reduce((s, x) => s + x, 0);
    const out = { n: T.length, stocks: new Set(T.map((t) => t.c.sym)).size, mean: mean(nets), median: median(nets), grossMean: mean(T.map((t) => t.g)),
      hitRate: win.length / nets.length, avgWinner: win.length ? mean(win) : null, avgLoser: loss.length ? mean(loss) : null, profitFactor: sl > 0 ? sw / sl : null };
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
    out.dsr = dsr && dsr.dsr !== undefined ? { dsr: r4(dsr.dsr), sr: r4(dsr.sr), srBenchmark: r4(dsr.srBenchmark), n: dsr.n, nTrials } : null;
    const by = {};
    for (const t of T) { const mo = t.c.day.slice(0, 7); (by[mo] = by[mo] || []).push(t.g - cost); }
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
    profitFactor: r3(o.profitFactor), ci95: Object.fromEntries(Object.entries(o.ci95).map(([k, v]) => [k, v.map(r4)])) } : o);
  const fullStats = (T, cost) => { const nets = T.map((t) => t.g - cost); const w = nets.filter((x) => x > 0), l = nets.filter((x) => x <= 0); const sl = -l.reduce((s, x) => s + x, 0);
    return T.length ? { n: T.length, mean: r4(mean(nets)), hitRate: r3(w.length / nets.length), profitFactor: sl > 0 ? r3(w.reduce((s, x) => s + x, 0) / sl) : null } : { n: 0 }; };

  const evals = [];
  for (const e of plan) {
    let list;
    if (e.cut === 'all cards (no one-per-stock-day-direction)') list = pool[`${e.tf}|${e.state}|raw`];
    else list = pool[`${e.tf}|${e.state}`];
    const expOnly = e.cut === 'expiry day + day before (excluded above)';
    if (e.cut && !expOnly && e.cut !== 'all cards (no one-per-stock-day-direction)') { const f = CUTS.find((c) => c[0] === e.cut)[1]; list = list.filter(f); }
    const T = list.map((c) => ({ c, g: gOf(e.v, c, expOnly) })).filter((t) => fin(t.g));
    evals.push({ tf: e.tf, state: e.state, id: e.v.id, cost: e.cost, cut: e.cut, train: slim(stats(T, 'train', e.cost)), test: slim(stats(T, 'test', e.cost)), whole: fullStats(T, e.cost) });
  }
  const findE = (tf, id, cost, cut = null, state = 'ELIGIBLE') => evals.find((x) => x.tf === tf && x.id === id && x.cost === cost && x.cut === cut && x.state === state);
  const primaryE = findE(5, 'Fclose', FUT_BASE);
  const gated = { id: 'Fclose', tf: 5, name: '5m ELIGIBLE, futures-equivalent (stock), entry at the decision minute open, exit 15:14 close, cost 0.10%, one per stock/day/direction',
    train: primaryE.train, test: primaryE.test, whole: primaryE.whole, verdict: verdict(primaryE.test) };
  const headline = [[5, 'Oclose', OPT_BASE], [5, 'Ocloseb', OPT_BASE], [15, 'Fclose', FUT_BASE], [15, 'Oclose', OPT_BASE], [15, 'Ocloseb', OPT_BASE], [3, 'Fclose', FUT_BASE], [5, 'F60', FUT_BASE], [5, 'O60b', OPT_BASE]]
    .map(([tf, id, cost]) => { const e = findE(tf, id, cost); return { tf, id, cost, test: e.test, train: e.train, whole: e.whole, wouldBe: verdict(e.test), note: 'NOT GATED — descriptive; the same rule applied for reference' }; });

  /* ── descriptive ── */
  const perSession = (list) => { const m = new Map(days.map((d) => [d, 0])); for (const c of list) m.set(c.day, (m.get(c.day) || 0) + 1); const a = [...m.values()]; return { mean: r3(mean(a)), median: median(a), max: Math.max(...a), zeroDays: a.filter((x) => x === 0).length }; };
  const stateCounts = {}; for (const tf of DEC_TFS) { stateCounts[tf] = {}; for (const s of ['ELIGIBLE', 'WATCH', 'BLOCKED']) stateCounts[tf][s] = pool[`${tf}|${s}|raw`].length; }
  const blockTally = {}; for (const tf of DEC_TFS) { const t = {}; for (const c of cards.filter((x) => x.tf === tf && x.state === 'BLOCKED')) for (const g of c.blockedBy) t[g] = (t[g] || 0) + 1; blockTally[tf] = Object.fromEntries(Object.entries(t).sort((a, b) => b[1] - a[1])); }
  const e5raw = pool['5|ELIGIBLE|raw'], e5 = pool['5|ELIGIBLE'], e15 = pool['15|ELIGIBLE'];
  const sdKeys = new Map(); for (const c of e5raw) { const k = `${c.sym}|${c.day}`; sdKeys.set(k, (sdKeys.get(k) || new Set()).add(c.dir)); }
  const k15 = new Set(e15.map((c) => `${c.sym}|${c.day}|${c.dir}`));
  const optOk = e5.filter((c) => c.opt && c.opt.st === 'ok');
  const descriptive = {
    cardsByTfState: stateCounts,
    blockedByGate: blockTally,
    eligible5mPerSession: { raw: perSession(e5raw), oneperStockDayDir: perSession(e5) },
    eligible15mPerSession: perSession(e15), eligible3mPerSession: perSession(pool['3|ELIGIBLE']),
    overlap5m: { rawCards: e5raw.length, afterOnePerStockDayDirection: e5.length, removedRepeats: e5raw.length - e5.length,
      stockDaysWithBothDirections: [...sdKeys.values()].filter((s) => s.size === 2).length, stockDaysWithAnyCard: sdKeys.size,
      alsoEligible15mSameStockDayDirection: e5.filter((c) => k15.has(`${c.sym}|${c.day}|${c.dir}`)).length },
    eligible5mUpDown: { up: e5.filter((c) => c.dir > 0).length, down: e5.filter((c) => c.dir < 0).length },
    eligible5mScore: { median: r3(median(e5.map((c) => c.score))), buckets: Object.fromEntries(['60-69', '70-79', '80-89', '90-100'].map((s) => [s, e5.filter((c) => scoreB(c) === s).length])) },
    eligible5mByHour: Object.fromEntries(['09', '10', '11', '12', '13', '14'].map((h) => [h, e5.filter((c) => hourOf(c) === h).length])),
    options5m: { priced: optOk.length, expiryAdjacent: optOk.filter((c) => c.opt.expAdj).length, medianIv: r3(median(optOk.map((c) => c.opt.sigma))), medianDte: r3(median(optOk.map((c) => c.opt.dte))),
      medianPremiumPctOfSpot: r4(median(optOk.map((c) => c.opt.entry / c.o.entry))), drops: optDrop },
    stateComparison5mFclose: Object.fromEntries(['ELIGIBLE', 'WATCH', 'BLOCKED'].map((s) => [s, findE(5, 'Fclose', FUT_BASE, null, s).whole])),
    stateComparison15mFclose: Object.fromEntries(['ELIGIBLE', 'WATCH', 'BLOCKED'].map((s) => [s, findE(15, 'Fclose', FUT_BASE, null, s).whole])),
  };
  const oldStudy = { source: 'repo memory (earlier EMA-cross study, 12 years): 14,258 trades; best option variant −4.10% net per trade; stock +0.43% per trade, PF 1.15',
    trades: 14258, bestOptionNet: -0.0410, stockNet: 0.0043, stockPF: 1.15,
    thisStudy5mStockClose: primaryE.whole, thisStudy5mOptionCloseRaw: findE(5, 'Oclose', OPT_BASE).whole, thisStudy5mOptionCloseBias: findE(5, 'Ocloseb', OPT_BASE).whole,
    note: 'Different engines, universes, periods and exits: a direction-of-evidence comparison, not a like-for-like test.' };

  const DEVIATIONS = [
    'trade_min 8 (config/option-system.json score.trade_min, a 0-15 RAW scale) has NO consumer in ema-scanner (config.js OS_MAP: "this scanner has no 15-point raw score"). The scanner\'s own threshold is ELIGIBLE = no gate blocks AND score >= score.eligibleMin (60 of 100). "ELIGIBLE with score >= trade_min" is therefore implemented as the scanner\'s ELIGIBLE state; every ELIGIBLE card has score >= 60/100.',
    'ivoi.enabled = false (pre-registered): the OI and IV gates read "n/a"; live they can WAIT/BLOCK a card. No intraday IV/OI history exists.',
    'F&O BAN: no historical ban list is held; ctx.banned = false on every day (live: a banned stock is BLOCKED). EVENT DAY: board-meetings.json, a meeting of the symbol on D (any purpose, as catalyst-calendar.isMeetingDay) announced before 09:15 IST of D blocks, as live; symbols not covered by the NSE feed read "no event".',
    'NEWS: ctx.news = null (live shows news beside the score, never inside it — no effect on state).',
    `WARM-UP: per decision day a FRESH CandleBuilder holds Dhan 1-min rows from D − ${WARM_DAYS} calendar days to D (warmOne()), trimmed/archived by the builder itself; the first ~2 weeks of 2025-10 are warm-up (cards BLOCKED by "warm"). The SignalEngine (cooldown/whipsaw/day cap) persists across days per symbol, as the live engine saves and reloads its state.`,
    'DAILY CONTEXT: daily EMA50 from NSE bhav-equity closes (live: Dhan daily), adjusted point-in-time for price corporate actions (factor prevClose(t)/close(t−1) when outside [0.85, 1.18] = split/bonus, ex-date <= D only; smaller gaps are missing sessions in bhav-equity, not CAs).',
    'ALL BARS ARE FINAL: the replay sees Dhan REST minutes only (no quote samples), so no "CANDLE NOT FINAL" waits occur except a hole; a bar with a DATA GAP is skipped as live. Decision time = bar end + finalizeLagSec (5 s; option-system wants 1.5 s, HELD by owner decision). Live the sweep can decide 0-4 minutes later (barsSinceCross > 0) — not modelled.',
    'ENTRY = OPEN of the first 1-minute bar at/after the decision minute (the bar that starts at the cross bar\'s end; up to +4 min fallback), not the cross bar\'s close. EXIT +h = close of the last 1-minute bar starting before entry+h; capped at the 15:14 close when entry+h >= 15:15. "15:14 close" = close of the 15:14 bar (price at 15:15:00) on every day, because Dhan stops at the 15:14 bar from 2026-08-03.',
    'FUTURES-EQUIVALENT = the stock price (no basis/carry/roll); 0.10% cost round trip (0.05/0.20 shown).',
    'OPTION = MODEL: Black-Scholes (R 6.5%, calendar T to 15:30 of expiry) on the stock path with the previous evening\'s ATM IV (mean of ATM CE/PE IVs that traded >= 25 contracts in bhav-stocks, near expiry = first expiry >= D) held constant; strike = listed strike nearest the ENTRY price; intraday IV changes not modelled. Reported raw AND minus the 2.0 pp per-trade bias measured in docs/201 (37 trades / 3 sessions — itself an estimate). Expiry day and the session before it are excluded from option lines (route B / docs/196 convention, spreads 8-22%) and reported separately as a counted trial.',
    'MUHURAT 2025-10-21 is not a decision day (its bars stay in the EMA history, as live).',
    `SPLIT: train = sessions before ${SPLIT} (first 6 calendar months), test = ${SPLIT} onwards. PASS "majority of test years" -> majority of TEST MONTHS with >= 1 trade (data ~12 months), as route B.`,
    'UNIT: one trade per stock per day per direction (the FIRST card of that tf); all cards reported as a counted descriptive trial. Several stocks on the same day are not independent; the bootstrap resamples days.',
    'od-forward-1min adds only 2026-10-08 for the symbols it shares with stock-1min (its other symbols have ~1 month of bars, too short for warm-up and train/test, and are not used).',
    `nTrials = ${nTrials}: 3 tf x (4 futures exits x 3 costs + 8 option exits (raw, bias) x 4 costs) + 2 tf x 3 lines x (12 cuts + all-cards [+ expiry-adjacent for options]) + WATCH/BLOCKED x 2 tf.`,
  ];

  const result = { generatedAt: new Date().toISOString(), script: 'bt-ema-scanner-12m.js', preregistration: 'docs/208 T1 (common rules docs/195)',
    engine: { module: 'ema-scanner', version: S.ENGINE_VERSION, config: cfgEcho },
    data: { files: files.length, unreadable, calendar: { first: days[0], last: days[D - 1], sessions: D, split: SPLIT, train: periods.train.length, test: periods.test.length },
      corporateActionsSince2025_09: caBySym },
    counts: { ...cnt, cards: cards.length }, nTrials, gated, routeVerdict: gated.verdict.pass ? 'PASS -> adversarial check / independent review before it is believed' : 'FAIL',
    headline, descriptive, oldStudy, evaluations: evals, DEVIATIONS,
    eligibleTrades: cards.filter((c) => c.state === 'ELIGIBLE' && c.tf !== 3).map((c) => ({ sym: c.sym, day: c.day, tf: c.tf, at: hmOf(c.endM), dir: c.dir, score: r3(c.score), entry: c.o.entry, close: c.o.close,
      fut: Object.fromEntries(Object.entries(c.fut).map(([k, v]) => [k, r4(v)])), ev: c.ev || undefined,
      opt: c.opt && c.opt.st === 'ok' ? { type: c.opt.type, K: c.opt.K, exp: c.opt.exp, iv: r4(c.opt.sigma), entry: r3(c.opt.entry), expAdj: c.opt.expAdj, ret: Object.fromEntries(Object.entries(c.opt.ret).map(([k, v]) => [k, r4(v)])) } : { st: c.opt ? c.opt.st : null } })) };
  fs.writeFileSync(OUT, JSON.stringify(result));

  /* ── console ── */
  const fmt = (o) => (o && o.n ? `n ${o.n} (${o.days}d) mean ${pct(o.mean)} (gross ${pct(o.grossMean)}) hit ${pct(o.hitRate, 0)} W ${pct(o.avgWinner)} L ${pct(o.avgLoser)} PF ${o.profitFactor} b5 [${pct(o.ci95[5][0])},${pct(o.ci95[5][1])}] b20 [${pct(o.ci95[20][0])},${pct(o.ci95[20][1])}] DSR ${o.dsr ? o.dsr.dsr : 'n/a'} mo+ ${o.monthsPositive}/${o.months}` : 'n 0');
  console.log(`\nbt-ema-scanner-12m.js (docs/208 T1)  symbols ${cnt.symbols}  calendar ${days[0]}..${days[D - 1]} (${D} sessions; train ${periods.train.length} < ${SPLIT} <= test ${periods.test.length})  nTrials ${nTrials}`);
  console.log(`crosses evaluated ${cnt.crossesEvaluated}, cards ${cards.length}, gap-skipped bars ${cnt.waitGap}, ts mismatches ${cnt.tsMismatch}, od-forward days added ${cnt.fwdDaysAdded}`);
  console.log(`cards by tf/state ${JSON.stringify(stateCounts)}`);
  console.log(`5m ELIGIBLE per session ${JSON.stringify(descriptive.eligible5mPerSession)}  overlap ${JSON.stringify(descriptive.overlap5m)}`);
  console.log(`options 5m ${JSON.stringify(descriptive.options5m)}`);
  console.log(`\nGATED: ${gated.name}\n  TEST  ${fmt(gated.test)}\n  train ${fmt(gated.train)}\n  -> ${gated.verdict.pass ? 'PASS' : 'FAIL'}${gated.verdict.why.length ? ' (' + gated.verdict.why.join('; ') + ')' : ''}`);
  console.log('\nheadline (not gated):');
  for (const h of headline) console.log(`  ${h.tf}m ${h.id.padEnd(8)} cost ${pct(h.cost)}  TEST ${fmt(h.test)}\n               train ${fmt(h.train)}`);
  console.log('\nall exits x costs, ELIGIBLE one-per-stock-day-direction (test mean | train mean | n test):');
  for (const tf of [5, 15, 3]) for (const v of VAR) console.log(`  ${String(tf).padStart(2)}m ${v.id.padEnd(8)} ` + v.costs.map((c) => { const e = findE(tf, v.id, c); return `${(c * 100).toFixed(2)}%: ${pct(e.test.mean)} | ${pct(e.train.mean)} | ${e.test.n || 0}`; }).join('   '));
  console.log('\ncuts at base cost (test mean | train mean | n test | whole-year hit, PF):');
  for (const e of evals.filter((x) => x.cut || x.state !== 'ELIGIBLE')) console.log(`  ${String(e.tf).padStart(2)}m ${e.state.padEnd(8)} ${e.id.padEnd(8)} ${(e.cut || '').padEnd(44)} ${pct(e.test.mean)} | ${pct(e.train.mean)} | ${e.test.n || 0} | ${pct(e.whole.hitRate, 0)} PF ${e.whole.profitFactor}`);
  console.log(`\nstate comparison 5m Fclose whole year: ${JSON.stringify(descriptive.stateComparison5mFclose)}`);
  console.log(`old EMA study: ${oldStudy.source}\n  this: 5m stock ${JSON.stringify(oldStudy.thisStudy5mStockClose)}  option raw ${JSON.stringify(oldStudy.thisStudy5mOptionCloseRaw)}  option-bias ${JSON.stringify(oldStudy.thisStudy5mOptionCloseBias)}`);
  console.log(`\nT1 VERDICT: ${result.routeVerdict}`);
  console.log('\nDEVIATIONS:'); DEVIATIONS.forEach((d, k) => console.log(`  ${k + 1}. ${d}`));
  console.log(`\nwrote ${OUT}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

if (require.main === module) main();
module.exports = { basisOf, BASIS_LO, BASIS_HI };
