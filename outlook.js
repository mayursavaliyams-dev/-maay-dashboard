'use strict';
/**
 * outlook — the NEXT SESSION OUTLOOK (docs/227). What the overnight world did, in one number per market, and
 * what that has historically meant for the NEXT NIFTY opening gap — with the measured record printed beside it.
 *
 * Owner's 4-hour work order 2026-10-11, STEP 3: "indicators fetch + cache, z-score model, confidence,
 * sector→F&O stock map, accuracy log, API /api/outlook/*, WS outlook, schedule incl. Sunday 20:00 and Monday
 * 06:30/08:45". The "MASTER PROMPT — NEXT SESSION OUTLOOK" file was not in the repo; every assumption made
 * in its place is listed in docs/227 §2.
 *
 * WHAT IT DOES
 *   1. INDICATORS. Daily bars for 18 world series from Yahoo Finance's chart API through the repo's existing
 *      client (node_modules/yahoo-finance2 — the one bt-premove-days.js and stock-analyst.js use), cached per
 *      series in data/outlook/cache/<key>.json with source, fetchedAt and the bar dates. Missing → null with the
 *      reason. GIFT Nifty: no free public feed (global-market.js header) → null. FII/DII: data/fii-dii.json is
 *      only filled by a manual POST /api/fii-dii → null with that reason while it is empty.
 *   2. POINT IN TIME. For the target session T (previous NIFTY session P) an indicator uses ONLY
 *        close-type series (US, FX, commodities, yields, VIX, India): C(last bar dated < T) / C(last bar dated < P)
 *          — the change that happened after NIFTY's previous close (bt-premove-days.js alignment rule);
 *        open-type series (Nikkei, Hang Seng, KOSPI): the OPEN of the bar dated T vs the close before it —
 *          those markets open before 09:15 IST; their close of T is never read.
 *      Nothing dated ≥ T is read except that one open. A bar dated < T that has not finished yet (the weekday
 *      20:00 run, while the US is trading) is used at its current price and flagged inProgress; such an outlook
 *      is the 'preview' edition and is UNMEASURED.
 *   3. Z-SCORE MODEL (fixed, no fitting): z = (change − mean) / sd of the series' own previous 60 changes
 *      (strictly older than the change scored). score = average of sign × clip(z, ±3) over the model inputs that
 *      are present (≥ 4), where sign is the textbook direction for Indian equities (+1: world equities; −1: crude,
 *      dollar, USD/INR, US 10y yield, VIX). Equal weights. lean = sign(score).
 *   4. MEASURED, not assumed (job=measure): the same code over 2014→today, train ≤ 2020-12-31, test ≥ 2021-01-01
 *      (docs/193's split), hit rate of the gap direction with Wilson 95% CI and n, mean gap captured, against two
 *      naive baselines (sign of the S&P 500 change alone; always up), a reliability table by |score| bucket, and a
 *      ridge regression fitted on the train years only and frozen (shown for comparison, not published). edge is
 *      true only when the model beats both baselines on the test years AND beats the S&P-sign rule in a paired
 *      test (McNemar z > 1.96). Otherwise edge:false — the API says so.
 *   5. CONFIDENCE = the test-window hit rate of the |score| bucket the outlook falls in, with its n and CI, when that
 *      bucket has ≥ 30 test sessions; else 'UNMEASURED'. Never a number that was not counted.
 *   6. SECTORS: each driver (crude, USD/INR, US tech, metals, dollar, yields, gold, risk, China) → the F&O stocks
 *      it reaches (F&O list: config/ema-cross-watchlist.json; sector/industry: market-data/india_stock_master.json).
 *      Exposure = Σ |sensitivity × z|. The sensitivities are textbook channels, NOT measured here — labelled so.
 *   7. ACCURACY LOG: data/outlook/accuracy.jsonl — every published outlook (with its inputs), and after the target
 *      session the actual gap / close is filled in from disk (daily-candles.js, no broker request) or Yahoo ^NSEI.
 *
 * INFO ONLY. No order code, no broker request (Dhan is never touched), no trade instruction in any output.
 * Run:  node outlook.js --job=evening|early|morning|measure|fill [--now=ISO] [--dry]
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');
const safe = require('./safe-write');
/* logged catch: counted, first + at most one line per tag per 10 min (perf-debt ratchet: no silent catch) */
const _caught = new Map();
function noteCatch(tag, e) { const c = _caught.get(tag) || { n: 0, last: 0 }; c.n++; const now = Date.now(); if (now - c.last > 600000) { c.last = now; console.warn('[outlook] caught ' + tag + ': ' + (e && e.message ? e.message : e) + ' (x' + c.n + ')'); } _caught.set(tag, c); }

const ROOT = __dirname;
const CFG_FILE = path.join(ROOT, 'config', 'outlook.json');
const IST_MS = 330 * 60e3;
const DAY_MS = 86400e3;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istMin = (ms) => { const d = new Date(ms + IST_MS); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);
const r4 = (v) => (isNum(v) ? Math.round(v * 1e4) / 1e4 : null);
const clip = (v, a, b) => Math.max(a, Math.min(b, v));
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS);
const isWeekendDay = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6; };

const INFO = 'INFO_ONLY';
const SOURCE = 'Yahoo Finance chart API (query1.finance.yahoo.com/v8/finance/chart) via node_modules/yahoo-finance2, interval 1d';

/* region → when a bar dated D is finished (UTC): US/FX/commodities ~01:30-04:30 IST on D+1; Asia after HSI's
   16:10 HKT close; India after 15:30 IST. */
const DONE_AT = { US: (d) => Date.parse(d + 'T23:00:00Z'), FX: (d) => Date.parse(d + 'T23:00:00Z'), ASIA: (d) => Date.parse(d + 'T08:30:00Z'), IN: (d) => Date.parse(d + 'T10:30:00Z') };

/* sign: +1 = this market UP is good for NIFTY, −1 = bad, 0 = shown only. model: an input of the score.
   mode: 'close' (the change since NIFTY's previous close) or 'open' (today's opening gap; Asia only). */
const INDICATORS = Object.freeze([
  { key: 'spx', sym: '^GSPC', name: 'S&P 500 (cash close)', group: 'US', region: 'US', kind: 'pct', mode: 'close', sign: 1, model: true },
  { key: 'ndx', sym: '^IXIC', name: 'Nasdaq Composite (cash close)', group: 'US', region: 'US', kind: 'pct', mode: 'close', sign: 1, model: true },
  { key: 'dow', sym: '^DJI', name: 'Dow Jones (cash close)', group: 'US', region: 'US', kind: 'pct', mode: 'close', sign: 1, model: false },
  { key: 'esf', sym: 'ES=F', name: 'S&P 500 futures (daily bar)', group: 'US futures', region: 'US', kind: 'pct', mode: 'close', sign: 1, model: false },
  { key: 'nqf', sym: 'NQ=F', name: 'Nasdaq 100 futures (daily bar)', group: 'US futures', region: 'US', kind: 'pct', mode: 'close', sign: 1, model: false },
  { key: 'nikkei', sym: '^N225', name: 'Nikkei 225 (opening gap)', group: 'Asia', region: 'ASIA', kind: 'pct', mode: 'open', sign: 1, model: true, opensIST: '05:30' },
  { key: 'kospi', sym: '^KS11', name: 'KOSPI (opening gap)', group: 'Asia', region: 'ASIA', kind: 'pct', mode: 'open', sign: 1, model: true, opensIST: '05:30' },
  { key: 'hsi', sym: '^HSI', name: 'Hang Seng (opening gap)', group: 'Asia', region: 'ASIA', kind: 'pct', mode: 'open', sign: 1, model: true, opensIST: '07:00' },
  { key: 'dxy', sym: 'DX-Y.NYB', name: 'US dollar index', group: 'Currency & rates', region: 'US', kind: 'pct', mode: 'close', sign: -1, model: true },
  { key: 'usdinr', sym: 'INR=X', name: 'USD/INR', group: 'Currency & rates', region: 'FX', kind: 'pct', mode: 'close', sign: -1, model: true },
  { key: 'us10y', sym: '^TNX', name: 'US 10-year yield', group: 'Currency & rates', region: 'US', kind: 'bp', mode: 'close', sign: -1, model: true },
  { key: 'brent', sym: 'BZ=F', name: 'Brent crude', group: 'Commodities', region: 'US', kind: 'pct', mode: 'close', sign: -1, model: true },
  { key: 'gold', sym: 'GC=F', name: 'Gold', group: 'Commodities', region: 'US', kind: 'pct', mode: 'close', sign: 0, model: false },
  { key: 'copper', sym: 'HG=F', name: 'Copper (metals proxy)', group: 'Commodities', region: 'US', kind: 'pct', mode: 'close', sign: 0, model: false },
  { key: 'vix', sym: '^VIX', name: 'CBOE VIX', group: 'Risk', region: 'US', kind: 'pct', mode: 'close', sign: -1, model: true },
  { key: 'indiavix', sym: '^INDIAVIX', name: 'India VIX (last session)', group: 'India', region: 'IN', kind: 'pct', mode: 'close', sign: 0, model: false },
  { key: 'nifty', sym: '^NSEI', name: 'NIFTY 50 (last session)', group: 'India', region: 'IN', kind: 'pct', mode: 'close', sign: 0, model: false },
  { key: 'banknifty', sym: '^NSEBANK', name: 'BANK NIFTY (last session)', group: 'India', region: 'IN', kind: 'pct', mode: 'close', sign: 0, model: false },
]);
const NOT_FETCHED = Object.freeze([
  { key: 'giftnifty', name: 'GIFT Nifty', group: 'India', reason: 'no free public feed was found (global-market.js header, 2026-09-30) — not shown rather than approximated' },
]);
const BY_KEY = new Map(INDICATORS.map((i) => [i.key, i]));
const ASIA = ['nikkei', 'kospi', 'hsi'];

