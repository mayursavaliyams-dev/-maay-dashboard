/**
 * ui-expiry-live — oi.html and pattern-signals.html show the contract names S1 now sends (T203, docs/233 §T203).
 * Run: node test/ui-expiry-live.test.js
 *
 * @test:unit
 *
 * S1 T177 (e6a50f8b … 65df399e, live after the 2026-10-13 23:24 restart): /api/oi-signals rows and
 * /api/pattern-signals reco legs carry contractName + expiryDate (+ securityId). Live check 23:3x: the two pages
 * dropped those fields and still showed 8 + 20 names as "(expiry unknown)". Rows below are live answers (trimmed).
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-expiry-live (T177 contract names on oi + pattern-signals)');

const PUB = path.join(__dirname, '..', 'public');
const ctx = {}; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(PUB, 'js', 'contract-name.js'), 'utf8'), ctx, { filename: 'contract-name.js' });
const C = ctx.agContract;

// pattern-signals.html legCn
const ps = fs.readFileSync(path.join(PUB, 'pattern-signals.html'), 'utf8');
const line = ps.split('\n').find((l) => l.startsWith('function legCn('));
ok(!!line, 'pattern-signals.html defines legCn');
// eslint-disable-next-line no-new-func
const legCn = new Function(line + '\nreturn legCn;')();

const buy = { strike: 73000, type: 'CE', ltp: 499.85, action: 'BUY', contractName: 'SENSEX 15 OCT 2026 CE 73000.00', expiryDate: '2026-10-15', underlying: 'SENSEX', optionType: 'CE', securityId: '1111226', contractNameSource: 'dhan-master' };
ok(C.text(legCn(buy, 'SENSEX')) === 'SENSEX 15 OCT 2026 CE 73000.00', 'live leg with contractName → the name as sent');
ok(!/expiry unknown/.test(C.text(legCn(buy, 'SENSEX'))), 'live leg is no longer "(expiry unknown)"');
ok(legCn(buy, 'SENSEX').securityId === '1111226', 'securityId passed on (Broker deep link)');
const noName = { strike: 22700, type: 'CE', expiryDate: '2026-10-27' };
ok(/27 OCT 2026/.test(C.text(legCn(noName, 'NIFTY'))), 'leg with expiryDate only → name built from it');
const old = { strike: 22700, type: 'CALL' };
ok(/expiry unknown/.test(C.text(legCn(old, 'NIFTY'))), 'old leg without expiry → still honestly "(expiry unknown)", nothing guessed');
ok(/ CE /.test(C.text(legCn(old, 'NIFTY'))), 'CALL → CE kept');

// oi.html signal row
const oi = fs.readFileSync(path.join(PUB, 'oi.html'), 'utf8');
ok(/agContract\.html\(\{ contractName: s\.contractName, symbol: INST, type: s\.type, strike: s\.strike, expiry: s\.expiryDate \|\| d\.expiry, securityId: s\.securityId \}\)/.test(oi),
  'oi.html signal row passes contractName, expiryDate (else the body expiry) and securityId');
const row = { strike: 22700, type: 'PE', contractName: 'NIFTY 13 OCT 2026 PE 22700.00', expiryDate: '2026-10-13' };
ok(C.text({ contractName: row.contractName, symbol: 'NIFTY', type: row.type, strike: row.strike, expiry: row.expiryDate }) === 'NIFTY 13 OCT 2026 PE 22700.00', 'live oi-signals row → the name as sent');
ok(/13 OCT 2026/.test(C.text({ symbol: 'NIFTY', type: 'PE', strike: 22700, expiry: undefined || '2026-10-13' })), 'row without its own expiryDate → the body expiry');

console.log(`\n${pass} passed`);
