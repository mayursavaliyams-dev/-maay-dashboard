'use strict';
/**
 * bt-phase4-data.js — the data layer of the Phase 4 REAL-PREMIUM backtest (docs/218). Read only, no network.
 *
 * Every number here is read from a file that came from the exchange or the broker; nothing is invented.
 * Missing → null (never 0). Each loader says where its data came from.
 *
 *   spot 1-min      stocks: bt-data/stock-1min (100) + bt-data/od-forward-1min (2026-10-08/09) + bt-data/phase4/cache/spot1m
 *                   (the other 113, Dhan intraday); indices: bt-data/<idx>-1min.json (Dhan, extended 2026-10-09)
 *   option 5-min    bt-data/phase4/cache/ro/<SYM>/*.json.gz — Dhan /v2/charts/rollingoption: per bar the strike, OHLC,
 *                   iv (PERCENT), oi (units), volume (units), spot. The series are keyed by their offset from ATM; this
 *                   module re-keys every bar by its REAL strike, so one contract can be followed while ATM rolls.
 *   expiry          stocks: NSE bhav-stocks (expiry column, per day); NSE indices: NSE bhav-multi (≤ 2026-09-24) then the
 *                   instrument registry's weekday rule moved to the previous trading day; SENSEX: the registry rule.
 *   lot             stocks: bhav-stocks lot column OF THAT DAY (lots change); NSE indices: bhav-multi lot column of that
 *                   day (≤ 2026-09-24) then the last one seen; SENSEX: instrument registry (no BSE file held).
 *   daily bars      stocks: NSE bhav-equity (OHLC), price corporate actions adjusted point in time; indices: the 1-min file.
 *   events          bt-data/board-meetings.json (NSE), announced before 09:15 of the day.
 *   spreads         stocks: bt-data/spread-map-result.json (route D, docs/196: per-stock median ATM spread excluding the
 *                   expiry day and the day before) × the measured days-to-expiry and moneyness ratios of the same file;
 *                   indices: bt-data/phase4/index-spreads.json (the bot's Dhan chain captures).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const BT = path.join(ROOT, 'bt-data');
const P4 = path.join(BT, 'phase4');
const IST = 330 * 60000;
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const readGz = (f) => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f))); } catch (_) { return null; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const median = (a) => { const b = a.filter(isNum).sort((x, y) => x - y); if (!b.length) return null; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

/* ── calendar ── */
let _days = null;
function tradingDays() {
  if (_days) return _days;
  const dir = path.join(BT, 'bhav-stocks');
  const set = new Set();
  for (const f of fs.readdirSync(dir)) { const m = /^stk-(\d{4})(\d{2})(\d{2})\.csv\.gz$/.exec(f); if (m) set.add(`${m[1]}-${m[2]}-${m[3]}`); }
  const last = [...set].sort().pop();
  const cal = require(path.join(ROOT, 'market-calendar.js'));
  for (let d = plusDays(last, 1); d <= '2026-10-09'; d = plusDays(d, 1)) if (cal.isTradingDay(d)) set.add(d);
  _days = [...set].filter((d) => d >= '2025-06-01').sort();
  return _days;
}
const MUHURAT = new Set(['2025-10-21']);
function nextDay(d) { const a = tradingDays(); const i = a.indexOf(d); return i >= 0 && i + 1 < a.length ? a[i + 1] : null; }
function prevDay(d) { const a = tradingDays(); let lo = 0, hi = a.length - 1, r = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] < d) { r = a[m]; lo = m + 1; } else hi = m - 1; } return r; }
/** sessions from day to expiry (0 = expiry day), counted on the trading calendar; null if expiry < day */
function sessionsTo(day, expiry) {
  if (!expiry || expiry < day) return null;
  const a = tradingDays(); const i = a.indexOf(day), j = a.indexOf(expiry);
  if (i >= 0 && j >= 0) return j - i;
  let n = 0; for (const d of a) if (d > day && d <= expiry) n++;
  return n;
}

