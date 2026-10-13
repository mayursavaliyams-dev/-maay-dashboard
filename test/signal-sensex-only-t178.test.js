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
 * §2 pinned the gap (?inst never read, no instrument in the body); the T178 fix (15:3x) adds inst:'SENSEX'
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
const order = ['entry:', 'sl:', 't2', 't3', 'reason:'].map((k) => body.indexOf(k, body.lastIndexOf('res.json(')));
ok(order.every((i) => i > 0) && order.every((i, j) => j === 0 || i > order[j - 1]), 'body fields keep the AFL order entry, sl, t2, t3, reason');

/* §2 pinned the gap on unchanged code (14:1x). FIXED 15:3x (T178): the body names SENSEX at the END
   (the AFL reads entry..reason in order, so nothing before it moved) and ?inst=<other> is refused. */
console.log('T178 §2 — FIXED: SENSEX only, said out loud');
const last = body.lastIndexOf('res.json(');
const tail = body.slice(last);
ok(/req\.query\.inst/.test(body), '?inst is read');
ok(/\binst:\s*'SENSEX'/.test(tail) && tail.indexOf("inst: 'SENSEX'") > tail.indexOf('primaryMultiple'), "the body says inst:'SENSEX', after every earlier field");
ok(/status\(400\)/.test(body) && /SENSEX_ONLY/.test(body) && body.indexOf('SENSEX_ONLY') < last, '?inst=<other index> → 400 SENSEX_ONLY before any signal is built');
ok(body.indexOf('SENSEX_ONLY') < body.indexOf("publicSignalFor('SENSEX'"), 'the refusal comes before the SENSEX signal is computed');
/* owner 2026-10-14 (T216): intended — documented in config/signal-routes.json, the 400 says so (byDesign, message, use) */
const RT = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'signal-routes.json'), 'utf8'))['/api/signal'];
ok(RT && RT.byDesign === true && RT.instruments.join() === 'SENSEX' && RT.uiText === 'Signal: SENSEX only (by design)' && RT.otherIndex.NIFTY === '/api/signal/nifty' && RT.otherIndex.BANKNIFTY === null && /wrong index/.test(RT.why), 'config/signal-routes.json: SENSEX only by design, uiText, NIFTY → /api/signal/nifty, BANKNIFTY none, the why (old wrong-index bug)');
ok(body.includes('signal-routes.json') && body.includes('byDesign') && body.includes('message: c.uiText') && body.includes("config: 'config/signal-routes.json'"), 'the 400 body carries byDesign, message (= uiText), use (per index), detail (= why) and the config path');
const guard = /if \(inst && inst !== 'SENSEX'\)/.test(body);
ok(guard, 'no ?inst (the AFL) and ?inst=SENSEX both answer as before');

console.log(`\nT178 characterization: ${n} checks passed`);
