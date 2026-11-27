'use strict';
/**
 * dhan-connector — index prices and index option chains from Dhan, in the shape the
 * engines already read, with the order path bolted shut.
 *
 * WHY IT COPIES THE OLD SHAPE
 *
 *   Every index engine reads `{ spotPrice, atmStrike, strikes:[{strike, ce, pe}], … }`
 *   with a leg of `{ ltp, oi, changeOI, volume, iv, bid, ask, delta… }`. That shape is
 *   the contract; the broker underneath it is not. Translating here means the strangle
 *   engine, the gamma-blast detector and the dashboards do not learn that anything
 *   changed — and yesterday's records stay comparable with today's.
 *
 * THE IDENTIFIERS WERE MEASURED, NOT ASSUMED (2026-09-24, from Dhan's own master)
 *
 *   index quote   NIFTY 13 · BANKNIFTY 25 · FINNIFTY 27 · MIDCPNIFTY 442   (NSE, seg I)
 *                 SENSEX 51 · BANKEX 69                                     (BSE, seg I)
 *   option chain  the same index id with UnderlyingSeg IDX_I — verified live against
 *                 the expiry list and a full chain, not taken from documentation.
 *
 * ORDERS
 *
 *   placeOrder THROWS unless TRADE_MODE=live AND DHAN_ORDERS_ENABLED=true. Both are
 *   off. This is the rule docs/078 exists for: in 2026-07 a shortened Upstox token
 *   silently promoted this bot from a connector that could not trade to one that
 *   could. A connector must never gain the ability to trade by accident.
 */
const auth = require('./dhan-auth');
const rate = require('./dhan-rate');
const contractName = require('./contract-name');   // records each Dhan expiry list (docs/252: expiry only from Dhan)

const BASE = () => String(process.env.DHAN_BASE_URL || 'https://api.dhan.co').replace(/\/+$/, '');
const CLIENT = () => String(process.env.DHAN_CLIENT_CODE || process.env.DHAN_CLIENT_ID || '').trim();
const TIMEOUT_MS = () => Number(process.env.DHAN_TIMEOUT_MS || 20000);
const CHAIN_GAP_MS = () => Number(process.env.DHAN_CHAIN_MIN_GAP_MS || 3100);
/* T68 (2026-10-12): INDEX CHAINS GO FIRST WHEN THEY ARE DUE — without raising the rate.
   The chain lane (dhan-rate 'chain') is ONE lane for the account: the 210-stock sweep and the
   index chains share one request per 3.1 s. An index chain older than DHAN_INDEX_CHAIN_DUE_MS
   (default 15 s) asks for the lane's high-priority queue, so it is the NEXT call after the
   one in flight instead of waiting behind the sweep; the sweep yields that slot. The gap
   between starts is the lane's own and is unchanged, so the total rate cannot rise.
   Fairness bound: at most DHAN_INDEX_CHAIN_HIGH_PER_WINDOW (default 3) high grants per
   due window, so index chains can take at most 3 × 3.1 s of every 15 s and the sweep keeps
   the rest. A fresh (not-due) index chain waits in the ordinary FIFO queue as before. */
const INDEX_CHAIN_DUE_MS = () => Math.max(1000, Number(process.env.DHAN_INDEX_CHAIN_DUE_MS) || 15000);
const INDEX_CHAIN_HIGH_PER_WINDOW = () => Math.max(0, Number(process.env.DHAN_INDEX_CHAIN_HIGH_PER_WINDOW ?? 3) || 0);
const QUOTE_GAP_MS = () => Number(process.env.DHAN_QUOTE_MIN_GAP_MS || 1100);
/* Dhan allows 5 data requests a second; 220 ms keeps a margin under that. The
   option high/low backfill walks many legs in a loop, so this floor is what stops
   a loop from becoming a block. */
const DATA_GAP_MS = () => Number(process.env.DHAN_DATA_MIN_GAP_MS || 220);
/* T159 L0 (owner data budget 2026-10-13, docs/251 §7): outside the session — before 09:00 or from 15:35 IST on a trading
   day, all day on a weekend or NSE holiday — the market does not move, yet pages and timers kept asking: MEASURED
   2026-10-13, 9,198 of the bot's 52,448 lane calls (17 %) were made outside 09:15-15:30. While closed, a chain, an index
   quote or a REST basket quote that ARRIVED less than DHAN_CLOSED_REUSE_MS ago (default 10 min) is handed back instead
   of asking again. Verified exchange hours take precedence over the historical
   09:00-15:35 fallback; preopen through close+5min uses normal lane gaps. */
const CLOSED_REUSE_MS = () => Math.max(0, Number(process.env.DHAN_CLOSED_REUSE_MS ?? 600000) || 0);
function marketClosedAt(ms) {
  const ist = new Date(ms + 330 * 60000);
  const dow = ist.getUTCDay(), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const calendar = require('./market-calendar');
  const exchange = typeof calendar.exchangeSessionAt === 'function' ? calendar.exchangeSessionAt(ms) : null;
  if (exchange && exchange.hoursVerified && exchange.tradingDay) {
    const minuteOf = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
    return m < minuteOf(exchange.open) - 15 || m >= minuteOf(exchange.close) + 5;
  }
  if (dow === 0 || dow === 6) return true;
  let hol = null;
  try { hol = require('./market-calendar').holidayName(ist.toISOString().slice(0, 10)); } catch (e) { noteCatch('market-calendar (closed reuse: treated as a trading day)', e); }
  if (hol) return true;
  return m < 9 * 60 || m >= 15 * 60 + 35;
}
/* T159 L2 (same order): an option the WebSocket feed is SUBSCRIBED to but has never sent a packet for has not traded
   today — its last price cannot have moved (a trade would arrive as a packet, and the feed then answers it). Its REST
   basket quote is reused for DHAN_SILENT_REUSE_MS (default 60 s) instead of 5 s. Ids the feed is NOT subscribed to (the
   90 % budget refused them) or that once had a packet keep the normal window. */
const SILENT_REUSE_MS = () => Math.max(0, Number(process.env.DHAN_SILENT_REUSE_MS ?? 60000) || 0);
/** the reuse window for one lane gap: the gap itself while open, CLOSED_REUSE_MS while closed */
const reuseFor = (gapMs, nowMs) => (marketClosedAt(nowMs) ? Math.max(gapMs, CLOSED_REUSE_MS()) : gapMs);
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const istDay = (ms = Date.now()) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);

/* LOGGED CATCH (PERF-DEBT batch 1, 2026-10-11). A catch that used to swallow silently
   calls this instead: it COUNTS per tag and logs the first failure, then at most one
   line per tag per 10 minutes with the running count — quote polling is a hot path and
   must not flood the log. It changes nothing the caller decides: every site keeps its
   old fallback. Counts are readable as noteCatch.counts (and per-connector in _stats). */
