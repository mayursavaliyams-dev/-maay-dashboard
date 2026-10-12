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

// ── T120: RENDERED text — a lane the backend marks removed is never drawn ──────────────
// The source scan above cannot see words that arrive in API data (buzz lane S6 came back as status REMOVED
// with its old name and showed amber on news-diagram). This renders feed-state's path with that fixture.
{
  const FS = require(path.join(PUB, 'js', 'feed-state.js'));
  const W = 'Tele' + 'gram';
  const gone = { key: W.toLowerCase(), s: 'S6', id: 'S6', name: W, label: 'S6 ' + W, on: false, removed: true, status: 'REMOVED', na: 'REMOVED by owner — ' + W + ' is out', blockedRuns: 0, lastOkAt: null };
  const live = { key: 'gnews', s: 'S4', label: 'S4 Google News RSS', on: true, status: 'OK', blockedRuns: 0, lastOkAt: 1 };
  const blocked = { key: 'reddit', s: 'S2', label: 'S2 Reddit', on: true, status: 'BACKOFF', blockedRuns: 3, lastOkAt: null, error: 'HTTP 403' };
  ok(FS.isRemoved(gone) && FS.isRemoved({ removed: true }) && FS.isRemoved({ status: 'removed' }) && FS.isRemoved({ state: 'REMOVED' }), 'isRemoved: removed:true or status/state REMOVED (any case)');
  ok(!FS.isRemoved(live) && !FS.isRemoved(blocked) && !FS.isRemoved(null) && !FS.isRemoved({ status: 'N/A' }), 'isRemoved: OK / BACKOFF / N/A / null stay shown');
  const vis = FS.visible([live, gone, blocked]);
  ok(vis.length === 2 && vis.indexOf(gone) < 0, 'visible() drops the removed lane — it is not counted ("N of M" sees 2, not 3)');
  ok(FS.visible(undefined).length === 0, 'visible() of a missing list is an empty list');
  const html = FS.stripHtml([live, gone, blocked], 2, (x, f) => (x.label || x.key) + (x.na ? '<br>' + x.na : '') + (f.blocked ? '<br>BLOCKED' : ''));
  const text = html.replace(/<[^>]*>/g, ' ');
  ok(!WORD.test(html), 'stripHtml with the S6 fixture: no forbidden word anywhere in the HTML (text, tips or classes)');
  ok(!/REMOVED/.test(text) && !/\bS6\b/.test(html), 'no REMOVED chip and no S6 lane in the rendered strip');
  ok(/S4 gnews/.test(text) && /BLOCKED/.test(text), 'the other lanes still render (OK lane + BLOCKED lane)');
}

console.log(`\nui-no-telegram: ${pass} passed`);
