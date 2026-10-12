'use strict';
/**
 * ema-scanner/candles — 1-minute bars in, 3/5/15-minute bars out, anchored to 09:15 IST.
 *
 * WHY NOT candlestick-patterns.aggregate()
 *
 *   That function is reused in spirit and its session rule is kept (09:15 anchor,
 *   session-only, a bar with a non-positive price is dropped). Two things differ, and
 *   both matter for a scanner that fires on a closed bar:
 *
 *   1. Its bar `t` is the timestamp of the FIRST 1-min candle that happened to arrive
 *      in the slot. If 09:15 is missing, the 09:15 bar is stamped 09:16. Here `t` is
 *      always the slot start, so "is this bar closed?" is one comparison with a fixed
 *      end time, and two builds of the same slot always carry the same key.
 *   2. It turns a missing volume into 0 (`+(v || 0)`). Here a missing volume stays
 *      null and a bar containing one has volume null — null is not 0 (repo rule).
 *
 * CLOSED MEANS CLOSED
 *
 *   A bar is closed when the clock has passed its END plus `candles.finalizeLagSec`.
 *   Nothing downstream may read a bar that is not closed; `closedBars()` is the only
 *   door. Whether the bar is FULL (all its 1-min candles present) is reported
 *   separately as `n` and `full`, because a bar can be closed and still short — the
 *   equity tail after 15:15 is the permanent example (see dhan-history.js header).
 *
 * LIVE BUILDING (decision D1: hybrid)
 *
 *   `CandleBuilder` keeps one symbol's 1-min bars. REST 1-min bars (`upsert1m`) are
 *   authoritative and replace whatever was there. Quotes (`onTick`) build the
 *   forming minute in between polls so the page is not a minute behind; a tick never
 *   overwrites a REST bar. Volume from ticks is the difference of the day's
 *   cumulative volume; when the minute's starting cumulative is unknown the minute's
 *   volume is null, not a guess.
 */

const MIN_MS = 60e3;
const DAY_MIN = 1440;

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** IST minute-of-day and IST day string for an epoch-ms timestamp.
    Hot path (every bar, every tick): the day string is cached per day number, because
    formatting a Date was measured at 90% of a simulated session's CPU. */
const _dayStr = new Map();
function istParts(ms, cfg) {
  const local = ms + cfg._derived.tzOffsetMs;
  const dayNo = Math.floor(local / 86400e3);
  let day = _dayStr.get(dayNo);
  if (day === undefined) {
    day = new Date(dayNo * 86400e3).toISOString().slice(0, 10);
    if (_dayStr.size > 5000) _dayStr.clear();
    _dayStr.set(dayNo, day);
  }
  return { minOfDay: Math.floor((local - dayNo * 86400e3) / MIN_MS), day };
}

/** Epoch ms of `day` (IST 'YYYY-MM-DD') at IST minute-of-day `m`. */
const _dayMs = new Map();
function istMs(day, m, cfg) {
  let d = _dayMs.get(day);
  if (d === undefined) { d = Date.parse(day + 'T00:00:00Z'); if (_dayMs.size > 5000) _dayMs.clear(); _dayMs.set(day, d); }
  return d + m * MIN_MS - cfg._derived.tzOffsetMs;
}

/**
 * Dhan rows (dhan-history `_rows` shape: { ts, open, high, low, close, volume }) →
 * 1-min bars { t, o, h, l, c, v }. A row with any missing or non-positive price is
 * dropped and counted; a missing volume stays null.
 */
function fromDhanRows(rows) {
  const bars = [];
  let dropped = 0;
  for (const r of rows || []) {
    const t = num(r && r.ts);
    const o = num(r && r.open), h = num(r && r.high), l = num(r && r.low), c = num(r && r.close);
    if (t === null || !(o > 0 && h > 0 && l > 0 && c > 0)) { dropped++; continue; }
    bars.push({ t: Math.floor(t / MIN_MS) * MIN_MS, o, h, l, c, v: num(r.volume) });
  }
  return { bars: sortDedupe(bars), dropped };
}

