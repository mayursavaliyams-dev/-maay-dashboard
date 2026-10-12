'use strict';
/**
 * paper-books.mount — GET /api/paper/books (T44; docs/242-PAPER-BOOKS.md). READ ONLY: reads the paper ledgers the
 * engines persist (paper-books.js), never writes, never calls a broker, never places or changes anything.
 * server.js calls mount(app) once, from ONE guarded block (lines in docs/242 §5).
 *
 *   GET /api/paper/books[?day=YYYY-MM-DD]
 *       day   the "today" / "week" of the answer (IST); default today. Totals are ALL-TIME over what each file holds.
 *       → { ok, day, mode:'paper', readOnly, brokerCalls:0, totals{status COMPLETE|PARTIAL, …}, books[], stateBooks[] }
 *       A book that cannot be read → its numbers null + reason, and totals.status 'PARTIAL' (never 0 for unknown).
 *
 * Answers are cached 3 s (a Home card polling every few seconds re-reads the files at most that often).
 * deps (all optional, tests): books (a paper-books instance), dataDir, now, ttlMs, gate (paper-gate instance → postLimits;
 *   T130 / docs/244), archiveDir (the frozen pre-limits snapshot → preLimits).
 */
const PB = require('./paper-books.js');

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function mount(app, deps = {}) {
  const P = deps.books || PB.create({ dataDir: deps.dataDir, now: deps.now, gate: deps.gate || null, archiveDir: deps.archiveDir });
  const now = deps.now || Date.now;
  const TTL = deps.ttlMs === undefined ? 3000 : deps.ttlMs;
  const cache = new Map();
  app.get('/api/paper/books', (req, res) => {
    try {
      const day = req.query.day ? String(req.query.day) : null;
      if (day && !DAY.test(day)) return res.status(400).json({ ok: false, error: 'bad day (YYYY-MM-DD)' });
      const key = day || '';
      const hit = cache.get(key), t = now();
      if (hit && t - hit.at < TTL) return res.json({ ...hit.body, cached: true });
      const body = P.books(day ? { day } : {});
      if (cache.size > 50) cache.clear();
      cache.set(key, { at: t, body });
      res.json(body);
    } catch (e) {
      console.error('[paper-books] /api/paper/books failed:', e.message);
      res.status(500).json({ ok: false, error: String(e.message).slice(0, 300), totals: { status: 'PARTIAL' } });
    }
  });
  return P;
}

module.exports = { mount };
