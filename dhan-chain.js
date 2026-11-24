'use strict';
/**
 * dhan-chain — one stock's option chain from Dhan, in the shape the sweep already reads.
 *
 * WHY IT MIMICS THE OLD SHAPE
 *
 *   `stock-options.js` understands one chain format: rows of
 *   { strike_price, underlying_spot_price, call_options:{market_data, option_greeks}, put_options:{…} }.
 *   Every indicator, every archive line and every test is built on it. Translating
 *   Dhan into that shape here means the broker changes and NOTHING downstream does —
 *   no new field names to chase through 200 files, and yesterday's archive stays
 *   readable beside today's.
 *
 * WHAT DHAN GIVES THAT UPSTOX DID NOT (measured 2026-09-24, POWERGRID 2026-09-29)
 *
 *   91 strikes where Upstox returned 36, and per strike: previous_oi, previous_volume,
 *   previous_close_price, average_price, top bid/ask with quantities, implied
 *   volatility, and the full greeks — delta, theta, gamma, vega. The sweep reads what
 *   it always read; the extra fields are carried through for whoever wants them.
 *
 * THE RATE LIMIT IS THE DESIGN CONSTRAINT
 *
 *   Dhan allows ONE option-chain request every three seconds. That is not a
 *   suggestion: exceeding it earns a refusal for everyone in this process. So every
 *   chain call goes through one queue with a floor of DHAN_CHAIN_MIN_GAP_MS, and the
 *   expiry list — which changes weekly, not per tick — is cached for the day. Chain
 *   plus expiry on every stock would be one call every 1.5 s and would breach it.
 *
 * WHAT IT REFUSES
 *
 *   null is not zero.        A missing OI is null. An OI of 0 on a listed strike is a
 *                            fact and stays 0.
 *   quiet is not absent.     A chain that returned no contracts is an answer; a chain
 *                            that could not be fetched is not, and they never share a
 *                            return shape.
 *   no token, no guessing.   Without a usable token it returns NOT_CONFIGURED rather
 *                            than an empty chain that would read as "nothing trades".
 */
const fs = require('fs');
const path = require('path');
const stockGreeks = require('./stock-option-greeks');
const auth = require('./dhan-auth');
const rate = require('./dhan-rate');
const contractName = require('./contract-name');   // records each Dhan expiry list (docs/252: expiry only from Dhan)

const BASE = () => String(process.env.DHAN_BASE_URL || 'https://api.dhan.co').replace(/\/+$/, '');
const CLIENT = () => String(process.env.DHAN_CLIENT_CODE || process.env.DHAN_CLIENT_ID || '').trim();
const TIMEOUT_MS = () => Number(process.env.DHAN_TIMEOUT_MS || 20000);
const MIN_GAP_MS = () => Number(process.env.DHAN_CHAIN_MIN_GAP_MS || 3100);
/* 0 = every strike Dhan sends. A number keeps that many strikes either side of the
   spot, which bounds the archive: 91 strikes instead of 36 is 2.5x the daily file. */
const WINDOW = () => Math.max(0, Number(process.env.DHAN_CHAIN_STRIKE_WINDOW || 0));
const SEG = { E: 'NSE_EQ', D: 'NSE_FNO', I: 'IDX_I', M: 'MCX_COMM' };
const istDay = (ms = Date.now()) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));

class DhanChain {
  /** @param {object} [opts] { mapPath, now, fetchImpl, tokenProvider } */
  constructor(opts = {}) {
    this.now = opts.now || (() => Date.now());
    this.fetchImpl = opts.fetchImpl || ((...a) => fetch(...a));
    this.tokenProvider = opts.tokenProvider || (() => auth.ensureValid());
    this.mapPath = opts.mapPath || path.join(__dirname, 'data', 'dhan', 'instrument-map.json');
    this._map = null; this._mapError = null;
    this._expiry = new Map();          // symbol → { day, expiries }
    this._lastCallAt = 0;
    this._queue = Promise.resolve();   // every chain call passes through here, in order
    this._token = null;
    this._stats = { calls: 0, ok: 0, failed: 0, cached: 0, waitedMs: 0, expiryCalls: 0, lastError: null, lastAt: null };
    this._loadMap();
  }

