'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RiskManager } = require('../risk-manager');

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const TOKEN = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
  exp: Math.floor(Date.now() / 1000) + 86400,
  dhanClientId: '1100000000',
})}.sig`;

function response(status, data = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    text: async () => JSON.stringify(data),
  };
}

async function withFakeFetch(fetchImpl, run) {
  const fetchPath = require.resolve('node-fetch');
  const clientPath = require.resolve('../dhan-client');
  const savedFetch = require.cache[fetchPath];
  const savedClient = require.cache[clientPath];
  require.cache[fetchPath] = { id: fetchPath, filename: fetchPath, loaded: true, exports: fetchImpl };
  delete require.cache[clientPath];
  try {
    const DhanClient = require(clientPath);
    const client = new DhanClient({ clientId: '1100000000', accessToken: TOKEN });
    client._throttle = async () => {};
    return await run(client);
  } finally {
    if (savedFetch) require.cache[fetchPath] = savedFetch;
    else delete require.cache[fetchPath];
    if (savedClient) require.cache[clientPath] = savedClient;
    else delete require.cache[clientPath];
  }
}

test('order-like POSTs make one attempt even when retries are requested', async () => {
  for (const route of ['/v2/orders', '/v2/super/orders', '/v2/forever/orders']) {
    let calls = 0;
    await withFakeFetch(async () => {
      calls++;
      return response(500, { errorMessage: 'synthetic failure' });
    }, async (client) => {
      await assert.rejects(client._post(route, { quantity: 1 }, { retries: 3 }), (error) => error.status === 500);
    });
    assert.equal(calls, 1, `${route} must not retry`);
  }
});

test('identical concurrent order-like POSTs are not coalesced', async () => {
  let calls = 0;
  await withFakeFetch(async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return response(200, { orderId: `synthetic-${calls}` });
  }, async (client) => {
    const body = { securityId: '1', quantity: 1 };
    const [first, second] = await Promise.all([
      client._post('/v2/orders', body),
      client._post('/v2/orders', body),
    ]);
    assert.notStrictEqual(first, second);
  });
  assert.equal(calls, 2);
});

test('read-only Dhan POST requests retain coalescing', async () => {
  let calls = 0;
  await withFakeFetch(async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return response(200, { data: [] });
  }, async (client) => {
    const body = { UnderlyingScrip: 13, UnderlyingSeg: 'IDX_I' };
    const [first, second] = await Promise.all([
      client._post('/v2/optionchain', body),
      client._post('/v2/optionchain', body),
    ]);
    assert.strictEqual(first, second);
  });
  assert.equal(calls, 1);
});

test('identical approval intents in the same millisecond receive distinct nonces', () => {
  let nonce = 0;
  const manager = new RiskManager({
    now: () => 1700000000000,
    nonce: () => `test-${++nonce}`,
  });
  const intent = { instrument: 'NIFTY', strike: 24000, optionType: 'CE', side: 'BUY' };
  const first = manager._approve(intent, 1, [], 'test').token;
  const second = manager._approve(intent, 1, [], 'test').token;
  assert.notEqual(first, second);
});
