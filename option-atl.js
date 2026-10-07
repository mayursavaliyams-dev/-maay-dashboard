'use strict';
/**
 * option-atl — the ALL-TIME LOW of each ATM option contract, since the day it was listed.
 *
 * Owner, 2026-10-06: "ALL TIME LOW - STOCK OPTION PAN ADD KARO / PANAL ADD KARO".
 *
 * WHAT "ALL-TIME" CAN MEAN FOR AN OPTION
 *
 *   An option contract is born when the exchange lists it and dies at expiry — about
 *   three months for a monthly stock option, often days for a strike added when the
 *   stock moved. Its all-time low is the lowest price it ever TRADED at in that life.
 *   Dhan serves a live contract's daily bars from its listing day (measured, docs/184 §4),
 *   so the whole life is one request.
 *
 * THREE RULES, EACH LEARNED THE HARD WAY ELSEWHERE IN THIS REPO
 *
 *   1. Only days that TRADED count. A daily bar with volume 0 is a settlement print, not
 *      a trade — 34 of one contract's 56 daily bars were exactly that (docs/184), and the
 *      same prints inflated MIDCPNIFTY's backtest edge by 97% (docs/182 §4.3). A "low"
 *      nobody could have bought at is not a low.
 *   2. Today comes from the LIVE quote, not from the daily endpoint. During the session
 *      today's daily bar is partial, and whether Dhan sends it at all depends on the hour.
 *      So history stops at yesterday, and today's low is read from the quote's own OHLC —
 *      again only if today's volume is not zero.
 *   3. A contract with almost no history has no meaningful all-time low. A strike listed
 *      yesterday "is at its all-time low" by construction. Those rows are marked THIN
 *      rather than shown as if they meant something.
 *
 * WHAT IT DOES NOT CLAIM
 *
 *   An option loses value every day it is not in the money — that is theta. An OTM
 *   option is near its all-time low most of the time late in its life. "Near the low"
 *   is therefore a description of where the price is, not a reason to buy it. The
 *   answer says so on every reply.
 *
 * COST
 *
 *   One daily-chart request per contract per day, through dhan-history's shared chart
 *   lane (~1.1 s apart), cached on disk under data/option-atl/. 215 underlyings × CE+PE
 *   is about 430 requests — roughly eight minutes to fill from cold, and after that only
 *   new contracts (the ATM strike moved) cost anything. Live prices are one quote request
 *   per exchange segment, for every contract at once.
 */

const fs = require('fs');
const path = require('path');

const IST_MS = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r2 = (v) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

/* A contract with fewer TRADED days than this has an all-time low that is mostly an
   accident of when it was listed. Shown, but marked. */
const THIN_DAYS = () => Math.max(1, Number(process.env.OPTION_ATL_THIN_DAYS || 5));
/* How far back to ask. A monthly stock option lives about three months; a year is
   generous and still a single request, because the daily endpoint is not windowed. */
const LOOKBACK_DAYS = () => Math.max(30, Number(process.env.OPTION_ATL_LOOKBACK_DAYS || 365));
const LIVE_TTL_MS = () => Math.max(3000, Number(process.env.OPTION_ATL_LIVE_TTL_MS || 15000));

