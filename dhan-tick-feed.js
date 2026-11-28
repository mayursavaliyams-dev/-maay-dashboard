'use strict';
/**
 * dhan-tick-feed — Dhan v2 WebSocket live feed, ONE connection for the whole process.
 *
 * WHY (owner, 2026-09-29: "data fast joie che")
 *
 *   The EMA and ORB scanners asked Dhan for a quote basket every 10 s over REST.
 *   That is slow (a price is up to 10 s old) and it is rationed: one quote call a
 *   second for the whole account, and 28 × "805 Too many requests" in one session.
 *   The WebSocket feed is pushed, not asked for: every trade arrives as it happens,
 *   and a subscription costs no request at all. 5,000 instruments per connection;
 *   the scanners need about 660 (215 stocks, 440 option legs, 5 indices).
 *
 * HOW IT IS USED
 *
 *   dhan-connector.quoteBatch() asks this module first. Every id this feed has a
 *   packet for (since the CURRENT connection opened) is answered from here, in the
 *   same shape as Dhan's REST quote ({ last_price, volume, ohlc }). Anything else —
 *   the feed not connected, an id with no packet yet — falls through to REST
 *   exactly as before. So a dead feed means "as slow as yesterday", never "no data".
 *
 * HONESTY
 *
 *   - A value is served only while the socket is open and has spoken in the last
 *     STALE_SOCKET_MS. A quiet stock (no trade for minutes) keeps its last price —
 *     that IS its price; nothing is interpolated.
 *   - After a reconnect nothing old is served until Dhan sends that id again.
 *   - The token is the connector's own tokenProvider; this file never logs it.
 *
 * PROTOCOL (Dhan v2 live market feed, binary, little-endian)
 *   header 8 bytes: [0] response code, [1-2] message length, [3] segment code,
 *   [4-7] security id. Codes: 2 ticker, 4 quote, 5 OI, 6 prev close, 8 full,
 *   50 disconnect. Subscribe: JSON { RequestCode: 17 (quote), InstrumentCount,
 *   InstrumentList: [{ ExchangeSegment, SecurityId }] }, at most 100 per message.
 */

const EventEmitter = require('events');
const OF = require('./option-freshness');                            // 26-11: per-quote age (lttAgeMs / recvAgeMs)

const SEG_CODE = { IDX_I: 0, NSE_EQ: 1, NSE_FNO: 2, NSE_CURRENCY: 3, BSE_EQ: 4, MCX_COMM: 5, BSE_CURRENCY: 7, BSE_FNO: 8 };
const SEG_NAME = Object.fromEntries(Object.entries(SEG_CODE).map(([k, v]) => [v, k]));
const DISCONNECT = { 805: 'connection limit exceeded', 806: 'data APIs not subscribed', 807: 'access token expired',
                     808: 'authentication failed', 809: 'access token invalid', 810: 'client ID invalid' };

const URL_BASE = () => String(process.env.DHAN_WS_URL || 'wss://api-feed.dhan.co');
const CLIENT = () => String(process.env.DHAN_CLIENT_CODE || process.env.DHAN_CLIENT_ID || '').trim();
const ENABLED = () => !/^(0|false|off|no)$/i.test(String(process.env.DHAN_WS_FEED ?? '1'));
const MAX_PER_CONN = 5000, SUB_CHUNK = 100;
/* Options need the order book (bid/ask for the spread check, OI for the chart): FULL mode
   (RequestCode 21, packet 8 with 5-level depth). Stocks and indices need only price and
   volume: QUOTE mode (RequestCode 17, packet 4; indices answer with ticker packets). */
const FNO = new Set(['NSE_FNO', 'BSE_FNO', 'MCX_COMM', 'NSE_CURRENCY', 'BSE_CURRENCY']);
const modeOf = (seg) => (FNO.has(seg) ? 21 : 17);
/* T152 (docs/247): a few named NON-F&O ids (the A8 liquid-25 stocks) may be put in FULL mode too, for their 5-level book.
   An index (IDX_I) has no order book: Dhan answers it with ticker packets in every mode, so it is never forced. */
const FULL_REFUSED_SEGS = new Set(['IDX_I']);
const STALE_SOCKET_MS = () => Number(process.env.DHAN_WS_STALE_MS || 20000);
const IDLE_CLOSE_MS = () => Number(process.env.DHAN_WS_IDLE_MS || 5 * 60e3);
const AUTH_RETRY_MS = 5 * 60e3;

