'use strict';
// @test:unit @test:regression
/* tools/market-movers.js — offline: fake fetch, temp dir. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../tools/market-movers');
const T = Date.parse('2026-11-30T10:00:00+05:30');
const row = (id, ltp) => ({ securityId: id, displayName: 'X ' + id, tradingSymbol: 'X-Dec2026-100-CE', ltp, changePercent: 10, volume: 5, openInterest: 9, openInterestChangePercent: 1, strikePrice: 100, expiry: '2026-12-29' });

test('mark keeps the FIRST time a row entered a list', () => {
  const book = {};
  assert.deepStrictEqual(M.mark(book, 'a', [M.slim(row(1, 10), 0)], T), ['1']);
  assert.deepStrictEqual(M.mark(book, 'a', [M.slim(row(1, 12), 0), M.slim(row(2, 5), 1)], T + 60e3), ['2']);
  assert.strictEqual(book.a['1'].hm, '10:00'); assert.strictEqual(book.a['1'].ltp, 10); assert.strictEqual(book.a['2'].hm, '10:01');
});

test('pollOnce: DH-902 stops after the first call', async () => {
  let n = 0; const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-'));
  const s = await M.pollOnce({ now: T, dir, expiry: '2026-12-29', creds: { token: 'a.b.c', clientId: '1' },
    fetchImpl: async () => { n++; return { ok: false, status: 401, text: async () => JSON.stringify({ errorCode: 'DH-902', errorMessage: 'Pro' }) }; } });
  assert.strictEqual(s.code, 'PLAN_REQUIRED'); assert.strictEqual(n, 1);
});
