'use strict';
/**
 * buzz-lane.mount — the HTTP surface of buzz-lane.js (docs/221-EARLY-BUZZ-LANE.md). server.js calls
 * mount(app, deps) once, from ONE guarded block right after the news-diagram mount block (the lines are
 * written in docs/221 §9 before they were added). Nothing else in server.js changes.
 *
 *   GET  /api/buzz/view?state=&symbol=&minStrength=&source=&hours=   items (UNVERIFIED until CONFIRMED),
 *        counts (the header chip), source reliability, per-source status and the n/a list, recent Unmapped posts
 *   GET  /api/buzz/item/:id      one item: every post (snippet ≤ 200 chars, author / outlet, time, link) + timeline
 *   GET  /api/buzz/status        per-source state, cadence, back-off, last error
 *   POST /api/buzz/reliability   { key, muted: true | false } — mute / re-enable a source (this PC or the same Wi-Fi)
 *
 * READ ONLY towards the market: no broker call, no order code. Writes only under data/buzz/.
 * deps (all optional): engine (tests), fetch (server's _stFetch: in-process GET for candles and NSE OI),
 * isLocalNet, noTimer, and anything buzz-lane.create accepts.
 */
const BL = require('./buzz-lane.js');

function mount(app, deps = {}) {
  const E = deps.engine || BL.create({ ...deps, local: deps.local || deps.fetch || null, fetch: deps.httpGet || undefined });
  const fail = (res, e, code = 500) => res.status(code).json({ ok: false, error: String((e && e.message) || e).slice(0, 300) });
  const local = deps.isLocalNet || deps.isLoopback || ((req) => { const ip = String(req.ip || req.socket && req.socket.remoteAddress || ''); return /^(::1|127\.|::ffff:127\.|10\.|192\.168\.|::ffff:10\.|::ffff:192\.168\.)/.test(ip); });

  app.get('/api/buzz/view', (req, res) => { try { res.setHeader('Cache-Control', 'no-store'); res.json(E.view(req.query || {})); } catch (e) { fail(res, e); } });
  app.get('/api/buzz/item/:id', (req, res) => { try { const id = String(req.params.id || ''); if (!/^[\w.&-]{1,120}$/.test(id)) return fail(res, 'bad id', 400); const r = E.item(id); res.status(r.ok ? 200 : 404).json(r); } catch (e) { fail(res, e); } });
  app.get('/api/buzz/status', (_req, res) => { try { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, sources: E.sourcesView(), counts: E.counts(), ticks: E.S.ticks, lastTickAt: E.S.lastTickAt, lastError: E.S.lastError }); } catch (e) { fail(res, e); } });
  app.post('/api/buzz/reliability', (req, res) => {
    if (!local(req)) return fail(res, 'only from this PC or a phone on the same Wi-Fi', 403);
    const go = (b) => { try { const r = E.setMute(String(b.key || ''), b.muted === true); res.status(r.ok ? 200 : 400).json(r); } catch (e) { fail(res, e); } };
    if (req.body && typeof req.body === 'object' && Object.keys(req.body).length) return go(req.body);
    let raw = ''; req.on('data', (c) => { raw += c; if (raw.length > 4000) req.destroy(); }); req.on('end', () => { let b = {}; try { b = JSON.parse(raw || '{}'); } catch (_) {} go(b); });
  });

  if (!deps.noTimer) {
    const go = () => { E.tick().catch(() => {}); };
    const t1 = setTimeout(go, 45e3); if (t1.unref) t1.unref();
    const t2 = setInterval(go, Math.max(10, E.cfg.polling.tickSec || 30) * 1000); if (t2.unref) t2.unref();
  }
  return E;
}

module.exports = { mount };
