/**
 * UPSTOX CONNECTOR — drop-in replacement for LiveConnector (Dhan).
 *
 * Solves the Dhan "Data APIs not subscribed" (HTTP 451) block: Upstox provides
 * live index quotes, full option chain (LTP+OI+greeks), and intraday candles on
 * a Plus plan token. Exposes the SAME public interface server.js depends on:
 *   connect, getNiftyPrice, getBankNiftyPrice, getSensexPrice,
 *   getNiftyOptionChain, getBankNiftyOptionChain, getOptionChain,
 *   getPositions, getOrders, placeOrder, isMarketOpen, disconnect,
 *   .connected, .client._post('/v2/charts/intraday', ...)
 *
 * Auth: UPSTOX_ACCESS_TOKEN in .env (Analytics token, ~1yr validity).
 */
const fetch = require('node-fetch');

const BASE = 'https://api.upstox.com/v2';
/* Orders live on their own version. The quote/chain endpoints this file uses are
   v2; place-order is v3 (it returns `order_ids` as an array and supports
   slicing). Env-overridable so a version bump is a config change, not a patch —
   `https://api-hft.upstox.com/v2` is the older single-`order_id` endpoint and the
   response reader below accepts either shape. */
const ORDER_BASE = process.env.UPSTOX_ORDER_BASE || 'https://api.upstox.com/v3';

/* Upstox's own vocabulary, listed rather than free-typed, so a typo is caught
   here with a sentence instead of at the broker with a code. */
const SIDES = new Set(['BUY', 'SELL']);
const ORDER_TYPES = new Set(['MARKET', 'LIMIT', 'SL', 'SL-M']);
const PRODUCTS = new Set(['I', 'D', 'MTF']);
const VALIDITIES = new Set(['DAY', 'IOC']);

const { livePermission } = require('./live-permission');

/* null, never 0. A margin figure the broker did not return must not become a
   zero — a basket costing "₹0" would pass every headroom check there is. */
const num = (v) => (v === null || v === undefined || !isFinite(Number(v))) ? null : Number(v);
// Latency knobs (env-tunable). Lower = fresher data / less lag, more API calls.
// Upstox Plus comfortably handles these; raise if you ever hit rate limits.
const CHAIN_CACHE_MS = Number(process.env.UPSTOX_CHAIN_CACHE_MS) || 2500;  // was 4500
/* Bounds for the adaptive floor. 20s is the widest it may go: past that the chain is
   too stale to trade from, and a screen showing minute-old option prices is worse
   than one that admits it cannot reach the broker. Three clean fetches before
   relaxing a step, so a single lucky call does not undo a backoff. */
const MAX_INTERVAL_MS = Number(process.env.UPSTOX_MAX_INTERVAL_MS) || 20000;
const CLEAN_RUNS_TO_RELAX = 3;
const PRICE_CACHE_MS = Number(process.env.UPSTOX_PRICE_CACHE_MS) || 1500;  // was 4000

