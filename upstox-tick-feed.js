'use strict';
/**
 * upstox-tick-feed — Upstox Market Data Feed V3 (WebSocket), the SECOND live feed.
 *
 * WHY (owner, 2026-09-29: "bija kya broker ni jarur padse … enu websocket banavi daie")
 *   Every live price of the bot came from ONE Dhan account: one WebSocket (5000
 *   instruments) and one REST quote call a second. The night of 29-09 showed what that
 *   costs: Dhan answered 429 "too many requests" for hours while Upstox kept working.
 *   The bot already holds a read-only Upstox Analytics Token (UPSTOX_ACCESS_TOKEN, one
 *   year, GET only — no orders possible), and Upstox allows that token on "Market Data
 *   Feed V3" and its authorize call. So the second feed needs no new account.
 *
 * HOW IT IS USED
 *   dhan-connector.quoteBatch() asks the Dhan feed first, THEN this feed, and only then
 *   REST. Ids are the caller's Dhan ids; this file maps each one to Upstox's own
 *   instrument key through the two brokers' contract masters (symbol, expiry, strike,
 *   type) — an id it cannot map is simply not served here (never a guessed key).
 *   Answers come back in the Dhan REST quote shape ({ last_price, volume, ohlc, depth, oi }).
 *
 * LIMITS (Upstox docs, V3, checked 30-09-2026): 2 connections per user (Plus: 5). Keys per
 *   user: full 2000 alone / 1500 when modes are combined; ltpc 5000 alone / 2000 combined.
 *   30-09: the default used to be 3 full-mode connections × 1500 — over both limits — and
 *   Upstox answered the extra connections with HTTP 403 (only 1467 of 3295 keys streamed).
 *   Now: connection 0 = FULL mode (price, volume, depth, OI) for the first 1500 keys,
 *   connection 1 = LTPC mode (price only) for the next 2000 — 3500 keys inside the limits.
 *   An LTPC quote has no volume and no order book: it is served to callers that take a price
 *   without depth, never as a book. More than that is counted as overLimit (Dhan / REST).
 *
 * HONESTY
 *   - A value is served only while its socket is open and has spoken in the last
 *     UPSTOX_WS_STALE_MS; after a reconnect nothing old is served until Upstox sends it again.
 *   - An option is served only with a sane order book (best bid ≤ best ask, near the LTP).
 *   - The token is read from the environment and never logged; the authorized wss URL
 *     (which carries a one-time code) is never logged either.
 *   - Read-only: there is no order path in this file.
 *
 * PROTOCOL: GET /v3/feed/market-data-feed/authorize → data.authorized_redirect_uri (wss);
 *   subscribe = BINARY frame of JSON { guid, method: 'sub', data: { mode: 'full',
 *   instrumentKeys } }; every message is a protobuf FeedResponse (MarketDataFeed.proto
 *   V3). The few fields used are decoded by the small reader below — no dependency.
 */
const EventEmitter = require('events');
const crypto = require('crypto');

const ENABLED = () => !/^(0|false|off|no)$/i.test(String(process.env.UPSTOX_WS_FEED ?? '1'));
const AUTH_URL = () => String(process.env.UPSTOX_WS_AUTH_URL || 'https://api.upstox.com/v3/feed/market-data-feed/authorize');
const CONNS = () => Math.max(1, Math.min(5, Number(process.env.UPSTOX_WS_CONNECTIONS || 2)));
/* mode and key limit of connection i: 0 = full (1500), the others = ltpc (2000); UPSTOX_WS_PER_CONN overrides both (tests) */
const MODE_OF = (i) => (i === 0 || /^(1|true|yes)$/i.test(String(process.env.UPSTOX_WS_ALL_FULL || '')) ? 'full' : 'ltpc');
const PER_CONN = (i = 0) => Math.max(1, Math.min(5000, Number(process.env.UPSTOX_WS_PER_CONN || (MODE_OF(i) === 'full' ? 1500 : 2000))));
const STALE_MS = () => Number(process.env.UPSTOX_WS_STALE_MS || 20000);
const IDLE_CLOSE_MS = () => Number(process.env.UPSTOX_WS_IDLE_MS || 5 * 60e3);
const SUB_CHUNK = 500;
const FNO = new Set(['NSE_FNO', 'BSE_FNO']);
/* Dhan's index ids (dhan-history INDEX) → Upstox index keys */
const DHAN_INDEX = { 13: 'NIFTY', 25: 'BANKNIFTY', 27: 'FINNIFTY', 442: 'MIDCPNIFTY', 51: 'SENSEX', 69: 'BANKEX' };

