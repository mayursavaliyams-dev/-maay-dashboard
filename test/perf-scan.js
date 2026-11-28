'use strict';
/**
 * perf-scan — the three scanners of test/perf-budget.test.js, in one place, so that
 *   - the test (the ratchet) and
 *   - tools/perf-debt-report.js (PERF-DEBT.md, one row per site with file:line)
 * count EXACTLY the same things. Not a suite: test/run.js runs only *.test.js.
 *
 * SCOPE = runtime code only (owner order, 2026-10-11): server.js + every file its static
 * require graph reaches (string-literal `require('./x')`, transitively, lazy requires included),
 * minus tools/ scripts/ test/ deprecated/ vendor/, plus public/js/**. See perf-budget.test.js.
 *
 * COMMENTS are stripped before counting (a comment quoting a defect is a warning, not the defect).
 * The strip keeps every newline (a block comment becomes the same number of empty lines), so a hit
 * can be reported at its real line. Verified 2026-10-11: the totals are identical to the earlier
 * line-joining strip (63 / 112 / 371).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

let _cache = null;
function runtimeFiles() {
  if (_cache) return _cache;
  const tracked = new Set(require('child_process')
    .execSync('git ls-files "*.js"', { cwd: ROOT }).toString().trim().split('\n'));
  const isFile = (p) => { try { return fs.statSync(path.join(ROOT, p)).isFile(); } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };
  const seen = new Set(); const stack = ['server.js'];
  while (stack.length) {
    const f = stack.pop(); if (seen.has(f)) continue; seen.add(f);
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of src.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      const p = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
      const hit = [p, p + '.js', p + '/index.js'].find((c) => c.endsWith('.js') && isFile(c));
      if (hit && !/^(tools|scripts|test|deprecated|vendor)\//.test(hit)) stack.push(hit);
    }
  }
  // a tracked file that is missing on disk cannot run (the 11-26 Ami/slow-trend removal, archived under archive/) - 2026-11-29
  _cache = [...tracked].filter((f) => (seen.has(f) || /^public\/js\//.test(f)) && isFile(f)).sort();
  return _cache;
}

/** strip comments, keep line numbers */
const strip = (src) => src.replace(/\r/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ''))
  .split('\n').map((l) => l.replace(/(^|[^:])\/\/.*$/, '$1')).join('\n');

const lineOf = (text, idx) => { let n = 1; for (let i = 0; i < idx; i++) if (text.charCodeAt(i) === 10) n++; return n; };

/* the three patterns — exactly the test's */
const PATTERNS = Object.freeze({
  writes: /\.writeFileSync\(/g,                              // All writes atomic (safe-write.js itself excluded)
  reads: /JSON\.parse\([^)]*readFileSync/g,                  // All reads validated
  catches: /catch\s*(\([_a-zA-Z]*\)\s*)?\{\s*\}/g,           // No silent catch
});

/** every site: { kind, file, line, text } */
function scan({ files = runtimeFiles() } = {}) {
  const out = { writes: [], reads: [], catches: [] };
  for (const f of files) {
    const raw = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const src = strip(raw);
    const rawLines = raw.replace(/\r/g, '').split('\n');
    for (const kind of Object.keys(PATTERNS)) {
      if (kind === 'writes' && f === 'safe-write.js') continue;       // it IS the atomic writer
      for (const m of src.matchAll(PATTERNS[kind])) {
        const line = lineOf(src, m.index);
        out[kind].push({ kind, file: f, line, text: (rawLines[line - 1] || '').trim().slice(0, 160) });
      }
    }
  }
  return out;
}

/** { writes, reads, catches } totals and per-file counts — what the ratchet compares */
function counts(sites = scan()) {
  const c = {};
  for (const k of Object.keys(sites)) {
    const byFile = {};
    for (const s of sites[k]) byFile[s.file] = (byFile[s.file] || 0) + 1;
    c[k] = { total: sites[k].length, byFile };
  }
  return c;
}

module.exports = { ROOT, runtimeFiles, strip, scan, counts, PATTERNS };
