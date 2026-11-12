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
 *
 * LIVE WEBSOCKET LAYER (T83 / T84, 2026-10-12 — docs/198 §46-58)
 *
 *   A second, SEPARATE store in the same builder: trades from the Dhan WebSocket feed
 *   (`wsTick`), bucketed by the EXCHANGE trade time (LTT), never mixed with the REST
 *   minutes or the 10-s quote samples above. A packet is a trade only when the day's
 *   cumulative volume rose (index: the value or its time changed); its volume is that
 *   rise. A minute is SEALED once the clock passes its end + candles.wsCloseGraceMs
 *   (option-system candles.close_grace_ms, 1.5 s): a later packet for it is a LATE_TICK
 *   (reported through onLate, never applied). `wsFinal(tf, slot)` answers a bar from the
 *   sealed minutes — FINAL, NO_TRADE (covered, nothing traded: untraded, no price
 *   invented), WAIT, or UNCOVERED (the feed was not connected with this id armed for the
 *   whole slot → the REST door decides it, as before). The first answer per slot is
 *   frozen. `finalAt(..., { ws: true })` tries this layer first. The REST minutes stay
 *   the reconcile reference (`wsReconcile`).
 */

const SESSION = require('./session');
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
function aggregate(bars1m, tf, cfg, segment = 'NSE_FNO', calendar) {
  if (!Number.isInteger(tf) || tf <= 0) throw new Error(`aggregate: bad timeframe ${tf}`);
  const bounds = new Map();
  const out = [];
  let cur = null, prevSlot = null, prevDay = null;
  for (const b of sortDedupe(bars1m || [])) {
    const { minOfDay, day } = istParts(b.t, cfg);
    if (!bounds.has(day)) bounds.set(day, SESSION.forDay(day, cfg, calendar, segment));
    const span = bounds.get(day), { openMin, closeMin } = span;
    // Preserve configured historical aggregation for research years without a
    // full calendar; it does not establish live trading/finality permission.
    if ((span.unsupported && !span.historicalBoundsOnly) || (span.special && !span.tradingDay)) continue;
    if (minOfDay < openMin || minOfDay >= closeMin) continue;
    const slot = Math.floor((minOfDay - openMin) / tf);
    const t = istMs(day, openMin + slot * tf, cfg);
    // A short special-session tail never becomes a full higher-timeframe candle. Raw1m stays intact.
    if (span.special && t + tf * MIN_MS > istMs(day, closeMin, cfg)) continue;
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
function finalAt(builder, tf, barT, nowMs, opts = {}) {
  if (!builder || typeof builder.build !== 'function') return { state: 'WAIT', reason: 'NO FINAL SOURCE', detail: 'no exchange 1-minute builder for this symbol' };
  /* T83: the WebSocket layer first; null = it does not cover this bar → the REST door below decides it */
  if (opts.ws && typeof builder.wsFinal === 'function') { const r = liveFinalAt(builder, tf, barT, nowMs, opts); if (r) return r; }
  if (!SESSION.validSlot(tf, barT, builder.cfg, builder.segment, builder.calendar)) return { state: 'WAIT', reason: 'OUTSIDE SESSION', detail: 'Not a complete aligned slot of this special session' };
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
  return { state: 'FINAL', bar: bars[i], gap: fin.gap, reason: fin.reason, detail: fin.detail || null, bars: upTo, src: 'rest' };
}

/**
 * T83: the WebSocket answer for one slot, with the EMA history as of its close.
 *   history = closed bars of EARLIER days (REST minutes / archive — never quote samples)
 *           + every earlier slot of the slot's day, each FINAL from the WebSocket layer, or — where the
 *             WebSocket did not cover it (before the feed was up, a reconnect) — FINAL from the REST door.
 *   An earlier slot that is neither → WAIT "HISTORY NOT FINAL" (never a guess). Resolved slots are cached
 *   per builder, append-only: a decision uses exactly the bars the previous decision used.
 * Returns null when the WebSocket layer does not cover the slot itself.
 */
function liveFinalAt(builder, tf, barT, nowMs, opts) {
  const w = builder.wsFinal(tf, barT, nowMs, opts);
  if (w.state === 'UNCOVERED') return null;
  if (w.state === 'WAIT') return { state: 'WAIT', reason: w.reason, detail: w.detail, src: 'ws' };
  const cfg = builder.cfg, day = istParts(barT, cfg).day, open = istMs(day, SESSION.forDay(day, cfg, builder.calendar, builder.segment).openMin, cfg);
  const all = builder.build(tf, nowMs);
  if (!builder._liveHist) builder._liveHist = new Map();
  let H = builder._liveHist.get(tf);
  if (!H || H.day !== day) { H = { day, next: open, bars: [] }; builder._liveHist.set(tf, H); }
  const lastRest = builder.lastRestMinute(day);
  for (; H.next < barT; H.next += tf * MIN_MS) {
    const s = H.next, r = builder.wsFinal(tf, s, nowMs, opts);
    if (r.state === 'FINAL') { H.bars.push(r.bar); continue; }
    if (r.state === 'NO_TRADE') continue;
    if (r.state === 'WAIT') return { state: 'WAIT', reason: r.reason, detail: `history slot ${new Date(s).toISOString()}: ${r.detail}`, src: 'ws' };
    const b = all.find((x) => x.t === s);                                   // UNCOVERED → the REST door for this earlier slot
    if (!b) {
      if (lastRest !== null && lastRest >= s + tf * MIN_MS) continue;        // the exchange served a later minute: no trade in it
      return { state: 'WAIT', reason: 'HISTORY NOT FINAL', detail: `slot ${new Date(s).toISOString()} has no WebSocket coverage and no exchange minute yet`, src: 'ws' };
    }
    const fin = builder.finality(b);
    if (!fin.final) return { state: 'WAIT', reason: 'HISTORY NOT FINAL', detail: `slot ${new Date(s).toISOString()} has no WebSocket coverage and its REST bar is not final: ${fin.detail}`, src: 'ws' };
    H.bars.push(b);
  }
  const past = all.filter((b) => b.day < day && !(b.sampled > 0));
  const hist = past.concat(H.bars);
  if (w.state === 'NO_TRADE') return { state: 'NO_TRADE', untraded: true, bars: hist, src: 'ws', decidedAt: w.decidedAt };
  return { state: 'FINAL', bar: w.bar, gap: false, reason: null, detail: null, bars: hist.concat([w.bar]), src: 'ws', decidedAt: w.decidedAt };
}

/** Dhan's LTT (seconds; on some segments IST written as if it were UTC) → epoch ms, aligned to the receive clock. */
function lttMs(ltt, recv) {
  let t = Number(ltt);
  if (!Number.isFinite(t) || t <= 0) return null;
  if (t < 1e11) t *= 1000;
  const lag = recv - t;
  if (lag < -4 * 3600e3 && lag > -7 * 3600e3) t -= 5.5 * 3600e3;          // IST written as UTC (5 h 30 m ahead)
  else if (lag > 4 * 3600e3 && lag < 7 * 3600e3) t += 5.5 * 3600e3;
  return t;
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
  constructor(cfg, symbol = '', segment = 'NSE_FNO', calendar) {
    this.cfg = cfg;
    this.symbol = symbol;
    this.segment = segment;
    this.calendar = calendar;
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
   this._lateLogErrors = 0;          // count of onLate call failures (docs/094)
    /* T83/T84: the WebSocket trade store — separate from the REST minutes and the quote samples */
    this._ws = { day: null, armed: false, lastCum: null, lastLtp: null, lastExch: null, sealed: -Infinity, cov: [], min: new Map(), fin: new Map(),
      ptr: new Map(), stats: { trades: 0, baselines: 0, noTrade: 0, late: 0, anomalies: 0, ignored: 0, breaks: 0 } };
  }

  /* ── T83 / T84: the WebSocket layer ─────────────────────────────────────────────────────────── */
  _wsGrace() { return this.cfg.candles.wsCloseGraceMs; }
  /** every minute that ENDED at least the close grace before `at` is sealed (monotonic) */
  _wsSeal(at) { const s = Math.floor((at - this._wsGrace()) / MIN_MS) * MIN_MS; if (s > this._ws.sealed) this._ws.sealed = s; }
  _wsDay(day) {
    const W = this._ws;
    if (W.day === day) return;
    const start = istMs(day, 0, this.cfg);                      // a new IST day: the previous days' minutes and answers go
    for (const t of W.min.keys()) if (t < start) W.min.delete(t);
    for (const [k, r] of W.fin) if (r.t < start) W.fin.delete(k);
    W.cov = W.cov.filter((iv) => iv.to === null || iv.to >= start);
    W.day = day;
  }

  /**
   * One WebSocket packet: { exch (exchange trade time, ms), recv (arrival, ms), ltp, cum (day's cumulative volume; null = index) }.
   * → 'baseline' (first packet after (re)connect: sets the volume reference, never a trade) · 'applied' · 'noTrade'
   *   (a quote/depth update, volume unchanged — its price is NOT used) · 'late' (its minute is sealed: LATE_TICK, not
   *   applied) · 'anomaly' (cumulative volume went down / appeared mid-stream: re-baselined, coverage broken) · 'ignored'
   */
  wsTick({ exch, recv, ltp, cum = null }) {
    const W = this._ws, price = num(ltp), tx = num(exch), tr = num(recv);
    if (tx === null || tr === null || !(price > 0)) { W.stats.ignored++; return 'ignored'; }
    this._wsSeal(tr);
    const c = num(cum);
    if (!W.armed) {
      W.armed = true; W.lastCum = c; W.lastLtp = price; W.lastExch = tx; W.cov.push({ from: tr, to: null }); W.stats.baselines++;
      return 'baseline';
    }
    let vol = null;
    if (c !== null && W.lastCum !== null) {
      if (c === W.lastCum) { W.stats.noTrade++; return 'noTrade'; }
      if (c < W.lastCum) { this.wsBreak(tr, 'cumulative volume went down'); return this._wsRebase(tr, c, price, tx); }
      vol = c - W.lastCum;
    } else if (c === null && W.lastCum === null) {
      if (price === W.lastLtp && tx === W.lastExch) { W.stats.noTrade++; return 'noTrade'; }
    } else { this.wsBreak(tr, 'volume appeared or vanished mid-stream'); return this._wsRebase(tr, c, price, tx); }
    W.lastCum = c; W.lastLtp = price; W.lastExch = tx;
    const t = Math.floor(tx / MIN_MS) * MIN_MS;
    const { day, minOfDay } = istParts(t, this.cfg);
    const span = SESSION.forDay(day, this.cfg, this.calendar, this.segment);
    if (span.unsupported || (span.special && !span.tradingDay) || minOfDay < span.openMin || minOfDay >= span.closeMin) { W.stats.ignored++; return 'ignored'; }
    this._wsDay(istParts(tr, this.cfg).day);
    if (day !== W.day) { W.stats.ignored++; return 'ignored'; }
    const b = W.min.get(t);
    if (t < W.sealed) {
      W.stats.late++;
      if (this.onLate) { try { this.onLate({ kind: 'WS_LATE_TICK', minute: t, ts: tx, recv: tr, ltp: price, vol, old: b ? { o: b.o, h: b.h, l: b.l, c: b.c, v: b.v } : null }); } catch (e) { W.stats.lateLogError = String(e.message || e); } }
      return 'late';
    }
    if (!b) W.min.set(t, { t, o: price, h: price, l: price, c: price, v: vol, ticks: 1, lastExch: tx });
    else {
      if (price > b.h) b.h = price;
      if (price < b.l) b.l = price;
      if (tx >= b.lastExch) { b.c = price; b.lastExch = tx; }          // the close is the newest trade by EXCHANGE time
      b.v = b.v === null || vol === null ? null : b.v + vol;
      b.ticks++;
    }
    W.stats.trades++;
    const skew = tr - tx;                                               // receive − exchange time (1-s LTT resolution)
    if (!W.stats.skewMax || skew > W.stats.skewMax) W.stats.skewMax = skew;
    return 'applied';
  }
  _wsRebase(tr, c, price, tx) {
    const W = this._ws;
    W.stats.anomalies++; W.armed = true; W.lastCum = c; W.lastLtp = price; W.lastExch = tx; W.cov.push({ from: tr, to: null });
    return 'anomaly';
  }
  /** The feed dropped (or went stale) at `at`: coverage ends; the next packet is a new baseline. */
  wsBreak(at, why = 'feed closed') {
    const W = this._ws, last = W.cov[W.cov.length - 1];
    if (last && last.to === null) { last.to = at; last.why = why; W.stats.breaks++; }
    W.armed = false;
  }
  /** Was every trade of [start, end) seen? The feed connected with this id armed from ≤ start to ≥ end + grace. */
  wsCovered(start, end) {
    const g = this._wsGrace();
    return this._ws.cov.some((iv) => iv.from <= start && (iv.to === null || iv.to >= end + g));
  }
  /**
   * The WebSocket answer for the `tf`-minute slot starting at `slotT`, as of `nowMs` (opts.feedAt: newest message of the
   * whole feed — a slot is answered only once the feed has spoken after its end). FINAL / NO_TRADE / UNCOVERED answers are
   * frozen: asked again, the same object comes back, whatever arrived since.
   */
  wsFinal(tf, slotT, nowMs, opts = {}) {
    if (!SESSION.validSlot(tf, slotT, this.cfg, this.segment, this.calendar)) return { state: 'WAIT', reason: 'OUTSIDE SESSION', detail: 'Not a complete aligned slot of this special session' };
    const W = this._ws, key = `${tf}|${slotT}`;
    const done = W.fin.get(key);
    if (done) return done;
    const end = slotT + tf * MIN_MS, g = this._wsGrace();
    if (nowMs < end + g) return { state: 'WAIT', reason: 'CANDLE NOT FINAL', detail: `the bar ends at ${new Date(end).toISOString()} + ${g} ms close grace` };
    this._wsSeal(nowMs);
    let rec;
    if (!this.wsCovered(slotT, end)) rec = { state: 'UNCOVERED', t: slotT, tf, reason: 'WS NOT COVERING', detail: 'the WebSocket feed was not connected with this id armed for the whole bar' };
    else {
      if (opts.feedAt !== undefined && opts.feedAt !== null && !(opts.feedAt >= end)) return { state: 'WAIT', reason: 'WS NOT PAST BAR', detail: 'no feed message after the bar end yet' };
      const mins = [];
      for (let t = slotT; t < end; t += MIN_MS) { const b = W.min.get(t); if (b) mins.push(b); }
      if (!mins.length) rec = { state: 'NO_TRADE', t: slotT, tf, untraded: true, src: 'ws' };
      else {
        const a = aggregate(mins, tf, this.cfg, this.segment, this.calendar)[0];
        const bar = { ...a, gapBefore: false, src: 'ws', untradedMinutes: tf - a.n, ticks: mins.reduce((s, m) => s + m.ticks, 0) };
        rec = { state: 'FINAL', t: slotT, tf, bar: Object.freeze(bar), src: 'ws' };
      }
    }
    rec.decidedAt = nowMs;
    Object.freeze(rec);
    /* wsCache false (the ~3,100 option builders, memory): the answer is not kept — asked again it is rebuilt from the same
       SEALED minutes and the same coverage (both fixed once end + grace has passed), so it is the same answer */
    if (this.wsCache !== false) W.fin.set(key, rec);
    return rec;
  }
  /** Every `tf` slot of today answered since the last call, in order (the option bars' minute job). */
  wsAdvance(tf, nowMs, opts = {}) {
    const day = istParts(nowMs, this.cfg).day, span = SESSION.forDay(day, this.cfg, this.calendar, this.segment);
    const open = istMs(day, span.openMin, this.cfg), close = istMs(day, span.closeMin, this.cfg);
    let p = this._ws.ptr.get(tf);
    if (!p || p.day !== day) { p = { day, next: open }; this._ws.ptr.set(tf, p); }
    const out = [];
    while (p.next + tf * MIN_MS <= close && p.next + tf * MIN_MS + this._wsGrace() <= nowMs) {
      const r = this.wsFinal(tf, p.next, nowMs, opts);
      if (r.state === 'WAIT') break;
      out.push(r); p.next += tf * MIN_MS;
    }
    return out;
  }
  /** The answered slots of `day` for `tf`, oldest first (FINAL / NO_TRADE / UNCOVERED records). Without the answer cache
      (wsCache false) every slot that has closed by `nowMs` is answered again from its sealed minutes. */
  wsAnswers(tf, day, nowMs = null) {
    const out = [];
    if (this.wsCache === false) {
      const span = SESSION.forDay(day, this.cfg, this.calendar, this.segment);
      const open = istMs(day, span.openMin, this.cfg), close = istMs(day, span.closeMin, this.cfg), now = nowMs === null ? Date.now() : nowMs;
      for (let s = open; s + tf * MIN_MS <= close && s + tf * MIN_MS + this._wsGrace() <= now; s += tf * MIN_MS) { const r = this.wsFinal(tf, s, now); if (r.state !== 'WAIT') out.push(r); }
      return out;
    }
    for (const r of this._ws.fin.values()) if (r.tf === tf && istParts(r.t, this.cfg).day === day) out.push(r);
    return out.sort((a, b) => a.t - b.t);
  }
  wsStatus() { const W = this._ws; return { armed: W.armed, covering: W.cov.length ? W.cov[W.cov.length - 1].to === null : false, minutes: W.min.size, answered: W.fin.size, ...W.stats }; }

  /**
   * RECONCILE (15:35): every WebSocket answer of `day` for `tf` against the OFFICIAL 1-minute rows (Dhan rows shape, or this
   * builder's own REST minutes when `rows` is null). Prices match within one tick (0.05), volume within 2 % (docs/198 §34).
   * → [{ t, status: MATCH | MISMATCH | UNVERIFIABLE, fields, ws, official }] — the WebSocket answers are never changed.
   */
  wsReconcile(tf, day, rows = null, { tick = 0.05, volPct = 2, lastMin = null, now = null } = {}) {
    const off = rows ? fromDhanRows(rows).bars : this.bars1m().filter((b) => b.src === 'rest');
    const ofDay = off.filter((b) => istParts(b.t, this.cfg).day === day);
    const offBars = new Map(aggregate(ofDay, tf, this.cfg, this.segment, this.calendar).map((b) => [b.t, b]));
    const lastOff = ofDay.length ? ofDay[ofDay.length - 1].t : null;
    const out = [];
    const pick = (b) => (b ? { o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? null, n: b.n } : null);
    for (const r of this.wsAnswers(tf, day, now)) {
      if (r.state === 'UNCOVERED') continue;
      const end = r.t + tf * MIN_MS, o = offBars.get(r.t) || null, w = r.state === 'FINAL' ? r.bar : null;
      const endMin = istParts(end - MIN_MS, this.cfg).minOfDay;
      if (lastOff === null || (!o && lastOff < end) || (lastMin !== null && endMin >= lastMin)) { out.push({ t: r.t, tf, status: 'UNVERIFIABLE', fields: [], ws: pick(w), official: pick(o), why: lastOff === null ? 'no official minute for this day' : 'the official source has no minute at or after this bar (equity REST ends 15:14)' }); continue; }
      const fields = [];
      if (!w && o) fields.push('traded');                              // WS saw no trade; the exchange has one
      else if (w && !o) fields.push('traded');                         // WS has a trade; the exchange has no minute
      else if (w && o) {
        for (const k of ['o', 'h', 'l', 'c']) if (Math.abs(w[k] - o[k]) > tick + 1e-9) fields.push(k);
        if (isFinite(w.v) && isFinite(o.v) && w.v !== null && o.v !== null && Math.abs(w.v - o.v) > Math.max(1, (o.v * volPct) / 100)) fields.push('v');
      }
      out.push({ t: r.t, tf, status: fields.length ? 'MISMATCH' : 'MATCH', fields, ws: pick(w), official: pick(o) });
    }
    return out;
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
          if (this.onLate) { try { this.onLate({ kind: 'REST_REVISION', minute: b.t, old: old ? { o: old.o, h: old.h, l: old.l, c: old.c, v: old.v, src: old.src } : null, new: { o: b.o, h: b.h, l: b.l, c: b.c, v: b.v } }); } catch (e) { this._lateLogErrors++; if (this._lateLogErrors === 1) console.error('[candles] onLate REST_REVISION failed: ' + (e && e.message)); } }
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
    const span = SESSION.forDay(day, this.cfg, this.calendar, this.segment);
    if (span.unsupported || (span.special && !span.tradingDay) || minOfDay < span.openMin || minOfDay >= span.closeMin) { this.stats.tickIgnored++; return; }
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
      if (this.onLate) { try { this.onLate({ kind: 'OUT_OF_ORDER_TICK', minute: t, ts: t0, lastTs: this._lastTickTs, ltp: price }); } catch (e) { this._lateLogErrors++; if (this._lateLogErrors === 1) console.error('[candles] onLate OUT_OF_ORDER_TICK failed: ' + (e && e.message)); } }
      return;
    }
    this._lastTickTs = t0;
    if (t < this._frozenThrough) {
      this.stats.tickLate = (this.stats.tickLate || 0) + 1;
      if (this.onLate) { try { this.onLate({ kind: 'TICK_ON_FROZEN_MINUTE', minute: t, ts: t0, ltp: price }); } catch (e) { this._lateLogErrors++; if (this._lateLogErrors === 1) console.error('[candles] onLate TICK_ON_FROZEN_MINUTE failed: ' + (e && e.message)); } }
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
        for (const b of aggregate(dayBars.filter((x) => x.src !== 'tick'), tf, this.cfg, this.segment, this.calendar)) if (b.t > firstKept) arch.push(b);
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
      const live = aggregate(this.bars1m(), tf, this.cfg, this.segment, this.calendar);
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
  istParts, istMs, CandleBuilder, finalAt, liveFinalAt, lttMs,
};