/* editions: which model inputs the run can have. 'preview' = any input at an unfinished bar → UNMEASURED */
const EDITIONS = Object.freeze({
  morning: { label: '08:45 — US closes + all three Asian opens', drop: [] },
  early: { label: '06:30 — US closes + Nikkei/KOSPI opens (Hang Seng not open yet)', drop: ['hsi'] },
  evening: { label: 'evening / weekend — US closes, no Asian open yet', drop: ASIA },
});

function loadConfig(file = CFG_FILE) {
  const j = safe.readJsonSync(file);
  for (const k of ['model', 'fetch', 'ws']) if (!j[k]) throw new Error(`config/outlook.json has no "${k}" block`);
  return j;
}
const dirOf = (o = {}) => o.dir || dataDir('outlook', 'OUTLOOK_DIR');

/* ── bars ─────────────────────────────────────────────────────────────────────────────────────────────── */

/** exchange-local trading date of a Yahoo bar (+3 h guard against DST-offset mismatch; bt-premove-days.js) */
const localDate = (tsMs, gmtoffsetSec) => new Date(tsMs + (gmtoffsetSec || 0) * 1000 + 3 * 3600e3).toISOString().slice(0, 10);

/** yahoo-finance2 chart() result → { bars:[{d,o,h,l,c}], meta } (weekend-dated bars dropped, one per date) */
function parseChart(res) {
  const meta = (res && res.meta) || {};
  const off = isNum(meta.gmtoffset) ? meta.gmtoffset : 0;
  const byD = new Map();
  for (const q of (res && res.quotes) || []) {
    if (!q || !isNum(q.close)) continue;
    const ts = q.date instanceof Date ? q.date.getTime() : isNum(q.date) ? q.date : Date.parse(q.date);
    if (!isNum(ts)) continue;
    const d = localDate(ts, off);
    if (isWeekendDay(d)) continue;
    byD.set(d, { d, o: isNum(q.open) ? q.open : null, h: isNum(q.high) ? q.high : null, l: isNum(q.low) ? q.low : null, c: q.close });
  }
  return {
    bars: [...byD.values()].sort((a, b) => (a.d < b.d ? -1 : 1)),
    meta: { gmtoffset: off, tz: meta.exchangeTimezoneName || null, price: isNum(meta.regularMarketPrice) ? meta.regularMarketPrice : null,
            priceAt: meta.regularMarketTime ? new Date(meta.regularMarketTime).toISOString() : null, currency: meta.currency || null },
  };
}
const mergeBars = (oldBars, newBars) => { const m = new Map(); for (const b of oldBars || []) m.set(b.d, b); for (const b of newBars || []) m.set(b.d, b); return [...m.values()].sort((a, b) => (a.d < b.d ? -1 : 1)); };

/** last index with bars[i].d < day (binary search), −1 if none */
function idxLt(bars, day) {
  let lo = 0, hi = bars.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].d < day) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}
const chgOf = (kind, a, b) => (kind === 'bp' ? (a - b) * 100 : (a / b - 1) * 100);

/** mean / sd of an array; sd null under 2 values */
function meanSd(xs) {
  const n = xs.length; if (!n) return { mean: null, sd: null, n: 0 };
  let s = 0; for (const x of xs) s += x; const mean = s / n;
  if (n < 2) return { mean, sd: null, n };
  let v = 0; for (const x of xs) v += (x - mean) * (x - mean);
  return { mean, sd: Math.sqrt(v / (n - 1)), n };
}
/** z of x against a sample; null when the sample is too short or flat */
function zScore(x, sample, minN = 30) {
  const { mean, sd, n } = meanSd(sample);
  if (!isNum(x) || n < minN || !(sd > 0)) return { z: null, mean: r4(mean), sd: r4(sd), n };
  return { z: (x - mean) / sd, mean: r4(mean), sd: r4(sd), n };
}

/**
 * The point-in-time feature of one indicator for target session T (previous NIFTY session P).
 * Reads bars dated < T only, except the OPEN of the bar dated T for mode 'open'. now: ms (Infinity = every bar
 * finished, the backtest). Returns { value, change, unit, z, barDate, refDate, inProgress, sessions, stale, reason }.
 */
function featureAt(ind, bars, T, P, now, mcfg) {
  const W = mcfg.zWindow, minN = mcfg.zMinHistory;
  const unit = ind.kind === 'bp' ? 'bp' : '%';
  const none = (reason) => ({ value: null, change: null, unit, z: null, barDate: null, refDate: null, inProgress: false, sessions: 0, stale: false, reason });
  if (!bars || !bars.length) return none('no bars (series not fetched or empty)');
  if (ind.mode === 'open') {
    const a = idxLt(bars, T);
    const t = a + 1 < bars.length && bars[a + 1].d === T ? a + 1 : -1;
    if (t < 0) return none(`no ${T} bar — ${ind.name.replace(/ \(opening gap\)/, '')} has not opened for the target session yet (opens ${ind.opensIST} IST) or is closed that day`);
    if (a < 0) return none('no bar before the target day');
    const o = bars[t].o;
    if (!isNum(o)) return none(`the ${T} bar has no open`);
    const ref = bars[a];
    const change = chgOf(ind.kind, o, ref.c);
    const sample = [];
    for (let j = Math.max(1, a - W + 1); j <= a; j++) if (isNum(bars[j].o)) sample.push(chgOf(ind.kind, bars[j].o, bars[j - 1].c));
    const zz = zScore(change, sample, minN);
    const stale = daysBetween(ref.d, T) > mcfg.staleDays;
    return { value: r4(o), change: r4(change), unit, z: r4(zz.z), zMean: zz.mean, zSd: zz.sd, zN: zz.n, barDate: T, refDate: ref.d, field: 'open', inProgress: false, sessions: 1, stale,
             reason: stale ? `previous close ${ref.d} is ${daysBetween(ref.d, T)} days before ${T} — stale` : (zz.z === null ? `only ${zz.n} usable gaps of history (need ${minN})` : null) };
  }
  const a = idxLt(bars, T);
  if (a < 0) return none('no bar before the target session');
  const b = idxLt(bars, P);
  if (b < 0) return none('no bar before the previous NIFTY session');
  if (a === b) return { ...none(`no new close since NIFTY's previous session ${P} (last bar ${bars[a].d})`), value: r4(bars[a].c), barDate: bars[a].d, noNewSession: true };
  const finishAt = (DONE_AT[ind.region] || DONE_AT.US)(bars[a].d);
  const inProgress = now < finishAt;
  const change = chgOf(ind.kind, bars[a].c, bars[b].c);
  const sample = [];
  for (let j = Math.max(1, b - W + 1); j <= b; j++) sample.push(chgOf(ind.kind, bars[j].c, bars[j - 1].c));
  const zz = zScore(change, sample, minN);
  const stale = daysBetween(bars[a].d, T) > mcfg.staleDays;
  return { value: r4(bars[a].c), change: r4(change), unit, z: r4(zz.z), zMean: zz.mean, zSd: zz.sd, zN: zz.n, barDate: bars[a].d, refDate: bars[b].d, field: 'close', inProgress, sessions: a - b, stale,
           reason: stale ? `last bar ${bars[a].d} is ${daysBetween(bars[a].d, T)} days before ${T} — stale` : (zz.z === null ? `only ${zz.n} changes of history (need ${minN})` : null) };
}