function noteCatch(tag, err) {
  const m = noteCatch.counts || (noteCatch.counts = Object.create(null));
  const r = m[tag] || (m[tag] = { count: 0, lastLogAt: 0, lastAt: null, lastError: null });
  r.count++;
  r.lastAt = new Date().toISOString();
  r.lastError = String((err && err.message) || err).slice(0, 200);
  const now = Date.now();
  if (r.count === 1 || now - r.lastLogAt >= 10 * 60 * 1000) {
    r.lastLogAt = now;
    console.warn(`[dhan] caught ${tag}: ${r.lastError} (x${r.count})`);
  }
}

/** Verified against Dhan's scrip master on 2026-09-24. */
const INDEX = {
  NIFTY:      { id: 13,  exch: 'NSE', quoteSeg: 'IDX_I', chainSeg: 'IDX_I' },
  BANKNIFTY:  { id: 25,  exch: 'NSE', quoteSeg: 'IDX_I', chainSeg: 'IDX_I' },
  FINNIFTY:   { id: 27,  exch: 'NSE', quoteSeg: 'IDX_I', chainSeg: 'IDX_I' },
  MIDCPNIFTY: { id: 442, exch: 'NSE', quoteSeg: 'IDX_I', chainSeg: 'IDX_I' },
  SENSEX:     { id: 51,  exch: 'BSE', quoteSeg: 'IDX_I', chainSeg: 'IDX_I' },
  BANKEX:     { id: 69,  exch: 'BSE', quoteSeg: 'IDX_I', chainSeg: 'IDX_I' },
};

/**
 * Which index is this caller asking for?
 *
 * MEASURED 2026-09-24: a plain `k.includes(name)` scan returned NIFTY for
 * "BANKNIFTY" — because "BANKNIFTY" does contain "NIFTY", and NIFTY came first in
 * the table. Dhan's own reply was correct; the name resolution was not, and three
 * indices silently reported the Nifty's price. The same class of bug as a company
 * name claiming its sibling's news (docs/178).
 *
 * So: an exact name wins, then a known vendor alias, then containment with the
 * LONGEST name first. Nothing else resolves — an unknown key returns null and is
 * reported as such, never quietly given somebody else's price.
 */
const INDEX_ALIAS = {
  'NIFTY 50': 'NIFTY', NIFTY50: 'NIFTY', 'NIFTY BANK': 'BANKNIFTY', NIFTYBANK: 'BANKNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY', 'NIFTY FINANCIAL SERVICES': 'FINNIFTY',
  'NIFTY MID SELECT': 'MIDCPNIFTY', 'NIFTY MIDCAP SELECT': 'MIDCPNIFTY',
  'BSE SENSEX': 'SENSEX', 'S&P BSE SENSEX': 'SENSEX', 'BSE BANKEX': 'BANKEX',
};
function resolveIndex(key) {
  const k = String(key || '').toUpperCase().trim();
  if (!k) return null;
  if (INDEX[k]) return k;
  const tail = k.includes('|') ? k.split('|').pop().trim() : k;
  if (INDEX[tail]) return tail;
  if (INDEX_ALIAS[tail]) return INDEX_ALIAS[tail];
  for (const [alias, name] of Object.entries(INDEX_ALIAS)) if (tail === alias) return name;
  /* longest first, so BANKNIFTY is tested before NIFTY */
  const names = Object.keys(INDEX).sort((a, b) => b.length - a.length);
  for (const n of names) if (tail === n || new RegExp(`(^|[^A-Z])${n}([^A-Z]|$)`).test(tail)) return n;
  return null;
}

class DhanConnector {
  constructor(config = {}) {
    this.config = config;
    this.connected = false;
    this.name = 'dhan';
    this.now = config.now || (() => Date.now());
    this.fetchImpl = config.fetchImpl || ((...a) => fetch(...a));
    this.tokenProvider = config.tokenProvider || (() => auth.ensureValid());
    this._chainCache = {};        // inst → { at, data, promise }
    this._quoteCache = new Map(); // inst → { at, price }
    this._expiry = new Map();     // inst → { day, list }
    this._lastChainAt = 0; this._chainQueue = Promise.resolve();
    this._chainWait = {};         // inst → { reads, highReads, lastWaitMs, maxWaitMs, sumWaitMs } (T68)
    this._highGrants = [];        // epoch ms of recent high-priority index-chain grants (fairness bound)
    /* Optional listener, called once per chain that ARRIVED from the broker (never for a
       cached read): (inst, chain, { at, waitMs, priority }). server.js uses it to observe
       index-chain freshness wherever the chain was asked for (T68). */
    this.onChainArrival = null;
    this._lastQuoteAt = 0; this._quoteQueue = Promise.resolve();
    this._lastDataAt = 0; this._dataQueue = Promise.resolve();
    /* server.js reaches for `live.client._post('/v2/charts/intraday', …)` in seven
       places — the option high/low backfill, the last-session high/low walk, the
       gamma paths. Without this the move to Dhan would have thrown
       "cannot read properties of undefined" on the first candle read after the open. */
    this.client = { _post: (p, b) => this._clientPost(p, b) };
    this._stats = { chainCalls: 0, quoteCalls: 0, failed: 0, cached: 0, waitedMs: 0, lastError: null };
  }

  /* ── plumbing ─────────────────────────────────────────────────────────── */

  async _token() {
    const t = await this.tokenProvider();
    if (!t || !t.ok || !t.token) {
      const e = new Error(`Dhan not connected — ${(t && t.message) || 'no usable token'}`);
      e.code = 'DHAN_AUTH';
      throw e;
    }
    return t.token;
  }

