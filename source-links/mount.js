'use strict';
/**
 * source-links/mount.js — READ-ONLY routes, mounted ONLY when env SOURCE_LINKS_UI=1 (default OFF).
 *   GET /api/source-links/status    counts (attempts / unique / reachable / reviewed / usable / blocked / pending)
 *   GET /api/source-links/analysed  validated Claude notes (facts with verbatim quotes, our own links)
 * No POST, no fetch trigger, no AI trigger, no order path. Data comes from data/source-links/ written by the CLI.
 */
const path = require('path');
const Runner = require('./runner');

module.exports = function mount(app, opts = {}) {
  const r = Runner.create({ dir: opts.dir, foList: () => Runner.loadFoList(opts.root || path.join(__dirname, '..')) });
  app.get('/api/source-links/status', (_req, res) => {
    const reg = r.registry();
    if (!reg) return res.json({ ok: false, error: 'NO_REGISTRY', note: 'run: node tools/source-links.js import <file>' });
    res.json({ ok: true, sourceFile: reg.sourceFile, importedAt: reg.importedAt, parse: reg.counts, live: r.counts(reg), readOnly: true });
  });
  app.get('/api/source-links/analysed', (req, res) => {
    const reg = r.registry(); if (!reg) return res.json({ ok: false, error: 'NO_REGISTRY', items: [] });
    const sym = String(req.query.symbol || '').toUpperCase();
    const items = reg.rows.filter((x) => x.analysis && x.analysis.status === 'VALIDATED' && x.analysis.usable && (!sym || x.analysis.symbol === sym))
      .map((x) => ({ ...x.analysis, status: x.status, lastCheckedAt: x.lastCheckedAt })).slice(0, 500);
    res.json({ ok: true, count: items.length, items, rule: 'research notes only — facts carry verbatim quotes from the retrieved page; no direction, probability or trade instruction' });
  });
  return r;
};