  _loadMap() {
    try {
      const j = require('./safe-write').readJsonSync(this.mapPath, { fallback: null });
      this._map = j && j.map ? j.map : null;
      this._mapError = this._map ? null : 'the instrument map file has no `map` — run: node tools/dhan-map-instruments.js --write';
    } catch (e) {
      this._map = null;
      this._mapError = `${e.message} — run: node tools/dhan-map-instruments.js --write`;
    }
  }

  ids(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    const m = this._map ? this._map[sym] : null;
    if (!m || !m.options || !m.options.underlyingSecurityId) return null;
    return { scrip: Number(m.options.underlyingSecurityId), seg: SEG[m.options.segment] || 'NSE_FNO',
             equityId: m.equity ? Number(m.equity.securityId) : null, lot: m.options.lotSizes ? Number(m.options.lotSizes[m.options.lotSizes.length - 1]) : null };
  }

  /**
   * Every chain call in the PROCESS waits in one lane — not one per object.
   *
   * MEASURED 2026-09-25, minutes after the open: this module spaced its calls 3.1 s
   * apart and dhan-connector spaced its own the same, and together they asked twice as
   * often as the account allows. 4 of the first 27 stocks were lost to
   * "805: Too many requests". Spacing only one caller respects is not spacing.
   */
  _serialise(fn) { return rate.run('chain', MIN_GAP_MS(), fn); }

  async _token_() {
    const t = await this.tokenProvider();
    if (!t || !t.ok || !t.token) return { ok: false, reason: 'NO_TOKEN', detail: (t && t.message) || 'no usable Dhan token' };
    this._token = t.token;
    return { ok: true, token: t.token };
  }