/** score of a feature set for an edition: average of sign × clip(z) over the present model inputs */
function scoreOf(feats, edition, mcfg) {
  const drop = new Set(((EDITIONS[edition] || {}).drop) || []);
  const parts = [];
  for (const ind of INDICATORS) {
    if (!ind.model || drop.has(ind.key)) continue;
    const f = feats[ind.key];
    if (!f || !isNum(f.z) || f.stale) continue;
    parts.push({ key: ind.key, contribution: ind.sign * clip(f.z, -mcfg.zClip, mcfg.zClip) });
  }
  if (parts.length < mcfg.minInputs) return { score: null, n: parts.length, parts, reason: `only ${parts.length} model inputs present (need ${mcfg.minInputs})` };
  const score = parts.reduce((s, p) => s + p.contribution, 0) / parts.length;
  return { score, n: parts.length, parts, reason: null };
}

/* ── statistics ───────────────────────────────────────────────────────────────────────────────────────── */

function wilson(k, n, z = 1.96) {
  if (!n) return { p: null, lo: null, hi: null, n: 0, k: 0 };
  const p = k / n, z2 = z * z, den = 1 + z2 / n;
  const c = (p + z2 / (2 * n)) / den, h = (z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / den;
  return { p: r4(p), lo: r4(c - h), hi: r4(c + h), n, k };
}
/** hit statistics of predictions (+1/−1) against gaps (%); ties (gap 0) are excluded */
function hitStats(rows, predOf) {
  let n = 0, k = 0, cap = 0, abs = 0;
  for (const r of rows) {
    const p = predOf(r); if (p !== 1 && p !== -1) continue;
    if (!(r.gap !== 0)) continue;
    n++; if (Math.sign(r.gap) === p) k++;
    cap += p * r.gap; abs += Math.abs(r.gap);
  }
  const w = wilson(k, n);
  return { n, hits: k, hitRate: w.p, ci95: [w.lo, w.hi], meanGapCapturedPct: n ? r4(cap / n) : null, meanAbsGapPct: n ? r4(abs / n) : null };
}
/** paired comparison on the same rows: b = model right & base wrong, c = the reverse */
function mcnemar(rows, predA, predB) {
  let b = 0, c = 0;
  for (const r of rows) {
    if (!(r.gap !== 0)) continue;
    const a = predA(r), q = predB(r); if ((a !== 1 && a !== -1) || (q !== 1 && q !== -1)) continue;
    const ra = Math.sign(r.gap) === a, rb = Math.sign(r.gap) === q;
    if (ra && !rb) b++; else if (!ra && rb) c++;
  }
  return { modelOnlyRight: b, baseOnlyRight: c, z: b + c ? r3((b - c) / Math.sqrt(b + c)) : null };
}
const bucketOf = (abs, edges) => { let i = 0; for (let j = 0; j < edges.length; j++) if (abs >= edges[j]) i = j; return i; };
const bucketLabel = (i, edges) => (i + 1 < edges.length ? `|score| ${edges[i]}–${edges[i + 1]}` : `|score| ≥ ${edges[i]}`);
function reliability(rows, edges) {
  return edges.map((_, i) => {
    const sub = rows.filter((r) => isNum(r.score) && bucketOf(Math.abs(r.score), edges) === i);
    const h = hitStats(sub, (r) => Math.sign(r.score) || null);
    return { bucket: i, label: bucketLabel(i, edges), ...h };
  });
}
/** ridge regression with an unpenalised intercept (Gaussian elimination); X rows are arrays */
function ridgeFit(X, y, lambda) {
  const k = X[0].length + 1;
  const A = Array.from({ length: k }, () => new Array(k).fill(0)), v = new Array(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    const row = [1, ...X[i]];
    for (let p = 0; p < k; p++) { v[p] += row[p] * y[i]; for (let q = 0; q < k; q++) A[p][q] += row[p] * row[q]; }
  }
  for (let p = 1; p < k; p++) A[p][p] += lambda;
  for (let c = 0; c < k; c++) {
    let piv = c; for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]]; [v[c], v[piv]] = [v[piv], v[c]];
    if (Math.abs(A[c][c]) < 1e-12) continue;
    for (let r = 0; r < k; r++) { if (r === c) continue; const f = A[r][c] / A[c][c]; if (!f) continue; for (let q = c; q < k; q++) A[r][q] -= f * A[c][q]; v[r] -= f * v[c]; }
  }
  return v.map((x, i) => (Math.abs(A[i][i]) < 1e-12 ? 0 : x / A[i][i]));
}

/* ── measurement (walk-forward on history on disk + the Yahoo cache) ─────────────────────────────────── */

/**
 * measure({ series: { key: bars[] }, nifty: bars[] (d,o,h,l,c), cfg }) → the frozen measurement.
 * Every row uses featureAt() — the exact code the live outlook uses — with now = Infinity (all bars finished).
 */
function measure({ series, nifty, cfg, asOf = Date.now() }) {
  const M = cfg.model;
  const rows = [];
  for (let i = 1; i < nifty.length; i++) {
    const T = nifty[i].d, P = nifty[i - 1].d;
    if (daysBetween(P, T) > 5) continue;                       // a hole in the NIFTY file, not one session
    if (!isNum(nifty[i].o) || !isNum(nifty[i - 1].c)) continue;
    const gap = (nifty[i].o / nifty[i - 1].c - 1) * 100;
    const feats = {};
    for (const ind of INDICATORS) if (ind.model) feats[ind.key] = featureAt(ind, series[ind.key] || [], T, P, Infinity, M);
    const row = { T, P, gap, spx: feats.spx && isNum(feats.spx.change) ? feats.spx.change : null, z: {}, score: {} };
    for (const ind of INDICATORS) if (ind.model) row.z[ind.key] = feats[ind.key].stale ? null : feats[ind.key].z;
    for (const e of Object.keys(EDITIONS)) row.score[e] = scoreOf(feats, e, M).score;
    rows.push(row);
  }
  const split = (r) => (r.T <= M.trainEnd ? 'train' : r.T >= M.testStart ? 'test' : null);
  const out = { ok: true, info: INFO, model: M.name, asOf: new Date(asOf).toISOString(), rows: rows.length,
                span: rows.length ? [rows[0].T, rows[rows.length - 1].T] : null, trainEnd: M.trainEnd, testStart: M.testStart, editions: {} };
  const up = () => 1;
  const spxSign = (r) => (isNum(r.spx) && r.spx !== 0 ? Math.sign(r.spx) : 1);    // no S&P change → the base says up
  for (const e of Object.keys(EDITIONS)) {
    const drop = new Set(EDITIONS[e].drop);
    const keys = INDICATORS.filter((i) => i.model && !drop.has(i.key)).map((i) => i.key);
    const scored = rows.filter((r) => isNum(r.score[e])).map((r) => ({ ...r, score: r.score[e] }));
    const pred = (r) => Math.sign(r.score) || null;
    const res = { label: EDITIONS[e].label, inputs: keys, weights: 'equal (1/n of the inputs present), sign = textbook direction, no fitting' };
    for (const part of ['train', 'test']) {
      const R = scored.filter((r) => split(r) === part);
      res[part] = { span: R.length ? [R[0].T, R[R.length - 1].T] : null, model: hitStats(R, pred), baselineSpxSign: hitStats(R, spxSign), baselineAlwaysUp: hitStats(R, up),
                    vsSpxSign: mcnemar(R, pred, spxSign), reliability: reliability(R, M.buckets) };
    }
    /* per-indicator, test only: does sign × z alone get the gap direction? (information, not a model) */
    const perInd = {};
    const testRows = scored.filter((r) => split(r) === 'test');
    for (const k of keys) { const ind = BY_KEY.get(k); perInd[k] = hitStats(testRows.filter((r) => isNum(r.z[k]) && r.z[k] !== 0), (r) => Math.sign(ind.sign * r.z[k])); }
    res.perIndicatorTest = perInd;
    /* ridge fitted on train only, frozen, scored on test (comparison only — the published score stays equal-weight) */
    const trainR = scored.filter((r) => split(r) === 'train');
    if (trainR.length > 100) {
      const Xof = (r) => keys.map((k) => (isNum(r.z[k]) ? BY_KEY.get(k).sign * clip(r.z[k], -M.zClip, M.zClip) : 0));
      const beta = ridgeFit(trainR.map(Xof), trainR.map((r) => r.gap), M.ridgeLambda);
      const fp = (r) => { const x = Xof(r); let s = beta[0]; for (let j = 0; j < x.length; j++) s += beta[j + 1] * x[j]; return Math.sign(s) || null; };
      const rt = hitStats(testRows, fp), rm = mcnemar(testRows, fp, spxSign);
      res.ridgeFrozen = { note: 'fitted on the train years only, frozen, then scored on the test years. Chosen AFTER the test window was seen, so it is a CANDIDATE: '
                            + 'shown beside the headline and graded by the forward accuracy log; it does not replace the pre-declared equal-weight score until that log confirms it',
                          intercept: r4(beta[0]), coef: Object.fromEntries(keys.map((k, j) => [k, r4(beta[j + 1])])), inputs: keys,
                          test: rt, vsSpxSign: rm,
                          beatsBaselinesOutOfSample: !!(rt.hitRate > res.test.baselineSpxSign.hitRate && rt.hitRate > res.test.baselineAlwaysUp.hitRate && rm.z > 1.96) };
    }
    const t = res.test;
    const beatsUp = t.model.hitRate !== null && t.baselineAlwaysUp.hitRate !== null && t.model.hitRate > t.baselineAlwaysUp.hitRate;
    const beatsSpx = t.model.hitRate !== null && t.baselineSpxSign.hitRate !== null && t.model.hitRate > t.baselineSpxSign.hitRate;
    const paired = isNum(t.vsSpxSign.z) && t.vsSpxSign.z > 1.96;
    res.edge = !!(beatsUp && beatsSpx && paired);
    res.edgeWhy = res.edge
      ? `test ${pct(t.model.hitRate)} beats S&P-sign ${pct(t.baselineSpxSign.hitRate)} and always-up ${pct(t.baselineAlwaysUp.hitRate)}; paired z ${t.vsSpxSign.z}`
      : `NO EDGE out of sample: test hit ${pct(t.model.hitRate)} (n ${t.model.n}) vs S&P-sign alone ${pct(t.baselineSpxSign.hitRate)} and always-up ${pct(t.baselineAlwaysUp.hitRate)}; `
        + `paired z vs S&P-sign ${t.vsSpxSign.z} (needs > 1.96) — the score adds nothing a trader does not get from the S&P close`;
    out.editions[e] = res;
  }
  out.dataNotes = { niftySessions: nifty.length, rowsScored: Object.fromEntries(Object.keys(EDITIONS).map((e) => [e, rows.filter((r) => isNum(r.score[e])).length])),
                    seriesBars: Object.fromEntries(Object.entries(series).map(([k, b]) => [k, b.length ? `${b.length} bars ${b[0].d}..${b[b.length - 1].d}` : 'none'])) };
  return out;
}
const pct = (p) => (isNum(p) ? `${(p * 100).toFixed(1)}%` : 'n/a');