const f32 = (b, o) => { const v = b.readFloatLE(o); return Number.isFinite(v) ? Math.round(v * 100) / 100 : null; };

class DhanTickFeed extends EventEmitter {
  constructor({ WebSocketImpl, tokenProvider, now } = {}) {
    super();
    this.WS = WebSocketImpl || null;
    this.tokenProvider = tokenProvider || null;
    this.now = now || (() => Date.now());
    this.ws = null; this.open = false; this.connecting = false;
    this.wanted = new Map();          // `${seg}:${id}` → { seg, id }
    this.sent = new Set();            // keys subscribed on the current connection
    this.last = new Map();            // `${seg}:${id}` → quote
    this.seen = new Set();            // keys with a packet on the current connection
    this.full = new Set();            // T152: non-F&O keys asked for in FULL mode (setFull)
    this.sentMode = new Map();        // T152: key → RequestCode it was subscribed with on the current connection
    this.lastMsgAt = 0; this.lastWantAt = 0; this.openedAt = 0;
    this.connectionId = 0;          // field provenance: a reconnect must not revive an old book/OI
    this.retryTimer = null; this.attempt = 0; this.pausedUntil = 0; this.idleTimer = null;
    this.stats = { connects: 0, closes: 0, packets: 0, served: 0, fellBack: 0, lastDisconnect: null, lastError: null, lastClose: null, closesLog: [], overLimit: 0, noDepth: 0, depthRejected: 0, fullRefused: 0, fullResubscribed: 0 };
  }

  _wsImpl() { if (!this.WS) this.WS = require('ws'); return this.WS; }

  /** Is the socket usable right now? */
  live(t = this.now()) { return this.open && t - this.lastMsgAt <= STALE_SOCKET_MS(); }

  /** Ask for these ids to be streamed. Cheap; safe to call on every poll. */
  want(seg, ids) {
    if (!ENABLED()) return;
    seg = String(seg || '').toUpperCase();
    if (!(seg in SEG_CODE)) return;
    this.lastWantAt = this.now();
    const fresh = [];
    for (const raw of ids || []) {
      const id = Number(raw); if (!Number.isFinite(id)) continue;
      const k = `${seg}:${id}`;
      if (!this.wanted.has(k)) {
        if (this.wanted.size >= MAX_PER_CONN) { this.stats.overLimit++; continue; }
        this.wanted.set(k, { seg, id });
      }
      if (!this.sent.has(k)) fresh.push({ seg, id, k });
    }
    if (this.open && fresh.length) this._subscribe(fresh);
    if (!this.open && !this.connecting && !this.retryTimer) this._connect();
    this._armIdle();
  }

  /**
   * T152 (docs/247): stream these non-F&O ids in FULL mode (packet 8: price, volume AND the 5-level book) instead of QUOTE.
   * Only adds; never subscribes an id nobody wanted (want() still decides WHAT is streamed — this decides HOW).
   * An id already subscribed in QUOTE mode on the open connection is re-sent once with RequestCode 21.
   * IDX_I is refused (an index has no order book). → { added, resubscribed, refused }
   */
  setFull(seg, ids) {
    seg = String(seg || '').toUpperCase();
    const out = { added: 0, resubscribed: 0, refused: 0 };
    if (!(seg in SEG_CODE) || FULL_REFUSED_SEGS.has(seg)) { out.refused = (ids || []).length; this.stats.fullRefused += out.refused; return out; }
    if (FNO.has(seg)) return out;                                    // F&O is FULL already
    const again = [];
    for (const raw of ids || []) {
      const id = Number(raw); if (!Number.isFinite(id)) continue;
      const k = `${seg}:${id}`;
      if (this.full.has(k)) continue;
      this.full.add(k); out.added++;
      if (this.open && this.sent.has(k) && this.sentMode.get(k) !== 21) again.push({ seg, id, k });
    }
    if (again.length) { this._subscribe(again); out.resubscribed = again.length; this.stats.fullResubscribed += again.length; }
    return out;
  }
  _modeOf(x) { return FNO.has(x.seg) || this.full.has(x.k || `${x.seg}:${x.id}`) ? 21 : 17; }