/** Sort by t and keep the LAST occurrence of a duplicated minute (a revision wins). */
function sortDedupe(bars) {
  const m = new Map();
  for (const b of bars) m.set(b.t, b);
  return [...m.values()].sort((a, b) => a.t - b.t);
}

/**
 * 1-min bars → `tf`-minute bars anchored to the session open.
 * Returns [{ t, tf, day, o, h, l, c, v, n, full }], oldest first.
 *   t     slot START (epoch ms), never the first tick's time
 *   n     number of 1-min bars that made it
 *   full  n === tf
 *   v     sum of volumes, or null if any constituent volume is null
 */
function aggregate(bars1m, tf, cfg) {
  if (!Number.isInteger(tf) || tf <= 0) throw new Error(`aggregate: bad timeframe ${tf}`);
  const { openMin, closeMin } = cfg._derived;
  const out = [];
  let cur = null, prevSlot = null, prevDay = null;
  for (const b of sortDedupe(bars1m || [])) {
    const { minOfDay, day } = istParts(b.t, cfg);
    if (minOfDay < openMin || minOfDay >= closeMin) continue;
    const slot = Math.floor((minOfDay - openMin) / tf);
    const t = istMs(day, openMin + slot * tf, cfg);
    if (!cur || cur.t !== t) {
      /* gapBefore (docs/199 X7): the previous slot of the SAME day has no minute at all, or
         the day's first bar is not the 09:15 slot. The EMA would step straight across the
         hole; the live loop answers WAIT "DATA GAP" for such a bar instead of deciding. */
      const gapBefore = prevDay === day ? slot !== prevSlot + 1 : slot !== 0;
      cur = { t, tf, day, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, n: 1, full: false, sampled: b.src === 'tick' ? 1 : 0, gapBefore };
      out.push(cur);
      prevSlot = slot; prevDay = day;
    } else {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
      cur.v = cur.v === null || b.v === null ? null : cur.v + b.v;
      cur.n++;
      if (b.src === 'tick') cur.sampled++;
    }
  }
  for (const bar of out) bar.full = bar.n === tf;
  return out;
}

/** End of a bar (epoch ms). */
const barEnd = (bar) => bar.t + bar.tf * MIN_MS;

/** A bar is closed once the clock is past its end plus the finalize lag. */
function isClosed(bar, nowMs, cfg) {
  return nowMs >= barEnd(bar) + cfg.candles.finalizeLagSec * 1000;
}

/** Only the closed bars. The single door every signal must pass through. */
function closedBars(bars, nowMs, cfg) {
  const out = [];
  for (const b of bars) { if (isClosed(b, nowMs, cfg)) out.push(b); else break; }
  return out;
}

/**
 * T77 (2026-10-12): "is the `tf`-minute slot starting at `barT` FINAL?" for a reader OUTSIDE the scanner
 * (ema-cross). Not a second implementation: the same closed + finalize-lag door (`build` → closedBars)
 * and the same `finality()` the scanner's own decision path uses, on the scanner's own builder.
 *   { state: 'FINAL', bar, gap, reason, detail, bars }  bars = closed bars up to AND including the slot,
 *                                                       oldest first (the EMA history as of its close)
 *   { state: 'NO_TRADE', bars }   the source has served a later minute of that day and the slot has none
 *   { state: 'WAIT', reason, detail }   not closed (end + lag), not final, or no exchange minute yet
 */