/** the confidence of a live score from the measurement (test-window bucket), or UNMEASURED */
function confidenceOf(score, edition, meas, M) {
  if (!isNum(score)) return { label: 'UNMEASURED', why: 'no score' };
  if (edition === 'preview') return { label: 'UNMEASURED', why: 'preview edition: built while the US session is still trading — daily history cannot replay that moment' };
  const E = meas && meas.editions && meas.editions[edition];
  if (!E) return { label: 'UNMEASURED', why: 'no measurement on disk (run node outlook.js --job=measure)' };
  const i = bucketOf(Math.abs(score), M.buckets);
  const b = E.test.reliability[i];
  if (!b || b.n < M.minBucketN) return { label: 'UNMEASURED', why: `test bucket ${bucketLabel(i, M.buckets)} has ${b ? b.n : 0} sessions (need ${M.minBucketN})` };
  return { label: 'MEASURED_OUT_OF_SAMPLE', p: b.hitRate, ci95: b.ci95, n: b.n, bucket: b.label, window: E.test.span,
           meanAbsGapPct: b.meanAbsGapPct, means: `in ${b.n} test sessions with this |score|, the gap went the lean's way ${pct(b.hitRate)} of the time` };
}

/* ── sectors (exposure, textbook channels — NOT measured) ─────────────────────────────────────────────── */

const DRIVERS = Object.freeze([
  { driver: 'CRUDE', ind: 'brent', label: 'Brent crude' },
  { driver: 'USDINR', ind: 'usdinr', label: 'USD/INR (up = rupee weaker)' },
  { driver: 'US_TECH', ind: 'ndx', label: 'US tech (Nasdaq)' },
  { driver: 'METALS', ind: 'copper', label: 'Copper (metals proxy)' },
  { driver: 'USD', ind: 'dxy', label: 'US dollar index' },
  { driver: 'YIELDS', ind: 'us10y', label: 'US 10-year yield' },
  { driver: 'GOLD', ind: 'gold', label: 'Gold' },
  { driver: 'RISK', ind: 'vix', label: 'CBOE VIX (fear)' },
  { driver: 'CHINA', ind: 'hsi', label: 'Hang Seng (China demand proxy)' },
]);
const SECTOR_RULES = Object.freeze([
  { id: 'OMC', label: 'Oil marketing companies', match: { symbols: ['BPCL', 'HINDPETRO', 'IOC'] }, sens: { CRUDE: -1, USDINR: -0.5 }, why: 'crude is their input; pump prices lag; crude is paid in dollars' },
  { id: 'UPSTREAM', label: 'Oil & gas producers', match: { symbols: ['ONGC', 'OIL'] }, sens: { CRUDE: 1 }, why: 'they sell crude' },
  { id: 'PAINTS', label: 'Paints & adhesives', match: { symbols: ['ASIANPAINT', 'PIDILITIND'] }, sens: { CRUDE: -1 }, why: 'crude-derived raw materials' },
  { id: 'AVIATION', label: 'Aviation', match: { symbols: ['INDIGO'] }, sens: { CRUDE: -1, USDINR: -1 }, why: 'jet fuel and dollar-priced leases' },
  { id: 'IT', label: 'IT services exporters', match: { industries: ['IT - Software', 'IT - Services'] }, sens: { US_TECH: 1, USDINR: 1 }, why: 'US clients, dollar revenue' },
  { id: 'PHARMA', label: 'Pharma exporters', match: { industries: ['Pharmaceuticals & Biotechnology'] }, sens: { USDINR: 1 }, why: 'dollar revenue from US generics' },
  { id: 'METALS', label: 'Metals & mining', match: { sectors: ['Metals & Mining'] }, sens: { METALS: 1, USD: -1, CHINA: 0.5 }, why: 'world metal prices, priced in dollars, China demand' },
  { id: 'BANKS', label: 'Banks', match: { industries: ['Banks'] }, sens: { YIELDS: -1 }, why: 'rates and foreign flows' },
  { id: 'NBFC', label: 'NBFCs / housing finance', match: { industries: ['Finance'] }, sens: { YIELDS: -1 }, why: 'borrowing cost' },
  { id: 'REALTY', label: 'Realty', match: { sectors: ['Realty'] }, sens: { YIELDS: -1 }, why: 'rate-sensitive demand' },
  { id: 'GOLD_LOANS', label: 'Gold-loan financiers', match: { symbols: ['MUTHOOTFIN', 'MANAPPURAM'] }, sens: { GOLD: 1 }, why: 'collateral value' },
  { id: 'CAPMKT', label: 'Capital-market intermediaries', match: { industries: ['Capital Markets'], symbols: ['BSE', 'CDSL'] }, sens: { RISK: -1 }, why: 'volumes follow risk appetite' },
]);

