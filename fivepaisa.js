'use strict';
/**
 * fivepaisa — the THIRD broker (5paisa Xstream OpenAPI), read-only: prices and candles only.
 *
 * Owner, 30-09-2026: "5 PAISA BROCKER JOIE CHE TO READY KARO". It stays OFF until the owner
 * puts his own keys in .env (nothing here asks for, prints or logs them):
 *
 *   FIVEPAISA_USER_KEY, FIVEPAISA_ENCRYPTION_KEY, FIVEPAISA_USER_ID   (from the Xstream developer page)
 *   FIVEPAISA_CLIENT_CODE, FIVEPAISA_PIN, FIVEPAISA_TOTP_SECRET      (the owner's login; TOTP secret = the base32 shown when 5paisa TOTP is enabled)
 *
 * With those, the day's access token is minted without a browser (TOTP flow) and cached in
 * data/5paisa/token.json until 23:59 IST (5paisa: "expires every day at 11:59 PM").
 *
 * WHAT IT DOES (checked against the official docs and the py5paisa SDK, 30-09-2026)
 *   auth    POST https://Openapi.5paisa.com/VendorsAPI/Service1.svc/TOTPLogin
 *             {head:{Key}, body:{Email_ID:<client code>, TOTP, PIN}} → body.RequestToken (use at once)
 *           POST .../GetAccessToken {head:{Key}, body:{RequestToken, EncryKey, UserId}} → body.AccessToken
 *   master  GET .../ScripMaster/segment/nse_fo (and nse_eq) — CSV, no auth; a stock option is
 *           Exch N, ExchType D, SymbolRoot, Expiry YYYY-MM-DD, ScripType CE|PE, StrikeRate → ScripCode
 *   candles GET https://openapi.5paisa.com/V2/historical/N/{C|D}/{ScripCode}/1m?from=&end=
 *           Authorization: Bearer <token>; candles = [[time, o, h, l, c, v], …] (IST, no zone)
 *   feed    wss://{a|b|}openfeed.5paisa.com/feeds/api/chat?Value1=<token>|<client code> (host from the
 *           token's RedirectServer claim); {Method:'MarketFeedV3', Operation:'Subscribe', ClientCode,
 *           MarketFeedData:[{Exch:'N', ExchType:'D', ScripCode}]} → [{Token, LastRate, TotalQty, BidRate, OffRate, PClose, …}]
 *   5paisa lists "200 subscriptions" for the WebSocket: FIVEPAISA_WS_MAX (default 200) is the cap here,
 *   so this feed only streams what Dhan and Upstox could not price (the caller decides).
 *
 * Honest by construction: an id it cannot map is not served (never a guessed ScripCode); a quote
 * older than FIVEPAISA_WS_STALE_MS is not served; no order path exists in this file.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');

const IST = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const env = (k) => String(process.env[k] || '').trim();
const LOGIN_URL = () => env('FIVEPAISA_LOGIN_BASE') || 'https://Openapi.5paisa.com/VendorsAPI/Service1.svc';
const DATA_URL = () => env('FIVEPAISA_DATA_BASE') || 'https://openapi.5paisa.com';
const WS_MAX = () => Math.max(1, Number(process.env.FIVEPAISA_WS_MAX || 200));
const STALE_MS = () => Number(process.env.FIVEPAISA_WS_STALE_MS || 20000);

/* 03-10-2026: the owner cancelled 5paisa ("5 paisa add karvanu cancel che"). It stays OFF — even with keys in
   .env — unless FIVEPAISA_ENABLED=1 is set on purpose. Nothing here logs in, fetches or writes while it is off. */
