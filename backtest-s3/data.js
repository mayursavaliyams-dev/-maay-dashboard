'use strict';
/**
 * backtest-s3/data.js — loaders for STRATEGY-S3 v1 §1 (read only; caches written under data-s3/cache/ only).
 *   minutes(sym)      → Map(date → minute[]) merged from data-s3/min1/<SYM>/*.json.gz (+ bt-data/<idx>-1min.json for
 *                        indices from 2025-09), de-duplicated by timestamp, time order
 *   dailyIndex(sym)   → [{date,o,h,l,c}] (Dhan daily, data-s3/daily) ; 'INDIAVIX' too
 *   dailyStocks(syms) → Map(sym → [{date,o,h,l,c}]) from bt-data/bhav-equity (cached)
 *   expiries()        → { index: Map(sym → sorted expiry dates), stock: sorted monthly stock expiry dates } (bhavcopy)
 *   resultDays()      → Map(sym → Set(reaction session dates))
 *   tickOf(sym)       → equity tick in rupees (Dhan scrip master), default 0.05
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const CAL = require('./calendar-s3.js');
const ROOT = path.join(__dirname, '..');
const DS3 = path.join(ROOT, 'data-s3');
const BT = path.join(ROOT, 'bt-data');
const CACHE = path.join(DS3, 'cache');
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];
const IST_S = 19800;
const istDate = (tSec) => new Date((tSec + IST_S) * 1000).toISOString().slice(0, 10);
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());

function minutes(sym) {
  const byT = new Map();
  const dir = path.join(DS3, 'min1', sym);
  const src = { dhanFiles: 0, emptyFiles: 0, localBars: 0 };
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz')).sort()) {
    const z = gz(path.join(dir, f)); src.dhanFiles++; if (!z.bars) { src.emptyFiles++; continue; }
    for (let i = 0; i < z.t.length; i++) byT.set(z.t[i], { t: z.t[i], o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i], v: z.v[i] || 0 });
  }
  if (INDICES.includes(sym)) {
    const f = path.join(BT, `${sym.toLowerCase()}-1min.json`);
    if (fs.existsSync(f)) for (const r of JSON.parse(fs.readFileSync(f, 'utf8'))) {
      const t = Math.floor(Date.parse(r[0]) / 1000); if (!byT.has(t)) { byT.set(t, { t, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] || 0 }); src.localBars++; }
    }
  }
  const all = [...byT.values()].sort((a, b) => a.t - b.t);
  const days = new Map();
  for (const x of all) { const d = istDate(x.t); if (!days.has(d)) days.set(d, []); days.get(d).push(x); }
  /* S3_DROP_MOCK=1 (sensitivity only): drop weekend mock/test sessions (calendar-s3.js); default keeps every date */
  if (process.env.S3_DROP_MOCK === '1') { src.mockDropped = []; for (const d of [...days.keys()]) if (CAL.isMockSession(d)) { days.delete(d); src.mockDropped.push(d); } }
  /* S3_ADJUST_CA=1 (sensitivity only, T194): back-adjust stock bars before each exchange-VERIFIED split/bonus
     (data-s3/corp-actions.json from corp-actions.js); default leaves Dhan's prices as fetched */
  if (process.env.S3_ADJUST_CA === '1' && !INDICES.includes(sym)) src.caAdjusted = adjustDays(days, caFor(sym));
  return { days, src };
}

/**
 * T195 (2026-10-13 measurement): Dhan stock 1-min history is on a MIXED price basis — later splits/bonuses/demergers
 * are back-adjusted, older ones are not (e.g. HDFCBANK ×0.5 until 2025-08, KOTAKBANK ×0.2 until 2025-12, TATASTEEL
 * ×0.1 until 2022-07; TCS raw) — while bhav-equity daily rows are raw exchange prices. rebaseDaily puts the daily rows
 * on the 1-min basis of the same day: q = 1-min last close ÷ bhav close per day, basis = median q of the ±10
 * sessions around (snapped to 1 when within 1 %), carried to the nearest day for daily rows without 1-min data.
 * Returns { daily (new rows), rebased (rows with basis ≠ 1) }. Pure (tested).
 */
function rebaseDaily(daily, days) {
  const q = [];
  for (const r of daily) { const b = days.get(r.date); if (b && b.length && r.c > 0) q.push({ date: r.date, q: b[b.length - 1].c / r.c }); }
  q.sort((a, b) => (a.date < b.date ? -1 : 1));
  const med = (a) => { const s = a.map((x) => x.q).sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const basis = q.map((x, i) => { const v = med(q.slice(Math.max(0, i - 10), i + 11)); return { date: x.date, b: Math.abs(v - 1) <= 0.01 ? 1 : v }; });
  const at = (d) => {   // basis of the nearest 1-min day (binary search), 1 when there is none
    if (!basis.length) return 1;
    let lo = 0, hi = basis.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (basis[m].date < d) lo = m + 1; else hi = m; }
    if (lo > 0 && Math.abs(Date.parse(basis[lo - 1].date) - Date.parse(d)) < Math.abs(Date.parse(basis[lo].date) - Date.parse(d))) lo--;
    return basis[lo].b;
  };
  let rebased = 0;
  const out = daily.map((r) => { const b = at(r.date); if (b === 1) return r; rebased++; return { ...r, o: r.o * b, h: r.h * b, l: r.l * b, c: r.c * b }; });
  return { daily: out, rebased };
}

