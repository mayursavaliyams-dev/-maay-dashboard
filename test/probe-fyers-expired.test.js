'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseArgs, runProbe, summarize } = require('../tools/probe-fyers-expired');

const DATE = '2026-03-02';
const at = (hour, minute) => Math.floor((Date.UTC(2026, 2, 2, hour, minute) - 330 * 60000) / 1000);

test('requires one NSE option symbol and a calendar-valid date', () => {
  assert.deepEqual(parseArgs(['--symbol', 'NSE:RELIANCE26MAR2500CE', '--date', DATE]), {
    symbol: 'NSE:RELIANCE26MAR2500CE', date: DATE,
  });
  assert.throws(() => parseArgs(['--symbol', 'NSE:RELIANCECE', '--date', '2026-02-30']), /INVALID_ARGUMENTS/);
  assert.throws(() => parseArgs(['--symbol', 'BSE:RELIANCECE', '--date', DATE]), /INVALID_ARGUMENTS/);
});

test('reports verified, partial, missing, and empty OI evidence', () => {
  const candles = [[at(9, 15), 100, 102, 99, 101, 500, 1200], [at(9, 16), 101, 103, 100, 102, 600, 1300]];
  assert.equal(summarize({ s: 'ok', candles }, DATE).status, 'OI_VERIFIED');
  assert.equal(summarize({ s: 'ok', candles: [candles[0], [at(9, 16), 101, 103, 100, 102, 600]] }, DATE).status, 'OI_PARTIAL');
  assert.equal(summarize({ s: 'ok', candles: [[at(9, 15), 100, 102, 99, 101, 500]] }, DATE).status, 'OI_MISSING');
  assert.equal(summarize({ s: 'ok', candles: [[at(9, 15), 100, 102, 99, 101, 500, null]] }, DATE).status, 'OI_MISSING');
  assert.equal(summarize({ s: 'ok', candles: [] }, DATE).status, 'NO_CANDLES');
});

test('uses one read-only request and does not call fetch when credentials are absent', async () => {
  let calls = 0;
  await assert.rejects(runProbe({
    symbol: 'NSE:RELIANCE26MAR2500CE', date: DATE, fetchImpl: async () => { calls++; },
  }), /OWNER_ACTION_REQUIRED/);
  assert.equal(calls, 0);
  let request;
  const result = await runProbe({
    symbol: 'NSE:RELIANCE26MAR2500CE', date: DATE, appId: 'test-app', accessToken: 'test-token',
    fetchImpl: async (url, options) => {
      calls++;
      request = { url: new URL(url), options };
      return { ok: true, json: async () => ({ s: 'ok', candles: [[at(9, 15), 1, 2, 1, 2, 10, 25]] }) };
    },
  });
  assert.equal(calls, 1);
  assert.equal(request.url.searchParams.get('symbol'), 'NSE:RELIANCE26MAR2500CE');
  assert.equal(request.url.searchParams.get('resolution'), '1');
  assert.equal(request.url.searchParams.get('cont_flag'), '0');
  assert.equal(request.options.method, 'GET');
  assert.equal(result.status, 'OI_VERIFIED');
});
