'use strict';
/**
 * chart-kit/store — fast bars for the new chart (owner plan 29-11-2026, phase 0; docs/CHART-KIT-PLAN-2026-11-29.md).
 *
 * THE RULE: a chart load must not wait on Dhan.
 *   · a FINISHED day's 1-minute bars never change → asked from Dhan once, then kept on disk
 *     (data/chart-kit/1m/<SEG>_<ID>/<YYYY-MM-DD>.json.gz) and in memory. A restart does not re-ask.
 *   · TODAY's bars change → one shared read, kept in memory for todayTtlMs (15 s); requests in flight are shared.
 *   · a non-trading day (weekend, NSE holiday) is never asked.
 * Missing days are fetched in ONE ranged call (dhan-history cuts it into the windows Dhan accepts) and then
 * split per day. An empty past trading day is stored as empty (the contract did not trade) — a failed read is
 * never stored.
 * Answer shape is compact parallel arrays (t in SECONDS, IST-anchored buckets), not objects: ~40 % of the bytes.
 * Read only: no order code, no subscription change.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { writeFileAtomicSync } = require('../safe-write');

const IST = 5.5 * 3600e3;
const MIN = 60e3;
const OPEN_MIN = 9 * 60 + 15;                 // NSE session anchor for buckets
const TFS = Object.freeze([1, 2, 3, 5, 10, 15, 25, 30, 45, 60, 75, 125]);
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOfDay = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const dayStartMs = (day) => Date.parse(day + 'T00:00:00+05:30');
const plusDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const num = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

/** 1-minute rows → tf bars, bucketed from 09:15 IST. rows: [{ts(ms), open, high, low, close, volume, oi?}] sorted. */
function aggregate(rows, tf) {
  const out = [];
  let cur = null, key = null;
  for (const r of rows) {
    const o = num(r.open), h = num(r.high), l = num(r.low), c = num(r.close);
    if (o === null || h === null || l === null || c === null || !Number.isFinite(r.ts)) continue;
    const day = istDay(r.ts), m = minOfDay(r.ts);
    const b = Math.floor((m - OPEN_MIN) / tf);
    const k = day + '|' + b;
    if (k !== key) {
      if (cur) out.push(cur);
      key = k;
      const startMin = OPEN_MIN + b * tf;
      cur = { t: Math.round((dayStartMs(day) + startMin * MIN) / 1000), o, h, l, c, v: num(r.volume), oi: num(r.oi) };
    } else {
      if (h > cur.h) cur.h = h;
      if (l < cur.l) cur.l = l;
      cur.c = c;
      const v = num(r.volume); if (v !== null) cur.v = (cur.v || 0) + v;
      const oi = num(r.oi); if (oi !== null) cur.oi = oi;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** bars → compact parallel arrays */
function compact(bars) {
  const r2 = (x) => (x === null ? null : Math.round(x * 100) / 100);
  const hasV = bars.some((b) => b.v !== null), hasOi = bars.some((b) => b.oi !== null), hasK = bars.some((b) => b.strike != null);
  const out = { t: [], o: [], h: [], l: [], c: [] };
  if (hasV) out.v = []; if (hasOi) out.oi = []; if (hasK) out.strike = [];
  for (const b of bars) {
    out.t.push(b.t); out.o.push(r2(b.o)); out.h.push(r2(b.h)); out.l.push(r2(b.l)); out.c.push(r2(b.c));
    if (hasV) out.v.push(b.v === null ? null : Math.round(b.v));
    if (hasOi) out.oi.push(b.oi);
    if (hasK) out.strike.push(b.strike ?? null);
  }
  return out;
}

class BarStore {
  /**
   * @param {object} o
   * @param {object} o.hist        dhan-history instance (intraday(target,{interval,from,to}))
   * @param {string} o.dir         disk cache root
   * @param {function} [o.now]
   * @param {function} [o.isTradingDay]  (day) => boolean
   */
  constructor({ hist, dir, now = Date.now, isTradingDay = null, todayTtlMs = 15000, memDays = 4000, maxLookbackDays = 400, local = null } = {}) {
    this.hist = hist; this.dir = dir; this.now = now; this.todayTtlMs = todayTtlMs;
    /* local(target, day) → rows | null: 1-min bars the bot already holds from its backtests (chart-kit/local.js).
       Consulted before Dhan, so a held day costs no broker call. */
    this.local = local;
    this.isTradingDay = isTradingDay || ((d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; });
    this.mem = new Map();          // key|day -> rows (past days, LRU by re-insert)
    this.memDays = memDays;
    this.today = new Map();        // key -> { at, day, rows }
    this.inflight = new Map();
    this.maxLookbackDays = maxLookbackDays;
    this.stats = { requests: 0, memHits: 0, diskHits: 0, fetchedDays: 0, fetchCalls: 0, todayReads: 0, todayHits: 0, errors: 0, lastError: null };
  }
  keyOf(target) { return `${String(target.segment).toUpperCase()}_${Number(target.securityId)}`; }
  _file(key, day) { return this.dir ? path.join(this.dir, key, day + '.json.gz') : null; }
  _remember(k, rows) { this.mem.delete(k); this.mem.set(k, rows); if (this.mem.size > this.memDays) this.mem.delete(this.mem.keys().next().value); }

  _readDisk(key, day) {
    const f = this._file(key, day); if (!f) return null;
    try {
      const text = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8');
      const j = JSON.parse(text); /* validated on the next line: day + rows shape */
      if (!j || j.day !== day || !Array.isArray(j.rows)) return null;
      return j.rows.map((a) => ({ ts: a[0], open: a[1], high: a[2], low: a[3], close: a[4], volume: a[5], oi: a[6] === undefined ? null : a[6] }));
    } catch (e) { if (e.code !== 'ENOENT') { this.stats.errors++; this.stats.lastError = 'disk read ' + e.message; } return null; }
  }
  _writeDisk(key, day, rows) {
    const f = this._file(key, day); if (!f) return;
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      const body = { day, savedAt: new Date(this.now()).toISOString(), rows: rows.map((r) => [r.ts, r.open, r.high, r.low, r.close, r.volume ?? null, r.oi ?? null]) };
      writeFileAtomicSync(f, zlib.gzipSync(JSON.stringify(body)));
    } catch (e) { this.stats.errors++; this.stats.lastError = 'disk write ' + e.message; }
  }

  /** the trading days that end at `endDay` (inclusive), newest first, `count` of them */
  tradingDaysBack(endDay, count) {
    const out = []; let d = endDay, guard = 0;
    while (out.length < count && guard++ < this.maxLookbackDays) { if (this.isTradingDay(d)) out.push(d); d = plusDays(d, -1); }
    return out;
  }

  async _fetch(target, from, to) {
    this.stats.fetchCalls++;
    const rows = await this.hist.intraday(target, { interval: '1', from, to });
    return Array.isArray(rows) ? rows.filter((r) => r && Number.isFinite(r.ts)).sort((a, b) => a.ts - b.ts) : [];
  }

  /** 1-minute rows for the given days (any order). Past days: memory → disk → one ranged fetch. Today: short TTL. */
  async minutes(target, days) {
    const key = this.keyOf(target), today = istDay(this.now());
    const out = new Map(), missing = [];
    for (const d of days) {
      if (d === today) continue;
      const mk = key + '|' + d;
      if (this.mem.has(mk)) { this.stats.memHits++; out.set(d, this.mem.get(mk)); continue; }
      const disk = this._readDisk(key, d);
      if (disk) { this.stats.diskHits++; this._remember(mk, disk); out.set(d, disk); continue; }
      let held = null;
      if (this.local) { try { held = this.local(target, d); } catch (_) { held = null; } }
      if (held && held.length) { this.stats.localHits = (this.stats.localHits || 0) + 1; this._remember(mk, held); out.set(d, held); continue; }
      missing.push(d);
    }
    if (missing.length) {
      missing.sort();
      const fk = key + '|' + missing[0] + '|' + missing[missing.length - 1];
      let p = this.inflight.get(fk);
      if (!p) { p = this._fetch(target, missing[0], missing[missing.length - 1]); this.inflight.set(fk, p); p.finally(() => this.inflight.delete(fk)).catch(() => {}); }
      const rows = await p;
      const by = new Map(missing.map((d) => [d, []]));
      for (const r of rows) { const d = istDay(r.ts); if (by.has(d)) by.get(d).push(r); }
      for (const [d, rs] of by) {
        this.stats.fetchedDays++;
        this._remember(key + '|' + d, rs); this._writeDisk(key, d, rs); out.set(d, rs);
      }
    }
    if (days.includes(today) && this.isTradingDay(today)) out.set(today, await this.todayRows(target));
    return out;
  }

  async todayRows(target) {
    const key = this.keyOf(target), today = istDay(this.now());
    const hit = this.today.get(key);
    if (hit && hit.day === today && this.now() - hit.at < this.todayTtlMs) { this.stats.todayHits++; return hit.rows; }
    const fk = key + '|today';
    let p = this.inflight.get(fk);
    if (!p) {
      this.stats.todayReads++;
      p = this._fetch(target, today, today).then((rows) => { this.today.set(key, { at: this.now(), day: today, rows }); return rows; });
      this.inflight.set(fk, p); p.finally(() => this.inflight.delete(fk)).catch(() => {});
    }
    return p;
  }

  /**
   * Bars for a chart. `to` (seconds, exclusive) pages backwards for older history; `limit` bars max.
   * → { bars, more, days, oldestDay }
   */
  async bars(target, tf, { to = null, limit = 1500 } = {}) {
    this.stats.requests++;
    if (!TFS.includes(tf)) throw Object.assign(new Error('tf must be one of ' + TFS.join(',')), { code: 'BAD_TF' });
    limit = Math.max(10, Math.min(5000, Math.floor(limit) || 1500));
    const endDay = to ? istDay(to * 1000 - 1) : istDay(this.now());
    const needDays = Math.min(this.maxLookbackDays, Math.ceil(limit * tf / 375) + 1);
    const days = this.tradingDaysBack(endDay, needDays);
    const map = await this.minutes(target, days);
    const rows = [];
    for (const d of days.slice().reverse()) for (const r of (map.get(d) || [])) rows.push(r);
    let bars = aggregate(rows, tf);
    if (to) bars = bars.filter((b) => b.t < to);
    const more = bars.length > limit || days.length === needDays;
    if (bars.length > limit) bars = bars.slice(bars.length - limit);
    let lastMinT = null;
    for (let i = rows.length - 1; i >= 0; i--) { const t = Math.round(rows[i].ts / 1000); if (!to || t < to) { lastMinT = t; break; } }
    return { bars, more, days: days.length, oldestDay: days[days.length - 1] || null, lastMinT };
  }
}

/** bars of a ROLLING nearest-month ATM±k option series held from the backtests (no Dhan call ever).
    rows carry .strike per minute; each bar reports the strike of its last minute. */
function rollingBars(local, sym, type, offset, tf, { to = null, limit = 1500, today = null } = {}) {
  if (!TFS.includes(tf)) throw Object.assign(new Error('tf must be one of ' + TFS.join(',')), { code: 'BAD_TF' });
  limit = Math.max(10, Math.min(5000, Math.floor(limit) || 1500));
  const endDay = to ? istDay(to * 1000 - 1) : (today || istDay(Date.now()));
  const all = local.rollingDays(sym, type, offset).filter((d) => d <= endDay);
  const need = Math.ceil(limit * tf / 375) + 1;
  const days = all.slice(-need);
  const rows = [];
  for (const d of days) for (const r of (local.rollingDay(sym, type, offset, d) || [])) rows.push(r);
  let bars = aggregate(rows, tf);
  /* strike of each bar = strike of the last minute inside it */
  const strikeAt = new Map(); for (const r of rows) if (r.strike !== undefined) strikeAt.set(r.ts, r.strike);
  const lastStrike = []; { let i = 0; for (const b of bars) { let s = null; while (i < rows.length && Math.round(rows[i].ts / 1000) < b.t + tf * 60) { if (rows[i].strike !== undefined) s = rows[i].strike; i++; } lastStrike.push(s); } }
  bars = bars.map((b, i) => ({ ...b, strike: lastStrike[i] }));
  if (to) bars = bars.filter((b) => b.t < to);
  const more = bars.length > limit || all.length > days.length;
  if (bars.length > limit) bars = bars.slice(bars.length - limit);
  return { bars, more, days: days.length, oldestDay: days[0] || null, heldDays: all.length };
}

module.exports = { rollingBars, BarStore, aggregate, compact, TFS, istDay, minOfDay, OPEN_MIN };