/* ── spot 1-min ── */
/** Map(day → rows [{ts (bar start ms), m, open, high, low, close, volume}]) */
function loadSpot1m(sym) {
  const by = new Map();
  const add = (ts, o, h, l, c, v) => {
    if (!isNum(ts) || !(c > 0)) return;
    const d = ymd(ts); let a = by.get(d); if (!a) { a = []; by.set(d, a); }
    a.push({ ts, m: minOf(ts), open: o, high: h, low: l, close: c, volume: isNum(v) ? v : null });
  };
  if (INDICES.includes(sym)) {
    const a = readJson(path.join(BT, `${sym.toLowerCase()}-1min.json`)) || [];
    for (const r of a) add(Date.parse(r[0]), r[1], r[2], r[3], r[4], null);   // indices carry no volume
  } else {
    const f1 = readGz(path.join(BT, 'stock-1min', `${sym}.json.gz`));
    const own = new Set();
    if (f1 && Array.isArray(f1.bars)) { for (const b of f1.bars) { add(b.ts, b.open, b.high, b.low, b.close, b.volume); own.add(b.day); } }
    const f2 = readGz(path.join(BT, 'od-forward-1min', `${sym}.json.gz`));
    if (f2 && Array.isArray(f2.bars)) for (const b of f2.bars) if (!own.has(b.day)) add(b.ts, b.open, b.high, b.low, b.close, b.volume);
    const dir = path.join(P4, 'cache', 'spot1m', sym);
    let files = []; try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz') && !f.includes('.failed')).sort(); } catch (_) { /* none */ }
    for (const f of files) { const z = readGz(path.join(dir, f)); if (!z) continue; for (let i = 0; i < z.t.length; i++) { const ts = z.t[i] * 1000; if (own.has(ymd(ts))) continue; add(ts, z.o[i], z.h[i], z.l[i], z.c[i], z.v[i]); } }
  }
  for (const [d, a] of by) { a.sort((x, y) => x.ts - y.ts); const u = []; for (const r of a) if (!u.length || u[u.length - 1].ts !== r.ts) u.push(r); by.set(d, u); }
  if (!INDICES.includes(sym) && process.env.PHASE4_SPOT_SCALE !== 'off') spotScaleFix(sym, by);
  return by;
}

/* ── spot scale fix (T13, 2026-10-12) ──
   MEASURED: the stock 1-min spot comes from Dhan intraday history fetched 2026-10-08, which Dhan back-adjusts for
   corporate actions; option strikes and the rollingoption `s` field are AS TRADED. Before an ex-date the two are on
   different scales: TRENT ×0.663 (2/3, bonus 1:2) up to 2026-06-03, LICI ×0.499 (1/2, bonus 1:1) up to 2026-05-28,
   VEDL ×0.375 (demerger) up to 2026-04-29 — every session from 2025-10-10 until the ex-date.
   Rule (point in time — only data OF THAT SESSION, no later session is read):
     detect   r = NSE bhav-equity close of the day (as traded; else bhav-stocks `under`) ÷ the day's last 1-min close.
              |r − 1| ≤ 10 % → the day is NOT touched (same row objects: unaffected underlyings stay byte-identical).
     factor   the session median of rollingoption ATM `s` ÷ the 1-min close of the bar's last minute (precise, same
              session); if no ATM bar that day, r itself.
     rescale  open / high / low / close × factor (rounded to 0.01), volume ÷ factor (rounded) → the AS-TRADED scale,
              each row tagged `scale`. The fixes are listed on by.scaleFix. PHASE4_SPOT_SCALE=off restores the old
              loader exactly. */
