'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
const test = require('node:test');
const assert = require('node:assert');
const { createVerifyQueue } = require('../oneside/ema-verify-queue');

function clock(start = Date.UTC(2026, 10, 27, 4, 0, 0)) {
  let t = start;
  return { now: () => t, sleep: async ms => { t += ms; }, advance: ms => { t += ms; } };
}
const UP = { side: 'UP', price: 100 };

test('verifies one at a time with min gap and dedup', async () => {
  const c = clock();
  const calls = [];
  const q = createVerifyQueue({ now: c.now, sleep: c.sleep, minGapMs: 1000,
    fetchClose: async j => { calls.push([j.symbol, c.now()]); return j.rest; } });
  assert.deepStrictEqual(q.enqueue({ symbol: 'A', tf: '3m', candleStart: 1, trigger: UP, wsClose: 101, rest: 101.02 }).ok, true);
  assert.strictEqual(q.enqueue({ symbol: 'A', tf: '3m', candleStart: 1, trigger: UP, wsClose: 101, rest: 101 }).reason, 'DUPLICATE');
  q.enqueue({ symbol: 'B', tf: '3m', candleStart: 1, trigger: UP, wsClose: 101, rest: 99 });
  q.enqueue({ symbol: 'C', tf: '3m', candleStart: 1, trigger: UP, wsClose: 101, rest: null });
  const out = await q.drain();
  assert.deepStrictEqual(out.map(r => r.stage), ['VERIFIED', 'REJECTED', 'REJECTED']);
  assert.strictEqual(out[1].reason, 'REST_DISAGREES');
  assert.strictEqual(out[2].reason, 'REST_NO_CANDLE');
  assert.strictEqual(calls.length, 3);
  assert.ok(calls[1][1] - calls[0][1] >= 1000 && calls[2][1] - calls[1][1] >= 1000);
  assert.strictEqual(q.status().callsToday, 3);
});

test('fetch error stays CONFIRMED, never a fake verdict', async () => {
  const c = clock();
  const q = createVerifyQueue({ now: c.now, sleep: c.sleep, fetchClose: async () => { throw new Error('net'); } });
  q.enqueue({ symbol: 'A', tf: '3m', candleStart: 2, trigger: UP, wsClose: 101 });
  const [r] = await q.drain();
  assert.strictEqual(r.stage, 'CONFIRMED');
  assert.strictEqual(r.verify, 'ERROR');
});

test('daily cap stops calls; min gap floor 200 ms; bad job refused', async () => {
  const c = clock();
  let n = 0;
  const q = createVerifyQueue({ now: c.now, sleep: c.sleep, maxPerDay: 1, minGapMs: 10, fetchClose: async () => { n++; return 101; } });
  assert.strictEqual(q.status().minGapMs, 200);
  assert.strictEqual(q.enqueue({ symbol: 'A' }).reason, 'BAD_JOB');
  q.enqueue({ symbol: 'A', tf: '3m', candleStart: 3, trigger: UP, wsClose: 101 });
  q.enqueue({ symbol: 'B', tf: '3m', candleStart: 3, trigger: UP, wsClose: 101 });
  const out = await q.drain();
  assert.strictEqual(n, 1);
  assert.strictEqual(out[1].verify, 'CAP_REACHED');
});

test('requires fetchClose', () => {
  assert.throws(() => createVerifyQueue({}), /fetchClose/);
});
