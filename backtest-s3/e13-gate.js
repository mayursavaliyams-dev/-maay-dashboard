#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/e13-gate.js — E13 (STRATEGY-S3-E13.md §6) S3 random control + frozen gate on the kit's signal parts.
 * Reads <out>/sig/part*.json written by vendor/oneside-kit/tools/daily/strategies.js (imported/run READ-ONLY) on the S3 store.
 * Per strategy, stock underlying only: n, PF(net trendR), win % (closeATR > 0 as the kit), months positive (sum trendR per calendar
 * month), random p95 PF (same trades per day, random stock, same entry minute, random side, kit outcome(), 1,000 draws, seed 1413).
 * GATE: PF >= 1.3 AND n >= 100 AND PF > random p95 AND >= 70 % months positive -> PROMISING; n < 30 -> "—"; else NO EDGE.
 *   node backtest-s3/e13-gate.js --data data-s3/e13-store --out data-s3/e13-out [--runs 1000] [--report reports/s3]
 */
const fs = require('fs');
const path = require('path');
const C = require('../vendor/oneside-kit/tools/daily/core');
const K = require('../vendor/oneside-kit');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const STRATS = ['EMA 9/21 (5m)', 'EMA + NIFTY side', 'EMA + RVOL ≥ 1.5', 'STARTING', 'STARTING 09:30–10:00', 'STARTING + RVOL ≥ 1.5',
  'RUNNING', 'ORB 15-min', 'ORB + In-Play (RVOL ≥ 1.5)', 'Gap & Go', 'STARTING + EMA aligned', 'ORB → STARTING ≤ 30 min', 'ALERT RULE (09:30–10:00 or RVOL ≥ 1.5)'];
const GATE = Object.freeze({ pf: 1.3, n: 100, monthsPos: 0.7, nJudge: 30, seed: 1413 });

