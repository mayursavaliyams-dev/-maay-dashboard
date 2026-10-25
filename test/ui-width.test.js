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
// T259 (headless 2026-10-19 18:4x): at 1366 the same table measured 1,091 px from 16 px into the 1,090 px main column (news-lane rows) -> 17 px
// sideways, so the width a table needs is set by its rows, not by the screen: the box covers every width from 601 px.
ok(/@media \(min-width:601px\)\{ \[data-fit\]\{ overflow-x:auto; overflow-y:hidden; max-width:100%; \} \}/.test(alerts),
  'alerts.html 601 px and wider: the data region is a sideways-only box (fit.js head + foot bar), no upper width limit');
ok(!/max-width:1365px\)\{ \[data-fit\]/.test(alerts), 'alerts.html: the old 1365 px upper limit on the sideways box is gone');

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

// T196 (headless 2026-10-13 20:4x): top-bar tabs past the edge (1024: 11 tabs need ~876 px, get 468) → "More ▾" menu
{
  let kit = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ui-kit.js'), 'utf8');
  kit = kit.split('\r\n').join('\n');
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
  const fit = kit.slice(kit.indexOf('function fitTabs'), kit.indexOf('function openTabMenu'));
  ok(/id="uikTMoreBtn" aria-haspopup="true" aria-expanded="false" aria-controls="uikTMenu">More ▾</.test(kit) && /id="uikTMenu" role="menu"[^>]*hidden/.test(kit),
    'ui-kit: a "More ▾" button + menu sit after the tab list, closed and hidden until tabs overflow');
  ok(/box\.scrollWidth <= box\.clientWidth \+ 1/.test(fit) && /if \(act && TABS\[j\] === act\) continue;/.test(fit) && /links\[j\]\.classList\.add\('uik-ovf'\)/.test(fit),
    'fitTabs: only when the tabs overflow; moves tabs last-first; the page\'s own tab always stays in the bar');
  ok(/MOBILE_Q\)\.matches/.test(fit), 'fitTabs: ≤ 600 px does nothing (bottom bar + More sheet own the phone)');
  ok(/fitTabs\(\);\n  \}/.test(kit) && /new ResizeObserver\(function \(\) \{ requestAnimationFrame\(fitTabs\); \}\)\.observe\(rgt\)/.test(kit),
    'fitTabs runs on every place() (resize) and when the clock / market chip change width');
  ok(/openMore\(false\); openTabMenu\(false\);/.test(kit) && /closest\('#uikTMore'\)\) openTabMenu\(false\)/.test(kit),
    'the menu closes on Escape and on a click outside it');
  ok(/\.uik-tab\.uik-ovf\{display:none\}/.test(app) && /\.uik-tmore\[hidden\]\{display:none\}/.test(app) && /\.uik-brand,\.uik-tabs,\.uik-tmore\{display:none\}/.test(app),
    'app.css: moved tabs hidden in the bar, More hidden when not needed and on phone');
  const tm = app.slice(app.indexOf('T196'), app.indexOf('.uik-right{'));
  ok(!/overflow(-y)?\s*:\s*(auto|scroll)/.test(tm) && !/max-height/.test(tm), 'the T196 menu adds no inner scroll and no height cap');
  // home Market card: rows need 260 px, the card gives 204 (1024) / 229 (1366) → CLOSED chips were past the card edge
  const home = fs.readFileSync(path.join(__dirname, '..', 'public', 'home.html'), 'utf8');
  ok(/#market\{container-type:inline-size\}/.test(home) && /@container \(max-width:270px\)\{ #market \.kv\{grid-template-columns:auto 1fr\} #market \.kv>span:nth-child\(3n\)\{grid-column:2;justify-self:end\}/.test(home),
    'home.html: in a narrow Market card the CLOSED / VIX chip goes under its value (inside the card), wide cards unchanged');
}

// T207 (headless 2026-10-13 22:4x): the results board table (min 720 px) made results-watch 1 px wider at 1024, 24 at 1001, 125 at 900
{
  const rw = fs.readFileSync(path.join(PUB, 'results-watch.html'), 'utf8');
  ok(/@media \(min-width:601px\) and \(max-width:1099px\)\{ \[data-fit\]\{ overflow-x:auto; overflow-y:hidden; max-width:100%; \} \}/.test(rw) && /<div class="main" data-fit id="main"/.test(rw),
    'results-watch.html 601-1099 px: the data region is a sideways-only box (fit.js head + foot bar), 1100+ unchanged');
}

