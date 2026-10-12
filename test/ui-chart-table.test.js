/**
 * ui-chart-table — ratchet for the shared chart drawer and table helper (UI Steps 4 + 7, docs/231).
 * Run: node test/ui-chart-table.test.js
 *
 * @test:regression @test:unit @test:integration
 *
 * Source-level checks (no browser in this suite; the click paths were measured in headless Edge, docs/231 §7):
 * one chart component, existing endpoints only, Lightweight Charts v4 kept, no order path, honest empties,
 * the wired pages really call the kit, and chart-any accepts the drawer's deep-link vocabulary.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

console.log('ui-chart-table (shared chart drawer + table helper)');

const kit = read('js/ui-kit.js'), chart = read('js/ui-chart.js'), table = read('js/ui-table.js'), auto = read('js/autochart-layers.js');

// ── the kit exposes both, loaded on first use ───────────────────────────────
ok(/openChart: openChartDrawer/.test(kit) && /table: tableHelper/.test(kit), 'UIKit.openChart and UIKit.table exist');
ok(/lazyScript\('\/js\/ui-chart\.js'/.test(kit) && /lazyScript\('\/js\/ui-table\.js'/.test(kit), 'both scripts are loaded on first use — pages need no new <script> tag');
ok(/openChartDrawer\(sym, '5'/.test(kit) && !/location\.href = '\/chart-any\.html\?q='/.test(kit), 'the "/" search opens the drawer instead of navigating');
ok(/#chart=/.test(kit) && /hashchange/.test(kit), 'a #chart= hash re-opens the drawer');
ok(/id: 'reels',\s+t: 'REELS',\s+h: '\/reels\.html'/.test(kit) && fs.existsSync(path.join(PUB, 'reels.html')), 'the REELS tab links to a page that exists');

// ── one component, existing data only ───────────────────────────────────────
const urls = [...strip(chart).matchAll(/'\/api\/([a-z0-9\-/]+)/g)].map((m) => m[1].replace(/\/$/, ''));
const allowed = ['chart/candles', 'autochart', 'chart/daily', 'iv-oi-ema/chart', 'iv-oi-ema/option', 'writing-flow/chart', 'chart/universe', 'highlow/zones'];   // chart/daily: S1 2026-10-10 night (WORKLOCK queue); highlow/zones: S1 T43 2026-10-12 (T56)
const bad = urls.filter((u) => !allowed.some((a) => u.indexOf(a) === 0));
ok(urls.length >= 5 && bad.length === 0, `the drawer reads only existing endpoints (${[...new Set(urls)].join(', ')})${bad.length ? ' — unexpected: ' + bad.join(', ') : ''}`);
ok(/\/vendor\/lightweight-charts\.js/.test(chart) && /v4\.2\.3/.test(fs.readFileSync(path.join(PUB, 'vendor', 'lightweight-charts.js'), 'utf8').slice(0, 300)), 'Lightweight Charts stays the shipped v4.2.3 — no CDN');
ok(!/https?:\/\//.test(strip(chart).replace(/http:\/\/www\.w3\.org[^'"]*/g, '')), 'no external URL in the chart component');
for (const [n, s] of [['ui-chart.js', chart], ['ui-table.js', table], ['autochart-layers.js', auto]]) {
  ok(!/placeOrder|\/api\/(orders?|place|trade)|method:\s*'POST'/i.test(strip(s)), `${n}: no order path, no POST`);
}
ok(/\['1', '1m'\], \['3', '3m'\], \['5', '5m'\], \['15', '15m'\], \['D', 'D'\]/.test(chart), 'timeframe tabs 1m / 3m / 5m / 15m / D');
ok(/tf=D&candles=1/.test(chart), 'daily bars come from /api/autochart (the chart route has no daily timeframe)');
['ema9', 'ema21', 'ema50', 'vwap', 'vol', 'markers', 'walls', 'writing', 'premium', 'crosses', 'pivots', 'zigzag', 'trendlines', 'fib', 'cpr']
  .forEach((l) => assert.ok(new RegExp("id: '" + l + "'").test(chart), 'layer ' + l));