function finalAt(builder, tf, barT, nowMs) {
  if (!builder || typeof builder.build !== 'function') return { state: 'WAIT', reason: 'NO FINAL SOURCE', detail: 'no exchange 1-minute builder for this symbol' };
  const end = barT + tf * MIN_MS;
  if (!(nowMs >= end + builder.cfg.candles.finalizeLagSec * 1000)) return { state: 'WAIT', reason: 'CANDLE NOT FINAL', detail: `the bar ends at ${new Date(end).toISOString()} + ${builder.cfg.candles.finalizeLagSec} s finalize lag` };
  const bars = builder.build(tf, nowMs);
  let i = bars.length - 1;
  while (i >= 0 && bars[i].t > barT) i--;
  const upTo = bars.slice(0, i + 1);
  if (i < 0 || bars[i].t !== barT) {
    const lr = builder.lastRestMinute(istParts(barT, builder.cfg).day);
    if (lr !== null && lr >= end) return { state: 'NO_TRADE', bars: upTo };
    return { state: 'WAIT', reason: lr === null ? 'STALE DATA' : 'CANDLE NOT FINAL', detail: lr === null ? 'no exchange (REST) minute for this day yet' : 'no exchange minute served for this slot yet' };
  }
  const fin = builder.finality(bars[i]);
  if (!fin.final) return { state: 'WAIT', reason: fin.reason, detail: fin.detail };
  return { state: 'FINAL', bar: bars[i], gap: fin.gap, reason: fin.reason, detail: fin.detail || null, bars: upTo };
}

/**
 * Opening range from 1-min bars — information only.
 * Returns { day, high, low, n, expected, complete } or null when no bar is in the window.
 */
function orb(bars1m, day, cfg) {
  const { orbStartMin, orbEndMin } = cfg._derived;
  let high = null, low = null, n = 0;
  for (const b of bars1m || []) {
    const p = istParts(b.t, cfg);
    if (p.day !== day || p.minOfDay < orbStartMin || p.minOfDay >= orbEndMin) continue;
    high = high === null ? b.h : Math.max(high, b.h);
    low = low === null ? b.l : Math.min(low, b.l);
    n++;
  }
  const expected = orbEndMin - orbStartMin;
  return n ? { day, high, low, n, expected, complete: n === expected, window: `${cfg.orb.startHHMM}-${cfg.orb.endHHMM}` } : null;
}

/**
 * How much history each timeframe needs before its indicators may be shown.
 * `kind` 'equity' uses Dhan's truncated equity day (ends 15:15); 'index' the full one.
 */
function warmupPlan(cfg, kind = 'equity') {
  const { openMin, closeMin, equityEndMin } = cfg._derived;
  const dayLen = (kind === 'equity' ? equityEndMin : closeMin) - openMin;
  const plan = {};
  const tfs = [...new Set([...cfg.timeframes.signalMin, cfg.timeframes.trendMin])].sort((a, b) => a - b);
  for (const tf of tfs) {
    const perDay = Math.floor(dayLen / tf);
    const tradingDays = Math.ceil(cfg.warmup.minBars / perDay);
    plan[tf] = { barsPerDay: perDay, tradingDays, calendarDays: Math.ceil(tradingDays * cfg.warmup.calendarDaysPerTradingDay) };
  }
  const longest = Math.max(...Object.values(plan).map((p) => p.calendarDays));
  return { kind, perTf: plan, intradayCalendarDays: longest,
    dailyCalendarDays: Math.ceil(cfg.warmup.dailyBars * cfg.warmup.calendarDaysPerTradingDay) };
}

/** The timeframes a builder keeps an archive for: every signal and trend timeframe. */
function archiveTfs(cfg) {
  return [...new Set([...cfg.timeframes.signalMin, cfg.timeframes.trendMin])].sort((a, b) => a - b);
}

/**
 * One symbol's live 1-min store. Bounded: never holds more than
 * `candles.maxBars1mPerSymbol` 1-min bars, nor more than `candles.maxBarsPerTf` archived
 * bars per timeframe.
 */
