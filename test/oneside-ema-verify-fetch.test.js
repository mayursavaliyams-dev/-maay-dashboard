'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createFetchClose, closeFromBars, tfMinutes } = require('../oneside/ema-verify-fetch');
const { createVerifyQueue } = require('../oneside/ema-verify-queue');

const S = Date.parse('2026-11-27T04:00:00Z'); // 09:30 IST
const bar = (i, close) => ({ t: S + i * 60e3, close });

test('tfMinutes parses Nm and rejects bad tf', () => {
  assert.strictEqual(tfMinutes('3m'), 3);
  assert.strictEqual(tfMinutes('1m'), 1);
  assert.throws(() => tfMinutes('3'), /BAD_TF/);
  assert.throws(() => tfMinutes('0m'), /BAD_TF/);
});

test('3m close = close of the last 1-min bar; extra bars ignored', () => {
  assert.strictEqual(closeFromBars([bar(-1, 90), bar(0, 100), bar(1, 101), bar(2, 102.5), bar(3, 200)], S, 3), 102.5);
});

test('missing or bad bar throws, never a fake close', () => {
  assert.throws(() => closeFromBars([bar(0, 100), bar(2, 102)], S, 3), /REST_INCOMPLETE 2\/3/);
  assert.throws(() => closeFromBars([bar(0, 100), bar(1, 101), bar(2, NaN)], S, 3), /REST_BAD_CLOSE/);
  assert.throws(() => closeFromBars(null, S, 3), /REST_BAD_RESPONSE/);
});

test('fetchClose asks getBars for exactly the candle window, ISO start accepted', async () => {
  const calls = [];
  const f = createFetchClose({ getBars: async (sym, from, to) => { calls.push([sym, from, to]); return [bar(0, 1), bar(1, 2), bar(2, 3)]; } });
  assert.strictEqual(await f({ symbol: 'ABB', tf: '3m', candleStart: new Date(S).toISOString() }), 3);
  assert.deepStrictEqual(calls, [['ABB', S, S + 180e3]]);
  await assert.rejects(f({ symbol: 'ABB', tf: '3m', candleStart: S + 1000 }), /BAD_CANDLE_START/);
  assert.throws(() => createFetchClose({}), /getBars required/);
});

test('with the queue: incomplete REST stays CONFIRMED/ERROR (not REJECTED)', async () => {
  const fetchClose = createFetchClose({ getBars: async () => [bar(0, 100)] });
  const q = createVerifyQueue({ fetchClose, minGapMs: 200, sleep: async () => {} });
  q.enqueue({ symbol: 'X', tf: '3m', candleStart: S, trigger: { side: 'UP', price: 100 }, wsClose: 101 });
  const [r] = await q.drain();
  assert.strictEqual(r.stage, 'CONFIRMED');
  assert.strictEqual(r.verify, 'ERROR');
  assert.match(r.error, /REST_INCOMPLETE/);
});
