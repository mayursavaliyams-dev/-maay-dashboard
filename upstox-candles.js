'use strict';
/**
 * upstox-candles — past-day 1-min and daily candles from Upstox, for ema-cross.js.
 *
 * A copy of the EMA scanner's own Upstox history reader (the code below is unchanged),
 * kept as its own file so ema-cross does not depend on the scanner's folder — the
 * scanner must stay removable on its own (its rollback test counts every file that
 * refers to it).
 *
 * WHY UPSTOX: every Dhan call of the bot shares ONE account's candle budget (about one
 * request a second). Upstox is a separate account with its own limits (25/s, 250/min,
 * 1000/30 min per API); the bot already holds a read-only Upstox analytics token
 * (UPSTOX_ACCESS_TOKEN). Past exchange candles do not change, so the vendor does not
 * matter for them.
 *
 * WHAT IT REFUSES: no token → disabled. An instrument it cannot map from Upstox's own
 * instrument master → an error, never a guessed key. Over its own 30-minute budget → an
 * error before the call, never a 429 at the broker. The token is read from the
 * environment and never logged or returned. No order path here.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BASE = () => String(process.env.UPSTOX_HISTORY_BASE || 'https://api.upstox.com/v3').replace(/\/+$/, '');
const MASTER_URL = (ex) => `https://assets.upstox.com/market-quote/instruments/exchange/${ex}.json.gz`;
/* Upstox index keys (the same names upstox-connector.js uses for three of them). */
const INDEX_KEY = {
  NIFTY: 'NSE_INDEX|Nifty 50',
  BANKNIFTY: 'NSE_INDEX|Nifty Bank',
  FINNIFTY: 'NSE_INDEX|Nifty Fin Service',
  MIDCPNIFTY: 'NSE_INDEX|NIFTY MID SELECT',
  SENSEX: 'BSE_INDEX|SENSEX',
  BANKEX: 'BSE_INDEX|BANKEX',
};
const istDay = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));

class UpstoxHistory {
  /**
   * @param {object} [o] { token, fetch, now, dir (cache dir for the instrument map),
   *   minGapMs, budget30m, budgetMin, masterLoader (tests) }
   */
  constructor(o = {}) {
    this._token = o.token !== undefined ? o.token : (process.env.UPSTOX_ACCESS_TOKEN || '');
    this.fetchImpl = o.fetch || ((...a) => fetch(...a));
    this.now = o.now || (() => Date.now());
    this.dir = o.dir || null;
    this.minGapMs = o.minGapMs ?? 250;            // 4 a second — Upstox allows 25
    this.budget30m = o.budget30m ?? 900;          // Upstox: 1000 per 30 minutes per API — 10% margin
    this.budgetMin = o.budgetMin ?? 200;          // Upstox: 250 per minute
    this.masterLoader = o.masterLoader || null;
    this._q = Promise.resolve(); this._last = 0; this._calls = [];
    this._master = null; this._masterDay = null;
    this.stats = { calls: 0, ok: 0, failed: 0, refusedBudget: 0, rate429: 0, lastError: null, masterRows: null, masterRebuiltReason: null, masterCacheError: null, lastParseError: null };
  }

  enabled() { return !!String(this._token || '').trim(); }

  status() { return { enabled: this.enabled(), ...this.stats, budget30m: this.budget30m, used30m: this._used(30 * 60e3) }; }

  _used(windowMs) { const t = Date.now(); this._calls = this._calls.filter((x) => t - x < 30 * 60e3); return this._calls.filter((x) => t - x < windowMs).length; }

  /* one call at a time, a gap between starts, and a budget checked BEFORE the call */
  _run(fn) {
    const p = this._q.then(async () => {
      if (this._used(30 * 60e3) >= this.budget30m || this._used(60e3) >= this.budgetMin) {
        this.stats.refusedBudget++;
        throw Object.assign(new Error('Upstox history: own call budget reached — not asking the broker'), { code: 'UPSTOX_BUDGET' });
      }
      const wait = Math.max(0, this.minGapMs - (Date.now() - this._last));
      if (wait) await new Promise((r) => setTimeout(r, wait));
      this._last = Date.now(); this._calls.push(this._last);
      return fn();
    });
    this._q = p.then(() => undefined, () => undefined);
    return p;
  }

