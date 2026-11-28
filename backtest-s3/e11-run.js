#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e11-run.js — E11 ablation runner (pre-registered backtest-s3/STRATEGY-S3-E11.md, FROZEN).
 * S3 backtest only: held data/oneside-store, 0 Dhan, 0 AI, no live change. Kit + oneside/scanner used read-only.
 *
 *   node backtest-s3/e11-run.js --day YYYY-MM-DD   replay one day (B1 STARTING / B2 RUNNING events + outcomes)
 *                                                  -> data-s3/e11/events-<day>.json (checkpoint: skipped if present)
 *   node backtest-s3/e11-run.js --report --days d1,d2   C-a table (base vs RVOL>=1.5) -> reports/s3/E11-result.json
 *
 * Outcome (section 1): +0.5 ATR before -0.5 ATR (side-adjusted) from the event bar close, later bars same day.
 * Neither touched by the day end = UNRESOLVED: counted and shown, excluded from precision (stated in section 6).
 * ATR = Wilder-14 on 15 prior daily {h,l,c} built from the store's own 1-min sessions (section 6 substitute).
 */
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data-s3', 'e11');

/** one daily {h,l,c} row from a 1-min session (null when empty) */
function dailyFrom1m(bars) {
  if (!Array.isArray(bars) || !bars.length) return null;
  let h = -Infinity, l = Infinity;
  for (const b of bars) { if (b.h > h) h = b.h; if (b.l < l) l = b.l; }
  return { h, l, c: bars[bars.length - 1].c };
}

/** first touch of entry +/- 0.5 ATR after index i (exclusive). 1 = target first, 0 = stop first, null = neither.
 *  A bar touching both counts as stop (conservative). */
function firstTouch(bars, i, dir, atr) {
  if (!(atr > 0) || !(dir === 1 || dir === -1) || !bars[i]) return null;
  const entry = bars[i].c, up = entry + 0.5 * atr, dn = entry - 0.5 * atr;
  for (let j = i + 1; j < bars.length; j++) {
    const b = bars[j];
    const hitUp = b.h >= up, hitDn = b.l <= dn;
    if (dir === 1) { if (hitDn) return 0; if (hitUp) return 1; } else { if (hitUp) return 0; if (hitDn) return 1; }
  }
  return null;
}

/** precision row: k/n with Wilson 95 %; cells n < 30 shown as "-" by the renderer */
function precisionRow(outcomes) {
  const xs = outcomes.filter((o) => o === 0 || o === 1);
  const k = xs.reduce((a, b) => a + b, 0), n = xs.length;
  const w = n ? K.stats.wilson(k, n) : null;
  return { n, k, unresolved: outcomes.length - n, precision: n ? k / n : null, ci: w };
}

/** same-count random baseline: for each event pick a random stock (seeded) at the same bar time, same dir. */
function randomBaseline(events, barsBySym, atrBy, draws = 1000, seed = 42) {
  const rnd = K.stats.rng(seed);
  const syms = Object.keys(barsBySym).filter((s) => atrBy[s] > 0).sort();
  const idx = {};
  for (const s of syms) { idx[s] = new Map(); barsBySym[s].forEach((b, i) => idx[s].set(b.t, i)); }
  const sims = [];
  for (let d = 0; d < draws; d++) {
    const out = [];
    for (const e of events) {
      const s = syms[Math.floor(rnd() * syms.length)];
      const i = s ? idx[s].get(e.t) : undefined;
      out.push(i === undefined ? null : firstTouch(barsBySym[s], i, e.dir, atrBy[s]));
    }
    sims.push(precisionRow(out).precision);
  }
  const ok = sims.filter((x) => x !== null).sort((a, b) => a - b);
  return { draws, p95: ok.length ? ok[Math.min(ok.length - 1, Math.floor(0.95 * ok.length))] : null, mean: ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null };
}

/** keep rule (section 5): CI low > base precision AND n >= 100 AND precision > random p95 */
function keepVerdict(base, withCheck, rand) {
  if (!withCheck || withCheck.n < 100 || !withCheck.ci || base.precision === null) return 'NOT KEPT';
  if (!(withCheck.ci.lo > base.precision)) return 'NOT KEPT';
  if (rand && rand.p95 !== null && !(withCheck.precision > rand.p95)) return 'NOT KEPT';
  return 'PROMISING, INSUFFICIENT SPAN';
}

