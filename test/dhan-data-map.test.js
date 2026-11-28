'use strict';
// @test:unit @test:regression
/* test/dhan-data-map.test.js — owner 28-11-2026 "Dhan Data Map": route + page static checks (no network, no server) */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const M = require('../dhan-data-map.js');
const routes = {};
M.mount({ get: (p, h) => { routes[p] = h; } });
ok(Object.keys(routes).join() === '/api/dhan-data/lanes', 'one GET route, nothing else');
let body = null; routes['/api/dhan-data/lanes']({}, { status() { return this; }, json(b) { body = b; } });
ok(body && body.ok === true && body.lanes && typeof body.lanes === 'object', 'answers the in-process lane stats (read only)');
const h = fs.readFileSync(path.join(__dirname, '..', 'public', 'dhan-data.html'), 'utf8');
ok(!/method\s*:\s*['"](POST|PUT|DELETE)/i.test(h), 'page is GET only');
for (const e of ['/v2/optionchain', '/v2/marketfeed/quote', '/v2/charts/intraday', '/v2/charts/historical', '/v2/charts/rollingoption', '/v2/data/newsheadline', '/v2/data/marketmovers', '/v2/orders'])
  ok(h.includes(e), `inventory lists ${e}`);
ok(/WebSocket/.test(h) && /scrip-master/.test(h), 'inventory lists the WebSocket feed and the scrip master');
ok(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rail.js'), 'utf8').includes("'/dhan-data.html'"), 'rail lists the page');
const dn = fs.readFileSync(path.join(__dirname, '..', 'tools', 'dhan-news.js'), 'utf8');
ok((dn.match(/path\.resolve\(dir\) === path\.resolve\(DIR\(\)\)/g) || []).length === 2, 'dhan-news exports the live snapshot only from the real store (poll + backfill)');
console.log(`\n${n} assertions passed`);