  async _get(url) {
    if (!this.enabled()) throw Object.assign(new Error('Upstox history: no UPSTOX_ACCESS_TOKEN'), { code: 'UPSTOX_NO_TOKEN' });
    return this._run(async () => {
      this.stats.calls++;
      const r = await this.fetchImpl(url, { headers: { Authorization: `Bearer ${String(this._token).trim()}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(Number(process.env.UPSTOX_TIMEOUT_MS) || 15000) });
      const text = await r.text();
      let j = null; try { j = JSON.parse(text); } catch (e) { this.stats.lastParseError = e.message; }  // T46: named, reported below with the status
      if (r.status < 200 || r.status >= 300 || (j && j.status === 'error')) {
        this.stats.failed++;
        const why = (j && j.errors && j.errors[0] && (j.errors[0].message || j.errors[0].errorCode)) || text.slice(0, 160);
        if (r.status === 429) this.stats.rate429++;
        this.stats.lastError = `${r.status}: ${why}`;
        throw Object.assign(new Error(`Upstox history ${r.status}: ${why}`), { code: r.status === 429 ? 'UPSTOX_RATE' : r.status === 401 ? 'UPSTOX_AUTH' : 'UPSTOX_HTTP', status: r.status });
      }
      this.stats.ok++;
      return j;
    });
  }

  /* ── the instrument map: Upstox's own daily master, never a computed key ── */
  async _loadMaster() {
    const today = istDay(this.now());
    if (this._master && this._masterDay === today) return this._master;
    const file = this.dir ? path.join(this.dir, `upstox-instruments-${today}.json`) : null;
    if (file && fs.existsSync(file)) {
      let jm; let jmErr = null;
      try { jm = require('./safe-write.js').readJsonSync(file, { fallback: null }); }
      catch (e) { jmErr = e.message; }
      if (jmErr) this.stats.masterRebuiltReason = 'corrupt cache ' + file + ': ' + jmErr;  // T46: named, shown in status()
      if (jm) { this._master = jm; this._masterDay = today; this.stats.masterRows = Object.keys(this._master.opt).length + Object.keys(this._master.eq).length; return this._master; }
      // cache missing or corrupt — rebuilt below
    }
    const rows = [];
    if (this.masterLoader) rows.push(...(await this.masterLoader()));
    else {
      for (const ex of ['NSE', 'BSE']) {
        const r = await this.fetchImpl(MASTER_URL(ex), { signal: AbortSignal.timeout(60000) });
        if (!r.ok) throw Object.assign(new Error(`Upstox instrument master ${ex}: HTTP ${r.status}`), { code: 'UPSTOX_MASTER' });
        const buf = Buffer.from(await r.arrayBuffer());
        rows.push(...JSON.parse(zlib.gunzipSync(buf).toString('utf8')));
      }
    }
    const eq = {}, opt = {};
    for (const x of rows) {
      if (!x || !x.instrument_key) continue;
      if (x.segment === 'NSE_EQ' && (x.instrument_type === 'EQ' || !x.instrument_type) && x.trading_symbol) eq[String(x.trading_symbol).toUpperCase()] = x.instrument_key;
      else if ((x.segment === 'NSE_FO' || x.segment === 'BSE_FO') && (x.instrument_type === 'CE' || x.instrument_type === 'PE')) {
        const u = String(x.underlying_symbol || x.name || '').toUpperCase();
        const exp = typeof x.expiry === 'number' ? istDay(x.expiry) : String(x.expiry || '').slice(0, 10);
        const k = num(x.strike_price);
        if (u && exp && k !== null) opt[`${u}|${exp}|${k}|${x.instrument_type}`] = x.instrument_key;
      }
    }
    this._master = { day: today, eq, opt };
    this._masterDay = today;
    this.stats.masterRows = Object.keys(eq).length + Object.keys(opt).length;
    if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); require('./safe-write.js').writeJsonSync(file, this._master); } catch (e) { this.stats.masterCacheError = e.message; } }  // T46: atomic + validated write; error named, memory copy still serves
    return this._master;
  }

  /** desc: { kind: 'equity'|'index'|'option', symbol, expiry?, strike?, type? } → Upstox instrument key */
  async keyFor(desc) {
    const sym = String(desc.symbol || '').toUpperCase();
    if (desc.kind === 'index') {
      if (!INDEX_KEY[sym]) throw Object.assign(new Error(`Upstox history: no index key for ${sym}`), { code: 'UPSTOX_UNMAPPED' });
      return INDEX_KEY[sym];
    }
    const m = await this._loadMaster();
    const key = desc.kind === 'option' ? m.opt[`${sym}|${desc.expiry}|${Number(desc.strike)}|${desc.type}`] : m.eq[sym];
    if (!key) throw Object.assign(new Error(`Upstox history: ${desc.kind} ${sym}${desc.kind === 'option' ? ` ${desc.expiry} ${desc.strike} ${desc.type}` : ''} not in Upstox's instrument master`), { code: 'UPSTOX_UNMAPPED' });
    return key;
  }

  /** 1-min bars between two IST days (inclusive), oldest first, in dhan-history's row shape. */
  async intraday1m(desc, from, to) {
    if (!from || !to || from > to) return [];
    const key = await this.keyFor(desc);
    const out = [];
    let cursor = from;
    while (cursor <= to) {            // v3 serves up to one month of 1-minute bars per request
      const stop = plusDays(cursor, 27) > to ? to : plusDays(cursor, 27);
      const j = await this._get(`${BASE()}/historical-candle/${encodeURIComponent(key)}/minutes/1/${stop}/${cursor}`);
      for (const c of (j && j.data && j.data.candles) || []) {
        const ts = Date.parse(c[0]);
        const close = num(c[4]);
        if (!Number.isFinite(ts) || close === null) continue;
        const d = istDay(ts);
        if (d < from || d > to) continue;
        out.push({ ts, day: d, time: new Date(ts + 330 * 60000).toISOString().slice(11, 19), open: num(c[1]), high: num(c[2]), low: num(c[3]), close, volume: num(c[5]), oi: num(c[6]) });
      }
      cursor = plusDays(stop, 1);
    }
    out.sort((a, b) => a.ts - b.ts);
    return out;
  }

  /** 1-min bars by Upstox instrument key (history before today + today's intraday). */
  async minutesByKey(key, from, to) {
    const today = istDay(this.now()), out = [];
    const toPast = to >= today ? plusDays(today, -1) : to;
    let cursor = from;
    while (cursor <= toPast) {
      const stop = plusDays(cursor, 27) > toPast ? toPast : plusDays(cursor, 27);
      const j = await this._get(`${BASE()}/historical-candle/${encodeURIComponent(key)}/minutes/1/${stop}/${cursor}`);
      out.push(...this._candles(j));
      cursor = plusDays(stop, 1);
    }
    if (to >= today && from <= today) out.push(...this._candles(await this._get(`${BASE()}/historical-candle/intraday/${encodeURIComponent(key)}/minutes/1`)));
    return out.filter((r) => r.day >= from && r.day <= to).sort((a, b) => a.ts - b.ts);
  }
  _candles(j) {
    const out = [];
    for (const c of (j && j.data && j.data.candles) || []) {
      const ts = Date.parse(c[0]); const close = num(c[4]);
      if (!Number.isFinite(ts) || close === null) continue;
      out.push({ ts, day: istDay(ts), time: new Date(ts + 330 * 60000).toISOString().slice(11, 19), open: num(c[1]), high: num(c[2]), low: num(c[3]), close, volume: num(c[5]), oi: num(c[6]) });
    }
    return out;
  }

  /** TODAY's 1-min bars so far (V3 intraday endpoint), oldest first, same row shape. */
  async intradayToday(desc) {
    const key = await this.keyFor(desc);
    const j = await this._get(`${BASE()}/historical-candle/intraday/${encodeURIComponent(key)}/minutes/1`);
    const out = [];
    for (const c of (j && j.data && j.data.candles) || []) {
      const ts = Date.parse(c[0]); const close = num(c[4]);
      if (!Number.isFinite(ts) || close === null) continue;
      out.push({ ts, day: istDay(ts), open: num(c[1]), high: num(c[2]), low: num(c[3]), close, volume: num(c[5]), oi: num(c[6]) });
    }
    return out.sort((a, b) => a.ts - b.ts);
  }

  /** daily bars (inclusive), oldest first: { ts, day, open, high, low, close, volume, oi } */
  async daily(desc, from, to) {
    const key = await this.keyFor(desc);
    const j = await this._get(`${BASE()}/historical-candle/${encodeURIComponent(key)}/days/1/${to}/${from}`);
    const out = [];
    for (const c of (j && j.data && j.data.candles) || []) {
      const ts = Date.parse(c[0]);
      if (!Number.isFinite(ts) || num(c[4]) === null) continue;
      const day = istDay(ts);
      if (day < from || day > to) continue;
      out.push({ ts, day, open: num(c[1]), high: num(c[2]), low: num(c[3]), close: num(c[4]), volume: num(c[5]), oi: num(c[6]) });
    }
    return out.sort((a, b) => (a.day < b.day ? -1 : 1));
  }
}

/* one instance per process for the bot's own callers (ema-cross, option-strategy), so
   their calls share ONE budget counter — Upstox counts the account, not the caller */
let _shared = null;
function shared(o = {}) { if (!_shared) _shared = new UpstoxHistory(o); return _shared; }

module.exports = { UpstoxHistory, INDEX_KEY, shared };
