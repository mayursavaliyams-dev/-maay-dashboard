'use strict';
/* signal-ledger/mount.js — Scanner Scorecard routes (INFO_ONLY, 0 broker calls, read-only on every scanner's own files).
     GET /api/scorecard?day=YYYY-MM-DD&days=N   per scanner: n, first-time count, ✅/❌/➖ per horizon with %, last rows
     GET /api/scorecard/first-seen?day=          today's signals in time order with 🟢 first / 🔴 repeat marks
   Today is rebuilt at most every 2 min while asked (and by a 2-min timer 09:15–16:00); a past day is built once and kept in
   data/scorecard/<day>.json (rebuilt only when its file was written before that day's 16:00). */
const fs = require('fs');
const path = require('path');
const L = require('./ledger');
const S = require('./sources');

module.exports = function mount(app, deps = {}) {
  const ROOT = path.join(__dirname, '..');
  const dataDir = deps.dataDir || path.join(ROOT, 'data');
  const outDir = path.join(dataDir, 'scorecard');
  const cfgFile = path.join(ROOT, 'config', 'scanner-scorecard.json');
  const sw = require('../safe-write');
  const istDay = (t = Date.now()) => new Date(t + 330 * 60e3).toISOString().slice(0, 10);
  const mem = new Map();          // day → { at, out }
  let lastError = null;           // last background build failure (shown on /api/scorecard)

  function get(day) {
    const today = istDay();
    const cfg = L.loadCfg(cfgFile);
    const m = mem.get(day);
    if (m && (day !== today || Date.now() - m.at < 120e3)) return m.out;
    const f = path.join(outDir, `${day}.json`);
    if (day !== today) {
      const j = sw.readJsonSync(f, { fallback: null });
      if (j && j.builtAt && Date.parse(j.builtAt) >= Date.parse(`${day}T16:00:00+05:30`)) { mem.set(day, { at: Date.now(), out: j }); return j; }
    }
    const out = L.buildDay(dataDir, day, cfg);
    try { fs.mkdirSync(outDir, { recursive: true }); sw.writeJsonSync(f, out); } catch (e) { out.writeError = e.message; }
    mem.set(day, { at: Date.now(), out });
    if (mem.size > 40) mem.delete(mem.keys().next().value);
    return out;
  }

  app.get('/api/scorecard', (req, res) => {
    try {
      const days = Math.max(1, Math.min(60, Number(req.query.days) || 1));
      const all = S.heldDays(dataDir);
      const endDay = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : (all[all.length - 1] || istDay());
      /* trading days only: a day whose sources hold no signal (weekend, holiday) is skipped, so 'last 5 days' = 5 sessions */
      const built = [];
      for (const d of all.filter((x) => x <= endDay).reverse()) { const b = get(d); if (b.rows.length) built.unshift(b); if (built.length >= days) break; }
      const list = built.map((b) => b.day);
      const cfg = L.loadCfg(cfgFile);
      res.json({ ok: true, infoOnly: true, lastError, days: list, cfg: built[built.length - 1] ? built[built.length - 1].cfg : null,
        summary: L.mergeSummaries(built, cfg),
        recent: built.length ? built[built.length - 1].rows.slice(-200).reverse() : [] });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  app.get('/api/scorecard/first-seen', (req, res) => {
    try {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : istDay();
      const d = get(day);
      res.json({ ok: true, infoOnly: true, day, builtAt: d.builtAt, rows: d.rows.map((r) => ({ source: r.source, key: r.key, symbol: r.symbol, dir: r.dir, hm: r.hm,
        isFirst: r.isFirst, n: r.n, firstHM: r.firstHM, firstAnySource: r.firstAnySource, firstAnyHM: r.firstAnyHM, detail: r.detail, h: r.h })) });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  /* keep today warm during the session so the page answers fast */
  const tm = setInterval(() => {
    const hm = new Date(Date.now() + 330 * 60e3).toISOString().slice(11, 16);
    if (hm >= '09:15' && hm <= '16:00') { try { get(istDay()); } catch (e) { lastError = { at: new Date().toISOString(), error: e.message }; }   /* next tick retries */ }
  }, 120e3);
  if (tm.unref) tm.unref();
  return { get };
};
