/**
 * Repository integrity — every local `require()` must resolve to a GIT-TRACKED file.
 * Run: node test/repo-integrity.test.js
 *
 * Created as part of MIGRATION C1c-0a.
 *
 * Bug that shipped: `crash-analyzer.js`, `forward-test-logger.js` and `backtest-tv/run.js`
 * existed on disk and were `require`d by tracked source, but were never `git add`ed.
 * Because `server.js:2168` requires crash-analyzer at top level, and `server.js:3533`
 * constructs `new StrangleEngine()` (whose constructor requires forward-test-logger),
 * a fresh `git clone && npm install && npm start` died at boot with MODULE_NOT_FOUND.
 * `Dockerfile:11` does `COPY . .`, so a LOCAL docker build copied the untracked files and
 * worked — which is exactly why nobody noticed. Only a build from a git checkout failed.
 *
 * Root cause: "the file exists on my machine" was never distinguished from "the file is in
 * the repository". A test that only checks `fs.existsSync` cannot see this class of defect.
 * These assertions check git, not the filesystem.
// @test:unit @test:regression
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('repo-integrity (migration C1c-0a)');

const ROOT = path.join(__dirname, '..');

let trackedList;
try {
  trackedList = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
} catch {
  console.log('  ⚠ not a git checkout (or git unavailable) — skipping suite');
  console.log('\n0 assertions passed');
  process.exit(0);
}

const tracked = new Set(trackedList.split('\n').filter(Boolean));
const SKIP = /^(node_modules|deprecated|backups|stock|antigravity-py)\//;

// a tracked file missing on disk (the 11-26 Ami/slow-trend removal, archived under archive/) is not scanned
// as a source; a require() that still NAMES one is caught below as resolving to nothing - 2026-11-29
const sources = [...tracked].filter((f) => f.endsWith('.js') && !SKIP.test(f) && fs.existsSync(path.join(ROOT, f)));
ok(sources.length > 20, `scanning ${sources.length} tracked .js files`);

/* ── comment stripping, done right (2026-10-28) ───────────────────────────────
   1. A require() that appears only inside a comment is PROSE, not a dependency edge
      (the 2026-09 forward-test-logger incident: migration notes that quoted the call).
      The old whole-line strip ALSO deleted DATA string literals that legitimately name
      modules (the PLAN rows in tools/perf-debt-fix.js) — so we now blank ONLY comment
      characters and keep string contents intact.
   2. A require() inside a string literal that is DATA (installer hunks, batch-fix PLAN
      rows) IS a real edge: if the module it names is missing, that is exactly the bug
      this test exists to catch. */
const maskComments = (src) => {
  const blankRe = /[\w.:'"\\/{}\[\];,=&|!<>+*-]/g;  /* every character a require() edge needs, blanked inside comments */
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '*') {                       /* block comment */
      const close = src.indexOf('*/', i + 2);
      const end = close === -1 ? n : close + 2;
      out += src.slice(i, end).replace(blankRe, ' ');            /* newlines are kept — line numbers survive */
      i = end;
    } else if (c === '/' && src[i + 1] === '/') {                /* line comment */
      const nl = src.indexOf('\n', i);
      const end = nl === -1 ? n : nl;
      out += src.slice(i, end).replace(blankRe, ' ');
      i = end;
    } else if (c === "'" || c === '"' || c === '`') {            /* string literal: keep its content */
      const q = c;
      out += c;
      i += 1;
      while (i < n) {
        const d = src[i];
        out += d;
        i += 1;
        if (d === '\\' && i < n) { out += src[i]; i += 1; }
        else if (d === q) break;
      }
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
};

const REQUIRE_RX = new RegExp('require\(\s*[' + String.fromCharCode(39, 34) + '](\.\.?\/[^' + String.fromCharCode(39, 34) + ']+)' + String.fromCharCode(39, 34) + '\s*\)', 'g');

const untrackedEdges = [];
const danglingEdges = [];

/* INSTALLERS: FILES WHOSE require() TEXT IS DESTINED FOR server.js.
   A tools/<name>-install.js carries a hunk of code as a string and inserts it into
   server.js; the require( ) lines inside that hunk are written for server.js's
   directory, not for tools/. Scanned from tools/ they "resolve to NOTHING" — a false
   alarm measured on 2026-10-07. Resolving them from where they will actually run keeps
   the check WORKING: if a hunk ever names a module that is missing or untracked, this
   still fails. (Matched by the naming rule, not by name, so this file names no module.)
   tools/perf-debt-fix.js is NOT an installer: its PLAN rows are data that names modules,
   and those edges keep being checked against the root. */
const INSTALLER = /^tools\/[^/]+-install\.js$/;

for (const file of sources) {
  const code = maskComments(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const dir = INSTALLER.test(file) ? '' : path.posix.dirname(file);
  let m;
  REQUIRE_RX.lastIndex = 0;
  while ((m = REQUIRE_RX.exec(code))) {
    const spec = m[1];
    const base = (dir ? path.posix.normalize(`${dir}/${spec}`) : path.posix.normalize(spec)).replace(/^\.\//, '');
    const candidates = [base, `${base}.js`, `${base}.json`, `${base}/index.js`];

    const inGit = candidates.some((c) => tracked.has(c));
    const onDisk = candidates.some((c) => fs.existsSync(path.join(ROOT, c)));
    const line = code.slice(0, m.index).split('\n').length;

    if (!inGit && onDisk) untrackedEdges.push(`${file}:${line} → require('${spec}') resolves to an UNTRACKED file`);
    else if (!inGit && !onDisk) danglingEdges.push(`${file}:${line} → require('${spec}') resolves to NOTHING`);
  }
}

// ══ the defect C1c-0a fixed ══
{
  const detail = untrackedEdges.length ? '\n      ' + untrackedEdges.join('\n      ') : '';
  ok(untrackedEdges.length === 0,
    `C1c-0a: every local require() resolves to a git-tracked file (a fresh clone can boot)${detail}`);
}

// ══ and while we are here: no require() may point at nothing at all ══
{
  const detail = danglingEdges.length ? '\n      ' + danglingEdges.join('\n      ') : '';
  ok(danglingEdges.length === 0, `C1c-0a: no dangling require() targets${detail}`);
}

// ══ the specific modules that caused the boot crash are tracked ══
{
  for (const f of ['crash-analyzer.js', 'forward-test-logger.js', 'backtest-tv/run.js']) {
    ok(tracked.has(f), `C1c-0a: ${f} is tracked by git`);
  }
}

// ══ boot-critical requires of server.js specifically ══
{
  const server = maskComments(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'));
  const bad = [];
  REQUIRE_RX.lastIndex = 0;
  let m;
  while ((m = REQUIRE_RX.exec(server))) {
    const base = path.posix.normalize(m[1]).replace(/^\.\//, '');
    if (![base, `${base}.js`, `${base}.json`, `${base}/index.js`].some((c) => tracked.has(c))) bad.push(m[1]);
  }
  ok(bad.length === 0, `C1c-0a: every module server.js requires is in the repository${bad.length ? ' — missing: ' + bad.join(', ') : ''}`);
}

console.log(`\n${pass} assertions passed`);
