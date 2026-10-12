'use strict';
/**
 * daily-candles — a years-long DAILY (D) bar series for an index or a stock, built from data already on disk;
 * the broker only fills what disk lacks, and what it returns is cached (docs/223 §11).
 *
 * WHY: /api/chart/candles has no D, and /api/autochart?tf=D aggregated 20 calendar days of 1-minute bars
 * (≈ 14 sessions) — far short of the scanner's 200-bar warm-up (the scanner config's warmup.minBars).
 *
 * SOURCES, per day the FIRST that has it wins (official end-of-day files before anything rebuilt):
 *   index  1. bt-data/index/YYYYMMDD.csv     NSE index close archive, 2014-09 → 2023-12 (NIFTY, BANKNIFTY,
 *                                             FINNIFTY, MIDCPNIFTY; the name patterns are bt-bhav-history.js's)
 *          2. bt-data/nifty-daily.json        NIFTY daily, 2023-03 → 2026-06
 *          3. bt-data/daily-cache/dhan/<SYM>.json   Dhan /v2/charts/historical (dhan-history.js → the governed
 *                                             dhan-rate data lane), fetched only for a gap disk cannot fill
 *          4. the recorded 1-minute file (bt-data/<name>-1min.json, ~13 months), one bar per COMPLETE session
 *             (≥ 360 of 375 minutes — a partial day would carry a wrong high / low)
 *   stock  1. bt-data/bhav-equity/eq-YYYYMMDD.csv.gz  NSE bhavcopy, F&O stocks, 2014-09 → (per-symbol scan,
 *             cached in bt-data/daily-cache/eq/<SYM>.json and extended incrementally)
 *          2. bt-data/daily-cache/dhan/<SYM>.json
 *          Never the 1-minute equity file: Dhan's equity intraday stops at 15:15 (dhan-history.js header), so
 *          its close and low are not the day's.
 *
 * HONESTY
 *   - Stock prices are RAW (bhavcopy is not split / bonus adjusted). A one-day jump beyond
 *     suspectJumpPct is listed in `suspects` (a probable corporate action) — never silently "fixed".
 *   - A missing stretch the broker did not fill is listed in `gaps`; a bar is never interpolated.
 *   - Point in time: `to` cuts the series at a day; nothing after it is read into the answer.
 *
 * Broker budget: at most broker.maxCallsPerDay calls per process per IST day, one in flight per symbol,
 * each historical range asked once (an empty answer is remembered), the tail (sessions after the last
 * stored day) asked at most once per day per symbol. Writes only under bt-data/daily-cache/.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const gunzip = promisify(zlib.gunzip);
const { writeJsonSync, readJsonSync } = require('./safe-write');
/* A catch that keeps its fallback still says what happened (PERF-DEBT T14): one line per site per minute. */
const _warnAt = new Map();
function warnOnce(where, e) {
  const now = Date.now(); if (now - (_warnAt.get(where) || 0) < 60e3) return; _warnAt.set(where, now);
  console.warn(`[daily-candles] ${where}: ${e && e.message ? e.message : e}`);
}

const IST = 5.5 * 3600e3;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const numOr = (s) => { const v = Number(String(s).trim()); return Number.isFinite(v) && v > 0 ? v : null; };
const fileDay = (f) => { const m = /(\d{4})(\d{2})(\d{2})/.exec(f); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };

/* NSE renamed the family "CNX …" → "Nifty …" in late 2015; near-misses ("Nifty Financial Services 25/50") must
   not match, so each pattern is anchored to the whole first field (copied from bt-bhav-history.js INDEX_NAME). */
const INDEX_NAME = {
  NIFTY: /^(nifty 50|cnx nifty),/i,
  BANKNIFTY: /^(nifty bank|cnx bank),/i,
  FINNIFTY: /^(nifty financial services),/i,
  MIDCPNIFTY: /^(nifty midcap select),/i,
};
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX'];
const ONE_MIN = { NIFTY: 'nifty-1min.json', BANKNIFTY: 'banknifty-1min.json', FINNIFTY: 'finnifty-1min.json', MIDCPNIFTY: 'midcpnifty-1min.json', SENSEX: 'sensex-1min.json' };

const DEFAULTS = {
  yearsDefault: 2, yearsMax: 12,
  cacheDir: 'bt-data/daily-cache',
  gapSessions: 5,                 // a run of this many expected sessions with no bar is a gap worth one broker call
  suspectJumpPct: 35,
  minMinutesPerSession: 360,
  broker: { enabled: true, maxCallsPerDay: 40, maxYears: 5, chunkDays: 365 },
};

