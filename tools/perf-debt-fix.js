'use strict';
/**
 * tools/perf-debt-fix.js — perf-debt batch 2026-10-15: converts the 14 unvalidated JSON.parse(readFileSync)
 * sites that test/perf-budget counts into safe-write reads (96 → 82). Each site was checked by hand first:
 *   · every reader already treated a corrupt / absent file as "no data" (falsy filter, catch, || []);
 *   · safe-write's readJsonSync additionally retries a <file>.bak before giving up.
 * The sites sit in functions whose bodies catch errors already (or where a throw is caught by the caller),
 * so switching to readJsonSync changes NO control flow: absent → the same skip, corrupt → the same path
 * (readJsonSync throws with a .bak note only when no fallback exists and no .bak; every site below passes
 * fallback:null, so it never throws). No write path is touched. public/js is out of scope.
 *
 *   node tools/perf-debt-fix.js            apply (idempotent — already-fixed sites are skipped, reported)
 *   node tools/perf-debt-fix.js --check    list the sites, change nothing
 *
 * After applying: node tools/perf-debt-check.js perf-budget repo-integrity ema-scanner
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const check = process.argv.includes('--check');

/* [relPath, oldLine, newLine] — the replace is per whole line (exact match, first occurrence) */
const PLAN = [
  // ── server.js (9) ──
  ['server.js',
   "        try { const j = JSON.parse(fs2.readFileSync(path2.join(_optCandDir, f), 'utf8')); if (j.series && j.series[key]) push(j.series[key]); } catch (_) {}",
   "        try { const j = require('./safe-write').readJsonSync(path2.join(_optCandDir, f), { fallback: null }); if (j && j.series && j.series[key]) push(j.series[key]); } catch (_) {}"],
  ['server.js',
   "    const s = JSON.parse(_persistFs.readFileSync(_persistPath, 'utf8'));",
   "    const s = require('./safe-write').readJsonSync(_persistPath, { fallback: null });"],
  ['server.js',
   "      const data = JSON.parse(fs.readFileSync(CONFIG_OVERRIDE_PATH, 'utf8'));",
   "      const data = require('./safe-write').readJsonSync(CONFIG_OVERRIDE_PATH, { fallback: null });"],
  ['server.js',
   "      try { existing = JSON.parse(fs.readFileSync(CONFIG_OVERRIDE_PATH, 'utf8')); } catch(_) {}",
   "      try { existing = require('./safe-write').readJsonSync(CONFIG_OVERRIDE_PATH, { fallback: null }) || {}; } catch(_) {}"],
  ['server.js',
   "    const trades = JSON.parse(_btFs.readFileSync(_btResultFile, 'utf8')) || [];",
   "    const trades = require('./safe-write').readJsonSync(_btResultFile, { fallback: null }) || [];"],
  ['server.js',
   "    const data = JSON.parse(_btFs.readFileSync(_btStratFile, 'utf8')) || {};",
   "    const data = require('./safe-write').readJsonSync(_btStratFile, { fallback: null }) || {};"],
  ['server.js',
   "try { signalPaperEngine.load(JSON.parse(_sigFs.readFileSync(_SIG_PAPER_PATH, 'utf8'))); } catch (_) {}",
   "try { signalPaperEngine.load(require('./safe-write').readJsonSync(_SIG_PAPER_PATH, { fallback: null })); } catch (_) {}"],
  ['server.js',
   "    const data = JSON.parse(fs2.readFileSync(file, 'utf8'));",
   "    const data = require('./safe-write').readJsonSync(file, { fallback: null });"],
  ['server.js',
   "    const series = JSON.parse(fs2.readFileSync(file, 'utf8')).series || {};",
   "    const series = (require('./safe-write').readJsonSync(file, { fallback: null }) || {}).series || {};"],
  // ── dhan-history / dhan-chain / dhan-auth (3) ──
  ["dhan-history.js", "    try { this._map = JSON.parse(fs.readFileSync(MAP_FILE(), 'utf8')).map || {}; }",
   "    try { this._map = (require('./safe-write').readJsonSync(MAP_FILE(), { fallback: null }) || {}).map || {}; }"],
  ["dhan-chain.js", "      const j = JSON.parse(fs.readFileSync(this.mapPath, 'utf8'));",
   "      const j = require('./safe-write').readJsonSync(this.mapPath, { fallback: null });"],
  ["dhan-auth.js", "    const j = JSON.parse(fs.readFileSync(FILE(), 'utf8'));",
   "    const j = require('./safe-write').readJsonSync(FILE(), { fallback: null });"],
  // ── ema-scanner/* (5; all keep their exact failure semantics: absent → null, corrupt → same catch path) ──
  ["ema-scanner/config.js",
   "  try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }",
   "  try { raw = require('../safe-write').readJsonSync(f, { fallback: null }); }"],
  ["ema-scanner/ivoi.js",
   "        try { c = fs.existsSync(cf) ? JSON.parse(fs.readFileSync(cf, 'utf8')) : null; } catch (_) { c = null; }",
   "        try { c = fs.existsSync(cf) ? require('../safe-write').readJsonSync(cf, { fallback: null }) : null; } catch (_) { c = null; }"],
  ["ema-scanner/upstox-history.js",
   "      try { this._master = JSON.parse(fs.readFileSync(file, 'utf8')); this._masterDay = today;",
   "      try { this._master = require('../safe-write').readJsonSync(file, { fallback: null }); this._masterDay = today;"],
  ["ema-scanner/index.js",
   "  try { j = JSON.parse(fs.readFileSync(f, 'utf8')); age = Date.now() - fs.statSync(f).mtimeMs; } catch (_) { /* unreadable = stale */ }",
   "  try { j = require('../safe-write').readJsonSync(f, { fallback: null }); age = Date.now() - fs.statSync(f).mtimeMs; } catch (_) { /* unreadable = stale */ }"],
  ["ema-scanner/index.js",
   "  const readJson = (f) => { try { return f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; } catch (_) { return null; } };",
   "  const readJson = (f) => { try { return f && fs.existsSync(f) ? require('../safe-write').readJsonSync(f, { fallback: null }) : null; } catch (_) { return null; } };"],
  ["ema-scanner/index.js",
   "    if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = JSON.parse(fs.readFileSync(lock.file, 'utf8')); if (j.pid === process.pid) fs.unlinkSync(lock.file); } catch (_) { /* already gone */ } } for (const r of clients) { try { r.end(); } catch (_) { /* gone */ } } clients.clear(); } };",
   "    if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = require('../safe-write').readJsonSync(lock.file, { fallback: null }); if (j && j.pid === process.pid) fs.unlinkSync(lock.file); } catch (_) { /* already gone */ } } for (const r of clients) { try { r.end(); } catch (_) { /* gone */ } } clients.clear(); } };"],
];

let applied = 0, already = 0, missing = 0;
const byFile = {};
for (const [rel, oldL, newL] of PLAN) {
  const file = path.join(ROOT, rel);
  const src = fs.readFileSync(file, 'utf8');
  byFile[rel] = byFile[rel] || 0;
  if (src.includes(oldL)) {
    if (check) { console.log(`  would fix ${rel}`); continue; }
    fs.writeFileSync(file, src.replace(oldL, newL));
    byFile[rel]++; applied++;
  } else if (src.includes(newL)) { already++; }
  else { missing++; console.log(`MISSING ${rel}: ${oldL.slice(0, 90)}`); }
}
if (check) console.log(`--check: ${applied + already} already fixed, ${missing} missing`);
else console.log(`applied ${applied}, already ${already}, missing ${missing}` + (missing ? ' — FIX THE MISSING LINES ABOVE' : ''));
if (!check) console.log(`per file: ${JSON.stringify(byFile)}\nnext: node tools/perf-debt-check.js perf-budget repo-integrity ema-scanner`);