// T208 (headless sweep 2026-10-13 22:4x, 59 pages at 900 px): heatmap 81 px (chain table 705 px), oi 77 px (PCR table) wider than the window
{
  const hm = fs.readFileSync(path.join(PUB, 'heatmap.html'), 'utf8'), oi = fs.readFileSync(path.join(PUB, 'oi.html'), 'utf8');
  ok(/@media \(max-width:1023px\)\{ \.chain-wrap \{ overflow-x: auto; \} \}/.test(hm), 'heatmap.html up to 1023 px: the chain table scrolls sideways in its own box (was phone only, <= 700 px)');
  ok(/@media \(min-width:601px\) and \(max-width:1023px\)\{ \.scroll-x\{overflow-x:auto;max-width:100%\} \}/.test(oi), 'oi.html 601-1023 px: the PCR table scrolls sideways in its own box (phone rule unchanged)');
  // fo-monitor was 442 px wider at 900: the one-column fallback used `1fr` (= minmax(auto,1fr)), so one long contract name sized the column
  const fom = fs.readFileSync(path.join(PUB, 'fo-monitor.html'), 'utf8'), hp = fs.readFileSync(path.join(PUB, 'help.html'), 'utf8');
  ok(/@media\(max-width:1100px\)\{\.split,\.lanes\{grid-template-columns:minmax\(0,1fr\)\}/.test(fom) && !/\.split,\.lanes\{grid-template-columns:1fr\}/.test(fom),
    'fo-monitor.html <= 1100 px: the one-column grid is minmax(0,1fr), so content wraps instead of widening the page');
  ok(/@media \(max-width:1100px\)\{ \.topbar\{flex-wrap:wrap\} \}/.test(hp), 'help.html <= 1100 px: the doc tab bar wraps (was phone only, 4 px wide at 900)');
}

// T209 (headless 2026-10-13 23:4x): outlook was 11 px wider at 900 (weekend-cycle steps squeezed into a 265 px card),
// 16 at 860, 146 at 1700, 192 at 1920 (c3 kept the grid's align-items:start as a flex column → History card = its table)
{
  const ol = fs.readFileSync(path.join(PUB, 'outlook.html'), 'utf8');
  ok(/@media \(min-width:861px\) and \(max-width:1199px\)\{ \.tl-row\{ grid-template-columns:minmax\(0,1fr\); gap:2px; \} \.tl-steps\{ flex-wrap:wrap; \}/.test(ol),
    'outlook.html 861-1199 px: the weekend-cycle steps wrap two per row (phone layout) instead of widening the page');
  ok(!/container-type/.test(ol), 'outlook.html: no container query on the timeline (it shrank the card to 260 px at 390/700)');
  ok(/@media \(min-width:1700px\)\{[^\n]*\.main > \.col\.c3\{ grid-column:auto; display:flex; align-items:stretch; \}/.test(ol),
    'outlook.html >= 1700 px: c3 as a flex column stretches its cards (History card no longer as wide as its table)');
  ok(/@media \(max-width:860px\)\{ \.main\{ grid-template-columns:minmax\(0,1fr\); \} \.main > \.col\.c3\{ display:flex; align-items:stretch; \} \}/.test(ol),
    'outlook.html <= 860 px: same stretch for the one-column flex layout');
}

// T228 (docs/233 §T228): option-chains.html was 1 px wider than the window at 1366 / 1280 (live 10-14). Cause measured
// by hide-one bisection: the news panel's .badge spans are inline + nowrap with no space between them, so a row of
// badges was one unbreakable run 15-20 px past the 378 px aside. inline-block gives a break between badges.
{
  const oc = fs.readFileSync(path.join(PUB, 'option-chains.html'), 'utf8');
  ok(/\.badge\{[^}]*white-space:nowrap[^}]*display:inline-block/.test(oc),
    'option-chains.html: news badges are inline-block (a line break between them), so the aside never pushes the page sideways');
}

console.log(`\nui-width: ${pass} passed`);