class CandleBuilder {
  constructor(cfg, symbol = '') {
    this.cfg = cfg;
    this.symbol = symbol;
    this._bars = new Map();          // t → bar
    this._cum = null;                // { day, value, minute } last cumulative day volume seen
    this._minuteStartCum = new Map(); // minute t → cumulative volume at its first tick (or null)
    /* Closed higher-timeframe bars of days whose 1-min bars were trimmed. The 15-min
       warmup needs ~9 equity days; keeping 9 days of 1-min bars for 210 symbols is
       ~680k objects for no benefit, so whole past days are folded into their
       3/5/15 bars and only those are kept (capped at candles.maxBarsPerTf each). */
    this._archive = new Map();
    for (const tf of archiveTfs(cfg)) this._archive.set(tf, []);
    this.stats = { rest: 0, ticks: 0, tickIgnored: 0, dropped: 0 };
    this._frozenThrough = -Infinity;  // minutes before this are frozen (their bar was decided)
    this._lastRest = new Map();       // IST day → start of the newest REST minute
    this._lateSeen = new Set();       // LATE_TICK reported once per distinct revision
    this._lastTickTs = null;          // out-of-order guard for quotes
    this.onLate = null;               // (event) => void — set by the live loop (late-ticks log)
  }

  /**
   * Authoritative REST 1-min bar (or several). Replaces a tick-built bar for the same minute.
   *
   * { settledBy }: the time the read was made. A minute is accepted as REST only when it had
   *   ENDED at least candles.finalizeLagSec before that read — a minute the vendor serves while
   *   it is still forming is skipped (it stays a quote sample until a later read).
   * FROZEN minutes (docs/199 fix round 1, step 2): once a bar has been DECIDED, its minutes are
   *   frozen (freezeThrough). A later read that brings a different value for a frozen minute is
   *   NOT applied; it is reported once through `onLate` (LATE_TICK) — never silently rewritten.
   */
  upsert1m(rows, { settledBy = null } = {}) {
    const { bars, dropped } = fromDhanRows(Array.isArray(rows) ? rows : [rows]);
    this.stats.dropped += dropped;
    const lagMs = this.cfg.candles.finalizeLagSec * 1000;
    for (const b of bars) {
      if (settledBy !== null && b.t + MIN_MS + lagMs > settledBy) { this.stats.unsettled = (this.stats.unsettled || 0) + 1; continue; }
      if (b.t < this._frozenThrough) {
        const old = this._bars.get(b.t);
        const same = old && old.src === 'rest' && old.o === b.o && old.h === b.h && old.l === b.l && old.c === b.c && old.v === b.v;
        if (same) continue;
        const key = `${b.t}|${b.o}|${b.h}|${b.l}|${b.c}|${b.v}`;
        if (!this._lateSeen.has(key)) {
          this._lateSeen.add(key);
          this.stats.lateRefused = (this.stats.lateRefused || 0) + 1;
          if (this.onLate) { try { this.onLate({ kind: 'REST_REVISION', minute: b.t, old: old ? { o: old.o, h: old.h, l: old.l, c: old.c, v: old.v, src: old.src } : null, new: { o: b.o, h: b.h, l: b.l, c: b.c, v: b.v } }); } catch (_) { /* a logger never stops the builder */ } }
        }
        continue;
      }
      this._bars.set(b.t, { ...b, src: 'rest' }); this.stats.rest++;
      const d = istParts(b.t, this.cfg).day;
      if (!(this._lastRest.get(d) >= b.t)) this._lastRest.set(d, b.t);
    }
    this._ver = (this._ver || 0) + 1;
    this._trim();
  }

  /** Freeze every minute before `ms` (a decided bar's end). Frozen minutes never change again. */
  freezeThrough(ms) { if (ms > this._frozenThrough) this._frozenThrough = ms; }
  frozenThrough() { return this._frozenThrough; }

  /** Start (ms) of the newest REST minute of IST `day`, or null. */
  lastRestMinute(day) { return this._lastRest.has(day) ? this._lastRest.get(day) : null; }