/** F&O symbols (config/ema-cross-watchlist.json) + sector/industry (market-data/india_stock_master.json) */
function loadUniverse(root = ROOT) {
  const out = { symbols: [], master: new Map(), notes: [] };
  try { const w = safe.readJsonSync(path.join(root, 'config', 'ema-cross-watchlist.json')); out.symbols = [...new Set(w.lists.flatMap((l) => l.stocks.map((s) => s.symbol)))]; out.listFor = w.expiry || null; }
  catch (e) { out.notes.push('F&O list unreadable: ' + e.message); }
  try {
    const rows = safe.readJsonSync(path.join(root, 'market-data', 'india_stock_master.json'));
    for (const r of Array.isArray(rows) ? rows : []) if (r && r.nse_symbol) out.master.set(String(r.nse_symbol).toUpperCase(), { sector: r.sector || null, industry: r.industry || null });
  } catch (e) { out.notes.push('stock master unreadable: ' + e.message); }
  return out;
}
function stocksFor(rule, uni) {
  const m = rule.match, out = [];
  for (const s of uni.symbols) {
    const r = uni.master.get(s) || {};
    if ((m.symbols && m.symbols.includes(s)) || (m.industries && m.industries.includes(r.industry)) || (m.sectors && m.sectors.includes(r.sector))) out.push(s);
  }
  return out;
}
function sectorsOf(feats, uni, mcfg) {
  const z = {}; const drivers = [];
  for (const d of DRIVERS) {
    const f = feats[d.ind];
    const zv = f && isNum(f.z) && !f.stale ? clip(f.z, -mcfg.zClip, mcfg.zClip) : null;
    z[d.driver] = zv;
    drivers.push({ driver: d.driver, label: d.label, indicator: d.ind, change: f ? f.change : null, unit: f ? f.unit : null, z: r2(zv), unusual: isNum(zv) && Math.abs(zv) >= 1, reason: zv === null ? (f && f.reason) || 'not available' : null });
  }
  const sectors = SECTOR_RULES.map((rule) => {
    let exposure = 0, net = 0; const via = [];
    for (const [drv, s] of Object.entries(rule.sens)) {
      if (!isNum(z[drv])) { via.push({ driver: drv, sensitivity: s, z: null, effect: null }); continue; }
      const e = s * z[drv]; exposure += Math.abs(e); net += e;
      via.push({ driver: drv, sensitivity: s, z: r2(z[drv]), effect: r2(e) });
    }
    const stocks = stocksFor(rule, uni);
    return { id: rule.id, label: rule.label, exposure: r2(exposure), channel: Math.abs(net) < 0.25 ? 'mixed / small' : net > 0 ? 'supportive' : 'adverse', net: r2(net), via, why: rule.why, stocks, nStocks: stocks.length };
  }).sort((a, b) => b.exposure - a.exposure);
  return { info: INFO, basis: 'UNMEASURED — textbook transmission channels (sensitivity −1…+1 set by hand), multiplied by tonight\'s z of each driver. Exposure, not a buy/sell: which F&O names tonight\'s unusual moves reach.',
           universe: { fnoStocks: uni.symbols.length, listFor: uni.listFor || null, sectorSource: 'market-data/india_stock_master.json', notes: uni.notes }, drivers, sectors };
}

/* ── fetch + cache ────────────────────────────────────────────────────────────────────────────────────── */

let _yf = null;
function defaultChart() {
  if (!_yf) { const YF = require('yahoo-finance2').default; _yf = new YF({ suppressNotices: ['yahooSurvey', 'ripHistorical'] }); }
  return (sym, opts) => _yf.chart(sym, opts, { validateResult: false });
}
const cacheFile = (dir, key) => path.join(dir, 'cache', `${key}.json`);
function readCache(dir, key) { try { return safe.readJsonSync(cacheFile(dir, key), { fallback: null }); } catch (_) { return null; } }

/**
 * refresh every indicator's cache (incremental: from the last cached bar − overlapDays, or historyFrom).
 * chart: (sym, {period1, interval}) → yahoo-finance2-like result. Returns { key: { bars, meta, fetchedAt, error } }.
 */
