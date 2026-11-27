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

test('createGetBars: one intraday 1-min call for the IST day, rows trimmed to the window', async () => {
  const { createGetBars } = require('../oneside/ema-verify-fetch');
  const calls = [];
  const history = { intraday: async (sym, o) => { calls.push([sym, o]); return [-1, 0, 1, 2, 3].map(i => ({ ts: S + i * 60e3, close: 100 + i, day: '2026-11-27' })); } };
  const getBars = createGetBars({ history });
  const bars = await getBars('ABB', S, S + 180e3);
  assert.deepStrictEqual(calls, [['ABB', { interval: '1', from: '2026-11-27', to: '2026-11-27' }]]);
  assert.deepStrictEqual(bars, [{ t: S, close: 100 }, { t: S + 60e3, close: 101 }, { t: S + 120e3, close: 102 }]);
  // end to end with fetchClose
  const f = createFetchClose({ getBars });
  assert.strictEqual(await f({ symbol: 'ABB', tf: '3m', candleStart: S }), 102);
});

test('createGetBars fails closed on bad window / bad response / missing history', async () => {
  const { createGetBars } = require('../oneside/ema-verify-fetch');
  assert.throws(() => createGetBars({}), /history.intraday required/);
  const g = createGetBars({ history: { intraday: async () => null } });
  await assert.rejects(g('ABB', S, S + 180e3), /REST_BAD_RESPONSE/);
  await assert.rejects(g('ABB', S, S), /BAD_WINDOW/);
  const lateIst = Date.parse('2026-11-27T18:29:00Z'); // 23:59 IST
  await assert.rejects(g('ABB', lateIst, lateIst + 120e3), /spans IST days/);
});

test('createLiveVerifier: queue + fetchClose + getBars end to end; missing bars stay CONFIRMED/ERROR', async () => {
  const { createLiveVerifier } = require('../oneside/ema-verify-fetch');
  let t = S + 10 * 60e3;
  const calls = [];
  const history = { intraday: async (sym) => { calls.push(sym); return sym === 'GAP' ? [] : [0, 1, 2].map(i => ({ ts: S + i * 60e3, close: 101 })); } };
  const v = createLiveVerifier({ history, now: () => t, sleep: async ms => { t += ms; } });
  const UP = { side: 'UP', price: 100 };
  assert.strictEqual(v.enqueue({ symbol: 'ABB', tf: '3m', candleStart: S, trigger: UP, wsClose: 101 }).ok, true);
  v.enqueue({ symbol: 'GAP', tf: '3m', candleStart: S, trigger: UP, wsClose: 101 });
  const out = await v.drain();
  assert.deepStrictEqual(calls, ['ABB', 'GAP']);
  assert.strictEqual(out[0].stage, 'VERIFIED');
  assert.strictEqual(out[1].stage, 'CONFIRMED');
  assert.strictEqual(out[1].verify, 'ERROR');
  assert.strictEqual(v.status().callsToday, 2);
  assert.throws(() => createLiveVerifier({}), /history.intraday required/);
});