class OptionATL {
  /**
   * @param {object} o
   * @param {object} o.history     a DhanHistory instance (resolveOption, daily)
   * @param {function} o.quoteBatch (segment, ids) => Promise<{ [securityId]: quote }>
   * @param {string} o.dir         where per-contract history is cached
   */
  constructor({ history, quoteBatch = null, contractSource = null, dir, now = () => Date.now() } = {}) {
    if (!history) throw new Error('option-atl needs a dhan-history instance');
    this.history = history;
    this.quoteBatch = quoteBatch;
    /* async () => [{ symbol, kind, type, strike, expiry, lot }] — asked again every few
       minutes, because the ATM strike moves with the stock and yesterday's ATM contract
       is not today's. */
    this.contractSource = contractSource;
    this._contractsAt = 0;
    this._contractsError = null;
    this.dir = dir;
    this.now = now;
    this.contracts = [];             // [{ key, symbol, kind, type, strike, expiry, lot }]
    this.mem = new Map();            // securityId -> cache record
    this.resolved = new Map();       // key -> resolveOption() result, or null
    this.live = { at: 0, data: new Map(), error: null, promise: null };
    this.stats = { fetched: 0, fromDisk: 0, failed: 0, unresolved: 0, lastError: null, lastFetchAt: null, loopStartedAt: null, settlementOnlyDays: 0, lowFromSettlementAvoided: 0 };
    this._timer = null;
    this._busy = false;
    this._lowSeen = { day: null, since: null, byId: new Map() };
    this._backoff = new Map();       // securityId -> { n, until } after a real failure
    try { fs.mkdirSync(this.dir, { recursive: true }); } catch (_) { /* reported on first write */ }
  }