async function refreshAll({ dir, cfg, chart = defaultChart(), now = Date.now(), keys = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  const out = {};
  fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  const list = INDICATORS.filter((i) => !keys || keys.includes(i.key));
  for (let n = 0; n < list.length; n++) {
    const ind = list[n];
    const old = readCache(dir, ind.key);
    const lastD = old && old.bars && old.bars.length ? old.bars[old.bars.length - 1].d : null;
    const from = lastD ? new Date(Date.parse(lastD + 'T00:00:00Z') - cfg.fetch.overlapDays * DAY_MS) : new Date(cfg.fetch.historyFrom + 'T00:00:00Z');
    try {
      const res = await chart(ind.sym, { period1: from, period2: new Date(now), interval: '1d' });
      const p = parseChart(res);
      if (!p.bars.length) throw new Error('no bars in the answer');
      const bars = mergeBars(old && old.bars, p.bars);
      const rec = { key: ind.key, sym: ind.sym, name: ind.name, source: SOURCE, fetchedAt: new Date(now).toISOString(), meta: p.meta, bars, lastError: null };
      safe.writeJsonSync(cacheFile(dir, ind.key), rec);
      out[ind.key] = rec; log(`${ind.key} ${ind.sym}: ${p.bars.length} new/updated, ${bars.length} cached, last ${bars[bars.length - 1].d}`);
    } catch (e) {
      const msg = String((e && e.message) || e).slice(0, 200);
      out[ind.key] = old ? { ...old, lastError: msg, lastErrorAt: new Date(now).toISOString() } : { key: ind.key, sym: ind.sym, bars: [], error: msg };
      log(`${ind.key} ${ind.sym}: FAILED ${msg}${old ? ' (cache kept)' : ''}`);
    }
    if (n + 1 < list.length) await sleep(cfg.fetch.gapMs);
  }
  return out;
}
function loadAllCached(dir) { const o = {}; for (const i of INDICATORS) o[i.key] = readCache(dir, i.key) || { key: i.key, sym: i.sym, bars: [], error: 'never fetched' }; return o; }

/* ── NIFTY bars (disk first, no broker) ───────────────────────────────────────────────────────────────── */

async function niftyBarsFromDisk(sym = 'NIFTY') {
  const { DailyCandles } = require('./daily-candles');
  const r = await new DailyCandles({}).series(sym, { years: 12, fill: false });     // fill:false → never a broker request
  return { bars: (r.bars || []).map((b) => ({ d: b[0], o: b[1], h: b[2], l: b[3], c: b[4], src: b[6] })), source: 'daily-candles.js (disk: NSE index archive, nifty-daily.json, recorded 1-minute file; broker fill OFF)', last: r.to };
}
/** disk bars, then Yahoo ^NSEI cache for any later day */
function mergeNifty(disk, yahooBars) {
  const m = new Map(); for (const b of yahooBars || []) m.set(b.d, { ...b, src: 'yahoo ^NSEI' }); for (const b of disk || []) m.set(b.d, b);
  return [...m.values()].sort((a, b) => (a.d < b.d ? -1 : 1));
}

/* ── the target session ───────────────────────────────────────────────────────────────────────────────── */

function calendar() { return require('./market-calendar'); }
/** before 09:15 IST on a trading day → today; else the next trading day. P = the trading day before T. */
function targetOf(now, cal = calendar()) {
  const today = istDay(now);
  const T = cal.isTradingDay(today) && istMin(now) < 9 * 60 + 15 ? today : cal.nextTradingDay(today);
  return { T, P: cal.prevTradingDay(T), today, holidayListed: cal.yearCovered(T) };
}

/* ── build one outlook (pure given its inputs) ────────────────────────────────────────────────────────── */

function buildOutlook({ series, cfg, now, T, P, job, measurement = null, universe = null, niftyCtx = null, fiiDii = null, holidayListed = true }) {
  const M = cfg.model;
  const feats = {}; const indicators = []; const missing = [];
  let maxCloseDateUsed = null;
  for (const ind of INDICATORS) {
    const s = series[ind.key] || {};
    const f = featureAt(ind, s.bars || [], T, P, now, M);
    feats[ind.key] = f;
    if (f.field === 'close' && f.barDate && (!maxCloseDateUsed || f.barDate > maxCloseDateUsed)) maxCloseDateUsed = f.barDate;
    const fetchedAt = s.fetchedAt || null;
    const row = { key: ind.key, name: ind.name, group: ind.group, sym: ind.sym, source: SOURCE, mode: ind.mode, value: f.value, change: f.change, unit: f.unit, z: r2(f.z),
                  sign: ind.sign, upIs: ind.sign > 0 ? 'good for NIFTY' : ind.sign < 0 ? 'bad for NIFTY' : 'shown only', inModel: ind.model,
                  barDate: f.barDate, refDate: f.refDate, sessions: f.sessions, inProgress: f.inProgress, stale: f.stale,
                  fetchedAt, fetchAgeMin: fetchedAt ? Math.round((now - Date.parse(fetchedAt)) / 60e3) : null, fetchError: s.lastError || s.error || null, reason: f.reason };
    indicators.push(row);
    if (f.value === null || f.z === null) missing.push({ key: ind.key, name: ind.name, reason: f.reason || s.error || 'unknown' });
  }
  for (const x of NOT_FETCHED) { indicators.push({ key: x.key, name: x.name, group: x.group, value: null, change: null, z: null, inModel: false, reason: x.reason }); missing.push({ key: x.key, name: x.name, reason: x.reason }); }
  const fd = fiiDii || { value: null, reason: 'not read' };
  indicators.push({ key: 'fiidii', name: 'FII / DII cash flows', group: 'India', value: fd.value || null, asOf: fd.asOf || null, z: null, inModel: false, reason: fd.reason || null, source: 'data/fii-dii.json (event-engine; filled only by POST /api/fii-dii)' });
  if (!fd.value) missing.push({ key: 'fiidii', name: 'FII / DII cash flows', reason: fd.reason });

  const modelInputs = INDICATORS.filter((i) => i.model);
  const preview = modelInputs.some((i) => feats[i.key] && feats[i.key].inProgress && isNum(feats[i.key].z));
  const asiaOpen = ASIA.filter((k) => feats[k] && isNum(feats[k].z) && !feats[k].stale);
  const edition = preview ? 'preview' : asiaOpen.length === 3 ? 'morning' : asiaOpen.includes('nikkei') || asiaOpen.includes('kospi') ? 'early' : 'evening';
  const sc = scoreOf(feats, preview ? 'morning' : edition, M);
  const score = isNum(sc.score) ? r3(sc.score) : null;
  const lean = score === null ? 'NONE' : score > 0 ? 'UP' : score < 0 ? 'DOWN' : 'NONE';
  const E = measurement && measurement.editions && measurement.editions[preview ? 'evening' : edition];
  const edge = E && !preview ? E.edge : null;
  const confidence = confidenceOf(score, edition, measurement, M);
  const contributions = sc.parts.map((p) => ({ key: p.key, name: BY_KEY.get(p.key).name, contribution: r3(p.contribution / sc.parts.length), signedZ: r3(p.contribution) }))
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  const RF = E && E.ridgeFrozen;
  let candidate = null;
  if (RF) {
    let s = RF.intercept; const used = [];
    for (const k of RF.inputs) { const f = feats[k]; if (f && isNum(f.z) && !f.stale) { s += RF.coef[k] * BY_KEY.get(k).sign * clip(f.z, -M.zClip, M.zClip); used.push(k); } }
    candidate = { name: 'ridge fitted on 2014–2020, frozen (v2 CANDIDATE)', status: 'CANDIDATE — chosen after the test window was seen; the forward accuracy log decides. Not the headline.',
                  predictedGapPct: r3(s), lean: s > 0 ? 'UP' : s < 0 ? 'DOWN' : 'NONE', inputsUsed: used, edition: preview ? 'evening' : edition,
                  test: { span: E.test.span, model: RF.test, vsSpxSign: RF.vsSpxSign, beatsBaselinesOutOfSample: RF.beatsBaselinesOutOfSample },
                  measuredFor: preview ? 'evening edition (this is a preview — UNMEASURED at this hour)' : edition };
  }
  const id = `${T}_${job}_${new Date(now).toISOString().replace(/[-:]/g, '').slice(0, 13)}`;
  const t = E && E.test;
  const plain = score === null
    ? `No outlook score for ${T}: ${sc.reason}.`
    : `NIFTY ${T}: the overnight world leans ${lean === 'UP' ? 'to a gap UP' : lean === 'DOWN' ? 'to a gap DOWN' : 'nowhere'} (score ${score > 0 ? '+' : ''}${score} from ${sc.n} inputs). `
      + (t ? `Measured out of sample (${t.span ? t.span.join('→') : ''}): this edition called the gap direction ${pct(t.model.hitRate)} [${pct(t.model.ci95[0])}–${pct(t.model.ci95[1])}] of ${t.model.n} sessions; the S&P close alone ${pct(t.baselineSpxSign.hitRate)}; always-up ${pct(t.baselineAlwaysUp.hitRate)}. Edge: ${edge === null ? 'unmeasured (preview)' : edge ? 'yes' : 'NO'}. ` : 'Not measured yet. ')
      + (preview ? 'PREVIEW: the US session is still trading — this number will change; the 06:30 and 08:45 editions are the measured ones. ' : '')
      + 'Information only — not a trade instruction.';
  return {
    ok: true, info: INFO, kind: 'next-session-outlook', id, job, publishedAt: new Date(now).toISOString(),
    target: { session: T, prevSession: P, holidayListListed: holidayListed, note: holidayListed ? null : `config/market-holidays.json has no list for ${T.slice(0, 4)} — ${T} may be a holiday` },
    edition, editionLabel: preview ? 'preview — weekday evening, US session still trading (UNMEASURED)' : EDITIONS[edition].label,
    headline: { lean, score, nInputs: sc.n, confidence, edge,
                edgeWhy: !E ? 'not measured yet' : preview ? `preview edition is not measured; the measured evening edition says: ${E.edgeWhy}` : E.edgeWhy, plain, reason: sc.reason },
    contributions,
    candidate,
    indicators, missing,
    nifty: niftyCtx,
    sectors: universe ? sectorsOf(feats, universe, M) : null,
    model: { name: M.name, weights: 'equal: score = mean of sign × clip(z, ±' + M.zClip + ') over the model inputs present', zWindow: M.zWindow, minInputs: M.minInputs,
             inputs: modelInputs.map((i) => ({ key: i.key, sign: i.sign })), measuredAt: measurement ? measurement.asOf : null,
             test: t ? { span: t.span, model: t.model, baselineSpxSign: t.baselineSpxSign, baselineAlwaysUp: t.baselineAlwaysUp, vsSpxSign: t.vsSpxSign } : null },
    pointInTime: { asOf: new Date(now).toISOString(), maxCloseBarDateUsed: maxCloseDateUsed, openBarDateUsed: asiaOpen.length ? T : null,
                   rule: 'close-type series: bars dated < target only (C(last < T) / C(last < P)); Asian indices: only the OPEN of the bar dated T; nothing else dated ≥ T is read' },
    disclaimer: 'INFO ONLY. A summary of overnight markets and its measured record. Not advice and not a trade instruction; most directional signals measured in this repository had no edge.',
  };
}

function niftyContext(bars, P, sym) {
  const i = bars.findIndex((b) => b.d === P);
  if (i < 0) return { symbol: sym, prevSession: P, close: null, reason: `no ${sym} bar for ${P} on disk or in the Yahoo cache` };
  const b = bars[i], prev = i > 0 ? bars[i - 1] : null;
  return { symbol: sym, prevSession: P, open: b.o, high: b.h, low: b.l, close: b.c, rangePts: r2(b.h - b.l), rangePct: r2(((b.h - b.l) / b.c) * 100),
           returnPct: prev ? r2((b.c / prev.c - 1) * 100) : null, source: b.src || null };
}
function readFiiDii(file) {
  try {
    const j = safe.readJsonSync(file);
    const rows = Array.isArray(j) ? j : [];
    if (!rows.length) return { value: null, reason: 'data/fii-dii.json is empty — the bot has no FII/DII feed; rows arrive only by a manual POST /api/fii-dii' };
    const last = rows[0];
    return { value: last, asOf: last.date || last.at || null, reason: null };
  } catch (e) { return { value: null, reason: `data/fii-dii.json unreadable: ${e.message}` }; }
}

/* ── accuracy log ─────────────────────────────────────────────────────────────────────────────────────── */

const accFile = (dir) => path.join(dir, 'accuracy.jsonl');
function readAccuracy(dir) {
  let txt = ''; try { txt = fs.readFileSync(accFile(dir), 'utf8'); } catch (_) { return []; }
  const out = []; for (const line of txt.split(/\r?\n/)) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch (e) { noteCatch('jsonl-torn-line', e); /* a torn line is skipped, not invented */ } }
  return out;
}
function writeAccuracy(dir, recs) { safe.writeFileAtomicSync(accFile(dir), recs.map((r) => JSON.stringify(r)).join('\n') + (recs.length ? '\n' : '')); }
function accuracyRecord(o) {
  return { id: o.id, publishedAt: o.publishedAt, job: o.job, edition: o.edition, target: o.target.session, prevSession: o.target.prevSession,
           score: o.headline.score, lean: o.headline.lean, nInputs: o.headline.nInputs, confidence: o.headline.confidence.label === 'MEASURED_OUT_OF_SAMPLE' ? o.headline.confidence.p : null,
           edge: o.headline.edge, candidate: o.candidate ? { lean: o.candidate.lean, predictedGapPct: o.candidate.predictedGapPct } : null, inputs: Object.fromEntries(o.indicators.filter((i) => i.inModel).map((i) => [i.key, { change: i.change, z: i.z, barDate: i.barDate, inProgress: !!i.inProgress }])),
           pointInTime: o.pointInTime, actual: null };
}
/** fill the actual gap / close of every record whose target session has a bar; returns how many were filled, plus
 *  missedGrades[] (T164): every record whose target is a finished TRADING day with no NIFTY bar — it stays actual:null
 *  (a later fill can still grade it), but it is named instead of silently skipped. */
