'use strict';
/**
 * dhan-history — historical and intraday candles from Dhan.
 *
 * THE LAST THING THAT STILL NEEDED UPSTOX
 *
 *   docs/181 §9 left four Upstox dependencies standing after the feed moved to
 *   Dhan. This module closes the largest of them: candles. `orb-scanner.js` reads
 *   one-minute equity candles inside the LIVE server, and `tools/resolve-news-flags.js`
 *   and `bt-fetch-1min.js` read them offline. All three called Upstox's
 *   /historical-candle, on a token that is minted for a different broker every day
 *   and that the operator is no longer renewing.
 *
 * WHAT WAS MEASURED BEFORE A LINE WAS WRITTEN (2026-09-25, RELIANCE, securityId 2885)
 *
 *   POST /v2/charts/intraday    464 one-minute bars for 2026-09-24..25, six parallel
 *                               arrays: timestamp, open, high, low, close, volume.
 *   POST /v2/charts/historical   21 daily bars for 2026-08-25..09-24.
 *
 *   Timestamps are epoch SECONDS, not milliseconds, and they are exchange time —
 *   1790221500 is 09:15 IST, the opening bar.
 *
 *   `toDate` IS EXCLUSIVE ON THE DAILY ENDPOINT. Asking for 08-25..09-24 returned a
 *   last bar of 09-23, and 09-24 was a full trading day. An off-by-one day at the end
 *   of a range is the kind of silence that shortens a backtest without ever failing,
 *   so this module asks for one day more than the caller wants and then trims to what
 *   the caller asked for. The intraday endpoint behaved inclusively; asking wide and
 *   trimming is correct under both, which is why it is done unconditionally.
 *
 * A LIMIT OF THE SOURCE, MEASURED RATHER THAN ASSUMED
 *
 *   Dhan's INTRADAY series for an equity ends at 15:15 IST. The session runs to
 *   15:30. This is not a bar-count cap and not one symbol's gap:
 *
 *     RELIANCE 2026-09-24   1-min  360 bars, last 15:14
 *                           5-min   72 bars, last 15:10
 *                          15-min   24 bars, last 15:00
 *                          60-min    6 bars, last 14:15
 *     every one of them stops covering the day at 15:15, and every one closes at
 *     1220.90. TCS is the same, and so are 2026-09-15, 09-08 and 08-20.
 *     The INDEX series is complete: NIFTY returns 375 bars, 09:15 to 15:29.
 *
 *   What it costs, measured on that same RELIANCE day: 4.4% of the day's volume,
 *   ₹1.70 of the close (intraday 1220.90 against the daily bar's 1219.20) — and the
 *   day's LOW, 1219.20, which happened inside the missing quarter hour and is not in
 *   the intraday series at all (its lowest is 1219.50).
 *
 *   So: anything that needs a complete equity day — a low, a high, a close, a
 *   backtest fill — must come from `dayOHLC()`, which reads the daily endpoint and is
 *   correct. The intraday series is for shape within the day. ORB is unaffected: the
 *   opening range is 09:15-09:18 and the scanner squares off at 15:15 anyway.
 *
 * WHAT IT WILL NOT DO
 *
 *   It will not invent a bar. A symbol it cannot resolve to a Dhan securityId is
 *   reported as unresolved; it is never approximated by a similar name, because
 *   candles fetched for the wrong company are worse than no candles. It will not
 *   silently extend an equity day to 15:30 either — the minutes are missing, and a
 *   caller that needs them is told where to get them instead of being given a guess.
 */

const fs = require('fs');
const path = require('path');
const auth = require('./dhan-auth');
const rate = require('./dhan-rate');

const BASE = () => String(process.env.DHAN_BASE_URL || 'https://api.dhan.co').replace(/\/+$/, '');
const CLIENT = () => String(process.env.DHAN_CLIENT_CODE || process.env.DHAN_CLIENT_ID || '').trim();
const TIMEOUT_MS = () => Number(process.env.DHAN_TIMEOUT_MS || 20000);
/* Chart calls are paced more slowly than the rest of the data lane.
 *
 * MEASURED 2026-09-25: at the lane's ordinary 240 ms a chunked month came back
 * 429 "Too many requests" while the live server was also reading candles on the same
 * account; at 1100 ms the same fetch returned 4125 bars over 11 trading days, every
 * day exactly 375 bars, with no refusal. A chart request is a far heavier thing to
 * ask for than a quote, and the broker prices it that way. */
