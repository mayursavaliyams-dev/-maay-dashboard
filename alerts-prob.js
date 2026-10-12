'use strict';
/**
 * alerts-prob — the MEASURED probability behind every "Potential X / Prob" an alert shows.
 *
 * HONESTY RULE (docs/187-196, binding): no Greek or parameter rule has predicted an option
 * buy, and implied vol already prices the big moves that can be seen coming. So a P1
 * "2X / 5X candidate" alert may not carry a guessed probability. Every Prob it shows is an
 * EMPIRICAL FREQUENCY counted here, from the bot's own recorded prices:
 *
 *   P(k) = (cases whose premium reached k x its price-at-the-case by the close)
 *          ÷ (cases in the same bucket)
 *
 *   bucket = INDEX/STOCK × premium band × time of day × sessions to expiry × moneyness
 *
 * CASES
 *   Sampled every 15 minutes, 09:30 … 15:00. One contract-day counts AT MOST ONCE per bucket
 *   (the first slot it falls into), so a contract sitting in one bucket for three hours is one
 *   case, not twelve. Correlation that remains is shown, not hidden: `days` (sessions) and
 *   `clusters` (distinct underlying-days — five strikes of one stock on one day are one event)
 *   are stored beside n, and the engine gates on both.
 *
 * "REACHED" uses CLOSES, never a high: index options are 1-minute bars (data/opt-candles) and
 *   a single-tick high can be a bad print; stock options are the per-minute last price
 *   (data/blast-watch/min). A case needs the contract to be recorded until 15:20 or later,
 *   otherwise its outcome by the close is unknown and it is not counted.
 *
 * INDEX SPOT is not in data/opt-candles, so it is inferred at each slot by put-call parity at
 *   the strike where |CE − PE| is smallest (spot ≈ K + CE − PE). Live, the chain's own spot is
 *   used. EXPIRY of an index series is not in the file either: the bot's chain poll is always
 *   the nearest expiry, taken from instrument-registry.nextExpiry and moved back to the previous
 *   trading day when that day is a holiday.
 *
 * WINDOW: index from 2026-09-15 by default — before 2026-09-14 /api/options/analytics could
 *   write the simulated chain (Math.random, floor 5.00) into this archive (server.js, the
 *   opt-candles note). Stocks: every recorded blast-watch day (since 2026-10-05).
 *
 * Read only. Builds data/alerts-engine/prob-table.json (or the path given). No network.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { dataPath } = require('./data-paths.js');

const IST = 5.5 * 3600e3;
const LADDER = [1.5, 2, 3, 5, 10, 25];
const SLOT_FROM = 9 * 60 + 30, SLOT_TO = 15 * 60, SLOT_STEP = 15;
const END_NEEDED = 15 * 60 + 20;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymdOf = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const dayStartMs = (day) => Date.parse(day + 'T00:00:00Z') - IST;

/* ── the five bucket dimensions — the SAME functions price a live contract ─────────────── */
const PREM = [[2, '<2'], [5, '2-5'], [15, '5-15'], [50, '15-50'], [Infinity, '50+']];
function premBand(p) { if (!isNum(p) || p <= 0) return null; for (const [hi, l] of PREM) if (p < hi) return l; return null; }
const TOD = [[630, '09:15-10:30'], [720, '10:30-12:00'], [810, '12:00-13:30'], [901, '13:30-15:00']];
function todBand(m) { if (!isNum(m) || m < 555) return null; for (const [hi, l] of TOD) if (m < hi) return l; return null; }
function dteBand(n) { if (!isNum(n) || n < 0) return null; return n === 0 ? '0' : n === 1 ? '1' : n <= 4 ? '2-4' : '5+'; }
/** otm = how far out of the money, as a fraction of spot (negative = in the money) */
function otmOf(type, strike, spot) {
  if (!isNum(strike) || !isNum(spot) || spot <= 0) return null;
  return type === 'CE' ? (strike - spot) / spot : (spot - strike) / spot;
}
function mnyBand(otm) {
  if (!isNum(otm)) return null;
  if (otm < -0.005) return 'ITM';
  if (otm <= 0.005) return 'ATM';
  if (otm <= 0.015) return 'OTM 0.5-1.5%';
  if (otm <= 0.03) return 'OTM 1.5-3%';
  return 'OTM 3%+';
}
function bucketOf({ src, premium, minute, dte, otm }) {
  const parts = [src === 'INDEX' || src === 'STOCK' ? src : null, premBand(premium), todBand(minute), dteBand(dte), mnyBand(otm)];
  return parts.every(Boolean) ? parts.join('|') : null;
}