const CANCELLED = () => !/^(1|true|yes|on)$/i.test(env('FIVEPAISA_ENABLED'));
function configured() {
  if (CANCELLED()) return { ok: false, cancelled: true, missing: [] };
  const need = ['FIVEPAISA_USER_KEY', 'FIVEPAISA_ENCRYPTION_KEY', 'FIVEPAISA_USER_ID', 'FIVEPAISA_CLIENT_CODE', 'FIVEPAISA_PIN', 'FIVEPAISA_TOTP_SECRET'];
  const missing = need.filter((k) => !env(k));
  return { ok: !missing.length || !!(env('FIVEPAISA_ACCESS_TOKEN') && env('FIVEPAISA_CLIENT_CODE')), missing };
}
/* the feed host from the token's RedirectServer claim (py5paisa get_feed_url); the JWT is only read, never verified or logged */
function feedHost(token) {
  let rs = null;
  try { rs = JSON.parse(Buffer.from(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')).RedirectServer; } catch (_) {}
  if (rs === 'A') return 'wss://aopenfeed.5paisa.com/feeds/api/chat?Value1=';
  if (rs === 'B') return 'wss://bopenfeed.5paisa.com/feeds/api/chat?Value1=';
  if (rs === 'C') return 'wss://openfeed.5paisa.com/feeds/api/chat?Value1=';
  return 'wss://openfeed.5paisa.com/Feeds/api/chat?Value1=';
}
/* minimal CSV line split (quotes allowed) */
function splitCsv(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out;
}

class FivePaisa extends EventEmitter {
  constructor(o = {}) {
    super();
    this.dir = o.dir || path.join(__dirname, 'data', '5paisa');
    this.fetchImpl = o.fetch || ((...a) => fetch(...a));
    this.now = o.now || (() => Date.now());
    this.WS = o.WebSocketImpl || null;
    this.totp = o.totp || ((secret) => require('./dhan-auth').totp(secret, this.now()));
    this.masterLoader = o.masterLoader || null;      // tests: async (segment) => csv text
    this.resolveDhan = o.resolveDhan || null;        // tests: async (seg, id) => { kind, symbol, expiry, strike, type }
    this._tok = null; this._master = null; this._masterDay = null; this._rev = null;
    this.map = new Map(); this.last = new Map(); this.wanted = new Map(); this.byCode = new Map();
    this.ws = null; this.open = false; this.connecting = false; this.attempt = 0; this.retryTimer = null;
    this._q = Promise.resolve(); this._lastCall = 0; this._calls = [];
    this.stats = { logins: 0, loginFailed: 0, historyCalls: 0, historyFailed: 0, rows: 0, connects: 0, closes: 0, messages: 0, served: 0, overLimit: 0, unmapped: 0, lastError: null };
  }
  enabled() { return configured().ok; }

  /* ── auth ── */
  _tokenFile() { return path.join(this.dir, 'token.json'); }
  async token() {
    const day = istDay(this.now());
    if (this._tok && this._tok.day === day) return this._tok;
    if (env('FIVEPAISA_ACCESS_TOKEN')) { this._tok = { token: env('FIVEPAISA_ACCESS_TOKEN'), clientCode: env('FIVEPAISA_CLIENT_CODE'), day }; return this._tok; }
    try { const t = JSON.parse(fs.readFileSync(this._tokenFile(), 'utf8')); if (t && t.day === day && t.token) { this._tok = t; return t; } } catch (e) { this.lastIoError = `token-read: ${e.message}`; }
    const c = configured(); if (!c.ok) throw Object.assign(new Error(`5paisa not set up: ${c.missing.join(', ')} missing in .env`), { code: 'FP_NO_KEYS' });
    const post = async (url, body) => {
      const r = await this.fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => null); return { status: r.status, j };
    };
    const a = await post(`${LOGIN_URL()}/TOTPLogin`, { head: { Key: env('FIVEPAISA_USER_KEY') }, body: { Email_ID: env('FIVEPAISA_CLIENT_CODE'), TOTP: this.totp(env('FIVEPAISA_TOTP_SECRET')), PIN: env('FIVEPAISA_PIN') } });
    const rt = a.j && a.j.body && a.j.body.Status === 0 ? a.j.body.RequestToken : null;
    if (!rt) { this.stats.loginFailed++; throw Object.assign(new Error(`5paisa TOTP login refused: ${(a.j && a.j.body && a.j.body.Message) || a.status}`), { code: 'FP_AUTH' }); }
    const b = await post(`${LOGIN_URL()}/GetAccessToken`, { head: { Key: env('FIVEPAISA_USER_KEY') }, body: { RequestToken: rt, EncryKey: env('FIVEPAISA_ENCRYPTION_KEY'), UserId: env('FIVEPAISA_USER_ID') } });
    const at = b.j && b.j.body && (b.j.body.Message === 'Success' || b.j.body.Status === 0) ? b.j.body.AccessToken : null;
    if (!at) { this.stats.loginFailed++; throw Object.assign(new Error(`5paisa access token refused: ${(b.j && b.j.body && b.j.body.Message) || b.status}`), { code: 'FP_AUTH' }); }
    this._tok = { token: at, clientCode: (b.j.body.ClientCode || env('FIVEPAISA_CLIENT_CODE')), day };
    this.stats.logins++;
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this._tokenFile(), JSON.stringify(this._tok)); } catch (e) { this.lastIoError = `token-write: ${e.message}`; }
    return this._tok;
  }

  /* ── scrip master (no auth): one download per segment per day, kept as a small JSON map ── */
  async _loadMaster() {
    const day = istDay(this.now());
    if (this._master && this._masterDay === day) return this._master;
    const file = path.join(this.dir, `master-${day}.json`);
    try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); this._master = m; this._masterDay = day; return m; } catch (e) { this.lastIoError = `master-read: ${e.message}`; }
    const m = { opt: {}, eq: {} };
    for (const seg of ['nse_fo', 'nse_eq']) {
      const text = this.masterLoader ? await this.masterLoader(seg) : await (await this.fetchImpl(`${LOGIN_URL()}/ScripMaster/segment/${seg}`, { signal: AbortSignal.timeout(60000) })).text();
      const lines = String(text).split(/\r?\n/); const head = splitCsv(lines[0] || ''); const ix = (k) => head.indexOf(k);
      const I = { exch: ix('Exch'), et: ix('ExchType'), code: ix('ScripCode'), name: ix('Name'), exp: ix('Expiry'), st: ix('ScripType'), k: ix('StrikeRate'), lot: ix('LotSize'), root: ix('SymbolRoot'), series: ix('Series') };
      for (let i = 1; i < lines.length; i++) {
        if (!lines[i]) continue; const r = splitCsv(lines[i]);
        if (r[I.exch] !== 'N') continue;
        const code = num(r[I.code]); if (code === null) continue;
        if (r[I.et] === 'D' && (r[I.st] === 'CE' || r[I.st] === 'PE')) m.opt[`${String(r[I.root]).toUpperCase()}|${String(r[I.exp]).slice(0, 10)}|${num(r[I.k])}|${r[I.st]}`] = [code, num(r[I.lot])];
        else if (r[I.et] === 'C' && (!r[I.series] || r[I.series] === 'EQ')) { const sym = String(r[I.root] || r[I.name]).toUpperCase(); if (!m.eq[sym]) m.eq[sym] = [code, num(r[I.lot])]; }
      }
    }
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(m)); } catch (e) { this.lastIoError = `master-write: ${e.message}`; }
    this._master = m; this._masterDay = day; return m;
  }
  /* Dhan (segment, securityId) → 5paisa { Exch, ExchType, ScripCode }, or null (never guessed) */
  async resolve(seg, id) {
    const dk = `${seg}:${id}`; if (this.map.has(dk)) return this.map.get(dk);
    const d = this.resolveDhan ? await this.resolveDhan(seg, id) : this._dhanRev(seg, id);
    let r = null;
    if (d) {
      const m = await this._loadMaster();
      if (d.kind === 'option') { const x = m.opt[`${d.symbol}|${String(d.expiry).slice(0, 10)}|${num(d.strike)}|${d.type}`]; if (x) r = { Exch: 'N', ExchType: 'D', ScripCode: x[0], lot: x[1] }; }
      else if (d.kind === 'equity') { const x = m.eq[d.symbol]; if (x) r = { Exch: 'N', ExchType: 'C', ScripCode: x[0], lot: x[1] }; }
    }
    if (!r) this.stats.unmapped++;
    this.map.set(dk, r); return r;
  }
  _dhanRev(seg, id) {
    if (!this._rev) {
      this._rev = new Map();
      try { const mp = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'dhan', 'instrument-map.json'), 'utf8')).map || {};
        for (const [sym, row] of Object.entries(mp)) if (row && row.equity && row.equity.securityId) this._rev.set(`NSE_EQ:${row.equity.securityId}`, { kind: 'equity', symbol: sym }); } catch (_) {}
      try { const C = require('./dhan-contracts');
        for (const sym of C.symbols()) for (const r of C.contracts(sym)) if (r.securityId && r.exchange === 'NSE') this._rev.set(`NSE_FNO:${r.securityId}`, { kind: 'option', symbol: sym, expiry: r.expiry, strike: r.strike_price, type: r.option_type }); } catch (_) {}
    }
    return this._rev.get(`${seg}:${Number(id)}`) || null;
  }

  /* ── 1-minute candles (a pace of 5 a second — 5paisa allows 25) ── */
  _run(fn) {
    const p = this._q.then(async () => { const w = Math.max(0, 200 - (this.now() - this._lastCall)); if (w) await new Promise((r) => setTimeout(r, w)); this._lastCall = this.now(); return fn(); });
    this._q = p.then(() => undefined, () => undefined); return p;
  }
  async minutes(seg, id, from, to) {
    const x = await this.resolve(seg, id); if (!x) throw Object.assign(new Error(`5paisa: no ScripCode for ${seg}:${id}`), { code: 'FP_UNMAPPED' });
    const t = await this.token(), out = [];
    let cursor = from;
    while (cursor <= to) {
      const stop = plusDays(cursor, 150) > to ? to : plusDays(cursor, 150);         // docs: up to 6 months per call
      const url = `${DATA_URL()}/V2/historical/${x.Exch}/${x.ExchType}/${x.ScripCode}/1m?from=${cursor}&end=${stop}`;
      const j = await this._run(async () => {
        this.stats.historyCalls++;
        const r = await this.fetchImpl(url, { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t.token}` }, signal: AbortSignal.timeout(20000) });
        const body = await r.json().catch(() => null);
        if (r.status === 401) { this._tok = null; try { fs.unlinkSync(this._tokenFile()); } catch (e) { this.lastIoError = `token-unlink: ${e.message}`; } }
        if (r.status < 200 || r.status >= 300 || !body || body.status !== 'success') { this.stats.historyFailed++; throw Object.assign(new Error(`5paisa history ${r.status}`), { code: r.status === 429 ? 'FP_RATE' : 'FP_HTTP' }); }
        return body;
      });
      for (const c of (j.data && j.data.candles) || []) {
        const ts = Date.parse(String(c[0]).slice(0, 19) + '+05:30'); const close = num(c[4]);
        if (!Number.isFinite(ts) || close === null) continue;
        const day = istDay(ts); if (day < from || day > to) continue;
        out.push({ ts, day, time: new Date(ts + IST).toISOString().slice(11, 19), open: num(c[1]), high: num(c[2]), low: num(c[3]), close, volume: num(c[5]), oi: null });
      }
      cursor = plusDays(stop, 1);
    }
    this.stats.rows += out.length;
    return out.sort((a, b) => a.ts - b.ts);
  }

  /* ── live feed (MarketFeedV3), capped at FIVEPAISA_WS_MAX scrips ── */
  want(seg, ids) {
    if (!this.enabled()) return;
    for (const raw of ids || []) {
      const dk = `${seg}:${Number(raw)}`; if (this.wanted.has(dk)) continue;
      if (this.wanted.size >= WS_MAX()) { this.stats.overLimit++; continue; }
      this.wanted.set(dk, null);
      this.resolve(seg, raw).then((x) => {
        if (!x) { this.wanted.delete(dk); return; }
        this.wanted.set(dk, x); this.byCode.set(`${x.ExchType}:${x.ScripCode}`, dk);
        if (this.open) this._sub([x]); else this._connect();
      }).catch((e) => { this.wanted.delete(dk); this.stats.lastError = e.message; });
    }
  }
  _sub(list) {
    if (!this.ws || !this.open || !list.length || !this._tok) return;
    try { this.ws.send(JSON.stringify({ Method: 'MarketFeedV3', Operation: 'Subscribe', ClientCode: this._tok.clientCode, MarketFeedData: list.map((x) => ({ Exch: x.Exch, ExchType: x.ExchType, ScripCode: x.ScripCode })) })); }
    catch (e) { this.stats.lastError = `subscribe: ${e.message}`; }
  }
  async _connect() {
    if (this.open || this.connecting || this.retryTimer) return;
    this.connecting = true;
    let t; try { t = await this.token(); } catch (e) { this.connecting = false; this.stats.lastError = e.message; this._later(); return; }
    const WS = this.WS || require('ws');
    let ws; try { ws = new WS(feedHost(t.token) + `${t.token}|${t.clientCode}`); } catch (e) { this.connecting = false; this.stats.lastError = `connect: ${e.message}`; this._later(); return; }
    this.ws = ws;
    ws.on('open', () => { this.open = true; this.connecting = false; this.attempt = 0; this.stats.connects++; this._sub([...this.wanted.values()].filter(Boolean)); });
    ws.on('message', (data) => this._onMessage(data));
    ws.on('error', (e) => { this.stats.lastError = String((e && e.message) || e).replace(/Value1=[^\s&]+/g, 'Value1=***').slice(0, 160); });
    ws.on('close', () => { this.stats.closes++; this.open = false; this.connecting = false; this.ws = null; if (this.wanted.size) this._later(); });
    const ping = setInterval(() => { if (this.ws !== ws || !this.open) { clearInterval(ping); return; } try { ws.ping(); } catch (e) { this.lastIoError = `ping: ${e.message}`; } }, 15e3); if (ping.unref) ping.unref();
  }
  _later() { if (this.retryTimer) return; const ms = Math.min(60e3, 2000 * Math.pow(2, this.attempt++)); this.retryTimer = setTimeout(() => { this.retryTimer = null; this._connect(); }, ms); if (this.retryTimer.unref) this.retryTimer.unref(); }
  _onMessage(data) {
    this.stats.messages++;
    let arr; try { arr = JSON.parse(Buffer.isBuffer(data) ? data.toString('utf8') : String(data)); } catch (_) { return; }
    for (const m of Array.isArray(arr) ? arr : [arr]) {
      if (!m || m.Token === undefined) continue;
      const dk = this.byCode.get(`${m.ExchType}:${m.Token}`); if (!dk) continue;
      const lp = num(m.LastRate); if (!(lp > 0)) continue;
      const bb = num(m.BidRate), ba = num(m.OffRate);
      this.last.set(dk, { last_price: lp, volume: num(m.TotalQty), ohlc: { open: num(m.OpenRate), high: num(m.High), low: num(m.Low), close: num(m.PClose) },
        depth: bb || ba ? { buy: [{ price: bb, quantity: num(m.BidQty) || 0 }], sell: [{ price: ba, quantity: num(m.OffQty) || 0 }] } : null, at: this.now() });
    }
  }
  live() { return this.open && [...this.last.values()].some((q) => this.now() - q.at < STALE_MS()); }
  take(seg, ids, opts = {}) {
    const out = {}, need = [];
    for (const raw of ids || []) {
      const q = this.last.get(`${seg}:${Number(raw)}`);
      if (q && this.now() - q.at < STALE_MS() && (opts.noDepth || !String(seg).includes('FNO') || (q.depth && q.depth.buy[0].price > 0 && q.depth.sell[0].price > 0 && q.depth.buy[0].price <= q.depth.sell[0].price))) { out[raw] = opts.noDepth ? { ...q, depth: null } : q; this.stats.served++; }
      else need.push(raw);
    }
    return { out, need };
  }
  status() {
    const c = configured();
    return { enabled: c.ok, missing: c.missing.length && !c.ok ? c.missing : [], loggedIn: !!(this._tok && this._tok.day === istDay(this.now())), live: this.live(), open: this.open,
      wanted: this.wanted.size, withData: this.last.size, max: WS_MAX(), ...this.stats };
  }
  stop() { clearTimeout(this.retryTimer); this.retryTimer = null; this.wanted.clear(); if (this.ws) { try { this.ws.close(); } catch (e) { this.lastIoError = `close: ${e.message}`; } } }
}

let _shared = null;
/** one instance for the process; null when 5paisa is not set up in .env */
function shared(o) { if (!configured().ok) return null; if (!_shared) _shared = new FivePaisa(o); return _shared; }
const peek = () => _shared;
module.exports = { FivePaisa, shared, peek, configured, feedHost, splitCsv, _reset: () => { if (_shared) _shared.stop(); _shared = null; } };
