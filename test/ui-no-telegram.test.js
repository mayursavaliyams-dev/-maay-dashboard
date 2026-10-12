// @test:regression @test:integration
/* ui-no-telegram — T119. Run: node test/ui-no-telegram.test.js
 *
 * Owner decision (14-Sep-2026, re-confirmed 2026-10-12 "A16 = no"): Telegram is removed from the whole program.
 * S2's half is the UI: no page may show, offer, read or send anything Telegram.
 *
 * Scans every public/*.html and public/js/**\/*.js. Comments are stripped first (<!-- -->, block comments,
 * line comments), so a one-line note saying WHY something is absent is allowed; any other occurrence of the
 * word (any case) or of a t.me link fails the suite and names the file and line.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-no-telegram (T119: no Telegram text, control or code in public/)');

const PUB = path.join(__dirname, '..', 'public');
const WORD = new RegExp('tele' + 'gram', 'i');      // built, so this suite does not trip its own scan of test/ later
const LINK = new RegExp('t\\.me/', 'i');

/* Strip comments. Over-stripping can only make the suite more lenient, never produce a false failure;
   line comments are cut only when "//" follows start-of-line, whitespace or ; { } ( , — so "https://" survives. */
function stripComments(src) {
  return src
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[\s;{}(,])\/\/[^\n]*/g, (m, pre) => pre + ' '.repeat(m.length - pre.length));
}

function hits(src) {
  const out = [];
  stripComments(src).split('\n').forEach((line, i) => {
    if (WORD.test(line) || LINK.test(line)) out.push({ line: i + 1, text: line.trim().slice(0, 140) });
  });
  return out;
}

// ── the stripper itself: a comment is allowed, code is not ──────────────────
{
  const W = 'Tele' + 'gram';
  ok(hits(`/* ${W} removed */\nconst a = 1;`).length === 0, 'a block comment naming it is ignored');
  ok(hits(`<!-- ${W} removed -->\n<p>x</p>`).length === 0, 'an HTML comment naming it is ignored');
  ok(hits(`const a = 1; // ${W} removed`).length === 0, 'a line comment naming it is ignored');
  ok(hits(`<th>${W}</th>`).length === 1, 'a table header naming it is caught');
  ok(hits(`const u = 'https://t.me/s/x';`).length === 1, 'a t.me link in code is caught (the https:// is not taken as a comment)');
  ok(hits(`x.${W.toLowerCase()}.enabled`).length === 1, 'reading a field of that name is caught');
}

// ── every page and every shared script ───────────────────────────────────────
function walk(dir, ext) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, ext)); else if (e.name.endsWith(ext)) out.push(p);
  }
  return out;
}
const html = fs.readdirSync(PUB).filter((f) => f.endsWith('.html')).map((f) => path.join(PUB, f));
const js = walk(path.join(PUB, 'js'), '.js');
ok(html.length > 20 && js.length > 5, `scanning ${html.length} pages and ${js.length} scripts`);

const bad = [];
for (const f of [...html, ...js]) {
  for (const h of hits(fs.readFileSync(f, 'utf8'))) bad.push(`${path.relative(PUB, f)}:${h.line}  ${h.text}`);
}
ok(bad.length === 0, bad.length ? `no Telegram outside comments — found ${bad.length}:\n    ${bad.join('\n    ')}` : 'no Telegram (or t.me link) outside comments in any page or script');

console.log(`\nui-no-telegram: ${pass} passed`);
