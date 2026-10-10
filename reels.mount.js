'use strict';
/**
 * reels.mount — the HTTP surface of reels.js (docs/225-REEL-SCRIPTS.md). server.js calls mount(app) once, from
 * ONE guarded block (the lines are written in docs/225 §9 before they are added). Nothing else in server.js changes.
 *
 *   GET /api/reels/types
 *       the script types, the honest facts, the languages, the sources and the banned-phrase list
 *   GET /api/reels/script?type=day-recap|honest-fact|stock-spotlight|results-tomorrow&day=YYYY-MM-DD&sym=&fact=&lang=gu|en|both
 *       one TEXT script: scenes [{ id, t, dur, onScreenText, voiceover, dataRef }], omitted[], disclaimer
 *
 * READ ONLY. No broker call, no order code, no external call, no rendering, writes nothing. Answers are cached
 * 30 s per query (the board-meetings calendar is parsed once per file change).
 *
 * deps (all optional): engine (a Reels — tests), ttlMs, and any Reels constructor dep.
 */
const { Reels } = require('./reels.js');

function mount(app, deps = {}) {
  const R = deps.engine || new Reels(deps);
  const TTL = deps.ttlMs === undefined ? 30e3 : deps.ttlMs;
  const cache = new Map();                                   // query key → { at, body }
  const fail = (res, e, code = 500) => res.status(code).json({ ok: false, error: String((e && e.message) || e).slice(0, 300) });
  const BAD = /^(unknown type|lang must be|bad day|bad symbol|stock-spotlight needs)/;

  app.get('/api/reels/types', (_req, res) => {
    try { res.json(R.types()); } catch (e) { fail(res, e); }
  });

  app.get('/api/reels/script', (req, res) => {
    try {
      const q = {};
      for (const k of ['type', 'day', 'sym', 'fact', 'lang']) if (req.query[k] !== undefined) q[k] = String(req.query[k]).slice(0, 40);
      const key = JSON.stringify(q);
      const c = cache.get(key);
      if (c && TTL > 0 && Date.now() - c.at < TTL) return res.json(c.body);
      const body = R.script(q);
      if (!body.ok && BAD.test(String(body.error))) return res.status(400).json(body);
      if (cache.size > 200) cache.clear();
      cache.set(key, { at: Date.now(), body });
      res.json(body);
    } catch (e) { fail(res, e); }
  });
}

module.exports = { mount };
