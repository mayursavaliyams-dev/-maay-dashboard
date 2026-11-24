#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e12x-run.js — E12 ADDENDUM E12-19 / E12-20 (STRATEGY-S3-E12.md, addendum frozen 2026-11-24 12:2x before this run).
 * ONE-SIDE lane (oneside/scanner, READ-ONLY) in EXPIRY WEEK (<= 3 trading days to the stock monthly expiry) vs NORMAL,
 * OUT-OF-SAMPLE 2025-11-24 .. 2026-05-22 (E14 never traded these days). Offline: data-s3/e14/m1 + bt-data/bhav-equity + ban files.
 * 0 Dhan calls. Trade/cost/stop/exit = E14 §4 (simTrade imported from e14-run.js). Random: same entry minute, seed 1419.
 *   node backtest-s3/e12x-run.js [--from 2025-11-24] [--to 2026-05-22] [--runs 1000] [--out reports/s3] [--insample]
 *   --insample also writes the E14-window (2026-05-25..11-23) numbers as CONTEXT (never evidence).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const R = require('../early915/rules');
const L = require('../early915/levels');
const SC = require('../oneside/scanner');
const E = require('./e14-run');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'data-s3', 'e14');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const FROZEN = Object.freeze({ expiryDays: 3, seed: 1419, oos: { from: '2025-11-24', to: '2026-05-22' }, insample: { from: '2026-05-25', to: '2026-11-23' } });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const MIN = 60e3;

