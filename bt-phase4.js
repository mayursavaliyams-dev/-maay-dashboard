#!/usr/bin/env node
'use strict';
/**
 * bt-phase4.js — PHASE 4 HONEST BACKTEST WITH REAL OPTION PREMIUMS (PROMPT-OPTION-SYSTEM §4 Phase 4; owner spec
 * 2026-10-09; docs/218). Paper / research only: no order code, no broker call (the data was fetched by
 * tools/phase4-fetch.js and is read from bt-data/phase4/cache).
 *
 *   node --max-old-space-size=8192 bt-phase4.js                 every underlying
 *   node bt-phase4.js --only NIFTY,RELIANCE                      a subset (smoke test)
 *   node bt-phase4.js --report-only                              rebuild the tables / CSV / charts from the saved trades
 *
 * SAME CODE AS LIVE (STEP 0). No signal rule is re-implemented here:
 *   F1  ema-scanner (config, CandleBuilder, computeAll, SignalEngine — the bt-ema-scanner-12m.js replay) decides the
 *       EMA 9/21 crosses; iv-oi-ema.js IvOiEma.prototype.rowFor — the LIVE row builder — scores 0-15, runs the ten
 *       gates and decides CALL / PUT / WAIT. The instance's FILE READERS are replaced by point-in-time readers of the
 *       historical data (chainOf, chainAgo, dailyAtr, lotOf, sessionsTo, eventDays, spotAt, measured): the rule code
 *       is the live code, only where its inputs come from changes. Signal = the first 5-min close at which the row's
 *       Side is CALL or PUT (score ≥ score.trade_min, every gate PASS).
 *   F2 / F3 / F7  iv-oi-ema boardLottery logic, per closed 5-min candle: potentialX (row.expMove from rowFor) →
 *       potentialBucket (2X: ≥ 2 and |delta| ≥ 0.30; 5X: ≥ 5 and ≥ 0.10; LOTTERY ≥ 25, measure only).
 *   F4  oi-mismatch.js MismatchDetector (the live detector) fed one chain snapshot per closed 5-min candle; types 1-9,
 *       strength ≥ mismatch.alert_min_strength, each type a separate family; the trade side = the detection's
 *       `expect` (type 5 has none → events only).
 *   F5  writing-flow.js WritingFlow (the live store) fed the same snapshots + 1-min spot; detections() kind 'covering'
 *       (CSC / PSC strength ≥ alert_covering_strength within wall_near_atr × ATR of spot): CSC → CE, PSC → PE.
 *   F6  High-Low zones: NOT BUILT → "pending".
 *   B0  same underlying, same entry candle, same moneyness, SIDE drawn by a seeded coin (20 draws per trade).
 * Simulation: bt-phase4-sim.js (tested). Statistics, folds and the decision: this file (pure parts tested).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const os = require('os');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const DATA = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-data.js');
const SIM = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-sim.js');

const P4 = path.join(ROOT, 'bt-data', 'phase4');
const IST = 330 * 60000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const hhmm = (s) => Number(String(s).slice(0, 2)) * 60 + Number(String(s).slice(3, 5));
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r4 = (v) => (isNum(v) ? Math.round(v * 1e4) / 1e4 : null);

/* ── the study's own definitions (pre-registered in docs/218 §2 before the run; not trading thresholds) ── */
const STUDY = Object.freeze({
  from: '2025-10-10', to: '2026-10-09',
  folds: [
    { id: 1, train: ['2025-10-10', '2026-04-09'], test: ['2026-04-10', '2026-06-09'] },
    { id: 2, train: ['2025-12-10', '2026-06-09'], test: ['2026-06-10', '2026-08-09'] },
    { id: 3, train: ['2026-02-10', '2026-08-09'], test: ['2026-08-10', '2026-10-09'] },
  ],
  minCoverage: process.env.PHASE4_MINCOV !== undefined ? Number(process.env.PHASE4_MINCOV) : 0.80,   // < 80 % covered sessions → excluded (owner); the env override is for smoke tests only
  b0Draws: 20, b0Seed: 218,
  minN: 30, minPf: 1.3, minClusters: 30,   // decision; minClusters = distinct underlying-days (pre-registered)
  tfMin: 5, tick: 0.05,
  dedupeMin: 15,                // F5 covering: one trade per (class, strike) per 15 min (alerts.dedupe_min)
});

