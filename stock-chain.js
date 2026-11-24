'use strict';
/**
 * stock-chain — the single-stock option chain lane 9 said it could not have.
 *
 * WHAT THIS CORRECTS
 *
 * `fo-lanes.js` lane 9 declares:
 *
 *   "per-STOCK derivatives. The chain here is index-only, so a single-stock
 *    catalyst from lanes 1-8 cannot be confirmed on its own futures/options...
 *    This is the largest gap in the design as built."
 *
 * That was true, and the cause was NOT the broker. `upstox-connector.js` restricts
 * the chain to three entries in a hardcoded `IKEY` table of index keys, while the
 * endpoint itself takes any `instrument_key` — and all 210 F&O-eligible stocks
 * already carry theirs in `data/stock-universe.json` as `k`.
 *
 * [VERIFIED 2026-09-11] on four symbols, on the existing subscription:
 *
 *   RELIANCE   194 contracts, 3 expiries, 40 strikes, LTP + OI + volume + IV
 *   TCS        44 strikes, 41 with open interest
 *   ABCAPITAL  26 strikes, 26 with open interest
 *   360ONE     21 strikes, 17 with open interest
 *
 * So the largest declared gap in this feature was a three-line table, not a
 * purchase.
 *
 * THE RULES THIS MODULE KEEPS
 *
 *   null is not zero.   An OI of 0 on a listed strike is a real fact — nobody
 *                       holds it. A MISSING OI is not that fact, and the two are
 *                       never merged.
 *   quiet is not absent. A chain that fetched and showed no activity is an
 *                       answer. A chain that could not be fetched is not.
 *   it does not judge.  It returns what the market shows. Whether that confirms
 *                       a catalyst is lane 9's decision, not this module's.
 */

const BASE = 'https://api.upstox.com/v2';
const TIMEOUT_MS = Number(process.env.STOCK_CHAIN_TIMEOUT_MS || 20000);
/* A stock chain is not a tick feed. One fetch a minute per symbol is ample for
   confirming a catalyst, and it keeps a per-candidate lookup from turning into a
   poll of the whole F&O universe. */
const MIN_GAP_MS = Number(process.env.STOCK_CHAIN_MIN_GAP_MS || 60000);

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
/* Sum that stays null when there was nothing to add. `[].reduce` with a 0 seed
   would report "zero open interest" for a chain we never read. */
const sumOrNull = (xs) => {
  let acc = null;
  for (const x of xs) { if (x !== null) acc = (acc === null ? 0 : acc) + x; }
  return acc;
};

class StockChain {
  constructor(opts = {}) {
    this.token = opts.token || process.env.UPSTOX_ACCESS_TOKEN || '';
    this.fetchImpl = opts.fetch || globalThis.fetch;
    this.base = opts.base || BASE;
    this.minGapMs = num(opts.minGapMs) ?? MIN_GAP_MS;
    this.universe = opts.universe || null;       // symbol -> row, injectable for tests
    this._cache = new Map();                     // symbol -> { at, result }
    this._inflight = new Map();
    this._stats = { calls: 0, ok: 0, failed: 0, cached: 0, noKey: 0 };
  }

  _key(symbol) {
    const s = String(symbol || '').trim().toUpperCase();
    if (!s) return null;
    if (this.universe) { const r = this.universe.get(s); return r && r.f === 1 ? r.k || null : null; }
    if (!this._uni) {
      this._uni = new Map();
      try {
        const u = require('./data/stock-universe.json');
        for (const row of (u.stocks || [])) this._uni.set(String(row.s).toUpperCase(), row);
      } catch (e) {
        /* NOT silent, and not an empty map pretending to be one. If the
           instrument master cannot be read, every lookup would return
           NO_INSTRUMENT_KEY — which reads as "this stock has no derivatives"
           when the truth is "we could not check". The flag makes the two
           distinguishable downstream. */
        this._uni = new Map();
        this._uniError = e.message;
        console.warn(`[stock-chain] instrument master unreadable: ${e.message}. Every lookup will `
          + 'report NO_UNIVERSE, which is NOT the same as a stock being ineligible.');
      }
    }
    const r = this._uni.get(s);
    return r && r.f === 1 ? r.k || null : null;
  }