function readGz(f) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch (_) { return null; } }
function loadM1() {
  const out = {}, dir = path.join(DATA, 'm1'); let files = 0;
  for (const sym of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const seen = new Map();
    for (const f of fs.readdirSync(path.join(dir, sym)).filter((x) => x.endsWith('.json.gz'))) {
      const j = readGz(path.join(dir, sym, f)); if (!j || !j.bars) continue; files++;
      for (let i = 0; i < j.t.length; i++) { const t = j.t[i] * 1000; if (!seen.has(t)) seen.set(t, { t, o: j.o[i], h: j.h[i], l: j.l[i], c: j.c[i], v: j.v[i] }); }
    }
    out[sym] = [...seen.values()].filter((b) => [b.o, b.h, b.l, b.c].every(isNum)).sort((a, b) => a.t - b.t);
  }
  return { m1: out, files };
}
function banFor(day) {
  const [y, m, d] = day.split('-');
  const f = path.join(ROOT, 'data-s3', 'lake', 'raw', 'ban', y, `fo_secban_${d}${m}${y}.csv`);
  if (!fs.existsSync(f)) return null;
  return new Set(fs.readFileSync(f, 'utf8').split(/\r?\n/).slice(1).map((l) => (l.split(',')[1] || '').trim().toUpperCase()).filter(Boolean));
}
function lastTuesday(y, m) { const d = new Date(Date.UTC(y, m + 1, 0)); while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
function pctile(xs, p) { const s = xs.filter((x) => x !== null).sort((a, b) => a - b); if (!s.length) return null; return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }

/** Expiry-week flag (frozen): trading days left to the stock monthly expiry <= 3 (expiry day itself = 0). */
function isExpiryWeek(day, expiries, isHoliday, n = FROZEN.expiryDays) {
  const ex = expiries.find((e) => e >= day); if (!ex) return null;
  const left = R.tradingDaysLeft(day, ex, isHoliday);
  return left === null ? null : left <= n;
}

/** Run the ONE-SIDE lane over [from, to]; returns trades (with expWeek) and a per-day random pool accessor. */
function runWindow(ctx, from, to) {
  const { byDay, syms, sessions, isHoliday, expiries, dailyOf } = ctx;
  const days = sessions.filter((d) => d >= from && d <= to);
  const trades = [], skipped = { noBars0915: 0, noLevels: 0, gapOver20: 0, banUnknownDays: 0, banned: 0, noEntryBar: 0 }, poolBy = {};
  for (const day of days) {
    const ban = banFor(day); if (!ban) skipped.banUnknownDays++;
    const prior = sessions.filter((d) => d < day).slice(-21);
    const levels = {}, todayBars = {};
    for (const s of syms) {
      const bs = byDay[s][day]; if (!bs || !bs.length || R.istMinute(bs[0].t) !== R.OPEN_MIN) { skipped.noBars0915++; continue; }
      const earlier = []; for (const d of prior) if (byDay[s][d]) for (const b of byDay[s][d]) earlier.push(b);
      const lv = L.stockLevels({ symbol: s, forDay: day, daily: dailyOf(s, day), m1: earlier, banned: !!(ban && ban.has(s)), ivPrev: null, expiries, futures: [], isHoliday });
      if (!lv.prevClose || !lv.pivots) { skipped.noLevels++; continue; }
      if (Math.abs(bs[0].o / lv.prevClose - 1) * 100 > E.FROZEN.gapDropPct) { skipped.gapOver20++; continue; }
      if (lv.banned) { skipped.banned++; continue; }
      levels[s] = lv; todayBars[s] = bs;
    }
    const exitT = R.istMs(day, E.FROZEN.exitMin), expWeek = isExpiryWeek(day, expiries, isHoliday);
    const ctxBy = {}, bars = {};
    for (const s of Object.keys(levels)) {
      const ps = prior.slice(-20).map((d) => byDay[s][d]).filter((b) => b && b.length >= 300);
      ctxBy[s] = SC.buildCtx({ priorSessions: ps, daily15: levels[s].daily15 || null, sector: null });
      bars[s] = todayBars[s].filter((b) => R.istMinute(b.t) <= 9 * 60 + 59);
    }
    const rep = SC.replayDay(day, ctxBy, bars), first = new Map();
    for (const e of rep.events) if (e.lane === 'ONE-SIDE' && !first.has(e.symbol)) first.set(e.symbol, e);
    for (const [s, e] of first) {
      const dir = e.dir > 0 ? 'UP' : 'DOWN', tr = E.simTrade(todayBars[s], dir, e.closeT, levels[s].atr14, exitT);
      if (!tr) { skipped.noEntryBar++; continue; }
      trades.push({ ...tr, day, s, expWeek, entryT: e.closeT, at: R.hhmm(R.istMinute(e.closeT)) });
    }
    /* random pool: every stock with levels + ATR on this day; trades simulated lazily per (stock, side, entry minute) */
    const memo = new Map(), pool = Object.keys(ctxBy).filter((s) => isNum(levels[s].atr14));
    poolBy[day] = { pool, sim: (s, side, entryT) => { const k = s + side + entryT; if (!memo.has(k)) memo.set(k, E.simTrade(todayBars[s], side, entryT, levels[s].atr14, exitT)); return memo.get(k); } };
    if (days.indexOf(day) % 20 === 0) console.log(`  ${day}: stocks ${Object.keys(levels).length} trades ${trades.length}`);
  }
  return { days, trades, skipped, poolBy };
}

/** Random control (frozen): per real trade, random stock + random side at the SAME entry minute; p95 of PF over runs. */
function randomControl(trades, poolBy, runs, rng) {
  const pfs = [], means = [];
  if (!trades.length) return { runs: 0, p95Pf: null, p50Pf: null, p95Mean: null };
  for (let r = 0; r < runs; r++) {
    const net = [];
    for (const t of trades) {
      const P = poolBy[t.day]; if (!P || !P.pool.length) continue;
      for (let tries = 0; tries < 20; tries++) { const s = P.pool[Math.floor(rng() * P.pool.length)], tr = P.sim(s, rng() < 0.5 ? 'UP' : 'DOWN', t.entryT); if (tr) { net.push(tr.net); break; } }
    }
    pfs.push(E.pf(net)); means.push(net.length ? net.reduce((a, x) => a + x, 0) / net.length : null);
  }
  return { runs, p95Pf: pctile(pfs, 0.95), p50Pf: pctile(pfs, 0.5), p95Mean: pctile(means, 0.95) };
}

function judge(trades, poolBy, runs, rng) {
  const st = E.stats(trades), rnd = randomControl(trades, poolBy, runs, rng), g = E.FROZEN.gate;
  const beats = rnd.p95Pf !== null && st.pf !== null && st.pf > rnd.p95Pf;
  const fails = [st.n < g.n && 'n<100', !(st.pf >= g.pf) && 'PF<1.3', !beats && 'not>random p95', !(st.monthsPos >= g.monthsPos) && 'months<70%'].filter(Boolean);
  const verdict = st.n < g.nJudge ? '—' : fails.length ? 'NO EDGE' : 'PROMISING';
  return { ...st, random: rnd, beatsRandom: beats, gateFails: fails, verdict, up: E.stats(trades.filter((t) => t.side === 'UP')), down: E.stats(trades.filter((t) => t.side === 'DOWN')) };
}

function main() {
  const t0 = Date.now(), RUNS = Number(opt('--runs', 1000)), OUT = path.resolve(ROOT, opt('--out', 'reports/s3'));
  const FROM = opt('--from', FROZEN.oos.from), TO = opt('--to', FROZEN.oos.to);
  const { m1, files } = loadM1(), syms = Object.keys(m1).sort();
  const byDay = {}, dayCount = {};
  for (const s of syms) {
    const d = (byDay[s] = {});
    for (const b of m1[s]) { const k = R.istDay(b.t); (d[k] = d[k] || []).push(b); }
    for (const k of Object.keys(d)) dayCount[k] = (dayCount[k] || 0) + (d[k].length >= 300 ? 1 : 0);
  }
  const sessions = Object.keys(dayCount).filter((d) => dayCount[d] >= 100).sort();
  const sessSet = new Set(sessions);
  const isHoliday = (iso) => !sessSet.has(iso) && iso <= sessions[sessions.length - 1] && iso >= sessions[0];
  const monthlyExpiry = (y, mo) => { let e = lastTuesday(y, mo); while (isHoliday(e) || new Date(e + 'T00:00:00Z').getUTCDay() % 6 === 0) e = new Date(Date.parse(e + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10); return e; };
  const expiries = []; for (let y = 2025, m = 9; expiries.length < 18; m++) { if (m > 11) { m = 0; y++; } expiries.push(monthlyExpiry(y, m)); }
  const bhavCache = new Map(); const bhav = (d) => { if (!bhavCache.has(d)) bhavCache.set(d, L.readBhav(path.join(ROOT, 'bt-data', 'bhav-equity'), d)); return bhavCache.get(d); };
  const dailyOf = (s, upto) => {
    const rows = [];
    for (const d of sessions.filter((x) => x < upto).slice(-90)) {
      const bh = bhav(d), r = bh && bh[s];
      if (r && [r.high, r.low, r.close].every(isNum)) rows.push({ day: d, high: r.high, low: r.low, close: r.close });
      else { const bs = byDay[s][d]; if (bs && bs.length >= 300) rows.push({ day: d, high: Math.max(...bs.map((b) => b.h)), low: Math.min(...bs.map((b) => b.l)), close: bs[bs.length - 1].c }); }
    }
    return rows;
  };
  const ctx = { byDay, syms, sessions, isHoliday, expiries, dailyOf };
  const firstSession = sessions.find((d) => d >= FROM);
  const warm = sessions.filter((d) => d < FROM).length;
  if (!firstSession || warm < 20) { console.log(`OOS data missing: ${warm} warm-up sessions before ${FROM} (need 20) — run e14-fetch.js m1 --from 2025-10-13 --to 2026-04-19 first`); process.exitCode = 2; return; }
  const rng = E.mulberry32(FROZEN.seed);
  const w = runWindow(ctx, FROM, TO);
  const exp = w.trades.filter((t) => t.expWeek === true), nor = w.trades.filter((t) => t.expWeek === false);
  const out = { study: 'S3-E12 addendum E12-19/E12-20', frozen: 'backtest-s3/STRATEGY-S3-E12.md (addendum)', createdAt: new Date().toISOString(), FROZEN,
    window: { from: w.days[0], to: w.days[w.days.length - 1], sessions: w.days.length, expiryWeekDays: w.days.filter((d) => isExpiryWeek(d, expiries, isHoliday)).length },
    data: { m1Files: files, stocks: syms.length, warmupSessions: warm, opt1mDays: 0 }, expiries: expiries.filter((e) => e >= w.days[0] && e <= w.days[w.days.length - 1]), skipped: w.skipped,
    lanes: { 'E12-19': judge(exp, w.poolBy, RUNS, rng), 'E12-20': judge(nor, w.poolBy, RUNS, rng), all: E.stats(w.trades) } };
  const a = out.lanes['E12-19'], b = out.lanes['E12-20'];
  out.hypothesis = a.verdict === 'PROMISING' && a.pf !== null && b.pf !== null && a.pf > b.pf ? 'CONFIRMED' : 'REJECTED';
  if (args.includes('--insample')) {
    const ins = runWindow(ctx, FROZEN.insample.from, FROZEN.insample.to);
    out.insampleContext = { note: 'E14 window, hypothesis source — context only, NOT evidence', exp: E.stats(ins.trades.filter((t) => t.expWeek === true)), normal: E.stats(ins.trades.filter((t) => t.expWeek === false)) };
  }
  out.elapsedSec = Math.round((Date.now() - t0) / 1000);
  fs.mkdirSync(OUT, { recursive: true });
  const stamp = new Date(Date.now() + 330 * MIN).toISOString().slice(0, 10), f = path.join(OUT, `e12x-expiry-${stamp}.json`);
  fs.writeFileSync(f, JSON.stringify(out, null, 1));
  fs.writeFileSync(path.join(OUT, `e12x-trades-${stamp}.json`), JSON.stringify(w.trades));
  console.log('wrote', f, JSON.stringify({ e19: { n: a.n, pf: a.pf, p95: a.random.p95Pf, v: a.verdict }, e20: { n: b.n, pf: b.pf, p95: b.random.p95Pf, v: b.verdict }, hypothesis: out.hypothesis, sec: out.elapsedSec }));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { isExpiryWeek, randomControl, FROZEN };