  /**
   * Is a built bar FINAL (docs/199 fix round 1, step 2)?
   *   final  every one of its tf minutes is a REST minute (no quote sample)        → decide it
   *   gap    the source has served a LATER minute of that day but this bar has
   *          fewer than tf minutes, or the slot before it is empty                  → decided as WAIT "DATA GAP"
   *   else   not final: a minute is still a quote sample, or not served yet         → WAIT "CANDLE NOT FINAL", retry
   * Bars from the archive (whole past days) were folded from REST minutes only: final.
   */
  finality(bar) {
    if (bar.sampled > 0) return { final: false, gap: false, reason: 'CANDLE NOT FINAL', detail: `${bar.sampled} of ${bar.n} minutes are quote samples (REST not served yet)` };
    const end = bar.t + bar.tf * MIN_MS;
    const lastRest = this.lastRestMinute(bar.day);
    if (bar.n === bar.tf) {
      if (bar.gapBefore && !(lastRest !== null && lastRest + MIN_MS >= end)) return { final: false, gap: false, reason: 'CANDLE NOT FINAL', detail: 'the previous slot has no minute yet' };
      return bar.gapBefore ? { final: true, gap: true, reason: 'DATA GAP', detail: 'the previous slot of this day has no minute (no trade, or not served)' } : { final: true, gap: false, reason: null };
    }
    if (lastRest === null) return { final: false, gap: false, reason: 'STALE DATA', detail: 'no exchange (REST) minute for this day yet' };
    if (lastRest + MIN_MS > end) return { final: true, gap: true, reason: 'DATA GAP', detail: `${bar.n} of ${bar.tf} minutes served and the source has moved past the bar` };
    return { final: false, gap: false, reason: 'CANDLE NOT FINAL', detail: `${bar.n} of ${bar.tf} minutes served` };
  }

  /** Drop every quote-SAMPLED minute that starts before `ms` (they never enter EMA history). */
  purgeSamples(ms) {
    let k = 0;
    for (const [t, b] of this._bars) if (t < ms && b.src === 'tick') { this._bars.delete(t); this._minuteStartCum.delete(t); k++; }
    if (k) this._ver = (this._ver || 0) + 1;
    return k;
  }

  /**
   * One quote: { ts (ms), ltp, dayVolume (cumulative for the day, may be null) }.
   * Builds the forming minute. Ignored for a minute that already has a REST bar.
   */
  onTick({ ts, ltp, dayVolume = null }) {
    const price = num(ltp), t0 = num(ts);
    if (t0 === null || !(price > 0)) { this.stats.tickIgnored++; return; }
    const t = Math.floor(t0 / MIN_MS) * MIN_MS;
    const { day, minOfDay } = istParts(t, this.cfg);
    if (minOfDay < this.cfg._derived.openMin || minOfDay >= this.cfg._derived.closeMin) { this.stats.tickIgnored++; return; }
    const cum = num(dayVolume);
    const prev = this._cum && this._cum.day === day ? this._cum : null;

    if (!this._minuteStartCum.has(t)) {
      /* The minute's starting cumulative is the last cumulative seen BEFORE it, on
         the same day. Without one, this minute's volume cannot be known. */
      this._minuteStartCum.set(t, prev && prev.minute < t ? prev.value : null);
    }
    this._cum = cum === null ? this._cum : { day, value: cum, minute: t };

    /* LATE / OUT-OF-ORDER (docs/199 X9): a quote older than the newest one already applied, or
       one for a minute that is FROZEN (its bar was decided), never changes a bar; it is
       reported through onLate as LATE_TICK. */
    if (this._lastTickTs !== null && t0 < this._lastTickTs) {
      this.stats.tickLate = (this.stats.tickLate || 0) + 1;
      if (this.onLate) { try { this.onLate({ kind: 'OUT_OF_ORDER_TICK', minute: t, ts: t0, lastTs: this._lastTickTs, ltp: price }); } catch (_) { /* never stops the builder */ } }
      return;
    }
    this._lastTickTs = t0;
    if (t < this._frozenThrough) {
      this.stats.tickLate = (this.stats.tickLate || 0) + 1;
      if (this.onLate) { try { this.onLate({ kind: 'TICK_ON_FROZEN_MINUTE', minute: t, ts: t0, ltp: price }); } catch (_) { /* never stops the builder */ } }
      return;
    }
    const existing = this._bars.get(t);
    if (existing && existing.src === 'rest') { this.stats.tickIgnored++; return; }
    const start = this._minuteStartCum.get(t);
    const v = start === null || cum === null ? null : Math.max(0, cum - start);
    if (!existing) this._bars.set(t, { t, o: price, h: price, l: price, c: price, v, src: 'tick' });
    else {
      existing.h = Math.max(existing.h, price);
      existing.l = Math.min(existing.l, price);
      existing.c = price;
      existing.v = v;
    }
    this.stats.ticks++;
    this._ver = (this._ver || 0) + 1;
    this._trim();
  }