const SCALE_THRESH = 0.10;
/** nearest split / bonus fraction p/q (q ≤ 10) within 0.5 %, else x */
const snapFactor = (x) => { let best = x, be = 0.005; for (let q = 1; q <= 10; q++) { const p = Math.round(x * q); const e = Math.abs(p / q / x - 1); if (p > 0 && e < be) { best = p / q; be = e; } } return best; };
/** deps (tests only): { traded(day) → as-traded close or null, atm() → Map(day → [[t ms, s]]) } */
function spotScaleFix(sym, by, deps = null) {
  const fixes = [];
  const eq = new Map(); if (!deps) for (const r of loadEquityDaily().get(sym) || []) eq.set(r.day, r.close);
  let ref = deps && deps.atm ? deps.atm() : null;   // lazily: Map(day → [[t, s]]) from the ATM rollingoption files
  const atmS = () => {
    if (ref) return ref; ref = new Map();
    const dir = path.join(P4, 'cache', 'ro', sym);
    let files = []; try { files = fs.readdirSync(dir).filter((f) => /_ATM_/.test(f) && f.endsWith('.json.gz') && !f.includes('.failed')); } catch (_) { /* none */ }
    for (const f of files) { const z = readGz(path.join(dir, f)); if (!z || !Array.isArray(z.t) || !Array.isArray(z.s)) continue; for (let i = 0; i < z.t.length; i++) { const t = z.t[i] * 1000; if (!isNum(t) || !(z.s[i] > 0)) continue; const d = ymd(t); let a = ref.get(d); if (!a) { a = []; ref.set(d, a); } a.push([t, z.s[i]]); } }
    return ref;
  };
  for (const [d, rows] of by) {
    if (!rows.length) continue;
    const last = rows[rows.length - 1].close;
    let traded = deps ? deps.traded(d) : eq.get(d), src = 'bhav-equity close';
    if (!(traded > 0) && !deps) { const b = bhavStocks(d); const x = b && b.get(sym); traded = x && x.length && x[0].under > 0 ? x[0].under : null; src = 'bhav-stocks under'; }
    if (!(last > 0)) continue;
    const ratios = () => {
      const out = []; let j = 0;
      for (const [t, s] of (atmS().get(d) || []).sort((a, b) => a[0] - b[0])) {
        const end = t + 4 * 60e3; while (j + 1 < rows.length && rows[j + 1].ts <= end) j++;
        if (rows[j] && rows[j].ts <= end && end - rows[j].ts <= 10 * 60e3) out.push(s / rows[j].close);
      }
      return out;
    };
    let rat = null;
    /* no NSE file for the session (2026-02-01 Budget Sunday): the rollingoption ATM `s` of the same session detects */
    if (!(traded > 0)) { rat = ratios(); traded = rat.length >= 10 ? median(rat) * last : null; src = 'rollingoption ATM s (no NSE file that day)'; }
    if (!(traded > 0)) continue;
    const r = traded / last;
    if (Math.abs(r - 1) <= SCALE_THRESH) continue;
    if (!rat) rat = ratios();
    /* no ATM bar that session (e.g. before the option cache starts): r is a close-vs-close ratio (±0.5 % noise), so it
       is snapped to a split / bonus fraction p/q (q ≤ 10) when one lies within 0.5 %; otherwise r as measured */
    const fm = median(rat); const f = isNum(fm) && Math.abs(fm / r - 1) < 0.05 ? fm : snapFactor(r);
    const factor = Math.round(f * 1e6) / 1e6;
    const r2 = (v) => (isNum(v) ? Math.round(v * factor * 100) / 100 : v);
    by.set(d, rows.map((x) => ({ ...x, open: r2(x.open), high: r2(x.high), low: r2(x.low), close: r2(x.close), volume: isNum(x.volume) ? Math.round(x.volume / factor) : x.volume, scale: factor })));
    fixes.push({ day: d, factor, detect: Math.round(r * 1e4) / 1e4, detectSrc: src, factorSrc: rat.length === 0 || f !== fm ? `${src} ÷ last 1-min close${f !== r ? ` (snapped to ${Math.round(f * 1e6) / 1e6})` : ""}` : `median rollingoption ATM s ÷ 1-min close (${rat.length} bars)` });
  }
  fixes.sort((a, b) => (a.day < b.day ? -1 : 1));
  Object.defineProperty(by, 'scaleFix', { value: fixes, enumerable: false });
  return fixes;
}