/* ── calendar helpers (market-calendar.js when present, weekdays otherwise) ───────────── */
function calendar() { try { return require('./market-calendar'); } catch (_) { return null; } }
function sessionsBetween(day, expiry, cal) {
  if (!expiry || expiry < day) return null;
  if (!cal) { let n = 0, d = day; while (d < expiry && n < 60) { d = new Date(Date.parse(d) + 86400e3).toISOString().slice(0, 10); const w = new Date(d).getUTCDay(); if (w && w !== 6) n++; } return n; }
  let n = 0, d = day; for (let i = 0; i < 60 && d < expiry; i++) { d = cal.nextTradingDay(d); n++; }
  return d === expiry ? n : (d > expiry ? n - 1 : null);
}
function indexExpiry(inst, day, cal) {
  let reg; try { reg = require('./instrument-registry'); } catch (_) { return null; }
  let e = null; try { e = reg.nextExpiry(inst, new Date(dayStartMs(day) + 9 * 3600e3)); } catch (_) { return null; }
  if (!e) return null;
  if (cal && cal.isTradingDay) for (let i = 0; i < 6 && !cal.isTradingDay(e); i++) e = cal.prevTradingDay(e);
  return e;
}

/* ── one accumulator ───────────────────────────────────────────────────────────────── */
function newAcc() { return { cells: new Map(), days: { INDEX: new Set(), STOCK: new Set() }, cases: { INDEX: 0, STOCK: 0 }, skipped: {} }; }
function skip(acc, why) { acc.skipped[why] = (acc.skipped[why] || 0) + 1; }
function addCase(acc, key, { day, cluster, maxMult, endMult }) {
  let c = acc.cells.get(key);
  if (!c) { c = { n: 0, endSum: 0, days: new Set(), clusters: new Set(), hits: Object.fromEntries(LADDER.map((k) => [k, 0])) }; acc.cells.set(key, c); }
  c.n++; c.endSum += endMult; c.days.add(day); c.clusters.add(cluster);
  for (const k of LADDER) if (maxMult >= k - 1e-9) c.hits[k]++;
}

/** walk one contract's ordered [ms, close] list and add its cases */
function contractCases(acc, { src, day, cluster, type, strike, pts, spotAt, dte }) {
  if (pts.length < 2) return skip(acc, 'too few prices');
  if (minOf(pts[pts.length - 1][0]) < END_NEEDED) return skip(acc, 'not recorded to 15:20 (outcome unknown)');
  const suf = new Array(pts.length + 1).fill(-Infinity);
  for (let i = pts.length - 1; i >= 0; i--) suf[i] = Math.max(suf[i + 1], pts[i][1]);
  const used = new Set();
  let j = -1;
  const base = dayStartMs(day);
  for (let m = SLOT_FROM; m <= SLOT_TO; m += SLOT_STEP) {
    const ts = base + m * 60e3;
    while (j + 1 < pts.length && pts[j + 1][0] <= ts) j++;
    if (j < 0 || ts - pts[j][0] > 3 * 60e3 || j + 1 >= pts.length) continue;
    const p = pts[j][1]; if (!(p > 0)) continue;
    const spot = spotAt(ts); if (!isNum(spot)) continue;
    const key = bucketOf({ src, premium: p, minute: m, dte, otm: otmOf(type, strike, spot) });
    if (!key || used.has(key)) continue;
    used.add(key);
    addCase(acc, key, { day, cluster, maxMult: suf[j + 1] / p, endMult: pts[pts.length - 1][1] / p });
    acc.cases[src]++;
  }
}

/* ── INDEX: data/opt-candles/<day>.json ────────────────────────────────────────────── */
function indexDay(acc, file, day, cal) {
  let j; try { j = require('./safe-write').readJsonSync(file); } catch (e) { return skip(acc, 'unreadable index file'); }
  const series = j && j.series; if (!series) return skip(acc, 'index file without series');
  const byInst = new Map();
  for (const k of Object.keys(series)) {
    const [inst, ks, type] = k.split('|'); const strike = Number(ks);
    if (!inst || !isNum(strike) || (type !== 'CE' && type !== 'PE')) continue;
    const pts = (series[k] || []).filter((b) => Array.isArray(b) && isNum(b[0]) && isNum(b[4]) && b[4] > 0).map((b) => [b[0], b[4]]);
    if (!byInst.has(inst)) byInst.set(inst, []);
    byInst.get(inst).push({ type, strike, pts });
  }
  let any = false;
  for (const [inst, legs] of byInst) {
    const expiry = indexExpiry(inst, day, cal);
    const dte = sessionsBetween(day, expiry, cal);
    if (dte === null) { skip(acc, `${inst}: expiry unknown`); continue; }
    /* parity spot at a timestamp: last close (≤ 3 min old) of both legs per strike */
    const byStrike = new Map();
    for (const l of legs) { const s = byStrike.get(l.strike) || {}; s[l.type] = l.pts; byStrike.set(l.strike, s); }
    const lastAt = (pts, ts) => { let lo = 0, hi = pts.length - 1, r = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= ts) { r = mid; lo = mid + 1; } else hi = mid - 1; } return r >= 0 && ts - pts[r][0] <= 3 * 60e3 ? pts[r][1] : null; };
    const cache = new Map();
    const spotAt = (ts) => {
      if (cache.has(ts)) return cache.get(ts);
      let best = null;
      for (const [k, s] of byStrike) {
        if (!s.CE || !s.PE) continue;
        const c = lastAt(s.CE, ts), p = lastAt(s.PE, ts); if (c === null || p === null) continue;
        const d = Math.abs(c - p); if (!best || d < best.d) best = { d, spot: k + c - p };
      }
      const v = best ? best.spot : null; cache.set(ts, v); return v;
    };
    for (const l of legs) {
      contractCases(acc, { src: 'INDEX', day, cluster: `${inst}|${day}`, type: l.type, strike: l.strike, pts: l.pts, spotAt, dte });
    }
    any = true;
  }
  if (any) acc.days.INDEX.add(day);
}