  /** The quote for one id, in Dhan's REST quote shape — or null (ask REST instead). */
  quote(seg, id, t = this.now(), opts = {}) {
    const k = `${String(seg).toUpperCase()}:${Number(id)}`;
    if (!this.live(t) || !this.seen.has(k)) return null;
    const q = this.last.get(k);
    if (!q || !(q.last_price > 0)) return null;
    /* an option is served only with a sane order book; otherwise REST answers it */
    /* opts.noDepth: a caller that needs only price + volume (ema-cross) takes an option
       whose order book failed the sanity check — the book is simply not handed over */
    if (FNO.has(String(seg).toUpperCase()) && !q.depthOk) { if (!opts.noDepth) { this.stats.noDepth++; return null; } return { ...q, depth: null, ...OF.ages(q, t) }; }
    /* 26-11 owner: every quote carries its AGE (option-freshness.js) — lttAgeMs / recvAgeMs / lttAt; existing fields unchanged */
    return { ...q, ...OF.ages(q, t) };
  }

  /** Read only. Individual fields retain their own packet time and connection;
   * a ticker/OI/previous-close packet never refreshes a depth snapshot. */
  snapshot(seg, id, t = this.now()) {
    const q = this.last.get(`${String(seg).toUpperCase()}:${Number(id)}`);
    if (!q) return null;
    const connectionFresh = this.live(t);
    const current = (field) => connectionFresh && q[`${field}Connection`] === this.connectionId;
    return { ...q, ...OF.ages(q, t), ohlc: { ...q.ohlc }, connectionFresh, connectionId: this.connectionId,
      priceCurrent: current('price'), oiCurrent: current('oi'), depthCurrent: current('depth'),
      depth: q.depth ? { buy: q.depth.buy.map((x) => ({ ...x })), sell: q.depth.sell.map((x) => ({ ...x })) } : null };
  }

  /** Serve what the feed has; return { out, need } so the caller asks REST for the rest. */
  take(seg, ids, opts = {}) {
    const out = {}, need = [];
    const t = this.now();
    for (const raw of ids) {
      const q = this.quote(seg, raw, t, opts);
      if (q) {
        const o = { last_price: q.last_price, volume: q.volume, ohlc: { ...q.ohlc }, ltt: q.ltt, feedAt: q.at, lttAt: q.lttAt, lttAgeMs: q.lttAgeMs, recvAgeMs: q.recvAgeMs, priceAt: q.priceAt };
        if (q.oi !== undefined) o.oi = q.oi;
        if (q.atp > 0) o.atp = q.atp;
        if (q.depth && q.depthOk) o.depth = { buy: q.depth.buy.map((d) => ({ ...d })), sell: q.depth.sell.map((d) => ({ ...d })) };
        out[String(raw)] = o;
      } else need.push(raw);
      continue;
    }
    this.stats.served += Object.keys(out).length; this.stats.fellBack += need.length;
    return { out, need };
  }

  status(t = this.now()) {
    return { enabled: ENABLED(), live: this.live(t), open: this.open, wanted: this.wanted.size, subscribed: this.sent.size,
             withData: this.seen.size, fullForced: this.full.size, lastMsgAgeSec: this.lastMsgAt ? Math.round((t - this.lastMsgAt) / 100) / 10 : null,
             pausedUntil: this.pausedUntil > t ? new Date(this.pausedUntil).toISOString() : null, ...this.stats };
  }

  stop() {
    clearTimeout(this.retryTimer); this.retryTimer = null;
    clearTimeout(this.idleTimer); this.idleTimer = null;
    this._closing = true;
    if (this.ws) { try { this.ws.close(1000, 'stop'); } catch (_) {} }
    this._reset();
  }

  /* ── internals ── */
  _reset() { this.open = false; this.connecting = false; this.ws = null; this.sent.clear(); this.seen.clear(); this.sentMode.clear(); }