function calendar() {
  try { return require('./market-calendar.js'); } catch (_) { return null; }
}

class DailyCandles {
  /**
   * @param {object} o { root, cfg (overrides DEFAULTS), history: () => DhanHistory-like { daily(sym, {from,to}) },
   *                     now, isTradingDay(day) }
   */
  constructor(o = {}) {
    this.root = o.root || __dirname;
    this.cfg = { ...DEFAULTS, ...(o.cfg || {}), broker: { ...DEFAULTS.broker, ...((o.cfg && o.cfg.broker) || {}) } };
    this.now = o.now || Date.now;
    this._history = o.history || null;
    this._isTD = o.isTradingDay || null;
    this.cacheDir = path.resolve(this.root, this.cfg.cacheDir);
    this._index = null;                                   // { at, map: sym -> Map(day -> bar) } from the NSE csv archive
    this._flight = new Map();
    this.stats = { calls: 0, callsDay: null, callsToday: 0, refused: 0, errors: 0, lastError: null, eqScans: 0 };
  }
  p(...a) { return path.join(this.root, ...a); }
  history() {
    if (this._history) return typeof this._history === 'function' ? this._history() : this._history;
    const H = require('./dhan-history'); this._history = new H({}); return this._history;
  }
  tradingDay(day) {
    if (this._isTD) return !!this._isTD(day);
    const cal = calendar(); if (cal) return cal.isTradingDay(day);
    const w = new Date(day + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6;
  }
  /** the last session whose daily bar is final at `now` (today after 15:30 IST, else the previous session) */
  lastClosedSession(nowMs = this.now()) {
    let d = ymd(nowMs); const m = new Date(nowMs + IST); const min = m.getUTCHours() * 60 + m.getUTCMinutes();
    if (!(this.tradingDay(d) && min >= 15 * 60 + 35)) { d = plus(d, -1); for (let i = 0; i < 15 && !this.tradingDay(d); i++) d = plus(d, -1); }
    return d;
  }

  /* ── index: the NSE close archive, every symbol in one pass, kept in memory ─────────────────── */
  async _indexArchive() {
    const dir = this.p('bt-data', 'index');
    let files = []; try { files = (await fsp.readdir(dir)).filter((f) => /^\d{8}\.csv$/.test(f)).sort(); } catch (_) { return new Map(); }
    if (this._index && this._index.n === files.length) return this._index.map;
    const map = new Map(Object.keys(INDEX_NAME).map((s) => [s, new Map()]));
    for (let i = 0; i < files.length; i += 64) {
      const chunk = files.slice(i, i + 64);
      const texts = await Promise.all(chunk.map((f) => fsp.readFile(path.join(dir, f), 'utf8').catch(() => '')));
      chunk.forEach((f, k) => {
        const day = fileDay(f);
        for (const line of texts[k].split(/\r?\n/)) {
          for (const [sym, re] of Object.entries(INDEX_NAME)) {
            if (!re.test(line)) continue;
            const c = line.split(',');
            const o = numOr(c[2]), h = numOr(c[3]), l = numOr(c[4]), cl = numOr(c[5]), v = numOr(c[8]);
            if (o && h && l && cl) map.get(sym).set(day, [day, o, h, l, cl, v, 'nse-index-csv']);
          }
        }
      });
    }
    this._index = { n: files.length, map };
    return map;
  }
  /** parse(file) once per file version (mtime + size) */
  _memo(file, parse) {
    let st = null; try { st = fs.statSync(file); } catch (_) { return parse(null); }
    const sig = `${st.mtimeMs}|${st.size}`; this._files = this._files || new Map();
    const hit = this._files.get(file); if (hit && hit.sig === sig) return hit.v;
    const v = parse(file); this._files.set(file, { sig, v }); return v;
  }
  _niftyDaily() { return this._memo(this.p('bt-data', 'nifty-daily.json'), (f) => this._parseNiftyDaily(f)); }
  _parseNiftyDaily(file) {
    const out = new Map(); if (!file) return out;
    let a = []; try { a = readJsonSync(file); } catch (_) { return out; }
    for (const r of a) { const day = String(r[0]).slice(0, 10); if (DAY_RE.test(day) && r[1] > 0 && r[2] > 0 && r[3] > 0 && r[4] > 0) out.set(day, [day, r[1], r[2], r[3], r[4], r[5] || null, 'nifty-daily']); }
    return out;
  }
  /** complete sessions of the recorded 1-minute index file */
  _oneMinDaily(sym) { return ONE_MIN[sym] ? this._memo(this.p('bt-data', ONE_MIN[sym]), (f) => this._parseOneMin(f)) : new Map(); }
  _parseOneMin(file) {
    const out = new Map(); if (!file) return out;
    let a = []; try { a = readJsonSync(file); } catch (_) { return out; }
    const acc = new Map();
    for (const r of a) {
      const iso = String(r[0]); const day = iso.slice(0, 10), hm = iso.slice(11, 16);
      if (!DAY_RE.test(day) || hm < '09:15' || hm > '15:29' || !(r[1] > 0 && r[2] > 0 && r[3] > 0 && r[4] > 0)) continue;
      const b = acc.get(day);
      if (!b) acc.set(day, { day, o: r[1], h: r[2], l: r[3], c: r[4], n: 1, last: hm });
      else { b.h = Math.max(b.h, r[2]); b.l = Math.min(b.l, r[3]); if (hm >= b.last) { b.c = r[4]; b.last = hm; } b.n++; }
    }
    for (const b of acc.values()) if (b.n >= this.cfg.minMinutesPerSession) out.set(b.day, [b.day, b.o, b.h, b.l, b.c, null, 'recorded-1min']);
    return out;
  }

  /* ── stock: bhavcopy scan for one symbol, cached on disk and extended incrementally ─────────── */
  async _equity(sym, fromDay) {
    const dir = this.p('bt-data', 'bhav-equity');
    let files = []; try { files = (await fsp.readdir(dir)).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort(); } catch (_) { return { map: new Map(), files: 0 }; }
    if (!files.length) return { map: new Map(), files: 0 };
    const cf = path.join(this.cacheDir, 'eq', `${sym}.json`);
    let C = null; try { C = readJsonSync(cf, { fallback: null }); } catch (e) { warnOnce('equity cache read', e); }
    if (!C || C.sym !== sym || !Array.isArray(C.bars)) C = { sym, firstFile: null, lastFile: null, bars: [] };
    const want = files.filter((f) => fileDay(f) >= fromDay);
    const todo = want.filter((f) => !(C.firstFile && C.lastFile && f >= C.firstFile && f <= C.lastFile));
    if (todo.length) {
      const needle = `,${sym},`; const got = new Map(C.bars.map((b) => [b[0], b]));
      for (let i = 0; i < todo.length; i += 32) {
        const chunk = todo.slice(i, i + 32);
        const bufs = await Promise.all(chunk.map((f) => fsp.readFile(path.join(dir, f)).then(gunzip).catch(() => null)));
        chunk.forEach((f, k) => {
          if (!bufs[k]) return;
          const txt = bufs[k].toString('utf8'); const at = txt.indexOf(needle); if (at < 0) return;
          const s = txt.lastIndexOf('\n', at) + 1, e = txt.indexOf('\n', at);
          const c = txt.slice(s, e < 0 ? undefined : e).trim().split(',');
          if (c[1] !== sym) return;
          const o = numOr(c[2]), h = numOr(c[3]), l = numOr(c[4]), cl = numOr(c[5]), v = numOr(c[7]);
          if (o && h && l && cl) got.set(c[0], [c[0], o, h, l, cl, v]);
        });
      }
      this.stats.eqScans++;
      const scanned = [...todo, ...(C.firstFile ? [C.firstFile, C.lastFile] : [])].sort();
      C = { sym, firstFile: scanned[0], lastFile: scanned[scanned.length - 1], scannedAt: new Date(this.now()).toISOString(),
        note: 'NSE bhavcopy rows for one symbol (RAW prices, not split-adjusted); a derived cache, rebuildable from bt-data/bhav-equity', bars: [...got.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1)) };
      try { writeJsonSync(cf, C); } catch (e) { this.stats.lastError = 'eq cache write: ' + e.message; }
    }
    const map = new Map(); for (const b of C.bars) if (b[0] >= fromDay) map.set(b[0], [...b.slice(0, 6), 'nse-bhavcopy']);
    return { map, files: files.length, lastFileDay: fileDay(files[files.length - 1]), firstFileDay: fileDay(files[0]) };
  }

