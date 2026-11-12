'use strict';
// Owner-controlled, reversible detach. Read at boot; no HTTP route can re-enable it.
const fs = require('fs');
const path = require('path');
function load(file = path.join(__dirname, 'config', 'ami-integration.json')) {
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { enabled: cfg.enabled === true, reason: String(cfg.reason || 'Owner temporary removal'), since: cfg.since || null };
  } catch (_) { return { enabled: false, reason: 'Integration config missing or unreadable', since: null }; }
}
const state = load();
function status() {
  return { ok: true, ...state, status: state.enabled ? 'ENABLED' : 'TEMPORARILY_DISABLED', historyPreserved: true };
}
function blockedPath(p) {
  try { p = decodeURIComponent(p).toLowerCase().replace(/\/+$/, ''); } catch (_) { return false; }
  return /^\/api\/(?:amibroker|ami-(?:signals|feed|export(?:-panel)?))(?:\/|$)/.test(p)
    || /^\/(?:ami-[a-z-]+)\.html$/.test(p);
}
function gate(req, res, next) {
  if (state.enabled || !blockedPath(req.path)) return next();
  res.setHeader('Cache-Control', 'no-store');
  if (/\.html$/i.test(req.path)) return res.status(200).type('html').send('<!doctype html><meta charset="utf-8"><title>AmiBroker paused</title><main><h1>AmiBroker અસ્થાયી રીતે બંધ છે</h1><p>તમારી સૂચના પ્રમાણે botમાંથી અલગ કર્યું છે. જૂનો data સાચવેલો છે.</p><a href="/dashboard.html">મુખ્ય dashboard</a></main>');
  return res.status(503).json({ ...status(), ok: false, error: 'AMIBROKER_TEMPORARILY_DISABLED', rows: [], signals: [] });
}
function mount(app) {
  app.get('/api/integrations/amibroker', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(status()); });
  app.use(gate);
}
module.exports = { ...state, load, status, blockedPath, gate, mount };