/* ── STOCK: data/blast-watch/min/<day>.jsonl.gz ────────────────────────────────────── */
function stockDay(acc, file, day, cal) {
  let text; try { text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'); } catch (e) { return skip(acc, 'unreadable stock file'); }
  const series = new Map(); let keys = [];
  const base = dayStartMs(day);
  for (const line of text.split('\n')) {
    if (!line) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
    if (x.keys) { keys = x.keys; continue; }
    if (!Array.isArray(x.p) || !isNum(x.m)) continue;
    const ts = base + x.m * 60e3;
    for (let i = 0; i < x.p.length && i < keys.length; i++) {
      const p = x.p[i]; if (!isNum(p) || p <= 0) continue;
      const k = keys[i]; let a = series.get(k); if (!a) { a = []; series.set(k, a); }
      if (!a.length || a[a.length - 1][0] < ts) a.push([ts, p]);
    }
  }
  const stocks = new Map();
  for (const [k, pts] of series) if (k.startsWith('S:')) stocks.set(k.slice(2), pts);
  let any = false;
  for (const [k, pts] of series) {
    if (k.startsWith('S:')) continue;
    const [sym, type, ks, expiry] = k.split('|'); const strike = Number(ks);
    if (!sym || !isNum(strike) || (type !== 'CE' && type !== 'PE')) continue;
    const sp = stocks.get(sym); if (!sp) { skip(acc, 'stock price missing'); continue; }
    const dte = sessionsBetween(day, expiry, cal); if (dte === null) { skip(acc, 'stock expiry unknown'); continue; }
    const spotAt = (ts) => { let r = null; for (let i = sp.length - 1; i >= 0; i--) if (sp[i][0] <= ts) { r = ts - sp[i][0] <= 3 * 60e3 ? sp[i][1] : null; break; } return r; };
    contractCases(acc, { src: 'STOCK', day, cluster: `${sym}|${day}`, type, strike, pts, spotAt, dte });
    any = true;
  }
  if (any) acc.days.STOCK.add(day);
}

/**
 * Build the table.
 * @param {object} [o]
 * @param {string} [o.indexDir] data/opt-candles
 * @param {string} [o.stockDir] data/blast-watch/min
 * @param {string} [o.indexFrom='2026-09-15'] first index day trusted (see WINDOW above)
 * @param {string} [o.until] last day included (exclusive of later days) — a walk-forward check passes this
 */
function build(o = {}) {
  const cal = o.calendar === undefined ? calendar() : o.calendar;
  const indexDir = o.indexDir || dataPath('opt-candles', 'OPT_CANDLES_DIR');
  const stockDir = o.stockDir || path.join(dataPath('blast-watch', 'BLAST_WATCH_DIR'), 'min');
  const indexFrom = o.indexFrom || '2026-09-15';
  const until = o.until || '9999-12-31';
  const acc = newAcc();
  const list = (dir, re) => { try { return fs.readdirSync(dir).filter((f) => re.test(f)).sort(); } catch (_) { return []; } };
  for (const f of list(indexDir, /^\d{4}-\d{2}-\d{2}\.json$/)) {
    const day = f.slice(0, 10); if (day < indexFrom || day > until) continue;
    indexDay(acc, path.join(indexDir, f), day, cal);
  }
  for (const f of list(stockDir, /^\d{4}-\d{2}-\d{2}\.jsonl\.gz$/)) {
    const day = f.slice(0, 10); if (day > until) continue;
    stockDay(acc, path.join(stockDir, f), day, cal);
  }
  const cells = {};
  for (const [k, c] of acc.cells) cells[k] = { n: c.n, days: c.days.size, clusters: c.clusters.size, hits: c.hits, endAvg: c.n ? Math.round((c.endSum / c.n) * 1000) / 1000 : null };
  const span = (s) => { const a = [...s].sort(); return a.length ? { from: a[0], to: a[a.length - 1], sessions: a.length } : { from: null, to: null, sessions: 0 }; };
  return {
    version: 1, builtAt: new Date().toISOString(), ladder: LADDER,
    window: { INDEX: span(acc.days.INDEX), STOCK: span(acc.days.STOCK), indexFrom },
    cases: acc.cases, skipped: acc.skipped,
    method: 'P(k) = cases whose premium CLOSED at k x or more of its price-at-the-case later the same session ÷ cases in the bucket. '
      + 'Cases every 15 min 09:30–15:00; one contract-day counts once per bucket; a case needs prices to 15:20. '
      + 'Bucket = INDEX/STOCK × premium band × time of day × sessions to expiry × moneyness. '
      + 'Index: 1-min closes, data/opt-candles, spot by put-call parity, nearest expiry. Stock: per-minute last price, data/blast-watch/min.',
    cells,
  };
}

/**
 * Price one live contract against the table.
 * @returns {{key, measured, n, days, clusters, prob:{[k]:number}, potential, reason}}
 */
function lookup(table, features, { minN = 30, minClusters = 5, potentialProb = 0.10 } = {}) {
  const key = bucketOf(features);
  const base = { key, measured: false, n: 0, days: 0, clusters: 0, prob: {}, potential: null, reason: null };
  if (!key) return { ...base, reason: 'outside the measured buckets (before 09:15, after 15:00, or a feature is missing)' };
  if (!table || !table.cells) return { ...base, reason: 'probability table not built yet' };
  const c = table.cells[key];
  if (!c) return { ...base, reason: 'no recorded case in this bucket (n=0)' };
  const prob = {}; for (const k of LADDER) prob[k] = c.n ? c.hits[k] / c.n : 0;
  let potential = 1; for (const k of LADDER) if (prob[k] >= potentialProb) potential = k;
  const out = { ...base, n: c.n, days: c.days, clusters: c.clusters, prob, potential, endAvg: c.endAvg ?? null };
  if (c.n < minN) return { ...out, reason: `n=${c.n} < ${minN}` };
  if (c.clusters < minClusters) return { ...out, reason: `only ${c.clusters} distinct underlying-days (< ${minClusters}) — one move counted many times` };
  return { ...out, measured: true };
}

/** the summary a page or a doc shows: the best-measured buckets for 2x / 5x / 25x */
function summary(table, { minN = 30, minClusters = 5 } = {}) {
  if (!table || !table.cells) return { ok: false, rows: [] };
  const rows = Object.entries(table.cells).map(([key, c]) => ({ key, n: c.n, days: c.days, clusters: c.clusters,
    p2: c.n ? c.hits[2] / c.n : 0, p5: c.n ? c.hits[5] / c.n : 0, p25: c.n ? c.hits[25] / c.n : 0, endAvg: c.endAvg ?? null,
    measured: c.n >= minN && c.clusters >= minClusters }));
  const m = rows.filter((r) => r.measured);
  return { ok: true, window: table.window, builtAt: table.builtAt, cells: rows.length, measuredCells: m.length,
    unmeasuredCells: rows.length - m.length, cases: table.cases,
    pass2x: m.filter((r) => r.p2 >= 0.30).length, pass5x: m.filter((r) => r.p5 >= 0.10).length,
    top2x: m.slice().sort((a, b) => b.p2 - a.p2).slice(0, 12), top5x: m.slice().sort((a, b) => b.p5 - a.p5).slice(0, 12),
    any25x: m.filter((r) => r.p25 > 0).sort((a, b) => b.p25 - a.p25).slice(0, 12) };
}

module.exports = { build, lookup, summary, bucketOf, premBand, todBand, dteBand, mnyBand, otmOf, sessionsBetween, indexExpiry, LADDER };

/* CLI: node alerts-prob.js --build [--out FILE] [--index-from YYYY-MM-DD] — run as a child process by the engine so the
   live bot's event loop never parses 100+ MB of JSON. */
if (require.main === module) {
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
  if (process.argv.includes('--build')) {
    const out = arg('--out', path.join(dataPath('alerts-engine', 'ALERTS_ENGINE_DIR'), 'prob-table.json'));
    const t0 = Date.now();
    const table = build({ indexFrom: arg('--index-from', undefined), until: arg('--until', undefined) });
    table.buildMs = Date.now() - t0;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    require('./safe-write').writeFileAtomicSync(out, JSON.stringify(table));
    const s = summary(table);
    console.log(JSON.stringify({ out, buildMs: table.buildMs, window: table.window, cases: table.cases, cells: s.cells, measuredCells: s.measuredCells, pass2x: s.pass2x, pass5x: s.pass5x, skipped: table.skipped }));
  }
}
