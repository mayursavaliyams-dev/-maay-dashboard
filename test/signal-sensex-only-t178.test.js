'use strict';
/**
 * T178 — characterization FIRST (2026-10-13 14:1x, market hours, no live code changed).
 * Run: node test/signal-sensex-only-t178.test.js
 *
 * @test:characterization @test:regression @test:unit
 *
 * S2 13:37: GET /api/signal returns the SENSEX signal whatever ?inst= says. Verified by reading: it is the
 * AmiBroker AFL PollSignalDetail() feed, SENSEX only by design, and the AFL extracts fields IN ORDER
 * (entry, sl, t2, t3, reason). Source-text test of server.js (the route lives inside the server; no boot).
 * §1 must survive the fix: the AFL field order (entry < sl < t2 < t3 < reason) and the SENSEX source.
 * §2 pins today's gap: ?inst is never read and the body names no instrument — the fix adds inst:'SENSEX'
 * at the END of the body and answers ?inst=<other> with 400 SENSEX_ONLY.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const start = src.indexOf('app.get("/api/signal", (req, res) => {');
ok(start > 0, 'the /api/signal route is found in server.js');
const end = src.indexOf('\n});', start);
const body = src.slice(start, end);

console.log('T178 §1 — must survive the fix (AmiBroker reads fields in order)');
ok(/publicSignalFor\('SENSEX', session\)/.test(body), 'the signal comes from the SENSEX engine');
const order = ['entry:', 'sl:', 't2', 't3', 'reason:'].map((k) => body.indexOf(k, body.indexOf('res.json(')));
ok(order.every((i) => i > 0) && order.every((i, j) => j === 0 || i > order[j - 1]), 'body fields keep the AFL order entry, sl, t2, t3, reason');

console.log('T178 §2 — today (the fix flips these)');
ok(!/req\.query/.test(body), '?inst (or any query) is never read');
ok(!/\binst\s*:/.test(body), 'the body names no instrument');
ok(!/SENSEX_ONLY/.test(body), 'no SENSEX_ONLY refusal for another index');

console.log(`\nT178 characterization: ${n} checks passed`);