/* ═════════════════════════ pure helpers (tested in test/phase4-sim.test.js) ═════════════════════════ */
/** candles of one contract strictly after the signal candle (start > sigT) */
function pathAfter(bars, sigT) { return bars.filter((b) => b.t > sigT); }
/** the CLOSED candle that ends exactly at `endMs` (start = endMs − 5 min), or null */
function barEndingAt(bars, endMs, tfMin = 5) { const t = endMs - tfMin * 60e3; for (const b of bars) if (b.t === t) return b; return null; }
/** 32-bit FNV-1a */
function hash32(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
/** B0: n seeded coin flips for one entry (key = family|sym|day|time) → ['CE'|'PE', …] */
function b0Sides(key, n = STUDY.b0Draws, seed = STUDY.b0Seed) { const rnd = SIM.mulberry32(hash32(`${seed}|${key}`)); const out = []; for (let i = 0; i < n; i++) out.push(rnd() < 0.5 ? 'CE' : 'PE'); return out; }
/** the automatic decision (owner STEP 6 + the pre-registered independence floor) */
function decide(f, b0) {
  const why = [];
  if (!(f.n >= STUDY.minN)) why.push(`n ${f.n} < ${STUDY.minN}`);
  if (!(isNum(f.pf) && f.pf >= STUDY.minPf)) why.push(`PF ${isNum(f.pf) ? f.pf.toFixed(2) : '—'} < ${STUDY.minPf}`);
  const beats = b0 && isNum(f.pf) && isNum(b0.pf) && isNum(f.exp) && isNum(b0.exp) && f.pf > b0.pf && f.exp > b0.exp;
  if (!beats) why.push(`does not beat B0 (PF ${isNum(f.pf) ? f.pf.toFixed(2) : '—'} vs ${b0 && isNum(b0.pf) ? b0.pf.toFixed(2) : '—'}, ₹/trade ${isNum(f.exp) ? Math.round(f.exp) : '—'} vs ${b0 && isNum(b0.exp) ? Math.round(b0.exp) : '—'})`);
  if (!(f.days >= STUDY.minClusters)) why.push(`${f.days} underlying-days < ${STUDY.minClusters}`);
  return { decision: why.length ? 'INFO ONLY' : 'PAPER ON', why };
}
const foldOf = (day) => { for (const f of STUDY.folds) if (day >= f.test[0] && day <= f.test[1]) return f.id; return 0; };
/* A12 (2026-10-11, PLAN-B option C, tools/a12-timeframes.js): PHASE4_TF = 15 | 60 decides on CLOSED 15-/60-min candles.
   Unset (or 5) → every code path below is the original one (default behaviour unchanged, proven by a re-run hash).
   Pre-registered (reports/a8-a12-2026-10-11.md): main_tf = TF, confirm_tf = 60; stores fed every 5 min as live;
   decisions only at TF closes; F4/F5 act at the TF close on detections inside (t − TF, t]; SL / targets on the
   contract's 5-min path (price levels); trail = a CLOSED TF candle of the underlying against EMA21 / Supertrend; square-off 15:15. */
const TF = Number(process.env.PHASE4_TF) > 5 ? Number(process.env.PHASE4_TF) : 5;
const CONF_TF = TF === 5 ? 15 : 60;

/* ═════════════════════════ live modules (loaded lazily so the tests stay light) ═════════════════════════ */
let L = null;
function live() {
  if (L) return L;
  const IOE = require(path.join(ROOT, 'iv-oi-ema.js'));
  const CFGMOD = require(path.join(ROOT, 'ema-scanner', 'config.js'));
  const OC = require(path.join(ROOT, 'option-config.js'));
  const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
  const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
  const SG = require(path.join(ROOT, 'ema-scanner', 'signals.js'));
  const MM = require(path.join(ROOT, 'oi-mismatch.js'));
  const WF = require(path.join(ROOT, 'writing-flow.js'));
  const RAW = JSON.parse(fs.readFileSync(CFGMOD.DEFAULT_FILE, 'utf8'));
  const LAYER = CFGMOD.applyOptionSystem(RAW, OC.load());
  LAYER.raw.ivoi.enabled = false;              // the scanner's OWN IV/OI gate is not used: iv-oi-ema scores IV/OI itself
  const scfg = CFGMOD.validate(LAYER.raw);
  const ocfg = IOE.loadConfig();
  L = { IOE, C, I, SG, MM, WF, scfg, ocfg, CH: require(path.join(ROOT, 'charges.js')) };
  return L;
}
function cfgHash() {
  const f = path.join(ROOT, 'config', 'option-system.json');
  return require('crypto').createHash('sha1').update(fs.readFileSync(f)).digest('hex');
}

/* ═════════════════════════ per-day data views ═════════════════════════ */
/** 1-min rows → 5-/15-min OHLCV bars (09:15-aligned), closed by construction (historical) */
function agg(rows, tf) {
  const out = []; let cur = null;
  for (const r of rows) {
    const slot = 555 + tf * Math.floor((r.m - 555) / tf); if (r.m < 555 || r.m >= 930) continue;
    const t = r.ts - (r.m - slot) * 60e3;
    if (!cur || cur.t !== t) { cur = { t, m: slot, o: r.open, h: r.high, l: r.low, c: r.close, v: isNum(r.volume) ? r.volume : null }; out.push(cur); }
    else { cur.h = Math.max(cur.h, r.high); cur.l = Math.min(cur.l, r.low); cur.c = r.close; if (isNum(r.volume)) cur.v = (cur.v || 0) + r.volume; }
  }
  return out;
}
/** spot = close of the last 1-min bar that ENDED by t (≤ 5 min old) */
function spotAt(rows, t) { let best = null; for (const r of rows) { if (r.ts + 60e3 <= t) best = r; else break; } return best && t - (best.ts + 60e3) <= 5 * 60e3 ? best.close : null; }

/**
 * The chain at decision time t from the fetched contracts: every strike with a candle ENDING at t.
 * leg: { ltp (that close), oi, iv (percent), vol (cumulative day volume to t, units), bid / ask (MODELLED from the
 * measured spread, docs/218 §3), delta null (rowFor computes BS with r = 0, as live when the feed has no delta) }.
 */
function chainAt(sym, D, t, ctx) {
  const st = t - 5 * 60e3;
  const strikes = new Map();
  for (const [key, bars] of D.legs) {
    const [type, ks] = key.split('|'); const k = Number(ks);
    let b = null, vol = 0, traded = false;
    for (const x of bars) { if (x.t > st) break; if (isNum(x.v)) { vol += x.v; if (x.v > 0) traded = true; } if (x.t === st) b = x; }
    if (!b || !(b.c > 0)) continue;
    const row = strikes.get(k) || { k, ce: null, pe: null };
    const sp = DATA.spreadPct(sym, { otmSteps: ctx.otmSteps(type, k, t), calendarDte: ctx.calDte, tradingDte: ctx.sessionsLeft });
    const half = isNum(sp.pct) ? sp.pct / 200 : null;
    const leg = { ltp: b.c, oi: isNum(b.oi) ? b.oi : null, iv: b.iv > 0 ? b.iv : null, vol, traded, delta: null, thetaDay: null, prevClose: null,
      bid: half !== null ? b.c * (1 - half) : null, ask: half !== null ? b.c * (1 + half) : null };
    row[type === 'CE' ? 'ce' : 'pe'] = leg; strikes.set(k, row);
  }
  const list = [...strikes.values()].sort((a, b) => a.k - b.k);
  return { at: t, spot: ctx.spot, expiry: ctx.expiry, strikes: list, src: 'Dhan rollingoption 5-min (historical)' };
}

/* ═════════════════════════ the index context (NIFTY market, sector rows, RS) ═════════════════════════ */
function indexContext(sym) {
  const { C, I, scfg } = live();
  const spot = DATA.loadSpot1m(sym);
  const days = [...spot.keys()].sort();
  const all = []; for (const d of days) for (const r of spot.get(d)) all.push(r);
  const b15 = agg(all, CONF_TF); const full = I.computeAll(b15.map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: 0 })), scfg);
  const prevClose = new Map(); let last = null;
  for (const d of days) { const a = spot.get(d); if (last !== null) prevClose.set(d, last); if (a.length) last = a[a.length - 1].close; }
  return {
    spot,
    side15At(t) { let j = -1; for (let i = 0; i < b15.length; i++) { if (b15[i].t + CONF_TF * 60e3 <= t) j = i; else break; } if (j < 0) return null; const f = full.series.emaFast[j], s = full.series.emaSlow[j]; return isNum(f) && isNum(s) ? (f > s ? 'UP' : f < s ? 'DOWN' : null) : null; },
    chgPctAt(t) { const d = ymd(t); const pc = prevClose.get(d); const s = spotAt(spot.get(d) || [], t); return pc > 0 && s > 0 ? (s - pc) / pc * 100 : null; },
  };
}

