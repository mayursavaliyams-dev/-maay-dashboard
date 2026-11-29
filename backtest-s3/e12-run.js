#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e12-run.js — E12 one-side + news backtest, rules FROZEN in backtest-s3/STRATEGY-S3-E12.md (section "FULL PRE-REGISTRATION").
 * Offline: data/oneside-store only, 0 Dhan calls. Events come from oneside/scanner.replayDay (imported read-only, never copied).
 *   node backtest-s3/e12-run.js [--runs 1000] [--max-days N] [--out reports/s3]
 * ATR/noise context = prior REGULAR sessions of the store itself, so a day is usable only with >= 15 prior sessions (the live
 * scanner is DATA_GAP otherwise). That shortens the window; it is stated in the result.
 */
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');
const SC = require('../oneside/scanner');
const { Store, istDay } = require('../oneside/store');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const RUNS = Number(opt('--runs', 1000)), MAX_DAYS = Number(opt('--max-days', 0)), OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
const MIN = 60e3;
const F = Object.freeze({ stopAtr: 0.5, costPct: 0.06, exitHHMM: 1515, seed: 1412, gate: { pf: 1.3, n: 100, monthsPos: 0.7 } });

const SUB = [
  ['E12-01', 'STARTING 09:30-10:00', 'S', (e, h) => e.state === 'STARTING' && h >= 930 && h <= 1000],
  ['E12-02', 'STARTING + RVOL>=1.5 09:30-10:00', 'S', (e, h) => e.state === 'STARTING' && h >= 930 && h <= 1000 && e.relVolume >= 1.5],
  ['E12-03', 'RUNNING 09:30-10:00', 'S', (e, h) => e.state === 'RUNNING' && h >= 930 && h <= 1000],
  ...[10, 11, 12, 13, 14].map((hr, i) => [`E12-0${4 + i}`, `LATE STARTING RVOL>=3 hour ${hr}`, 'S',
    (e, h) => e.state === 'STARTING' && e.relVolume >= 3 && h > 1000 && h <= 1500 && Math.floor(h / 100) === hr]),
  ['E12-09', 'ONE-SIDE lane, news BEFORE', 'ONE-SIDE', null, 'BEFORE'], ['E12-10', 'ONE-SIDE lane, news AFTER', 'ONE-SIDE', null, 'AFTER'],
  ['E12-11', 'ONE-SIDE lane, news NONE', 'ONE-SIDE', null, 'NONE'], ['E12-12', 'LATE lane, news BEFORE', 'LATE ONE-SIDE', null, 'BEFORE'],
  ['E12-13', 'LATE lane, news AFTER', 'LATE ONE-SIDE', null, 'AFTER'], ['E12-14', 'LATE lane, news NONE', 'LATE ONE-SIDE', null, 'NONE'],
  ['E12-15', 'ONE-SIDE ALL', 'ONE-SIDE', null, null, 'ALL'], ['E12-16', 'ONE-SIDE TOP10/day', 'ONE-SIDE', null, null, 'TOP10'],
  ['E12-17', 'LATE ALL', 'LATE ONE-SIDE', null, null, 'ALL'], ['E12-18', 'LATE TOP10/day', 'LATE ONE-SIDE', null, null, 'TOP10'],
];

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function dailyRows(sessions) {
  return sessions.map((b) => ({ h: Math.max(...b.map((x) => x.h)), l: Math.min(...b.map((x) => x.l)), c: b[b.length - 1].c }));
}
/** one trade from entry bar index; returns net % or null */
function trade(bars, closeT, dir, atr) {
  const i = bars.findIndex((b) => b.t >= closeT);
  if (i < 0 || !(atr > 0)) return null;
  const entry = bars[i].o, risk = F.stopAtr * atr, stop = dir > 0 ? entry - risk : entry + risk;
  let exit = null, how = 'EXIT1515', exitT = null;
  for (let j = i; j < bars.length; j++) {
    const b = bars[j];
    if (dir > 0 ? b.l <= stop : b.h >= stop) { exit = dir > 0 ? Math.min(stop, b.o) : Math.max(stop, b.o); how = 'STOP'; exitT = b.t; break; }
    if (K.istHHMM(b.t) >= F.exitHHMM) { exit = b.o; exitT = b.t; break; }
  }
  if (exit === null) { exit = bars[bars.length - 1].c; how = 'LASTBAR(15:14)'; exitT = bars[bars.length - 1].t; }
  const net = dir * (exit - entry) / entry * 100 - F.costPct;
  // entryT/exitT/entry added for T286B (option leg at the same minutes); net/r/how unchanged.
  return { net, r: net / (risk / entry * 100), how, entry, entryT: bars[i].t, exitT };
}
function stats(ts) {
  const n = ts.length; if (!n) return { n: 0 };
  const w = ts.filter((t) => t.net > 0), l = ts.filter((t) => t.net <= 0);
  const gw = w.reduce((a, t) => a + t.net, 0), gl = -l.reduce((a, t) => a + t.net, 0);
  return { n, pf: gl > 0 ? +(gw / gl).toFixed(3) : null, win: +(w.length / n * 100).toFixed(1), meanNet: +(ts.reduce((a, t) => a + t.net, 0) / n).toFixed(4), meanR: +(ts.reduce((a, t) => a + t.r, 0) / n).toFixed(3) };
}
function pfOf(ns) { let gw = 0, gl = 0; for (const x of ns) x > 0 ? gw += x : gl -= x; return gl > 0 ? gw / gl : null; }

