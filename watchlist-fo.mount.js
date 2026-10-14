'use strict';
/**
 * watchlist-fo.mount.js — GET /api/watchlist/fo-live (+ ?since=<ms>) and the WebSocket channel /ws/watchlist-fo
 * (owner order 2026-10-14, docs/259). The rows are built every second from memory by watchlist-fo.js (0 Dhan calls);
 * the channel pushes only the changed fields, one batch per 500 ms at most (≤ 2 pushes a second). A client that cannot
 * hold the WebSocket polls GET ...?since=<ts of its last answer> every 10 s.
 *
 *   mount(app)          before app.listen(): the routes + the 1-s builder
 *   attachWs(server)    after app.listen(): the WebSocket path (outlook / news-diagram pattern; one 'upgrade' listener)
 */
const { WatchlistFo } = require('./watchlist-fo');

const WS_PATH = '/ws/watchlist-fo';
const MAX_CLIENTS = 20;
const HEARTBEAT_SEC = 25;
let W = null;
let wsState = { attached: false, path: null, reason: 'not attached yet', clients: () => 0 };

function mount(app, opts = {}) {
  W = new WatchlistFo(opts);
  if (opts.start !== false) W.start();
  app.get('/api/watchlist/fo-live', (req, res) => {
    const s = req.query && req.query.since !== undefined ? Number(req.query.since) : null;
    if (s !== null && !Number.isFinite(s)) return res.status(400).json({ ok: false, error: 'since must be a number (ms since epoch, the ts of your last answer)' });
    res.json({ ...W.snapshot({ since: s }), push: { ws: wsState.attached ? WS_PATH : null, wsReason: wsState.attached ? null : wsState.reason, batchMs: 500, maxPerSec: 2, pollFallbackSec: 10 } });
  });
  app.get('/api/watchlist/fo-live/status', (req, res) => res.json({ ok: true, rows: W.rows.size, universe: W.uni.list.length, ws: { attached: wsState.attached, path: wsState.path, clients: wsState.clients(), reason: wsState.reason }, stats: { ...W.stats } }));
  return W;
}

function attach(server, w, o = {}) {
  const off = (reason) => ({ attached: false, path: null, reason, clients: () => 0 });
  if (!server || typeof server.on !== 'function') return off('no http server — HTTP polling only');
  let WSS = o.WebSocketServer;
  if (!WSS) { try { WSS = require('ws').WebSocketServer; } catch (e) { return off(`ws package not loadable: ${e.message}`); } }
  const wss = new WSS({ noServer: true, clientTracking: true });
  const onUpgrade = (req, socket, head) => {
    let p; try { p = new URL(req.url, 'http://x').pathname; } catch (e) { p = null; }
    if (p !== WS_PATH) {
      if (server.listenerCount('upgrade') === 1) { try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); } catch (e) { w._err('ws 404', e); } socket.destroy(); }
      return;
    }
    if (wss.clients.size >= MAX_CLIENTS) { try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); } catch (e) { w._err('ws 503', e); } socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };
  server.on('upgrade', onUpgrade);
  wss.on('connection', (ws) => {
    const send = (m) => { if (ws.readyState === 1) { try { ws.send(JSON.stringify(m)); } catch (e) { w._err('ws send', e); } } };
    /* a new client gets the whole table once, then only deltas */
    send({ type: 'hello', channel: 'watchlist-fo', heartbeatSec: HEARTBEAT_SEC, snapshot: w.snapshot() });
    w.listeners.add(send);
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const hb = setInterval(() => { if (!alive) { try { ws.terminate(); } catch (e) { w._err('ws terminate', e); } return; } alive = false; try { ws.ping(); } catch (e) { w._err('ws ping', e); } }, HEARTBEAT_SEC * 1000);
    if (hb.unref) hb.unref();
    const done = () => { w.listeners.delete(send); clearInterval(hb); };
    ws.on('close', done); ws.on('error', done);
  });
  return { attached: true, path: WS_PATH, reason: null, clients: () => wss.clients.size, close: () => { server.removeListener('upgrade', onUpgrade); for (const c of wss.clients) { try { c.terminate(); } catch (e) { w._err('ws close', e); } } wss.close(); } };
}

/** after app.listen(): idempotent */
function attachWs(server, o = {}) {
  if (!W) return { attached: false, reason: 'watchlist-fo is not mounted' };
  if (wsState.attached) return { attached: true, path: wsState.path, reason: 'already attached' };
  wsState = attach(server, W, o);
  if (wsState.attached) console.log(`[watchlist-fo] WebSocket channel at ${WS_PATH}`);
  else console.warn(`[watchlist-fo] WebSocket not attached: ${wsState.reason} (HTTP ?since= polling still works)`);
  return { attached: wsState.attached, path: wsState.path, reason: wsState.reason };
}

module.exports = { mount, attachWs, attach, WS_PATH, peek: () => W };