/* ── a minimal protobuf reader (proto3 wire format) ── */
function reader(buf, start = 0, end = buf.length) {
  let p = start;
  const varint = () => {
    let r = 0, s = 1, b;
    do { if (p >= end) throw new Error('truncated varint'); b = buf[p++]; r += (b & 0x7f) * s; s *= 128; } while (b & 0x80);
    return r;
  };
  return {
    more: () => p < end,
    tag: () => { const t = varint(); return [Math.floor(t / 8), t & 7]; },
    varint,
    double: () => { if (p + 8 > end) throw new Error('truncated double'); const v = buf.readDoubleLE(p); p += 8; return v; },
    bytes: () => { const n = varint(); if (p + n > end) throw new Error('truncated bytes'); const s = p; p += n; return [s, p]; },
    skip: (wt) => { if (wt === 0) varint(); else if (wt === 1) p += 8; else if (wt === 2) { const n = varint(); p += n; } else if (wt === 5) p += 4; else throw new Error('wire type ' + wt); },
  };
}
function decodeMsg(buf, s, e, fields) {
  const out = {}; const r = reader(buf, s, e);
  while (r.more()) {
    const [f, wt] = r.tag(); const spec = fields[f];
    if (!spec || (spec.t === 'd' && wt !== 1) || (spec.t === 'v' && wt !== 0) || ((spec.t === 'm' || spec.t === 's') && wt !== 2)) { r.skip(wt); continue; }
    let v;
    if (spec.t === 'd') v = r.double();
    else if (spec.t === 'v') v = r.varint();
    else { const [a, b] = r.bytes(); v = spec.t === 's' ? buf.toString('utf8', a, b) : decodeMsg(buf, a, b, spec.f); }
    if (spec.rep) (out[spec.n] = out[spec.n] || []).push(v); else out[spec.n] = v;
  }
  return out;
}
const LTPC = { 1: { n: 'ltp', t: 'd' }, 2: { n: 'ltt', t: 'v' }, 3: { n: 'ltq', t: 'v' }, 4: { n: 'cp', t: 'd' } };
const QUOTE = { 1: { n: 'bidQ', t: 'v' }, 2: { n: 'bidP', t: 'd' }, 3: { n: 'askQ', t: 'v' }, 4: { n: 'askP', t: 'd' } };
const OHLC = { 1: { n: 'interval', t: 's' }, 2: { n: 'open', t: 'd' }, 3: { n: 'high', t: 'd' }, 4: { n: 'low', t: 'd' }, 5: { n: 'close', t: 'd' }, 6: { n: 'vol', t: 'v' }, 7: { n: 'ts', t: 'v' } };
const MOHLC = { 1: { n: 'ohlc', t: 'm', f: OHLC, rep: true } };
const MARKET_FF = { 1: { n: 'ltpc', t: 'm', f: LTPC }, 2: { n: 'marketLevel', t: 'm', f: { 1: { n: 'q', t: 'm', f: QUOTE, rep: true } } }, 4: { n: 'marketOHLC', t: 'm', f: MOHLC },
                    5: { n: 'atp', t: 'd' }, 6: { n: 'vtt', t: 'v' }, 7: { n: 'oi', t: 'd' } };
const INDEX_FF = { 1: { n: 'ltpc', t: 'm', f: LTPC }, 2: { n: 'marketOHLC', t: 'm', f: MOHLC } };
const FIRST = { 1: { n: 'ltpc', t: 'm', f: LTPC }, 2: { n: 'firstDepth', t: 'm', f: QUOTE }, 4: { n: 'vtt', t: 'v' }, 5: { n: 'oi', t: 'd' } };
const FEED = { 1: { n: 'ltpc', t: 'm', f: LTPC }, 2: { n: 'fullFeed', t: 'm', f: { 1: { n: 'marketFF', t: 'm', f: MARKET_FF }, 2: { n: 'indexFF', t: 'm', f: INDEX_FF } } },
               3: { n: 'firstLevelWithGreeks', t: 'm', f: FIRST }, 4: { n: 'requestMode', t: 'v' } };
