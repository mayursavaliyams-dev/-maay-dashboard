'use strict';
/**
 * outlook.mount — READ-ONLY routes and the "outlook" WebSocket channel over the files outlook.js writes
 * (docs/227-NEXT-SESSION-OUTLOOK.md). No route fetches a market, runs a job or writes a file: the jobs run from
 * Windows Task Scheduler (tools/outlook-install.ps1), so the API serves the last published outlook even when
 * the bot was down at 20:00 / 06:30 / 08:45.
 *
 * server.js lines (docs/227 §9) — the mount, beside the results-watch block:
 *     try { require('./outlook.mount.js').mount(app); } catch (e) { console.log('[outlook] mount failed: ' + e.message); }
 * and after app.listen() returned the http server (next to the news-diagram attachWs line):
 *     try { require('./outlook.mount.js').attachWs(_ndHttpServer); } catch (e) { console.error('[outlook] ws attach failed:', e.message); }
 *
 * Routes (every answer carries info: 'INFO_ONLY')
 *   GET /api/outlook/latest                the last published outlook (+ ageMin, stale when its target session is past)
 *   GET /api/outlook/history?days=10       published outlooks whose target session is within the last N days (1..60)
 *   GET /api/outlook/accuracy              forward record: hit rate with n and Wilson CI, one outlook per session
 *                                          + series[] per ISO week (cumulative, Wilson CI, S&P-sign / always-up baselines; T35)
 *   GET /api/outlook/indicators            the latest outlook's indicator rows + missing[] + cache status per series
 *   GET /api/outlook/sectors               the latest outlook's driver → F&O sector exposure (UNMEASURED channels)
 *   GET /api/outlook/model                 the frozen walk-forward measurement (train / test / baselines / reliability)
 *
 * WebSocket /ws/outlook (config/outlook.json ws): server → client only.
 *   hello   { type:'hello', channel:'outlook', at, transport:'ws', heartbeatSec, latest: <summary>|null }
 *   update  { type:'update', channel:'outlook', at, ...summary }      when data/outlook/latest.json changes
 *   summary = { id, publishedAt, target, prevSession, edition, lean, score, confidence, edge, info:'INFO_ONLY' }
 * latest.json is polled every ws.pollSec (the job is another process); ping/pong heartbeat; at most ws.maxClients.
 * No broker request, no order code.
 */
const fs = require('fs');
const path = require('path');
const O = require('./outlook.js');

const CHANNEL = 'outlook';
const INFO = O.INFO;
const read = (f) => { try { return require('./safe-write').readJsonSync(f, { fallback: null }); } catch (e) { return { ok: false, error: 'CORRUPT', detail: e.message }; } };
/* logged catch: counted, first + at most one line per tag per 10 min (perf-debt ratchet: no silent catch) */
const _caught = new Map();
function noteCatch(tag, e) { const c = _caught.get(tag) || { n: 0, last: 0 }; c.n++; const now = Date.now(); if (now - c.last > 600000) { c.last = now; console.warn('[outlook] caught ' + tag + ': ' + (e && e.message ? e.message : e) + ' (x' + c.n + ')'); } _caught.set(tag, c); }
const istDay = (t = Date.now()) => new Date(t + 330 * 60e3).toISOString().slice(0, 10);

function summaryOf(o) {
  if (!o || !o.ok || !o.headline) return null;
  const c = o.headline.confidence || {};
  return { id: o.id, publishedAt: o.publishedAt, target: o.target && o.target.session, prevSession: o.target && o.target.prevSession, edition: o.edition,
           lean: o.headline.lean, score: o.headline.score, confidence: { label: c.label || 'UNMEASURED', p: c.p === undefined ? null : c.p, n: c.n === undefined ? null : c.n },
           edge: o.headline.edge, info: INFO };
}
const frame = (m) => JSON.stringify({ ...m, channel: CHANNEL });

/** a tiny publisher over latest.json: subscribe(fn) → off(); check() pushes an update when the id changed */
function makeFeed(dir, opts = {}) {
  const subs = new Set();
  let lastId = null, lastMtime = 0;
  const file = path.join(dir, 'latest.json');
  const latest = () => summaryOf(read(file));
  const check = () => {
    let m = 0; try { m = fs.statSync(file).mtimeMs; } catch (_) { return false; }
    if (m === lastMtime) return false;
    lastMtime = m;
    const s = latest(); if (!s || s.id === lastId) return false;
    const first = lastId === null; lastId = s.id;
    if (first && !opts.pushFirst) return false;                 // the state at start is sent in hello, not as an update
    const msg = { type: 'update', at: Date.now(), ...s };
    for (const fn of subs) { try { fn(msg); } catch (e) { noteCatch('ws-1', e); } }
    return true;
  };
  check();
  let timer = null;
  const start = (sec) => { if (timer) return; timer = setInterval(check, sec * 1000); if (timer.unref) timer.unref(); };
  const stop = () => { if (timer) clearInterval(timer); timer = null; };
  return { subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); }, latest, check, start, stop, subscribers: () => subs.size };
}