function loadDay(day) {
  const SC = require('../oneside/scanner');
  const { Store } = require('../oneside/store');
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  const syms = fs.readdirSync(path.join(ROOT, 'data', 'oneside-store', 'bars1m')).filter((s) => s !== 'NIFTY').sort();
  const ctxBy = {}, barsBySym = {}, atrBy = {};
  for (const s of syms) {
    const bars = store.readDay(s, day);
    if (!bars) continue;
    const prior = store.priorSessions(s, day, 20);
    ctxBy[s] = SC.buildCtx({ priorSessions: prior, daily15: prior.slice(-15).map(dailyFrom1m).filter(Boolean), sector: null });
    barsBySym[s] = bars.filter((b) => K.istHHMM(b.t) >= 915).sort((a, b) => a.t - b.t);
    atrBy[s] = ctxBy[s].atr;
  }
  return { syms, ctxBy, barsBySym, atrBy };
}

/** section-5 table per base event: base, C-a (relVolume >= 1.5), random baseline for the C-a count */
const CHECKS = {
  'C-a': { label: 'C-a relVolume >= 1.5', pass: (r) => typeof r.relVolume === 'number' && r.relVolume >= 1.5 },
  'C-h': { label: 'C-h no entry after 15:00 (bar close <= 15:00 IST)', pass: (r) => K.istHHMM(r.t + 60e3) <= 1500 },
  /* kit vwapSide = share of the last min(30, n) bars on the VWAP side of the open-to-now direction (kit read-only) */
  'C-d': { label: 'C-d price on VWAP side >= 90 % of last 30 bars (kit vwapSide, same dir)', needsVwap: true,
    pass: (r) => r.fdir === r.dir && typeof r.vwapSide === 'number' && r.vwapSide >= 0.9 },
  /* NIFTY dir = sign(close of the 09:44 bar (closes 09:45) - open of the 09:15 bar). No look-ahead: an event whose
     bar closes before 09:45 IST cannot know it -> fails the check. Flat NIFTY (0) agrees with nothing. */
  'C-b': { label: 'C-b NIFTY first-30-min direction agrees (known only from 09:45 IST)', needsNifty: true,
    pass: (r) => K.istHHMM(r.t + 60e3) >= 945 && (r.niftyDir === 1 || r.niftyDir === -1) && r.niftyDir === r.dir },
};
/** NIFTY first-30-min direction from 1m bars (t = bar open ms); null when 09:15 or 09:44 bar is missing */
function niftyFirst30Dir(bars) {
  const b = (bars || []).slice().sort((x, y) => x.t - y.t);
  const o = b.find((x) => K.istHHMM(x.t) === 915), c = b.find((x) => K.istHHMM(x.t) === 944);
  if (!o || !c || !(o.o > 0) || !(c.c > 0)) return null;
  return Math.sign(c.c - o.o);
}
/* C-c operational reading (S3 20:3x, stated not tuned): at the event bar, count stocks of the SAME NSE sector
   (oneside/sector.js, event stock included) whose close at that same minute is on the event's side of their own
   09:15 open (sign(c - open) === dir). Pass when count >= 5. Bars of that minute only -> no look-ahead.
   Sectors with < 5 stocks in the store can never pass (stated). */
CHECKS['C-c'] = { label: 'C-c sector >= 5 stocks on the same side of their open at the event minute', needsSector: true,
  pass: (r) => typeof r.sectorSame === 'number' && r.sectorSame >= 5 };