const ENTRY = { 1: { n: 'key', t: 's' }, 2: { n: 'value', t: 'm', f: FEED } };
const RESPONSE = { 1: { n: 'type', t: 'v' }, 2: { n: 'feeds', t: 'm', f: ENTRY, rep: true }, 3: { n: 'currentTs', t: 'v' } };
function decodeFeedResponse(buf) {
  const j = decodeMsg(buf, 0, buf.length, RESPONSE);
  const feeds = {};
  for (const e of j.feeds || []) if (e.key) feeds[e.key] = e.value || {};
  return { type: j.type || 0, feeds, currentTs: j.currentTs || null };
}
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

/* one feed → Dhan REST quote shape */
function toQuote(f, isIndex) {
  const ff = f.fullFeed ? (f.fullFeed.marketFF || f.fullFeed.indexFF) : null;
  const src = ff || f.firstLevelWithGreeks || f;
  const l = src.ltpc || f.ltpc; if (!l || !(l.ltp > 0)) return null;
  const day = ((src.marketOHLC && src.marketOHLC.ohlc) || []).find((x) => x.interval === '1d') || null;
  const q = { last_price: num(l.ltp), ltt: l.ltt || null, volume: isIndex ? null : (src.vtt !== undefined ? src.vtt : null),
              ohlc: { open: day ? num(day.open) : null, high: day ? num(day.high) : null, low: day ? num(day.low) : null, close: num(l.cp) } };
  if (src.oi !== undefined) q.oi = Math.round(src.oi);
  if (typeof src.atp === 'number' && src.atp > 0) q.atp = num(src.atp);          // day VWAP (btst)
  const lv = src.marketLevel && src.marketLevel.q ? src.marketLevel.q : src.firstDepth ? [src.firstDepth] : null;
  q.depthOk = true;
  if (lv) {
    q.depth = { buy: lv.map((x) => ({ price: num(x.bidP), quantity: x.bidQ || 0 })), sell: lv.map((x) => ({ price: num(x.askP), quantity: x.askQ || 0 })) };
    const bb = q.depth.buy[0] && q.depth.buy[0].price, ba = q.depth.sell[0] && q.depth.sell[0].price, lp = q.last_price;
    const near = (p) => p > 0 && lp > 0 && p > lp * 0.2 && p < lp * 5;
    const empty = !(bb > 0) && !(ba > 0);
    q.depthOk = empty || ((!(bb > 0) || near(bb)) && (!(ba > 0) || near(ba)) && (!(bb > 0 && ba > 0) || bb <= ba));
  } else q.depthOk = false;
  return q;
}

/* ── Dhan id → Upstox key, through both contract masters (lazy, cached) ── */
function defaultResolver() {
  let rev = null, up = null, ready = null;
  const build = () => {
    rev = new Map();
    try {
      const m = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'data', 'dhan', 'instrument-map.json'), 'utf8')).map || {};
      for (const [sym, row] of Object.entries(m)) if (row && row.equity && row.equity.securityId) rev.set(`NSE_EQ:${row.equity.securityId}`, { kind: 'equity', symbol: sym });
    } catch (_) {}
    try {
      const C = require('./dhan-contracts');
      for (const sym of C.symbols()) for (const r of C.contracts(sym)) if (r.securityId && r.exchange === 'NSE')
        rev.set(`NSE_FNO:${r.securityId}`, { kind: 'option', symbol: sym, expiry: r.expiry, strike: r.strike_price, type: r.option_type });
    } catch (_) {}
    for (const [id, sym] of Object.entries(DHAN_INDEX)) rev.set(`IDX_I:${id}`, { kind: 'index', symbol: sym });
  };
  return async (seg, id) => {
    if (!rev) build();
    const d = rev.get(`${seg}:${id}`); if (!d) return null;
    /* ONE master download for all ids (3000+ resolve at once on the first poll) */
    if (!up) { const { UpstoxHistory } = require('./upstox-candles'); up = new UpstoxHistory({ dir: require('path').join(__dirname, 'data', 'upstox') }); }
    if (!ready || ready.day !== new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)) { ready = up._loadMaster(); ready.day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); ready.catch(() => { ready = null; }); }
    try { await ready; } catch (_) { return undefined; }          // master not loaded: try again later, not "unmapped"
    try { return await up.keyFor(d); } catch (_) { return null; }
  };
}

