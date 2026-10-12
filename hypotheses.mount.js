'use strict';
/**
 * hypotheses.mount — LOG-ONLY routes over hypotheses.js (docs/249-HYPOTHESES-LOG.md) + the logger timer.
 *
 * server.js line (coordinator, beside the other mount blocks):
 *   try { require('./hypotheses.mount.js').mount(app); console.log('[hypotheses] mounted — /api/hypotheses/status, /api/hypotheses/day (LOG-ONLY)'); } catch (e) { console.error('[hypotheses] mount failed:', e.message); }
 *
 * Routes (every answer carries info: 'LOG_ONLY'; nothing is computed with randomness here — the shuffles run in
 * the 15:45 job tools/hypotheses-daily.js):
 *   GET /api/hypotheses/status            per hypothesis: verdict PASS / FAIL / COLLECTING with n moves, clusters,
 *                                         recall vs random p95, precision vs base, lift CI (from eval-latest.json)
 *                                         + today's row counts, NSE request count, H4 timings
 *   GET /api/hypotheses/day?day=YYYY-MM-DD that day's rows (predictions + outcomes)
 *
 * The logger (20 s timer, unref) writes data/hypotheses/<day>.jsonl. HYPOTHESES_LOGGER=off keeps the routes and
 * stops the timer. No alert, inbox, notify or order dependency is passed or required.
 */
const H = require('./hypotheses.js');

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
let _logger = null;

function mount(app, opts = {}) {
  const dir = opts.dir;
  if (!_logger && process.env.HYPOTHESES_LOGGER !== 'off' && opts.logger !== false) {
    _logger = H.createLogger({ dir, fetch: opts.fetch });
    _logger.start(opts.everyMs || 20000);
  }
  app.get('/api/hypotheses/status', (_req, res) => {
    try { res.json(H.status({ dir, logger: _logger })); }
    catch (e) { res.status(500).json({ ok: false, info: H.INFO, error: e.message }); }
  });
  app.get('/api/hypotheses/day', (req, res) => {
    const day = String((req.query && req.query.day) || H.istDay(Date.now()));
    if (!DAY_RE.test(day)) return res.status(400).json({ ok: false, info: H.INFO, error: 'day=YYYY-MM-DD' });
    try { const rows = H.readDay(day, dir); res.json({ ok: true, info: H.INFO, day, n: rows.length, rows }); }
    catch (e) { res.status(500).json({ ok: false, info: H.INFO, error: e.message }); }
  });
  return _logger;
}

module.exports = { mount, logger: () => _logger };
