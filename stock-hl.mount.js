'use strict';
/**
 * stock-hl.mount — the HTTP surface of stock-hl.js (docs/217-STOCK-HIGH-LOW.md). server.js calls
 * mount(app, deps) once, from ONE guarded block after the iv-oi-ema mount (the lines are written in
 * docs/217 §8 before they were added). Nothing else in server.js changes.
 *
 *   GET /api/stock-hl?day=YYYY-MM-DD&sym=&side=CE|PE&atm=0..3&minX=&near=&minLow=&view=stocks|contracts
 *       per stock summary rows + per contract rows for one recorded day (default: the latest recorded day)
 *   GET /api/stock-hl/days     the recorded days, newest first
 *
 * READ ONLY. No broker call, no order code, writes nothing. Answers are cached 30 s per query (today's
 * file is re-read incrementally at most that often; a past day's file never changes).
 *
 * deps (all optional): engine (a StockHL — tests), minDir, holidayFile, now, ttlMs.
 */
const { StockHL } = require('./stock-hl.js');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SYM = /^[A-Z0-9&_-]{0,30}$/;

function num(v, lo, hi) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(lo, Math.min(hi, n));
}

function mount(app, deps = {}) {
  const E = deps.engine || new StockHL(deps);
  const now = deps.now || Date.now;
  const TTL = deps.ttlMs || 30e3;
  const cache = new Map();                                    // query → { at, body }
  const fail = (res, e, code = 500) => res.status(code).json({ ok: false, error: String((e && e.message) || e).slice(0, 300) });

  app.get('/api/stock-hl/days', (req, res) => {
    try { res.json({ ok: true, days: E.days() }); } catch (e) { fail(res, e); }
  });

  app.get('/api/stock-hl', (req, res) => {
    try {
      const days = E.days();
      let day = String(req.query.day || '');
      if (day && !DAY.test(day)) return fail(res, 'bad day (YYYY-MM-DD)', 400);
      if (!day) day = days[0];
      if (!day) return res.json({ ok: false, error: 'Blast Watch has not recorded any day yet', days: [] });
      const sym = String(req.query.sym || '').trim().toUpperCase();
      if (!SYM.test(sym)) return fail(res, 'bad symbol', 400);
      const side = String(req.query.side || '').toUpperCase();
      const atmQ = String(req.query.atm == null ? '' : req.query.atm).toLowerCase();
      const opts = {
        sym,
        side: side === 'CE' || side === 'PE' ? side : null,
        atm: atmQ === '' || atmQ === 'all' ? null : num(atmQ, 0, 10),
        minX: num(req.query.minX, 0, 1000),
        near: num(req.query.near, 0, 10000),
        minLow: num(req.query.minLow, 0, 1e6),
      };
      /* view=stocks drops the per-contract rows (and view=contracts the per-stock rows) — the page asks
         only for the table it shows; the counts are always the whole day's */
      const view = ['stocks', 'contracts'].includes(String(req.query.view)) ? String(req.query.view) : 'both';
      const key = JSON.stringify([day, opts, view]);
      const hit = cache.get(key);
      if (hit && now() - hit.at < TTL) return res.json({ ...hit.body, cached: true });
      const body = E.build(day, opts);
      if (view === 'stocks') delete body.contracts;
      if (view === 'contracts') delete body.stocks;
      body.view = view;
      body.days = days;
      body.servedAt = now();
      if (cache.size > 200) cache.clear();
      cache.set(key, { at: now(), body });
      res.json(body);
    } catch (e) { fail(res, e); }
  });
  return E;
}

module.exports = { mount };