/* ═════════════════════════ one underlying ═════════════════════════ */
function processUnderlying(sym, IDX, log = () => {}) {
  const { IOE, C, I, SG, MM, WF, scfg, ocfg } = live();
  const isIndex = DATA.INDICES.includes(sym);
  const t0 = Date.now();
  const spot = DATA.loadSpot1m(sym);
  const opt = DATA.loadOptions(sym);
  const winDays = DATA.tradingDays().filter((d) => d >= (process.env.PHASE4_FROM || STUDY.from) && d <= (process.env.PHASE4_TO || STUDY.to));
  /* coverage: a session counts when the spot has ≥ 300 minutes and the ATM CE and PE each have ≥ 40 candles */
  const covered = winDays.filter((d) => {
    const s = spot.get(d), D = opt.days.get(d); if (!s || s.length < 300 || !D) return false;
    let ce = 0, pe = 0; for (const [t, k] of D.atm) { const c = D.legs.get(`CE|${k}`), p = D.legs.get(`PE|${k}`); if (c && c.some((b) => b.t === t)) ce++; if (p && p.some((b) => b.t === t)) pe++; }
    return ce >= 40 && pe >= 40;
  });
  const coverage = { sym, kind: isIndex ? 'index' : 'stock', sessions: winDays.length, covered: covered.length, pct: winDays.length ? covered.length / winDays.length : 0, optionFiles: opt.files, optionBars: opt.bars, dupConflicts: opt.dupConflicts, newerThanAsOf: opt.newerThanAsOf || 0 };
  const out = { sym, coverage, trades: [], b0: [], events: { F1: 0, F2: 0, F3: 0, F7: 0, F4: {}, F5: 0, F4noSide: 0 }, skips: {}, ms: 0, f1diag: { validCrossRows: 0, shown: {}, wait: {} }, mmSkips: null };
  /* strike-band exclusions of F2 / F3 / F7 (live boardLottery band, 2026-10-11): candidate events, and contract-days first seen outside the band */
  const band = out.band = { n: isIndex ? live().ocfg.universe.index_strikes_each_side : live().ocfg.universe.stock_strikes_each_side, events: {}, contracts: {} };
  const skip = (k) => { out.skips[k] = (out.skips[k] || 0) + 1; };
  if (coverage.pct < STUDY.minCoverage) { out.excluded = true; out.ms = Date.now() - t0; return out; }
  const covSet = new Set(covered);

  /* ── daily ATM IV history from the 15:00 candle (the iv-snapshot convention), prior days only at use ── */
  const ivHist = [];
  for (const d of [...opt.days.keys()].sort()) {
    const D = opt.days.get(d); const t1500 = dayStart(d) + 900 * 60e3; const k = D.atm.get(t1500); if (!isNum(k)) continue;
    const c = (D.legs.get(`CE|${k}`) || []).find((b) => b.t === t1500), p = (D.legs.get(`PE|${k}`) || []).find((b) => b.t === t1500);
    const ce = c && c.iv > 0 ? c.iv : null, pe = p && p.iv > 0 ? p.iv : null;
    ivHist.push({ date: d, iv: ce && pe ? (ce + pe) / 2 : (ce || pe || null), ce, pe, straddle: c && p ? c.c + p.c : null });
  }

  /* ── underlying 5-min series over all days: trail EMA21 + Supertrend(10,3) (option_trade.trail) ── */
  const allRows = []; for (const d of [...spot.keys()].sort()) for (const r of spot.get(d)) allRows.push(r);
  const u5 = agg(allRows, 5);
  const u5i = new Map(u5.map((b, i) => [b.t, i]));
  const ema21 = I.ema(u5.map((b) => b.c), ocfg.ema.slow, scfg.indicators.emaSeed);
  const st = I.supertrend(u5.map((b) => ({ h: b.h, l: b.l, c: b.c })), ocfg.indicators.supertrend_period, ocfg.indicators.supertrend_mult);
  let trailFor = (type) => (bar) => {
    const i = u5i.get(bar.t); if (i === undefined) return false;
    const c = u5[i].c, e = ema21[i], d = st.dir[i];
    const emaX = isNum(e) ? (type === 'CE' ? c < e : c > e) : false;
    const stX = d ? (type === 'CE' ? d === 'DOWN' : d === 'UP') : false;
    return emaX || stX;
  };
  if (TF !== 5) {   /* A12: the trail is judged only at the END of a closed TF candle of the underlying */
    const uT = agg(allRows, TF), uTi = new Map(uT.map((b, i) => [b.t, i]));
    const eT = I.ema(uT.map((b) => b.c), ocfg.ema.slow, scfg.indicators.emaSeed);
    const sT = I.supertrend(uT.map((b) => ({ h: b.h, l: b.l, c: b.c })), ocfg.indicators.supertrend_period, ocfg.indicators.supertrend_mult);
    trailFor = (type) => (bar) => {
      const i = uTi.get(bar.t + 5 * 60e3 - TF * 60e3); if (i === undefined) return false;
      const c = uT[i].c, e = eT[i], d = sT.dir[i];
      const emaX = isNum(e) ? (type === 'CE' ? c < e : c > e) : false;
      const stX = d ? (type === 'CE' ? d === 'DOWN' : d === 'UP') : false;
      return emaX || stX;
    };
  }

  /* ── the live row builder with point-in-time readers ── */
  const inst = new IOE.IvOiEma({ fetch: async () => { throw new Error('no HTTP in the backtest'); }, charges: require(path.join(ROOT, 'charges.js')).roundTripCharges, writingFlow: null, reversal: null, calendar: null, registry: null, config: ocfg });
  let CUR = null;   // the current decision context (set before every rowFor call)
  inst.chainOf = () => CUR.chain;
  inst.chainAgo = (s, ii, at, mins) => CUR.chainAgo(mins);
  inst.dailyAtr = () => CUR.atrD;
  inst.lotOf = () => ({ lot: CUR.lot, src: CUR.lotSrc });
  inst.sessionsTo = (day, expiry) => DATA.sessionsTo(day, expiry);
  inst.eventDays = (s, day) => DATA.eventDays(s, day);
  inst.spotAt = (s, ii, ms) => (isNum(ms) ? spotAt(spot.get(ymd(ms)) || [], ms) : null);
  inst.measured = () => ({ measured: false, reason: 'not used in the backtest' });
  const protoOiWindow = IOE.IvOiEma.prototype.oiWindow;
  inst.oiWindow = (s, ii, chain, atmK, X) => protoOiWindow.call(inst, s, true, CUR.chainOi, atmK, X);   // the chain branch on the fetched strikes (both sides)

  /* ── state kept across days, as live persists it ── */
  const engine = new SG.SignalEngine(scfg);
  const kind = isIndex ? 'index' : 'equity';
  let WARM = C.warmupPlan(scfg, kind).intradayCalendarDays;
  if (TF !== 5) {   /* A12: the same warm-up rule (warmup.minBars bars) for the TF and confirm timeframes */
    const dl = (kind === 'equity' ? scfg._derived.equityEndMin : scfg._derived.closeMin) - scfg._derived.openMin;
    WARM = Math.max(WARM, ...[TF, CONF_TF].map((tf) => Math.ceil(Math.ceil(scfg.warmup.minBars / Math.floor(dl / tf)) * scfg.warmup.calendarDaysPerTradingDay)));
  }
  const ocfgTF = TF === 5 ? ocfg : { ...ocfg, candles: { ...ocfg.candles, main_tf: TF, confirm_tf: CONF_TF } };   // rowFor reads X.cfg
  const lagMs = scfg.candles.finalizeLagSec * 1000;
  const lastDecMin = isIndex ? scfg._derived.closeMin : scfg._derived.equityEndMin;
  const mmDir = path.join(os.tmpdir(), `phase4-mm-${process.pid}`);
  const det = new MM.MismatchDetector({ dir: mmDir, sweepDir: mmDir, noSpawn: true, now: () => 0 });
  det.recordAlert = () => {};                       // no outcome files: the backtest measures outcomes itself
  const mmMin = ocfg.mismatch.alert_min_strength;
  const allDays = [...spot.keys()].sort();
  const dailyRows = DATA.dailyBefore(sym, '2099-01-01', isIndex ? spot : null);

  for (const D of winDays) {
    if (DATA.MUHURAT.has(D)) continue;
    const rowsD = spot.get(D) || [];
    /* ── the scanner (bt-ema-scanner-12m.js replay): fresh builder with the warm-up window, one engine kept ── */
    const from = new Date(Date.parse(D + 'T00:00:00Z') - WARM * 86400e3).toISOString().slice(0, 10);
    const warmRows = []; for (const d of allDays) if (d >= from && d <= D) for (const r of spot.get(d)) warmRows.push(r);
    if (!rowsD.length) { skip('no spot that day'); continue; }
    const B = new C.CandleBuilder(scfg, sym); B.upsert1m(warmRows);
    const tEnd = Date.parse(`${D}T16:00:00+05:30`);
    const bars5 = B.build(TF, tEnd).filter((x) => x.day <= D);
    const b15 = B.build(CONF_TF, tEnd).filter((x) => x.day <= D);
    if (bars5.length < 2) { skip('too few 5-min bars'); continue; }
    const full5 = I.computeAll(bars5, scfg), full15 = I.computeAll(b15, scfg);
    const daily = SG.dailyContext(dailyRows.filter((r) => r.day < D).map((r) => ({ day: r.day, close: r.close })), D, scfg);
    const orb = C.orb(B.bars1m(), D, scfg);
    const evToday = isIndex ? false : DATA.eventDays(sym, D) === 0;
    const cards = [];
    for (let i = 1; i < bars5.length; i++) {
      const bar = bars5[i]; if (bar.day !== D) continue;
      const end = C.barEnd(bar); if (minOf(end) > lastDecMin) continue;
      const f = B.finality(bar); if (!f.final || f.gap) continue;
      if (!SG.crossAt(full5.series.emaFast, full5.series.emaSlow, i)) continue;
      const r = engine.onBars({ symbol: sym, kind, tf: TF, bars: bars5.slice(0, i + 1), ind: { series: full5.series, warm: i + 1 >= scfg.warmup.minBars, bars: i + 1, last: {} },
        t15: SG.trendContext(b15, end, scfg), daily, nowMs: end + lagMs, ctx: { banned: isIndex ? null : false, eventToday: evToday, news: null, orb, ivoi: null } });
      if (!r) continue;
      cards.push({ ...r.card, tf: TF, news: null });
    }
    const Dopt = opt.days.get(D);
    if (!covSet.has(D) || !Dopt) { skip('session not covered (spot or ATM option data missing)'); continue; }
    const ex = DATA.expiryOn(sym, D), lt = DATA.lotOn(sym, D);
    const expiry = ex.expiry, lot = lt.lot;
    if (!expiry) { skip('expiry unknown'); continue; }
    if (!(lot > 0)) { skip('lot unknown'); continue; }
    const sessionsLeft = DATA.sessionsTo(D, expiry);
    const calDte = Math.round((Date.parse(expiry) - Date.parse(D)) / 86400e3);
    const atrD = IOE.atrWilder(dailyRows.filter((r) => r.day < D).slice(-60).map((r) => ({ h: r.high, l: r.low, c: r.close })), 14);
    const prevClose = (() => { const pd = DATA.prevDay(D); if (isIndex) { const a = spot.get(pd) || []; return a.length ? a[a.length - 1].close : null; } const r = DATA.loadEquityDaily().get(sym); const x = r ? r.find((y) => y.day === pd) : null; return x ? x.close : null; })();
    const steps = Dopt.strikes; let step = null; for (let i = 1; i < steps.length; i++) { const d = steps[i] - steps[i - 1]; if (d > 0 && (step === null || d < step)) step = d; }
    const atmAt = (t) => { const k = Dopt.atm.get(t - 5 * 60e3); if (isNum(k)) return k; const s = spotAt(rowsD, t); if (!isNum(s) || !steps.length) return null; return steps.reduce((a, k2) => (Math.abs(k2 - s) < Math.abs(a - s) ? k2 : a), steps[0]); };
    const otmSteps = (type, k, t) => { const a = atmAt(t); if (!isNum(a) || !step) return 0; return Math.round((type === 'CE' ? k - a : a - k) / step); };
    const bhavOi = isIndex ? null : DATA.prevDayOi(sym, D);
    /* writing-flow: a fresh store for the day (its baseline is the day's own windows, as live) */
    const wf = new WF.WritingFlow({ dir: mmDir, blastMinDir: mmDir, sweepDir: mmDir, readOnly: true, lotOf: () => lot, now: () => 0 });
    wf.setDay(D);
    for (const r of rowsD) wf._applySnap({ sym, at: r.ts, spot: r.close, rows: [] });
    const ivObs = [];
    const u5day = new Map(agg(rowsD, 5).map((b) => [b.t, b]));
    const decided = new Set(), f2seen = new Set(), f5last = new Map(), bandOut = new Map();
    const chainCache = new Map();
    const chainFor = (t) => { if (chainCache.has(t)) return chainCache.get(t); const ch = chainAt(sym, Dopt, t, { spot: spotAt(rowsD, t), expiry, otmSteps, calDte, sessionsLeft }); chainCache.set(t, ch); return ch; };
    let i5 = -1;
    let pendMM = [], pendF5 = [], actMM = [], actF5 = [];
    for (let tm = 560; tm <= 915; tm += 5) {
      const t = dayStart(D) + tm * 60e3;
      const ch = chainFor(t);
      const S = ch.spot;
      /* feed the live stores with what was known at t */
      if (ch.strikes.length && isNum(S)) {
        wf._applySnap({ sym, at: t - 60e3, spot: S, rows: ch.strikes.map((s) => [s.k, s.ce ? s.ce.oi : null, s.ce ? s.ce.ltp : null, s.pe ? s.pe.oi : null, s.pe ? s.pe.ltp : null]) });
        det._push({ src: 'chain', sym, at: t, spot: S, strikes: ch.strikes.map((s) => ({ k: s.k, ce: s.ce ? s.ce.oi : null, pe: s.pe ? s.pe.oi : null })) });
      }
      const mm = det.evaluate(t, { minStrength: mmMin, lookbackMin: ocfg.oi.window_min });
      /* ATM IV observation (the scanner's point-in-time IV record): mean of the ATM CE / PE candle ending at t */
      const ak = atmAt(t); const ar = isNum(ak) ? ch.strikes.find((s) => s.k === ak) : null;
      if (ar) { const ce = ar.ce && ar.ce.iv, pe = ar.pe && ar.pe.iv; const iv = ce && pe ? (ce + pe) / 2 : (ce || pe || null); if (iv) ivObs.push({ at: t, iv, ce: ce || null, pe: pe || null, src: 'rollingoption' }); }
      while (i5 + 1 < bars5.length && C.barEnd(bars5[i5 + 1]) <= t) i5++;
      if (TF !== 5) {   /* A12: collect the 5-min detections; decide only at a TF close on those inside (t − TF, t] */
        for (const h of mm) if (h.at === t && h.strength >= mmMin) pendMM.push(h);
        let dd = []; try { dd = wf.detections(t + 30e3).detections || []; } catch (_) { dd = []; }
        for (const x of dd) if (x.kind === 'covering' && x.candle.close === t) pendF5.push(x);
        if ((tm - 555) % TF !== 0) continue;
        actMM = pendMM; actF5 = pendF5; pendMM = []; pendF5 = [];
      }
      if (tm < hhmm(ocfg.session.entry_start) || tm > hhmm(ocfg.session.entry_end) || !isNum(S) || !ch.strikes.length) continue;
      if (i5 < 0 || bars5[i5].day !== D) continue;

      /* ── the board row and the scanner's last closed values at t ── */
      const s5f = full5.series.emaFast[i5], s5s = full5.series.emaSlow[i5];
      let lastCrossI = null, lastCross = null; for (let j = i5; j >= 1 && j > i5 - 400; j--) { const c = SG.crossAt(full5.series.emaFast, full5.series.emaSlow, j); if (c) { lastCrossI = j; lastCross = c; break; } }
      let j15 = -1; for (let j = 0; j < b15.length; j++) { if (C.barEnd(b15[j]) <= t) j15 = j; else break; }
      const side15 = j15 >= 0 && isNum(full15.series.emaFast[j15]) && isNum(full15.series.emaSlow[j15]) ? (full15.series.emaFast[j15] > full15.series.emaSlow[j15] ? 'UP' : full15.series.emaFast[j15] < full15.series.emaSlow[j15] ? 'DOWN' : null) : null;
      const chg = isNum(prevClose) && prevClose > 0 ? (S - prevClose) / prevClose * 100 : null;
      const row = { symbol: sym, kind, ltp: S, chgPct: chg, option: null, ageSec: null, warm: true,
        tf: { 5: { side: isNum(s5f) && isNum(s5s) ? (s5f > s5s ? 'UP' : s5f < s5s ? 'DOWN' : null) : null, lastCross, lastCrossEnd: lastCrossI === null ? null : C.barEnd(bars5[lastCrossI]),
          barsSince: lastCrossI === null ? null : i5 - lastCrossI, emaFast: s5f, emaSlow: s5s }, 15: { side: side15 } } };
      const rows = new Map([[sym, row]]);
      for (const ix of ['NIFTY', 'BANKNIFTY', 'FINNIFTY']) if (ix !== sym && IDX[ix]) rows.set(ix, { symbol: ix, kind: 'index', chgPct: IDX[ix].chgPctAt(t), tf: { [CONF_TF]: { side: IDX[ix].side15At(t) } } });
      const lastV = { tf: { 5: { last: { relVol: full5.series.relVol[i5], vwap: full5.series.vwap[i5], close: bars5[i5].c, atr: full5.series.atr[i5] } }, 15: { last: { atr: j15 >= 0 ? full15.series.atr[j15] : null } } } };
      const chainOi = { ...ch, strikes: ch.strikes.filter((s) => s.ce && s.pe && isNum(s.ce.oi) && isNum(s.pe.oi)) };
      let chainW = ch;
      if (bhavOi && bhavOi.expiry === expiry) {   // walls: intraday OI for fetched strikes + the previous session's EOD OI for the others (stocks)
        const have = new Set(ch.strikes.map((s) => s.k)); const extra = [];
        for (const [k, o] of bhavOi.strikes) if (!have.has(k)) extra.push({ k, ce: isNum(o.ce) ? { oi: o.ce, ltp: null } : null, pe: isNum(o.pe) ? { oi: o.pe, ltp: null } : null, eod: true });
        chainW = { ...ch, strikes: [...ch.strikes, ...extra].sort((a, b) => a.k - b.k) };
      }
      CUR = { chain: chainW, chainOi, chainAgo: (mins) => { const c0 = chainFor(t - mins * 60e3); return { ...c0, strikes: c0.strikes.filter((s) => s.ce && s.pe && isNum(s.ce.oi) && isNum(s.pe.oi)) }; }, atrD, lot, lotSrc: lt.src };
      let wrows = []; try { wrows = wf.board({ tfs: [ocfg.candles.main_tf], scope: 'last', upto: t }).rows; } catch (_) { wrows = []; }
      if (TF !== 5) { row.tf = { [CONF_TF]: row.tf[15], [TF]: row.tf[5] }; lastV.tf = { [CONF_TF]: lastV.tf[15], [TF]: lastV.tf[5] }; }
      const X = { t, m: tm, day: D, cfg: ocfgTF, board: { at: new Date(t).toISOString() }, rows, last: new Map([[sym, lastV]]),
        cards: new Map([[sym, cards.filter((c) => c.barEnd <= t)]]), iv: new Map([[sym, ivObs.slice()]]), ivHist: new Map([[sym, ivHist.filter((r) => r.date < D)]]),
        alerts: [], writing: wrows, stock: null, index: null };
      let R = null;
      try { R = inst.rowFor(sym, X); } catch (e) { skip(`rowFor threw: ${String(e.message).slice(0, 80)}`); }
      if (R && R.ema && R.ema.valid === true && foldOf(D) > 0) {   /* F1 diagnostics (out-of-sample days): why a valid cross stayed WAIT (every gate / score reason counted) */
        out.f1diag.validCrossRows++; out.f1diag.shown[R.score.shown] = (out.f1diag.shown[R.score.shown] || 0) + 1;
        for (const w of R.waitReasons || []) { const k = String(w).split(':')[0].replace(/\d+(\.\d+)?/g, '#'); out.f1diag.wait[k] = (out.f1diag.wait[k] || 0) + 1; }
      }
      const ivc = IOE.ivContext(ivHist.filter((r) => r.date < D), D, ivObs.length ? ivObs[ivObs.length - 1].iv : null, ocfg.iv.pctile_min_days);
      const common = { sym, kind: isIndex ? 'index' : 'stock', day: D, t, hm: hm(tm), expiry, sessionsLeft, lot, ivPct: ivc.pct, atm: ak, step };
      const trade = (family, type, k, extra) => {
        const legBars = Dopt.legs.get(`${type}|${k}`) || [];
        const sig = barEndingAt(legBars, t);
        if (!sig || !(sig.c > 0)) { skip(`${family}: no candle of ${type} ${k} ending at the signal`); return null; }
        /* the signal candle itself must carry volume: a candle with 0 volume repeats an older price (Dhan forward-fills),
           and nobody can buy at it — measured on the cache: ~25 % of illiquid ATM±1 stock candles have v = 0 */
        if (!(sig.v > 0)) { skip(`${family}: signal candle not traded (stale price)`); return null; }
        const p = pathWithModel(legBars, sig, type, k, expiry, u5day, IOE, ocfg);
        const sp = DATA.spreadPct(sym, { otmSteps: otmSteps(type, k, t), calendarDte: calDte, tradingDte: sessionsLeft });
        const simArgs = { ref: sig.c, half: sp.pct / 200, tick: STUDY.tick, slipTicks: ocfg.option_trade.slippage_ticks, lot, capital: ocfg.option_trade.capital_per_trade,
          cfg: { slPct: ocfg.option_trade.sl_pct, targetPct: ocfg.option_trade.target_pct, partialPct: ocfg.option_trade.partial_book_pct, partialQtyPct: ocfg.option_trade.partial_book_qty_pct, squareOffMin: hhmm(ocfg.session.square_off), tfMin: 5 },
          trail: trailFor(type), entryMs: t };
        const r = SIM.simulate({ ...simArgs, path: p.path });
        /* sensitivity: the same exits judged on candle CLOSES only (no intra-candle high / low) */
        const rc = SIM.simulate({ ...simArgs, path: p.path.map((b) => ({ ...b, o: b.c, h: b.c, l: b.c })) });
        return { ...common, family, type, strike: k, moneyness: otmSteps(type, k, t), spreadPct: r2(sp.pct), modelledBars: p.modelled, ...extra, sim: r,
          closeOnly: rc.skipped ? null : { netRs: rc.netRs, R: rc.R, exitWhy: rc.exitWhy } };
      };
      const addTrade = (family, type, k, extra) => {
        const tr = trade(family, type, k, extra); if (!tr) return;
        out.trades.push(tr);
        /* B0: same entry candle and moneyness, seeded side */
        const sides = b0Sides(`${family}|${sym}|${D}|${tm}|${k}`);
        const mk = (side) => { if (side === type) return tr; const k2 = isNum(ak) && step ? (side === 'CE' ? ak + tr.moneyness * step : ak - tr.moneyness * step) : null; return isNum(k2) ? trade(`B0:${family}`, side, k2, { b0Of: family }) : null; };
        const alt = { [type]: tr };
        for (const sd of sides) { if (!(sd in alt)) alt[sd] = mk(sd); const b = alt[sd]; out.b0.push(b ? { family, sym, day: D, t, side: sd, sim: b.sim, closeOnly: b.closeOnly, kind: tr.kind } : { family, sym, day: D, t, side: sd, sim: null, kind: tr.kind }); }
      };

      /* ── F1: the live row's Side ── */
      if (R && (R.side === 'CALL' || R.side === 'PUT')) {
        const key = `${R.dir}|${R.ema.crossEnd}`;
        if (!decided.has(key)) {
          decided.add(key); out.events.F1++;
          const type = R.side === 'CALL' ? 'CE' : 'PE';
          const atmL = R.legs && R.legs.atm, otmL = R.legs && R.legs.otm1;
          if (atmL && isNum(atmL.strike)) addTrade('F1', type, atmL.strike, { score: R.score.shown, scoreRaw: R.score.raw, leg: 'ATM' });
          if (otmL && isNum(otmL.strike)) addTrade('F1-OTM1', type, otmL.strike, { score: R.score.shown, scoreRaw: R.score.raw, leg: 'OTM1' });
        }
      }
      /* ── F2 / F3 / F7: boardLottery logic on the fetched strikes ── */
      const em = R && R.expMove ? R.expMove.pts : null;
      if (isNum(em)) {
        const tEnd = IOE.yearsToExpiry(Math.max(t, dayStart(D) + hhmm(ocfg.session.square_off) * 60e3), expiry, ocfg), T = IOE.yearsToExpiry(t, expiry, ocfg);
        /* the live boardLottery strike band (2026-10-11): only listed strikes within ATM ± universe.{stock|index}_strikes_each_side,
           ATM = the strike nearest the spot, distance counted in ladder positions (the day's strike ladder = Dopt.strikes).
           A candidate outside the band is not traded and NOT marked seen (live would take it once it enters the band). */
        const nBand = isIndex ? ocfg.universe.index_strikes_each_side : ocfg.universe.stock_strikes_each_side;
        const ladder = Dopt.strikes; let nearI = 0; for (let i = 1; i < ladder.length; i++) if (Math.abs(ladder[i] - S) < Math.abs(ladder[nearI] - S)) nearI = i;
        const ladderI = new Map(ladder.map((k, i) => [k, i]));
        for (const s of ch.strikes) for (const type of ['CE', 'PE']) {
          const Lg = s[type === 'CE' ? 'ce' : 'pe']; if (!Lg || !(Lg.ltp > 0) || !(Lg.iv > 0) || !Lg.traded) continue;
          const g = isNum(T) ? IOE.bs({ S, K: s.k, T, iv: Lg.iv, type }) : null; const delta = g ? g.delta : null;
          const px1 = IOE.potentialX({ spot: S, strike: s.k, type, iv: Lg.iv, tEnd, move: em, premium: Lg.ltp });
          const prob = isNum(delta) ? Math.abs(delta) : null, bucket = IOE.potentialBucket(px1, prob, ocfg); if (!bucket) continue;
          const fam = bucket === '2X' ? 'F2' : bucket === '5X' ? 'F3' : 'F7';
          const k2 = `${fam}|${type}|${s.k}`; if (f2seen.has(k2)) continue;
          const bandSteps = ladderI.has(s.k) ? Math.abs(ladderI.get(s.k) - nearI) : null;
          if (isNum(bandSteps) && bandSteps > nBand) {
            band.events[fam] = (band.events[fam] || 0) + 1;
            if (!bandOut.has(k2)) bandOut.set(k2, { fam, steps: bandSteps, fold: foldOf(D) });
            continue;
          }
          f2seen.add(k2); out.events[fam]++;
          addTrade(fam, type, s.k, { px1: r2(px1), prob: r4(prob), leg: 'board', bandSteps });
        }
      }
      /* ── F4: mismatch detections of this candle ── */
      const mmSeen = new Set();
      for (const h of (TF === 5 ? mm : actMM)) {
        if ((TF === 5 && h.at !== t) || h.strength < mmMin) continue;
        if (TF !== 5) { const kk = `${h.type}|${h.expect}`; if (mmSeen.has(kk)) continue; mmSeen.add(kk); }
        out.events.F4[h.type] = (out.events.F4[h.type] || 0) + 1;
        if (!h.expect) { out.events.F4noSide++; continue; }
        const type = h.expect > 0 ? 'CE' : 'PE';
        if (isNum(ak)) addTrade(`F4.${h.type}`, type, ak, { strength: h.strength, mmType: h.type, leg: 'ATM' });
      }
      /* ── F5: writers covering near spot ── */
      let dets = [];
      if (TF === 5) { try { dets = wf.detections(t + 30e3).detections || []; } catch (_) { dets = []; } } else dets = actF5;
      for (const x of dets) {
        if (x.kind !== 'covering' || (TF === 5 && x.candle.close !== t)) continue;
        const dk = `${x.row.cls}|${x.row.strike}`; const last = f5last.get(dk);
        if (isNum(last) && t - last < STUDY.dedupeMin * 60e3) continue;
        f5last.set(dk, t); out.events.F5++;
        const type = x.row.cls === 'CSC' ? 'CE' : 'PE';
        if (isNum(ak)) addTrade('F5', type, ak, { strength: x.row.strength, cls: x.row.cls, wallStrike: x.row.strike, leg: 'ATM' });
      }
    }
    for (const [k2, o] of bandOut) {   /* a contract-day first seen outside the band: did it trade later inside it? */
      const c = band.contracts[o.fam] || (band.contracts[o.fam] = { total: 0, oos: 0, tradedLaterInBand: 0, neverTraded: 0, neverTradedOos: 0, bySteps: {} });
      c.total++; if (o.fold > 0) c.oos++; c.bySteps[o.steps] = (c.bySteps[o.steps] || 0) + 1;
      if (f2seen.has(k2)) c.tradedLaterInBand++; else { c.neverTraded++; if (o.fold > 0) c.neverTradedOos++; }
    }
  }
  out.mmSkips = det.skips;
  out.ms = Date.now() - t0;
  return out;
}