  _armIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      /* nobody asked for a quote for a while (market closed): let the socket go */
      if (this.now() - this.lastWantAt >= IDLE_CLOSE_MS()) { this.stop(); this._closing = false; }
    }, IDLE_CLOSE_MS() + 1000);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  _later(ms) {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; if (this.wanted.size) this._connect(); }, ms);
    if (this.retryTimer.unref) this.retryTimer.unref();
  }

  async _connect() {
    if (this.connecting || this.open || !ENABLED()) return;
    if (this.pausedUntil > this.now()) { this._later(this.pausedUntil - this.now()); return; }
    /* dhan-feed-pool.js: an extra shard waits for the previous shard to be open + staggerMs (undefined on the single feed) */
    if (this._gate) { const w = this._gate(); if (w === Infinity) return; if (w > 0) { this._later(w); return; } }
    this.connecting = true; this._closing = false;
    let tok = null;
    try { tok = this.tokenProvider ? await this.tokenProvider() : null; } catch (e) { tok = { ok: false, message: e.message }; }
    /* a pool shard stopped (805) while its token was being read must not open a socket after all */
    if (this._gate && this._gate() === Infinity) { this.connecting = false; return; }
    const client = CLIENT();
    if (!tok || !tok.ok || !tok.token || !client) {
      this.connecting = false;
      this.stats.lastError = !client ? 'DHAN_CLIENT_CODE not set' : `no usable Dhan token (${(tok && tok.message) || 'none'})`;
      this.pausedUntil = this.now() + 60e3; this._later(60e3);
      return;
    }
    const WS = this._wsImpl();
    const url = `${URL_BASE()}?version=2&token=${encodeURIComponent(tok.token)}&clientId=${encodeURIComponent(client)}&authType=2`;
    let ws;
    try { ws = new WS(url); } catch (e) { this.connecting = false; this.stats.lastError = e.message; this._backoff(); return; }
    this.ws = ws;
    ws.on('open', () => {
      if (this.ws !== ws) return;
      this.open = true; this.connecting = false; this.attempt = 0; this.openedAt = this.now(); this.lastMsgAt = this.now();
      this.connectionId++;
      this.stats.connects++; this.sent.clear(); this.seen.clear();
      this._subscribe([...this.wanted.entries()].map(([k, v]) => ({ ...v, k })));
      this.emit('open');
    });
    ws.on('message', (data) => { if (this.ws === ws) this._onMessage(data); });
    ws.on('pong', () => { if (this.ws === ws) this.lastMsgAt = this.now(); });
    ws.on('error', (e) => { this.stats.lastError = String((e && e.message) || e).replace(/token=[^&\s]+/g, 'token=***').slice(0, 160); });
    ws.on('close', (code, reason) => {
      if (this.ws !== ws) return;
      this.stats.closes++;
      /* T170 step 1 (2026-10-13): keep WHY the socket closed — 9 short closes that day and nothing named the cause */
      const at = this.now();
      const c = { at: new Date(at).toISOString(), code: Number.isInteger(code) ? code : null,
        reason: String(reason || '').replace(/token=[^&\s]+/g, 'token=***').slice(0, 120) || null,
        openForMs: this.open && this.openedAt ? at - this.openedAt : null, intended: !!this._closing };
      this.stats.lastClose = c;
      const log = (this.stats.closesLog = this.stats.closesLog || []);
      log.push(c); if (log.length > 50) log.splice(0, log.length - 50);
      const wasClosing = this._closing;
      this._reset();
      this.emit('close');
      if (!wasClosing && this.wanted.size) this._backoff();
    });
    /* keep-alive: Dhan closes a silent socket; a ping also proves the line is up */
    const ping = setInterval(() => {
      if (this.ws !== ws || !this.open) { clearInterval(ping); return; }
      try { ws.ping(); } catch (_) {}
    }, 10e3);
    if (ping.unref) ping.unref();
  }

  _backoff() {
    const ms = Math.min(60e3, 2000 * Math.pow(2, this.attempt++));
    this._later(Math.max(ms, this.pausedUntil - this.now()));
  }

  /**
   * subscription-manager (docs/260): stop streaming these ids. Removed from `wanted`; ids subscribed on the open
   * connection get Dhan's unsubscribe (RequestCode of their mode + 1: 15→16, 17→18, 21→22), ≤ 100 per message.
   * → { removed, unsubscribed }. Nobody else's want is touched: an id another module wants again comes back.
   */
  unwant(seg, ids) {
    seg = String(seg || '').toUpperCase();
    const out = { removed: 0, unsubscribed: 0 };
    const byMode = new Map();
    for (const raw of ids || []) {
      const id = Number(raw); if (!Number.isFinite(id)) continue;
      const k = `${seg}:${id}`;
      if (!this.wanted.delete(k)) continue;
      out.removed++;
      if (this.open && this.sent.has(k)) {
        const md = this.sentMode.get(k) || this._modeOf({ seg, id, k });
        if (!byMode.has(md)) byMode.set(md, []);
        byMode.get(md).push({ seg, id, k });
      }
      this.sent.delete(k); this.sentMode.delete(k); this.seen.delete(k); this.last.delete(k);
      if (this.full) this.full.delete(k);
    }
    for (const [md, items] of byMode) for (let i = 0; i < items.length; i += SUB_CHUNK) {
      const part = items.slice(i, i + SUB_CHUNK);
      const msg = { RequestCode: md + 1, InstrumentCount: part.length, InstrumentList: part.map((x) => ({ ExchangeSegment: x.seg, SecurityId: String(x.id) })) };
      try { this.ws.send(JSON.stringify(msg)); out.unsubscribed += part.length; } catch (e) { this.stats.lastError = `unsubscribe: ${e.message}`; }
    }
    this.stats.unwanted = (this.stats.unwanted || 0) + out.removed;
    return out;
  }

  _subscribe(list) {
    if (!this.ws || !this.open || !list.length) return;
    const byMode = new Map();
    for (const x of list) { const md = this._modeOf(x); if (!byMode.has(md)) byMode.set(md, []); byMode.get(md).push(x); }
    for (const [md, items] of byMode) for (let i = 0; i < items.length; i += SUB_CHUNK) {
      const part = items.slice(i, i + SUB_CHUNK);
      const msg = { RequestCode: md, InstrumentCount: part.length,
                    InstrumentList: part.map((x) => ({ ExchangeSegment: x.seg, SecurityId: String(x.id) })) };
      try { this.ws.send(JSON.stringify(msg)); for (const x of part) { const k = x.k || `${x.seg}:${x.id}`; this.sent.add(k); this.sentMode.set(k, md); } }
      catch (e) { this.stats.lastError = `subscribe: ${e.message}`; }
    }
  }

  _onMessage(buf) {
    if (!Buffer.isBuffer(buf)) { if (Array.isArray(buf)) buf = Buffer.concat(buf); else if (buf instanceof ArrayBuffer) buf = Buffer.from(buf); else return; }
    this.lastMsgAt = this.now();
    let off = 0;
    while (off + 8 <= buf.length) {
      const code = buf.readUInt8(off), len = buf.readUInt16LE(off + 1), segc = buf.readUInt8(off + 3), id = buf.readUInt32LE(off + 4);
      if (len < 8 || off + len > buf.length) break;
      const b = buf.subarray(off, off + len);
      const seg = SEG_NAME[segc];
      if (code === 50) {
        const dc = len >= 10 ? b.readUInt16LE(8) : 0;
        this.stats.lastDisconnect = { code: dc, why: DISCONNECT[dc] || 'feed disconnected', at: new Date(this.now()).toISOString() };
        if (dc >= 806 && dc <= 810) this.pausedUntil = this.now() + AUTH_RETRY_MS;   // token / subscription: do not hammer
        else if (dc === 805) this.pausedUntil = this.now() + 60e3;
        this.emit('disconnect', dc);                                  // dhan-feed-pool.js listens (805 → stop newest extra shard)
      } else if (seg) {
        const k = `${seg}:${id}`;
        const q = this.last.get(k) || { last_price: null, volume: null, ohlc: { open: null, close: null, high: null, low: null }, prevClose: null };
        let price = false;
        if (code === 2 && len >= 16) { q.last_price = f32(b, 8); q.ltt = b.readUInt32LE(12); price = true; }
        else if (code === 4 && len >= 50) {
          q.last_price = f32(b, 8); q.ltt = b.readUInt32LE(14); q.volume = b.readUInt32LE(22);
          q.atp = f32(b, 18);                                   // average traded price = the day's VWAP (btst)
          q.ohlc = { open: f32(b, 34), close: q.prevClose ?? f32(b, 38), high: f32(b, 42), low: f32(b, 46) };
          price = true;
        } else if (code === 8 && len >= 62) {
          q.last_price = f32(b, 8); q.ltt = b.readUInt32LE(14); q.volume = b.readUInt32LE(22);
          if (FNO.has(seg)) { q.oi = b.readUInt32LE(34); q.oiAt = this.now(); q.oiConnection = this.connectionId; }
          q.atp = f32(b, 18);
          q.ohlc = { open: f32(b, 46), close: q.prevClose ?? f32(b, 50), high: f32(b, 54), low: f32(b, 58) };
          q.depth = null; q.depthOk = false; q.depthAt = null; q.depthConnection = null;
          if (len >= 162) {
            /* 5 levels x 20 bytes from byte 62: bid qty, ask qty (int32), bid orders, ask orders
               (int16), bid price, ask price (float32) */
            const buy = [], sell = [];
            for (let lv = 0; lv < 5; lv++) {
              const o = 62 + lv * 20;
              buy.push({ quantity: b.readUInt32LE(o), orders: b.readUInt16LE(o + 8), price: f32(b, o + 12) });
              sell.push({ quantity: b.readUInt32LE(o + 4), orders: b.readUInt16LE(o + 10), price: f32(b, o + 16) });
            }
            q.depth = { buy, sell };
            /* sanity: a best bid above the best ask, or a book far from the last price, means
               the bytes were not read as Dhan meant them — never serve that, let REST answer */
            const bb = buy[0].price, ba = sell[0].price, lp = q.last_price;
            const near = (p) => p > 0 && lp > 0 && p > lp * 0.2 && p < lp * 5;
            const empty = !(bb > 0) && !(ba > 0);
            q.depthOk = empty || ((!(bb > 0) || near(bb)) && (!(ba > 0) || near(ba)) && (!(bb > 0 && ba > 0) || bb <= ba));
            if (!q.depthOk) this.stats.depthRejected++;
            else { q.depthAt = this.now(); q.depthConnection = this.connectionId; }
          }
          price = true;
        } else if (code === 5 && len >= 12) { q.oi = b.readUInt32LE(8); q.oiAt = this.now(); q.oiConnection = this.connectionId; }
        else if (code === 6 && len >= 12) { q.prevClose = f32(b, 8); q.prevCloseAt = this.now(); if (q.ohlc) q.ohlc.close = q.prevClose; }   // T236: after-close subscribe = today's close
        if (seg === 'IDX_I') q.volume = null;                     // an index has no volume — never a zero
        q.at = this.now();
        if (price) { q.priceAt = this.now(); q.priceConnection = this.connectionId; }
        this.last.set(k, q);
        if (price && q.last_price > 0) { this.seen.add(k); this.stats.packets++; if (this.tap) this.tap(k, q, b); this.emit('tick', k, q); }   // tap: tick-archive.js (T85), queue-only, never throws
      }
      off += len;
    }
  }
}