/* ── option 5-min (rollingoption cache) ── */
/**
 * → { days: Map(day → { legs: Map('CE|k' → bars[]), atm: Map(t → k), strikes: number[] }), files, bars, dupConflicts }
 * bar = { t (start ms), m, o, h, l, c, iv, oi, v, s }. Bars at/after 15:30 are dropped (no trading).
 */
function loadOptions(sym) {
  const dir = path.join(P4, 'cache', 'ro', sym);
  /* PHASE4_CACHE_ASOF (ISO time, optional, 2026-10-11): read the cache as it stood at that moment — files written later
     (a fetch still filling train months) are left out and counted, so a run is reproducible while the fetch runs */
  const asOf = process.env.PHASE4_CACHE_ASOF ? Date.parse(process.env.PHASE4_CACHE_ASOF) : null;
  let newer = 0;
  let files = []; try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz') && !f.includes('.failed')); } catch (_) { return { days: new Map(), files: 0, bars: 0, dupConflicts: 0, newerThanAsOf: 0 }; }
  if (isNum(asOf)) files = files.filter((f) => { let m = null; try { m = fs.statSync(path.join(dir, f)).mtimeMs; } catch (_) { m = null; } if (m !== null && m <= asOf) return true; newer++; return false; });
  const days = new Map(); let bars = 0, dup = 0, switchBars = 0, repaired = 0;
  for (const f of files) {
    const z = readGz(path.join(dir, f)); if (!z || !Array.isArray(z.t)) continue;
    const type = z.type, label = z.strike;
    let prevK = null, prevD = null;
    for (let i = 0; i < z.t.length; i++) {
      const t = z.t[i] * 1000, k = z.k[i];
      if (!isNum(t) || !isNum(k) || !(z.c[i] > 0)) continue;
      const m = minOf(t); if (m < 555 || m >= 930) continue;
      const d = ymd(t);
      /* MEASURED (docs/218 §3): when the ATM roll moves a NEW strike into this offset series inside a candle, that
         candle's open / high / low mix the old strike's ticks (ABCAPITAL CE ATM-1 2025-10-10 09:30: strike 295 shows
         o 13.60 h 13.60 = strike 290's price, close 9.80 = 295's own). Such a "switch" candle is used only when no
         other series has a clean candle of that strike, and its o / h / l are then rebuilt from closes (below). */
      const sw = prevD === d && prevK !== null && prevK !== k;
      prevK = k; prevD = d;
      let D = days.get(d); if (!D) { D = { legs: new Map(), atm: new Map() }; days.set(d, D); }
      const key = `${type}|${k}`;
      let L = D.legs.get(key); if (!L) { L = new Map(); D.legs.set(key, L); }
      const bar = { t, m, o: z.o[i], h: z.h[i], l: z.l[i], c: z.c[i], iv: z.iv[i], oi: z.oi[i], v: z.v[i], s: z.s[i], sw };
      if (sw) switchBars++;
      const prev = L.get(t);
      if (prev) { if (prev.sw && !sw) L.set(t, bar); else if (!prev.sw && !sw && (prev.c !== bar.c || prev.oi !== bar.oi)) dup++; }
      else { L.set(t, bar); bars++; }
      if (label === 'ATM') D.atm.set(t, k);
    }
  }
  for (const D of days.values()) {
    for (const [key, L] of D.legs) {
      const a = [...L.values()].sort((x, y) => x.t - y.t);
      for (let i = 0; i < a.length; i++) {
        if (!a[i].sw) continue;
        const p = i > 0 && a[i - 1].t === a[i].t - 5 * 60e3 ? a[i - 1].c : a[i].c;
        a[i] = { ...a[i], o: p, h: Math.max(p, a[i].c), l: Math.min(p, a[i].c), repaired: true }; repaired++;
      }
      D.legs.set(key, a);
    }
    D.strikes = [...new Set([...D.legs.keys()].map((x) => Number(x.split('|')[1])))].sort((a, b) => a - b);
  }
  return { days, files: files.length, bars, dupConflicts: dup, switchBars, repairedBars: repaired, newerThanAsOf: newer };
}