function fillActuals(dir, bars, now, cal = calendar()) {
  const recs = readAccuracy(dir); let filled = 0; const missedGrades = [];
  const by = new Map(bars.map((b) => [b.d, b]));
  for (const r of recs) {
    if (r.actual && !(r.actual.close === null && !r.actual.noSession)) continue;   // filled, unless only the open was known
    const tb = by.get(r.target);
    if (!tb) {
      const done = r.target < istDay(now) || (r.target === istDay(now) && istMin(now) >= 15 * 60 + 35);
      if (done && !cal.isTradingDay(r.target)) { r.actual = { noSession: true, why: `${r.target} was not a trading day`, filledAt: new Date(now).toISOString() }; filled++; }
      else if (done && !r.actual) missedGrades.push({ id: r.id, target: r.target, why: `${r.target} was a trading day but the NIFTY bars have no bar for it` });
      continue;
    }
    const i = bars.indexOf(tb); const pb = i > 0 ? bars[i - 1] : null;
    if (!pb || !isNum(tb.o) || !isNum(pb.c)) continue;
    const gapPct = r4((tb.o / pb.c - 1) * 100);
    const sessionDone = r.target < istDay(now) || istMin(now) >= 15 * 60 + 35;
    r.actual = { prevSession: pb.d, prevClose: pb.c, open: tb.o, gapPct, gapDir: gapPct > 0 ? 'UP' : gapPct < 0 ? 'DOWN' : 'FLAT',
                 close: sessionDone ? tb.c : null, closeChgPct: sessionDone ? r4((tb.c / pb.c - 1) * 100) : null,
                 hit: r.lean === 'NONE' || gapPct === 0 ? null : (r.lean === 'UP') === (gapPct > 0),
                 candidateHit: !r.candidate || r.candidate.lean === 'NONE' || gapPct === 0 ? null : (r.candidate.lean === 'UP') === (gapPct > 0),
                 prevSessionMatches: pb.d === r.prevSession, source: tb.src || null, filledAt: new Date(now).toISOString() };
    filled++;
  }
  if (filled) writeAccuracy(dir, recs);
  return { filled, total: recs.length, missedGrades };
}
/** T164 step 2 — READ ONLY (the bot never writes the accuracy file; the Task Scheduler jobs do): a record with no
 *  actual whose target is a trading day BEFORE today with no NIFTY bar. Today's target is never missed here: its
 *  daily bar arrives with the evening job (20:00), so a 17:05 bot start would raise a false alarm (it did, 10-13). */
function missedGradesOf(recs, bars, now, cal = calendar()) {
  const have = new Set(bars.map((b) => b.d)); const out = [];
  for (const r of recs) {
    if (r.actual || have.has(r.target)) continue;
    if (r.target < istDay(now) && cal.isTradingDay(r.target)) out.push({ id: r.id, target: r.target, why: `${r.target} was a trading day but the NIFTY bars have no bar for it` });
  }
  return out;
}
/** the P5 alert candidate for ONE target day (alerts-engine rule 41 outlookGradeMissed; critical → always delivered;
 *  onceKey per target, so three editions for the same day = one alert). ids: the records of that target. */
function missedGradeAlert(m, ids = [m.id]) {
  return { rule: 'outlookGradeMissed', priority: 'P5', critical: true, tag: 'INDEX', subject: 'outlook',
    onceKey: `outlookGradeMissed|${m.target}`, title: `Outlook not graded: ${m.target} (${ids.length} outlook${ids.length > 1 ? 's' : ''})`,
    fields: { ids, target: m.target, why: m.why, extra3: [m.why, ...ids] },
    gu: `${m.target} નો outlook ચકાસાયો નથી — તે દિવસનો NIFTY ભાવ મળ્યો નથી` };
}
let LAST_GRADE_CHECK = null;
/** at the bot's start (alerts-engine.mount, like token-sources): name every missed grade + one P5 alert each.
 *  deps { engine, dir, bars, now, cal, log }; reads data/outlook/accuracy + the NIFTY bars on disk; writes nothing. */
async function gradeCheck(deps = {}) {
  const log = deps.log || console; const now = deps.now || Date.now(); const cal = deps.cal || calendar();
  const dir = deps.dir || dirOf();
  let bars = deps.bars;
  if (!bars) {
    const disk = await niftyBarsFromDisk('NIFTY').catch(() => ({ bars: [] }));
    bars = mergeNifty(disk.bars, (readCache(dir, 'nifty') || {}).bars || []);
  }
  const missedGrades = missedGradesOf(readAccuracy(dir), bars, now, cal);
  const alerts = []; const byTarget = new Map();
  for (const m of missedGrades) { log.warn(`[outlook] missed grade ${m.id}: ${m.why}`); if (!byTarget.has(m.target)) byTarget.set(m.target, []); byTarget.get(m.target).push(m); }
  for (const ms of byTarget.values()) {
    const m = ms[0]; const cand = missedGradeAlert(m, ms.map((x) => x.id)); let a = null;
    if (deps.engine && typeof deps.engine.emit === 'function') {
      try { a = deps.engine.emit(cand, now); } catch (e) { log.warn(`[outlook] P5 alert NOT raised (${e.message})`); }
      alerts.push(a ? { id: a.id, target: m.target } : { target: m.target, notEmitted: 'engine.emit returned null (rule off or already raised)' });
    } else alerts.push({ target: m.target, notEmitted: 'no alerts engine' });
  }
  LAST_GRADE_CHECK = { checkedAt: new Date(now).toISOString(), missedGrades, alerts };
  return LAST_GRADE_CHECK;
}
const lastGradeCheck = () => LAST_GRADE_CHECK;
/** ISO-8601 week of a YYYY-MM-DD day: { week:'YYYY-Www', monday, friday } (the week-year can differ from the calendar year) */
function isoWeek(day) {
  const d = new Date(day + 'T00:00:00Z');
  const wd = d.getUTCDay() || 7;                                   // Mon 1 … Sun 7
  const mon = new Date(d); mon.setUTCDate(d.getUTCDate() - (wd - 1));
  const thu = new Date(d); thu.setUTCDate(d.getUTCDate() + (4 - wd));   // the Thursday decides the week-year
  const y = thu.getUTCFullYear();
  const wk = Math.floor((thu - Date.UTC(y, 0, 1)) / 86400e3 / 7) + 1;
  const fri = new Date(mon); fri.setUTCDate(mon.getUTCDate() + 4);
  return { week: `${y}-W${String(wk).padStart(2, '0')}`, monday: mon.toISOString().slice(0, 10), friday: fri.toISOString().slice(0, 10) };
}
/**
 * T35 weekly series of the forward record. `once` = ONE graded outlook per target session (onePer). For each ISO week
 * that holds at least one graded session: that week's n / hits, and the CUMULATIVE n / hits / hit rate / Wilson CI to
 * the end of it, with the S&P-sign and always-up baselines graded on exactly the same sessions. A session counts only
 * when the model was graded (actual.hit true / false: lean not NONE, gap not 0), so all three share one n.
 */