  /** The contracts to follow — normally today's ATM CE and PE for every underlying. */
  setContracts(list) {
    const seen = new Set();
    const out = [];
    for (const c of list || []) {
      const type = String(c.type || '').toUpperCase();
      const strike = num(c.strike);
      if (!c.symbol || !c.expiry || strike === null || (type !== 'CE' && type !== 'PE')) continue;
      const key = `${String(c.symbol).toUpperCase()}|${c.expiry}|${strike}|${type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, symbol: String(c.symbol).toUpperCase(), kind: c.kind || null, type, strike, expiry: c.expiry, lot: num(c.lot) });
    }
    this.contracts = out;
  }

  _target(c) {
    if (this.resolved.has(c.key)) return this.resolved.get(c.key);
    const t = this.history.resolveOption(c.symbol, { expiry: c.expiry, strike: c.strike, type: c.type });
    this.resolved.set(c.key, t || null);
    if (!t) this.stats.unresolved++;
    return t || null;
  }

  _file(securityId) { return path.join(this.dir, `${securityId}.json`); }

  _read(securityId) {
    if (this.mem.has(securityId)) return this.mem.get(securityId);
    try {
      const rec = JSON.parse(fs.readFileSync(this._file(securityId), 'utf8'));
      this.mem.set(securityId, rec);
      this.stats.fromDisk++;
      return rec;
    } catch (_) { return null; }
  }

  /** Fresh = fetched today. History up to yesterday cannot change after that. */
  _fresh(rec) { return !!(rec && rec.fetchedDay === istDay(this.now())); }

  /** Fetch one contract's life of daily bars and cache what matters. */
  async refresh(c) {
    const t = this._target(c);
    if (!t) return null;
    const today = istDay(this.now());
    const from = istDay(this.now() - LOOKBACK_DAYS() * 86400e3);
    const yesterday = istDay(this.now() - 86400e3);
    let rows;
    try {
      rows = await this.history.daily(t, { from, to: yesterday });
    } catch (e) {
      /* "NO DATA PRESENT" IS AN ANSWER, NOT A FAILURE.
         Measured 2026-10-07: for HYUNDAI 1940 CE Dhan answered
           400 "System is unable to fetch data due to incorrect parameters or no data present"
         for every range, to yesterday and to today — the contract has no daily bars at all.
         The security id came from the broker's own contract master, so the parameters are
         right and the honest reading is "no history". Treated as a failure, it was retried
         2,045 times in 51 minutes and, being first in the queue, kept every contract behind
         it from loading. It is cached as an empty history for the day instead; the row then
         reads NO_TRADE or THIN, which is what it is. */
      if (/no data present/i.test(String(e.message || e))) {
        rows = [];
        this.stats.noHistory = (this.stats.noHistory || 0) + 1;
      } else {
        this.stats.failed++;
        this.stats.lastError = `${c.key}: ${String(e.message || e).slice(0, 120)}`;
        /* any other failure backs THIS contract off, so it cannot hold the queue:
           1, 5, 15, then 60 minutes */
        const prev = this._backoff.get(t.securityId);
        const n = prev ? prev.n + 1 : 1;
        this._backoff.set(t.securityId, { n, until: Date.now() + [1, 5, 15, 60][Math.min(n, 4) - 1] * 60e3 });
        throw e;
      }
    }
    this._backoff.delete(t.securityId);
    const bars = rows
      .filter((r) => r.day < today)
      .map((r) => ({ day: r.day, low: num(r.low), high: num(r.high), close: num(r.close), volume: num(r.volume) }));
    const rec = {
      securityId: t.securityId, segment: t.segment, symbol: c.symbol, type: c.type, strike: c.strike, expiry: c.expiry,
      fetchedDay: today, fetchedAt: new Date(this.now()).toISOString(),
      listedDay: bars.length ? bars[0].day : null,
      bars,
    };
    this.mem.set(t.securityId, rec);
    try {
      const tmp = this._file(t.securityId) + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(rec));
      fs.renameSync(tmp, this._file(t.securityId));
    } catch (e) { this.stats.lastError = `cache write ${t.securityId}: ${e.message}`; }
    this.stats.fetched++;
    this.stats.lastFetchAt = rec.fetchedAt;
    return rec;
  }

  /** The background loop: one stale contract at a time, never two at once. */
  start({ firstDelayMs = 60000, gapMs = 1500 } = {}) {
    if (this._timer) return;
    const step = async () => {
      this._timer = null;
      if (!this._busy) {
        this._busy = true;
        try {
          await this.syncContracts();
          const next = this._nextToFetch();
          if (next) { try { await this.refresh(next); } catch (_) { /* counted in stats; backed off; move on */ } }
          this._idle = !next;
        } finally { this._busy = false; }
      }
      /* nothing fetchable right now (all fresh, or the rest backing off) → wait a minute,
         not 1.5 s: spinning on an empty choice costs nothing upstream but is still noise */
      this._timer = setTimeout(step, this._idle ? (this._pending() ? 60e3 : 5 * 60e3) : gapMs);
      if (this._timer.unref) this._timer.unref();
    };
    this.stats.loopStartedAt = new Date(this.now() + firstDelayMs).toISOString();
    this._timer = setTimeout(step, firstDelayMs);
    if (this._timer.unref) this._timer.unref();
  }

  stop() { if (this._timer) clearTimeout(this._timer); this._timer = null; }

  /**
   * The first stale contract that is NOT backing off.
   * A contract that keeps failing must never be the only thing this loop asks for —
   * measured 2026-10-07, one did, 2,045 times, while 327 others waited behind it.
   */
  _nextToFetch(now = Date.now()) {
    return this.contracts.find((c) => {
      const t = this._target(c);
      if (!t || this._fresh(this._read(t.securityId))) return false;
      const b = this._backoff.get(t.securityId);
      return !(b && b.until > now);
    }) || null;
  }

  /** Pull the contract list from its source, at most every `everyMs`. A failure keeps the old list. */
  async syncContracts({ everyMs = 3 * 60e3, force = false } = {}) {
    if (!this.contractSource) return false;
    if (!force && Date.now() - this._contractsAt < everyMs) return false;
    this._contractsAt = Date.now();
    try {
      const list = await this.contractSource();
      if (Array.isArray(list) && list.length) { this.setContracts(list); this._contractsError = null; return true; }
      this._contractsError = 'contract source returned nothing — keeping the previous list';
    } catch (e) { this._contractsError = String(e.message || e).slice(0, 120); }
    return false;
  }

  _pending() {
    let n = 0;
    for (const c of this.contracts) {
      const t = this._target(c);
      if (t && !this._fresh(this._read(t.securityId))) n++;
    }
    return n;
  }

  /** Live quotes for every followed contract — one request per exchange segment. */
  async _liveQuotes() {
    const L = this.live;
    if (L.promise) return L.promise;
    if (Date.now() - L.at < LIVE_TTL_MS()) return L.data;
    if (!this.quoteBatch) return L.data;
    L.promise = (async () => {
      const bySeg = new Map();
      for (const c of this.contracts) {
        const t = this._target(c);
        if (!t) continue;
        if (!bySeg.has(t.segment)) bySeg.set(t.segment, []);
        bySeg.get(t.segment).push(t.securityId);
      }
      const data = new Map();
      for (const [seg, ids] of bySeg) {
        for (let i = 0; i < ids.length; i += 900) {       // Dhan allows 1000 per call
          try {
            const raw = await this.quoteBatch(seg, ids.slice(i, i + 900));
            for (const [id, q] of Object.entries(raw || {})) data.set(String(id), q);
            L.error = null;
          } catch (e) { L.error = String(e.message || e).slice(0, 120); }
        }
      }
      /* WHEN WAS TODAY'S LOW MADE? A quote carries the low, not its time. So each poll
         compares the low with the previous poll's, and a lower one is stamped "seen at"
         now. It is accurate to one poll (~15 s) and only from the moment this process
         started watching — a low made before a restart reads "before HH:MM", never a
         time nobody observed. */
      const day = istDay(this.now());
      if (this._lowSeen.day !== day) this._lowSeen = { day, since: Date.now(), byId: new Map() };
      for (const [id, q] of data) {
        const low = q && q.ohlc ? num(q.ohlc.low) : null;
        const vol = q ? num(q.volume) : null;
        if (low === null || !(low > 0) || vol === null || !(vol > 0)) continue;
        const prev = this._lowSeen.byId.get(id);
        if (!prev) this._lowSeen.byId.set(id, { low, at: null });          // first sight: time unknown
        else if (low < prev.low) this._lowSeen.byId.set(id, { low, at: Date.now() });
      }
      L.data = data; L.at = Date.now();
      return data;
    })().finally(() => { L.promise = null; });
    return L.promise;
  }

  /**
   * One row per followed contract.
   *
   * `atl` is the lowest TRADED low over the contract's life, today included. Every
   * number that went into it travels with it — how many days it traded, how many were
   * settlement prints that were left out, the day the low was made — so a reader can
   * see how much the word "all-time" is carrying.
   */
  /**
   * Where the price sits inside TODAY's range — the same definitions as the index
   * endpoint `/api/opt-at-low` (server.js), so "at low" means one thing on every page:
   *
   *   pos        = (LTP − low) / (high − low) × 100, clamped 0..100   (0 = at today's low)
   *   fromLowPct = (LTP − low) / low × 100, never below 0
   *   rangePct   = (high − low) / low × 100
   *   atLow      = LTP ≤ low
   *
   * Excluded, and said so, exactly as there: never traded today, no range (high ≤ low),
   * under the price floor, or a day range thinner than asked for. The floor differs
   * from the index default of ₹10 on purpose: stock option premiums are smaller, and at
   * ₹1 a single 0.05 tick is 5% — `fromLowPct` would be measuring the tick, not the move.
   * Needs no history, so it answers the moment the first quote arrives.
   */
  _dayView(q, securityId, { floor, minRangePct }) {
    if (!q) return { dayState: 'NO_QUOTE' };
    const ltp = num(q.last_price), vol = num(q.volume);
    const low = q.ohlc ? num(q.ohlc.low) : null, high = q.ohlc ? num(q.ohlc.high) : null;
    if (vol === null || !(vol > 0) || low === null || !(low > 0) || ltp === null) return { dayState: 'NO_TRADE_TODAY', todayVolume: vol };
    if (high === null || !(high > low)) return { dayState: 'NO_RANGE', todayLow: low, todayHigh: high, todayVolume: vol };
    const rangePct = ((high - low) / low) * 100;
    const pos = Math.min(100, Math.max(0, ((ltp - low) / (high - low)) * 100));
    const fromLowPct = Math.max(0, ((ltp - low) / low) * 100);
    const seen = this._lowSeen.byId.get(String(securityId));
    return {
      dayState: 'OK', todayLow: low, todayHigh: high, todayVolume: vol,
      dayRangePct: r2(rangePct), dayPos: Math.round(pos * 10) / 10, dayFromLowPct: r2(fromLowPct),
      atDayLow: ltp <= low,
      belowFloor: ltp < floor, thinRange: rangePct < minRangePct,
      lowSeenAt: seen && seen.at ? new Date(seen.at).toISOString() : null,
    };
  }

  async rows({ floor = Number(process.env.OPTION_AT_LOW_FLOOR || 2), minRangePct = 0 } = {}) {
    const live = await this._liveQuotes();
    const today = istDay(this.now());
    const out = [];
    for (const c of this.contracts) {
      const t = this._target(c);
      const base = { symbol: c.symbol, kind: c.kind, type: c.type, strike: c.strike, expiry: c.expiry, lot: c.lot };
      if (!t) { out.push({ ...base, state: 'UNLISTED', dayState: 'NO_QUOTE', note: 'not in the broker contract master' }); continue; }
      const rec = this._read(t.securityId);
      const q = live.get(String(t.securityId)) || null;
      const ltp = q ? num(q.last_price) : null;
      const todayVol = q ? num(q.volume) : null;
      const todayLow = q && q.ohlc ? num(q.ohlc.low) : null;
      const tradedToday = todayVol !== null && todayVol > 0 && todayLow !== null && todayLow > 0;
      const dayView = this._dayView(q, t.securityId, { floor, minRangePct });

      if (!rec) { out.push({ ...base, securityId: t.securityId, state: 'LOADING', ltp, ...dayView, todayLow: tradedToday ? todayLow : null }); continue; }

      const traded = rec.bars.filter((b) => b.volume !== null && b.volume > 0 && b.low !== null && b.low > 0);
      const settlementOnly = rec.bars.length - traded.length;
      let hist = null;
      for (const b of traded) if (hist === null || b.low < hist.low) hist = b;
      /* would a settlement print have produced a LOWER "low"? counted, never used */
      const anyLow = rec.bars.filter((b) => b.low !== null && b.low > 0).reduce((m, b) => (m === null || b.low < m ? b.low : m), null);
      const avoided = hist !== null && anyLow !== null && anyLow < hist.low;

      let atl = hist ? hist.low : null, atlDay = hist ? hist.day : null, newLowToday = false;
      if (tradedToday && (atl === null || todayLow < atl)) { atl = todayLow; atlDay = today; newLowToday = hist !== null; }

      const tradedDays = traded.length + (tradedToday ? 1 : 0);
      const fromAtlPct = ltp !== null && atl !== null && atl > 0 ? ((ltp - atl) / atl) * 100 : null;
      out.push({
        ...base, securityId: t.securityId, state: atl === null ? 'NO_TRADE' : (tradedDays < THIN_DAYS() ? 'THIN' : 'OK'),
        ...dayView,
        ltp, todayLow: tradedToday ? todayLow : null, tradedToday,
        atl, atlDay, newLowToday,
        atHigh: traded.reduce((m, b) => (m === null || b.high > m ? b.high : m), null),
        fromAtlPct: r2(fromAtlPct),
        xFromAtl: ltp !== null && atl ? r2(ltp / atl) : null,
        listedDay: rec.listedDay, lifeDays: rec.bars.length + (tradedToday ? 1 : 0), tradedDays, settlementOnlyDays: settlementOnly,
        lowFromSettlementAvoided: avoided,
        historyAsOf: rec.fetchedDay,
      });
    }
    return out;
  }

  status() {
    const total = this.contracts.length;
    let ready = 0;
    for (const c of this.contracts) { const t = this._target(c); if (t && this._read(t.securityId)) ready++; }
    return { total, ready, pending: this._pending(), backingOff: this._backoff.size,
      contracts: { at: this._contractsAt ? new Date(this._contractsAt).toISOString() : null, error: this._contractsError },
      live: { at: this.live.at ? new Date(this.live.at).toISOString() : null, quotes: this.live.data.size, error: this.live.error,
              /* "low seen at" times are only known from this moment on */
              watchingLowsSince: this._lowSeen.since ? new Date(this._lowSeen.since).toISOString() : null },
      ...this.stats };
  }
}

module.exports = OptionATL;
module.exports.OptionATL = OptionATL;