  /* ── broker cache ──────────────────────────────────────────────────────────────────────────── */
  _dhanFile(sym) { return path.join(this.cacheDir, 'dhan', `${sym}.json`); }
  _dhanLoad(sym) {
    let C = null; try { C = readJsonSync(this._dhanFile(sym), { fallback: null }); } catch (e) { warnOnce('dhan cache read', e); }
    return C && Array.isArray(C.bars) ? C : { sym, asked: [], bars: [] };
  }
  _budget() {
    const d = ymd(this.now()); if (this.stats.callsDay !== d) { this.stats.callsDay = d; this.stats.callsToday = 0; }
    return this.cfg.broker.enabled && this.stats.callsToday < this.cfg.broker.maxCallsPerDay;
  }
  async _fill(sym, ranges, C, why) {
    const done = [];
    for (const [from, to] of ranges) {
      for (let a = from; a <= to; a = plus(a, this.cfg.broker.chunkDays)) {
        const b = plus(a, this.cfg.broker.chunkDays - 1) < to ? plus(a, this.cfg.broker.chunkDays - 1) : to;
        if (!this._budget()) { this.stats.refused++; why.push(`broker budget reached (${this.cfg.broker.maxCallsPerDay} calls today) — ${a}..${b} not asked`); return done; }
        this.stats.calls++; this.stats.callsToday++;
        let rows = [];
        try { rows = await this.history().daily(sym, { from: a, to: b }); }
        catch (e) { this.stats.errors++; this.stats.lastError = `${sym} ${a}..${b}: ${String(e && e.message || e).slice(0, 160)}`; why.push(`broker ${a}..${b}: ${this.stats.lastError}`); return done; }
        const have = new Map(C.bars.map((x) => [x[0], x]));
        for (const r of rows || []) if (r && DAY_RE.test(r.day) && r.open > 0 && r.high > 0 && r.low > 0 && r.close > 0) have.set(r.day, [r.day, r.open, r.high, r.low, r.close, isNum(r.volume) ? r.volume : null]);
        C.bars = [...have.values()].sort((x, y) => (x[0] < y[0] ? -1 : 1));
        C.asked.push([a, b, new Date(this.now()).toISOString(), (rows || []).length]);
        done.push([a, b, (rows || []).length]);
      }
    }
    try { writeJsonSync(this._dhanFile(sym), ({ ...C, sym, note: 'Dhan /v2/charts/historical daily bars, fetched only where disk had none (daily-candles.js, docs/223 §11)' })); }
    catch (e) { this.stats.lastError = 'dhan cache write: ' + e.message; }
    return done;
  }

