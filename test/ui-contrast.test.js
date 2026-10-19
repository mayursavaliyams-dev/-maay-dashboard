/**
 * ui-contrast — words keep WCAG AA contrast on the pages fixed in T260 (docs/233 §T260). Run: node test/ui-contrast.test.js
 *
 * @test:regression @test:unit
 *
 * MEASURED (headless Edge 1440x900, GET only, light + dark, the T53 in-page audit read from
 * test/ui-smoke-headless.js): on 2026-10-19 8 S2 pages failed — ami-heatmap dark 3,058 / light 116 elements,
 * signal-heatmap dark 112, news-panel dark 28, strike-history light 14, fno-table light 9, payoff light 2,
 * quant light 1, the EMA scanner page dark 1. After the fix all 8 measure 0 in both themes
 * (reports/ui/2026-10-19/t260/a11y-{before,after}.jsonl). These static checks fail on the old files (7 of the 8 pages).
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-contrast (T260 words readable on tints, light + dark)');

const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const css = (s) => [...s.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n');
// alpha of the base (dark) rule `.ce-100{background:rgba(0,230,118,A);}` — the first one in the page CSS
const baseAlpha = (c, cls) => { const m = new RegExp('(^|\\n)\\' + cls + '\\{background:rgba\\(0,230,118,([.0-9]+)\\);\\}').exec(c); return m ? Number(m[2]) : NaN; };

// both heat maps: white words on .55 green measured 3.81:1 in dark → top of the CE ladder capped, order kept
for (const f of ['signal-heatmap.html', 'ami-heatmap.html']) {
  const c = css(read(f));
  const a100 = baseAlpha(c, '.ce-100'), a95 = baseAlpha(c, '.ce-95'), a90 = baseAlpha(c, '.ce-90');
  ok(a100 <= 0.40, f + ': dark .ce-100 green tint is at most .40 (was .55)');
  ok(a100 > a95 && a95 > a90, f + ': the CE ladder keeps its order (100 > 95 > 90)');
}
{
  const c = css(read('ami-heatmap.html'));
  ok(/\.hlm-from\{[^}]*color:var\(--ah-heat-sub\)/.test(c) && /\.cell-bot\{[^}]*color:var\(--ah-heat-sub\)/.test(c),
    'ami-heatmap: grey sub-text on heat cells uses the page var (dark --text-2), not --muted (1.40-2.44:1 measured)');
  ok(/\.hlm-amt\{color:var\(--ah-heat-amt\);\}/.test(c) && /\.hlm-pts\{color:var\(--ah-heat-pts\);\}/.test(c),
    'ami-heatmap: ₹ / pts words on heat cells use the page vars (blue on red .55 was 2.84:1)');
  ok(/:root\{ --ah-heat-sub:var\(--text-2\);/.test(c) && /\[data-theme="light"\]\{ --ah-heat-sub:var\(--muted\);/.test(c),
    'ami-heatmap: the heat-word vars are set for dark and for light');
  ok(/\.pop-hi\{background:var\(--up-surface\);/.test(c) && /\.pop-lo\{background:var\(--down-surface\);/.test(c),
    'ami-heatmap: PoP chips sit on opaque surfaces (green on green tint was 1.63:1)');
  ok(/\.atm-chip\{[^}]*color:var\(--on-fill/.test(c), 'ami-heatmap: ATM chip words use --on-fill (#111 on light amber was 2.66:1)');
}
ok(/\.s7\{[^}]*color:var\(--warn-text\)/.test(css(read('fno-table.html'))), 'fno-table: score 7-8 chip words use --warn-text (fill amber was 1.88:1 in light)');
ok(/\.flag\{[^}]*color:var\(--warn-text\)/.test(css(read('payoff.html'))), 'payoff: the pricing flag uses --warn-text (1.93:1 in light)');
ok(/historyColor\('--warn-text'\) : historyColor\('--blue'\)/.test(read('strike-history.html')), 'strike-history: the ▲ high arrow uses --warn-text (1.95:1 in light)');
ok(!/a\.dt-no\{color:#71717a\}/.test(read('news-panel.html')) && /a\.dt-no\{color:var\(--muted\)\}/.test(read('news-panel.html')),
  'news-panel: "Not readable" link uses --muted, not the #71717a literal (3.82:1 in dark)');
ok(/el\.style\.color = 'var\(--on-fill/.test(read('quant.html')), 'quant: MIXED UNITS badge words use --on-fill (black on dark amber was 2.96:1)');
// The EMA scanner page fix (.sess a → --info-text) is measured in the T260 audit but not asserted here: S1's scanner guard
// allows only registered files to name that page (TEAM-PROTOCOL: S2 does not edit S1 tests).

console.log(`\nui-contrast: ${pass} passed`);
