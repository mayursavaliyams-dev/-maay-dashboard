'use strict';
/**
 * results-watch.mount — READ-ONLY routes over the files the results-watch jobs write
 * (docs/224). No route fetches anything, runs a job, or writes a file; the jobs run from
 * Windows Task Scheduler (tools/results-watch-install.ps1), not inside the bot.
 *
 * NOT MOUNTED YET. server.js is not edited by this step. To mount, S1 adds ONE line to
 * server.js next to the other mounts (after `app` exists, e.g. beside `_src.mount(app)`):
 *
 *     try { require('./results-watch.mount')(app); } catch (e) { console.log('[results-watch] mount failed: ' + e.message); }
 *
 * Routes
 *   GET /api/results-watch                     newest watch + preopen + eod of a day (default: today IST, else newest)
 *   GET /api/results-watch/day?day=YYYY-MM-DD&kind=watch|preopen|eod
 *   GET /api/results-watch/reactions           next-session reaction book
 *   GET /api/results-watch/days                which days have files
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');

const dirOf = () => dataDir('results-watch', 'RESULTS_WATCH_DIR');
const istDay = () => new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
/* safe-write's validated reader: missing -> null; corrupt -> said so, never shown as "no file" */
const read = (f) => {
  try { return require('./safe-write').readJsonSync(f, { fallback: null }); }
  catch (e) { return { ok: false, error: 'CORRUPT', detail: e.message }; }
};
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = new Set(['watch', 'preopen', 'eod']);

function days(dir = dirOf()) {
  let files = [];
  try { files = fs.readdirSync(dir); } catch (e) { return []; }
  const set = new Set();
  for (const f of files) { const m = /^(\d{4}-\d{2}-\d{2})-(watch|preopen|eod)\.json$/.exec(f); if (m) set.add(m[1]); }
  return [...set].sort();
}

function mount(app, { dir = null } = {}) {
  if (!app || typeof app.get !== 'function') return;
  const D = () => dir || dirOf();
  app.get('/api/results-watch/days', (_req, res) => res.json({ ok: true, days: days(D()) }));
  app.get('/api/results-watch/day', (req, res) => {
    const day = String(req.query.day || istDay());
    const kind = String(req.query.kind || 'watch');
    if (!DAY_RE.test(day) || !KINDS.has(kind)) return res.status(400).json({ ok: false, error: 'day=YYYY-MM-DD and kind=watch|preopen|eod' });
    const j = read(path.join(D(), `${day}-${kind}.json`));
    if (!j) return res.json({ ok: false, day, kind, error: 'NO_FILE', note: 'the job has not written this day (disabled, skipped for a holiday, or not run yet) — not an empty day' });
    res.json({ ok: true, day, kind, data: j });
  });
  app.get('/api/results-watch/reactions', (_req, res) => {
    const j = read(path.join(D(), 'reactions.json'));
    res.json(j ? { ok: true, ...j } : { ok: false, error: 'NO_FILE', note: 'no EVENTS-EOD run has written the reaction book yet' });
  });
  app.get('/api/results-watch', (req, res) => {
    const all = days(D());
    const want = String(req.query.day || istDay());
    const day = all.includes(want) ? want : all[all.length - 1] || null;
    if (!day) return res.json({ ok: false, error: 'NO_FILES', note: 'no results-watch job has run yet (tasks are disabled until Mon 2026-10-12 07:55 IST)' });
    const out = { ok: true, day, requested: want, paperOnly: true };
    for (const k of KINDS) out[k] = read(path.join(D(), `${day}-${k}.json`));
    res.json(out);
  });
  console.log('[results-watch] mounted: /api/results-watch (+/day, /reactions, /days) — read-only');
}

module.exports = mount;
module.exports.mount = mount;
module.exports.days = days;
