'use strict';
// @test:unit @test:regression
/* ui-table-standard — guards from the 28-11 table work (docs/UI-TABLE-STANDARD-2026-11-28.md).
   1. No HTML attribute written with typographic quotes (=”…”): on 24-11 all-stock-news.html got id=”rows”, the
      script could not find its table and the page stayed on "Loading…" for four days.
   2. The three pages fixed in step 1 keep their phone rules (no page wider than a 390 px screen). */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const PUB = path.join(__dirname, '..', 'public');
let n = 0;
function ok(name, fn) { n++; try { fn(); console.log('  ok ' + n + '  ' + name); } catch (e) { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; } }
const files = fs.readdirSync(PUB).filter((f) => f.endsWith('.html')).map((f) => f)
  .concat(fs.readdirSync(path.join(PUB, 'js')).filter((f) => f.endsWith('.js')).map((f) => 'js/' + f));
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

ok('no HTML attribute uses curly quotes (=”…” / =“…”) in any public page or script', () => {
  const bad = [];
  for (const f of files) {
    read(f).split(/\r?\n/).forEach((l, i) => { if (/\s[a-zA-Z-]+=[”“]/.test(l)) bad.push(f + ':' + (i + 1)); });
  }
  assert.deepStrictEqual(bad, [], 'curly-quoted attributes: ' + bad.join(', '));
});
ok('all-stock-news: the tables the script fills have plain ids (rows, srRows, summaryRows)', () => {
  const s = read('all-stock-news.html');
  for (const id of ['rows', 'srRows', 'summaryRows']) assert.ok(s.includes('id="' + id + '"'), id);
});
ok('verify-panel: phone shows rows as labelled cards (labels copied from the header row)', () => {
  const s = read('verify-panel.html');
  assert.ok(/table\.cards td\[data-l\]::before\{content:attr\(data-l\)/.test(s));
  assert.ok(/setAttribute\('data-l', names\[k\]\)/.test(s) && /classList\.add\('cards'\)/.test(s));
  assert.ok(!/failed=' \+ \(warm\.failed \|\| 0\)/.test(s), 'failed list printed by name, not [object Object]');
});
ok('news-ai: phone cells wrap long words, headers stay whole', () => {
  const s = read('news-ai.html');
  assert.ok(/@media\(max-width:640px\)\{th,td\{padding:5px 5px\}td\{overflow-wrap:anywhere\}th\{[^}]*word-break:keep-all/.test(s));
});
ok('option-chains (#2): Simple view = 11 columns with Call / Put pairs in one cell; Full keeps every column', () => {
  const s = read('option-chains.html');
  const m = /const SIMPLE = \[([^\]]+)\]/.exec(s); assert.ok(m, 'SIMPLE list');
  const cols = m[1].split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.strictEqual(cols.length, 11);
  for (const k of ['cepe', 'hl', 'open', 'flow']) assert.ok(cols.includes(k), k);
  assert.ok(s.includes("const PAIR = { cepe: ['ce', 'pe'], hl: ['hlCe', 'hlPe'], open: ['openCe', 'openPe'], flow: ['ceFlow', 'peFlow'] }"));
  assert.ok(s.includes('if (PAIR[k]) k = PAIR[k][0]'), 'a pair sorts by its Call side');
});
ok('shared toolbar spans the whole grid row (it pushed the option-chains table into the news column)', () => {
  assert.ok(read('../public/css/app.css'.replace('../public/', 'css/').replace('css/css/', 'css/')).includes('.uit-bar.uit-bar-own{grid-column:1/-1}'));
});
ok('one-side-coverage (#4): 9 columns (price-check details as one small line), pages of 100', () => {
  const s = read('one-side-coverage.html');
  assert.ok(!s.includes('data-k="dOpen">Open ફરક</th>') && s.includes("vTd.appendChild(el('div', 'pc', 'O '"));
  assert.ok(s.includes('td.colSpan = 9;') && s.includes('var PER = 100, PAGE = 0') && s.includes('id="pgTop"') && s.includes('id="pgBot"'));
});
ok('mobile-fit: an empty table on a phone hides its header (no 16 headers pushing the page sideways)', () => {
  const s = read('js/mobile-fit.js');
  assert.ok(s.includes('table.ag-mf-empty thead{display:none}') && s.includes('function markEmpty(phone)') && s.includes('markEmpty(phone);'));
});
console.log('ui-table-standard: ' + n + ' tests — ' + (process.exitCode ? 'FAILED' : 'all passed'));