class UpstoxTickFeed extends EventEmitter {
  constructor({ WebSocketImpl, fetch, now, token, resolveKey } = {}) {
    super();
    this.WS = WebSocketImpl || null;
    this.fetchImpl = fetch || ((...a) => globalThis.fetch(...a));
    this.now = now || (() => Date.now());
    this._token = token !== undefined ? token : null;
    this.resolveKey = resolveKey || defaultResolver();
    this.map = new Map();         // `${seg}:${id}` → upstox key | null (unmappable)
    this.pending = new Set();     // `${seg}:${id}` being resolved
    this.wanted = new Map();      // upstox key → { seg, id, conn }
    this.last = new Map();        // upstox key → quote
    this.conns = [];              // [{ ws, open, connecting, sent:Set, seen:Set, lastMsgAt, keys:Set, attempt, retryTimer }]
    this.lastWantAt = 0; this.pausedUntil = 0; this.idleTimer = null;
    this.stats = { connects: 0, closes: 0, messages: 0, served: 0, fellBack: 0, unmapped: 0, overLimit: 0, noDepth: 0, decodeErrors: 0, lastError: null, authFails: 0 };
  }
  token() { return String(this._token !== null ? this._token : (process.env.UPSTOX_ACCESS_TOKEN || '')).trim(); }
  enabled() { return ENABLED() && !!this.token(); }
  _wsImpl() { if (!this.WS) this.WS = require('ws'); return this.WS; }
  _conn(i) { if (!this.conns[i]) this.conns[i] = { i, ws: null, open: false, connecting: false, sent: new Set(), seen: new Set(), keys: new Set(), lastMsgAt: 0, attempt: 0, retryTimer: null }; return this.conns[i]; }
  _connLive(c, t) { return c && c.open && t - c.lastMsgAt <= STALE_MS(); }
  live(t = this.now()) { return this.conns.some((c) => this._connLive(c, t)); }

  /** Ask for these Dhan ids to be streamed by Upstox. Cheap; safe on every poll. */
  want(seg, ids) {
    if (!this.enabled()) return;
    seg = String(seg || '').toUpperCase();
    this.lastWantAt = this.now();
    const fresh = new Map();
    for (const raw of ids || []) {
      const id = Number(raw); if (!Number.isFinite(id)) continue;
      const dk = `${seg}:${id}`;
      if (!this.map.has(dk)) { if (!this.pending.has(dk) && !(this.resolveRetryAt > this.now())) this._resolve(seg, id, dk); continue; }
      const key = this.map.get(dk); if (!key || this.wanted.has(key)) continue;
      const ci = this._place(); if (ci < 0) { this.stats.overLimit++; continue; }
      this.wanted.set(key, { seg, id, conn: ci }); this._conn(ci).keys.add(key);
      if (!fresh.has(ci)) fresh.set(ci, []); fresh.get(ci).push(key);
    }
    for (const [ci, keys] of fresh) { const c = this._conn(ci); if (c.open) this._subscribe(c, keys); else if (!c.connecting && !c.retryTimer) this._connect(c); }
    this._armIdle();
  }
  _place() { for (let i = 0; i < CONNS(); i++) if (this._conn(i).keys.size < PER_CONN(i)) return i; return -1; }
  async _resolve(seg, id, dk) {
    this.pending.add(dk);
    let key = null; try { key = await this.resolveKey(seg, id); } catch (_) { key = undefined; }
    this.pending.delete(dk);
    if (key === undefined) { this.resolveRetryAt = this.now() + 60e3; this.stats.lastError = 'Upstox instrument master not loaded yet — retrying'; return; }
    this.map.set(dk, key || null);
    if (!key) { this.stats.unmapped++; return; }
    this.keyToDhan = this.keyToDhan || new Map(); this.keyToDhan.set(key, dk);
    this.want(seg, [id]);
  }