  async _post(pathname, body, token) {
    const r = await this.fetchImpl(`${BASE()}${pathname}`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'access-token': token, 'client-id': CLIENT() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS()),
    });
    const text = await r.text();
    let json = null, parseError = null;
    try { json = JSON.parse(text); } catch (e) { parseError = e.message; }
    return { status: r.status, ok: r.status >= 200 && r.status < 300, json, text, parseError };
  }

  /** The expiries for this underlying: from the downloaded master first, the API only if it must.
   *
   * MEASURED 2026-09-24: asking the API costs a 3.1-second slot per symbol, so 210 stocks
   * would spend eleven minutes a day on a list that Dhan already publishes in the scrip
   * master we download anyway (SM_EXPIRY_DATE, one row per contract). Using the file makes
   * those calls zero and leaves the whole rate-limit budget for chains. The API stays as
   * the fallback for a symbol the master does not cover. */
  async expiries(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    const day = istDay(this.now());
    const hit = this._expiry.get(sym);
    if (hit && hit.day === day) return { ok: true, expiries: hit.expiries, cached: true };
    const fromMap = this._map && this._map[sym] && this._map[sym].options ? (this._map[sym].options.expiries || []) : [];
    const future = fromMap.filter((x) => String(x) >= day).sort();
    if (future.length) {
      this._expiry.set(sym, { day, expiries: future, from: "scrip master" });
      this._stats.expiryFromMaster = (this._stats.expiryFromMaster || 0) + 1;
      return { ok: true, expiries: future, cached: false, from: "scrip master" };
    }
    const ids = this.ids(sym);
    if (!ids) return { ok: false, reason: 'NO_INSTRUMENT', detail: this._mapError || `${sym} is not in the Dhan instrument map` };
    const t = await this._token_();
    if (!t.ok) return t;
    const r = await this._serialise(() => {
      this._stats.expiryCalls++;
      return this._post('/v2/optionchain/expirylist', { UnderlyingScrip: ids.scrip, UnderlyingSeg: ids.seg }, t.token);
    });
    const list = (r.json && (r.json.data || r.json.Data)) || [];
    if (!r.ok || !Array.isArray(list) || !list.length) {
      const why = (r.json && (r.json.errorMessage || r.json.message)) || r.parseError || String(r.text || '').slice(0, 140);
      return { ok: false, reason: `HTTP_${r.status}`, detail: why || 'no expiry list' };
    }
    const expiries = [...new Set(list.map(String))].sort();
    contractName.noteExpiryList(sym, expiries, 'dhan-expirylist');
    this._expiry.set(sym, { day, expiries });
    return { ok: true, expiries, cached: false };
  }

  /**
   * One stock's nearest-expiry chain, in the shape stock-options.js reads.
   * @returns {{ok:boolean, symbol:string, expiry:string|null, rows:Array, reason?:string, detail?:string}}
   */
  async getFull(symbol, { expiry = null } = {}) {
    const sym = String(symbol || '').trim().toUpperCase();
    const fail = (reason, detail) => { this._stats.failed++; this._stats.lastError = `${sym}: ${reason} ${detail || ''}`.trim(); return { ok: false, symbol: sym, reason, detail: detail || null, expiry: null, rows: [], source: 'dhan' }; };
    if (!sym) return fail('NO_SYMBOL', 'empty symbol');
    const ids = this.ids(sym);
    if (!ids) return fail(this._mapError ? 'NO_MAP' : 'NO_INSTRUMENT', this._mapError || `${sym} is not in the Dhan instrument map`);

    let want = expiry;
    if (!want) {
      const e = await this.expiries(sym);
      if (!e.ok) return fail(e.reason || 'NO_EXPIRY', e.detail);
      const today = istDay(this.now());
      want = e.expiries.find((x) => x >= today) || e.expiries[0];
      if (!want) return fail('NO_EXPIRY', 'the expiry list came back empty');
    }

    const t = await this._token_();
    if (!t.ok) return fail('NOT_CONFIGURED', t.detail);

    let r = await this._serialise(() => {
      this._stats.calls++; this._stats.lastAt = new Date(this.now()).toISOString();
      return this._post('/v2/optionchain', { UnderlyingScrip: ids.scrip, UnderlyingSeg: ids.seg, Expiry: want }, t.token);
    });
    let reply = r;
    const refused = (x) => {
      const w = (x.json && (x.json.errorMessage || x.json.message)) || String(x.text || '');
      return x.status === 429 || /too many|rate limit|\b805\b/i.test(String(w));
    };
    if (!reply.ok && refused(reply)) {
      /* ONE retry, after backing the whole lane off. A stock lost here is not read again
         for a full round (about 14 minutes), so a single patient retry is worth more than
         a clean failure — and the lane penalty keeps the retry from causing the next one. */
      this._stats.rateRefusals = (this._stats.rateRefusals || 0) + 1;
      rate.noteRefusal('chain');
      rate.penalise('chain', MIN_GAP_MS());
      reply = await this._serialise(() => {
        this._stats.retries = (this._stats.retries || 0) + 1;
        return this._post('/v2/optionchain', { UnderlyingScrip: ids.scrip, UnderlyingSeg: ids.seg, Expiry: want }, t.token);
      });
    }
    if (!reply.ok) {
      const why = (reply.json && (reply.json.errorMessage || reply.json.message)) || reply.parseError || String(reply.text || '').slice(0, 160);
      return fail(refused(reply) ? 'RATE_LIMITED' : `HTTP_${reply.status}`, why);
    }
    r = reply;
    const data = r.json && r.json.data ? r.json.data : null;
    if (!data || !data.oc) return fail('NO_CHAIN', (r.json && (r.json.message || r.json.status)) || 'the reply carried no option chain');

    const spot = num(data.last_price);
    let entries = Object.entries(data.oc).map(([k, v]) => ({ k: Number(k), v }))
      .filter((x) => Number.isFinite(x.k))
      .sort((a, b) => a.k - b.k);
    /* An empty strike — no price, no OI, no volume on either side — is padding in
       Dhan's grid, not a contract anyone can trade. It is dropped so the archive is
       not two thirds zeros; a strike with a real 0 keeps its 0. */
    const alive = (s) => s && (num(s.last_price) || num(s.oi) || num(s.volume) || num(s.previous_oi));
    entries = entries.filter((x) => alive(x.v.ce) || alive(x.v.pe));
    const w = WINDOW();
    if (w > 0 && spot && entries.length > w * 2 + 1) {
      let nearest = 0;
      for (let i = 1; i < entries.length; i++) if (Math.abs(entries[i].k - spot) < Math.abs(entries[nearest].k - spot)) nearest = i;
      entries = entries.slice(Math.max(0, nearest - w), nearest + w + 1);
    }

    const side = (s) => {
      const o = s || {};
      const g = o.greeks || {};
      return {
        instrument_key: o.security_id ? `NSE_FNO|${o.security_id}` : null,
        market_data: {
          ltp: num(o.last_price), oi: num(o.oi), prev_oi: num(o.previous_oi), volume: num(o.volume),
          bid_price: num(o.top_bid_price), ask_price: num(o.top_ask_price),
          bid_qty: num(o.top_bid_quantity), ask_qty: num(o.top_ask_quantity),
          close_price: num(o.previous_close_price), average_price: num(o.average_price), prev_volume: num(o.previous_volume),
        },
        option_greeks: { iv: num(o.implied_volatility), ...stockGreeks.values(g) },
      };
    };
    const rows = entries.map(({ k, v }) => ({
      strike_price: k, underlying_spot_price: spot, expiry: want,
      call_options: side(v.ce), put_options: side(v.pe),
    }));
    this._stats.ok++;
    return { ok: true, symbol: sym, expiry: want, rows, source: 'dhan', receivedAt: this.now(), strikesReturned: Object.keys(data.oc).length, strikesKept: rows.length };
  }

  /**
   * The SUMMARY the F&O monitor reads — the same field set stock-chain.get() returns,
   * so lane 9 does not learn that the broker changed.
   *
   * Every failure carries the same fields as a success, all null. A caller that forgets
   * to read `ok` then gets nulls rather than plausible zeros, which is the rule the
   * Upstox version was written to keep and the reason this mirrors it exactly.
   */
  async get(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    const blank = (reason, detail) => ({ ok: false, symbol: sym, reason, detail: detail || null, expiry: null, strikes: null,
                                         ceOi: null, peOi: null, ceVol: null, peVol: null, atmIv: null, cached: false, source: 'dhan' });
    const full = await this.getFull(sym);
    if (!full.ok) return blank(full.reason, full.detail);
    let ceOi = null, peOi = null, ceVol = null, peVol = null, atm = null;
    const spot = full.rows.length ? full.rows[0].underlying_spot_price : null;
    for (const r of full.rows) {
      const c = r.call_options.market_data, p = r.put_options.market_data;
      if (c.oi !== null) ceOi = (ceOi || 0) + c.oi;
      if (p.oi !== null) peOi = (peOi || 0) + p.oi;
      if (c.volume !== null) ceVol = (ceVol || 0) + c.volume;
      if (p.volume !== null) peVol = (peVol || 0) + p.volume;
      if (spot !== null && (!atm || Math.abs(r.strike_price - spot) < Math.abs(atm.strike_price - spot))) atm = r;
    }
    const ivs = atm ? [atm.call_options.option_greeks.iv, atm.put_options.option_greeks.iv].filter((x) => x > 0) : [];
    return { ok: true, symbol: sym, expiry: full.expiry, strikes: full.rows.length,
             ceOi, peOi, ceVol, peVol,
             atmIv: ivs.length ? Math.round((ivs.reduce((a, b) => a + b, 0) / ivs.length) * 100) / 100 : null,
             spot, atmStrike: atm ? atm.strike_price : null, cached: false, source: 'dhan' };
  }

  status() {
    return {
      source: 'dhan', mapped: this._map ? Object.keys(this._map).length : 0, mapError: this._mapError,
      minGapMs: MIN_GAP_MS(), strikeWindow: WINDOW() || 'all strikes',
      expiriesCachedFor: this._expiry.size, ...this._stats, lanes: rate.stats(),
      note: 'Dhan allows one option-chain request every 3 seconds; every call in this process is queued behind that floor',
    };
  }
}

module.exports = { DhanChain, SEG, istDay };
