// @test:unit
/* T22 (2026-11-27): the deliberate /v2/marketfeed/quote shim on DhanConnector.client._post.
   server.js stock-option chain asks it for UCL/LCL/52W; before this it always threw "no shim".
   Offline: a fake fetchImpl, 0 Dhan calls. */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const DhanConnector = require(path.join(__dirname, '..', 'dhan-connector.js'));

test('T22 quote shim: Dhan own reply, one segment, numeric ids, malformed refused before any call', async () => {
  const seen = [];
  const reply = { status: 'success', data: { NSE_FNO: { '111': { last_price: 5, upper_circuit_limit: 9, lower_circuit_limit: 1 } } } };
  const c = new DhanConnector({
    tokenProvider: async () => ({ ok: true, token: 't' }),
    fetchImpl: async (url, init) => { seen.push({ url, body: JSON.parse(init.body) }); return { status: 200, text: async () => JSON.stringify(reply) }; },
  });
  const r = await c.client._post('/v2/marketfeed/quote', { NSE_FNO: [111, '222'] });
  assert.strictEqual(r.data.NSE_FNO['111'].upper_circuit_limit, 9, 'reply handed back as Dhan sent it');
  assert.strictEqual(r.data.NSE_FNO['222'], undefined, 'an id Dhan did not answer stays absent');
  assert.strictEqual(seen.length, 1);
  assert.match(seen[0].url, /\/v2\/marketfeed\/quote$/);
  assert.strictEqual(JSON.stringify(seen[0].body), '{"NSE_FNO":[111,222]}');

  await assert.rejects(() => c.client._post('/v2/marketfeed/quote', { NSE_FNO: [1], NSE_EQ: [2] }), /exactly one segment/);
  await assert.rejects(() => c.client._post('/v2/marketfeed/quote', { NSE_FNO: [] }), /exactly one segment/);
  await assert.rejects(() => c.client._post('/v2/marketfeed/quote', { NSE_FNO: Array.from({ length: 1001 }, (_, i) => i + 1) }), /1\.\.1000/);
  assert.strictEqual(seen.length, 1, 'malformed requests throw before any Dhan call');

  await assert.rejects(() => c.client._post('/v2/orders', {}), /no shim/i, 'other paths still have no shim');
});