  async _post(pathname, body) {
    const token = await this._token();
    const r = await this.fetchImpl(`${BASE()}${pathname}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'access-token': token, 'client-id': CLIENT() },
      body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS()),
    });
    const text = await r.text();
    let json = null, parseErr = null; try { json = JSON.parse(text); } catch (e) { parseErr = e; }
    if (r.status < 200 || r.status >= 300) {
      const why = (json && (json.errorMessage || json.message)) || String(text).slice(0, 160);
      const e = new Error(`Dhan ${pathname} ${r.status}: ${why}`);
      const rateHit = r.status === 429 || /rate|too many|\b805\b/i.test(String(why));
      if (rateHit) { rate.noteRefusal(pathname.includes('optionchain') ? 'chain' : pathname.includes('marketfeed') ? 'quote' : 'data'); }
      e.code = rateHit ? 'DHAN_RATE' : 'DHAN_HTTP';
      this._stats.failed++; this._stats.lastError = e.message;
      throw e;
    }
    if (parseErr) this._noteNonJson('POST', pathname, r.status, text, parseErr);
    return json;
  }

  /** a 2xx answer whose body is not JSON: the caller still gets null (unchanged), but it is counted and logged */
  _noteNonJson(method, pathname, status, text, err) {
    this._stats.nonJsonBody = (this._stats.nonJsonBody || 0) + 1;
    this._stats.lastNonJson = `${method} ${pathname} ${status}: ${String(text).slice(0, 80)}`;
    noteCatch(`non-json-2xx ${method} ${pathname}`, err);
  }

  async _get(pathname) {
    const token = await this._token();
    const r = await this.fetchImpl(`${BASE()}${pathname}`, {
      headers: { Accept: 'application/json', 'access-token': token, 'client-id': CLIENT() },
      signal: AbortSignal.timeout(TIMEOUT_MS()),
    });
    const text = await r.text();
    let json = null, parseErr = null; try { json = JSON.parse(text); } catch (e) { parseErr = e; }
    if (r.status < 200 || r.status >= 300) {
      const e = new Error(`Dhan ${pathname} ${r.status}: ${(json && (json.errorMessage || json.message)) || String(text).slice(0, 140)}`);
      e.code = 'DHAN_HTTP';
      this._stats.failed++; this._stats.lastError = e.message;
      throw e;
    }
    if (parseErr) this._noteNonJson('GET', pathname, r.status, text, parseErr);
    return json;
  }

  /**
   * ONE quote request at a time, never faster than the floor.
   *
   * MEASURED THE HARD WAY, 2026-09-24: three single-index calls followed by one
   * multi-index call — four requests inside about four seconds — earned
   * "805: Too many requests. Further requests may result in the user being blocked."
   * Each path had its own spacing and neither knew about the other, which is not
   * spacing at all. Every quote now queues through here, whatever the caller.
   */
  /* 2026-09-29: the floor is now counted from the END of the previous quote call, not
     its start. With start-to-start spacing a slow answer followed by a fast one reached
     Dhan closer than 1 s apart — 28 × 805 in one session, each pausing the EMA scanner
     30 s. Same lane, same order; the gap simply starts when the answer is back. */
  _serialiseQuote(fn) {
    return rate.run('quote', QUOTE_GAP_MS(), async () => {
      try { return await fn(); } finally { rate.penalise('quote', 0); }
    });
  }

  /** One chain request at a time, never faster than Dhan's floor. */
  /* THE SAME LANE the 210-stock sweep uses: one account, one queue (dhan-rate.js). */
  _serialiseChain(fn, opts) { return rate.run('chain', CHAIN_GAP_MS(), fn, opts); }

  /** T68: should this index chain jump the ordinary queue? Due (older than the due window,
      or never read) AND under the per-window grant cap. Pure decision + bookkeeping. */
  _indexChainPriority(inst) {
    const due = INDEX_CHAIN_DUE_MS();
    const last = this.lastChainAt(inst);
    if (last !== null && this.now() - last < due) return null;
    const t = Date.now();
    this._highGrants = this._highGrants.filter((x) => t - x < due);
    if (this._highGrants.length >= INDEX_CHAIN_HIGH_PER_WINDOW()) return null;
    this._highGrants.push(t);
    return 'high';
  }

  /** T68: per-index chain freshness and how long each read waited in the shared lane. */
  chainAges() {
    const out = {};
    const insts = new Set([...Object.keys(this._chainCache), ...Object.keys(this._chainWait)]);
    for (const inst of insts) {
      const at = this.lastChainAt(inst);
      const w = this._chainWait[inst] || null;
      out[inst] = {
        lastChainAt: at,
        ageSec: at === null ? null : Math.round((this.now() - at) / 100) / 10,
        reads: w ? w.reads : 0,
        highPriorityReads: w ? w.highReads : 0,
        lastWaitMs: w ? w.lastWaitMs : null,
        maxWaitMs: w ? w.maxWaitMs : null,
        avgWaitMs: w && w.reads ? Math.round(w.sumWaitMs / w.reads) : null,
      };
    }
    return out;
  }

  /**
   * The candle shim, and the happy accident behind it.
   *
   * server.js sends { securityId, exchangeSegment, instrument, interval, oi, fromDate,
   * toDate } and expects { timestamp[], open[], high[], low[], close[], volume[] }.
   * That request shape is DHAN'S OWN — the code was written for Dhan, and the Upstox
   * connector carried a translation layer to fake it. Measured 2026-09-25 against the
   * live API: /v2/charts/intraday answers with exactly those six parallel arrays
   * (375 one-minute candles for a full session). So there is nothing to translate.
   *
   * A failure returns EMPTY ARRAYS, because every caller already treats "no candles"
   * as a normal outcome and this path must never take the server down. It is not
   * silent: the reason is counted and kept in status().
   */
  async _clientPost(pathname, body = {}) {
    const empty = { timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
    const isIntraday = String(pathname).includes('charts/intraday');
    const isHistorical = String(pathname).includes('charts/historical');
    /* T22 (2026-11-27): server.js stock-option chain asks
       live.client._post('/v2/marketfeed/quote', { [seg]: ids }) for UCL/LCL/52W, which the
       chain does not carry; it always failed with "no shim". The shim is deliberate and
       small: the request shape and the reply are DHAN'S OWN ({ data: { [seg]: {id: quote} } }),
       so nothing is translated; it rides the shared quote lane (1 req/s, dhan-rate.js) like
       every other quote; exactly one segment and 1..1000 numeric ids, anything else throws. */
    if (String(pathname) === '/v2/marketfeed/quote') {
      const segs = Object.keys(body || {});
      const ids = segs.length === 1 && Array.isArray(body[segs[0]]) ? body[segs[0]].map(Number).filter(Number.isFinite) : [];
      if (segs.length !== 1 || !ids.length || ids.length > 1000) {
        const e = new Error('Dhan connector: quote shim takes exactly one segment with 1..1000 numeric ids');
        e.code = 'BAD_QUOTE_REQUEST';
        throw e;
      }
      const seg = String(segs[0]).toUpperCase();
      return this._serialiseQuote(() => {
        this._stats.quoteCalls = (this._stats.quoteCalls || 0) + 1;
        return this._post('/v2/marketfeed/quote', { [seg]: ids });
      });
    }
    if (!isIntraday && !isHistorical) {
      const e = new Error(`Dhan connector: no shim for "${pathname}" — add one deliberately rather than guessing what it should return`);
      e.code = 'NO_SHIM';
      throw e;
    }
    /* 2026-10-03: a finished day's candles never change — asked once, then served from memory;
       a weekend / NSE-holiday day is not asked at all (candle-day-cache.js, measured on the Data Panel) */
    const CC = (() => { try { return require('./candle-day-cache').shared(); } catch (_) { return null; } })();
    const copy = (r) => ({ timestamp: r.timestamp.slice(), open: r.open.slice(), high: r.high.slice(), low: r.low.slice(), close: r.close.slice(), volume: r.volume.slice() });
    if (CC && CC.closedDay(body)) { this._stats.candleSkippedClosed = (this._stats.candleSkippedClosed || 0) + 1; return { ...empty }; }
    const hit = CC ? CC.get(pathname, body) : null;
    if (hit) { this._stats.candleFromCache = (this._stats.candleFromCache || 0) + 1; return copy(hit); }
    /* 2026-09-30: Dhan refused every candle call from 09:35. While the data lane keeps
       refusing, 1-minute candles come from Upstox (read-only analytics token) in Dhan's
       own shape — server.js never has to know. Dhan is used again once it answers. */
    const oneMin = isIntraday && String(body.interval || '1') === '1';
    if (oneMin && this._dataLaneRefusing()) {
      const up = (await this._upstoxCandles(body)) || (await this._fivepaisaCandles(body)); if (up) return up;
      /* Upstox could not answer either: no point joining a long queue Dhan keeps refusing */
      let q = 0; try { q = rate.stats().data.queued || 0; } catch (e) { noteCatch('rate-stats-queued (q stays 0)', e); }
      if (q >= 5) { this._stats.candleFailed = (this._stats.candleFailed || 0) + 1; this._stats.lastCandleNote = `${body.securityId || '?'}: Dhan refusing and Upstox could not answer`; return empty; }
    }
    try {
      /* identical requests in flight share one Dhan call (measured: 109 calls for 39 days on a start) */
      const ask = () => this._serialiseData(() => {
        this._stats.candleCalls = (this._stats.candleCalls || 0) + 1;
        return this._post(isIntraday ? '/v2/charts/intraday' : '/v2/charts/historical', body);
      });
      const j = CC && CC.once ? await CC.once(pathname, body, ask) : await ask();
      const d = (j && j.data && j.data.timestamp) ? j.data : j;
      if (!d || !Array.isArray(d.timestamp)) {
        this._stats.candleEmpty = (this._stats.candleEmpty || 0) + 1;
        this._stats.lastCandleNote = `no timestamp array for security ${body.securityId} (${body.exchangeSegment})`;
        return empty;
      }
      const out = { timestamp: d.timestamp, open: d.open || [], high: d.high || [], low: d.low || [],
               close: d.close || [], volume: d.volume || [] };
      if (CC) { CC.put(pathname, body, copy(out)); return copy(out); }   // a shared answer: each caller gets its own arrays
      return out;
    } catch (e) {
      if (oneMin && e && e.code === 'DHAN_RATE') { const up = (await this._upstoxCandles(body)) || (await this._fivepaisaCandles(body)); if (up) return up; }
      this._stats.candleFailed = (this._stats.candleFailed || 0) + 1;
      this._stats.lastCandleNote = `${body.securityId || '?'}: ${e.message}`;
      return empty;
    }
  }

  _dataLaneRefusing() {
    try {
      const L = rate.stats().data; if (!L) return false;
      const recent = L.lastRefusalAt && Date.now() - Date.parse(L.lastRefusalAt) < 300e3;
      return L.refusedInARow >= 2 || !!(recent && (L.queued || 0) >= 5);
    } catch (_) { return false; }
  }

  /** Upstox 1-min candles in Dhan's six-array shape, or null when Upstox cannot answer.
      A 30 s cache per request keeps server.js's loops inside Upstox's budget. */
  async _upstoxCandles(body) {
    const seg = String(body.exchangeSegment || '').toUpperCase(), id = Number(body.securityId);
    const fromS = String(body.fromDate || ''), toS = String(body.toDate || body.fromDate || '');
    const from = fromS.slice(0, 10), to = toS.slice(0, 10) < from ? from : toS.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !Number.isFinite(id)) return null;
    this._upCache = this._upCache || new Map();
    const ck = `${seg}:${id}:${fromS}:${toS}`, hit = this._upCache.get(ck);
    if (hit && Date.now() - hit.at < 30e3) return hit.v;
    try {
      const key = await require('./upstox-tick-feed').resolveKey(seg, id);
      const U = require('./upstox-candles').shared();
      if (!key || !U || !U.enabled()) return null;
      let rows = await U.minutesByKey(key, from, to);
      if (fromS.length > 10) rows = rows.filter((r) => `${r.day} ${r.time}` >= fromS);
      if (toS.length > 10) rows = rows.filter((r) => `${r.day} ${r.time}` <= toS);
      const v = { timestamp: rows.map((r) => Math.floor(r.ts / 1000)), open: rows.map((r) => r.open), high: rows.map((r) => r.high),
                  low: rows.map((r) => r.low), close: rows.map((r) => r.close), volume: rows.map((r) => r.volume) };
      this._stats.upstoxCandles = (this._stats.upstoxCandles || 0) + 1;
      if (this._upCache.size > 2000) this._upCache.clear();
      this._upCache.set(ck, { at: Date.now(), v });
      return v;
    } catch (e) {
      this._stats.upstoxCandlesFailed = (this._stats.upstoxCandlesFailed || 0) + 1; this._stats.lastUpstoxCandleError = e.message;
      return null;
    }
  }

  /** 5paisa 1-min candles in Dhan's six-array shape (third broker, only when set up in .env), or null */
  async _fivepaisaCandles(body) {
    try {
      const F = require('./fivepaisa').shared(); if (!F) return null;
      const seg = String(body.exchangeSegment || '').toUpperCase(), fromS = String(body.fromDate || ''), toS = String(body.toDate || body.fromDate || '');
      const from = fromS.slice(0, 10), to = toS.slice(0, 10) < from ? from : toS.slice(0, 10);
      let rows = await F.minutes(seg, Number(body.securityId), from, to);
      if (fromS.length > 10) rows = rows.filter((r) => `${r.day} ${r.time}` >= fromS);
      if (toS.length > 10) rows = rows.filter((r) => `${r.day} ${r.time}` <= toS);
      this._stats.fivepaisaCandles = (this._stats.fivepaisaCandles || 0) + 1;
      return { timestamp: rows.map((r) => Math.floor(r.ts / 1000)), open: rows.map((r) => r.open), high: rows.map((r) => r.high), low: rows.map((r) => r.low), close: rows.map((r) => r.close), volume: rows.map((r) => r.volume) };
    } catch (e) { this._stats.fivepaisaCandlesFailed = (this._stats.fivepaisaCandlesFailed || 0) + 1; this._stats.lastFivepaisaError = e.message; return null; }
  }

  /** Candle reads share one queue too — the backfill walks legs in a loop. */
  _serialiseData(fn) { return rate.run('data', DATA_GAP_MS(), fn); }

  /* ── connection ───────────────────────────────────────────────────────── */

  async connect() {
    const t = await this.tokenProvider();
    if (!t || !t.ok) { this.connected = false; return { connected: false, reason: (t && t.message) || 'no token' }; }
    /* Prove it with a call rather than trusting the token's own date. */
    const funds = await this._get('/v2/fundlimit').catch((e) => ({ _error: e.message }));
    this.connected = !funds || !funds._error;
    return { connected: this.connected, broker: 'dhan', expiresAt: t.expiresAt || null,
             reason: funds && funds._error ? funds._error : null };
  }
  _assertConnected() {
    if (!this.connected) {
      const e = new Error('Dhan not connected — call connect() first, or check the token');
      e.code = 'DHAN_AUTH'; throw e;
    }
  }
  /* Upstox had an OTP step; Dhan mints tokens from a TOTP instead. Callers that still
     ask are told plainly rather than silently succeeding. */
  async submitOTP() { const e = new Error('Dhan needs no OTP here — the token is minted from the TOTP secret (dhan-auth.js)'); e.code = 'DHAN_NO_OTP'; throw e; }

  /* ── prices ───────────────────────────────────────────────────────────── */

  /**
   * ONE request brings every index, and the cache serves the rest.
   *
   * MEASURED 2026-09-25, minutes after the switch: the market-data poll asks for
   * SENSEX, NIFTY and BANKNIFTY every 15 seconds, one call each. Queued 1100 ms apart
   * to respect Dhan's one-quote-per-second limit, the THIRD one only started at
   * 2200 ms — past the caller's 2500 ms patience — and the log filled with
   * "BANKNIFTY quote timed out after 2500ms", fifteen times in a few minutes.
   *
   * Dhan takes up to 1000 instruments in a single quote request, so asking for one
   * index was always the wrong shape. Now the first caller fetches all six and the
   * other two are cache hits that cost nothing and wait for nothing.
   */
  async _allIndexPrices() {
    if (this._pricesInFlight) return this._pricesInFlight;
    const ids = Object.values(INDEX).map((m) => m.id);
    const p = this._serialiseQuote(() => {
      this._stats.quoteCalls++;
      // Full quote is the SAME one batch / quote lane. Dhan documents
      // net_change as change from the previous close; ohlc.close is today's
      // close and must not be substituted for that previous-session value.
      // https://dhanhq.co/docs/v2/market-quote/
      return this._post('/v2/marketfeed/quote', { IDX_I: ids });
    }).then((j) => {
      const seg = (j && j.data && j.data.IDX_I) || {};
      const at = this.now();
      let filled = 0;
      for (const [name, meta] of Object.entries(INDEX)) {
        const row = seg[String(meta.id)] || null;
        const price = num(row && (row.last_price ?? row.ltp));
        if (price > 0) {
          const change = num(row.net_change), prev = change === null ? null : price - change;
          const pos = v => { const n = num(v); return n > 0 ? n : null; };
          this._quoteCache.set(name, {
            at, timestampBasis: 'receipt', price, source: 'dhan', change,
            prevClose: prev > 0 ? prev : null,
            changePct: change !== null && prev > 0 ? +(change / prev * 100).toFixed(2) : null,
            volume: num(row.volume), open: pos(row.ohlc && row.ohlc.open),
            high: pos(row.ohlc && row.ohlc.high), low: pos(row.ohlc && row.ohlc.low),
            close: pos(row.ohlc && row.ohlc.close),
          });
          filled++;
        }
      }
      this._stats.lastQuoteFill = filled;
      return filled;
    }).finally(() => { this._pricesInFlight = null; });
    this._pricesInFlight = p;
    return p;
  }

  async _indexPrice(inst) {
    const meta = INDEX[inst];
    if (!meta) throw new Error(`unknown index ${inst}`);
    const ttl = reuseFor(QUOTE_GAP_MS(), this.now());
    const fresh = () => {
      const h = this._quoteCache.get(inst);
      return h && this.now() - h.at < ttl ? h.price : null;
    };
    const hit = fresh();
    if (hit) { this._stats.cached++; return hit; }
    await this._allIndexPrices();
    const price = fresh();
    /* A price of 0 is not a price. The engines size positions from this number. */
    if (!(price > 0)) {
      const e = new Error(`Dhan returned no usable price for ${inst}`);
      e.code = 'DHAN_NO_PRICE'; this._stats.failed++; throw e;
    }
    return price;
  }

  /**
   * THE RETURN IS AN OBJECT, NOT A NUMBER — and that is not a style choice.
   *
   * server.js reads `const p = Number((await live.getNiftyPrice()).price)`. Returning a
   * bare number made `.price` undefined, so p was NaN, every price check failed, and the
   * watchlist reported `spot: null` with a full 276-row chain beside it. Nothing threw:
   * the page simply had no spot. Measured 2026-09-25 at 08:49, twenty minutes before the
   * open, which is the only reason it was caught before the session.
   *
   * The shape mirrors what upstox-connector returned, field for field. Fields Dhan's LTP
   * feed does not carry are null, not 0 — a 0 open would claim the index opened at zero.
   */
  async _indexQuote(inst) {
    const price = await this._indexPrice(inst);
    const cached = this._quoteCache.get(inst);
    return { ...cached, price, timestamp: new Date(cached.at), source: 'dhan', instrument: inst };
  }

  async getNiftyPrice() { return this._indexQuote('NIFTY'); }
  async getBankNiftyPrice() { return this._indexQuote('BANKNIFTY'); }
  async getSensexPrice() { return this._indexQuote('SENSEX'); }
  /** The bare number, for callers that want it without the wrapper. */
  async getIndexPrice(inst) { return this._indexPrice(String(inst || '').toUpperCase()); }

  /**
   * Several indices in one call. Keys may be plain names (NIFTY) or the Upstox-style
   * keys older callers still hold; anything unknown comes back as null WITH a reason,
   * never as a missing key that a caller could read as zero.
   */
  async getIndexQuotes(keys) {
    const want = (Array.isArray(keys) ? keys : [keys]).map((k) => String(k || '').toUpperCase());
    const out = {};
    const resolved = [];
    for (const k of want) {
      const name = resolveIndex(k);
      if (!name) { out[k] = { price: null, error: 'not a known index' }; continue; }
      resolved.push({ k, name });
    }
    if (!resolved.length) return out;
    // Share the same full six-index snapshot with single-index callers, even
    // when two pages ask simultaneously. Cache receipt time is never renewed.
    const qTtl = reuseFor(QUOTE_GAP_MS(), this.now());
    const fresh = name => {
      const q = this._quoteCache.get(name);
      return q && this.now() - q.at < qTtl ? q : null;
    };
    if (resolved.some(({ name }) => !fresh(name))) await this._allIndexPrices();
    /* Asking for several indices at once is ONE request and the cache is filled from
       it, so a caller that then asks for each one separately costs nothing. */
    for (const { k, name } of resolved) {
      const meta = INDEX[name];
      const quote = fresh(name);
      out[k] = quote ? { ...quote, securityId: meta.id, name } : { price: null, error: 'no price in the reply' };
    }
    return out;
  }

  /* ── option chains ────────────────────────────────────────────────────── */

  async _expiries(inst) {
    const meta = INDEX[inst];
    const day = istDay(this.now());
    const hit = this._expiry.get(inst);
    if (hit && hit.day === day) return hit.list;
    const j = await this._serialiseChain(() => this._post('/v2/optionchain/expirylist', { UnderlyingScrip: meta.id, UnderlyingSeg: meta.chainSeg }));
    const list = ((j && (j.data || j.Data)) || []).map(String).sort();
    if (!list.length) throw new Error(`Dhan: no expiry list for ${inst}`);
    contractName.noteExpiryList(inst, list, 'dhan-expirylist');
    this._expiry.set(inst, { day, list });
    return list;
  }

  _leg(o) {
    if (!o) return {};
    const g = o.greeks || {};
    const oi = num(o.oi), prevOi = num(o.previous_oi);
    return {
      securityId: o.security_id ? String(o.security_id) : null,
      ltp: num(o.last_price),
      oi,
      /* Unknown yesterday means unknown change. Zero would claim it did not move. */
      changeOI: (oi === null || prevOi === null) ? null : oi - prevOi,
      volume: num(o.volume),
      iv: num(o.implied_volatility),
      /* Dhan's chain carries no intraday OHL for a leg either. Null says so. */
      open: null, high: null, low: null,
      close: num(o.previous_close_price), prevClose: num(o.previous_close_price),
      bid: num(o.top_bid_price), ask: num(o.top_ask_price),
      bidQty: num(o.top_bid_quantity), askQty: num(o.top_ask_quantity),
      delta: num(g.delta), gamma: num(g.gamma), theta: num(g.theta), vega: num(g.vega),
      pop: null,
      averagePrice: num(o.average_price), prevVolume: num(o.previous_volume),
    };
  }

  async _fetchChain(inst, spotPrice = null) {
    const meta = INDEX[inst];
    if (!meta) throw new Error(`unknown index ${inst}`);
    const list = await this._expiries(inst);
    const today = istDay(this.now());
    const expiry = list.find((x) => x >= today) || list[0];
    const priority = this._indexChainPriority(inst);
    const enqueuedAt = Date.now();
    let startedAt = null;
    const j = await this._serialiseChain(() => {
      startedAt = Date.now();
      this._stats.chainCalls++;
      return this._post('/v2/optionchain', { UnderlyingScrip: meta.id, UnderlyingSeg: meta.chainSeg, Expiry: expiry });
    }, priority ? { priority } : undefined);
    const waitMs = startedAt === null ? null : startedAt - enqueuedAt;
    const w = this._chainWait[inst] || (this._chainWait[inst] = { reads: 0, highReads: 0, lastWaitMs: null, maxWaitMs: null, sumWaitMs: 0 });
    if (waitMs !== null) {
      w.reads++; if (priority) w.highReads++;
      w.lastWaitMs = waitMs; w.sumWaitMs += waitMs;
      w.maxWaitMs = w.maxWaitMs === null ? waitMs : Math.max(w.maxWaitMs, waitMs);
    }
    const data = j && j.data ? j.data : null;
    if (!data || !data.oc) throw new Error(`Dhan: no option chain for ${inst} ${expiry}`);
    const spot = num(data.last_price) ?? num(spotPrice);
    const alive = (s) => s && (num(s.last_price) || num(s.oi) || num(s.volume) || num(s.previous_oi));
    const strikes = Object.entries(data.oc)
      .map(([k, v]) => ({ strike: Number(k), ce: this._leg(v.ce), pe: this._leg(v.pe), _alive: alive(v.ce) || alive(v.pe) }))
      .filter((x) => Number.isFinite(x.strike) && x._alive)
      .sort((a, b) => a.strike - b.strike)
      .map(({ _alive, ...rest }) => rest);
    let atmStrike = null;
    if (spot > 0 && strikes.length) {
      atmStrike = strikes.reduce((best, s) => (Math.abs(s.strike - spot) < Math.abs(best - spot) ? s.strike : best), strikes[0].strike);
    }
    const out = { spotPrice: spot, atmStrike, strikes, timestamp: new Date(this.now()), source: 'dhan', expiry };
    const prev = this._chainCache[inst];
    const arrivedAt = this.now();
    this._chainCache[inst] = { at: arrivedAt, data: out, promise: prev ? prev.promise : null };
    if (typeof this.onChainArrival === 'function') {
      try { this.onChainArrival(inst, out, { at: arrivedAt, waitMs, priority: priority || 'normal' }); }
      catch (e) { noteCatch('chain-arrival-listener', e); }   // a listener failure never loses the chain
    }
    return out;
  }

  /** Cached and coalesced: N callers inside the window share ONE upstream call. */
  async _chain(inst, spotPrice = null) {
    const cache = this._chainCache[inst];
    const ttl = reuseFor(CHAIN_GAP_MS(), this.now());
    if (cache && cache.data && this.now() - cache.at < ttl) { this._stats.cached++; return cache.data; }
    if (cache && cache.promise) { this._stats.cached++; return cache.promise; }
    const p = this._fetchChain(inst, spotPrice).finally(() => {
      const c = this._chainCache[inst];
      if (c && c.promise === p) c.promise = null;
    });
    this._chainCache[inst] = { ...(cache || { at: 0, data: null }), promise: p };
    return p;
  }

  /**
   * When a chain for `inst` last ARRIVED, in ms since the epoch, or null if none has.
   *
   * The data-source watchdog asks this instead of forcing another request when its
   * probe times out: the probe competes for the same one-every-3-seconds lane as the
   * 210-stock sweep, so a timeout there measures our own queue, not the broker.
   */
  /**
   * Quote a basket of securities in one request.
   *
   * Dhan takes up to 1000 instruments per marketfeed call and allows one call a
   * second, so a 210-stock universe is ONE request, not one per 250 as the Upstox
   * path needed. Returns Dhan's own map, securityId -> quote, or {} if the segment
   * is absent from the reply. Goes through the shared quote lane like every other
   * caller in this process (dhan-rate.js).
   */
  /** The shared Dhan WebSocket feed (null when DHAN_WS_FEED=0 or the module is missing). */
  _tickFeed() {
    if (this._feedTried) return this._feed;
    this._feedTried = true;
    try {
      this._feed = require('./dhan-tick-feed').shared({ tokenProvider: this.tokenProvider });
      /* a REST read that bypasses the feed and the reuse cache — for the loopback
         feed-check only, to compare the two sources side by side */
      if (this._feed && !this._feed.restQuote) this._feed.restQuote = async (seg, ids) => {
        const j = await this._serialiseQuote(() => { this._stats.quoteCalls = (this._stats.quoteCalls || 0) + 1; return this._post('/v2/marketfeed/quote', { [seg]: ids.map(Number).filter(Number.isFinite) }); });
        return (j && j.data && j.data[seg]) || {};
      };
    }
    catch (e) { this._feed = null; this._stats.feedError = e.message; }
    return this._feed;
  }
  feedStatus() { const f = this._tickFeed(); return f ? f.status() : { enabled: false }; }
  /** The Upstox WebSocket feed (null when UPSTOX_WS_FEED=0, no UPSTOX_ACCESS_TOKEN, or the module is missing). */
  _upstoxFeed() {
    if (this._upFeedTried) return this._upFeed;
    this._upFeedTried = true;
    try { const f = require('./upstox-tick-feed').shared(); this._upFeed = f && f.enabled() ? f : null; }
    catch (e) { this._upFeed = null; this._stats.upstoxFeedError = e.message; }
    return this._upFeed;
  }
  upstoxFeedStatus() { const f = this._upstoxFeed(); return f ? f.status() : { enabled: false }; }

  async quoteBatch(segment, securityIds) {
    const ids = (securityIds || []).map((x) => Number(x)).filter((x) => Number.isFinite(x));
    if (!ids.length) return {};
    const seg = String(segment || 'NSE_EQ').toUpperCase();
    /* 2026-09-29: the EMA scanner and the ORB scanner quote the same ~210 F&O stocks
       every 10 s — two identical baskets, twice the calls. A quote Dhan answered less
       than DHAN_QUOTE_REUSE_MS ago (default 5 s) is handed back as it came; only the
       ids without a fresh answer are asked for. Nothing is invented: an id Dhan did not
       answer is simply absent, as before. 0 turns reuse off. */
    /* 2026-09-29: the WebSocket feed first (dhan-tick-feed.js). Every id it has a live
       packet for is answered from the push feed — no request at all. The rest (feed
       down, no packet yet) goes the REST way below, as before. */
    let fromFeed = {}, rest = ids;
    const feed = this._tickFeed();
    if (feed) { feed.want(seg, ids); const r = feed.take(seg, ids); fromFeed = r.out; rest = r.need; }
    /* 2026-09-30: the SECOND live feed — Upstox Market Data Feed V3 (upstox-tick-feed.js,
       the read-only analytics token). Streams the same ids as a hot standby and answers
       whatever the Dhan feed has no packet for, before any REST call. A failure here
       never breaks the quote: it only means "ask REST as before". */
    const upFeed = this._upstoxFeed();
    if (upFeed && rest.length) {
      try { upFeed.want(seg, ids); const r2 = upFeed.take(seg, rest); if (Object.keys(r2.out).length) { Object.assign(fromFeed, r2.out); rest = r2.need; this._stats.quoteFromUpstox = (this._stats.quoteFromUpstox || 0) + 1; } }
      catch (e) { this._stats.upstoxFeedError = e.message; }
    } else if (upFeed) { try { upFeed.want(seg, ids); } catch (e) { this._stats.upstoxFeedError = e.message; noteCatch('upstox-feed-want', e); } }
    /* 30-09: the THIRD live feed — 5paisa (only when the owner set it up in .env), capped at 200
       scrips, so it streams only what Dhan and Upstox had no price for */
    if (rest.length) {
      try { const F = require('./fivepaisa').shared(); if (F) { F.want(seg, rest); const r3 = F.take(seg, rest); if (Object.keys(r3.out).length) { Object.assign(fromFeed, r3.out); rest = r3.need; this._stats.quoteFromFivepaisa = (this._stats.quoteFromFivepaisa || 0) + 1; } } }
      catch (e) { this._stats.fivepaisaFeedError = e.message; }
    }
    if (!rest.length) { this._stats.quoteFromFeed = (this._stats.quoteFromFeed || 0) + 1; return fromFeed; }
    /* while the feed is live the few REST ids may be reused for 5 s; while it is down,
       scanners poll faster than before (2 s), so REST answers are reused for 9 s — the
       REST load then stays what it was with the 10-s poll. */
    const reuseDefault = feed && feed.live() ? 5000 : 9000;
    /* an explicit DHAN_QUOTE_REUSE_MS (operator / test) wins; otherwise the closed-market reuse (T159 L0) applies */
    const reuseBase = Math.max(0, Number(process.env.DHAN_QUOTE_REUSE_MS ?? reuseDefault) || 0);
    const reuseMs = process.env.DHAN_QUOTE_REUSE_MS !== undefined ? reuseBase : reuseFor(reuseBase, this.now());
    if (!this._batchCache) this._batchCache = new Map();          // `${seg}:${id}` → { at, q }
    const silentOk = !!(feed && feed.live() && process.env.DHAN_QUOTE_REUSE_MS === undefined && feed.sent && feed.seen);
    const silentMs = silentOk ? SILENT_REUSE_MS() : 0;
    const t0 = Date.now(), out = fromFeed, need = [];
    for (const id of rest) {
      const fk = `${String(seg).toUpperCase()}:${Number(id)}`;
      const silent = silentOk && feed.sent.has(fk) && !feed.seen.has(fk);
      const win = silent ? Math.max(reuseMs, silentMs) : reuseMs;
      const c = win ? this._batchCache.get(`${seg}:${id}`) : null;
      if (c && t0 - c.at <= win) { out[String(id)] = c.q; if (silent && t0 - c.at > reuseMs) this._stats.quoteSilentReused = (this._stats.quoteSilentReused || 0) + 1; }
      else need.push(id);
    }
    if (!need.length) { this._stats.quoteReused = (this._stats.quoteReused || 0) + 1; return out; }
    /* Dhan takes at most 1000 instruments per quote request: larger baskets (the 1260
       option contracts when the feed is down) go in pieces, one lane slot each */
    const got = {};
    for (let i = 0; i < need.length; i += 1000) {
      let j;
      try {
        j = await this._serialiseQuote(() => {
          this._stats.quoteCalls = (this._stats.quoteCalls || 0) + 1;
          return this._post('/v2/marketfeed/quote', { [seg]: need.slice(i, i + 1000) });
        });
      } catch (e) {
        if (e && e.code === 'DHAN_RATE') rate.penalise('quote', 2000);   // back the whole lane off, not only this caller
        throw e;
      }
      Object.assign(got, (j && j.data && j.data[seg]) || {});
    }
    const at = Date.now();
    for (const [id, q] of Object.entries(got)) { out[id] = q; if (reuseMs || silentMs) this._batchCache.set(`${seg}:${id}`, { at, q }); }
    if (this._batchCache.size > 6000) { const keep = Math.max(reuseMs, silentMs); for (const [k, v] of this._batchCache) if (at - v.at > keep) this._batchCache.delete(k); }
    return out;
  }

  lastChainAt(inst = 'NIFTY') {
    const c = this._chainCache[String(inst).toUpperCase()];
    return c && c.data && c.at ? c.at : null;
  }

  /** T86: the last chain of `inst` that ARRIVED, as held in the cache — { at, data } or null. NEVER fetches:
      a reader that must not add load to the chain lane (alerts-engine's SENSEX input) takes what the bot loop
      already fetched, and judges its age itself. */
  peekChain(inst) {
    const c = this._chainCache[String(inst || '').toUpperCase()];
    return c && c.data && c.at ? { at: c.at, data: c.data } : null;
  }

  async getNiftyOptionChain(spot = null) { return this._chain('NIFTY', spot); }
  async getBankNiftyOptionChain(spot = null) { return this._chain('BANKNIFTY', spot); }
  async getOptionChain(spot = null) { return this._chain('SENSEX', spot); }
  async getIndexOptionChain(inst, spot = null) { return this._chain(String(inst || '').toUpperCase(), spot); }

  /* ── account, read-only ───────────────────────────────────────────────── */

  /* T11 FAIL-CLOSED (2026-10-11, docs/228 §1). Until this date a 2xx answer whose body was
     not JSON (a maintenance page, a proxy error, a truncated body) came back from _get as
     null, and `(j && j.data) || []` turned it into an EMPTY book — the same value as a flat
     account. Any shape that is not a list (or {data: list}) is now UNKNOWN, not empty: it
     THROWS a typed error (code BROKER_POSITIONS_UNAVAILABLE / BROKER_ORDERS_UNAVAILABLE,
     unknown: true, stale: true) carrying the last book that DID parse (lastKnown {at, rows}
     or null). broker-positions.js already maps a throw to UNAVAILABLE (positions null), and
     reconciliation maps UNAVAILABLE to blocking:true. Nothing here places or cancels
     anything as a reaction. A real network / HTTP failure throws from _get as before. */
  _bookOrUnknown(kind, j) {
    const rows = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : null);
    const book = this._lastBook || (this._lastBook = {});
    if (rows) { book[kind] = { at: new Date(this.now()).toISOString(), rows }; return rows; }
    this._stats.bookUnknown = (this._stats.bookUnknown || 0) + 1;
    const last = book[kind] || null;
    const shape = j === null ? 'a body that is not JSON' : Array.isArray(j) ? 'a list' : `an object without a ${kind} list`;
    const e = new Error(`Dhan ${kind}: the broker answered 2xx with ${shape} — the ${kind} book is UNKNOWN, not empty`
      + (last ? ` (last good book ${last.at}, ${last.rows.length} rows)` : ' (no earlier good book)'));
    e.code = kind === 'positions' ? 'BROKER_POSITIONS_UNAVAILABLE' : 'BROKER_ORDERS_UNAVAILABLE';
    e.unknown = true;
    e.stale = true;
    e.lastKnown = last ? { at: last.at, rows: last.rows.slice() } : null;
    this._stats.lastError = e.message;
    throw e;
  }
  /* A connector that can TELL an empty answer from a failed call declares this
     (see broker-positions.js's EMPTY_VERIFIED branch). Dhan does, on every path:
       · _token() throws DHAN_AUTH when it cannot get a usable token (disconnected),
       · _get() throws DHAN_HTTP on any non-2xx status,
       · _bookOrUnknown() throws BROKER_POSITIONS_UNAVAILABLE when a 2xx body is not
         a positions array.
     So getPositions() returns [] ONLY when the broker answered 2xx with a genuine
     empty book — an empty result here means "the account is flat", not "the
     question could not be asked". Declaring the marker lets the ready-to-trust empty
     read as EMPTY_VERIFIED instead of being baled out as EMPTY_UNVERIFIABLE. */
  get positionsDistinguishEmptyFromError() { return true; }
  async getPositions() {
    return this._bookOrUnknown('positions', await this._get('/v2/positions'));
  }
  async getOrders() {
    return this._bookOrUnknown('orders', await this._get('/v2/orders'));
  }
  async getFunds() { return this._get('/v2/fundlimit'); }

  /* ── the order path, bolted shut ──────────────────────────────────────── */

  /**
   * Refuses unless BOTH switches are on. Two independent conditions, because one
   * of them will eventually be flipped by accident and one is not a safeguard.
   */
  ordersAllowed() {
    const mode = String(process.env.TRADE_MODE || '').toLowerCase();
    const flag = String(process.env.DHAN_ORDERS_ENABLED || '').toLowerCase() === 'true';
    return { allowed: mode === 'live' && flag, tradeMode: mode || 'unset', dhanOrdersEnabled: flag };
  }

  async placeOrder(p = {}) {
    const g = this.ordersAllowed();
    /* THE THROW IS WRITTEN INLINE ON PURPOSE.
       connector-select.orderCapability() reads this function's SOURCE to decide what
       to tell the status panel, and it looks for a throw beside the words "not
       implemented". Built as `const e = new Error(…); throw e`, this connector was
       reported as "live-capable" — a panel would have said the bot could trade while
       every call in fact refuses. The probe is crude; being honest to it is cheap. */
    if (!g.allowed) throw Object.assign(new Error(`Dhan order path is not implemented — and refused anyway: TRADE_MODE=${g.tradeMode}, DHAN_ORDERS_ENABLED=${g.dhanOrdersEnabled}. Both must be on first (docs/078).`), { code: 'ORDERS_DISABLED' });
    /* Both switches on, and still nothing behind them: a half-built order path is
       more dangerous than none. */
    throw Object.assign(new Error('Dhan order path is not implemented yet — the switches are on but there is no tested code behind them. Refusing.'), { code: 'NOT_IMPLEMENTED' });
  }

  /* The old connector took a pasted token here. Dhan mints its own, so this simply
     re-checks and reconnects — callers that still ask get the honest answer. */
  /* docs/240: a handed-in token is IGNORED — writing it into process.env created a second
     source the TokenManager (dhan-auth.js) never reads. */
  async refreshAuth() {
    return this.connect();
  }

  /**
   * What a basket of legs would cost in margin. Dhan prices this server-side, but the
   * request needs a tested mapping from our leg shape to its order shape — and that
   * mapping belongs with the order path, which is not built. Until then this says so
   * rather than returning a number nobody verified.
   */
  async getBasketMargin() {
    const e = new Error("Dhan basket margin is not wired yet — the leg-to-order mapping it needs belongs with the order path, which is deliberately unbuilt");
    e.code = "NOT_IMPLEMENTED";
    throw e;
  }

  isMarketOpen() {
    const d = new Date(this.now() + 330 * 60000);
    const day = d.getUTCDay();
    if (day === 0 || day === 6) return false;
    const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
    return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
  }
  isExpiryDay() { return false; }

  status() {
    const g = this.ordersAllowed();
    return { broker: 'dhan', connected: this.connected, indices: Object.keys(INDEX),
             chainGapMs: CHAIN_GAP_MS(), quoteGapMs: QUOTE_GAP_MS(), dataGapMs: DATA_GAP_MS(), ...this._stats, lanes: rate.stats(), indexChains: this.chainAges(),
             indexChainDueMs: INDEX_CHAIN_DUE_MS(), indexChainHighPerWindow: INDEX_CHAIN_HIGH_PER_WINDOW(), wsFeed: this._feedTried ? this.feedStatus() : null, upstoxFeed: this._upFeedTried ? this.upstoxFeedStatus() : null,
             orders: { allowed: g.allowed, tradeMode: g.tradeMode, dhanOrdersEnabled: g.dhanOrdersEnabled,
                       note: 'placeOrder throws unless BOTH are on, and then throws again because the path is not built' } };
  }
}

module.exports = DhanConnector;
module.exports.DhanConnector = DhanConnector;
module.exports.INDEX = INDEX;
module.exports.resolveIndex = resolveIndex;
module.exports.marketClosedAt = marketClosedAt;   // T159 L0 closed-market reuse (tests)
module.exports.reuseFor = reuseFor;
module.exports.SILENT_REUSE_MS = SILENT_REUSE_MS;
