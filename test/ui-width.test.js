/**
 * ui-width — no page is wider than the phone (T118, docs/233 "T118 phone width"). Run: node test/ui-width.test.js
 *
 * @test:regression @test:unit
 *
 * MEASURED (headless browser, window.scrollTo(10000,0) then scrollX): /alerts.html scrolled 234 px sideways at
 * 390x844 because the alert-type <select> took its longest option's width (596 px). After the fix every live page
 * (58) scrolls 0 px sideways at 390x844 and 1366x768, dark and light (reports/ui/2026-10-12/t118-width.json).
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-width (no sideways page scroll at phone width)');

const PUB = path.join(__dirname, '..', 'public');
const alerts = fs.readFileSync(path.join(PUB, 'alerts.html'), 'utf8');
const css = [...alerts.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n');

ok(/\.bar select,\.bar input:not\(\[type=checkbox\]\):not\(\[type=radio\]\)\{\s*max-width:100%;\s*min-width:0;\s*\}/.test(css),
  'alerts.html: a filter-bar select / input never grows wider than its row (the 596 px alert-type select)');
ok(/#logBar\{\s*margin-left:12px;\s*min-width:0;\s*max-width:100%;\s*\}/.test(css),
  'alerts.html: the filter bar itself is capped to the row and may shrink');
ok(/@media \(max-width:700px\)\{\s*#logBar\{\s*margin-left:0;\s*\}\s*\.bar label\{\s*white-space:normal;\s*\}\s*\}/.test(css),
  'alerts.html phone: the filter bar starts at the edge and its labels wrap');
ok(!/id="logBar"[^>]*style=/.test(alerts), 'alerts.html: the bar\'s 12 px indent is in CSS (not inline), so the phone rule can undo it');
ok(/\.tabs\{[^}]*flex-wrap:wrap/.test(css), 'alerts.html: the tab row wraps');

// the fix must not bring an inner up/down scroll region back (owner rule 2026-10-12)
const t118 = css.slice(css.indexOf('T118 phone width'), css.indexOf('T118 phone width') + 600);
ok(t118.length > 0 && !/overflow(-y)?\s*:\s*(auto|scroll)/.test(t118) && !/max-height/.test(t118),
  'the T118 rules add no inner scroll and no height cap');

const rep = path.join(__dirname, '..', 'reports', 'ui', '2026-10-12', 't118-width.json');
if (fs.existsSync(rep)) {
  const r = JSON.parse(fs.readFileSync(rep, 'utf8'));
  const runs = Object.values(r.after.runs);
  ok(runs.length === 4 && runs.every(v => v.overflow === 0),
    `recorded after the fix: 0 pages scroll sideways in ${runs.length} viewport/theme runs of ${r.pages.length} pages`);
  ok(r.before.alerts.scrollX > 0 && r.after.alerts.every(a => a.scrollX === 0), `alerts.html ${r.before.alerts.scrollX} px → 0 px sideways`);
}

// T188 (headless 2026-10-13 18:5x): at 1280 the 12-column log table made alerts 81 px wider than the page (337 at 1024)
ok(/@media \(min-width:601px\) and \(max-width:1365px\)\{ \[data-fit\]\{ overflow-x:auto; overflow-y:hidden; max-width:100%; \} \}/.test(alerts),
  'alerts.html 601-1365 px: the data region is a sideways-only box (fit.js head + foot bar), 1366+ unchanged');

// T189 (headless 2026-10-13 19:3x, 1024 px): home 53 px, news-diagram 31 + 25 px, watchlists 92 px → 0 (1366 / 390 unchanged 0)
{
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
  const home = read('home.html'), nd = read('news-diagram.html'), wl = read('watchlists.html');
  ok(/\.hc-hd\{[^}]*flex-wrap:wrap/.test(home) && /\.hc \.uik-stats\{white-space:normal/.test(home),
    'home.html: card header wraps (Forward test link) and the stats chip wraps inside a narrow card');
  ok(/\.bar\{[^}]*grid-template-columns:2\.2rem 1\.2rem minmax\(0,6\.4rem\) minmax\(0,1fr\) 3\.6rem/.test(nd) && /#d5b th\{white-space:normal\}/.test(nd),
    'news-diagram.html: D4 bar columns may shrink, D5 feed table headers wrap');
  ok(/@media\(max-width:1100px\)\{\.cols\{grid-template-columns:240px minmax\(0,1fr\)\}/.test(wl) && /\.tag\{white-space:normal;display:inline-block/.test(wl),
    'watchlists.html ≤ 1100 px: narrower list column, tags wrap → symbol table fits');
  const t189 = home.slice(home.indexOf('T189'), home.indexOf('T189') + 300) + nd.slice(nd.indexOf('T189') - 80, nd.indexOf('T189')) + wl.slice(wl.indexOf('max-width:1100px') - 10, wl.indexOf('T189'));
  ok(!/overflow(-y)?\s*:\s*(auto|scroll)/.test(t189) && !/max-height/.test(t189), 'the T189 rules add no inner scroll and no height cap');
}

console.log(`\nui-width: ${pass} passed`);