function accuracySeries(once) {
  const graded = once.filter((r) => r.actual && (r.actual.hit === true || r.actual.hit === false) && isNum(r.actual.gapPct) && r.actual.gapPct !== 0)
    .sort((a, b) => a.target.localeCompare(b.target));
  const spxPred = (r) => { const c = r.inputs && r.inputs.spx ? r.inputs.spx.change : null; return isNum(c) && c !== 0 ? Math.sign(c) : 1; };
  const weeks = new Map();
  for (const r of graded) { const w = isoWeek(r.target); if (!weeks.has(w.week)) weeks.set(w.week, { ...w, rows: [] }); weeks.get(w.week).rows.push(r); }
  const out = []; let n = 0, k = 0, sk = 0, uk = 0;
  for (const w of [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week))) {
    let wk = 0;
    for (const r of w.rows) {
      const dir = Math.sign(r.actual.gapPct);
      n++; if (r.actual.hit) { k++; wk++; }
      if (spxPred(r) === dir) sk++;
      if (dir === 1) uk++;
    }
    const c = wilson(k, n), s = wilson(sk, n), u = wilson(uk, n);
    out.push({ week: w.week, from: w.monday, to: w.friday, weekN: w.rows.length, weekHits: wk, n, hits: k, hitRate: c.p, ci95: [c.lo, c.hi], cumulative: true,
               baseline: { spxSign: { n, hits: sk, hitRate: s.p }, alwaysUp: { n, hits: uk, hitRate: u.p } } });
  }
  return out;
}
/** summary: all records, and one per target session per edition (the last one published before 09:15 IST of it) */
function accuracySummary(recs) {
  const filled = recs.filter((r) => r.actual && r.actual.hit !== undefined && !r.actual.noSession);
  const sum = (rows, f = 'hit') => { const sc = rows.filter((r) => r.actual[f] === true || r.actual[f] === false); const k = sc.filter((r) => r.actual[f]).length; const w = wilson(k, sc.length); return { n: sc.length, hits: k, hitRate: w.p, ci95: [w.lo, w.hi] }; };
  /* the last outlook published before 09:15 IST of its target — one per session */
  const onePer = (rows) => { const m = new Map(); for (const r of rows) { const cut = Date.parse(r.target + 'T09:15:00+05:30'); if (Date.parse(r.publishedAt) >= cut) continue; const o = m.get(r.target); if (!o || r.publishedAt > o.publishedAt) m.set(r.target, r); } return [...m.values()]; };
  const editions = {};
  for (const e of [...new Set(filled.map((r) => r.edition))]) {
    const rows = filled.filter((r) => r.edition === e);
    editions[e] = { allPublished: sum(rows), onePerSession: sum(onePer(rows)), candidateOnePerSession: sum(onePer(rows), 'candidateHit') };
  }
  const once = onePer(filled);
  return { ok: true, info: INFO, records: recs.length, filled: filled.length, pending: recs.filter((r) => !r.actual).length, editions,
           overallOnePerSession: sum(once), candidateOverallOnePerSession: sum(once, 'candidateHit'),
           series: accuracySeries(once),
           seriesNote: 'series[]: cumulative to the end of each ISO week (weeks with no graded session are left out), ONE outlook per target session; ci95 = Wilson 95%; baselines graded on the SAME sessions — spxSign = sign of the S&P 500 change stored in that outlook\'s inputs (missing or 0 → up, as in the backtest), alwaysUp = up every session.',
           note: 'Forward record of published outlooks. Count ONE outlook per target session (onePerSession) — several editions for one session are not independent evidence.',
           latest: recs.slice(-10).reverse().map((r) => ({ id: r.id, target: r.target, edition: r.edition, lean: r.lean, score: r.score, actual: r.actual ? { gapPct: r.actual.gapPct, hit: r.actual.hit, noSession: !!r.actual.noSession } : null })) };
}

/* ── one job ──────────────────────────────────────────────────────────────────────────────────────────── */

async function runJob(job, o = {}) {
  const cfg = o.cfg || loadConfig();
  const dir = dirOf(o);
  const now = o.now || Date.now();
  const cal = o.cal || calendar();
  const log = o.log || ((m) => console.log(`[outlook] ${m}`));
  fs.mkdirSync(dir, { recursive: true });
  const runLog = (row) => { try { fs.appendFileSync(path.join(dir, 'runs.jsonl'), JSON.stringify({ at: new Date(now).toISOString(), job, ...row }) + '\n'); } catch (e) { noteCatch('core-1', e); } };
  const today = istDay(now);

  if (job === 'measure') {
    const series = {};
    const fetched = o.noNet ? loadAllCached(dir) : await refreshAll({ dir, cfg, chart: o.chart, now, log });
    for (const i of INDICATORS) series[i.key] = (fetched[i.key] && fetched[i.key].bars) || [];
    const disk = o.niftyBars ? { bars: o.niftyBars } : await niftyBarsFromDisk('NIFTY');
    const nifty = mergeNifty(disk.bars, series.nifty);
    const m = measure({ series, nifty, cfg, asOf: now });
    m.niftySource = disk.source || 'injected';
    safe.writeJsonSync(path.join(dir, 'measurement.json'), m);
    runLog({ ok: true, rows: m.rows });
    return m;
  }

  /* every job first fills the actuals of earlier outlooks */
  let niftyBars = null;
  const getNifty = async (series) => {
    if (niftyBars) return niftyBars;
    const disk = o.niftyBars ? { bars: o.niftyBars } : await niftyBarsFromDisk('NIFTY').catch(() => ({ bars: [] }));
    niftyBars = mergeNifty(disk.bars, (series && series.nifty && series.nifty.bars) || (readCache(dir, 'nifty') || {}).bars || []);
    return niftyBars;
  };
  const fill = fillActuals(dir, await getNifty(null), now, cal);
  if (job === 'fill') { runLog({ ok: true, fill }); return { ok: true, fill }; }

  if (!['evening', 'early', 'morning', 'manual'].includes(job)) throw new Error(`unknown job ${job} (evening|early|morning|manual|measure|fill)`);
  if ((job === 'early' || job === 'morning') && !cal.isTradingDay(today)) {
    const why = cal.isHoliday(today) ? `holiday (${cal.holidayName(today)})` : 'weekend';
    log(`skip: ${today} is not a trading day — ${why}; the evening run covers the next session`);
    runLog({ ok: true, skipped: why, fill });
    return { ok: true, skipped: why, fill };
  }
  const { T, P, holidayListed } = targetOf(now, cal);
  const fetched = o.noNet ? loadAllCached(dir) : await refreshAll({ dir, cfg, chart: o.chart, now, log });
  const nb = await getNifty(fetched);
  let measurement = null; try { measurement = safe.readJsonSync(path.join(dir, 'measurement.json'), { fallback: null }); } catch (e) { noteCatch('core-2', e); }
  const bnDisk = o.bankBars ? { bars: o.bankBars } : await niftyBarsFromDisk('BANKNIFTY').catch(() => ({ bars: [] }));
  const bnBars = mergeNifty(bnDisk.bars, (fetched.banknifty && fetched.banknifty.bars) || []);
  const outlook = buildOutlook({ series: fetched, cfg, now, T, P, job, measurement, holidayListed,
    universe: o.universe || loadUniverse(), niftyCtx: { nifty: niftyContext(nb, P, 'NIFTY'), banknifty: niftyContext(bnBars, P, 'BANKNIFTY') },
    fiiDii: readFiiDii(o.fiiDiiFile || require('./data-paths').dataPath('fii-dii.json', 'FII_DII_FILE')) });
  if (!o.dry) {
    fs.mkdirSync(path.join(dir, 'published'), { recursive: true });
    safe.writeJsonSync(path.join(dir, 'published', `${outlook.id}.json`), outlook);
    safe.writeJsonSync(path.join(dir, 'latest.json'), outlook);
    const recs = readAccuracy(dir); recs.push(accuracyRecord(outlook)); writeAccuracy(dir, recs);
  }
  runLog({ ok: true, id: outlook.id, target: T, edition: outlook.edition, score: outlook.headline.score, lean: outlook.headline.lean, missing: outlook.missing.length, fill, dry: !!o.dry });
  log(`${outlook.id}: ${outlook.headline.plain}`);
  return outlook;
}

module.exports = {
  INDICATORS, NOT_FETCHED, EDITIONS, DRIVERS, SECTOR_RULES, INFO, SOURCE,
  loadConfig, dirOf, parseChart, mergeBars, idxLt, featureAt, zScore, meanSd, scoreOf, wilson, hitStats, mcnemar, reliability, ridgeFit,
  measure, confidenceOf, sectorsOf, loadUniverse, stocksFor, refreshAll, loadAllCached, readCache, targetOf, buildOutlook, niftyContext, readFiiDii,
  readAccuracy, writeAccuracy, accuracyRecord, fillActuals, accuracySummary, accuracySeries, isoWeek, runJob, mergeNifty, localDate, istDay,
  missedGradesOf, missedGradeAlert, gradeCheck, lastGradeCheck,
};

if (require.main === module) {
  const arg = (k) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : null; };
  const job = arg('job') || 'manual';
  const nowArg = arg('now');
  runJob(job, { now: nowArg ? Date.parse(nowArg) : undefined, dry: process.argv.includes('--dry'), noNet: process.argv.includes('--no-net') })
    .then((r) => {
      if (job === 'measure') {
        for (const [e, x] of Object.entries(r.editions)) console.log(`[outlook] measure ${e}: test model ${pct(x.test.model.hitRate)} n ${x.test.model.n} CI [${pct(x.test.model.ci95[0])}, ${pct(x.test.model.ci95[1])}] | S&P-sign ${pct(x.test.baselineSpxSign.hitRate)} | always-up ${pct(x.test.baselineAlwaysUp.hitRate)} | paired z ${x.test.vsSpxSign.z} | edge ${x.edge}`);
      }
      process.exitCode = 0;
    })
    .catch((e) => { console.error('[outlook] FAILED', e && e.stack ? e.stack : e); process.exitCode = 1; });
}