/* ── bhav-stocks per day (expiry, lot, prev-day OI per strike) ── */
const _stk = new Map();
function bhavStocks(day) {
  if (_stk.has(day)) return _stk.get(day);
  const f = path.join(BT, 'bhav-stocks', `stk-${day.replace(/-/g, '')}.csv.gz`);
  let by = null;
  try {
    const lines = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n');
    const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
    by = new Map();
    for (let i = 1; i < lines.length; i++) {
      const L = lines[i].trim(); if (!L) continue;
      const c = L.split(','); const t = c[ix.type]; if (t !== 'CE' && t !== 'PE') continue;
      const sym = c[ix.sym]; let a = by.get(sym); if (!a) { a = []; by.set(sym, a); }
      a.push({ exp: c[ix.expiry], k: Number(c[ix.strike]), type: t, oi: c[ix.oi] === '' ? null : Number(c[ix.oi]), lot: ix.lot !== undefined && c[ix.lot] !== '' ? Number(c[ix.lot]) : null, under: Number(c[ix.under]) });
    }
  } catch (_) { by = null; }
  if (_stk.size > 40) _stk.delete(_stk.keys().next().value);
  _stk.set(day, by);
  return by;
}
/* ── bhav-multi per day (index options: expiry, lot) ── */
const _idx = new Map();
function bhavIndex(day) {
  if (_idx.has(day)) return _idx.get(day);
  const f = path.join(BT, 'bhav-multi', `idx-${day.replace(/-/g, '')}.csv`);
  let by = null;
  try {
    by = new Map();
    for (const L of fs.readFileSync(f, 'utf8').split('\n')) {
      const c = L.split(','); if (c.length < 29 || c[4] !== 'IDO') continue;
      const sym = c[7], exp = c[9], lot = Number(c[28]);
      if (!INDICES.includes(sym) || !/^\d{4}-\d{2}-\d{2}$/.test(exp)) continue;
      let r = by.get(sym); if (!r) { r = { expiries: new Set(), lot: null }; by.set(sym, r); }
      r.expiries.add(exp); if (lot > 0) r.lot = lot;
    }
  } catch (_) { by = null; }
  if (_idx.size > 40) _idx.delete(_idx.keys().next().value);
  _idx.set(day, by);
  return by;
}
function lastFileDay(dir, re) { const a = fs.readdirSync(dir).map((f) => re.exec(f)).filter(Boolean).map((m) => `${m[1]}-${m[2]}-${m[3]}`).sort(); return a[a.length - 1]; }
const LAST_STK = () => lastFileDay(path.join(BT, 'bhav-stocks'), /^stk-(\d{4})(\d{2})(\d{2})\.csv\.gz$/);
const LAST_IDX = () => lastFileDay(path.join(BT, 'bhav-multi'), /^idx-(\d{4})(\d{2})(\d{2})\.csv$/);
let _lastStk = null, _lastIdx = null;

