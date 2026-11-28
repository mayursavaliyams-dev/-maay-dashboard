'use strict';
/* signal-ledger/ledger.js — first-seen marks + outcome verification + per-scanner score.
   VERIFICATION (no look-ahead): entry = OPEN of the first held 1-min bar that STARTS at/after the signal time.
   Exit for horizon h = CLOSE of the last bar that ENDS at/before entry + h min (15:15 horizon = close of the 15:14 bar).
   move = dir × (exit/entry − 1) × 100 %. ≥ +band → સાચું (CORRECT) · ≤ −band → ખોટું (WRONG) · between → BREAKEVEN.
   No bars / incomplete day → NO_DATA ("ડેટા મળ્યો નથી"). Horizon past the session or entry after 15:15 → NA (not scored).
   dir 0 → INFO (never scored). Prices: data/oneside-store/bars1m/<SYM>/<day>.json (held stock + NIFTY 1-min bars). */
const fs = require('fs');
const path = require('path');
const S = require('./sources');
const SW = require('../safe-write');

const DEFAULT_CFG = { horizonsMin: [15, 30, 60], closeHHMM: '15:15', bandPct: { stock: 0.3, index: 0.15 }, sessionEnd: '15:30', sources: {} };

function loadCfg(file) {
  const c = SW.readJsonSync(file, { fallback: null });
  if (!c || typeof c !== 'object') return DEFAULT_CFG;
  return { ...DEFAULT_CFG, ...c, bandPct: { ...DEFAULT_CFG.bandPct, ...(c.bandPct || {}) } };
}

function barLoader(dataDir) {
  const cache = new Map();
  return (sym, day) => {
    const k = `${sym}|${day}`;
    if (cache.has(k)) return cache.get(k);
    let b = null;
    const j = SW.readJsonSync(path.join(dataDir, 'oneside-store', 'bars1m', sym, `${day}.json`), { fallback: null });
    if (Array.isArray(j) && j.length) b = j.filter((x) => x && Number.isFinite(x.t)).sort((x, y) => x.t - y.t);
    cache.set(k, b);
    return b;
  };
}

const hhmmMs = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`);

/** verify one signal: returns { entry, entryAt, h: { '15': {pct, outcome}, ..., close: {...} } } */
function verifyOne(sig, day, bars, cfg) {
  const hz = [...cfg.horizonsMin.map(String), 'close'];
  const res = { entry: null, entryAt: null, h: {} };
  const set = (o) => { for (const k of hz) res.h[k] = { pct: null, outcome: o }; return res; };
  if (!sig.dir) return set('INFO');
  if (!bars || !bars.length) return set('NO_DATA');
  const closeT = hhmmMs(day, cfg.closeHHMM), endT = hhmmMs(day, cfg.sessionEnd);
  const i0 = bars.findIndex((b) => b.t >= sig.at);
  if (i0 < 0) return set(sig.at >= closeT ? 'NA' : 'NO_DATA');
  const e = bars[i0];
  if (e.t >= closeT) return set('NA');
  if (!(e.o > 0)) return set('NO_DATA');
  res.entry = e.o; res.entryAt = e.t;
  const band = cfg.bandPct[sig.kind] != null ? cfg.bandPct[sig.kind] : cfg.bandPct.stock;
  const lastEnd = bars[bars.length - 1].t + 60e3;
  for (const k of hz) {
    const T = k === 'close' ? closeT : e.t + Number(k) * 60e3;
    if (T > endT || (k !== 'close' && T > closeT + 15 * 60e3)) { res.h[k] = { pct: null, outcome: 'NA' }; continue; }
    if (lastEnd < T) { res.h[k] = { pct: null, outcome: 'NO_DATA' }; continue; }
    let x = null;
    for (let i = i0; i < bars.length && bars[i].t + 60e3 <= T; i++) x = bars[i];
    if (!x || !(x.c > 0)) { res.h[k] = { pct: null, outcome: 'NO_DATA' }; continue; }
    const pct = Math.round(sig.dir * (x.c / e.o - 1) * 100 * 1000) / 1000;
    res.h[k] = { pct, outcome: pct >= band ? 'CORRECT' : pct <= -band ? 'WRONG' : 'BREAKEVEN' };
  }
  return res;
}

/** build one day: signals + first-seen marks + outcomes */
function buildDay(dataDir, day, cfg = DEFAULT_CFG) {
  const sigs = S.collect(dataDir, day, cfg.sources);
  const load = barLoader(dataDir);
  const firstBy = new Map(), countBy = new Map(), firstAny = new Map();
  const rows = sigs.map((s) => {
    const k = `${s.source}|${s.key}`;
    const n = (countBy.get(k) || 0) + 1; countBy.set(k, n);
    if (!firstBy.has(k)) firstBy.set(k, s.at);
    if (!firstAny.has(s.symbol)) firstAny.set(s.symbol, { source: s.source, at: s.at });
    const fa = firstAny.get(s.symbol);
    const v = verifyOne(s, day, load(s.symbol, day), cfg);
    return { ...s, hm: S.istHM(s.at), isFirst: n === 1, n, firstAt: firstBy.get(k), firstHM: S.istHM(firstBy.get(k)),
      firstAnySource: fa.source, firstAnyHM: S.istHM(fa.at), entry: v.entry, entryAt: v.entryAt, h: v.h };
  });
  return { v: 1, day, builtAt: new Date().toISOString(), cfg: { horizonsMin: cfg.horizonsMin, closeHHMM: cfg.closeHHMM, bandPct: cfg.bandPct }, rows, summary: summarize(rows, cfg) };
}

const OUTS = ['CORRECT', 'WRONG', 'BREAKEVEN', 'NO_DATA', 'NA', 'INFO'];
/** per source × horizon: counts and % of scored (CORRECT + WRONG + BREAKEVEN) */
function summarize(rows, cfg = DEFAULT_CFG) {
  const hz = [...cfg.horizonsMin.map(String), 'close'];
  const by = {};
  for (const r of rows) {
    const s = by[r.source] || (by[r.source] = { source: r.source, n: 0, first: 0, h: {} });
    s.n++; if (r.isFirst) s.first++;
    for (const k of hz) {
      const c = s.h[k] || (s.h[k] = Object.fromEntries(OUTS.map((o) => [o, 0])));
      const o = (r.h && r.h[k] && r.h[k].outcome) || 'NO_DATA';
      c[o] = (c[o] || 0) + 1;
    }
  }
  for (const s of Object.values(by)) for (const k of hz) {
    const c = s.h[k]; const scored = c.CORRECT + c.WRONG + c.BREAKEVEN;
    c.scored = scored;
    c.pct = scored ? { correct: Math.round((c.CORRECT / scored) * 1000) / 10, wrong: Math.round((c.WRONG / scored) * 1000) / 10, breakeven: Math.round((c.BREAKEVEN / scored) * 1000) / 10 } : null;
  }
  return Object.values(by).sort((a, b) => b.n - a.n);
}

/** merge day summaries (counts add up; % recomputed) */
function mergeSummaries(list, cfg = DEFAULT_CFG) {
  const rows = [];
  for (const d of list) for (const r of d.rows || []) rows.push(r);
  return summarize(rows, cfg);
}

module.exports = { buildDay, verifyOne, summarize, mergeSummaries, loadCfg, DEFAULT_CFG, barLoader };
