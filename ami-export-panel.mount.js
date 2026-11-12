'use strict';
/**
 * ami-export-panel.mount.js — READ-ONLY routes for the AmiBroker EXPORT panel
 * (public/ami-export-panel.html).
 *
 * Serves what AmiBroker's OWN AFL writes into Documents\ami_export — the
 * LIVE_DASHBOARD signals.json + the per-stock 5-min CSVs — so the panel can show
 * "AmiBroker SE intra data" on :3000 without the browser reading the filesystem.
 *   GET /api/ami-export-panel/summary   → signals.json digest + folder freshness
 *   GET /api/ami-export-panel/candle?sym=RELIANCE&limit=400
 *                                       → that stock's 5-min OHLC bars + EMA 9/21/50/200
 *
 * Boot-safe: mounting must never stop the server from booting (same guarantee the
 * other *.mount.js files carry). Read-only, no Dhan calls, no order code, no writes.
 */
const D = require('./ami-export-panel.data.js');

function mount(app) {
  // GET /api/ami-export-panel/summary
  app.get('/api/ami-export-panel/summary', (req, res) => {
    try {
      const s = D.readSignals();
      res.json({
        ok: true,
        dir: D.exportDir(),
        csvCount: D.csvCount(),
        recentCsv: D.recentCsv(12),
        signals: s.found ? {
          found: true, updated: s.updated, build: s.build, chart: s.chart,
          listLen: s.listLen, skippedCount: Array.isArray(s.skipped) ? s.skipped.length : 0,
          rowCount: s.rowCount, dirCounts: s.dirCounts, stCounts: s.stCounts, tfCounts: s.tfCounts,
          mtimeMs: s.mtimeMs,
          ageDays: +((Date.now() - s.mtimeMs) / 86400000).toFixed(1),
          stale: ((Date.now() - s.mtimeMs) / 86400000) > 1   // >1 day old = not "today"
        } : { found: false },
      });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  // GET /api/ami-export-panel/signals  → the LIVE_DASHBOARD rows (the full list)
  app.get('/api/ami-export-panel/signals', (req, res) => {
    try {
      const s = D.readSignals();
      if (!s.found) return res.json({ ok: true, found: false, rows: [] });
      res.json({ ok: true, found: true, updated: s.updated, build: s.build, chart: s.chart,
                rowCount: s.rowCount, mtimeMs: s.mtimeMs,
                ageDays: +((Date.now() - s.mtimeMs) / 86400000).toFixed(1),
                rows: s.rows });
    } catch (e) { res.status(500).json({ ok: false, error: e.message, rows: [] }); }
  });

  // GET /api/ami-export-panel/candle?sym=RELIANCE&limit=400&ema=9,21,50,200
  app.get('/api/ami-export-panel/candle', (req, res) => {
    try {
      const c = D.readCandle(req.query.sym);
      if (!c.found) return res.status(404).json({ ok: false, error: 'no export file for ' + c.sym, sym: c.sym });
      const limit = Math.max(2, Math.min(2000, parseInt(req.query.limit || '400', 10) || 400));
      const em = {};
      (String(req.query.ema || '9,21,50,200').split(',').map((x) => parseInt(x, 10)).filter(Boolean))
        .forEach((p) => { em[p] = D.ema(c.bars.map((b) => b[4]), p).map((v) => v == null ? null : +v.toFixed(3)); });
      const bars = c.bars.slice(-limit).map((b) => ({ t: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: b[5] }));
      res.json({
        ok: true, sym: c.sym, tf: c.tf, mtimeMs: c.mtimeMs,
        ageDays: +((Date.now() - c.mtimeMs) / 86400000).toFixed(1),
        meta: c.meta, em, bars,
        note: 'AmiBroker export (5-min) — read-only, shown as-of its file date'
      });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
}

module.exports = { mount, data: D };