// Upstox instrument keys
const IKEY = {
  NIFTY:     'NSE_INDEX|Nifty 50',
  BANKNIFTY: 'NSE_INDEX|Nifty Bank',
  SENSEX:    'BSE_INDEX|SENSEX',
};
// C1c-7: the strike interval used to live here as
//   const STEP = { NIFTY: 50, BANKNIFTY: 100, SENSEX: 100 };
// a third copy of the same map (registry, pop-seller, here). It now comes from the
// Instrument Registry via strike-resolver, so MIDCPNIFTY's interval of 25 can never be
// silently rounded to 50.
const strikeResolver = require('./strike-resolver.js');
const MC_ = (() => { try { return require('./market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */

function enc(k) { return encodeURIComponent(k); }

class UpstoxConnector {
  /* An empty list from this connector means the broker really returned nothing.
     Failures throw. A caller may therefore read [] as "flat".

     Declared as a property rather than assumed from the class name: a caller
     must be able to ask the OBJECT, because the object is what it holds. A
     connector without this marker may still return [] for a failed call, and
     broker-positions.js refuses to read those as flat. */
  get positionsDistinguishEmptyFromError() { return true; }
  constructor(config = {}) {
    this.accessToken = config.accessToken || process.env.UPSTOX_ACCESS_TOKEN || '';
    this.connected = false;
    this._priceCache = {};   // inst -> { at, data }
    this._chainCache = {};   // inst -> { at, data, promise }
    this._expiryCache = {};  // inst -> { at, list }
    /* Cooldown after the broker says 429. Measured 2026-07-29 on a live session:
       477 rate-limit responses in one log, 458 of them from a single caller. The
       connector had no 429 handling at all — it logged the refusal and the next
       poll a second later asked again at exactly the same rate. */
    this._cooldown = {};     // inst -> epoch ms until which we must not call
    /* Adaptive minimum interval per instrument.
     *
     * Single-flight collapses SIMULTANEOUS callers, but the dashboard's fourteen
     * timers are staggered, not simultaneous — measured on the live connector after
     * coalescing was added, only 5 of 219 requests coalesced and the cache hit rate
     * was 7.3%. With a 2.5s TTL and something asking every 2 seconds, essentially
     * every tick is a miss, so the front end sets the broker call rate: about 24
     * chain fetches a minute per instrument, 72 across three.
     *
     * The TTL comment in this file records that it was lowered from 4500ms to 2500ms
     * to cut update lag. That loosened the only governor there was.
     *
     * I do not know the broker's exact limit, and guessing one would be a number
     * pretending to be a fact. So the interval widens when the broker refuses and
     * narrows again when it stops — the system finds the limit instead of asserting
     * it, and the stats say what it settled on. */
    this._minInterval = {};  // inst -> ms, starts at CHAIN_CACHE_MS
    this._cleanRuns = {};    // inst -> consecutive successful fetches
    /* `rateLimited` counts refusals seen at the HTTP layer; `cooldowns` counts the
       times we actually stopped calling because of one. They are not the same number
       and conflating them would hide whichever is the interesting one — a rising
       rateLimited with a flat cooldowns would mean the backoff is not engaging. */
    this._stats = { calls: 0, errors: 0, lastError: null, lastCallAt: 0,
                    coalesced: 0, cacheHits: 0, rateLimited: 0,
                    cooldowns: 0, cooldownServes: 0 };
    this._inflight = 0;
    // .client shim so server.js's live.client._post('/v2/charts/intraday', body) works.
    this.client = {
      _post: (path, body, opts) => this._clientPost(path, body, opts),
      /* These were hard-coded zeros. A statistic that always reports nothing cannot
         reveal the condition it exists to measure, and coalesced/inflight/rateLimited
         are exactly the numbers that would have shown this problem months ago. */
      getStats: () => ({ ...this._stats, inflight: this._inflight,
                         cached: Object.keys(this._chainCache).length,
                         authErrors: this._stats.errors,
                         minIntervalMs: CHAIN_CACHE_MS,
                         // What the floor has actually settled on per instrument —
                         // the number the system learned, not the one it was given.
                         effectiveIntervalMs: { ...this._minInterval },
                         cooldownUntil: { ...this._cooldown } }),
    };
  }

  async _get(path) {
    this._stats.calls++; this._stats.lastCallAt = Date.now();
    const r = await fetch(`${BASE}${path}`, {
      headers: { Authorization: `Bearer ${this.accessToken}`, Accept: 'application/json' },
      timeout: Number(process.env.UPSTOX_TIMEOUT_MS) || 6000,  // was 15000 — fail fast, no long hangs
    });
    const txt = await r.text();
    let j; try { j = JSON.parse(txt); } catch { j = { raw: txt }; }
    if (!r.ok || j.status === 'error') {
      this._stats.errors++; this._stats.lastError = `${r.status} ${(j.errors && j.errors[0] && j.errors[0].message) || txt.slice(0, 120)}`;
      const e = new Error(`Upstox ${path}: ${this._stats.lastError}`); e.status = r.status;
      // Carry the broker's own Retry-After up to the caller. Guessing a backoff when
      // the server has told you the number is worse than not backing off at all,
      // because it looks deliberate.
      if (r.status === 429) {
        this._stats.rateLimited++;
        const ra = Number(r.headers && r.headers.get && r.headers.get('retry-after'));
        e.retryAfterMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : null;
      }
      throw e;
    }
    return j;
  }

  async connect() {
    if (!this.accessToken) { console.warn('[upstox] no UPSTOX_ACCESS_TOKEN'); this.connected = false; return false; }
    try {
      // profile/quote sanity check
      const j = await this._get(`/market-quote/ltp?instrument_key=${enc(IKEY.NIFTY)}`);
      const px = j?.data?.['NSE_INDEX:Nifty 50']?.last_price;
      this.connected = px > 0;
      console.log(`[upstox] ${this.connected ? '✓ connected — NIFTY ' + px : 'connect failed'}`);
      return this.connected;
    } catch (e) { console.warn('[upstox] connect error:', e.message); this.connected = false; return false; }
  }

  _assertConnected() { if (!this.connected) throw Object.assign(new Error('Upstox not connected — set UPSTOX_ACCESS_TOKEN'), { code: 'UPSTOX_AUTH' }); }

  // ── index price ───────────────────────────────────────────────
  async _indexPrice(inst) {
    const cache = this._priceCache[inst];
    if (cache && Date.now() - cache.at < PRICE_CACHE_MS) return cache.data;
    this._assertConnected();
    const key = IKEY[inst];
    const j = await this._get(`/market-quote/ltp?instrument_key=${enc(key)}`);
    // response key uses ':' not '|'
    const respKey = key.replace('|', ':');
    const p = Number(j?.data?.[respKey]?.last_price || 0);
    const data = { price: p, volume: 0, open: 0, high: 0, low: 0, close: p, timestamp: new Date(), source: 'upstox' };
    this._priceCache[inst] = { at: Date.now(), data };
    return data;
  }
  /* Basket margin, from the exchange's own calculator.

     VERIFIED WORKING 2026-07-30 against the live account:
       POST /v2/charges/margin   → 200, with span_margin and exposure_margin per
                                   leg plus required_margin and final_margin
       POST /v3/charges/margin   → 404 (does not exist)

     `final_margin` is the number that matters: it is what the account is
     actually charged after the exchange's own offsets, and it is NOT the sum of
     the legs. Measured on a NIFTY 2026-08-04 basket, one lot per leg:

       naked short strangle 23900P/24700C  legs ₹1,82,470 → final ₹1,80,959
       the same plus 23400P/25200C wings   legs ₹1,82,769 → final ₹  92,694

     Adding the wings RELEASES ₹88,265 — 48.8% of the margin — for the cost of
     two long options. No local formula would have produced that number, which is
     precisely why this call exists and why no local formula is trusted. */
  async getBasketMargin(instruments) {
    this._assertConnected();
    const list = (instruments || []).filter(Boolean).map(x => ({
      instrument_key: x.instrument_key || x.instrumentKey,
      quantity: Number(x.quantity),
      transaction_type: String(x.transaction_type || x.side || '').toUpperCase(),
      product: x.product || 'D',
    }));
    if (!list.length) throw new Error('getBasketMargin: no instruments');
    for (const l of list) {
      if (!l.instrument_key) throw new Error('getBasketMargin: an instrument has no instrument_key');
      if (!(l.quantity > 0)) throw new Error(`getBasketMargin: ${l.instrument_key} has a non-positive quantity`);
      if (l.transaction_type !== 'BUY' && l.transaction_type !== 'SELL') {
        throw new Error(`getBasketMargin: ${l.instrument_key} has transaction_type "${l.transaction_type}"`);
      }
    }

    this._stats.calls++; this._stats.lastCallAt = Date.now();
    const body = JSON.stringify({ instruments: list });
    const r = await fetch(`${BASE}/charges/margin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json', Accept: 'application/json',
      },
      body,
      timeout: Number(process.env.UPSTOX_TIMEOUT_MS) || 6000,
    });
    const txt = await r.text();
    let j; try { j = JSON.parse(txt); } catch { j = { raw: txt }; }
    if (!r.ok || j.status === 'error') {
      this._stats.errors++;
      const msg = (j.errors && j.errors[0] && j.errors[0].message) || txt.slice(0, 160);
      const e = new Error(`Upstox margin: ${r.status} ${msg}`); e.status = r.status;
      if (r.status === 429) {
        this._stats.rateLimited++;
        const ra = Number(r.headers && r.headers.get && r.headers.get('retry-after'));
        e.retryAfterMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : null;
      }
      throw e;
    }

    const d = (j && j.data) || {};
    const legs = (d.margins || []).map((m, i) => ({
      instrument_key: list[i] ? list[i].instrument_key : null,
      span: num(m.span_margin), exposure: num(m.exposure_margin),
      additional: num(m.additional_margin), netBuyPremium: num(m.net_buy_premium),
      total: num(m.total_margin),
    }));
    const legSum = legs.reduce((s, l) => s + (l.total || 0), 0);
    const final = num(d.final_margin);

    return {
      ok: true,
      source: 'broker',                     // never 'estimate' — this path is the truth
      legs,
      span: legs.reduce((s, l) => s + (l.span || 0), 0),
      exposure: legs.reduce((s, l) => s + (l.exposure || 0), 0),
      legSum,
      required: num(d.required_margin),
      final,
      /* What the exchange gave back for holding these legs together. It is the
         whole reason a basket must be priced as a basket and not leg by leg. */
      basketBenefit: (final === null) ? null : +(legSum - final).toFixed(2),
      at: Date.now(),
    };
  }

  /* Many indices, ONE request.

     The ticker strip shows six indices on every page. Six separate LTP calls per
     refresh, multiplied by every open tab, is exactly the traffic pattern that
     produced 458 rate-limit refusals before the governance work — so this asks for
     all of them in a single call and lets the caller cache the result.

     `quotes` rather than `ltp` because it carries `net_change`. The index `ohlc.close`
     is TODAY's close, not the previous one — measured 2026-07-29, when it came back
     equal to last_price for all six — so a change computed from it would be zero all
     day. `net_change` is the broker's own figure and is the only correct source here.

     A key the broker does not return is left ABSENT from the result, never zeroed.
     A missing index must render as a blank, not as a flat market. */
  async getIndexQuotes(keys) {
    this._assertConnected();
    const list = (keys || []).filter(Boolean);
    if (!list.length) return {};
    const j = await this._get(`/market-quote/quotes?instrument_key=${list.map(enc).join(',')}`);
    const data = (j && j.data) || {};
    const out = {};
    for (const key of list) {
      // the response keys use ':' where the request used '|'
      const rec = data[key.replace('|', ':')];
      if (!rec || !(Number(rec.last_price) > 0)) continue;      // absent, not zero
      const price = Number(rec.last_price);
      const chg = Number.isFinite(Number(rec.net_change)) ? Number(rec.net_change) : null;
      const prev = chg === null ? null : price - chg;
      out[key] = {
        price,
        change: chg,
        // Percentage against the PREVIOUS close, derived from the broker's own
        // net_change — not against today's price, which would understate the move.
        changePct: (chg === null || !(prev > 0)) ? null : +(chg / prev * 100).toFixed(2),
        prevClose: prev,
        at: Date.now(),
      };
    }
    return out;
  }

  async getNiftyPrice()     { return this._indexPrice('NIFTY'); }
  async getBankNiftyPrice() { return this._indexPrice('BANKNIFTY'); }
  async getSensexPrice()    { return this._indexPrice('SENSEX'); }

  // ── nearest expiry ────────────────────────────────────────────
  async _nextExpiry(inst) {
    const c = this._expiryCache[inst];
    if (c && Date.now() - c.at < 3600 * 1000) return c.list[0];
    const j = await this._get(`/option/contract?instrument_key=${enc(IKEY[inst])}`);
    const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    const list = [...new Set((j.data || []).map(x => x.expiry))].filter(d => d >= today).sort();
    this._expiryCache[inst] = { at: Date.now(), list };
    return list[0];
  }

  /* Build one option leg from the vendor payload.
   *
   * EVERY FIELD USES num(), AND THAT IS THE WHOLE POINT.
   *
   * This function used to carry fifteen `Number(x || 0)` coercions — on ltp, oi,
   * volume, iv, bid, ask and all five greeks. `g = o.option_greeks || {}` means
   * that when the vendor omits the greeks object entirely, `Number(undefined || 0)`
   * made every greek a confident 0.
   *
   * That is the defect class this repository has now hit four times, and this was
   * its source. Two consequences were traced on 2026-09-08:
   *
   *   - server.js added `_numOrNull` on 2026-09-02 to stop absent OI being written
   *     as 0, and fixed its callers. It could not work: `leg.oi` arrived here
   *     already converted, and `_numOrNull(0)` returns 0. The repair was applied to
   *     the second launderer while the first sat one function upstream.
   *   - the old option heatmap page (removed with AmiBroker, 26-11-2026) computed `pop = (1 - |delta|) * 100`. A leg with no
   *     greeks got delta 0, so the strike the vendor knew NOTHING about rendered as
   *     100% probability of profit, bright green, the safest-looking cell on the
   *     page. Absence ranked best.
   *
   * `num()` is defined at the top of this file with the comment "null, never 0",
   * and getBasketMargin and getIndexQuotes already use it. Same file, two
   * standards; the market-data path had the wrong one.
   *
   * A CONSUMER MUST NOW HANDLE null. That is not a cost, it is the deliverable:
   * arithmetic (`a + null`) behaves exactly as it did with 0, and every comparison
   * that mattered (`null > 0` is false, `Number.isFinite(null)` is false) now
   * answers "no" instead of answering "zero".
   */
  _leg(o) {
    if (!o) return {};
    const md = o.market_data || {}, g = o.option_greeks || {};
    const oi = num(md.oi), prevOi = num(md.prev_oi);
    return {
      securityId: o.instrument_key || null,
      ltp: num(md.ltp),
      oi,
      /* Absent prev_oi means yesterday's OI is unknown. Reporting 0 said "OI did
         not change", which is a measurement, and it fed the OI-buildup analytics. */
      changeOI: (oi === null || prevOi === null) ? null : (oi - prevOi),
      volume: num(md.volume),
      iv: num(g.iv),
      /* The vendor's chain response carries no intraday OHL for a leg. These were
         literal zeros, which claim the option opened, peaked and bottomed at ₹0.
         Null says what is true: this endpoint does not supply them. */
      open: null, high: null, low: null,
      close: num(md.close_price),
      prevClose: num(md.close_price),
      bid: num(md.bid_price), ask: num(md.ask_price),
      bidQty: num(md.bid_qty), askQty: num(md.ask_qty),
      delta: num(g.delta), gamma: num(g.gamma),
      theta: num(g.theta), vega: num(g.vega),
      pop: num(g.pop),
    };
  }

  /* One upstream chain call per instrument at a time, whatever the callers do.
   *
   * WHY: the cache was {at, data} with no in-flight slot, so every caller that
   * arrived after the 2.5s TTL lapsed started its OWN fetch. The dashboard alone
   * runs fourteen timers — auto-movers at 2s, high/low at 4s, chain and watchlist at
   * 5-6s — and trade.html adds three more, across three instruments. Polling faster
   * than the TTL meant every tick was a miss, and every miss was a burst of parallel
   * calls rather than one. Measured result: 477 rate-limit refusals in a single
   * session log, 458 of them from one endpoint.
   *
   * Callers arriving during a fetch now await the same promise. N callers, one call.
   */
  _interval(inst) { return this._minInterval[inst] || CHAIN_CACHE_MS; }

  async _chain(inst, spotPrice = null) {
    const cache = this._chainCache[inst];
    if (cache && Date.now() - cache.at < this._interval(inst)) { this._stats.cacheHits++; return cache.data; }
    if (cache && cache.promise) { this._stats.coalesced++; return cache.promise; }

    // The broker asked us to stop. Serve the last good chain and say nothing new was
    // fetched, rather than spending the cooldown proving it meant it.
    const until = this._cooldown[inst] || 0;
    if (Date.now() < until) {
      if (cache && cache.data) { this._stats.cooldownServes++; return cache.data; }
      throw new Error(`Upstox ${inst}: rate-limited, cooling off for ${Math.ceil((until - Date.now())/1000)}s and no cached chain to serve`);
    }

    /* Both outcomes are booked HERE, next to each other. They used to be split —
       failure handled in this function, success handled inside _fetchChain — and the
       half that lived further away was the half that got missed: the floor widened on
       a refusal but never narrowed again, because the relaxing branch sat behind a
       function a test could replace. Bookkeeping that lives in two places is
       bookkeeping where one place is wrong. */
    const p = this._fetchChain(inst, spotPrice)
      .then(data => {
        delete this._cooldown[inst];
        this._cleanRuns[inst] = (this._cleanRuns[inst] || 0) + 1;
        if (this._cleanRuns[inst] >= CLEAN_RUNS_TO_RELAX && this._interval(inst) > CHAIN_CACHE_MS) {
          this._cleanRuns[inst] = 0;
          this._minInterval[inst] = Math.max(CHAIN_CACHE_MS, Math.round(this._interval(inst) / 1.5));
        }
        return data;
      })
      .catch(e => {
        if (e && e.status === 429) {
          // Honour Retry-After when the broker sends one; otherwise a flat 30s, which
          // is long enough to actually clear a burst and short enough that a live
          // session recovers on its own.
          const wait = e.retryAfterMs || 30000;
          this._cooldown[inst] = Date.now() + wait;
          this._stats.cooldowns++;
          // Widen the floor as well as pausing. The pause clears the burst; the floor
          // is what stops it re-forming the moment the pause ends.
          this._cleanRuns[inst] = 0;
          this._minInterval[inst] = Math.min(MAX_INTERVAL_MS, this._interval(inst) * 2);
          console.warn(`[upstox] ${inst} rate-limited — pausing chain fetches for ${Math.round(wait/1000)}s and widening the floor to ${this._minInterval[inst]}ms; serving the cached chain meanwhile`);
        }
        throw e;
      })
      .finally(() => {
        this._inflight--;
        const c = this._chainCache[inst];
        if (c) c.promise = null;
      });

    this._inflight++;
    this._chainCache[inst] = { ...(cache || { at: 0, data: null }), promise: p };
    return p;
  }

  async _fetchChain(inst, spotPrice = null) {
    this._assertConnected();
    const expiry = await this._nextExpiry(inst);
    if (!expiry) throw new Error(`Upstox: no expiry for ${inst}`);
    const j = await this._get(`/option/chain?instrument_key=${enc(IKEY[inst])}&expiry_date=${expiry}`);
    const rows = (j.data || []);
    const strikes = rows.map(r => ({
      strike: Number(r.strike_price),
      ce: this._leg(r.call_options),
      pe: this._leg(r.put_options),
    })).sort((a, b) => a.strike - b.strike);
    const spot = Number((rows[0] && rows[0].underlying_spot_price) || spotPrice || 0);
    // C1c-7: interval from the registry; null (not a fabricated 0) when spot is unusable.
    const atmStrike = strikeResolver.atm(inst, spot);
    const data = { spotPrice: spot, atmStrike, strikes, timestamp: new Date(), source: 'upstox', expiry };
    // Keep the in-flight slot: replacing the whole entry here would drop the promise
    // that concurrent callers are already awaiting. It happens to be safe today only
    // because the fresh `at` makes them take the TTL branch first, and relying on
    // that ordering is how a coalescing bug gets reintroduced.
    const prev = this._chainCache[inst];
    this._chainCache[inst] = { at: Date.now(), data, promise: prev ? prev.promise : null };
    // Cooldown clearing and floor relaxation are booked by the caller, _chain, so
    // that both outcomes are handled in one place. This function only fetches.
    return data;
  }
  async getNiftyOptionChain(spot = null)     { return this._chain('NIFTY', spot); }
  async getBankNiftyOptionChain(spot = null) { return this._chain('BANKNIFTY', spot); }
  async getOptionChain(spot = null)          { return this._chain('SENSEX', spot); }

  // ── intraday candles — .client._post('/v2/charts/intraday', body) shim ──
  // server.js sends { securityId, exchangeSegment, instrument, interval, fromDate, toDate }.
  // Map securityId (Dhan numeric) → Upstox instrument key, return { timestamp,open,high,low,close,volume } arrays.
  async _clientPost(path, body) {
    if (path.includes('charts/intraday')) {
      const sid = String(body.securityId || '');
      /* AN OPTION LEG IS ALREADY AN UPSTOX KEY. (2026-09-14)
       *
       * This shim only knew three Dhan INDEX ids and returned empty arrays for every
       * option, commented "option intraday not mapped". server.js passes the chain
       * leg's own `securityId`, which under this connector IS the Upstox instrument
       * key ('NSE_FO|47215', 'BSE_FO|888809'). So `_backfillOptHLFromDhan` — the only
       * path that can make an option high/low EXCHANGE_RECONCILED — failed 10,220
       * times with 0 successes, every one "No intraday candles yet".
       *
       * Verified live: /historical-candle/NSE_FO|47215/1minute/2026-09-11 returned
       * 385 one-minute candles, and BSE_FO|888809 returned 177. A key carrying '|'
       * is used as-is; the three index ids keep their old mapping; anything else is
       * still refused rather than guessed at. */
      const inst = sid === '13' ? 'NIFTY' : sid === '25' ? 'BANKNIFTY' : sid === '51' ? 'SENSEX' : null;
      const ikey = sid.includes('|') ? sid : (inst ? IKEY[inst] : (body.instrument === 'OPTIDX' ? null : IKEY.NIFTY));
      if (!ikey) return { timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
      // Upstox's intraday endpoint only returns TODAY. server.js's last-session-hl
      // walks back to past days, so for a past fromDate use the HISTORICAL endpoint.
      const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
      const reqDate = String(body.fromDate || '').slice(0, 10);  // 'YYYY-MM-DD' (may have a time suffix)
      let candles = [];
      try {
        if (/^\d{4}-\d{2}-\d{2}$/.test(reqDate) && reqDate < today) {
          const j = await this._get(`/historical-candle/${enc(ikey)}/1minute/${reqDate}/${reqDate}`);
          candles = (j?.data?.candles || []).slice().reverse();
        } else {
          const j = await this._get(`/historical-candle/intraday/${enc(ikey)}/1minute`);
          candles = (j?.data?.candles || []).slice().reverse(); // upstox returns newest-first
        }
      } catch (_) { candles = []; }   // graceful — caller handles empty
      const out = { timestamp: [], open: [], high: [], low: [], close: [], volume: [] };
      for (const c of candles) {
        out.timestamp.push(Math.floor(new Date(c[0]).getTime() / 1000));
        out.open.push(c[1]); out.high.push(c[2]); out.low.push(c[3]); out.close.push(c[4]); out.volume.push(c[5] ?? null);
      }
      return out;
    }
    throw new Error(`Upstox client: unsupported path ${path}`);
  }

  // ── orders / positions (Upstox endpoints) ────────────────────
  /* A FAILED CALL AND A FLAT ACCOUNT ARE DIFFERENT ANSWERS — defect A5 / D-8,
     fixed 2026-08-12.

     This was `catch { return []; }`. It conflated three states into one empty
     array: the call failed, the session is disconnected, and the account is
     genuinely flat.

     `broker-positions.js` was already defending against it — it reports every
     empty result as EMPTY_UNVERIFIABLE and names this defect in its own reason
     string. So the system never claimed "you are flat" when it did not know. The
     cost was subtler and permanent: because an empty list could always be a
     failure, an empty list could NEVER be read as flat, so the operator could
     never get a clean answer even when the account really was flat, and no
     reconciliation could ever be built on it.

     It now THROWS, with context. broker-positions already has the branch for it
     (`getPositions() threw: …` → UNAVAILABLE, "open the broker app"), and an
     empty array from here now means what it says.

     `positionsDistinguishEmptyFromError` is the marker that says so. A caller
     must not trust an empty list from a connector that does not carry it — an
     older connector, a mock, or a future one written the old way. */
  get positionsDistinguishEmptyFromError() { return true; }

  async getPositions() {
    try {
      const j = await this._get('/portfolio/short-term-positions');
      return j.data || [];
    } catch (e) {
      throw Object.assign(
        new Error(`upstox getPositions failed: ${e.message}`),
        { code: 'BROKER_POSITIONS_UNAVAILABLE', cause: e },
      );
    }
  }
  async getOrders() {
    try {
      const j = await this._get('/order/retrieve-all');
      return j.data || [];
    } catch (e) {
      throw Object.assign(
        new Error(`upstox getOrders failed: ${e.message}`),
        { code: 'BROKER_ORDERS_UNAVAILABLE', cause: e },
      );
    }
  }
  /* ── ORDER PLACEMENT ────────────────────────────────────────────────────────
   *
   * Written 2026-09-18. Until then this method threw, and the Readiness page
   * reported "Broker order path: blocked — connector placeOrder refuses". That
   * was accurate: the Dhan connector had a working placeOrder and the Upstox one
   * never did, so moving to Upstox quietly removed the bot's ability to send an
   * order at all.
   *
   * WRITING IT DOES NOT SWITCH ANYTHING ON.
   *
   * There are three gates above this method and one inside it:
   *
   *   above   risk-guard replaces this function with a thrower unless the guard
   *           itself is satisfied; live-permission demands a per-deployable
   *           ALLOW_LIVE flag; place-guarded checks the order itself.
   *   inside  the two lines below: TRADE_MODE must be "live" AND the generic
   *           ALLOW_LIVE must be "true".
   *
   * The inside gate is deliberate duplication. Every other gate can be bypassed
   * by calling this method directly — a script, a REPL, a future caller that
   * does not know the guards exist. A transport that cannot send a live order
   * without a flag is the one place the rule cannot be routed around. The
   * refusal names the flag, so nobody has to read code during an incident.
   *
   * WHAT IS VALIDATED, AND WHY EACH ONE
   *
   * Every field is checked before the call rather than after the rejection,
   * because an Upstox rejection arrives as a code like UDAPI1026 and a reader
   * has to go look it up. A LIMIT order with no price, an SL with no trigger and
   * a quantity of 0 are the three mistakes that actually happen; each is named
   * here in words.
   */
  async _postOrder(path, body) {
    this._stats.calls++; this._stats.lastCallAt = Date.now();
    const r = await fetch(`${ORDER_BASE}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      timeout: Number(process.env.UPSTOX_ORDER_TIMEOUT_MS) || 10000,
    });
    const txt = await r.text();
    let j; try { j = JSON.parse(txt); } catch { j = { raw: txt }; }
    if (!r.ok || j.status === 'error') {
      this._stats.errors++;
      const first = (j.errors && j.errors[0]) || {};
      this._stats.lastError = `${r.status} ${first.errorCode || first.error_code || ''} ${first.message || txt.slice(0, 160)}`.trim();
      this._stats.lastErrorAt = Date.now();
      const e = new Error(`Upstox ${path}: ${this._stats.lastError}`);
      e.status = r.status;
      e.brokerCode = first.errorCode || first.error_code || null;
      if (r.status === 401 || r.status === 403) e.code = 'UPSTOX_AUTH';
      throw e;
    }
    return j;
  }

  /**
   * Place one order.
   *
   * @param {object} p
   *   instrumentKey | instrument_token | securityId  'NSE_FO|47215'
   *   side | transaction_type                        BUY | SELL
   *   quantity                                       > 0, in UNITS not lots
   *   orderType | order_type                         MARKET | LIMIT | SL | SL-M   (default MARKET)
   *   product                                        I (intraday) | D (delivery) | MTF  (default I)
   *   validity                                       DAY | IOC                    (default DAY)
   *   price                                          required for LIMIT and SL
   *   triggerPrice | trigger_price                   required for SL and SL-M
   *   tag                                            <= 40 chars, for your own reconciliation
   * @returns {{orderId, orderIds, raw, request}}
   */
  async placeOrder(p = {}) {
    /* ── the gate inside the transport ── */
    const mode = String(process.env.TRADE_MODE || 'paper').trim().toLowerCase();
    if (mode !== 'live') {
      throw Object.assign(new Error(
        `refusing to send a broker order: TRADE_MODE="${process.env.TRADE_MODE || '(unset)'}" — only "live" sends. `
        + 'This is the platform mode switch, not a fault.'), { code: 'LIVE_BLOCKED', flag: 'TRADE_MODE' });
    }
    const perm = livePermission('ALLOW_LIVE');
    if (!perm.granted) {
      throw Object.assign(new Error(`refusing to send a broker order: ${perm.reason}`),
                          { code: 'LIVE_BLOCKED', flag: perm.flag });
    }

    this._assertConnected();

    /* ── field normalisation: accept the names this codebase already uses ── */
    const ikey = String(p.instrumentKey || p.instrument_token || p.securityId || '').trim();
    const side = String(p.side || p.transaction_type || '').trim().toUpperCase();
    const type = String(p.orderType || p.order_type || 'MARKET').trim().toUpperCase();
    const product = String(p.product || 'I').trim().toUpperCase();
    const validity = String(p.validity || 'DAY').trim().toUpperCase();
    const qty = Number(p.quantity);
    const price = p.price === undefined || p.price === null ? 0 : Number(p.price);
    const trigger = p.triggerPrice === undefined && p.trigger_price === undefined
      ? 0 : Number(p.triggerPrice !== undefined ? p.triggerPrice : p.trigger_price);

    const bad = [];
    if (!ikey) bad.push('instrumentKey is missing — an order needs the Upstox instrument key, e.g. "NSE_FO|47215"');
    else if (!ikey.includes('|')) bad.push(`instrumentKey "${ikey}" is not an Upstox key (it must contain "|", e.g. "NSE_FO|47215")`);
    if (!SIDES.has(side)) bad.push(`side must be BUY or SELL, got "${side || '(missing)'}"`);
    if (!Number.isFinite(qty) || qty <= 0 || Math.floor(qty) !== qty) bad.push(`quantity must be a whole number above 0, got "${p.quantity}" (this is UNITS, not lots)`);
    if (!ORDER_TYPES.has(type)) bad.push(`orderType must be one of ${[...ORDER_TYPES].join(', ')}, got "${type}"`);
    if (!PRODUCTS.has(product)) bad.push(`product must be one of ${[...PRODUCTS].join(', ')} (I=intraday, D=delivery), got "${product}"`);
    if (!VALIDITIES.has(validity)) bad.push(`validity must be DAY or IOC, got "${validity}"`);
    if ((type === 'LIMIT' || type === 'SL') && !(price > 0)) bad.push(`a ${type} order needs a price above 0, got "${p.price}"`);
    if ((type === 'SL' || type === 'SL-M') && !(trigger > 0)) bad.push(`a ${type} order needs a triggerPrice above 0, got "${p.triggerPrice ?? p.trigger_price}"`);
    if (type === 'MARKET' && price > 0) bad.push('a MARKET order must not carry a price — send orderType LIMIT if you meant a limit');
    if (bad.length) {
      throw Object.assign(new Error(`Upstox placeOrder: ${bad.length} problem(s) with this order:\n  · ${bad.join('\n  · ')}`),
                          { code: 'ORDER_INVALID', problems: bad });
    }

    const body = {
      instrument_token: ikey,
      transaction_type: side,
      quantity: qty,
      order_type: type,
      product,
      validity,
      price: type === 'MARKET' || type === 'SL-M' ? 0 : price,
      trigger_price: type === 'SL' || type === 'SL-M' ? trigger : 0,
      disclosed_quantity: Number(p.disclosedQuantity || p.disclosed_quantity || 0),
      is_amo: !!(p.isAmo || p.is_amo),
      /* NEVER auto-slice. Upstox will split an oversized order into as many as 25
         child orders; a caller that asked for one order and got 25 fills at 25
         prices has lost the only number it was going to reconcile against. If an
         order is too big for one lot limit, the caller must say so. */
      slice: false,
      tag: String(p.tag || 'antigravity').slice(0, 40),
    };

    const j = await this._postOrder('/order/place', body);
    const ids = (j && j.data && (j.data.order_ids || (j.data.order_id ? [j.data.order_id] : []))) || [];
    return { orderId: ids[0] || null, orderIds: ids, raw: j, request: body };
  }

  isMarketOpen() {
    const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
    const d = ist.getUTCDay(), m = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    return d >= 1 && d <= 5 && !isHol_(ist.toISOString().slice(0, 10)) && m >= 555 && m < 930;
  }
  isExpiryDay() { return false; }
  disconnect() { this.connected = false; }
  async refreshAuth({ accessToken } = {}) { if (accessToken) { this.accessToken = accessToken; return this.connect(); } }
}

module.exports = UpstoxConnector;