function sectorSameCount(ev, dayLd, sectorOf) {
  const sec = sectorOf(ev.symbol);
  if (!sec) return null;
  let n = 0;
  for (const [s, bars] of Object.entries(dayLd.barsBySym)) {
    if (sectorOf(s) !== sec || !bars.length) continue;
    const b = dayLd.idx[s].get(ev.t);
    if (b === undefined) continue;
    const open = bars[0].o, c = bars[b].c;
    if (open > 0 && c > 0 && Math.sign(c - open) === ev.dir) n++;
  }
  return n;
}
function enrichSector(rows, ld) {
  const { sectorOf } = require('../oneside/sector');
  for (const d of Object.keys(ld)) {
    ld[d].idx = {};
    for (const [s, bars] of Object.entries(ld[d].barsBySym)) { ld[d].idx[s] = new Map(); bars.forEach((b, i) => ld[d].idx[s].set(b.t, i)); }
  }
  for (const r of rows) r.sectorSame = sectorSameCount(r, ld[r.day], sectorOf);
}
function enrichNifty(rows, days) {
  const { Store } = require('../oneside/store');
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  const dirBy = {};
  for (const d of days) dirBy[d] = niftyFirst30Dir(store.readDay('NIFTY', d));
  for (const r of rows) r.niftyDir = dirBy[r.day];
  return dirBy;
}
/** event-bar kit features for C-d (atr only matters for moveATR; vwapSide uses bars alone) */
function enrichVwap(rows, ld) {
  for (const r of rows) {
    const bars = ld[r.day].barsBySym[r.symbol] || [];
    const i = bars.findIndex((b) => b.t === r.t);
    const f = i < 1 ? null : K.computeFeatures(bars.slice(0, i + 1), { atr: ld[r.day].atrBy[r.symbol], sigma: null, priorSessions: [] });
    r.vwapSide = f ? f.vwapSide : null; r.fdir = f ? f.dir : null;
  }
}
function report(days, checkId = 'C-a', withB3 = false) {
  const CK = CHECKS[checkId];
  if (!CK) throw new Error(`unknown check ${checkId}`);
  const ev = [], ld = {};
  for (const d of days) {
    const f = path.join(OUT, `events-${d}.json`);
    if (!fs.existsSync(f)) throw new Error(`missing checkpoint ${f} - run --day ${d} first`);
    ev.push(...JSON.parse(fs.readFileSync(f, 'utf8')).rows);
    if (withB3) {
      const f3 = path.join(OUT, `events-b3-${d}.json`);
      if (!fs.existsSync(f3)) throw new Error(`missing checkpoint ${f3} - run --day ${d} --b3 first`);
      ev.push(...JSON.parse(fs.readFileSync(f3, 'utf8')).rows);
    }
    ld[d] = loadDay(d);
  }
  if (CK.needsVwap) enrichVwap(ev, ld);
  if (CK.needsSector) enrichSector(ev, ld);
  const niftyDir = CK.needsNifty ? enrichNifty(ev, days) : undefined;
  const out = { exp: 'E11', check: CK.label, days, kitVersion: K.VERSION, niftyDir, bases: {} };
  for (const [id, state] of [['B1', 'STARTING'], ['B2', 'RUNNING'], ...(withB3 ? [['B3', 'EMA_CROSS']] : [])]) {
    const base = ev.filter((r) => r.state === state);
    const ca = base.filter(CK.pass);
    const bRow = precisionRow(base.map((r) => r.outcome)), cRow = precisionRow(ca.map((r) => r.outcome));
    // random: per day, same count + same minute + same dir; draws pooled by summing per-draw k/n across days
    const sims = [];
    for (let s = 0; s < 1000; s++) sims.push({ k: 0, n: 0 });
    for (const d of days) {
      const evd = ca.filter((r) => r.day === d);
      const rnd = K.stats.rng(42 + days.indexOf(d));
      const syms = Object.keys(ld[d].barsBySym).filter((x) => ld[d].atrBy[x] > 0).sort();
      const idx = {}; for (const x of syms) { idx[x] = new Map(); ld[d].barsBySym[x].forEach((b, i) => idx[x].set(b.t, i)); }
      for (let s = 0; s < 1000; s++) for (const e of evd) {
        const x = syms[Math.floor(rnd() * syms.length)], i = idx[x].get(e.t);
        const o = i === undefined ? null : firstTouch(ld[d].barsBySym[x], i, e.dir, ld[d].atrBy[x]);
        if (o === 0 || o === 1) { sims[s].k += o; sims[s].n++; }
      }
    }
    const ps = sims.filter((x) => x.n).map((x) => x.k / x.n).sort((a, b) => a - b);
    const rand = { draws: 1000, p95: ps.length ? ps[Math.min(ps.length - 1, Math.floor(0.95 * ps.length))] : null, mean: ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null };
    out.bases[id] = { state, base: bRow, withCheck: cRow, delta: bRow.precision !== null && cRow.precision !== null ? cRow.precision - bRow.precision : null, random: rand, verdict: keepVerdict(bRow, cRow, rand) };
  }
  return out;
}

/* B3 base (S3 20:3x): EMA 9/21 on 5-min closes (kit lib/ema.js Ema, TradingView alpha, read-only), 5-min buckets
   aligned to 09:15 IST built from 1m bars (close = last 1m close in the bucket). EMAs are warmed on the prior
   sessions' 5-min closes, so the first cross of the day is a real cross, not a seed artefact. Event = the bucket
   close where sign(fast - slow) flips; t = the last 1m bar of that bucket (entry = its close); dir = new sign. */