  /** The quote for one Dhan id, in Dhan's REST shape — or null. */
  quote(seg, id, t = this.now(), opts = {}) {
    seg = String(seg).toUpperCase();
    const key = this.map.get(`${seg}:${Number(id)}`); if (!key) return null;
    const w = this.wanted.get(key); if (!w) return null;
    const c = this.conns[w.conn]; if (!this._connLive(c, t) || !c.seen.has(key)) return null;
    const q = this.last.get(key); if (!q || !(q.last_price > 0)) return null;
    if (FNO.has(seg) && !q.depthOk) { if (!opts.noDepth) { this.stats.noDepth++; return null; } return { ...q, depth: null }; }
    return q;
  }
  take(seg, ids, opts = {}) {
    const out = {}, need = []; const t = this.now();
    for (const raw of ids) {
      const q = this.quote(seg, raw, t, opts);
      if (!q) { need.push(raw); continue; }
      const o = { last_price: q.last_price, volume: q.volume, ohlc: { ...q.ohlc }, ltt: q.ltt, feedAt: q.at, source: 'upstox' };
      if (q.oi !== undefined) o.oi = q.oi;
      if (q.atp > 0) o.atp = q.atp;
      if (q.depth) o.depth = { buy: q.depth.buy.map((d) => ({ ...d })), sell: q.depth.sell.map((d) => ({ ...d })) };
      out[String(raw)] = o;
    }
    this.stats.served += Object.keys(out).length; this.stats.fellBack += need.length;
    return { out, need };
  }
  status(t = this.now()) {
    return { enabled: this.enabled(), live: this.live(t), connections: this.conns.filter((c) => c && c.open).length, maxConnections: CONNS(), perConnection: PER_CONN(0), modes: Array.from({ length: CONNS() }, (_, i) => `${MODE_OF(i)}:${PER_CONN(i)}`),
             wanted: this.wanted.size, mapped: [...this.map.values()].filter(Boolean).length, withData: this.conns.reduce((s, c) => s + (c ? c.seen.size : 0), 0),
             pausedUntil: this.pausedUntil > t ? new Date(this.pausedUntil).toISOString() : null, ...this.stats };
  }
  stop() {
    clearTimeout(this.idleTimer); this.idleTimer = null;
    for (const c of this.conns) if (c) { clearTimeout(c.retryTimer); c.retryTimer = null; c.closing = true; if (c.ws) { try { c.ws.close(1000, 'stop'); } catch (_) {} } this._resetConn(c); }
  }