function pf(xs) { let w = 0, l = 0; for (const x of xs) { if (x > 0) w += x; else l -= x; } return l > 0 ? w / l : (w > 0 ? Infinity : null); }
function pctile(xs, p) { const s = xs.filter((x) => x !== null && Number.isFinite(x)).sort((a, b) => a - b); if (!s.length) return null; return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function stats(rows) {
  const n = rows.length; if (!n) return { n: 0, pf: null, win: null, meanR: null, months: {}, monthsPos: null };
  const months = {}; for (const r of rows) months[r.day.slice(0, 7)] = (months[r.day.slice(0, 7)] || 0) + r.trendR;
  const ms = Object.values(months);
  return { n, pf: pf(rows.map((r) => r.trendR)), win: rows.filter((r) => r.closeATR > 0).length / n * 100, meanR: rows.reduce((a, r) => a + r.trendR, 0) / n,
    months, monthsPos: ms.length ? ms.filter((x) => x > 0).length / ms.length : null };
}

/** Per-day random pool: every stock with >= 300 bars and an ATR (kit inputs: 31 prior sessions -> dailyBar -> atrWilder(-30)). */
function makePool(data) {
  const syms = C.listSymbols(data), daysBy = Object.fromEntries(syms.map((s) => [s, C.listDays(data, s)])), cache = new Map();
  return (day) => {
    if (cache.has(day)) return cache.get(day);
    const list = [];
    for (const s of syms) {
      const sd = daysBy[s], k = sd.indexOf(day); if (k < 21) continue;
      const bars = C.loadBars(data, s, day); if (!bars || bars.length < 300) continue;
      const pd = sd.slice(Math.max(0, k - 31), k).map((d) => C.loadBars(data, s, d)).filter((b) => b && b.length).map(C.dailyBar);
      if (pd.length < 15) continue;
      const atr = K.atrWilder(pd.slice(-30)); if (!atr) continue;
      const at = new Map(bars.map((b, i) => [K.istHHMM(b.t), i]));
      list.push({ s, bars, atr, at, memo: new Map() });
    }
    cache.clear(); cache.set(day, list);   // one day in memory at a time (days are processed in order)
    return list;
  };
}

function main() {
  const DATA = path.resolve(ROOT, opt('--data', 'data-s3/e13-store')), OUT = path.resolve(ROOT, opt('--out', 'data-s3/e13-out'));
  const RUNS = Number(opt('--runs', 1000)), REPORT = path.resolve(ROOT, opt('--report', 'reports/s3'));
  const sig = fs.readdirSync(path.join(OUT, 'sig')).flatMap((f) => JSON.parse(fs.readFileSync(path.join(OUT, 'sig', f), 'utf8'))).filter((x) => !x.idx);
  const days = [...new Set(sig.map((x) => x.day))].sort();
  const pool = makePool(DATA), rng = mulberry32(GATE.seed);
  /* random draws: rnd[strat][run] = array of trendR; built day by day so only one day's bars are held */
  const rnd = STRATS.map(() => Array.from({ length: RUNS }, () => []));
  for (const day of days) {
    const P = pool(day); if (!P.length) continue;
    const today = sig.filter((x) => x.day === day);
    for (const x of today) {
      for (let r = 0; r < RUNS; r++) {
        for (let tries = 0; tries < 20; tries++) {
          const p = P[Math.floor(rng() * P.length)], dir = rng() < 0.5 ? 1 : -1, j = p.at.get(x.hm);
          if (j === undefined || j < 1) continue;
          const key = j * 2 + (dir > 0 ? 1 : 0);
          if (!p.memo.has(key)) { const o = C.outcome(p.bars, j - 1, dir, p.atr); p.memo.set(key, o ? o.trendR : null); }
          const v = p.memo.get(key); if (v === null) continue;
          rnd[x.strat][r].push(v); break;
        }
      }
    }
  }
  const res = { study: 'S3-E13 strategy matrix', frozen: 'backtest-s3/STRATEGY-S3-E13.md', createdAt: new Date().toISOString(), GATE, runs: RUNS,
    window: { from: days[0], to: days[days.length - 1], sessions: days.length }, strategies: [] };
  STRATS.forEach((name, s) => {
    const rows = sig.filter((x) => x.strat === s), st = stats(rows);
    const pfs = rnd[s].map((xs) => (xs.length ? pf(xs) : null)), p95 = pctile(pfs, 0.95);
    const beats = p95 !== null && st.pf !== null && st.pf > p95;
    const fails = [st.n < GATE.n && 'n<100', !(st.pf >= GATE.pf) && 'PF<1.3', !beats && 'not>random p95', !(st.monthsPos >= GATE.monthsPos) && 'months<70%'].filter(Boolean);
    const opt = rows.map((r) => r.optEst).filter((v) => v !== null && Number.isFinite(v));
    const split = (f) => { const x = stats(rows.filter(f)); return { n: x.n, pf: x.pf }; };
    res.strategies.push({ id: s, name, ...st, randomP95: p95, randomP50: pctile(pfs, 0.5), beatsRandom: beats, gateFails: fails,
      verdict: st.n < GATE.nJudge ? '—' : fails.length ? 'NO EDGE' : 'PROMISING',
      option: { n: opt.length, median: opt.length ? opt.sort((a, b) => a - b)[opt.length >> 1] : null, pf: pf(opt) },
      before10: split((r) => r.hm < 1000), after10: split((r) => r.hm >= 1000), expiryWeek: split((r) => r.expiryWeek === true), normal: split((r) => r.expiryWeek === false),
      nifty10: { UP: split((r) => r.nifty10 === 'UP'), DOWN: split((r) => r.nifty10 === 'DOWN'), FLAT: split((r) => r.nifty10 === 'FLAT') } });
  });
  fs.mkdirSync(REPORT, { recursive: true });
  const f = path.join(REPORT, 'E13-result.json'); fs.writeFileSync(f, JSON.stringify(res, null, 1));
  console.log('wrote', f); for (const x of res.strategies) console.log(x.name, x.n, x.pf && +x.pf.toFixed(2), 'p95', x.randomP95 && +x.randomP95.toFixed(2), x.verdict);
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { stats, pf, GATE };
