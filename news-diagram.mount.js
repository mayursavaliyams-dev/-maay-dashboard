'use strict';
/**
 * news-diagram.mount — the HTTP surface of news-diagram.js (docs/220-NEWS-DIAGRAM-LIVE.md). server.js calls
 * mount(app, deps) once, from ONE guarded block after the stock-hl mount block (the lines are written in
 * docs/220 §9 before they were added). Nothing else in server.js changes.
 *
 *   GET /api/news-diagram/status              builder: window, schedule, next run per group, catch-up, errors
 *   GET /api/news-diagram/days                the live / final diagram days, newest first (LIVE / FINAL)
 *   GET /api/news-diagram/stream              the "news-diagram" live channel — Server-Sent Events, one `data:`
 *                                             { day, changedSymbols[], newItems[], counts, updatedAt, … } per run
 *                                             (server.js has no WebSocket server; SSE is the bot's push mechanism:
 *                                             alerts-engine and iv-oi-ema use it too)
 *   GET /api/news-report/:day/diagram?since=<updatedAt>   the diagram; with since: only the rows changed after it,
 *                                             or { unchanged: true } — the page's 60 s fallback poll
 *   GET /api/news-report/:day/runs?limit=     the run log (<day>-runs.jsonl) that D5 reads
 *
 * READ ONLY. No broker call, no order code. The builder writes only under data/news-report/.
 * deps (all optional): engine (a news-diagram instance — tests), fetch (server's _stFetch: in-process HTTP to
 * the running bot, used for GET /api/news-panel/sources), noTimer, server (the http.Server — attaches the OPTIONAL
 * WebSocket form of the same channel at config ws.path — the WebSocket section below), and anything news-diagram.create accepts.
 *
 * WebSocket: server.js mounts BEFORE app.listen(), so it can also call attachWs(httpServer) once listen() has
 * returned the server (docs/220 §3.3 has the exact line). Until then: SSE + polling only, and
 * GET /api/news-diagram/status says so in push.ws.
 */
const ND = require('./news-diagram.js');

/* ── WebSocket ─────────────────────────────────────────────────────────────────────────────────────────
 * The OPTIONAL WebSocket form of the "news-diagram" live channel (owner's spec 7A asks for a
 * WebSocket channel; docs/220 §3.3). It carries EXACTLY the messages the SSE stream carries:
 *
 *   hello   { type: 'hello', channel: 'news-diagram', at, transport: 'ws', heartbeatSec }
 *   update  { type: 'update', channel: 'news-diagram', day, mode, changedSymbols[], changedDays[], newItems[],
 *             counts, updatedAt, lastRunAt, nextRunAt }                       (from news-diagram.js run())
 *   final   { type: 'final',  channel: 'news-diagram', day, changedSymbols: [], newItems: [], counts, updatedAt,
 *             lastRunAt, nextRunAt }                                          (from freeze())
 *
 * It attaches to an http.Server's 'upgrade' event for ONE path (config/news-diagram.json ws.path) and touches no
 * other upgrade. SSE (GET /api/news-diagram/stream) and the 60 s poll stay the page's working path: this is an
 * extra transport, never a replacement. Server → client only; anything a client sends is ignored.
 *
 * Fail-soft by design (it is a display channel): no `ws` package, no config, or no server → { attached: false,
 * reason } and nothing else changes. READ ONLY. No broker call, no order code.
 * (Kept in this file, not a separate module, so the mount stays one tracked file — repo-integrity C1c-0a.)
 */
const CHANNEL = 'news-diagram';

/** config/news-diagram.json `ws` block → { path, heartbeatSec, maxClients } or throws naming what is missing. */
function wsConfig(cfg) {
  const w = cfg && cfg.ws;
  if (!w) throw new Error('config/news-diagram.json has no "ws" block');
  if (typeof w.path !== 'string' || !w.path.startsWith('/')) throw new Error('config ws.path must start with /');
  if (!(w.heartbeatSec > 0)) throw new Error('config ws.heartbeatSec must be > 0');
  if (!(w.maxClients > 0)) throw new Error('config ws.maxClients must be > 0');
  return { path: w.path, heartbeatSec: w.heartbeatSec, maxClients: w.maxClients };
}

/** the wire form of one engine message (the SSE `data:` payload, unchanged, channel guaranteed) */
const frame = (m) => JSON.stringify({ ...m, channel: CHANNEL });

/**
 * attach(server, engine, { cfg, WebSocketServer }) → { attached, path, reason, clients(), close() }
 * engine: a news-diagram instance (needs subscribe(fn) → off()).
 */