  /** expected sessions in [a, b] with no bar, as runs [from, to, n] */
  _missingRuns(have, a, b) {
    const runs = []; let cur = null;
    for (let d = a; d <= b; d = plus(d, 1)) {
      if (!this.tradingDay(d)) continue;
      if (have.has(d)) { if (cur) { runs.push(cur); cur = null; } continue; }
      if (!cur) cur = [d, d, 0]; cur[1] = d; cur[2]++;
    }
    if (cur) runs.push(cur);
    return runs;
  }

  /**
   * The daily series. opts: { years, to: 'YYYY-MM-DD' (point in time; default the last closed session), fill (broker, default on) }
   * @returns {Promise<object>} { ok, symbol, kind, from, to, bars: [[day,o,h,l,c,v,src]], sources, gaps, broker, suspects, adjusted }
   */
  async series(symbol, opts = {}) {
    const sym = String(symbol || '').trim().toUpperCase();
    const years = Math.max(1, Math.min(this.cfg.yearsMax, Number(opts.years) || this.cfg.yearsDefault));
    const lastClosed = this.lastClosedSession();
    const to = opts.to && DAY_RE.test(opts.to) && opts.to < lastClosed ? opts.to : lastClosed;
    /* an explicit `from` is a FIXED start (tf=D: the EMA seed must not slide with `at`, or a replay repaints) */
    const from = opts.from && DAY_RE.test(opts.from) && opts.from <= to ? opts.from : plus(to, -Math.round(years * 365.25) + 1);
    while (this._flight.has(sym)) await this._flight.get(sym).catch(() => null);     // one in flight per symbol
    const run = this._series(sym, from, to, years, opts.fill !== false);
    this._flight.set(sym, run);
    try { return await run; } finally { if (this._flight.get(sym) === run) this._flight.delete(sym); }
  }
  async _series(sym, from, to, years, fill) {
    const kind = INDICES.includes(sym) ? 'index' : 'equity';
    const layers = [];                                       // Map(day -> bar), in precedence order
    let eqInfo = null;
    if (kind === 'index') {
      const arch = await this._indexArchive();
      if (arch.has(sym)) layers.push(arch.get(sym));
      if (sym === 'NIFTY') layers.push(this._niftyDaily());
    } else {
      eqInfo = await this._equity(sym, from);
      layers.push(eqInfo.map);
    }
    const C = this._dhanLoad(sym);
    const dhanMap = () => new Map(C.bars.map((b) => [b[0], [...b.slice(0, 6), 'dhan-daily']]));
    const oneMin = kind === 'index' ? this._oneMinDaily(sym) : new Map();
    const merge = () => {
      const m = new Map();
      for (const L of [...layers, dhanMap(), oneMin]) for (const [d, b] of L) if (d >= from && d <= to && !m.has(d)) m.set(d, b);
      return m;
    };
    let have = merge();
    const why = [], fetched = [];
    if (fill && this.cfg.broker.enabled) {
      /* anchored to the last closed session, not to `to`: what the broker is asked for does not depend on the replay time */
      const brokerFrom = plus(this.lastClosedSession(), -Math.round(this.cfg.broker.maxYears * 365.25) + 1);
      /* asked before and final then (every day of it was before the day it was asked), or asked today already */
      const today = ymd(this.now());
      const asked = (a, b) => C.asked.some((x) => { const on = ymd(Date.parse(x[2])); return x[0] <= a && x[1] >= b && (b < on || on === today); });
      const runs = this._missingRuns(have, from > brokerFrom ? from : brokerFrom, to)
        .filter((r) => r[2] >= this.cfg.gapSessions || r[1] === to)        // a long hole, or the newest sessions
        .filter((r) => !asked(r[0], r[1]));
      if (runs.length) {
        let hist = null; try { hist = this.history(); } catch (e) { why.push('broker unavailable: ' + String(e.message || e).slice(0, 120)); }
        if (hist) {
          const id = typeof hist.resolve === 'function' ? hist.resolve(sym) : { ok: true };
          if (!id) why.push(`broker: no Dhan security id for ${sym} — gaps left as gaps`);
          else fetched.push(...await this._fill(sym, runs.map((r) => [r[0], r[1]]), C, why));
          have = merge();
        }
      }
    }
    const bars = [...have.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const sources = {}; for (const b of bars) sources[b[6]] = (sources[b[6]] || 0) + 1;
    /* holidayListed false: config/market-holidays.json has no list for that year, so a short "gap" may be holidays */
    const cal = this._isTD ? null : calendar();
    const gaps = this._missingRuns(have, from, to).filter((r) => r[2] >= 2 || r[1] === to || (cal ? cal.yearCovered(r[0]) : true))   // a lone missing day only where the holiday list is known
      .map(([a, b, n]) => ({ from: a, to: b, sessions: n, holidayListed: cal ? cal.yearCovered(a) && cal.yearCovered(b) : null }));
    const suspects = [];
    if (kind === 'equity') for (let i = 1; i < bars.length; i++) { const j = (bars[i][1] / bars[i - 1][4] - 1) * 100; if (Math.abs(j) >= this.cfg.suspectJumpPct) suspects.push({ day: bars[i][0], prevClose: bars[i - 1][4], open: bars[i][1], jumpPct: Math.round(j * 10) / 10 }); }
    return {
      ok: bars.length > 0, symbol: sym, kind, years, from, to, lastClosedSession: this.lastClosedSession(), bars, count: bars.length, sources, gaps, suspects,
      adjusted: kind === 'equity' ? false : null,
      broker: { fetched, notes: why, callsToday: this.stats.callsToday, maxCallsPerDay: this.cfg.broker.maxCallsPerDay, enabled: this.cfg.broker.enabled && fill },
      ...(bars.length ? {} : { error: kind === 'equity' && eqInfo && !eqInfo.files ? 'no bhavcopy archive on disk and no broker bars' : `no daily bars for ${sym} in ${from}..${to}` }),
    };
  }
}

/** a daily bar → the pseudo 1-minute bar the scanner's aggregate() turns into exactly that D bar (stamped 09:15 IST) */
const asSessionBar = (b) => ({ t: Date.parse(`${b[0]}T09:15:00+05:30`), o: b[1], h: b[2], l: b[3], c: b[4], v: isNum(b[5]) ? b[5] : null });

let _shared = null;
function shared(o) { if (!_shared) _shared = new DailyCandles(o || {}); return _shared; }

module.exports = { DailyCandles, shared, asSessionBar, INDEX_NAME, INDICES, DEFAULTS };