  /* Trim by WHOLE DAYS, oldest first, folding each dropped day into the archive.
     A slot never spans two days, so an archived bar is always complete as built. */
  _trim() {
    const max = this.cfg.candles.maxBars1mPerSymbol;
    if (this._bars.size <= max) return;
    const sorted = this.bars1m();
    const byDay = new Map();
    for (const b of sorted) {
      const d = istParts(b.t, this.cfg).day;
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(b);
    }
    let size = this._bars.size;
    for (const [, dayBars] of byDay) {
      if (size <= max) break;
      for (const [tf, arch] of this._archive) {
        const cap = this.cfg.candles.maxBarsPerTf;
        const firstKept = arch.length ? arch[arch.length - 1].t : -Infinity;
        /* only exchange (REST) minutes are folded into EMA history; quote samples never are */
        for (const b of aggregate(dayBars.filter((x) => x.src !== 'tick'), tf, this.cfg)) if (b.t > firstKept) arch.push(b);
        if (arch.length > cap) arch.splice(0, arch.length - cap);
      }
      for (const b of dayBars) { this._bars.delete(b.t); this._minuteStartCum.delete(b.t); }
      size -= dayBars.length;
    }
  }

  size() { return this._bars.size; }

  bars1m() {
    const ver = this._ver || 0;
    if (!this._sorted || this._sorted.ver !== ver || this._sorted.size !== this._bars.size) {
      this._sorted = { ver, size: this._bars.size, list: [...this._bars.values()].sort((x, y) => x.t - y.t) };
    }
    return this._sorted.list.slice();
  }

  /** Built bars for `tf` (archive + live). Only CLOSED ones unless { includeForming: true }. */
  build(tf, nowMs, { includeForming = false } = {}) {
    /* memoised per version: the board, the bar-close check and the option legs all ask for
       the same bars within one poll, and re-aggregating 2,000 minutes each time was
       measured as most of a session's CPU. Any upsert / tick / trim bumps the version. */
    const ver = this._ver || 0;
    let c = this._memo && this._memo.get(tf);
    if (!c || c.ver !== ver) {
      const live = aggregate(this.bars1m(), tf, this.cfg);
      const arch = this._archive.get(tf) || [];
      const firstLive = live.length ? live[0].t : Infinity;
      c = { ver, bars: arch.filter((b) => b.t < firstLive).concat(live) };
      if (!this._memo) this._memo = new Map();
      this._memo.set(tf, c);
    }
    return includeForming ? c.bars.slice() : closedBars(c.bars, nowMs, this.cfg);
  }

  archivedCount(tf) { return (this._archive.get(tf) || []).length; }

  /** Age of the newest 1-min bar's END, in seconds — for STALE display. null when empty. */
  ageSec(nowMs) {
    let last = null;
    for (const t of this._bars.keys()) if (last === null || t > last) last = t;
    return last === null ? null : Math.max(0, (nowMs - (last + MIN_MS)) / 1000);
  }
}

module.exports = {
  fromDhanRows, aggregate, barEnd, isClosed, closedBars, orb, warmupPlan,
  istParts, istMs, CandleBuilder, finalAt,
};