/* one feed per process — one account, one socket (like dhan-rate's one queue).
   26-11-2026: config/subscriptions.json feedPool { enabled: true, connections: N } → dhan-feed-pool.js (N shards, same
   surface). enabled false / absent / unreadable → the single feed exactly as before. Read once, when the feed is created. */
function poolConfig() {
  try {
    const c = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'config', 'subscriptions.json'), 'utf8'));
    const p = c && c.feedPool;
    if (!p || p.enabled !== true) return null;
    const n = Math.floor(Number(p.connections));
    if (!(n >= 2)) return null;
    const perConn = Number(c.perConnection) || MAX_PER_CONN, pct = Number(c.budgetPct) || 90;
    return { connections: Math.min(5, n), perShardCap: Math.min(MAX_PER_CONN, Math.floor(perConn * pct / 100)), staggerMs: Number(p.staggerMs) || 3000 };
  } catch (e) { console.warn(`[dhan-tick-feed] feedPool config unreadable, single feed: ${e.message}`); return null; }
}
let _feed = null;
function shared(opts = {}) {
  if (!ENABLED()) return null;
  if (!_feed) {
    const pc = opts.pool === undefined ? poolConfig() : opts.pool;
    _feed = pc ? new (require('./dhan-feed-pool').DhanFeedPool)({ ...opts, ...pc }) : new DhanTickFeed(opts);
    /* T85 (docs/243): the raw tick archive taps this one feed — every price packet, buffered, off the live path */
    try { require('./tick-archive').attach(_feed); } catch (e) { console.warn(`[dhan-tick-feed] tick archive not attached: ${e.message}`); }
    /* T152 (docs/247): depth snapshots + per-contract OI / IV minutes for the A8 liquid-25 + 5 indices — chained on feed.tap,
       queue-only, never throws into the packet loop; config/collect.json enabled:false leaves the feed exactly as before */
    try { require('./collect-depth-oi-iv').attach(_feed); } catch (e) { console.warn(`[dhan-tick-feed] depth/OI/IV collector not attached: ${e.message}`); }
  } else if (opts.tokenProvider && !_feed.tokenProvider) _feed.tokenProvider = opts.tokenProvider;
  return _feed;
}
function peek() { return _feed; }
function _resetShared() { if (_feed) _feed.stop(); _feed = null; }

module.exports = { DhanTickFeed, shared, peek, _resetShared, SEG_CODE, poolConfig };
