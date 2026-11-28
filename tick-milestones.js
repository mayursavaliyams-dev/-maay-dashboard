'use strict';
/**
 * tick-milestones — SHADOW mode (docs/ALERT-2940-TIMING-RESEARCH-2026-11-26.md, step 3). Watches every option tick of
 * the Dhan feed (dhan-tick-feed shared() or the feed pool — same 'tick'(k, q) signature), keeps each contract's TICK
 * day-low from 09:15 IST and records the first tick at which the premium reached k × that low, once per level per day:
 *
 *   data/alerts-engine/tick-milestones-<day>.jsonl   {day, feedKey, key, level, tickAt, ltt, ltp, low, lowAt, partialDay}
 *
 * It SENDS NOTHING (owner: shadow first). The minute engine reads lookup() to fill an alert's eventAt, and
 * tools/alert-timeliness.js compares the two. partialDay = this process started watching after 09:15, so its low may
 * be higher than the true day low (a restart mid-session) — the record says so instead of pretending.
 *
 * Memory is bounded: at most maxKeys contracts per day (extra ones are counted in stats.dropped, not stored).
 */
const fs = require('fs');
const path = require('path');

const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 30;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const istDay = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10);
const IST = 5.5 * 3600e3, DAYMS = 86400e3;
const istMin = (ms) => Math.floor(((ms + IST) % DAYMS) / 60e3);          // hot path: integer math, no Date object
const dayNo = (ms) => Math.floor((ms + IST) / DAYMS);

/** feed key ('NSE_FNO:<id>' / 'BSE_FNO:<id>') → { key: 'SYM|CE|strike|expiry', sym, type, strike, expiry } from the Dhan master */
function masterIndex(dc = require('./dhan-contracts')) {
  const map = new Map();
  for (const sym of dc.symbols()) {
    for (const r of dc.contracts(sym)) {
      if (!r.securityId || !r.option_type || !isNum(r.strike_price)) continue;
      const seg = r.exchange === 'BSE' ? 'BSE_FNO' : 'NSE_FNO';
      map.set(`${seg}:${Number(r.securityId)}`, { key: `${sym}|${r.option_type}|${r.strike_price}|${r.expiry}`, sym, type: r.option_type, strike: r.strike_price, expiry: r.expiry });
    }
  }
  return map;
}

class TickMilestones {
  /**
   * @param {object} o
   * @param {string}   o.dir         where tick-milestones-<day>.jsonl goes
   * @param {Function} o.levels      () → multiples (e.g. [1.5, 2, 3, 5, 10]) — the milestone rule's own levels
   * @param {Function} [o.minLow]    () → smallest day low that counts (the rule's minLow)
   * @param {Function} o.contractOf  feedKey → contract | null (masterIndex(); tests inject)
   * @param {Function} [o.now]
   * @param {number}   [o.maxKeys]
   */
  constructor(o = {}) {
    this.dir = o.dir;
    this.levels = o.levels || (() => [2, 3, 5]);
    this.minLow = o.minLow || (() => 0);
    this.contractOf = o.contractOf || (() => null);
    this.now = o.now || Date.now;
    this.maxKeys = o.maxKeys || 40000;
    this.startedAt = this.now();
    this.day = null; this.dayNo = null; this.lv = []; this.st = new Map(); this.events = new Map();
    this.stats = { ticks: 0, used: 0, events: 0, unknown: 0, dropped: 0, writeErrors: 0, lastError: null, lastEventAt: null };
  }
  _reset(t) {
    const day = istDay(t);
    this.day = day; this.dayNo = dayNo(t); this.st = new Map(); this.events = new Map();
    this.lv = [...(this.levels() || [])].filter(isNum).sort((a, b) => a - b);     // the rule's levels, read once per day
    this.partial = istDay(this.startedAt) === day && istMin(this.startedAt) > OPEN_MIN;
  }
  file(day) { return path.join(this.dir, `tick-milestones-${day}.jsonl`); }

  onTick(k, q) {
    this.stats.ticks++;
    if (typeof k !== 'string' || k.indexOf('_FNO:') < 0 || !q) return null;
    const ltp = Number(q.last_price);
    if (!(ltp > 0)) return null;
    const t = isNum(q.at) ? q.at : this.now();
    const m = istMin(t);
    if (m < OPEN_MIN || m > CLOSE_MIN) return null;               // pre-open / after close: not the session's low
    if (dayNo(t) !== this.dayNo) this._reset(t);
    const day = this.day;
    let s = this.st.get(k);
    if (!s) {
      if (this.st.size >= this.maxKeys) { this.stats.dropped++; return null; }
      const c = this.contractOf(k);
      if (!c) { this.stats.unknown++; this.st.set(k, null); return null; }   // remembered: never looked up twice
      s = { c, low: ltp, lowAt: t, hit: new Set(), next: this.lv.length ? this.lv[0] : Infinity };
      this.st.set(k, s);
    }
    if (s === null) return null;
    this.stats.used++;
    if (ltp < s.low) { s.low = ltp; s.lowAt = t; return null; }
    if (!(s.low >= this.minLow())) return null;
    const mult = ltp / s.low;
    if (mult < s.next) return null;                                   // hot path: below the next unhit level
    let out = null;
    for (const lv of this.lv) {
      if (mult < lv || s.hit.has(lv)) continue;
      s.hit.add(lv);
      const ev = { day, feedKey: k, key: s.c.key, level: lv, tickAt: t, ltt: isNum(q.ltt) ? q.ltt : null, ltp, low: s.low, lowAt: s.lowAt, partialDay: !!this.partial };
      this.events.set(`${s.c.key}|${lv}`, ev);
      this.stats.events++; this.stats.lastEventAt = t;
      this._write(ev);
      out = ev;
    }
    s.next = this.lv.find((x) => !s.hit.has(x)) ?? Infinity;
    return out;
  }
  _write(ev) {
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(this.file(ev.day), JSON.stringify(ev) + '\n'); }
    catch (e) { this.stats.writeErrors++; this.stats.lastError = `write: ${e.message}`; }
  }
  /** the shadow event for one contract key + level (today, this process), or null */
  lookup(key, level) { return this.events.get(`${key}|${level}`) || null; }
  status() { return { day: this.day, partialDay: !!this.partial, contracts: this.st.size, ...this.stats }; }
}

/** today's (or any day's) shadow events from disk */
function readEvents(dir, day) {
  let text = '';
  try { text = fs.readFileSync(path.join(dir, `tick-milestones-${day}.jsonl`), 'utf8'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; return []; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let o = null; try { o = JSON.parse(line); } catch (e) { o = null; }   // a torn last line (crash mid-append) is skipped
    if (o && typeof o.key === 'string' && isNum(o.level) && isNum(o.tickAt)) out.push(o);
  }
  return out;
}

module.exports = { TickMilestones, masterIndex, readEvents, OPEN_MIN, CLOSE_MIN };
