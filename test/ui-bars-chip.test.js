/**
 * ui-bars-chip — T141: the SAMPLED / WS / OFFICIAL chip, from the payload's `bars` field only (docs/233 §T141).
 * Run: node test/ui-bars-chip.test.js
 *
 * @test:regression @test:unit
 *
 *   · public/js/bars-chip.js maps 'sampled' → amber SAMPLED, 'ws-trades' / 'ws' → WS, 'official' → OFFICIAL;
 *     missing / null / a number (official routes send a COUNT in `bars`) / an unknown string → NO chip;
 *   · the tooltip quotes the payload's own <field>Why, and the 0–0.6 % gap only with its date (2026-10-12);
 *   · every page that fetches a route labelled by S1's T78 (docs/198 §60 table, encoded below) calls BarsChip
 *     and loads /js/bars-chip.js; no page hardcodes the chip text;
 *   · every file in public/ that names a labelled route is either wired here or listed as an exclusion with a reason.
 *   Fixture payloads below are FIXTURES shaped like the live replies of 2026-10-13 00:1x IST — nothing talks to the server.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const BC = require(path.join(PUB, 'js', 'bars-chip.js'));

console.log('ui-bars-chip (T141: payload bars → SAMPLED / WS / OFFICIAL chip; every labelled page wired)');

// ── mapping ─────────────────────────────────────────────────────────────────
ok(BC.kindOf('sampled') === 'sampled' && BC.kindOf(' Sampled ') === 'sampled', "'sampled' → sampled");
ok(BC.kindOf('ws-trades') === 'ws' && BC.kindOf('ws') === 'ws', "'ws-trades' / 'ws' → ws");
ok(BC.kindOf('official') === 'official', "'official' → official");
[undefined, null, 0, 412, '', 'broker-history', 'saved', 'mixed', {}, []].forEach((v) =>
  ok(BC.kindOf(v) === null && BC.html(v) === '', 'no chip for ' + JSON.stringify(v === undefined ? 'undefined' : v)));

const s = BC.html('sampled', 'index-option prices from REST chain polls');
ok(/class="bars-chip bars-chip--sampled"/.test(s) && />SAMPLED — highs\/lows can be missed</.test(s), 'sampled → amber chip "SAMPLED — highs/lows can be missed"');
ok(/title="[^"]*Server says: index-option prices from REST chain polls/.test(s), 'the tooltip quotes the payload barsWhy');
ok(/2026-10-12/.test(s) && /0–0\.6 %/.test(s) && /INDEX-OPTION/.test(s), 'the 0–0.6 % gap appears only with its date and scope');
ok(/>WS candles</.test(BC.html('ws-trades')) && !/2026-10-12/.test(BC.html('ws-trades')), 'ws → "WS candles", no gap note');
ok(/>OFFICIAL</.test(BC.html('official')) && /bars-chip--official/.test(BC.html('official')), 'official → quiet "OFFICIAL"');
ok(/>SAMPLED</.test(BC.html('sampled', null, { compact: true })), 'compact → "SAMPLED" (per-row chips)');
ok(/>CE\/PE pane · SAMPLED — highs/.test(BC.html('sampled', null, { prefix: 'CE/PE pane' })), 'prefix names the pane');
ok(!/<script>/.test(BC.html('sampled', '<script>x</script>')) && /&lt;script&gt;/.test(BC.html('sampled', '<script>x</script>')), 'a backend why is escaped');

// ── fixture payloads (FIXTURE — shapes of the live replies) ─────────────────
const FIX = {
  optAtLow: { ok: true, inst: 'NIFTY', bars: 'sampled', barsWhy: 'index-option prices from REST chain polls (data/opt-candles, session H/L tracker) — sampled, not every trade', rows: [] },
  strikeOfficial: { ok: true, inst: 'NIFTY', source: 'broker-history', bars: 'official', candles: [] },
  strikeSaved: { ok: true, inst: 'NIFTY', source: 'saved', bars: 'sampled', candles: [] },
  multiconfirmClosed: { instrument: 'NIFTY', signal: 'WAIT', state: 'MARKET_CLOSED' },   // the closed branch sends no label
  chartCandles: { ok: true, bars: 412 },                                                  // official routes: bars is a COUNT
  emaCross: { ok: true, candleBars: 'sampled', candleBarsWhy: 'the live 5-min candles shown here are quote samples (display only)' },
  alertRows: [{ id: 'a', bars: 'ws-trades' }, { id: 'b', bars: 'official' }, { id: 'c', bars: 'sampled' }, { id: 'd', bars: null }]
};
ok(/bars-chip--sampled/.test(BC.of(FIX.optAtLow)), 'opt-at-low fixture → SAMPLED');
ok(/bars-chip--official/.test(BC.of(FIX.strikeOfficial)) && /bars-chip--sampled/.test(BC.of(FIX.strikeSaved)), 'strike-chart: broker-history → OFFICIAL, saved → SAMPLED (from bars, not source)');
ok(BC.of(FIX.multiconfirmClosed) === '' && BC.of(FIX.chartCandles) === '' && BC.of(null) === '' && BC.of(undefined) === '', 'missing label / count / no payload → no chip');
ok(/bars-chip--sampled/.test(BC.of(FIX.emaCross, { field: 'candleBars' })) && /quote samples/.test(BC.of(FIX.emaCross, { field: 'candleBars' })), "field 'candleBars' reads candleBars + candleBarsWhy");
ok(FIX.alertRows.map((a) => BC.kindOf(a.bars)).join(',') === 'ws,official,sampled,', 'per-alert rows: ws / official / sampled / none');
ok(BC.pick([null, { ok: false }, FIX.optAtLow]) === FIX.optAtLow && BC.pick([null, FIX.chartCandles]) === null, 'pick → first payload with a known label, else null');

// ── mount / after with a minimal DOM stub ───────────────────────────────────
(function () {
  const mk = (tag) => ({ tag, className: '', innerHTML: '', children: [], parentNode: null, nextElementSibling: null, nextSibling: null,
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    insertBefore(c) { c.parentNode = this; this.children.push(c); return c; } });
  const host = mk('div'), head = mk('head');
  global.document = { head, documentElement: head, getElementById: (id) => (id === 'host' ? host : id === 'bars-chip-css' ? null : null), createElement: mk };
  const out1 = BC.mount('host', FIX.optAtLow);
  ok(out1 && host.children.length === 1 && host.children[0].className === 'bars-chip-slot' && /SAMPLED/.test(host.children[0].innerHTML), 'mount puts the chip in a slot at the end of the host');
  BC.mount('host', FIX.multiconfirmClosed);
  ok(host.children.length === 1 && host.children[0].innerHTML === '', 'a later payload with no label empties the slot (no stale chip)');
  delete global.document;
})();

// ── every page that fetches a labelled route calls the helper ──────────────
/* docs/198 §60 table (S1 T78) → the public/ files that read each route (grep 2026-10-13). */
const ROUTES = {
  '/api/opt-at-low': ['capture.html'],
  '/api/hl-alerts': ['dashboard.html'],
  '/api/early-signals': [],
  '/api/strike-chart': ['strike-history.html'],
  '/api/multiconfirm/': ['dashboard.html'],
  '/api/gamma-blast/v2': ['dashboard.html', 'gamma-blast.html'],
  '/api/market-data/indicators': ['market-data.html'],
  '/api/alerts-engine/': ['alerts.html', 'home.html', 'js/iv-oi-ema-view.js'],
  '/api/iv-oi-ema/': ['home.html', 'js/iv-oi-ema-view.js', 'js/ui-chart.js'],
  '/api/writing-flow/': ['chart-any.html', 'writing-board.html', 'js/ui-chart.js'],
  '/api/blast-watch': ['blast-watch.html', 'master-task.html'],
  '/api/stock-hl': ['home.html', 'stock-hl.html'],
  '/api/orb-scanner/ema-cross': ['orb-scanner.html'],
  '/api/buylow/status': [], '/api/trend-ride/status': [], '/api/signal/': [], '/api/index-chain/latest': [], '/api/feed/index-chains': ['data-panel.html', 'js/feed-index-chains.js']   // T139 feed health card
};
/* Files that name a labelled route but show no panel built from it (reason kept with the exclusion). */
const EXCLUDED = {
  'fno-suite.html': 'names /api/iv-oi-ema/table in a heading: table rows only, no candle/high/low panel',
  'js/fno-suite.js': '/api/iv-oi-ema/table screener rows - not a labelled bars panel',
  'js/dhan-live-options.js': 'reads /api/index-chain/latest chain rows (OI/LTP/IV); no sampled-bars panel built from it',
  'js/system-map.js': 'the system map probes routes for up / down only — it renders no candle, high or low',
  'js/gb2-alert.js': 'a toast that beeps on a gamma-blast score; the dashboard / gamma-blast panels carry the chip',
  'js/ui-help.js': 'help text only', 'js/learning-panel.js': '/api/iv-oi-ema/learning — not a labelled route',
  'js/reversal-stats.js': '/api/iv-oi-ema/reversal/stats — not a labelled route', 'js/writing-overlay.js': 'converts a writing-flow answer the caller already holds (ui-chart / chart-any carry the chip)',
  'ema-scanner.html': 'names /api/opt-at-low in a comment; reads /api/option-atl (official, bars is a count)',
  'chart.html': 'RETIRED page (ui-qa): scripts are type="text/plain" — strike-history.html carries the strike-chart chip',
  'signals4.html': 'RETIRED page (ui-qa): scripts are type="text/plain" — no live page reads /api/early-signals today',
  'command.html': 'RETIRED page (ui-qa): every page script is type="text/plain" and never runs — dashboard.html carries the multiconfirm chip',
  'js/ema-latency.js': 'latency note from the ema-cross payload; orb-scanner.html carries the chip',
  'js/age-chip.js': 'T143 age / computing chip: names the T40 cached routes in its header only; capture.html carries the bars chip',
  'day-report.html': 'end-of-day summary table from /api/stock-hl (best capture + alert time per stock): no candle / high-low panel; stock-hl.html carries the chip',
  'dhan-data.html': 'Dhan Data Map (owner 28-11): reads route status only (lane counts, sweep time, chain ages) to show which Dhan feed is alive; no candle / high-low panel, the linked pages carry the chip'
};
const wired = new Set();
for (const [route, files] of Object.entries(ROUTES)) for (const f of files) {
  const src = read(f);
  ok(src.indexOf(route) >= 0, f + ' reads ' + route);
  ok(/BarsChip\.(of|html|mount|after)\(/.test(src) || /barsChip\(/.test(src), f + ' renders the chip from the payload (BarsChip.*)');
  wired.add(f);
}
const PAGE_OF_JS = { 'js/iv-oi-ema-view.js': 'iv-oi-ema.html', 'js/feed-index-chains.js': 'data-panel.html' };
for (const f of wired) {
  if (f.endsWith('.html')) ok(/<script src="\/js\/bars-chip\.js"><\/script>/.test(read(f)), f + ' loads /js/bars-chip.js');
  else if (PAGE_OF_JS[f]) ok(/\/js\/bars-chip\.js/.test(read(PAGE_OF_JS[f])), PAGE_OF_JS[f] + ' loads /js/bars-chip.js before ' + f);
}
ok(/script\[src\^="\/js\/bars-chip\.js"\]/.test(read('js/ui-chart.js')) && /function barsChip\(p, o\) \{ return window\.BarsChip \?/.test(read('js/ui-chart.js')), 'the shared drawer (ui-chart.js) loads bars-chip.js itself and shows no chip until it has it');

// sweep: any public file naming a labelled route must be wired or excluded
const all = [];
(function walk(d, rel) { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
  if (e.isDirectory()) { if (e.name === 'js') walk(path.join(d, e.name), rel + e.name + '/'); continue; }
  if (/\.(html|js)$/.test(e.name)) all.push(rel + e.name);
} })(PUB, '');
const routeRe = new RegExp(Object.keys(ROUTES).map((r) => r.replace(/[/.]/g, (c) => '\\' + c)).join('|'));
const stray = all.filter((f) => f !== 'js/bars-chip.js' && routeRe.test(read(f)) && !wired.has(f) && !EXCLUDED[f]);
ok(stray.length === 0, 'every public file naming a labelled route is wired or excluded with a reason' + (stray.length ? ' — stray: ' + stray.join(', ') : ''));

// never hardcoded
const hard = all.filter((f) => f !== 'js/bars-chip.js' && /SAMPLED — highs\/lows can be missed|bars-chip--sampled/.test(read(f)));
ok(hard.length === 0, 'no page hardcodes the chip text or class' + (hard.length ? ' — ' + hard.join(', ') : ''));
ok(!/try\s*\{/.test(read('js/bars-chip.js')) && !/catch\s*\(/.test(read('js/bars-chip.js')), 'bars-chip.js has no catch at all (nothing silent)');
ok(!/telegram/i.test(read('js/bars-chip.js')), 'no Telegram in the helper');

console.log('\n' + pass + ' passed');
