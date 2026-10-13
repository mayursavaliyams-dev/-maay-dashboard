'use strict';
/** test/s3/dhan-gate.test.js — backtest-s3/dhan-s3.js asks the shared counter BEFORE every request (offline:
 *  the gate and phase4-dhan.post are stubbed; the real data/api-calls file and Dhan are never touched). */
const assert = require('assert');
const path = require('path');
const D = require(path.join(__dirname, '..', '..', 'tools', 'phase4-dhan.js'));
let sent = 0;
D.post = async () => { sent++; return { ok: true, stub: true }; };
const S = require('../../backtest-s3/dhan-s3.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

(async () => {
  const asked = [];
  if (!S.inWindow()) {
    let e = null;
    try { await S.post('/v2/charts/intraday', {}); } catch (x) { e = x; }
    ok(e && e.code === 'S3_STOP' && sent === 0, 'outside 16:00–08:00 IST → S3_STOP, nothing sent (gate cases need the window; run at night)');
  } else {
    S._setGate(async (ep) => { asked.push(ep); return { ok: false, code: 'DAY_LIMIT', reason: '48399 + 1 > 36000' }; });
    let e = null;
    try { await S.post('/v2/charts/intraday', {}); } catch (x) { e = x; }
    ok(e && e.code === 'S3_STOP' && /DAY_LIMIT/.test(e.message), 'counter refusal → S3_STOP with the counter code');
    ok(sent === 0, 'a refused call is never sent');
    ok(asked.length === 1 && asked[0] === '/v2/charts/intraday', 'the gate is asked once, with the endpoint');

    S._setGate(async () => null);
    e = null;
    try { await S.post('/v2/charts/intraday', {}); } catch (x) { e = x; }
    ok(e && e.code === 'S3_STOP' && sent === 0, 'no answer from the counter → fail closed');

    const order = [];
    S._setGate(async () => { order.push('gate'); return { ok: true, counted: true }; });
    D.post = async () => { order.push('send'); return { ok: true }; };
    const r = await S.post('/v2/charts/intraday', {});
    ok(r && r.ok && order.join(',') === 'gate,send', 'allowed → counted first, then sent');
  }
  console.log(`dhan-gate: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