/** nearest expiry ≥ day (the contract rollingoption expiryCode 1 serves), with its source; null if unknown */
function expiryOn(sym, day) {
  if (!_lastStk) { _lastStk = LAST_STK(); _lastIdx = LAST_IDX(); }
  if (!INDICES.includes(sym)) {
    const src = day <= _lastStk ? day : _lastStk;
    const b = bhavStocks(src); const rows = b && b.get(sym);
    if (!rows) return { expiry: null, src: 'bhav-stocks: symbol absent' };
    const ex = [...new Set(rows.map((r) => r.exp))].filter((e) => e >= day).sort();
    return { expiry: ex[0] || null, src: src === day ? 'bhav-stocks (that day)' : `bhav-stocks ${src} (latest file)` };
  }
  if (sym !== 'SENSEX' && day <= _lastIdx) {
    const b = bhavIndex(day); const r = b && b.get(sym);
    if (r) { const ex = [...r.expiries].filter((e) => e >= day).sort(); if (ex[0]) return { expiry: ex[0], src: 'bhav-multi (that day)' }; }
  }
  /* monthly-only NSE indices after the last bhav-multi file: the scrip master still lists the expired Sep 2026
     contract, so its first expiry ≥ day is the near one for any day after 2026-09-24 */
  if (['BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY'].includes(sym) && day > _lastIdx) {
    const sm = scripMasterExpiries(sym); const e = sm.find((x) => x >= day);
    if (e && sm[0] <= '2026-09-30') return { expiry: e, src: 'Dhan scrip master (data/dhan: listed + the expired Sep 2026 OPTIDX)' };
  }
  try {
    const reg = require(path.join(ROOT, 'instrument-registry.js'));
    let e = reg.nextExpiry(sym, new Date(Date.parse(day + 'T00:00:00Z') - IST + 9 * 3600e3));
    if (!e) return { expiry: null, src: 'registry: no rule' };
    const days = tradingDays(); for (let i = 0; i < 6 && !days.includes(e) && e <= '2026-10-09'; i++) e = prevDay(e);
    return { expiry: e, src: 'instrument-registry weekday rule (moved to the previous trading day on a holiday)' };
  } catch (_) { return { expiry: null, src: 'registry unreadable' }; }
}
/** OPTIDX expiries of an index in the Dhan scrip master on disk (it still lists the last expired month) */
const _sm = new Map();
function scripMasterExpiries(sym) {
  if (_sm.has(sym)) return _sm.get(sym);
  const out = new Set();
  try {
    const txt = fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'api-scrip-master.csv'), 'utf8');
    for (const L of txt.split('\n')) {
      if (!L.includes('OPTIDX')) continue;
      const c = L.split(','); if (c[3] !== 'OPTIDX' || c[15] !== sym && !String(c[5]).startsWith(sym + '-')) continue;
      const e = String(c[8]).slice(0, 10); if (/^\d{4}-\d{2}-\d{2}$/.test(e)) out.add(e);
    }
  } catch (_) { /* none */ }
  const a = [...out].sort(); _sm.set(sym, a); return a;
}
/** lot size valid ON that day */
function lotOn(sym, day) {
  if (!_lastStk) { _lastStk = LAST_STK(); _lastIdx = LAST_IDX(); }
  if (!INDICES.includes(sym)) {
    const src = day <= _lastStk ? day : _lastStk;
    const b = bhavStocks(src); const rows = b && b.get(sym);
    const ex = expiryOn(sym, day).expiry;
    const r = rows ? (rows.find((x) => x.exp === ex && x.lot > 0) || rows.find((x) => x.lot > 0)) : null;
    return r ? { lot: r.lot, src: src === day ? 'bhav-stocks lot (that day)' : `bhav-stocks lot ${src}` } : { lot: null, src: 'no bhav row' };
  }
  if (sym === 'SENSEX') { try { return { lot: require(path.join(ROOT, 'instrument-registry.js')).lotSize('SENSEX'), src: 'instrument registry (no BSE file held — applied to every day)' }; } catch (_) { return { lot: null, src: 'registry unreadable' }; } }
  let d = day <= _lastIdx ? day : _lastIdx;
  for (let i = 0; i < 10 && d; i++) { const b = bhavIndex(d); const r = b && b.get(sym); if (r && r.lot > 0) return { lot: r.lot, src: d === day ? 'bhav-multi lot (that day)' : `bhav-multi lot ${d}` }; d = prevDay(d); }
  return { lot: null, src: 'no bhav-multi row' };
}
/** previous session's end-of-day OI per strike of the near expiry (stocks) → Map(k → {ce, pe}) */
function prevDayOi(sym, day) {
  const p = prevDay(day); if (!p) return null;
  const b = bhavStocks(p); const rows = b && b.get(sym); if (!rows) return null;
  const ex = [...new Set(rows.map((r) => r.exp))].filter((e) => e >= day).sort()[0];
  const m = new Map();
  for (const r of rows) { if (r.exp !== ex || !isNum(r.k)) continue; const o = m.get(r.k) || { ce: null, pe: null }; if (r.type === 'CE') o.ce = r.oi; else o.pe = r.oi; m.set(r.k, o); }
  return { day: p, expiry: ex, strikes: m };
}

