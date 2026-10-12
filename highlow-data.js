'use strict';
/**
 * highlow-data — the READ-ONLY data layer of GET /api/highlow/zones (T43, docs/222 §8). It hands highlow-zones.js
 * (zonesAt / scanDay — the backtested rule, unchanged) the inputs of ONE underlying for ONE session, cut at a
 * point in time `asOf`: nothing that closed after asOf is read into the answer.
 *
 * INFO ONLY. The zones are context, never a trade: the 12-month out-of-sample backtest (docs/222 §3) found 0 trades
 * that passed every gate, and the confirmed zone signals without gates PF 0.58 vs a random side 0.57. This module
 * does not produce a side; the scanDay "signal" events are dropped, only "broken" marks are kept.
 *
 * SOURCES (every one is a file already on disk — 0 broker calls, 0 writes):
 *   spot 1-min   index: bt-data/<idx>-1min.json (no volume)  ·  stock: bt-data/stock-1min, bt-data/od-forward-1min,
 *                bt-data/phase4/cache/spot1m (Dhan intraday; equity stops at 15:14)
 *   daily        index: sessions of the 1-min file with ≥ 360 bars  ·  stock: bt-data/daily-cache/eq/<SYM>.json
 *                (NSE bhavcopy, RAW prices — the daily-candles.js cache)
 *   option OI    bt-data/phase4/cache/ro/<SYM>/ (Dhan rollingoption 5-min, re-keyed by the REAL strike) — only the
 *                days that cache holds; otherwise the four OI levels are missing, with that reason
 *   lot          index: instrument-registry.js  ·  stock: none held here → the ≥ 1-lot filter is not applied (stated)
 *   previous-session EOD OI (bhav) and the NIFTY market filter are NOT used by this layer (stated in `sources`)
 *
 * FAIL CLOSED: a level whose input is incomplete is MISSING with a reason (never computed from stale bars):
 *   PDH / PDL / CPR  need the previous trading session (market-calendar.js) in the daily data;
 *   PWH / PWL        need EVERY trading session of the previous calendar week;
 *   a stock whose 1-min spot and bhav daily disagree by > 10 % (corporate action, docs/218 T13) → SPOT_SCALE_MISMATCH.
 * A file that exists but cannot be parsed is an error that names the file — never an empty series.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const sw = require('./safe-write.js');
const HL = require('./highlow-zones.js');
const IOE = require('./iv-oi-ema.js');

const ROOT = __dirname;
const IST = 330 * 60000;
const INDICES = Object.freeze(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']);
const OPEN_M = 555, CLOSE_M = 930, TF = 5 * 60e3;
const MIN_SESSION_BARS = 360;                              // daily-candles.js rule: a partial day has a wrong high / low
const SCALE_TOL = 0.10;
const DAILY_FILES = 70;                                   // ATR(14) reads the last 60 sessions; PWH/PWL the previous week
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const hhmm = (s) => Number(String(s).slice(0, 2)) * 60 + Number(String(s).slice(3, 5));
const hmOf = (ms) => { const m = minOf(ms); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

/* logged catch: counted, first + at most one line per tag per 10 min (perf-debt ratchet: no silent catch) */
const _caught = new Map();
function noteCatch(tag, e) {
  const c = _caught.get(tag) || { n: 0, last: 0 }; c.n++;
  const t = Date.now(); if (t - c.last > 600e3) { c.last = t; console.warn(`[highlow-data] ${tag}: ${(e && e.message) || e} (x${c.n})`); }
  _caught.set(tag, c);
}
/** .json.gz → { ok, value } | { ok:false, absent?, error } — a parse error is an error, never an empty series */
function readGz(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch (e) { if (e.code === 'ENOENT') return { ok: false, absent: true, error: 'absent' }; noteCatch(`read ${path.basename(file)}`, e); return { ok: false, error: e.message }; }
  let txt;
  try { txt = zlib.gunzipSync(buf).toString('utf8'); } catch (e) { noteCatch(`gunzip ${path.basename(file)}`, e); return { ok: false, error: `corrupt gzip: ${e.message}` }; }
  try { return { ok: true, value: JSON.parse(txt) }; } catch (e) { noteCatch(`parse ${path.basename(file)}`, e); return { ok: false, error: `corrupt JSON: ${e.message}` }; }
}
/** .json via safe-write (validated, .bak recovery) → { ok, value, recovered } | { ok:false, absent?, error } */
function readJson(file) {
  let recovered = null;
  try {
    const v = sw.readJsonSync(file, { fallback: undefined, onRecover: (why, bak) => { recovered = `${path.basename(file)} corrupt (${why}) — read from ${path.basename(bak)}`; } });
    if (v === undefined) return { ok: false, absent: true, error: 'absent' };
    return { ok: true, value: v, recovered };
  } catch (e) { noteCatch(`read ${path.basename(file)}`, e); return { ok: false, error: e.message }; }
}
const mtimeOf = (f) => { try { return fs.statSync(f).mtimeMs; } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const listDir = (d) => { try { return fs.readdirSync(d); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } };

/** 1-min rows → 5-min bars {t, m, day, o, h, l, c, v} (v null when any minute has no volume) */
function agg5(rows) {
  const out = []; let cur = null;
  for (const r of rows) {
    const t = Math.floor(r.ts / TF) * TF;
    if (!cur || cur.t !== t) { cur = { t, m: minOf(t), day: ymd(t), o: r.open, h: r.high, l: r.low, c: r.close, v: isNum(r.volume) ? r.volume : null }; out.push(cur); continue; }
    if (r.high > cur.h) cur.h = r.high; if (r.low < cur.l) cur.l = r.low; cur.c = r.close;
    cur.v = isNum(cur.v) && isNum(r.volume) ? cur.v + r.volume : null;
  }
  return out;
}

function create(opts = {}) {
  const bt = opts.btDir || process.env.HIGHLOW_BT_DIR || path.join(ROOT, 'bt-data');
  const cal = opts.calendar || require('./market-calendar.js');
  const lotOf = opts.lotOf || ((sym) => { try { return { lot: require('./instrument-registry.js').lotSize(sym), source: 'instrument-registry.js' }; } catch (e) { noteCatch(`lot ${sym}`, e); return { lot: null, source: `instrument-registry refused: ${e.message}` }; } });
  const memo = new Map();
  const remember = (key, sig, build) => {
    const hit = memo.get(key); if (hit && hit.sig === sig) return hit.value;
    const value = build(); if (memo.size > 400) memo.clear(); memo.set(key, { sig, value }); return value;
  };

  /** Map(day → rows [{ts, m, open, high, low, close, volume}]) + the files read + errors */
  function spot1m(sym) {
    const isIndex = INDICES.includes(sym);
    const files = isIndex ? [path.join(bt, `${sym.toLowerCase()}-1min.json`)]
      : [path.join(bt, 'stock-1min', `${sym}.json.gz`), path.join(bt, 'od-forward-1min', `${sym}.json.gz`),
        ...listDir(path.join(bt, 'phase4', 'cache', 'spot1m', sym)).filter((f) => f.endsWith('.json.gz') && !f.includes('.failed')).sort().map((f) => path.join(bt, 'phase4', 'cache', 'spot1m', sym, f))];
    const sig = files.map((f) => `${f}:${mtimeOf(f)}`).join('|');
    return remember(`spot|${sym}`, sig, () => {
      const by = new Map(), used = [], errors = [];
      const add = (ts, o, h, l, c, v) => {
        if (!isNum(ts) || !(c > 0)) return;
        const d = ymd(ts); let a = by.get(d); if (!a) { a = []; by.set(d, a); }
        a.push({ ts, m: minOf(ts), open: o, high: h, low: l, close: c, volume: isNum(v) ? v : null });
      };
      if (isIndex) {
        const j = readJson(files[0]);
        if (!j.ok) { if (!j.absent) errors.push(`${rel(files[0])}: ${j.error}`); }
        else if (!Array.isArray(j.value)) errors.push(`${rel(files[0])}: not an array of [iso, o, h, l, c, v, oi]`);
        else { used.push(rel(files[0])); for (const r of j.value) if (Array.isArray(r)) add(Date.parse(r[0]), r[1], r[2], r[3], r[4], null); }
      } else {
        const own = new Set();
        for (const [i, f] of files.entries()) {
          const z = readGz(f);
          if (!z.ok) { if (!z.absent) errors.push(`${rel(f)}: ${z.error}`); continue; }
          if (i < 2) {
            if (!z.value || !Array.isArray(z.value.bars)) { errors.push(`${rel(f)}: no bars[]`); continue; }
            used.push(rel(f));
            const days = new Set();
            for (const b of z.value.bars) { if (i === 1 && own.has(b.day)) continue; add(b.ts, b.open, b.high, b.low, b.close, b.volume); days.add(b.day); }
            for (const d of days) own.add(d);
          } else {
            const v = z.value; if (!v || !Array.isArray(v.t)) { errors.push(`${rel(f)}: no t[]`); continue; }
            used.push(rel(f));
            for (let k = 0; k < v.t.length; k++) { const ts = v.t[k] * 1000; if (own.has(ymd(ts))) continue; add(ts, v.o[k], v.h[k], v.l[k], v.c[k], v.v[k]); }
          }
        }
      }
      for (const [d, a] of by) { a.sort((x, y) => x.ts - y.ts); const u = []; for (const r of a) if (!u.length || u[u.length - 1].ts !== r.ts) u.push(r); by.set(d, u); }
      return { byDay: by, files: used, errors };
    });
  }

  /** daily bars [{day, open, high, low, close}] sorted, + source (stocks: only files before `day`) */
  function daily(sym, S, day) {
    if (INDICES.includes(sym)) {
      const bars = [];
      for (const [d, rows] of S.byDay) {
        if (rows.length < MIN_SESSION_BARS) continue;
        let h = -Infinity, l = Infinity; for (const r of rows) { if (r.high > h) h = r.high; if (r.low < l) l = r.low; }
        bars.push({ day: d, open: rows[0].open, high: h, low: l, close: rows[rows.length - 1].close });
      }
      return { bars: bars.sort((a, b) => (a.day < b.day ? -1 : 1)), source: `sessions of ${S.files[0] || 'the index 1-min file'} with ≥ ${MIN_SESSION_BARS} bars`, errors: [] };
    }
    /* stock: the last DAILY_FILES NSE bhav-equity files before `day` (bt-data/bhav-equity/eq-YYYYMMDD.csv.gz), price
       corporate actions adjusted to `day`'s basis exactly as bt-phase4-data.dailyBefore (factor = prevClose ÷ prior close
       outside [0.85, 1.18]) — point in time: no file of `day` or later is read */
    const dir = path.join(bt, 'bhav-equity');
    const names = listDir(dir).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort();
    const cut = `eq-${day.replace(/-/g, '')}`;
    const pick = names.filter((f) => f < cut).slice(-DAILY_FILES);
    const rows = [], errors = [];
    for (const f of pick) {
      const p = bhavFile(path.join(dir, f));
      if (!p.ok) { errors.push(`bt-data/bhav-equity/${f}: ${p.error}`); continue; }
      const r = p.rows.get(sym); if (r) rows.push(r);
    }
    const F = [1];
    for (let i = 1; i < rows.length; i++) { const x = rows[i].prevClose > 0 ? rows[i].prevClose / rows[i - 1].close : 1; F.push(F[i - 1] * (x < 0.85 || x > 1.18 ? x : 1)); }
    const FD = F.length ? F[F.length - 1] : 1;
    const bars = rows.map((r, i) => { const f = FD / F[i]; return { day: r.day, open: r.open * f, high: r.high * f, low: r.low * f, close: r.close * f }; });
    return { bars, source: pick.length ? `bt-data/bhav-equity (NSE bhavcopy, ${pick[0].slice(3, 11)}..${pick[pick.length - 1].slice(3, 11)}, corporate actions adjusted)` : 'bt-data/bhav-equity (no file before this day)', errors };
  }
  /** one bhav-equity file → Map(sym → {day, open, high, low, close, prevClose}); memo by name + mtime */
  function bhavFile(file) {
    return remember(`bhav|${path.basename(file)}`, String(mtimeOf(file)), () => {
      let lines;
      try { lines = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').split('\n'); } catch (e) { noteCatch(`bhav ${path.basename(file)}`, e); return { ok: false, error: e.message }; }
      const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
      if (!['date', 'sym', 'open', 'high', 'low', 'close', 'prevClose'].every((k) => k in ix)) return { ok: false, error: 'unexpected header' };
      const rows = new Map();
      for (let i = 1; i < lines.length; i++) {
        const c = lines[i].trim().split(','); if (c.length < 7) continue;
        const close = Number(c[ix.close]); if (!(close > 0)) continue;
        rows.set(c[ix.sym], { day: c[ix.date], open: Number(c[ix.open]), high: Number(c[ix.high]), low: Number(c[ix.low]), close, prevClose: Number(c[ix.prevClose]) });
      }
      return { ok: true, rows };
    });
  }

  /** the session's 5-min option bars per contract: Map('CE|k' → [{t, o, h, l, c, oi, v}]) from the rollingoption cache */
  function legs(sym, day) {
    const dir = path.join(bt, 'phase4', 'cache', 'ro', sym);
    const RX = /^(CE|PE)_(.+)_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.json\.gz$/;
    const files = listDir(dir).filter((f) => !f.includes('.failed')).map((f) => [f, RX.exec(f)]).filter(([, m]) => m && m[3] <= day && day <= m[4]).map(([f]) => path.join(dir, f)).sort();
    const sig = files.map((f) => `${path.basename(f)}:${mtimeOf(f)}`).join('|');
    return remember(`legs|${sym}|${day}`, sig, () => {
      const by = new Map(), errors = [];
      for (const f of files) {
        const z = readGz(f);
        if (!z.ok) { errors.push(`${rel(f)}: ${z.error}`); continue; }
        const v = z.value; if (!v || !Array.isArray(v.t) || !Array.isArray(v.k)) { errors.push(`${rel(f)}: no t[] / k[]`); continue; }
        let prevK = null;
        for (let i = 0; i < v.t.length; i++) {
          const t = v.t[i] * 1000, k = v.k[i];
          if (!isNum(t) || !isNum(k) || !(v.c[i] > 0) || ymd(t) !== day) continue;
          const m = minOf(t); if (m < OPEN_M || m >= CLOSE_M) continue;
          const swc = prevK !== null && prevK !== k; prevK = k;   // ATM roll inside the candle: mixed o/h/l (docs/218 §3)
          const key = `${v.type}|${k}`; let L = by.get(key); if (!L) { L = new Map(); by.set(key, L); }
          const bar = { t, o: v.o[i], h: v.h[i], l: v.l[i], c: v.c[i], oi: v.oi[i], v: v.v[i], s: Array.isArray(v.s) ? v.s[i] : null, sw: swc };
          const prev = L.get(t); if (!prev || (prev.sw && !swc)) L.set(t, bar);
        }
      }
      const out = new Map(); for (const [key, L] of by) out.set(key, [...L.values()].sort((a, b) => a.t - b.t));
      const strikes = [...new Set([...out.keys()].map((x) => Number(x.split('|')[1])))].sort((a, b) => a - b);
      return { legs: out, strikes, files: files.length, errors, source: files.length ? `bt-data/phase4/cache/ro/${sym} (Dhan rollingoption 5-min, ${files.length} series files)` : null };
    });
  }

  /**
   * The point-in-time zone map of `sym` on `day` as of `asOf` (ms, on a 5-min boundary).
   * → { ok:true, … } | { ok:false, code, error }
   */
  function snapshot(sym, day, asOf, cfg = HL.loadConfig(), ocfg = HL.optionSystem()) {
    const isIndex = INDICES.includes(sym);
    if (!cal.isTradingDay(day)) return { ok: false, code: 'NOT_A_TRADING_DAY', error: `${day} is not an NSE trading day (config/market-holidays.json)` };
    const S = spot1m(sym);
    if (!S.byDay.size) return { ok: false, code: S.errors.length ? 'SPOT_UNREADABLE' : 'NO_SPOT', error: S.errors.length ? S.errors.join('; ') : `no 1-min spot file held for ${sym}` };
    const errors = [...S.errors];
    const rowsDay = (S.byDay.get(day) || []).filter((r) => r.ts + 60e3 <= asOf);
    const prevSession = cal.prevTradingDay(day);
    const prevRows = S.byDay.get(prevSession) || [];
    const Dd = daily(sym, S, day); errors.push(...Dd.errors);
    const dailyBefore = Dd.bars.filter((b) => b.day < day);
    const last = dailyBefore[dailyBefore.length - 1] || null;
    const why = {};
    if (!last || last.day !== prevSession) for (const t of ['PDH', 'PDL', 'CPR_TC', 'CPR_BC']) why[t] = `previous session ${prevSession} not in the daily data (last held ${last ? last.day : 'none'})`;
    const dow = (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7, mon = plusDays(day, -dow), pmon = plusDays(mon, -7);
    const held = new Set(dailyBefore.map((b) => b.day)), gap = [];
    for (let d = pmon; d < mon; d = plusDays(d, 1)) if (cal.isTradingDay(d) && !held.has(d)) gap.push(d);
    if (gap.length) for (const t of ['PWH', 'PWL']) why[t] = `previous week incomplete in the daily data (missing ${gap.join(', ')})`;
    /* corporate-action scale defect (docs/218 T13): the stock 1-min spot is back-adjusted, bhav daily is as traded */
    if (!isIndex && last && last.day === prevSession && prevRows.length) {
      const r = last.close / prevRows[prevRows.length - 1].close;
      if (Math.abs(r - 1) > SCALE_TOL) return { ok: false, code: 'SPOT_SCALE_MISMATCH', error: `bhav close ${prevSession} ${r2(last.close)} vs 1-min close ${r2(prevRows[prevRows.length - 1].close)} (×${r2(r)}): corporate action / back-adjusted spot — zones would mix two price scales` };
    }
    if (last && rowsDay.length) {
      const r = rowsDay[0].open / last.close;
      if (r < 0.85 || r > 1.18) return { ok: false, code: 'SPOT_SCALE_MISMATCH', error: `first 1-min open ${r2(rowsDay[0].open)} vs previous close ${r2(last.close)} (×${r2(r)}) — outside 0.85-1.18` };
    }
    const atrDaily = IOE.atrWilder(dailyBefore.slice(-60).map((b) => ({ h: b.high, l: b.low, c: b.close })), cfg.atr_period);
    const Lg = legs(sym, day); errors.push(...Lg.errors);
    const legsAt = new Map(); for (const [k, bars] of Lg.legs) { const a = bars.filter((b) => b.t + TF <= asOf); if (a.length) legsAt.set(k, a); }
    /* the option bars carry the AS-TRADED spot (`s`); a 1-min spot on another scale (back-adjusted) would put strikes
       and price levels on two scales — compared on the candles closed by asOf, median ratio */
    if (legsAt.size && rowsDay.length) {
      const closeAt = new Map(rowsDay.map((r) => [r.ts, r.close])), ratios = [];
      for (const bars of legsAt.values()) for (const b of bars) { const c = closeAt.get(b.t + TF - 60e3); if (isNum(b.s) && b.s > 0 && c > 0) ratios.push(b.s / c); }
      if (ratios.length >= 3) {
        ratios.sort((a, b) => a - b); const med = ratios[ratios.length >> 1];
        if (Math.abs(med - 1) > SCALE_TOL) return { ok: false, code: 'SPOT_SCALE_MISMATCH', error: `option-series spot (as traded) ÷ 1-min spot = ×${r2(med)} (median of ${ratios.length}): back-adjusted 1-min spot (corporate action) — zones would mix two price scales` };
      }
    }
    const bars5 = agg5([...prevRows, ...rowsDay]).filter((b) => b.t + TF <= asOf);
    const spot = rowsDay.length ? rowsDay[rowsDay.length - 1].close : null;
    const lot = isIndex ? lotOf(sym) : { lot: null, source: 'not held for stocks here — the ≥ 1-lot OI filter is not applied' };
    const inp = { sym, day, isIndex, bars5, rows1m: rowsDay, daily: dailyBefore, atrDaily, legs: legsAt, strikes: Lg.strikes, eod: null, lot: lot.lot, market: null, spot, withhold: why };
    const Z = HL.zonesAt(inp, asOf, cfg, ocfg);
    let broken = [];
    if (bars5.some((b) => b.day === day)) {
      const ev = HL.scanDay(inp, cfg, ocfg).events;
      broken = ev.filter((e) => e.kind === 'broken' && e.t <= asOf).map((e) => ({ at: e.t, atIst: hmOf(e.t), role: e.role, lo: e.zone.lo, hi: e.zone.hi, mid: e.zone.mid, strength: e.zone.strength, types: e.zone.types, label: e.label, covering: e.covering === true ? true : e.covering === false ? false : null, info: 'INFO_ONLY' }));
    }
    /* when each level became known (≤ asOf by construction) */
    const open = dayStart(day) + OPEN_M * 60e3;
    const lastRowEnd = rowsDay.length ? rowsDay[rowsDay.length - 1].ts + 60e3 : null;
    const KNOWN = { PDH: open, PDL: open, PWH: open, PWL: open, CPR_TC: open, CPR_BC: open, ORBH: dayStart(day) + hhmm(cfg.orb_end) * 60e3, ORBL: dayStart(day) + hhmm(cfg.orb_end) * 60e3,
      VWAP_UP: lastRowEnd, VWAP_DN: lastRowEnd, CE_WALL: asOf, PE_WALL: asOf, MAX_CW: asOf, MAX_PW: asOf };
    const dSrc = Dd.source, sSrc = S.files.join(' + ') || null, oSrc = Lg.source;
    const SRC = { PDH: dSrc, PDL: dSrc, PWH: dSrc, PWL: dSrc, CPR_TC: dSrc, CPR_BC: dSrc, ORBH: sSrc, ORBL: sSrc, VWAP_UP: sSrc, VWAP_DN: sSrc,
      CE_WALL: oSrc, PE_WALL: oSrc, MAX_CW: oSrc, MAX_PW: oSrc };
    const reasonOf = (t) => {
      if (why[t]) return why[t];
      if (t === 'PDH' || t === 'PDL' || t === 'CPR_TC' || t === 'CPR_BC' || t === 'PWH' || t === 'PWL') return 'no daily bars before this day';
      if (t === 'ORBH' || t === 'ORBL') return minOf(asOf) < hhmm(cfg.orb_end) || asOf < dayStart(day) + hhmm(cfg.orb_end) * 60e3 ? `opening range not complete before ${cfg.orb_end}` : `a 1-min bar of ${cfg.orb_start}-${cfg.orb_end} is missing`;
      if (t === 'VWAP_UP' || t === 'VWAP_DN') return isIndex ? 'an index has no volume — no VWAP' : rowsDay.length ? 'no volume in the 1-min bars' : 'no 1-min bar of this session closed by asOf';
      if (!Lg.legs.size) return 'no option OI series held for this day (bt-data/phase4/cache/ro covers the backtest window only)';
      if (t === 'CE_WALL' || t === 'PE_WALL') return spot === null ? 'no spot by asOf' : 'no OI candle ending at asOf on that side of spot';
      return 'no strike has added OI while its premium fell (writing) by asOf';
    };
    const levels = {}, missing = [];
    for (const t of HL.LEVEL_TYPES) {
      const L = Z.levels.find((x) => x.type === t);
      if (L) levels[t] = { price: r2(L.price), knownAt: KNOWN[t], knownAtIst: isNum(KNOWN[t]) ? hmOf(KNOWN[t]) : null, source: SRC[t] };
      else { levels[t] = null; missing.push({ type: t, reason: reasonOf(t) }); }
    }
    const overl = (z, b) => z.lo <= b.hi && z.hi >= b.lo;
    const zones = Z.zones.map((z, i) => {
      const known = z.levels.map((x) => KNOWN[x.type]).filter(isNum);
      const br = broken.find((b) => overl(z, b)) || null;
      return { id: i + 1, lo: r2(z.lo), hi: r2(z.hi), mid: r2(z.mid), strength: z.strength, count: z.count, types: z.types, levels: z.levels.map((x) => ({ type: x.type, price: r2(x.price) })),
        position: spot === null ? null : z.lo > spot ? 'above' : z.hi < spot ? 'below' : 'at', minStrengthMet: z.strength >= cfg.min_zone_strength,
        confirmedAt: known.length ? Math.max(...known) : null, broken: br ? { at: br.at, atIst: br.atIst, label: br.label, covering: br.covering } : null, info: 'INFO_ONLY' };
    });
    return { ok: true, symbol: sym, day, isIndex, asOf, asOfIst: hmOf(asOf), spot: r2(spot), atrDaily: r2(atrDaily), mergeDist: isNum(atrDaily) ? r2(cfg.zone_merge_atr * atrDaily) : null,
      zonesNote: isNum(atrDaily) ? null : 'daily ATR unknown (fewer than atr_period + 1 daily bars) — levels are listed but cannot be merged into zones',
      levels, missing, zones, broken,
      sources: { spot1m: { files: S.files, barsToday: rowsDay.length, lastBarIst: lastRowEnd ? hmOf(lastRowEnd) : null }, daily: { source: Dd.source, lastHeld: last ? last.day : null, previousSession: prevSession },
        options: { source: oSrc, strikes: Lg.strikes.length, contractsWithBars: legsAt.size }, lot: lot, eodOi: 'not used (previous-session bhav OI is a backtest-only input)',
        market: 'not used (the NIFTY 15-min filter affects confirmation signals, which this API does not return)', errors } };
  }

  return { snapshot, spot1m, daily, legs, btDir: bt };
}
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');

module.exports = { create, agg5, INDICES, readGz, readJson };
