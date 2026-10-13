'use strict';
/**
 * risk-module.mount — T129 (S2 request MAILBOX 2026-10-12 11:22, for S2 T106). READ ONLY: mounts the Phase 6
 * account-risk view (risk-module.js) so the limits are visible. Enforces nothing, never records, never writes,
 * never calls a broker. The ENFORCED paper limits (scope 'paper', owner A17) stay on GET /api/paper/gate.
 * server.js calls mount(app) once, from ONE guarded block.
 *
 *   GET /api/risk-module/status?scope=account|own
 *       → risk-module status({scope}) verbatim (ok, day, scope, enforced, mode, asOf, rules{…}, anyWouldBlock,
 *         unreadable, perSource, checksToday, lastDecision, config) + readOnly:true
 *       An unreadable ledger is named in `unreadable` and makes anyWouldBlock true (never a silent 0).
 *   GET /api/risk-module/can-enter?underlying=U&scope=own|account
 *       → canEnter({underlying:U}, {scope, record:false}) {allow, reasons[], underlying, day, scope, enforced, asOf}
 *       A GET never records a decision (record:false) — the own counters on disk are not touched.
 *   scope=paper on either route → 400 with use:'/api/paper/gate' (that view belongs to the paper gate's instance).
 *
 * Status answers are cached 3 s per scope (a panel polling every few seconds re-reads the ledgers at most that often).
 * deps (all optional, tests): rm (a risk-module instance), dataDir, ownDir, config, now, ttlMs.
 */
const RM = require('./risk-module.js');

const SCOPES = new Set(['account', 'own']);
const UNDERLYING = /^[A-Z0-9&_-]{1,30}$/;

function badScope(res, scope) {
  if (scope === 'paper') return res.status(400).json({ ok: false, error: 'scope paper is the enforced paper gate', use: '/api/paper/gate' });
  return res.status(400).json({ ok: false, error: `bad scope "${String(scope).slice(0, 20)}" (account | own)` });
}

function mount(app, deps = {}) {
  const R = deps.rm || RM.create({ dataDir: deps.dataDir, ownDir: deps.ownDir, config: deps.config, now: deps.now });
  const now = deps.now || Date.now;
  const TTL = deps.ttlMs === undefined ? 3000 : deps.ttlMs;
  const cache = new Map();

  app.get('/api/risk-module/status', (req, res) => {
    const scope = req.query.scope ? String(req.query.scope) : 'account';
    if (!SCOPES.has(scope)) return badScope(res, scope);
    try {
      const hit = cache.get(scope), t = now();
      if (hit && t - hit.at < TTL) return res.json({ ...hit.body, cached: true });
      const body = { ...R.status({ scope }), readOnly: true };
      cache.set(scope, { at: t, body });
      res.json(body);
    } catch (e) {
      console.error('[risk-module] /api/risk-module/status failed:', e.message);
      res.status(500).json({ ok: false, scope, error: String(e.message).slice(0, 300), anyWouldBlock: true, readOnly: true });
    }
  });

  app.get('/api/risk-module/can-enter', (req, res) => {
    const scope = req.query.scope ? String(req.query.scope) : 'own';
    if (!SCOPES.has(scope)) return badScope(res, scope);
    const u = String(req.query.underlying || '').trim().toUpperCase();
    if (!UNDERLYING.test(u)) return res.status(400).json({ ok: false, error: 'underlying required (e.g. NIFTY, RELIANCE)' });
    try {
      res.json({ ok: true, ...R.canEnter({ underlying: u }, { scope, record: false }), recorded: false, readOnly: true });
    } catch (e) {
      console.error('[risk-module] /api/risk-module/can-enter failed:', e.message);
      res.status(500).json({ ok: false, allow: false, reasons: [`check failed: ${String(e.message).slice(0, 200)}`], underlying: u, scope, recorded: false, readOnly: true });
    }
  });
  return R;
}

module.exports = { mount };