/* ── daily bars ── */
const _eq = { rows: null };
function loadEquityDaily() {
  if (_eq.rows) return _eq.rows;
  const dir = path.join(BT, 'bhav-equity');
  const files = fs.readdirSync(dir).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort().filter((f) => f.slice(3, 11) >= '20240601');
  const by = new Map();
  for (const f of files) {
    let lines; try { lines = zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString().split('\n'); } catch (_) { continue; }
    const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
    for (let i = 1; i < lines.length; i++) {
      const c = lines[i].trim().split(','); if (c.length < 6) continue;
      const sym = c[ix.sym]; const close = Number(c[ix.close]); if (!(close > 0)) continue;
      let a = by.get(sym); if (!a) { a = []; by.set(sym, a); }
      a.push({ day: c[ix.date], open: Number(c[ix.open]), high: Number(c[ix.high]), low: Number(c[ix.low]), close, prevClose: Number(c[ix.prevClose]), futOi: c[ix.futOi] === '' ? null : Number(c[ix.futOi]) });
    }
  }
  for (const a of by.values()) a.sort((x, y) => (x.day < y.day ? -1 : 1));
  _eq.rows = by; return by;
}
/** daily bars strictly before `day`, price corporate actions adjusted to `day`'s basis (factor = prevClose / prior close outside [0.85, 1.18]) */
function dailyBefore(sym, day, spotByDay = null) {
  if (INDICES.includes(sym)) {
    const out = [];
    for (const [d, rows] of spotByDay || []) { if (d >= day || !rows.length) continue; let h = -Infinity, l = Infinity; for (const r of rows) { if (r.high > h) h = r.high; if (r.low < l) l = r.low; } out.push({ day: d, open: rows[0].open, high: h, low: l, close: rows[rows.length - 1].close }); }
    return out.sort((a, b) => (a.day < b.day ? -1 : 1));
  }
  const a = loadEquityDaily().get(sym) || [];
  const F = [1]; for (let i = 1; i < a.length; i++) { const r = a[i].prevClose > 0 ? a[i].prevClose / a[i - 1].close : 1; F.push(F[i - 1] * (r < 0.85 || r > 1.18 ? r : 1)); }
  let j = a.length - 1; while (j >= 0 && a[j].day > day) j--;
  const FD = j >= 0 ? F[j] : 1;
  const out = [];
  for (let k = 0; k < a.length && a[k].day < day; k++) { const f = FD / F[k]; out.push({ day: a[k].day, open: a[k].open * f, high: a[k].high * f, low: a[k].low * f, close: a[k].close * f }); }
  return out;
}

/* ── events ── */
let _meet = null;
function meetings() {
  if (_meet) return _meet;
  const rows = readJson(path.join(BT, 'board-meetings.json')) || [];
  const m = new Map();
  for (const r of rows) {
    if (!r || !r.sym || !r.meetingDate) continue;
    const ann = Date.parse(r.announcedAt || r.receivedAt || '');
    const k = String(r.sym).toUpperCase(); const a = m.get(k) || []; a.push({ day: r.meetingDate, ann: isNum(ann) ? ann : -Infinity }); m.set(k, a);
  }
  for (const a of m.values()) a.sort((x, y) => (x.day < y.day ? -1 : 1));
  _meet = m; return m;
}
/** trading sessions to the next board meeting KNOWN before 09:15 of `day` (0 = today), Infinity if none known */
function eventDays(sym, day) {
  if (INDICES.includes(sym)) return Infinity;
  const a = meetings().get(sym); if (!a) return Infinity;
  const cutoff = Date.parse(`${day}T09:15:00+05:30`);
  const nx = a.find((r) => r.day >= day && r.ann < cutoff); if (!nx) return Infinity;
  if (nx.day === day) return 0;
  return sessionsTo(day, nx.day);
}

