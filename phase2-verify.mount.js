'use strict';
/**
 * phase2-verify.mount — T128 (for S2 T145). READ ONLY: serves the Phase 2 data-check reports that
 * tools/phase2-verify-day.js writes to reports/phase2-verify-<day>[-<kind>].json. Never runs the check, never calls
 * Dhan, never writes. server.js calls mount(app) once, from ONE guarded block.
 *
 *   GET /api/phase2/verify?day=YYYY-MM-DD[&rows=1]
 *       → { ok, info:'INFO_ONLY', day, days[], reports[{kind, file, tool, verdict, bars, dhanCalls, legs, bar, summary,
 *           fileAt, …}], why }
 *       no ?day → the newest day that has a report. A day with no report → reports [] + why (never a made-up PASS).
 *       `rows` (per-leg detail, can be large) only with ?rows=1.
 *   A bad day string → 400 (the day becomes part of a file name).
 * deps (optional, tests): dir (the reports directory).
 */
const fs = require('fs');
const path = require('path');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const FILE = /^phase2-verify-(\d{4}-\d{2}-\d{2})(?:-([a-z0-9-]+))?\.json$/;

function listReports(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const out = [];
  for (const n of names) { const m = FILE.exec(n); if (m) out.push({ file: n, day: m[1], kind: m[2] || 'all' }); }
  return out.sort((a, b) => (a.day === b.day ? a.kind.localeCompare(b.kind) : a.day < b.day ? 1 : -1));
}

function readReport(dir, f, withRows) {
  const full = path.join(dir, f.file);
  let j, txt;
  try { txt = fs.readFileSync(full, 'utf8'); j = JSON.parse(txt); } catch (e) { return { kind: f.kind, file: `reports/${f.file}`, verdict: null, error: `unreadable: ${e.message}` }; }
  // validated: a report is a plain object; anything else is named, never served as a verdict
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { kind: f.kind, file: `reports/${f.file}`, verdict: null, error: 'unreadable: not a report object' };
  // kind + file come from the report's own name; a report's `file` (its data path) is served as source
  const { rows, file: source, kind: _kind, ...head } = j;
  const out = { ...head, kind: f.kind, file: `reports/${f.file}`, source: source ?? null, verdict: head.verdict ?? null, fileAt: fs.statSync(full).mtime.toISOString() };
  if (withRows) out.rows = rows ?? null; else if (Array.isArray(rows)) out.rowsCount = rows.length;
  return out;
}

function mount(app, deps = {}) {
  const dir = deps.dir || path.join(__dirname, 'reports');
  app.get('/api/phase2/verify', (req, res) => {
    const q = req.query || {};
    if (q.day !== undefined && !DAY.test(String(q.day))) return res.status(400).json({ ok: false, error: 'day must be YYYY-MM-DD' });
    let all;
    try { all = listReports(dir); } catch (e) { return res.status(500).json({ ok: false, error: `reports directory unreadable: ${e.message}` }); }
    const days = [...new Set(all.map((x) => x.day))];
    const day = q.day ? String(q.day) : days[0] || null;
    const mine = all.filter((x) => x.day === day);
    const reports = mine.map((f) => readReport(dir, f, String(q.rows) === '1'));
    res.json({ ok: true, info: 'INFO_ONLY', day, days, reports,
      why: !day ? 'no Phase 2 verify report exists yet (tools/phase2-verify-day.js writes them)' : !reports.length ? `no Phase 2 verify report for ${day}` : null });
  });
}

module.exports = { mount, listReports };
