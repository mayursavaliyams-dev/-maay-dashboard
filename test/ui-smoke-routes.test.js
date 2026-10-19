/**
 * ui-smoke-routes — public/_smoke-routes.json lists only live GET routes (T148, docs/233 §T148).
 * Run: node test/ui-smoke-routes.test.js
 *
 * @test:unit @test:regression
 *
 * S1 T136 (c4f67cb7, docs/198 §66) retires GET /api/options/analytics → 410 ROUTE_RETIRED
 * {use:'/api/index-chain/latest', example:'/api/index-chain/latest?inst=SENSEX'} at its next restart.
 * The list still named the old route; it now names the replacement with the query it needs
 * (without ?inst= the route answers 400 by design). Fails on the old file (old route present, new one absent).
 * Static checks only: no server, no network, 0 Dhan calls.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-smoke-routes (public/_smoke-routes.json)');

const ROOT = path.join(__dirname, '..');
const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', '_smoke-routes.json'), 'utf8'));
const SRC = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

ok(Array.isArray(list) && list.length > 100, 'the list is a JSON array (' + list.length + ' routes)');
ok(list.every((r) => typeof r === 'string' && r.startsWith('/api/')), 'every entry is a /api/ path string');
ok(new Set(list).size === list.length, 'no duplicate entries');
ok(list.every((r, i) => i === 0 || list[i - 1] < r), 'entries stay sorted');

/* ── T148: the retired route is gone, its replacement is in ── */
ok(!list.includes('/api/options/analytics'), 'retired /api/options/analytics is not listed (410 after S1 T136)');
ok(list.includes('/api/nifty/options/analytics') && list.includes('/api/banknifty/options/analytics'),
  'the NIFTY / BANKNIFTY analytics routes (not retired) stay listed');
const NEW = '/api/index-chain/latest?inst=SENSEX';
ok(list.includes(NEW), 'replacement ' + NEW + ' is listed');
ok(/app\.get\(['"]\/api\/index-chain\/latest['"]/.test(SRC), 'server.js mounts GET /api/index-chain/latest');
const allowed = SRC.match(/\/api\/index-chain\/latest['"][\s\S]{0,200}?\[([^\]]+)\]\.includes\(inst\)/);
ok(allowed && /'SENSEX'/.test(allowed[1]), 'and the route accepts inst=SENSEX (no 400)');

/* ── every listed path is a route literal in server.js ── */
const missing = list.map((r) => r.split('?')[0])
  .filter((p) => !SRC.includes('"' + p + '"') && !SRC.includes("'" + p + "'") && !SRC.includes('`' + p + '`'));
ok(missing.length === 0, 'every listed path is a quoted route in server.js' + (missing.length ? ' — missing: ' + missing.join(', ') : ''));

console.log(`\nui-smoke-routes: ${pass} passed`);