const DATA_GAP_MS = () => Number(process.env.DHAN_CHART_MIN_GAP_MS || 1100);
const MAP_FILE = () => path.join(__dirname, 'data', 'dhan', 'instrument-map.json');
/* Calendar days per intraday request. Five was measured to work and a month was not;
   see the note in intraday(). Lower it, never raise it, without measuring again. */
const INTRADAY_WINDOW_DAYS = Math.max(1, Number(process.env.DHAN_INTRADAY_WINDOW_DAYS || 5));

const IST_MS = 5.5 * 3600e3;
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const dayStr = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

/* The six index underlyings, from Dhan's own master (see dhan-connector.js, which
   measured these ids against the published scrip file). Kept here too so a caller
   that only wants candles does not have to construct a connector. */
const INDEX = {
  NIFTY:      { id: 13,  seg: 'IDX_I' },
  BANKNIFTY:  { id: 25,  seg: 'IDX_I' },
  FINNIFTY:   { id: 27,  seg: 'IDX_I' },
  MIDCPNIFTY: { id: 442, seg: 'IDX_I' },
  SENSEX:     { id: 51,  seg: 'IDX_I' },
  BANKEX:     { id: 69,  seg: 'IDX_I' },
};

class DhanHistory {
  constructor(opts = {}) {
    this.fetchImpl = opts.fetch || globalThis.fetch;
    this.now = opts.now || (() => Date.now());
    /* 'high' puts this instance's calls ahead of ordinary callers in the shared data lane
       (dhan-rate): the EMA scanner's own instance uses it. Default: ordinary FIFO. */
    this.priority = opts.priority || null;
    this._map = null;
    this._stats = { calls: 0, ok: 0, failed: 0, bars: 0, unresolved: 0, lastError: null, lastAt: null };
  }

  _loadMap() {
    if (this._map) return this._map;
    try { this._map = (require('./safe-write').readJsonSync(MAP_FILE(), { fallback: null }) || {}).map || {}; }
    catch (e) { this._map = {}; this._stats.lastError = `instrument map unreadable: ${e.message}`; }
    return this._map;
  }

  /**
   * Symbol → what Dhan's chart endpoints need.
   *
   * Returns null rather than a guess. `NIFTY` is the index, not the stock: an index
   * and an equity with the same name are different securities on different segments,
   * and the index table is consulted first because that is what every caller in this
   * repo means by the word.
   */
  resolve(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    if (!sym) return null;
    if (INDEX[sym]) return { symbol: sym, securityId: String(INDEX[sym].id), segment: INDEX[sym].seg, instrument: 'INDEX', kind: 'index' };
    const row = this._loadMap()[sym];
    const id = row && row.equity && row.equity.securityId;
    if (!id) { this._stats.unresolved++; return null; }
    return { symbol: sym, securityId: String(id), segment: 'NSE_EQ', instrument: 'EQUITY', kind: 'equity' };
  }

  /**
   * An OPTION contract → what the chart endpoints need.
   *
   * Resolved from Dhan's own contract master (dhan-contracts.js), not from a live
   * chain, so it works for any listed expiry and for a symbol the sweep has not
   * reached yet — and it covers index options (OPTIDX) and stock options (OPTSTK)
   * with the same call.
   *
   * The segment is taken from the contract's EXCHANGE, never assumed: SENSEX and
   * BANKEX options are BSE_FNO while everything else here is NSE_FNO, and asking BSE
   * for an NSE security id returns somebody else's contract rather than an error.
   *
   * `expiry` may be omitted, and then the nearest listed one is used. A strike that is
   * not listed returns null — the nearest listed strike is NOT substituted, because a
   * chart labelled 23200 PE that is actually 23250 PE is worse than no chart.
   */
  resolveOption(symbol, { expiry = null, strike, type } = {}) {
    const sym = String(symbol || '').trim().toUpperCase();
    const want = String(type || '').trim().toUpperCase();
    const k = Number(strike);
    if (!sym || (want !== 'CE' && want !== 'PE') || !Number.isFinite(k)) return null;
    let rows;
    try { rows = require('./dhan-contracts').contracts(sym); }
    catch (e) { this._stats.lastError = `contract master: ${e.message}`; return null; }
    if (!rows.length) return null;
    const exp = expiry || [...new Set(rows.map((r) => r.expiry))].sort()[0];
    const row = rows.find((r) => r.expiry === exp && r.option_type === want && Number(r.strike_price) === k);
    if (!row || !row.securityId) { this._stats.unresolved++; return null; }
    return {
      symbol: sym, securityId: String(row.securityId),
      segment: row.exchange === 'BSE' ? 'BSE_FNO' : 'NSE_FNO',
      instrument: row.instrument,                 // OPTIDX or OPTSTK, from the master
      kind: 'option', expiry: exp, strike: k, type: want, lot: row.lot_size,
    };
  }

