/**
 * ui-visual — static guards for the defects found by the T125 visual QA sweep (2026-10-12, docs/233
 * "T125 visual QA"): every live page screenshotted at 1366x768 and 390x844, dark and light, after the
 * owner's full-page-scroll rule. Run: node test/ui-visual.test.js
 *
 * @test:regression @test:unit
 *
 * Each block names the defect it guards. Static (file text) on purpose: the screenshots need a running bot.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');

console.log('ui-visual (T125 visual QA guards)');

/* 1. A page bar that sticks at top:0 sits UNDER the fixed app bar + ticker (74 px) — invisible once scrolled.
      Measured on capture, greeks, heatmap, pop, stock-hl, strategy, trade (bar) and dashboard (.cmdbar). */
const BAR_RULE = /(^|[}\s])(\.topbar|header|\.cmdbar|\.ctx|\.nhd)\s*\{[^}]*position:\s*sticky[^}]*top:\s*0(px)?\s*[;}]/;
for (const f of ['capture.html', 'greeks.html', 'heatmap.html', 'pop.html', 'stock-hl.html', 'strategy.html', 'trade.html', 'option-chains.html']) {
  ok(!BAR_RULE.test(read(f)), f + ': no page bar sticks at top:0 under the fixed app bar');
}
ok(/\.cmdbar\{ top:var\(--workspace-offset/.test(read('dashboard.html')), 'dashboard.html: the command bar sticks below the app bar (--workspace-offset)');
ok(/\.ctx\{[^}]*position:sticky;top:var\(--workspace-offset/.test(read('pop.html')), 'pop.html: the context strip sticks below the app bar, not at 53px');
ok(/\.nhd\{position:sticky;top:var\(--workspace-offset/.test(read('option-chains.html')), 'option-chains.html: news heading sticks below the app bar');

/* 2. fit.js: a table that fits the width keeps CSS th{position:sticky;top:0} — which stuck behind the app bar
      (alerts, news-diagram, results-watch). fit.js moves such a header to the bar's edge, and its sideways-box
      header shift accounts for a <caption> (capture.html: rows showed above the header). */
const FIT = read('js/fit.js');
ok(/function pinPageHead\(t, off\)/.test(FIT) && /pinPageHead\(t, off\)/.test(FIT.replace(/function pinPageHead\(t, off\)/, '')), 'fit.js: page-level sticky table headers are pinned under the app bar');
ok(/top >= 0 && top < off - 0\.5/.test(FIT), 'fit.js: only a sticky header ABOVE the bar is moved (a page sticking lower keeps its value)');
ok(/data-agfit-d/.test(FIT) && !/h\.offsetParent === t \? h\.offsetTop/.test(FIT), 'fit.js: the thead shift is measured from rects minus the applied shift, not offsetTop (flipped every frame)');
ok(!/catch\s*\(\s*\w*\s*\)\s*\{\s*\}/.test(FIT), 'fit.js: no silent catch');

/* 3. Shared rail: a page-level rule must not reach the rail's links or status dots. */
ok(!/(^|[}\s;])nav a\s*\{[^}]*padding[^}]*!important/.test(read('ami-heatmap.html')), 'ami-heatmap.html: its dense `nav a` padding no longer hits the rail ("Hme", "stlook")');
const RAIL = read('js/rail.js');
ok(/\/\^\(blocked\|paper\|research\)\$\/i\.test\(p\.s\)/.test(RAIL), 'rail.js: only blocked/paper/research become a status class (no bare `score` class for a page rule to stretch)');

/* 4. Dashboard: the `.hlm` metric grid also matched the H/L-mapping table (class "chain mq hlm") and turned it
      into a 3-column grid; tall-pane tabs left a ~280 px gap; two columns on a phone squeezed a pane to ~30 px. */
const DASH = read('dashboard.html');
ok(/table\.chain\.hlm\{ display:table/.test(DASH), 'dashboard.html: the H/L mapping table renders as a table');
ok(/grid-template-rows:auto 1fr !important/.test(DASH), 'dashboard.html: the tall pane no longer pushes a gap into row 1');
ok(/@media \(max-width:900px\)\{\s*html\[data-dash-tab\] \.wrap-cols\[data-fit\]\{ grid-template-columns:minmax\(0,1fr\) !important/.test(DASH), 'dashboard.html: one column below 900 px');

/* 5. Height-dependent drawings: news-diagram D1/D3 have a fixed drawing box (not "whatever the row leaves")
      and no longer stretch to the D4 list height. */
const ND = read('news-diagram.html');
ok(/#d1 \.pb,#d3 \.pb\{height:clamp\(340px,56vh,640px\)/.test(ND), 'news-diagram.html: D1/D3 drawing boxes have a fixed height');
ok(/#d1,#d3\{align-self:start;position:sticky;top:calc\(var\(--workspace-offset/.test(ND), 'news-diagram.html: D1/D3 keep their own height (no 2,000 px empty panes)');

/* 6. Overlap and light-theme readability. */
ok(/\.safe\{ position:static/.test(read('quant.html')), 'quant.html: the market badge is in the flow (was on top of the TODAY stat)');
const PS = read('pattern-signals.html');
ok(!/instColor\(i\)\{[^}]*#[0-9a-f]{6}/i.test(PS) && /html\[data-theme="light"\]\{ --ps-nifty/.test(PS), 'pattern-signals.html: instrument colours have a light-theme value');
ok(!/input,select\{ background:#0a111d/.test(read('chart-any.html')), 'chart-any.html: the symbol box is not hard-coded dark in the light theme');
ok(!/input\{background:#0c1420/.test(read('watchlists.html')), 'watchlists.html: inputs are not hard-coded dark in the light theme');
const MD = read('market-data.html');
ok(!/v == null \? '-'/.test(MD) && !/\$\{fmt\(ind\.momentumPct\)\}%/.test(MD), 'market-data.html: a missing value reads "—", never "-" or "-%"');
ok(/td\.right\.mono\{white-space:nowrap\}/.test(read('ai-report.html')), 'ai-report.html: P&L cells do not break "+" from the amount on a phone');

/* 7. T126 payoff leg builder: a stack of cards when the Legs pane is narrow (phone), a table when wide; no select
      shrinks to its arrow (measured before: 35-54 px at 390, 22-33 px at 1366 — values "s", "I", "225"). */
const PO = read('payoff.html');
ok(/\.legs-pane\{ container-type:inline-size; container-name:legs; \}/.test(PO) && /<section class="pane legs-pane">/.test(PO), 'payoff.html: the Legs pane is a size container');
ok(/@container legs \(max-width:579px\)\{/.test(PO) && /\.legs-tbl tr\{ display:grid; grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/.test(PO), 'payoff.html: narrow Legs pane → each leg is a 2-column card');
ok(/\.legs-tbl td select,\.legs-tbl td input[^{]*\{ width:100%; min-width:0; min-height:34px/.test(PO), 'payoff.html: card selects/inputs are full-width, min-width:0, ≥32 px tall');
ok(/td\.c-side select\{ width:auto; min-width:62px/.test(PO) && /td\.c-strike select\{ width:auto; min-width:78px/.test(PO), 'payoff.html: desktop table selects keep a min width (value never cut to the arrow)');
ok(/td\[data-l\]::before\{ content:attr\(data-l\)/.test(PO) && ['Buy / sell', 'CE / PE', 'Strike', 'Lots', 'Fill', 'Spread', 'Bid', 'Ask', 'IV %'].every(l => PO.includes(`data-l="${l}"`)), 'payoff.html: every card field is labelled');
ok(!/style="width:5[28]px"/.test(PO) && /grid-template-columns:minmax\(380px,5fr\) minmax\(420px,4fr\)/.test(PO), 'payoff.html: no fixed inline input widths; legs column wide enough for the table at 1366');
ok(/id="legsBody"/.test(PO) && /\/api\/strategy\/payoff`/.test(PO) && /\/api\/strategy\/payoff\/prefill/.test(PO), 'payoff.html: legsBody id and payoff endpoints unchanged');

console.log(`\n${pass} passed`);