let _ca = null;
/** VERIFIED corporate actions of one symbol → [{exDate, factor}] (empty when the file is missing) */
function caFor(sym) {
  if (!_ca) { try { _ca = JSON.parse(fs.readFileSync(path.join(DS3, 'corp-actions.json'), 'utf8')).rows.filter((r) => r.verdict === 'VERIFIED' && r.factor > 0); } catch (_) { _ca = []; } }
  return _ca.filter((r) => r.sym === sym).map((r) => ({ exDate: r.exDate, factor: r.factor }));
}
/** multiply OHLC of every session before exDate by factor (volume ÷ factor), in place; pure on its inputs (tested) */
function adjustDays(days, actions) {
  const done = [];
  for (const a of actions) {
    let n = 0;
    for (const [d, bars] of days) if (d < a.exDate) { n++; days.set(d, bars.map((b) => ({ ...b, o: b.o * a.factor, h: b.h * a.factor, l: b.l * a.factor, c: b.c * a.factor, v: Math.round(b.v / a.factor) }))); }
    done.push({ exDate: a.exDate, factor: a.factor, sessions: n });
  }
  return done;
}

function dailyIndex(sym) {
  const f = path.join(DS3, 'daily', `${sym}.json.gz`);
  if (!fs.existsSync(f)) return [];
  const z = gz(f);
  return z.t.map((t, i) => ({ date: istDate(t), o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i] }));
}

function dailyStocks(syms) {
  const want = new Set(syms);
  const cf = path.join(CACHE, 'daily-stocks.json.gz');
  if (fs.existsSync(cf)) { const j = gz(cf); if (syms.every((s) => j.syms.includes(s))) return new Map(Object.entries(j.data)); }
  const dir = path.join(BT, 'bhav-equity'); const data = {};
  for (const f of fs.readdirSync(dir).filter((x) => /^eq-\d{8}\.csv\.gz$/.test(x)).sort()) {
    const t = zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString().split('\n'); const h = t[0].split(',');
    const iD = h.indexOf('date'), iS = h.indexOf('sym'), iO = h.indexOf('open'), iH = h.indexOf('high'), iL = h.indexOf('low'), iC = h.indexOf('close');
    for (let i = 1; i < t.length; i++) { const c = t[i].split(','); if (!want.has(c[iS])) continue; (data[c[iS]] = data[c[iS]] || []).push({ date: c[iD], o: +c[iO], h: +c[iH], l: +c[iL], c: +c[iC] }); }
  }
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(cf, zlib.gzipSync(JSON.stringify({ syms: [...want], data })));
  return new Map(Object.entries(data));
}

function expiries() {
  const cf = path.join(CACHE, 'expiries.json');
  if (fs.existsSync(cf)) { const j = JSON.parse(fs.readFileSync(cf, 'utf8')); return { index: new Map(Object.entries(j.index)), stock: j.stock }; }
  const idx = {}, stk = new Set();
  const dm = path.join(BT, 'bhav-multi');
  for (const f of fs.readdirSync(dm).filter((x) => /^idx-\d{8}\.csv$/.test(x))) {
    for (const l of fs.readFileSync(path.join(dm, f), 'utf8').split('\n')) { const c = l.split(','); if (c.length < 11 || c[0] === 'date' || c[0] === 'TradDt') continue; (idx[c[7]] = idx[c[7]] || new Set()).add(c[9]); }
  }
  const ds = path.join(BT, 'bhav-stocks');
  for (const f of fs.readdirSync(ds).filter((x) => /^stk-\d{8}\.csv\.gz$/.test(x))) {
    const t = zlib.gunzipSync(fs.readFileSync(path.join(ds, f))).toString().split('\n');
    for (let i = 1; i < t.length; i++) { const c = t[i].split(','); if (c[2] && /^\d{4}-\d\d-\d\d$/.test(c[2])) stk.add(c[2]); }
  }
  const out = { index: Object.fromEntries(Object.entries(idx).map(([k, s]) => [k, [...s].filter((x) => /^\d{4}-\d\d-\d\d$/.test(x)).sort()])), stock: [...stk].sort() };
  fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(cf, JSON.stringify(out));
  return { index: new Map(Object.entries(out.index)), stock: out.stock };
}

function resultDays() {
  const j = JSON.parse(fs.readFileSync(path.join(BT, 'results-move-history.json'), 'utf8'));
  const m = new Map(); for (const e of j.events) { if (!m.has(e.s)) m.set(e.s, new Set()); if (e.r) m.get(e.s).add(e.r); }
  return m;
}

let _ticks = null;
function tickOf(sym) {
  if (!_ticks) {
    _ticks = new Map();
    for (const l of fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'api-scrip-master.csv'), 'utf8').split('\n')) { const c = l.split(','); if (c[0] === 'NSE' && c[1] === 'E' && c[14] === 'EQ') _ticks.set(c[5], Number(c[11]) / 100); }
  }
  const t = _ticks.get(sym); return t > 0 ? t : 0.05;
}

module.exports = { minutes, adjustDays, rebaseDaily, dailyIndex, dailyStocks, expiries, resultDays, tickOf, INDICES, istDate, DS3 };