function main() {
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  const syms = fs.readdirSync(path.join(store.root, 'bars1m')).filter((s) => s !== 'NIFTY').sort();
  const days = [...new Set(fs.readdirSync(path.join(store.root, 'bars1m', syms[0])).map((f) => f.slice(0, 10)))].sort();
  const regular = days.filter((d) => (store.readDay(syms[0], d) || []).length >= 300 && d !== '2026-11-08');
  const usable = regular.filter((d, i) => i >= 15);   // needs 15 prior regular sessions (ATR14 + noise band)
  const run = MAX_DAYS ? usable.slice(0, MAX_DAYS) : usable;
  const trades = Object.fromEntries(SUB.map((s) => [s[0], []]));
  const pool = {};   // day -> {sym: {bars, atr}} for the random control
  let newsDays = 0, noNewsDays = 0;
  for (const day of run) {
    const ctxBy = {}, bars = {};
    for (const s of syms) {
      const ps = store.priorSessions(s, day, 20);
      ctxBy[s] = SC.buildCtx({ priorSessions: ps, daily15: dailyRows(ps.slice(-15)), sector: null });
      bars[s] = store.readDay(s, day) || [];
    }
    const news = store.readNews(day) || [];
    const hasNews = news.length > 0; hasNews ? newsDays++ : noNewsDays++;
    const { events } = SC.replayDay(day, ctxBy, bars);
    pool[day] = { bars, atr: Object.fromEntries(syms.map((s) => [s, ctxBy[s].atr])) };
    for (const sub of SUB) {
      const [id, , lane, pred, newsKind, rank] = sub;
      let evs = events.filter((e) => (pred ? pred(e, K.istHHMM(e.closeT)) : e.lane === lane)).sort((a, b) => a.closeT - b.closeT);
      const seen = new Set(); evs = evs.filter((e) => (seen.has(e.symbol) ? false : (seen.add(e.symbol), true)));
      if (newsKind) {
        if (!hasNews) continue;   // news UNKNOWN days are excluded from the news split
        evs = evs.filter((e) => {
          const before = news.some((n) => n.sym === e.symbol && n.t <= e.closeT);
          const after = news.some((n) => n.sym === e.symbol && n.t > e.closeT);
          return newsKind === 'BEFORE' ? before : newsKind === 'AFTER' ? !before && after : !before && !after;
        });
      }
      if (rank === 'TOP10') evs = evs.sort((a, b) => (b.score - a.score) || (b.relVolume - a.relVolume) || (a.closeT - b.closeT)).slice(0, 10);
      for (const e of evs) {
        const t = trade(bars[e.symbol], e.closeT, e.dir, ctxBy[e.symbol].atr);
        if (t) trades[id].push({ ...t, day, symbol: e.symbol, entryMin: K.istHHMM(e.closeT) });
      }
    }
  }
  // random control: same trades per day, random stock with valid bars, same entry minute, same stop/exit/cost, random direction
  const rnd = rng(F.seed), result = [];
  for (const sub of SUB) {
    const id = sub[0], ts = trades[id], st = stats(ts);
    const perDay = {}; for (const t of ts) (perDay[t.day] = perDay[t.day] || []).push(t);
    const pfs = [];
    if (ts.length) for (let r = 0; r < RUNS; r++) {
      const ns = [];
      for (const [day, list] of Object.entries(perDay)) {
        const P = pool[day], ok = Object.keys(P.bars).filter((s) => P.bars[s].length > 30 && P.atr[s] > 0);
        for (const t of list) {
          const s = ok[Math.floor(rnd() * ok.length)], hh = String(Math.floor(t.entryMin / 100)), mm = t.entryMin % 100;
          const tgt = P.bars[s].find((b) => K.istHHMM(b.t) >= t.entryMin); if (!tgt) continue;
          const x = trade(P.bars[s], tgt.t, rnd() < 0.5 ? 1 : -1, P.atr[s]); if (x) ns.push(x.net);
        }
      }
      const p = pfOf(ns); if (p !== null) pfs.push(p);
    }
    pfs.sort((a, b) => a - b);
    const p95 = pfs.length ? +pfs[Math.floor(pfs.length * 0.95)].toFixed(3) : null;
    const months = {}; for (const t of ts) months[t.day.slice(0, 7)] = (months[t.day.slice(0, 7)] || 0) + t.net;
    const half = Math.floor(run.length / 2);
    const first = ts.filter((t) => run.indexOf(t.day) < half), second = ts.filter((t) => run.indexOf(t.day) >= half);
    const pass = st.n >= F.gate.n && st.pf >= F.gate.pf && p95 !== null && st.pf > p95;
    result.push({ id, def: sub[1], ...st, randomP95: p95, firstHalf: stats(first), secondHalf: stats(second), months: Object.keys(months).length,
      verdict: !st.n ? 'NO TRADES' : pass ? 'PROMISING, INSUFFICIENT SPAN (months criterion cannot be met)' : 'NO EDGE / INSUFFICIENT n' });
  }
  const out = { study: 'S3-E12 oneside+news', window: { from: run[0] || null, to: run[run.length - 1] || null, sessions: run.length, storeSessions: regular.length, newsDays, noNewsDays },
    caveats: ['survivorship: current F&O list', `small sample: ${run.length} sessions`, 'underlying only; option columns not run', 'news recorded only since recording start'], frozen: F, result };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'E12-result.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ window: out.window, result: result.map((r) => [r.id, r.n, r.pf, r.randomP95, r.verdict]) }, null, 1));
}
if (require.main === module) main();
module.exports = { trade, stats, pfOf, SUB };