function fiveMinCloses(bars) {
  const out = [];
  for (const b of bars) {
    const hm = K.istHHMM(b.t), m = Math.floor(hm / 100) * 60 + (hm % 100);
    if (m < 555) continue;
    const k = Math.floor((m - 555) / 5);
    const last = out[out.length - 1];
    if (last && last.k === k) { last.c = b.c; last.t = b.t; } else out.push({ k, c: b.c, t: b.t });
  }
  return out;
}
function emaCross5m(priorSessions, dayBars) {
  const fast = new K.Ema(9), slow = new K.Ema(21);
  for (const s of priorSessions || []) for (const x of fiveMinCloses(s)) { fast.update(x.c); slow.update(x.c); }
  let prev = fast.value === null ? 0 : Math.sign(fast.value - slow.value);
  const ev = [];
  for (const x of fiveMinCloses(dayBars)) {
    fast.update(x.c); slow.update(x.c);
    const sg = Math.sign(fast.value - slow.value);
    if (sg !== 0 && prev !== 0 && sg !== prev) ev.push({ t: x.t, dir: sg });
    if (sg !== 0) prev = sg;
  }
  return ev;
}
function replayB3(day) {
  const { Store } = require('../oneside/store');
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  const { ctxBy, barsBySym, atrBy } = loadDay(day);
  const rows = [];
  for (const s of Object.keys(barsBySym).sort()) {
    const bars = barsBySym[s];
    const prior = store.priorSessions(s, day, 20).map((p) => p.filter((b) => K.istHHMM(b.t) >= 915).sort((a, b) => a.t - b.t));
    for (const e of emaCross5m(prior, bars)) {
      const i = bars.findIndex((b) => b.t === e.t);
      rows.push({ day, symbol: s, state: 'EMA_CROSS', dir: e.dir, t: e.t, relVolume: null, outcome: i < 0 ? null : firstTouch(bars, i, e.dir, atrBy[s]) });
    }
  }
  return { day, kitVersion: K.VERSION, base: 'B3', stocks: Object.keys(ctxBy).length, rows };
}

function replayOne(day) {
  const SC = require('../oneside/scanner');
  const { syms, ctxBy, barsBySym, atrBy } = loadDay(day);
  const { events } = SC.replayDay(day, ctxBy, barsBySym);
  const rows = [];
  for (const e of events) {
    if (e.state !== 'STARTING' && e.state !== 'RUNNING') continue;
    const bars = barsBySym[e.symbol];
    const i = bars.findIndex((b) => b.t === e.confirmedAtTime);
    rows.push({ day, symbol: e.symbol, state: e.state, dir: e.dir, t: e.confirmedAtTime, relVolume: e.relVolume ?? null,
      outcome: i < 0 ? null : firstTouch(bars, i, e.dir, atrBy[e.symbol]) });
  }
  return { day, kitVersion: K.VERSION, stocks: Object.keys(ctxBy).length, atrMissing: syms.filter((s) => ctxBy[s] && ctxBy[s].atr == null).length, rows };
}

function main() {
  const a = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const day = a('--day');
  if (day && process.argv.includes('--b3')) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('bad --day');
    const f = path.join(OUT, `events-b3-${day}.json`);
    if (fs.existsSync(f)) { console.log(`checkpoint: ${f} exists, skipped`); return; }
    const t0 = Date.now();
    const r = replayB3(day);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(f, JSON.stringify(r));
    const res = r.rows.filter((x) => x.outcome === 0 || x.outcome === 1);
    console.log(`${day} B3: ${r.rows.length} cross events, resolved ${res.length}, target-first ${res.filter((x) => x.outcome === 1).length}, ${Math.round((Date.now() - t0) / 1000)} s -> ${f}`);
    return;
  }
  if (day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('bad --day');
    const f = path.join(OUT, `events-${day}.json`);
    if (fs.existsSync(f)) { console.log(`checkpoint: ${f} exists, skipped`); return; }
    const t0 = Date.now();
    const r = replayOne(day);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(f, JSON.stringify(r));
    console.log(`${day}: ${r.rows.length} base events, ${r.stocks} stocks, ${Math.round((Date.now() - t0) / 1000)} s -> ${f}`);
    return;
  }
  if (process.argv.includes('--report')) {
    const days = String(a('--days') || '').split(',').filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    if (!days.length) throw new Error('need --days d1,d2');
    const r = report(days, a('--check') || 'C-a', process.argv.includes('--b3'));
    const tag = a('--tag') || 'result';
    fs.mkdirSync(path.join(ROOT, 'reports', 's3'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, 'reports', 's3', `E11-${tag}.json`), JSON.stringify(r, null, 1));
    console.log(JSON.stringify(r.bases, (k, v) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : v)));
    return;
  }
  console.log('usage: --day YYYY-MM-DD | --report --days d1,d2 [--tag result]');
}

if (require.main === module) main();
module.exports = { dailyFrom1m, firstTouch, precisionRow, randomBaseline, keepVerdict, report, CHECKS, niftyFirst30Dir, sectorSameCount, fiveMinCloses, emaCross5m };