function attach(server, engine, opts = {}) {
  const off = (reason) => ({ attached: false, path: null, reason, clients: () => 0, close: () => {} });
  if (!server || typeof server.on !== 'function') return off('no http server was passed to the mount (deps.server) — SSE + polling only');
  if (!engine || typeof engine.subscribe !== 'function') return off('no news-diagram engine');
  let c;
  try { c = wsConfig(opts.cfg || engine.cfg); } catch (e) { return off(e.message); }
  let WSS = opts.WebSocketServer;
  if (!WSS) { try { WSS = require('ws').WebSocketServer; } catch (e) { return off(`ws package not loadable: ${e.message}`); } }
  let wss;
  try { wss = new WSS({ noServer: true, clientTracking: true }); } catch (e) { return off(`WebSocket server could not start: ${e.message}`); }

  const onUpgrade = (req, socket, head) => {
    let p; try { p = new URL(req.url, 'http://x').pathname; } catch (_) { p = null; }
    if (p !== c.path) {
      // not ours: leave it to another upgrade handler; if we are the only one, refuse it cleanly (no hanging socket)
      if (server.listenerCount('upgrade') === 1) { try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); } catch (_) {} socket.destroy(); }
      return;
    }
    if (wss.clients.size >= c.maxClients) { try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); } catch (_) {} socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };
  server.on('upgrade', onUpgrade);

  wss.on('connection', (ws) => {
    const send = (m) => { if (ws.readyState === 1) { try { ws.send(frame(m)); } catch (_) {} } };
    send({ type: 'hello', at: Date.now(), transport: 'ws', heartbeatSec: c.heartbeatSec });
    const unsub = engine.subscribe(send);
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const hb = setInterval(() => {
      if (!alive) { try { ws.terminate(); } catch (_) {} return; }
      alive = false; try { ws.ping(); } catch (_) {}
    }, c.heartbeatSec * 1000);
    if (hb.unref) hb.unref();
    const done = () => { unsub(); clearInterval(hb); };
    ws.on('close', done);
    ws.on('error', done);
    ws.on('message', () => { /* server → client only; client messages are ignored */ });
  });

  return {
    attached: true, path: c.path, reason: null,
    clients: () => wss.clients.size,
    close: () => { server.removeListener('upgrade', onUpgrade); for (const ws of wss.clients) { try { ws.terminate(); } catch (_) {} } try { wss.close(); } catch (_) {} },
  };
}
const NDWS = { attach, wsConfig, frame, CHANNEL };

let _last = null;   // { E, push } of the most recent mount() — attachWs() uses it

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function mount(app, deps = {}) {
  const health = deps.health || (deps.fetch ? async () => { const j = await deps.fetch('/api/news-panel/sources'); return j && j.ok && Array.isArray(j.sources) ? j.sources : null; } : null);
  const E = deps.engine || ND.create({ ...deps, health });
  const fail = (res, e, code = 500) => res.status(code).json({ ok: false, error: String((e && e.message) || e).slice(0, 300) });
  const dayOf = (req) => { const d = String(req.params.day || ''); return DAY.test(d) ? d : null; };
  const push = { sse: '/api/news-diagram/stream', poll: '/api/news-report/:day/diagram?since=', ws: null };
  push.ws = NDWS.attach(deps.server, E, { WebSocketServer: deps.WebSocketServer });
  _last = { E, push, WebSocketServer: deps.WebSocketServer };
  const pushView = () => ({ sse: push.sse, poll: push.poll, ws: { attached: push.ws.attached, path: push.ws.path, clients: push.ws.clients(), reason: push.ws.reason } });

  app.get('/api/news-diagram/status', (_req, res) => { try { res.setHeader('Cache-Control', 'no-store'); res.json({ ...E.status(), push: pushView() }); } catch (e) { fail(res, e); } });
  app.get('/api/news-diagram/days', (_req, res) => { try { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, current: E.windowDayOf(Date.now()), days: E.days() }); } catch (e) { fail(res, e); } });

  app.get('/api/news-diagram/stream', (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 5000\n\n');
    res.write(`event: hello\ndata: ${JSON.stringify({ channel: 'news-diagram', at: Date.now() })}\n\n`);
    const off = E.subscribe((m) => { try { res.write(`data: ${JSON.stringify(m)}\n\n`); } catch (_) {} });
    const hb = setInterval(() => { try { res.write(`: hb ${Date.now()}\n\n`); } catch (_) {} }, 25000);
    if (hb.unref) hb.unref();
    req.on('close', () => { off(); clearInterval(hb); });
  });

  app.get('/api/news-report/:day/diagram', (req, res) => {
    const d = dayOf(req); if (!d) return fail(res, 'bad day (YYYY-MM-DD)', 400);
    try { res.setHeader('Cache-Control', 'no-store'); res.json(E.view(d, { since: req.query.since })); } catch (e) { fail(res, e); }
  });
  app.get('/api/news-report/:day/runs', (req, res) => {
    const d = dayOf(req); if (!d) return fail(res, 'bad day (YYYY-MM-DD)', 400);
    try { res.json({ ok: true, day: d, runs: E.runsOf(d, Math.max(1, Math.min(5000, Number(req.query.limit) || 400))) }); } catch (e) { fail(res, e); }
  });

  if (!deps.noTimer) {
    const go = () => { E.tick().catch(() => {}); };
    const t1 = setTimeout(go, 15e3); if (t1.unref) t1.unref();
    const t2 = setInterval(go, 20e3); if (t2.unref) t2.unref();
  }
  return E;
}

/** Attach the WebSocket channel to the http server AFTER mount() (server.js creates it in app.listen()). Idempotent. */
function attachWs(server) {
  if (!_last) return { attached: false, reason: 'news-diagram is not mounted' };
  if (_last.push.ws.attached) return { attached: true, path: _last.push.ws.path, reason: 'already attached' };
  _last.push.ws = NDWS.attach(server, _last.E, { WebSocketServer: _last.WebSocketServer });
  if (_last.push.ws.attached) console.log('[news-diagram] WebSocket channel at ' + _last.push.ws.path);
  else console.warn('[news-diagram] WebSocket not attached: ' + _last.push.ws.reason + ' (SSE + polling still work)');
  return { attached: _last.push.ws.attached, path: _last.push.ws.path, reason: _last.push.ws.reason };
}

module.exports = { mount, attachWs, ws: NDWS };