function wsConfig(cfg) {
  const w = cfg && cfg.ws;
  if (!w) throw new Error('config/outlook.json has no "ws" block');
  if (typeof w.path !== 'string' || !w.path.startsWith('/')) throw new Error('config ws.path must start with /');
  if (!(w.heartbeatSec > 0) || !(w.maxClients > 0)) throw new Error('config ws.heartbeatSec and ws.maxClients must be > 0');
  return { path: w.path, heartbeatSec: w.heartbeatSec, maxClients: w.maxClients, pollSec: w.pollSec > 0 ? w.pollSec : 15 };
}

/** attach(server, feed, { cfg, WebSocketServer }) → { attached, path, reason, clients(), close() } (news-diagram.mount pattern) */
function attach(server, feed, opts = {}) {
  const off = (reason) => ({ attached: false, path: null, reason, clients: () => 0, close: () => {} });
  if (!server || typeof server.on !== 'function') return off('no http server was passed — HTTP polling only');
  if (!feed || typeof feed.subscribe !== 'function') return off('no outlook feed');
  let c; try { c = wsConfig(opts.cfg); } catch (e) { return off(e.message); }
  let WSS = opts.WebSocketServer;
  if (!WSS) { try { WSS = require('ws').WebSocketServer; } catch (e) { return off(`ws package not loadable: ${e.message}`); } }
  let wss; try { wss = new WSS({ noServer: true, clientTracking: true }); } catch (e) { return off(`WebSocket server could not start: ${e.message}`); }
  const onUpgrade = (req, socket, head) => {
    let p; try { p = new URL(req.url, 'http://x').pathname; } catch (_) { p = null; }
    if (p !== c.path) {
      if (server.listenerCount('upgrade') === 1) { try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); } catch (e) { noteCatch('ws-2', e); } socket.destroy(); }
      return;
    }
    if (wss.clients.size >= c.maxClients) { try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); } catch (e) { noteCatch('ws-3', e); } socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };
  server.on('upgrade', onUpgrade);
  if (feed.start) feed.start(c.pollSec);
  wss.on('connection', (ws) => {
    const send = (m) => { if (ws.readyState === 1) { try { ws.send(frame(m)); } catch (e) { noteCatch('ws-4', e); } } };
    send({ type: 'hello', at: Date.now(), transport: 'ws', heartbeatSec: c.heartbeatSec, latest: feed.latest ? feed.latest() : null });
    const unsub = feed.subscribe(send);
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const hb = setInterval(() => { if (!alive) { try { ws.terminate(); } catch (e) { noteCatch('ws-5', e); } return; } alive = false; try { ws.ping(); } catch (e) { noteCatch('ws-6', e); } }, c.heartbeatSec * 1000);
    if (hb.unref) hb.unref();
    const done = () => { unsub(); clearInterval(hb); };
    ws.on('close', done); ws.on('error', done);
    ws.on('message', () => { /* server → client only */ });
  });
  return { attached: true, path: c.path, reason: null, clients: () => wss.clients.size,
           close: () => { server.removeListener('upgrade', onUpgrade); if (feed.stop) feed.stop(); for (const ws of wss.clients) { try { ws.terminate(); } catch (e) { noteCatch('ws-7', e); } } try { wss.close(); } catch (e) { noteCatch('ws-8', e); } } };
}

let _last = null;

