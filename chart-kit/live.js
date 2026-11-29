'use strict';
/**
 * chart-kit/live — the forming 1-minute bar for open charts, from the ONE process-wide Dhan WebSocket feed.
 *
 * WS /ws/chart-kit  client → {type:'sub', key:'NSE_EQ:2885'} / {type:'unsub', key}
 *                   server → {type:'bar', key, t(sec), o,h,l,c, v|null}   (throttled, ≤ 4 per second per key)
 *                            {type:'hello', ...}
 * It only LISTENS to ids the bot already streams (218 stocks, indices, the option ladders). It never calls
 * feed.want(): the subscription budget belongs to subscription-manager. An id with no ticks gets no 'bar'
 * messages, and the page falls back to a 15 s REST refresh (from the store's 15 s today cache).
 * Volume: the feed's day-cumulative volume, differenced per minute (the first minute seen is a baseline, so it
 * carries no invented volume). Index: no volume.
 */
const { lttMs } = require('../ema-scanner/candles');
/* named catch (perf-budget: no silent catch): a socket that is already gone is counted, never thrown */
const quiet = { n: 0, last: null };
const gone = (why) => { quiet.n++; quiet.last = why; };
const MIN = 60e3;
const PATH = '/ws/chart-kit';
const MAX_CLIENTS = 40, MAX_SUBS = 64, THROTTLE_MS = 250, HEARTBEAT_SEC = 30;

class LiveBars {
  constructor({ now = Date.now, peekFeed = null } = {}) {
    this.now = now;
    this.peekFeed = peekFeed || (() => { try { return require('../dhan-tick-feed').peek(); } catch (_) { return null; } });
    this.subs = new Map();        // key -> Set(send)
    this.cur = new Map();         // key -> { m, o,h,l,c, base, cum, v }
    this.pending = new Map();     // key -> timer
    this.feed = null;
    this.stats = { ticks: 0, routed: 0, sent: 0, clients: 0, attachedAt: null, errors: 0, lastError: null };
    this._onTick = (k, q) => { try { this.onTick(k, q); } catch (e) { this.stats.errors++; this.stats.lastError = String(e.message || e).slice(0, 160); } };
  }
  /** attach to the shared feed when it exists (it is created after the server starts) */
  ensureFeed() {
    const f = this.peekFeed();
    if (!f || f === this.feed || typeof f.on !== 'function') return !!this.feed;
    if (this.feed && this.feed.removeListener) this.feed.removeListener('tick', this._onTick);
    this.feed = f; f.on('tick', this._onTick); this.stats.attachedAt = new Date(this.now()).toISOString();
    return true;
  }
  onTick(k, q) {
    this.stats.ticks++;
    if (!this.subs.has(k)) return;
    const p = Number(q && q.last_price);
    if (!(p > 0)) return;
    const recv = q && Number.isFinite(q.at) ? q.at : this.now();
    const t = lttMs(q.ltt, recv) ?? recv;
    const m = Math.floor(t / MIN) * MIN;
    const cum = q.volume === null || q.volume === undefined ? null : Number(q.volume);
    let b = this.cur.get(k);
    if (!b || m > b.m) {
      const base = b ? b.cum : null;                 // previous minute's last cumulative volume
      b = { m, o: p, h: p, l: p, c: p, base, cum, v: null };
      this.cur.set(k, b);
    } else if (m < b.m) return;                      // a late tick for a closed minute: never repaints
    else { if (p > b.h) b.h = p; if (p < b.l) b.l = p; b.c = p; }
    if (cum !== null && Number.isFinite(cum)) { b.cum = cum; if (b.base !== null) b.v = Math.max(0, cum - b.base); }
    this.stats.routed++;
    this._schedule(k);
  }
  _schedule(k) {
    if (this.pending.has(k)) return;
    const tm = setTimeout(() => { this.pending.delete(k); this._push(k); }, THROTTLE_MS);
    if (tm.unref) tm.unref();
    this.pending.set(k, tm);
  }
  _push(k) {
    const b = this.cur.get(k), set = this.subs.get(k);
    if (!b || !set) return;
    const msg = { type: 'bar', key: k, t: Math.round(b.m / 1000), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v };
    for (const send of set) { send(msg); this.stats.sent++; }
  }
  sub(key, send) {
    if (!/^[A-Z_]+:\d+$/.test(key)) return false;
    if (!this.subs.has(key)) this.subs.set(key, new Set());
    this.subs.get(key).add(send);
    this.ensureFeed();
    return true;
  }
  unsub(key, send) {
    const s = this.subs.get(key); if (!s) return;
    s.delete(send); if (!s.size) { this.subs.delete(key); this.cur.delete(key); }
  }
  status() {
    return { path: PATH, feedAttached: !!this.feed, keys: this.subs.size, ...this.stats };
  }
}

function attach(server, live, o = {}) {
  const off = (reason) => ({ attached: false, path: null, reason });
  if (!server || typeof server.on !== 'function') return off('no http server');
  let WSS = o.WebSocketServer;
  if (!WSS) { try { WSS = require('ws').WebSocketServer; } catch (e) { return off('ws not loadable: ' + e.message); } }
  const wss = new WSS({ noServer: true, clientTracking: true });
  const onUpgrade = (req, socket, head) => {
    let p; try { p = new URL(req.url, 'http://x').pathname; } catch (_) { p = null; }
    if (p !== PATH) return;                                   // another channel's path: leave it to its own handler
    if (wss.clients.size >= MAX_CLIENTS) { try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); } catch (_) { gone("socket already gone"); } socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };
  server.on('upgrade', onUpgrade);
  const feedTimer = setInterval(() => live.ensureFeed(), 5000); if (feedTimer.unref) feedTimer.unref();
  wss.on('connection', (ws) => {
    live.stats.clients = wss.clients.size;
    const mine = new Set();
    const send = (m) => { if (ws.readyState === 1) { try { ws.send(JSON.stringify(m)); } catch (_) { gone("closed mid-send"); } } };
    send({ type: 'hello', channel: 'chart-kit', feedAttached: live.ensureFeed(), throttleMs: THROTTLE_MS, heartbeatSec: HEARTBEAT_SEC });
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(String(raw).slice(0, 500)); } catch (_) { return; }
      const key = String(m && m.key || '');
      if (m.type === 'sub' && mine.size < MAX_SUBS && live.sub(key, send)) { mine.add(key); send({ type: 'subbed', key }); }
      else if (m.type === 'unsub') { live.unsub(key, send); mine.delete(key); }
    });
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const hb = setInterval(() => { if (!alive) { try { ws.terminate(); } catch (_) { gone("gone"); } return; } alive = false; try { ws.ping(); } catch (_) { gone("gone"); } }, HEARTBEAT_SEC * 1000);
    if (hb.unref) hb.unref();
    const done = () => { for (const k of mine) live.unsub(k, send); mine.clear(); clearInterval(hb); live.stats.clients = wss.clients.size; };
    ws.on('close', done); ws.on('error', done);
  });
  return { attached: true, path: PATH, reason: null, clients: () => wss.clients.size,
    close: () => { clearInterval(feedTimer); server.removeListener('upgrade', onUpgrade); for (const c of wss.clients) { try { c.terminate(); } catch (_) { gone("gone"); } } wss.close(); } };
}

module.exports = { LiveBars, attach, PATH };
