#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e12o-run.js — T286B: first weekly E12 option rerun from held opt1m bars (S3, offline, 0 Dhan calls).
 * Same E12 signals + underlying trade as backtest-s3/e12-run.js (imported, rules FROZEN), then the ATM CE/PE leg of each
 * trade is priced from data/oneside-store/opt1m/<day>/ at the SAME entry/exit minutes (bar open).
 * Option cost: 1 % of premium round trip (STRATEGY-S3-E14.md). Only OPT1M legs enter a PF; STALE / ESTIMATE are counted.
 * Context only: a handful of sessions, no out-of-sample split possible, no edge claim.
 *   node backtest-s3/e12o-run.js [--out reports/s3]
 */
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');
const SC = require('../oneside/scanner');
const { Store } = require('../oneside/store');
const E12 = require('./e12-run');
const L = require('./e12o-lib');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
const OPT_COST = 1;

function dailyRows(sessions) {
  return sessions.map((b) => ({ h: Math.max(...b.map((x) => x.h)), l: Math.min(...b.map((x) => x.l)), c: b[b.length - 1].c }));
}

/** summary of one sub: underlying stats + option label counts + PF over OPT1M legs only */
function summarize(rows) {
  const lc = L.labelCounts(rows.map((r) => r.opt));
  const real = lc.realNets;
  return { underlying: E12.stats(rows.map((r) => r.und)), opt: { OPT1M: lc.OPT1M, STALE: lc.STALE, ESTIMATE: lc.ESTIMATE, total: lc.total,
    pf: real.length ? (E12.pfOf(real) === null ? null : +E12.pfOf(real).toFixed(3)) : null,
    meanNet: real.length ? +(real.reduce((a, x) => a + x, 0) / real.length).toFixed(3) : null } };
}

function main() {
  const t0 = Date.now();
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  const optRoot = path.join(store.root, 'opt1m');
  const ONE = opt('--day', null);   // one day per run (a 4-day pass exceeds 240 s); output E12O-<day>.json
  const optDays = fs.readdirSync(optRoot).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && (!ONE || d === ONE)).sort();
  if (!optDays.length) { console.error(`no opt1m day ${ONE || ''}`); process.exitCode = 2; return; }
  const syms = fs.readdirSync(path.join(store.root, 'bars1m')).filter((s) => s !== 'NIFTY').sort();
  const rows = Object.fromEntries(E12.SUB.map((s) => [s[0], []]));
  const dayInfo = [];
  for (const day of optDays) {
    const files = fs.readdirSync(path.join(optRoot, day)).filter((f) => f.endsWith('.json'));
    const cache = {};
    const readBars = (f) => {
      if (!(f in cache)) { try { cache[f] = JSON.parse(fs.readFileSync(path.join(optRoot, day, f), 'utf8')); } catch { cache[f] = null; } }
      return cache[f];
    };
    const ctxBy = {}, bars = {};
    for (const s of syms) {
      const ps = store.priorSessions(s, day, 20);
      ctxBy[s] = SC.buildCtx({ priorSessions: ps, daily15: dailyRows(ps.slice(-15)), sector: null });
      bars[s] = store.readDay(s, day) || [];
    }
    const news = store.readNews(day) || [];
    const { events } = SC.replayDay(day, ctxBy, bars);
    dayInfo.push({ day, optFiles: files.length, events: events.length, news: news.length });
    for (const [id, , lane, pred, newsKind, rank] of E12.SUB) {
      let evs = events.filter((e) => (pred ? pred(e, K.istHHMM(e.closeT)) : e.lane === lane)).sort((a, b) => a.closeT - b.closeT);
      const seen = new Set(); evs = evs.filter((e) => (seen.has(e.symbol) ? false : (seen.add(e.symbol), true)));
      if (newsKind) {
        if (!news.length) continue;
        evs = evs.filter((e) => {
          const before = news.some((n) => n.sym === e.symbol && n.t <= e.closeT);
          const after = news.some((n) => n.sym === e.symbol && n.t > e.closeT);
          return newsKind === 'BEFORE' ? before : newsKind === 'AFTER' ? !before && after : !before && !after;
        });
      }
      if (rank === 'TOP10') evs = evs.sort((a, b) => (b.score - a.score) || (b.relVolume - a.relVolume) || (a.closeT - b.closeT)).slice(0, 10);
      for (const e of evs) {
        const u = E12.trade(bars[e.symbol], e.closeT, e.dir, ctxBy[e.symbol].atr);
        if (!u) continue;
        const o = L.optLeg({ symbol: e.symbol, spot: u.entry, dir: e.dir, entryT: u.entryT, exitT: u.exitT }, files, readBars, OPT_COST);
        const rd = L.rndDir(`${day}|${e.symbol}|${u.entryT}`);
        const ro = L.optLeg({ symbol: e.symbol, spot: u.entry, dir: rd, entryT: u.entryT, exitT: u.exitT }, files, readBars, OPT_COST);
        rows[id].push({ day, symbol: e.symbol, und: u, opt: o, rnd: ro });
      }
    }
  }
  const result = E12.SUB.map((s) => ({ id: s[0], def: s[1], ...summarize(rows[s[0]]),
    legs: rows[s[0]].map((r) => ({ day: r.day, symbol: r.symbol, und: r.und.net, label: r.opt.label, net: r.opt.net,
      rndLabel: r.rnd ? r.rnd.label : null, rndNet: r.rnd ? r.rnd.net : null })) }));
  const out = { study: 'S3-E12 option rerun (T286B)', window: { days: optDays, sessions: optDays.length }, dayInfo, optCostPct: OPT_COST,
    caveats: [`${optDays.length} sessions only - context, no out-of-sample, no edge claim`, '2026-11-23 opt1m partial', 'first bar volume from cumulative counter = unverified',
      'STALE (v=0) and ESTIMATE legs excluded from option PF', 'survivorship: current F&O list', 'paper, INFO_ONLY'],
    result, runtimeSec: Math.round((Date.now() - t0) / 1000) };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, ONE ? `E12O-${ONE}.json` : 'E12O-result.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ window: out.window, dayInfo, result: result.map((r) => [r.id, r.underlying.n, r.underlying.pf, r.opt.OPT1M, r.opt.STALE, r.opt.ESTIMATE, r.opt.pf]), runtimeSec: out.runtimeSec }));
}
if (require.main === module) main();
module.exports = { summarize };