/**
 * The contract's own candles after the signal; a 5-min slot with NO candle of this contract (the strike left the
 * fetched band) is filled by Black-Scholes (r = 0, iv-oi-ema.bs) on the underlying's 5-min OHLC with the contract's
 * last real IV — every such candle is COUNTED (modelled) and the result is reported with and without those trades.
 */
function pathWithModel(legBars, sig, type, k, expiry, um, IOE, ocfg) {
  const real = new Map(pathAfter(legBars, sig.t).map((b) => [b.t, b]));
  const out = []; let modelled = 0, lastIv = sig.iv > 0 ? sig.iv : null;
  const sq = hhmm(ocfg.session.square_off);
  for (let tt = sig.t + 5 * 60e3; minOf(tt) + 5 <= sq; tt += 5 * 60e3) {
    const b = real.get(tt);
    if (b) { if (b.iv > 0) lastIv = b.iv; out.push(b); continue; }
    const u = um.get(tt); if (!u || !lastIv) continue;
    const T = IOE.yearsToExpiry(tt + 5 * 60e3, expiry, ocfg); if (!isNum(T)) continue;
    const px = (S) => { const v = IOE.bs({ S, K: k, T, iv: lastIv, type }); return v ? v.price : null; };
    const o = px(u.o), c = px(u.c), hi = px(type === 'CE' ? u.h : u.l), lo = px(type === 'CE' ? u.l : u.h);
    if (![o, c, hi, lo].every(isNum)) continue;
    out.push({ t: tt, m: minOf(tt), o, h: Math.max(hi, o, c), l: Math.min(lo, o, c), c, modelled: true }); modelled++;
  }
  return { path: out, modelled };
}

module.exports = { STUDY, pathAfter, barEndingAt, b0Sides, decide, hash32, foldOf, agg, spotAt, chainAt, pathWithModel, processUnderlying, indexContext, cfgHash };
if (require.main === module) require(path.join(ROOT, 'bt-phase4-run.js')).main().catch((e) => { console.error(e); process.exitCode = 1; });