  /**
   * Every F&O stock this module can resolve to a Dhan security id, sorted.
   *
   * Read through the same `_loadMap()` every other caller uses — deliberately NOT a
   * `require()` of the JSON. A `require()` of a data file caches it for the life of the
   * process, so a map rebuilt by `tools/dhan-map-instruments.js` would not be seen until
   * a restart, and a missing map would throw at boot instead of degrading to "no stocks,
   * indices still work".
   */
  symbols() { return Object.keys(this._loadMap()).sort(); }

  /** Every listed expiry for an underlying, nearest first. */
  expiries(symbol) {
    try {
      const rows = require('./dhan-contracts').contracts(symbol);
      return [...new Set(rows.map((r) => r.expiry))].sort();
    } catch (_) { return []; }
  }

  /** Every listed strike for one underlying and expiry, ascending. */
  strikes(symbol, expiry = null) {
    try {
      const rows = require('./dhan-contracts').contracts(symbol);
      const exp = expiry || [...new Set(rows.map((r) => r.expiry))].sort()[0];
      return [...new Set(rows.filter((r) => r.expiry === exp).map((r) => Number(r.strike_price)))]
        .filter(Number.isFinite).sort((a, b) => a - b);
    } catch (_) { return []; }
  }

  async _post(pathname, body) {
    const t = await auth.ensureValid();
    if (!t || !t.token) throw Object.assign(new Error(`Dhan token unavailable: ${(t && t.reason) || 'unknown'}`), { code: 'NO_TOKEN' });
    return rate.run('data', DATA_GAP_MS(), async () => {
      this._stats.calls++;
      this._stats.lastAt = new Date(this.now()).toISOString();
      const r = await this.fetchImpl(`${BASE()}${pathname}`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'access-token': t.token, 'client-id': CLIENT() },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS()),
      });
      const text = await r.text();
      let json = null;
      try { json = JSON.parse(text); } catch (e) {
        this._stats.jsonParseErrors = (this._stats.jsonParseErrors || 0) + 1;
        if (this._stats.jsonParseErrors === 1) console.error("[dhan-history] JSON.parse failed: " + (e && e.message));
        /* reported below with the status */
      }
      if (r.status < 200 || r.status >= 300) {
        const why = (json && (json.errorMessage || json.message)) || text.slice(0, 160);
        this._stats.failed++;
        this._stats.lastError = `${pathname} ${r.status}: ${why}`;
        const rateHit = r.status === 429 || /rate|too many|\b805\b/i.test(String(why));
        if (rateHit) rate.noteRefusal('data');
        throw Object.assign(new Error(this._stats.lastError), { code: rateHit ? 'DHAN_RATE' : 'DHAN_HTTP', status: r.status });
      }
      this._stats.ok++;
      return json;
    }, { priority: this.priority });
  }

  /**
   * Six parallel arrays → one row per bar, oldest first.
   *
   * A bar is dropped if its close is not a number. Dhan has never sent one in what
   * was measured, but a hole filled with zero becomes a 100% loss in a backtest, and
   * that is a worse outcome than a short series.
   */
  _rows(json, fromDay, toDay) {
    const d = (json && json.data) || json || {};
    const ts = d.timestamp || [];
    const out = [];
    for (let i = 0; i < ts.length; i++) {
      const sec = Number(ts[i]);
      if (!Number.isFinite(sec)) continue;
      const ms = sec > 1e12 ? sec : sec * 1000;     // seconds is what Dhan sends; tolerate ms
      const day = dayStr(ms);
      if (fromDay && day < fromDay) continue;
      if (toDay && day > toDay) continue;           // the exclusive-toDate trim, see the header
      const close = num(d.close && d.close[i]);
      if (close === null) continue;
      out.push({
        ts: ms,
        day,
        time: new Date(ms + IST_MS).toISOString().slice(11, 19),
        open: num(d.open && d.open[i]),
        high: num(d.high && d.high[i]),
        low: num(d.low && d.low[i]),
        close,
        volume: num(d.volume && d.volume[i]),
        oi: num(d.open_interest && d.open_interest[i]),
      });
    }
    out.sort((a, b) => a.ts - b.ts);
    this._stats.bars += out.length;
    return out;
  }

  /**
   * Intraday candles. `interval` is Dhan's: '1', '5', '15', '25', '60' minutes.
   *
   * `from` and `to` are IST day strings; `to` defaults to `from`. One call can span
   * several days, which Upstox could not do — 464 bars came back for a two-day range.
   */
  async intraday(symbol, { interval = '1', from = null, to = null, oi = false } = {}) {
    const id = typeof symbol === 'object' ? symbol : this.resolve(symbol);
    if (!id) throw Object.assign(new Error(`Dhan: no securityId for ${symbol}`), { code: 'UNRESOLVED' });
    const f = from || dayStr(this.now());
    const t = to || f;
    /* 2026-09-30: Dhan refused EVERY candle call from 09:35 (429 "may result in the user
       being blocked"). While Dhan is refusing, 1-minute candles come from Upstox (a
       separate account; the read-only analytics token) — the same exchange candles, so no
       caller has to know. Dhan is tried again as soon as its lane stops refusing. */
    const lane = (() => { try { return rate.stats().data || null; } catch (_) { return null; } })();
    /* "Dhan is refusing": 2+ refusals in a row, OR a refusal in the last 5 min with a queue
       building (right after a restart the streak starts at 0 while the queue fills up) */
    const recent = lane && lane.lastRefusalAt && Date.now() - Date.parse(lane.lastRefusalAt) < 300e3;
    const refusing = !!(lane && (lane.refusedInARow >= 2 || (recent && (lane.queued || 0) >= 5)));
    if (String(interval) === '1' && refusing && !this.noUpstoxFallback) {
      const up = (await this._upstox1m(id, f, t)) || (await this._fivepaisa1m(id, f, t));
      if (up) return up;
      /* Upstox could not answer either: do not join a long queue on a lane Dhan keeps
         refusing (each wait there is up to a minute) — say so at once, the caller retries */
      if ((lane.queued || 0) >= 5) {
        this._stats.restingRefused = (this._stats.restingRefused || 0) + 1;
        throw Object.assign(new Error(`Dhan refusing (${lane.refusedInARow} in a row, ${lane.queued} queued) and Upstox / 5paisa could not answer${this._stats.lastUpstoxError ? ': ' + this._stats.lastUpstoxError : ''}`), { code: 'DHAN_RESTING' });
      }
    }
    try { return await this._intradayDhan(id, { interval, f, t, oi }); }
    catch (e) {
      if (e && e.code === 'DHAN_RATE' && String(interval) === '1' && !this.noUpstoxFallback) { const up = (await this._upstox1m(id, f, t)) || (await this._fivepaisa1m(id, f, t)); if (up) return up; }
      throw e;
    }
  }

  /** Upstox 1-min candles for a Dhan id, in this file's row shape — or null when Upstox cannot. */
  async _upstox1m(id, from, to) {
    try {
      const key = await require('./upstox-tick-feed').resolveKey(id.segment, id.securityId);
      const U = require('./upstox-candles').shared();
      if (!key || !U || !U.enabled()) return null;
      const rows = await U.minutesByKey(key, from, to);
      this._stats.upstoxFallback = (this._stats.upstoxFallback || 0) + 1; this._stats.bars += rows.length;
      return rows;
    } catch (e) { this._stats.upstoxFallbackFailed = (this._stats.upstoxFallbackFailed || 0) + 1; this._stats.lastUpstoxError = e.message; return null; }
  }

  /** 5paisa 1-min candles (third broker, only when the owner has set it up in .env) — or null */
  async _fivepaisa1m(id, from, to) {
    try {
      const F = require('./fivepaisa').shared(); if (!F) return null;
      const rows = await F.minutes(id.segment, Number(id.securityId), from, to);
      this._stats.fivepaisaFallback = (this._stats.fivepaisaFallback || 0) + 1; this._stats.bars += rows.length;
      return rows;
    } catch (e) { this._stats.fivepaisaFailed = (this._stats.fivepaisaFailed || 0) + 1; this._stats.lastFivepaisaError = e.message; return null; }
  }

  async _intradayDhan(id, { interval, f, t, oi }) {

    /* THE WINDOW IS THE LIMIT, AND DHAN REPORTS IT AS A RATE ERROR.
       Measured 2026-09-25: 2026-09-01..09-05 returned 1500 bars over 4 trading days,
       while 2026-08-01..08-31 answered
         429 "Too many requests on server from single user breaching rate limits"
       and left the next call refused too. Nothing was breaching a rate; the range was
       too wide. A caller asking for a month would therefore see a rate error, slow
       down, and get the same answer for ever. So the range is cut here into windows
       the endpoint accepts, and the pieces are joined. */
    const out = [];
    /* 03-10-2026: a window made only of weekend / NSE-holiday days has no candles — not asked
       (measured: the EMA warm-up asked "Fri holiday + Sat" 190+ times after one Saturday start) */
    const CC = (() => { try { return require('./candle-day-cache').shared(); } catch (_) { return null; } })();
    let cursor = f;
    while (cursor <= t) {
      const end = plusDays(cursor, INTRADAY_WINDOW_DAYS - 1);
      const stop = end > t ? t : end;
      if (CC && CC.noTradingDayIn(cursor, stop)) {
        this._stats.closedSkipped = (this._stats.closedSkipped || 0) + 1; CC.noteSkip('dhan-history');
        cursor = plusDays(stop, 1); continue;
      }
      const j = await this._post('/v2/charts/intraday', {
        securityId: id.securityId, exchangeSegment: id.segment, instrument: id.instrument,
        interval: String(interval), oi: !!oi, fromDate: cursor, toDate: plusDays(stop, 1),
      });
      out.push(...this._rows(j, cursor, stop));
      cursor = plusDays(stop, 1);
    }
    out.sort((a, b) => a.ts - b.ts);
    return out;
  }

  /** Daily candles between two IST day strings, both inclusive (see the header on toDate). */
  async daily(symbol, { from, to = null, oi = false, expiryCode = 0 } = {}) {
    const id = typeof symbol === 'object' ? symbol : this.resolve(symbol);
    if (!id) throw Object.assign(new Error(`Dhan: no securityId for ${symbol}`), { code: 'UNRESOLVED' });
    const t = to || dayStr(this.now());
    const j = await this._post('/v2/charts/historical', {
      securityId: id.securityId, exchangeSegment: id.segment, instrument: id.instrument,
      expiryCode, oi: !!oi, fromDate: from, toDate: plusDays(t, 1),
    });
    return this._rows(j, from, t);
  }

  /**
   * The shape Upstox callers already read: `[timestamp, o, h, l, c, v, oi]`, NEWEST FIRST.
   *
   * orb-scanner.js and the offline tools were written against that array, and the
   * cheapest honest migration is to answer in it rather than to rewrite three
   * consumers. The timestamp is an ISO string with the +05:30 offset, as Upstox sent.
   */
  async candlesUpstoxShape(symbol, { interval = '1', from = null, to = null, daily = false } = {}) {
    const rows = daily ? await this.daily(symbol, { from, to }) : await this.intraday(symbol, { interval, from, to });
    return rows.slice().reverse().map((r) => [
      new Date(r.ts + IST_MS).toISOString().replace('Z', '+05:30'),
      r.open, r.high, r.low, r.close, r.volume, r.oi === null ? 0 : r.oi,
    ]);
  }

  /**
   * One complete day for a symbol — open, high, low, close, volume — from the DAILY
   * endpoint, which is the only source here that covers the whole session.
   *
   * Use this and not `intraday()` whenever the answer is a statistic about the day.
   * See the header: an equity's intraday series ends at 15:15, and RELIANCE's low on
   * 2026-09-24 was set after that.
   */
  async dayOHLC(symbol, day) {
    const rows = await this.daily(symbol, { from: day, to: day });
    return rows.length ? rows[0] : null;
  }

  /** Where Dhan's intraday coverage stops, per segment — measured, see the header. */
  intradayCoverage(kind = 'equity') {
    return kind === 'index'
      ? { lastBar: '15:29', coversTo: '15:30', complete: true }
      : { lastBar: '15:14', coversTo: '15:15', complete: false, note: 'the last 15 minutes of the equity session are absent from Dhan intraday; use dayOHLC() for a whole-day statistic' };
  }

  status() {
    return { source: 'dhan-history', mapped: Object.keys(this._loadMap()).length, ...this._stats, lanes: rate.stats() };
  }
}

module.exports = DhanHistory;
module.exports.DhanHistory = DhanHistory;
module.exports.INDEX = INDEX;
