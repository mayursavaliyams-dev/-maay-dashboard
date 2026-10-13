/**
 * ui-reaction-ladder — results-watch.html shows S1's reaction ladder as sent (T217, docs/233 §T217).
 * Run: node test/ui-reaction-ladder.test.js
 *
 * @test:unit
 *
 * S1 (owner session) MAILBOX 2026-10-13 23:2x: reaction-ladder.js LIVE (restart 23:24) — ICICIGI 14-15 Oct,
 * 27 OCT 2026, ATM ±3; GET /api/reaction-ladder/status; "S2: optional row on the results-watch page".
 * One muted line above the board: config as sent, active today, runs / errors / last run; 404 or no config → no line.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-reaction-ladder (results-watch reaction ladder line)');

const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'results-watch.html'), 'utf8');
const a = page.indexOf('  function ladderHtml(b) {'), z = page.indexOf('  function loadLadder() {');
ok(a > 0 && z > a, 'results-watch.html defines ladderHtml + loadLadder');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dash = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));
const hm = (iso) => 'T(' + iso + ')';
// eslint-disable-next-line no-new-func
const ladderHtml = new Function('esc', 'dash', 'hm', page.slice(a, z) + '\nreturn ladderHtml;')(esc, dash, hm);

// live answer 2026-10-13 23:4x (trimmed)
const live = { ok: true, day: '2026-10-13', config: [{ symbol: 'ICICIGI', from: '2026-10-14', to: '2026-10-15', expiry: '2026-10-27', strikesEachSide: 3, why: 'owner 2026-10-13: board meeting (results) 14-Oct' }],
  activeToday: [], timer: true, state: [], stats: { runs: 23, added: 0, errors: 0, lastError: null, lastRunAt: '2026-10-13T18:17:05.002Z' } };
const h = ladderHtml(live);
ok(/<b>ICICIGI<\/b> 2026-10-14 → 2026-10-15 · expiry 2026-10-27 · ATM ±3/.test(h), 'config row as sent (symbol, from → to, expiry, ATM ±N)');
ok(/title="owner 2026-10-13: board meeting \(results\) 14-Oct"/.test(h), 'the backend why is the tooltip');
ok(/active today: none/.test(h), 'activeToday [] → "none"');
ok(/runs 23, errors 0/.test(h), 'errors 0 stays 0 (a real count), runs as sent');
ok(/last run T\(2026-10-13T18:17:05\.002Z\)/.test(h), 'last run through the page IST formatter');
ok(/INFO ONLY/.test(h), 'labelled INFO ONLY');
ok(/active today: ICICIGI/.test(ladderHtml({ ...live, activeToday: [{ symbol: 'ICICIGI', expiry: '2026-10-27' }] })), 'active rows named by symbol');
ok(/runs —, errors —/.test(ladderHtml({ ...live, stats: {} })) && /last run —/.test(ladderHtml({ ...live, stats: {} })), 'missing stats → "—", never 0');
ok(ladderHtml({ ...live, config: [] }) === '' && ladderHtml(null) === '', 'no config / no body → empty (line hidden)');
ok(!/<script/.test(ladderHtml({ ...live, config: [{ symbol: '<script>x', why: '"><img>' }] })), 'values escaped');
ok(/if \(r\.state === 'notmounted'\) \{ el\.hidden = true; return; \}/.test(page), '404 → no line (optional backend)');
ok(/<div class="rlad" id="rlad" role="note" hidden><\/div>\s*<div class="main" data-fit/.test(page), 'line sits above the data box, outside the [data-fit] sideways box');

console.log(`\n${pass} passed`);
