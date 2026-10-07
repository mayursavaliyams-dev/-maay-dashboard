'use strict';
/* @test:unit @test:failure — dhan-rate back-off (30-09-2026): a lane Dhan keeps refusing rests, one success ends it */
const assert = require('assert'); let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const r = require('../dhan-rate.js');
(async () => {
  console.log('dhan-rate back-off\n');
  r._reset();
  const call = (refuse) => r.run('t', 5, async () => { if (refuse) { r.noteRefusal('t'); throw new Error('429'); } return 1; });
  let t0 = Date.now(); for (let i = 0; i < 3; i++) { try { await call(true); } catch (_) {} }
  const s = r.stats().t;
  ok(s.refusedInARow === 3 && s.restingForSec >= 3, `3 refusals in a row → resting ${s.restingForSec} s (1 + 2 + 4)`);
  ok(Date.now() - t0 >= 2900, 'the 2nd and 3rd call waited 1 s and 2 s (the wait is not clamped to the lane gap)');
  t0 = Date.now(); await call(false);
  ok(Date.now() - t0 >= 3500 && r.stats().t.refusedInARow === 0, 'the next call waited out the rest; a success ends the streak');
  t0 = Date.now(); await call(false);
  ok(Date.now() - t0 < 200, 'after a success: normal pace again');
  process.env.DHAN_RATE_BACKOFF = '0'; r._reset();
  try { await call(true); } catch (_) {} t0 = Date.now(); await call(false);
  ok(Date.now() - t0 < 200 && r.stats().t.refusedInARow === 0, 'DHAN_RATE_BACKOFF=0 turns it off');
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
