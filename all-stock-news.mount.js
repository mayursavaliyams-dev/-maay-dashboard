'use strict';
const News = require('./all-stock-news');

function mount(app, deps = {}) {
  if (!app || typeof app.get !== 'function') throw new Error('Express app with get() is required');
  if (typeof deps.getItems !== 'function' || typeof deps.getSymbols !== 'function') throw new Error('getItems and getSymbols are required');
  app.get('/api/all-stock-news', (req, res) => {
    try {
      const now = typeof deps.now === 'function' ? Number(deps.now()) : Date.now();
      if (!Number.isFinite(now)) throw new Error('Invalid clock');
      const hours = Math.max(1, Math.min(168, Number(req.query.hours) || 168));
      const category = String(req.query.category || 'ALL').toUpperCase();
      const spread = String(req.query.spread || 'ALL').toUpperCase();
      const symbol = String(req.query.symbol || '').trim().toUpperCase();
      const categories = Object.values(News.CATEGORY);
      if (!categories.includes(category)) return res.status(400).json({ ok: false, error: 'Unknown category' });
      if (!['ALL', 'LOW_SPREAD', 'MULTI_SOURCE', 'SINGLE_SOURCE'].includes(spread)) return res.status(400).json({ ok: false, error: 'Unknown spread filter' });
      res.setHeader('Cache-Control', 'no-store');
      const universe = typeof deps.getUniverse === 'function' ? deps.getUniverse() : null;
      if (typeof deps.getUniverse === 'function' && (!universe || universe.ok !== true || !Array.isArray(universe.symbols))) {
        return res.status(503).json({ ok: false, code: 'UNIVERSE_UNAVAILABLE', error: 'Current dated F&O stock membership is unavailable', universe });
      }
      const symbols = [...new Set((universe ? universe.symbols : deps.getSymbols() || []).map((x) => String(x).toUpperCase()))].sort();
      if (symbol && !symbols.includes(symbol)) return res.status(400).json({ ok: false, error: 'Symbol is not in the current F&O stock universe' });
      const payload = deps.getItems({ hours, now }) || {};
      const items = Array.isArray(payload) ? payload : payload.items || [];
      const out = News.build(items, { symbols, now, hours, category, spread, symbol });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, at: new Date(now).toISOString(), ...out, symbols, universe, coverage: Array.isArray(payload) ? null : payload.coverage || null,
        rules: {
          universe: 'NSE F&O stocks only; indices and index options are excluded.',
          lowSpread: 'LOW_SPREAD means a material item was seen at only one independent source by these collectors. It does not prove suppression, accuracy or price direction.',
          claims: 'Media allegations, official disclosures, orders, appeals, corrections and closed matters remain separately labelled.',
          direction: 'This page gives no CALL/PUT, buy/sell or price-direction instruction.',
        } });
    } catch (e) { res.status(500).json({ ok: false, error: String(e && e.message || e).slice(0, 300) }); }
  });
}
module.exports = { mount };
