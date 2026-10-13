'use strict';
/**
 * T139 wiring (2026-10-13 15:3x) — source-text test of server.js (the route lives inside the server; no boot).
 * Run: node test/index-outages-wiring-t139.test.js
 *
 * @test:regression @test:unit
 *
 * index-outages.js (pure, test/index-outages-t139.test.js 16/16) is fed from the ONE place every broker index chain
 * arrives (_onIndexChainArrival, next to feedHealth.noteChainArrival) and shown on GET /api/feed/index-chains as
 * outagesToday (shape posted to S2 MAILBOX 11:14) + since = the counting start (this process's start; S2 11:38 asked
 * for it: earlier today is NOT measured, which is not 0).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const fnStart = src.indexOf('function _onIndexChainArrival(');
const fnBody = src.slice(fnStart, src.indexOf('\n}', fnStart));
const rStart = src.indexOf("app.get('/api/feed/index-chains'");
const rBody = src.slice(rStart, src.indexOf('\n});', rStart));

ok(/const _idxOut = new \(require\('\.\/index-outages'\)\.IndexOutages\)\(\)/.test(src), 'one IndexOutages instance for the process');
ok(fnStart > 0 && /_idxOut\.note\(k, at\);/.test(fnBody), 'every arrived index chain is noted (same k + at as feed-health)');
ok(fnBody.indexOf('_idxOut.note(k, at)') > fnBody.indexOf('feedHealth.noteChainArrival(k, at, info)'), 'noted right after feed-health, before the recorders');
ok(rStart > 0 && /outagesToday: \{ \.\.\._idxOut\.view\(now\)/.test(rBody), '/api/feed/index-chains answers outagesToday from the module view');
ok(/since: new Date\(_idxOutSince\)\.toISOString\(\)/.test(rBody) && /not measured/.test(rBody), 'with since = counting start, and says earlier today is not measured');

console.log(`\nindex-outages wiring (T139): ${n} checks passed`);
