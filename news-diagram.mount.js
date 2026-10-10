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
 * the running bot, used for GET /api/news-panel/sources), noTimer, and anything news-diagram.create accepts.
 */
const ND = require('./news-diagram.js');

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function mount(app, deps = {}) {
  const health = deps.health || (deps.fetch ? async () => { const j = await deps.fetch('/api/news-panel/sources'); return j && j.ok && Array.isArray(j.sources) ? j.sources : null; } : null);
  const E = deps.engine || ND.create({ ...deps, health });
  const fail = (res, e, code = 500) => res.status(code).json({ ok: false, error: String((e && e.message) || e).slice(0, 300) });
  const dayOf = (req) => { const d = String(req.params.day || ''); return DAY.test(d) ? d : null; };

  app.get('/api/news-diagram/status', (_req, res) => { try { res.setHeader('Cache-Control', 'no-store'); res.json(E.status()); } catch (e) { fail(res, e); } });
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

module.exports = { mount };