/* ── spreads (full spread %, measured; half is paid on each side) ── */
let _sp = null;
function spreadModel() {
  if (_sp) return _sp;
  const sm = readJson(path.join(BT, 'spread-map-result.json'));
  const ix = readJson(path.join(P4, 'index-spreads.json'));
  const per = new Map(); for (const r of (sm && sm.perStockExclDte01) || []) if (isNum(r.medPool)) per.set(r.sym, r.medPool);
  const D = sm.distribution.byDte;
  const allMed = median([...per.values()]);
  _sp = {
    per, allMed,
    dteRatio: { '0-1': D['0-1'].p50 / allMed, '2-7': D['2-7'].p50 / allMed, '8-14': D['8-14'].p50 / allMed, '15+': D['15+'].p50 / allMed },
    otmRatio: sm.distribution.byMoneyness.otm2to3pct.p50 / sm.distribution.byMoneyness.atm.p50,
    index: ix ? ix.byInst : {},
    source: 'stocks: bt-data/spread-map-result.json (route D, 14 sessions 2026-09-17..10-06); indices: bt-data/phase4/index-spreads.json',
  };
  return _sp;
}
/**
 * full quoted spread % for one leg. otmSteps = strikes out of the money (≤ 0 → ATM / ITM).
 * calendarDte = calendar days to expiry (route D buckets), tradingDte = sessions (index buckets 0-1 / 2+).
 */
function spreadPct(sym, { otmSteps = 0, calendarDte = null, tradingDte = null } = {}) {
  const M = spreadModel();
  if (INDICES.includes(sym)) {
    const pick = (inst) => { const b = M.index[inst] && M.index[inst].buckets; if (!b) return null; const o = Math.max(0, Math.min(10, otmSteps)); const k = `${isNum(tradingDte) && tradingDte <= 1 ? '0-1' : '2+'}|${o}`; return b[k] ? b[k].p50 : null; };
    let v = pick(sym), src = 'measured (chain captures)';
    if (v === null) { const all = ['NIFTY', 'BANKNIFTY', 'SENSEX'].map(pick).filter(isNum); v = all.length ? Math.max(...all) : null; src = 'not captured — worst of NIFTY / BANKNIFTY / SENSEX'; }
    return { pct: v, src };
  }
  const base = M.per.has(sym) ? M.per.get(sym) : M.allMed;
  const b = !isNum(calendarDte) ? '8-14' : calendarDte <= 1 ? '0-1' : calendarDte <= 7 ? '2-7' : calendarDte <= 14 ? '8-14' : '15+';
  const pct = base * M.dteRatio[b] * (otmSteps >= 1 ? M.otmRatio : 1);
  return { pct, src: `${M.per.has(sym) ? 'per-stock median' : 'all-stock median (stock not in route D)'} × dte ${b} × ${otmSteps >= 1 ? 'OTM ratio' : 'ATM'}` };
}

module.exports = { ROOT, BT, P4, INDICES, MUHURAT, tradingDays, nextDay, prevDay, sessionsTo, loadSpot1m, loadOptions, expiryOn, lotOn, prevDayOi,
  dailyBefore, loadEquityDaily, meetings, eventDays, spreadModel, spreadPct, bhavStocks, bhavIndex, ymd, minOf, isNum, median, spotScaleFix, snapFactor, SCALE_THRESH };
