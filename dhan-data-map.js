'use strict';
/**
 * dhan-data-map.js — read-only status for the "Dhan Data" page (owner 28-11-2026: "ધનમાંથી જેટલી વસ્તુ આવે તેની
 * એક tab, અને ડેટા ક્યાં જાય છે તેનો system map").
 *
 *   GET /api/dhan-data/lanes  → the in-process Dhan request lanes (dhan-rate.js stats(): quote / chain / data):
 *                               calls, waits, refusals, and the top callers of each lane since boot.
 * Everything else the page shows comes from routes and snapshots that already exist. 0 Dhan calls, no write.
 */
function mount(app) {
  app.get('/api/dhan-data/lanes', (_req, res) => {
    let lanes = {};
    try { lanes = require('./dhan-rate').stats() || {}; }
    catch (e) { return res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
    res.json({ ok: true, at: new Date().toISOString(), lanes });
  });
}
module.exports = { mount };
