'use strict';
// @test:unit @test:regression
/* test/stock-360.test.js — owner 28-11-2026 feature #4 "એક stock = એક page": static checks (no server) */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const P = path.join(__dirname, '..', 'public');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const h = fs.readFileSync(path.join(P, 'stock-360.html'), 'utf8');
const rail = fs.readFileSync(path.join(P, 'js', 'rail.js'), 'utf8');
ok(/\/stock-360\.html/.test(rail), 'rail lists Stock 360');
for (const u of ['/api/move-watch/', '/api/ema-scanner/symbol/', '/api/sources/stock/', '/api/news-ai/stock/']) ok(h.includes(u), `reads ${u}`);
for (const f of ['one-side-coverage', 'dhan-news', 'nse-positioning', 'event-board', 'market-movers', 'alert-capture']) ok(h.includes(`'${f}'`), `reads /${f}.json`);
ok(!/method\s*:\s*['"](POST|PUT|DELETE)/i.test(h) && !/\/order/i.test(h), 'GET only — no POST, no order path');
ok(/ડેટા મળ્યો નથી/.test(h) && /INFO_ONLY/.test(h), 'missing data is named "ડેટા મળ્યો નથી"; page is INFO_ONLY');
ok(/safeUrl/.test(h) && /noopener noreferrer/.test(h) && /replace\(\/\[\^A-Z0-9&-\]\/g/.test(h), 'outside links http(s) only + noopener; the symbol is sanitised');
console.log(`\n${n} assertions passed`);