  /* ── internals ── */
  _resetConn(c) { c.open = false; c.connecting = false; c.ws = null; c.sent.clear(); c.seen.clear(); }
  _armIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (this.now() - this.lastWantAt >= IDLE_CLOSE_MS()) { this.stop(); for (const c of this.conns) if (c) c.closing = false; } }, IDLE_CLOSE_MS() + 1000);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }
  _later(c, ms) {
    if (c.retryTimer) return;
    c.retryTimer = setTimeout(() => { c.retryTimer = null; if (c.keys.size) this._connect(c); }, ms);
    if (c.retryTimer.unref) c.retryTimer.unref();
  }
  _backoff(c) { const ms = Math.min(60e3, 2000 * Math.pow(2, c.attempt++)); this._later(c, Math.max(ms, this.pausedUntil - this.now())); }
  async _authorize() {
    const r = await this.fetchImpl(AUTH_URL(), { headers: { Authorization: `Bearer ${this.token()}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (_) {}
    if (r.status < 200 || r.status >= 300 || !j || j.status !== 'success') {
      const why = (j && j.errors && j.errors[0] && (j.errors[0].message || j.errors[0].errorCode)) || `HTTP ${r.status}`;
      throw Object.assign(new Error(`Upstox feed authorize: ${why}`), { status: r.status });
    }
    const uri = j.data && (j.data.authorized_redirect_uri || j.data.authorizedRedirectUri);
    if (!uri) throw new Error('Upstox feed authorize: no wss URL in the answer');
    return uri;
  }
  async _connect(c) {
    if (c.connecting || c.open || !this.enabled()) return;
    if (this.pausedUntil > this.now()) { this._later(c, this.pausedUntil - this.now()); return; }
    c.connecting = true; c.closing = false;
    let uri;
    try { uri = await this._authorize(); }
    catch (e) {
      c.connecting = false; this.stats.lastError = e.message;
      if (e.status === 401 || e.status === 403) { this.stats.authFails++; this.pausedUntil = this.now() + 30 * 60e3; }
      this._backoff(c); return;
    }
    const WS = this._wsImpl();
    let ws;
    try { ws = new WS(uri, { followRedirects: true }); } catch (e) { c.connecting = false; this.stats.lastError = `connect: ${e.message}`; this._backoff(c); return; }
    c.ws = ws;
    ws.on('open', () => {
      if (c.ws !== ws) return;
      c.open = true; c.connecting = false; c.attempt = 0; c.lastMsgAt = this.now(); this.stats.connects++; c.sent.clear(); c.seen.clear();
      this._subscribe(c, [...c.keys]);
    });
    ws.on('message', (data) => { if (c.ws === ws) this._onMessage(c, data); });
    ws.on('pong', () => { if (c.ws === ws) c.lastMsgAt = this.now(); });
    ws.on('error', (e) => { this.stats.lastError = String((e && e.message) || e).replace(/code=[^&\s]+/gi, 'code=***').slice(0, 160); });
    ws.on('close', () => {
      if (c.ws !== ws) return;
      this.stats.closes++; const was = c.closing; this._resetConn(c);
      if (!was && c.keys.size) this._backoff(c);
    });
    const ping = setInterval(() => { if (c.ws !== ws || !c.open) { clearInterval(ping); return; } try { ws.ping(); } catch (_) {} }, 10e3);
    if (ping.unref) ping.unref();
  }
  _subscribe(c, keys) {
    if (!c.ws || !c.open) return;
    const list = keys.filter((k) => !c.sent.has(k));
    for (let i = 0; i < list.length; i += SUB_CHUNK) {
      const part = list.slice(i, i + SUB_CHUNK);
      const msg = { guid: crypto.randomBytes(8).toString('hex'), method: 'sub', data: { mode: MODE_OF(c.i), instrumentKeys: part } };
      try { c.ws.send(Buffer.from(JSON.stringify(msg))); for (const k of part) c.sent.add(k); }
      catch (e) { this.stats.lastError = `subscribe: ${e.message}`; }
    }
  }
  _onMessage(c, data) {
    let buf = data;
    if (!Buffer.isBuffer(buf)) { if (Array.isArray(buf)) buf = Buffer.concat(buf); else if (buf instanceof ArrayBuffer) buf = Buffer.from(buf); else if (typeof buf === 'string') buf = Buffer.from(buf); else return; }
    c.lastMsgAt = this.now(); this.stats.messages++;
    let r; try { r = decodeFeedResponse(buf); } catch (e) { this.stats.decodeErrors++; this.stats.lastError = `decode: ${e.message}`; return; }
    for (const [key, f] of Object.entries(r.feeds)) {
      const w = this.wanted.get(key); if (!w || w.conn !== c.i) continue;
      const q = toQuote(f, w.seg === 'IDX_I'); if (!q) continue;
      q.at = this.now(); this.last.set(key, q); c.seen.add(key);
      this.emit('tick', key, q);
    }
  }
}

let _feed = null;
function shared(opts = {}) { if (!ENABLED()) return null; if (!_feed) _feed = new UpstoxTickFeed(opts); return _feed; }
function peek() { return _feed; }
function _resetShared() { if (_feed) _feed.stop(); _feed = null; }

let _resolver = null;
/** Dhan (segment, securityId) → Upstox instrument key, or null (shared, lazy). */
function resolveKey(seg, id) {
  const r = (_feed && _feed.resolveKey) || (_resolver || (_resolver = defaultResolver()));   // reuse the live feed's resolver (one master in memory)
  return r(String(seg).toUpperCase(), Number(id));
}

module.exports = { UpstoxTickFeed, shared, peek, _resetShared, decodeFeedResponse, toQuote, resolveKey, _proto: { reader, decodeMsg } };