  status() {
    return {
      source: 'Upstox option chain, per stock',
      works: this._stats.ok > 0,
      configured: !!this.token,
      stats: { ...this._stats },
      cached: this._cache.size,
      note: this.token ? null : 'no UPSTOX_ACCESS_TOKEN — every lookup will report NOT_CONFIGURED, '
        + 'which is NOT the same as a stock having no derivatives',
    };
  }

  async _get(path) {
    const r = await this.fetchImpl(`${this.base}${path}`, {
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const txt = await r.text();
    let j = null;
    let parseError = null;
    /* A 200 carrying HTML is the usual broker failure and it must not look
       like an empty chain. The reason travels with the response. */
    try { j = JSON.parse(txt); } catch (e) { parseError = e.message; }
    return { status: r.status, ok: r.ok && !parseError, json: j, bytes: txt.length, parseError };
  }

  /**
   * @returns {{ok:boolean, symbol:string, reason:string|null, detail:string|null,
   *             expiry:string|null, strikes:number|null, ceOi:number|null, peOi:number|null,
   *             ceVol:number|null, peVol:number|null, atmIv:number|null, cached:boolean}}
   */
  async get(symbol) {
    const sym = String(symbol || '').trim().toUpperCase();
    const fail = (reason, detail) => {
      this._stats.failed++;
      /* Every failure shape returns the SAME field set with nulls, so a caller
         that forgets to read `ok` gets nulls rather than plausible zeros. */
      return { ok: false, symbol: sym, reason, detail, expiry: null, strikes: null,
               ceOi: null, peOi: null, ceVol: null, peVol: null, atmIv: null, cached: false };
    };

    if (!sym) return fail('NO_SYMBOL', 'empty symbol');
    if (!this.token) return fail('NOT_CONFIGURED', 'no UPSTOX_ACCESS_TOKEN in this process');

    const key = this._key(sym);
    if (!key) {
      this._stats.noKey++;
      if (this._uniError) {
        return fail('NO_UNIVERSE',
          `the instrument master could not be read (${this._uniError}) — this stock's eligibility `
          + 'is UNKNOWN, not absent');
      }
      /* Distinct from a fetch failure: this stock is not F&O-eligible, or is not
         in the instrument master at all. Lane 1's gate already rejects those, so
         reaching here means the two disagree and that is worth seeing. */
      return fail('NO_INSTRUMENT_KEY',
        'not F&O-eligible in data/stock-universe.json, or absent from the instrument master');
    }

    const hit = this._cache.get(sym);
    if (hit && Date.now() - hit.at < this.minGapMs) {
      this._stats.cached++;
      return { ...hit.result, cached: true };
    }
    if (this._inflight.has(sym)) { this._stats.cached++; return this._inflight.get(sym); }

    const p = this._fetch(sym, key).finally(() => this._inflight.delete(sym));
    this._inflight.set(sym, p);
    return p;
  }

  async _fetch(sym, key) {
    this._stats.calls++;
    const fail = (reason, detail) => {
      this._stats.failed++;
      return { ok: false, symbol: sym, reason, detail, expiry: null, strikes: null,
               ceOi: null, peOi: null, ceVol: null, peVol: null, atmIv: null, cached: false };
    };
    const enc = encodeURIComponent;

    try {
      const c = await this._get(`/option/contract?instrument_key=${enc(key)}`);
      if (!c.ok) return fail('HTTP_' + c.status, 'the broker refused the contract list');
      const expiries = [...new Set((c.json && c.json.data || []).map((x) => x.expiry).filter(Boolean))].sort();
      if (!expiries.length) {
        /* A REAL answer: this instrument has no listed option contracts. Not a
           failure, and not something to retry. */
        this._stats.ok++;
        return { ok: true, symbol: sym, reason: 'NO_CONTRACTS',
                 detail: 'the broker lists no option contracts for this instrument',
                 expiry: null, strikes: 0, ceOi: null, peOi: null, ceVol: null, peVol: null,
                 atmIv: null, cached: false };
      }

      const expiry = expiries[0];
      const r = await this._get(`/option/chain?instrument_key=${enc(key)}&expiry_date=${expiry}`);
      if (!r.ok) return fail('HTTP_' + r.status, 'the broker refused the chain');
      const rows = (r.json && r.json.data) || [];

      const ce = rows.map((x) => (x.call_options || {}).market_data || {});
      const pe = rows.map((x) => (x.put_options || {}).market_data || {});
      const mid = rows.length ? rows[Math.floor(rows.length / 2)] : null;
      const midGreeks = mid ? ((mid.call_options || {}).option_greeks || {}) : {};

      const out = {
        ok: true, symbol: sym, reason: null, detail: null,
        expiry, strikes: rows.length,
        ceOi: sumOrNull(ce.map((m) => num(m.oi))),
        peOi: sumOrNull(pe.map((m) => num(m.oi))),
        ceVol: sumOrNull(ce.map((m) => num(m.volume))),
        peVol: sumOrNull(pe.map((m) => num(m.volume))),
        /* Nearest-the-middle strike's IV, not an average. Averaging IV across a
           skewed chain produces a number that matches no strike anyone trades. */
        atmIv: num(midGreeks.iv),
        atmStrike: mid ? num(mid.strike_price) : null,
        cached: false,
      };
      this._stats.ok++;
      this._cache.set(sym, { at: Date.now(), result: out });
      return out;
    } catch (e) {
      return fail('UNREACHABLE', e.message);
    }
  }
}

/* The FULL chain, for stock-options.js. Same key lookup, same cache window per
   symbol, but the broker's rows are returned verbatim so every derived number
   downstream can name the field it came from. Contract lists are cached for the
   day: an expiry list does not change between sweeps. */
StockChain.prototype.getFull = async function (symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  const fail = (reason, detail) => { this._stats.failed++; return { ok: false, symbol: sym, reason, detail, expiry: null, rows: [] }; };
  if (!sym) return fail('NO_SYMBOL', 'empty symbol');
  if (!this.token) return fail('NOT_CONFIGURED', 'no UPSTOX_ACCESS_TOKEN in this process');
  const key = this._key(sym);
  if (!key) return fail(this._uniError ? 'NO_UNIVERSE' : 'NO_INSTRUMENT_KEY', this._uniError || 'not F&O-eligible or absent from the instrument master');
  this._fullCache = this._fullCache || new Map();
  this._expiryCache = this._expiryCache || new Map();
  const hit = this._fullCache.get(sym);
  if (hit && Date.now() - hit.at < this.minGapMs) { this._stats.cached++; return { ...hit.result, cached: true }; }
  const enc = encodeURIComponent;
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  try {
    let exp = this._expiryCache.get(sym);
    if (!exp || exp.day !== today) {
      this._stats.calls++;
      const c = await this._get(`/option/contract?instrument_key=${enc(key)}`);
      if (!c.ok) return fail('HTTP_' + c.status, c.parseError ? `contract list not JSON: ${c.parseError}` : 'the broker refused the contract list');
      const expiries = [...new Set((c.json && c.json.data || []).map((x) => x.expiry).filter(Boolean))].sort();
      exp = { day: today, expiries }; this._expiryCache.set(sym, exp);
    }
    if (!exp.expiries.length) { this._stats.ok++; return { ok: true, symbol: sym, reason: 'NO_CONTRACTS', detail: 'the broker lists no option contracts', expiry: null, rows: [] }; }
    const expiry = exp.expiries[0];
    this._stats.calls++;
    const r = await this._get(`/option/chain?instrument_key=${enc(key)}&expiry_date=${expiry}`);
    if (!r.ok) return fail('HTTP_' + r.status, r.parseError ? `chain not JSON: ${r.parseError}` : 'the broker refused the chain');
    const rows = (r.json && r.json.data) || [];
    const receivedAt = Date.now(); // local processing time, not the provider's Greek quote time
    const result = { ok: true, symbol: sym, reason: null, detail: null, expiry, rows, cached: false, at: receivedAt, receivedAt, source: 'upstox' };
    this._stats.ok++;
    this._fullCache.set(sym, { at: Date.now(), result });
    return result;
  } catch (e) { return fail('UNREACHABLE', e.message); }
};

module.exports = { StockChain, num, sumOrNull };