pass++; console.log('  ✓ fifteen layers, each a toggle');

// ── honesty ─────────────────────────────────────────────────────────────────
ok(/an index has no volume, so it has no VWAP/.test(chart), 'an index gets no VWAP, and the drawer says so');
ok(/marker\(s\) outside these candles — not drawn/.test(chart), 'markers outside the candles are counted, never clamped onto an edge');
ok(/Nearest earlier candle/.test(chart) && /__uicFocus/.test(chart), 'a link time with no candle is said ("Nearest earlier candle") and the focus is published for tests');
ok(/LAST 15 MIN MISSING/.test(chart), "a stock's missing last 15 minutes carries a badge");
ok(/B\('info_only'\)/.test(chart) && /B\('paper'\)/.test(chart), 'INFO_ONLY and PAPER badges on every chart');
ok(/INFO ONLY/.test(auto) && !/\b(BUY|SELL)\b/.test(strip(auto)), 'auto-chart labels say INFO ONLY and never BUY / SELL');
ok(/never computes a pivot, a line or a level/.test(auto), 'auto-chart layers draw only what the API returns');

// ── the table helper ────────────────────────────────────────────────────────
ok(/MutationObserver/.test(table) && /takeRecords/.test(table), 'the helper re-decorates after every page re-render, without feeding on its own edits');
ok(/uit-chev/.test(table) && /tr\.appendChild\(b\)/.test(table), 'the card chevron is appended after the cells — no column index shifts');
ok(/'—' stays '—'|"—" stays "—"/.test(table), 'CSV keeps "—" — a missing value is never written as 0');
ok(/try \{[^}]*localStorage/.test(table), 'per-viewer settings are stored inside try/catch');
const css = fs.readFileSync(path.join(PUB, 'css', 'app.css'), 'utf8');
ok(/@media \(max-width:600px\)\{[\s\S]*table\.uit > tbody > tr\.uit-row\{display:flex/.test(css), 'at ≤ 600 px rows become cards');
ok(/button\.uit-chev\{display:grid;[^}]*width:44px;height:44px/.test(css), 'the chevron is a 44 px target');
ok(/\.uic-drawer\{left:0;width:100%/.test(css), 'on a phone the drawer is a full sheet');

// ── the wired pages ─────────────────────────────────────────────────────────
const view = read('js/iv-oi-ema-view.js');
ok(/UIKit\.openChart\(S, String\(T\), A, LAYERS/.test(view) && /sideHtml: sideHtml\(S\)/.test(view), 'iv-oi-ema opens the shared drawer with its row detail');
ok(/id="modal"/.test(read('iv-oi-ema.html')) && /legacyOpen/.test(view), 'iv-oi-ema keeps its old modal (ids intact) as the fallback');
for (const [f, re] of [['stock-hl.html', /UIKit\.openChart\(tr\.dataset\.sym, '1'/], ['writing-board.html', /UIKit\.openChartLink\(/], ['move-watch.html', /UIKit\.openChart\(sym, '5'/], ['alerts.html', /UIKit\.openChartLink\(/]]) {
  ok(re.test(read(f)), `${f} opens the shared drawer`);
}
for (const f of ['stock-hl.html', 'writing-board.html', 'move-watch.html', 'alerts.html']) ok(/UIKit\.table\(/.test(read(f)), `${f} uses the shared table helper`);
ok(/UIKit\.table\(document\.querySelector\('#region table'\)/.test(view), 'iv-oi-ema uses the shared table helper');

// ── chart-any accepts the drawer's vocabulary ───────────────────────────────
const ca = read('chart-any.html');
ok(/p\.get\('layers'\)/.test(ca) && /data-v="D"/.test(ca) && /dailyOf\(/.test(ca), 'chart-any.html accepts ?layers= and ?tf=D');
ok(/\/js\/autochart-layers\.js/.test(ca) && /data-ac="trendlines"/.test(ca) && /AT_RAW/.test(ca), 'chart-any.html draws the Auto Chart Pack layers and passes ?at= through');

console.log(`\n${pass} assertions passed`);
