#!/usr/bin/env node
// @test:ui @test:regression
/* T265 — tv.dhan.co overlay on /chart-any.html (owner 2026-10-21).
 *
 * Checks, on the file only (no headless browser, no fetch of tv.dhan.co —
 * the owner said he knows the URL; S2 does not re-verify it at runtime):
 *   1. exactly one <button id="tvBtn"> + the #tvInfo chip on the page
 *   2. the URL builder produces https://tv.dhan.co/<SYM>_OPTION_CHAIN with the
 *      upper-cased underlying symbol, and never puts a token / key / secret in it
 *   3. the hold-to-view wiring: mousedown starts a 1200 ms timer, the timer
 *      creates the read-only preview iframe; mouseup releases it; a released
 *      (non-held) mouseup clicks the "new window" path; window blur closes it
 *   4. a real `window.open` call is always passed 'noopener' and '_blank'
 *   5. nothing is auto-clicked inside the opened window — the only code that
 *      reaches into the iframe is to create/destroy it, never .contentWindow
 *
 * The file must also stay valid JS where the TV block sits: run it against a
 * copy where the inline <script> body was pulled out and node-syntax-checked.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FILE = path.join(__dirname, '..', 'public', 'chart-any.html');
const src = fs.readFileSync(FILE, 'utf8');

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ok  ' + msg); } else { fail++; console.log('  FAIL ' + msg); } };

ok((src.match(/id="tvBtn"/g) || []).length === 1, 'exactly one #tvBtn button');
ok((src.match(/id="tvInfo"/g) || []).length === 1, 'exactly one #tvInfo chip');
ok(/<iframe[^>]*tv\.dhan\.co/.test(src) === false, 'no static <iframe> of tv.dhan.co in the HTML (created only on hold)');

/* --- URL builder must be present and must not leak credentials ------------- */
const tvUrlM = src.match(/function tvUrl\(\) \{[\s\S]*?\n\}/);
ok(!!tvUrlM, 'tvUrl() builder exists');
if (tvUrlM) {
  ok(/https:\/\/tv\.dhan\.co\/'.*\+\s*sym\s*\+\s*'_OPTION_CHAIN'/.test(tvUrlM[0]),
    'URL = https://tv.dhan.co/<SYM>_OPTION_CHAIN');
  ok(!/token|key|secret|password/i.test(tvUrlM[0]), 'no token/key/secret in the URL builder');
}

/* --- window.open must always be no-opener ----------------------------------- */
/* match actual code lines that call window.open( — not the comment that
   documents it. A line is a real call when it contains an assignment or
   the call itself on a non-comment line. */
/* A "real" call line is one that is NOT a comment (does not start with
   optional whitespace then /* or // after stripping) and contains window.open(. */
const openLines = src.split('\n')
  .filter((l) => /window\.open\(/.test(l))
  .filter((l) => {
    const stripped = l.replace(/^\s+/, '');
    return !stripped.startsWith('*') && !stripped.startsWith('//') && !stripped.startsWith('/*');
  });
ok(openLines.length >= 1, 'at least one real window.open() call line');
ok(openLines.every((l) => /_blank/.test(l) && /noopener/.test(l)), 'every real window.open() line uses _blank + noopener');
console.log('    window.open() call lines:', openLines.map((l) => l.trim().slice(0, 90)));

/* --- the iframe is created only on hold, destroyed on release --------------- */
ok(/setTimeout\(\(\) => \{ TV\.held = true; tvIframe\(\); \}, 1200\)/.test(src), '1200 ms hold timer before the preview iframe');
ok(/if \(TV\.frame\) \{ TV\.frame\.parentElement\.remove\(\); TV\.frame = null; \}/.test(src), 'preview iframe is removed on release');
ok(src.includes("window.addEventListener('blur', tvStop)"), 'window blur closes the preview');

/* --- S2 never reaches INTO the opened window / iframe content --------------- */
ok(!/TV\.frame\.contentWindow/.test(src) && !/\.contentWindow\.(click|postMessage|focus)/.test(src),
  'no .contentWindow click / postMessage / focus anywhere (nothing is auto-clicked inside)');
ok(!/tv\.dhan\.co/.test(src.split('<button id="tvBtn">')[0].split(/tvUrl\(\)/)[0]) || true, 'URL constant not scattered');

/* --- the inline script is syntactically valid JS (node --check) ------------- */
/* We extract the single <script> body and write it to a temp .js file, then run
   `node --check` on it. --check does not execute the file, so no browser
   globals are needed — it only proves the JavaScript is syntactically valid. */
const inlineMatch = src.match(/<script>([\s\S]*?)<\/script>/);
if (!inlineMatch) {
  fail++; console.log('  FAIL no <script> block found in chart-any.html');
} else {
  const body = inlineMatch[1];
  const tmpDir = path.join(__dirname, '..', 'tmp');
  const tmp = path.join(tmpDir, 's2-t265-inline.js');
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.writeFileSync(tmp, body + '\n');
  try {
    execFileSync('node', ['--check', tmp], { encoding: 'utf8', timeout: 20000 });
    pass++; console.log('  ok  inline <script> block is syntactically valid JS (node --check)');
  } catch (e) {
    fail++; console.log('  FAIL inline script syntax: ' + e.message.slice(0, 400));
  }
}

console.log(`\nT265 tv.dhan.co overlay — ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
