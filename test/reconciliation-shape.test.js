'use strict';

const assert = require('assert');
const { reconcile, VERDICT } = require('../reconciliation');
const { readBrokerPositions } = require('../broker-positions');

const canonicalLeg = (overrides = {}) => ({
  instrument: 'NIFTY', strike: 24600, optionType: 'CE', side: 'SHORT', lots: 1, ...overrides,
});

const assertUnavailable = (result) => {
  assert.strictEqual(result.verdict, VERDICT.UNAVAILABLE);
  assert.strictEqual(result.blocking, true);
  assert.strictEqual(result.differences, null);
  assert.strictEqual(result.counts, null);
  assert.match(result.reason, /not comparable/i);
};

assertUnavailable(reconcile({
  internal: {
    ok: true,
    positions: [{
      engine: 'pop-seller',
      inst: 'NIFTY',
      qty: 1,
      lot: 65,
      legs: [{ side: 'SELL_CE', type: 'CE', strike: 24600 }],
    }],
  },
  broker: { status: 'OK', positions: [canonicalLeg()] },
}));

for (const malformed of [{ strike: '' }, { lots: '' }]) {
  assertUnavailable(reconcile({
    internal: { ok: true, positions: [canonicalLeg()] },
    broker: { status: 'OK', positions: [canonicalLeg({ ...malformed })] },
  }));
}

(async () => {
  const broker = await readBrokerPositions({
    connected: true,
    async getPositions() {
      return [{
        instrument: 'NIFTY', strike: 24600, optionType: 'CE', netQty: -65,
      }];
    },
  });
  assert.strictEqual(broker.positions[0].quantity, -65);
  assert.strictEqual(broker.positions[0].lots, undefined);
  assertUnavailable(reconcile({
    internal: { ok: true, positions: [canonicalLeg()] },
    broker,
  }));
  console.log('T7 shape tests: 4 passed');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
