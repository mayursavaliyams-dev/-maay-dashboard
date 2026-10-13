/**
 * ui-dashboard-signal — dashboard signal orb asks /api/signal for SENSEX only (T216, docs/233 §T216).
 * Run: node test/ui-dashboard-signal.test.js
 *
 * @test:unit
 *
 * S1 fixed the wrong-index bug: /api/signal?inst=NIFTY now answers 400
 * {ok:false, error:'SENSEX_ONLY', inst, use:'/api/signal/nifty', detail}. The dashboard asked it for every index
 * (a console 400 on NIFTY/BANKNIFTY) and painted a WAIT orb from the error body. Now: SENSEX only; other indices
 * show the reason in words and "—" for the numbers.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-dashboard-signal (signal orb = SENSEX only)');

const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'dashboard.html'), 'utf8');

ok(page.includes("inst === 'SENSEX' ? gj(`/api/signal?inst=${inst}`) : Promise.resolve({ ok: false, error: 'SENSEX_ONLY', inst })"),
  '/api/signal is requested only when the picked index is SENSEX');
ok((page.match(/\/api\/signal\?inst=/g) || []).length === 1, 'no other /api/signal?inst= request on the page');
ok(page.includes('`signal: SENSEX only — not available for ${inst}`'), 'other index → "signal: SENSEX only — not available for <inst>"');
ok(/if \(sig && sig\.ok === false\) \{[\s\S]{0,200}orb\.textContent = '—'/.test(page), 'an ok:false answer (also a server 400 body) never paints a WAIT/CALL/PUT orb');
ok(page.includes("['sigEntry', 'sigSL', 'sigT2', 'sigT3'].forEach(id => { document.getElementById(id).textContent = '—'; })"), 'entry / SL / T2 / T3 show "—", never 0');
ok(/\} else if \(sig\) \{\s*const s = \(sig\.signal\|\|'WAIT'\)/.test(page), 'a real SENSEX answer still renders as before');

console.log(`\n${pass} passed`);