function mount(app, deps = {}) {
  if (!app || typeof app.get !== 'function') return null;
  const dir = deps.dir || O.dirOf();
  const cfg = deps.cfg || O.loadConfig();
  const clock = deps.now || (() => Date.now());
  const feed = makeFeed(dir);
  const push = { ws: attach(deps.server, feed, { cfg, WebSocketServer: deps.WebSocketServer }) };
  _last = { feed, push, cfg, WebSocketServer: deps.WebSocketServer };
  const j = (res, body, code = 200) => { res.setHeader('Cache-Control', 'no-store'); res.status(code).json({ info: INFO, ...body }); };
  const latestFile = () => read(path.join(dir, 'latest.json'));
  const noFile = { ok: false, error: 'NO_FILE', note: 'no outlook has been published yet (jobs: Sun–Fri 20:00, Mon–Fri 06:30 and 08:45 via Task Scheduler) — not an empty market' };

  app.get('/api/outlook/latest', (_req, res) => {
    const o = latestFile(); if (!o) return j(res, noFile);
    if (o.ok === false) return j(res, o, 500);
    const ageMin = Math.round((clock() - Date.parse(o.publishedAt)) / 60e3);
    const stale = o.target && o.target.session < istDay(clock());
    j(res, { ...o, ageMin, stale, staleWhy: stale ? `its target session ${o.target.session} is in the past — no newer outlook was published` : null,
             push: { ws: { attached: push.ws.attached, path: push.ws.path, clients: push.ws.clients(), reason: push.ws.reason } } });
  });
  app.get('/api/outlook/history', (req, res) => {
    const days = req.query.days === undefined ? 10 : Number(req.query.days);
    if (!Number.isInteger(days) || days < 1 || days > 60) return j(res, { ok: false, error: 'days=1..60 (default 10)' }, 400);
    const from = new Date(clock() + 330 * 60e3 - days * 86400e3).toISOString().slice(0, 10);
    let files = []; try { files = fs.readdirSync(path.join(dir, 'published')).filter((f) => /^\d{4}-\d{2}-\d{2}_.+\.json$/.test(f) && f.slice(0, 10) >= from); } catch (e) { noteCatch('ws-9', e); }
    const rows = files.sort().reverse().map((f) => { const o = read(path.join(dir, 'published', f)); const s = summaryOf(o); return s ? { ...s, job: o.job, plain: o.headline.plain } : { id: f, error: 'UNREADABLE' }; });
    const acc = new Map(O.readAccuracy(dir).map((r) => [r.id, r.actual]));
    j(res, { ok: true, days, from, count: rows.length, rows: rows.map((r) => ({ ...r, actual: acc.get(r.id) || null })) });
  });
  app.get('/api/outlook/accuracy', (_req, res) => {
    try {
      /* T164: missedGrades[] from the bot's startup grade check; null = not checked in this process (never 0) */
      const g = O.lastGradeCheck();
      j(res, { ...O.accuracySummary(O.readAccuracy(dir)), missedGrades: g ? g.missedGrades : null, missedGradesCheckedAt: g ? g.checkedAt : null });
    } catch (e) { j(res, { ok: false, error: e.message }, 500); }
  });
  app.get('/api/outlook/indicators', (_req, res) => {
    const o = latestFile();
    const cache = O.INDICATORS.map((i) => {
      const c = O.readCache(dir, i.key);
      return { key: i.key, sym: i.sym, fetchedAt: c ? c.fetchedAt : null, bars: c && c.bars ? c.bars.length : 0, lastBar: c && c.bars && c.bars.length ? c.bars[c.bars.length - 1].d : null, lastError: c ? c.lastError || null : 'never fetched', source: O.SOURCE };
    });
    if (!o) return j(res, { ...noFile, cache });
    j(res, { ok: true, id: o.id, publishedAt: o.publishedAt, target: o.target, edition: o.edition, indicators: o.indicators, missing: o.missing, pointInTime: o.pointInTime, nifty: o.nifty, cache });
  });
  app.get('/api/outlook/sectors', (_req, res) => {
    const o = latestFile(); if (!o) return j(res, noFile);
    j(res, { ok: true, id: o.id, publishedAt: o.publishedAt, target: o.target, ...(o.sectors || { sectors: [], note: 'no sector data in this outlook' }) });
  });
  app.get('/api/outlook/model', (_req, res) => {
    const m = read(path.join(dir, 'measurement.json'));
    if (!m) return j(res, { ok: false, error: 'NO_FILE', note: 'not measured yet — node outlook.js --job=measure' });
    j(res, m);
  });
  console.log('[outlook] mounted: /api/outlook/latest, /history, /accuracy, /indicators, /sectors, /model — read-only, INFO ONLY');
  return feed;
}

/** attach the WebSocket channel after app.listen() returned the http server. Idempotent. */
function attachWs(server) {
  if (!_last) return { attached: false, reason: 'outlook is not mounted' };
  if (_last.push.ws.attached) return { attached: true, path: _last.push.ws.path, reason: 'already attached' };
  _last.push.ws = attach(server, _last.feed, { cfg: _last.cfg, WebSocketServer: _last.WebSocketServer });
  if (_last.push.ws.attached) console.log('[outlook] WebSocket channel at ' + _last.push.ws.path);
  else console.warn('[outlook] WebSocket not attached: ' + _last.push.ws.reason + ' (HTTP polling still works)');
  return { attached: _last.push.ws.attached, path: _last.push.ws.path, reason: _last.push.ws.reason };
}

module.exports = { mount, attachWs, ws: { attach, wsConfig, frame, CHANNEL }, makeFeed, summaryOf };
