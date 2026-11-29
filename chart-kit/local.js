'use strict';
/**
 * chart-kit/local — 1-minute bars the bot ALREADY holds from its backtests, so a chart does not ask Dhan for them
 * (owner 29-11-2026: "backtesting માંથી data લઈને stock સાથે connect કરો").
 *
 * Sources (read only, never written here):
 *   A. bt-data/stock-paper-1m-20261020/cache/<SYM>/<YYYY>/
 *        <SYM>_EQ_<from>_<to>.json.gz                     stock 1-min, 14-day windows   {status:'DATA', t[s],o,h,l,c,v}
 *        <SYM>_<CE|PE>_ATM<±k>_<day>_<day>.json.gz         ROLLING nearest-month ATM±k option 1-min (Dhan rollingoption):
 *                                                          the strike follows spot minute by minute (strike[] per bar)
 *   B. bt-data/one-side-1m/<SYM>__<from>__<to>.json.gz     stock 1-min {kind:'OFFICIAL_1M', rows:[[ms,o,h,l,c,v]]}
 * A file that does not say DATA / OFFICIAL_1M, or whose arrays disagree in length, is ignored (never half-read).
 * Both stores are filled by other tools (the 10-20 backfill keeps running); the index is rebuilt every 10 minutes.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const IST = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const RE_EQ = /^([A-Z0-9&-]+)_EQ_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.json\.gz$/;
const RE_OPT = /^([A-Z0-9&-]+)_(CE|PE)_ATM([+-]\d)?_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.json\.gz$/;
const RE_OS = /^([A-Z0-9&-]+)__(\d{4}-\d{2}-\d{2})__(\d{4}-\d{2}-\d{2})\.json\.gz$/;

class LocalBars {
  constructor({ root = path.join(__dirname, '..', 'bt-data'), now = Date.now, reindexMs = 10 * 60e3, maxFiles = 64 } = {}) {
    this.backfill = path.join(root, 'stock-paper-1m-20261020', 'cache');
    this.oneSide = path.join(root, 'one-side-1m');
    this.now = now; this.reindexMs = reindexMs;
    this.idx = null; this.idxAt = 0;
    this.files = new Map(); this.maxFiles = maxFiles;      // parsed file LRU
    this.stats = { eqDays: 0, optDays: 0, misses: 0, badFiles: 0, indexMs: null, symbols: 0 };
  }
  /** sym → { eq:[{from,to,file,src}], opt: Map('CE:0' → Map(day → file)) } — from directory NAMES only.
      Built ASYNC in the background (218 symbols × ~1,300 files took 3.7 s synchronously on 29-11, which would freeze
      the server), refreshed every reindexMs. Until the first build ends, nothing is "held" and the store falls
      through to its disk cache / Dhan. */
  index() {
    if ((!this.idx || this.now() - this.idxAt >= this.reindexMs) && !this._building) {
      this._building = this.build().catch((e) => { this.stats.lastError = String(e && e.message || e).slice(0, 160); }).finally(() => { this._building = null; });
    }
    return this.idx || new Map();
  }
  async build() {
    const fsp = fs.promises, t0 = Date.now(), idx = new Map();
    const get = (s) => { if (!idx.has(s)) idx.set(s, { eq: [], opt: new Map() }); return idx.get(s); };
    const ls = async (p) => { try { return await fsp.readdir(p); } catch (_) { return []; } };
    for (const s of await ls(this.backfill)) {
      for (const y of await ls(path.join(this.backfill, s))) {
        for (const n of await ls(path.join(this.backfill, s, y))) {
          let m = RE_EQ.exec(n);
          if (m) { get(m[1]).eq.push({ from: m[2], to: m[3], file: path.join(this.backfill, s, y, n), src: 'backfill' }); continue; }
          m = RE_OPT.exec(n);
          if (m && m[4] === m[5]) {
            const k = m[2] + ':' + Number(m[3] || 0), e = get(m[1]);
            if (!e.opt.has(k)) e.opt.set(k, new Map());
            e.opt.get(k).set(m[4], path.join(this.backfill, s, y, n));
          }
        }
      }
    }
    for (const n of await ls(this.oneSide)) { const m = RE_OS.exec(n); if (m) get(m[1]).eq.push({ from: m[2], to: m[3], file: path.join(this.oneSide, n), src: 'one-side' }); }
    this.idx = idx; this.idxAt = this.now(); this.stats.indexMs = Date.now() - t0; this.stats.symbols = idx.size;
    return idx;
  }
  /** wait for the first index (tests, tools) */
  async ready() { this.index(); if (this._building) await this._building; return this.idx; }
  _parse(file) {
    if (this.files.has(file)) { const v = this.files.get(file); this.files.delete(file); this.files.set(file, v); return v; }
    let rows = null;
    try {
      const text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
      const j = JSON.parse(text); /* validated below: OFFICIAL_1M rows or DATA t/o/h/l/c shape, else badFiles++ */
      if (j && j.kind === 'OFFICIAL_1M' && Array.isArray(j.rows)) {
        rows = j.rows.filter((r) => Array.isArray(r) && r.length >= 5).map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] ?? null, oi: null }));
      } else if (j && j.status === 'DATA' && Number(j.interval) === 1 && Array.isArray(j.t)
        && ['o', 'h', 'l', 'c'].every((k) => Array.isArray(j[k]) && j[k].length === j.t.length)) {
        const mul = j.timestampUnit === 'seconds' ? 1000 : 1;
        rows = j.t.map((t, i) => ({ ts: t * mul, open: j.o[i], high: j.h[i], low: j.l[i], close: j.c[i],
          volume: Array.isArray(j.v) ? j.v[i] : null, oi: Array.isArray(j.oi) ? j.oi[i] : null,
          strike: Array.isArray(j.strike) ? j.strike[i] : undefined, iv: Array.isArray(j.iv) ? j.iv[i] : undefined }));
      } else this.stats.badFiles++;
    } catch (_) { this.stats.badFiles++; rows = null; }
    this.files.set(file, rows); if (this.files.size > this.maxFiles) this.files.delete(this.files.keys().next().value);
    return rows;
  }
  /** stock 1-min rows of one past day, or null when no held file covers it */
  stockDay(sym, day) {
    const e = this.index().get(String(sym).toUpperCase());
    if (!e) { this.stats.misses++; return null; }
    // backfill first (full Dhan windows), then one-side
    for (const w of e.eq.slice().sort((a, b) => (a.src === b.src ? 0 : a.src === 'backfill' ? -1 : 1))) {
      if (day < w.from || day > w.to) continue;
      const rows = this._parse(w.file); if (!rows) continue;
      const out = rows.filter((r) => istDay(r.ts) === day);
      if (out.length) { this.stats.eqDays++; return out; }
    }
    this.stats.misses++; return null;
  }
  /** rolling ATM±k option rows of one day (strike changes with spot) — or null */
  rollingDay(sym, type, offset, day) {
    const e = this.index().get(String(sym).toUpperCase());
    const m = e && e.opt.get(String(type).toUpperCase() + ':' + Number(offset || 0));
    const f = m && m.get(day);
    if (!f) return null;
    const rows = this._parse(f); if (!rows) return null;
    this.stats.optDays++;
    return rows.filter((r) => istDay(r.ts) === day);
  }
  /** the days held for a rolling series, sorted */
  rollingDays(sym, type, offset) {
    const e = this.index().get(String(sym).toUpperCase());
    const m = e && e.opt.get(String(type).toUpperCase() + ':' + Number(offset || 0));
    return m ? [...m.keys()].sort() : [];
  }
  coverage(sym) {
    const e = this.index().get(String(sym).toUpperCase());
    if (!e) return null;
    const eq = e.eq.map((w) => [w.from, w.to]).sort((a, b) => a[0].localeCompare(b[0]));
    const ce = this.rollingDays(sym, 'CE', 0);
    return { stock: eq.length ? { from: eq[0][0], to: eq[eq.length - 1][1], files: eq.length } : null,
      rollingAtm: ce.length ? { from: ce[0], to: ce[ce.length - 1], days: ce.length } : null };
  }
}

module.exports = { LocalBars, RE_EQ, RE_OPT, RE_OS };
