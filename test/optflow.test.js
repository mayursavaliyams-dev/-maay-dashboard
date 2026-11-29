'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
const test = require('node:test');
const assert = require('node:assert');
const O = require('../oneside/optflow');

const row = (k, oi, prev, ltp = 10, vol = 100) => ({ symbol: 'X', strike: k, side: 'CE', oi, prevOi: prev, ltp, vol });
test('unusualOi needs +50% and 3x median', () => {
  const rows = [row(1, 1000, 1000), row(2, 1010, 1000), row(3, 990, 1000), row(4, 1600, 1000), row(5, 1400, 1000)];
  const r = O.unusualOi(rows);
  assert.deepStrictEqual(r.map((x) => x.strike), [4]);
  assert.strictEqual(r[0].side_action, 'WAIT');
});
test('unusualOi ignores missing prevOi / decreases', () => {
  assert.deepStrictEqual(O.unusualOi([row(1, 5, null), row(2, 10, 100)]), []);
});
test('premiumSpike needs underlying < 1% and +30%', () => {
  const base = new Map([['X|1|CE', 10]]);
  assert.strictEqual(O.premiumSpike([row(1, 1, 1, 13)], base, 0.5).length, 1);
  assert.strictEqual(O.premiumSpike([row(1, 1, 1, 13)], base, 1.2).length, 0);
  assert.strictEqual(O.premiumSpike([row(1, 1, 1, 12.9)], base, 0.5).length, 0);
  assert.strictEqual(O.premiumSpike([row(1, 1, 1, 13)], base, null).length, 0);
});
test('volumeSpike 5x own average; no average -> no row', () => {
  assert.strictEqual(O.volumeSpike([row(1, 1, 1, 1, 500)], new Map([['X|1|CE', 100]])).length, 1);
  assert.strictEqual(O.volumeSpike([row(1, 1, 1, 1, 499)], new Map([['X|1|CE', 100]])).length, 0);
  assert.strictEqual(O.volumeSpike([row(1, 1, 1, 1, 500)], new Map()).length, 0);
});
test('buildup four quadrants + null', () => {
  assert.strictEqual(O.buildup(1, 1), 'LONG_BUILDUP');
  assert.strictEqual(O.buildup(-1, 1), 'SHORT_BUILDUP');
  assert.strictEqual(O.buildup(1, -1), 'SHORT_COVERING');
  assert.strictEqual(O.buildup(-1, -1), 'LONG_UNWINDING');
  assert.strictEqual(O.buildup(0, 1), null);
  assert.strictEqual(O.buildup(null, 1), null);
});
test('flatten keeps ATM window and nulls missing fields', () => {
  const rows = [];
  for (let k = 90; k <= 110; k++) rows.push({ strike_price: k, underlying_spot_price: 100,
    call_options: { market_data: { ltp: 1, oi: 2, prev_oi: 1, volume: 3 }, option_greeks: { iv: 20 } }, put_options: { market_data: {} } });
  const f = O.flatten({ ok: true, expiry: '2026-12-29', rows }, 'X', 't', 2);
  assert.strictEqual(f.length, 10);
  assert.strictEqual(f.find((r) => r.side === 'PE').ltp, null);
  assert.deepStrictEqual(O.flatten({ ok: false }, 'X', 't'), []);
});

test('optflow-mount: explicit dependency disable -> routes answer, no recording', async () => {
  const routes = {};
  const app = { get: (p, h) => { routes[p] = h; } };
  const M = require('../oneside/optflow-mount')(app, { root: require('os').tmpdir(), enabled: false });
  let body; routes['/api/optflow/unusual']({}, { json: (b) => { body = b; } });
  assert.strictEqual(body.enabled, false); assert.deepStrictEqual(body.rows, []);
  await M.step(); M.stop();
});
test('optflow-mount: defaults on for the next trading session, but does not fetch after the window', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const old = process.env.OPTFLOW_RECORD;
  delete process.env.OPTFLOW_RECORD;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'of-default-'));
  const routes = {}; const app = { get: (p, h) => { routes[p] = h; } };
  let calls = 0;
  const M = require('../oneside/optflow-mount')(app, { root, now: () => Date.parse('2026-11-27T16:00:00+05:30'),
    isTradingDay: () => true, universe: async () => ['X'], chain: { getFull: async () => { calls++; return { ok: true }; } } });
  try {
    let status; routes['/api/optflow/status']({}, { json: (body) => { status = body; } });
    await M.step();
    assert.strictEqual(status.enabled, true);
    assert.strictEqual(calls, 0, 'outside 09:20–15:30 the recorder makes no chain request');
  } finally {
    M.stop(); fs.rmSync(root, { recursive: true, force: true });
    if (old === undefined) delete process.env.OPTFLOW_RECORD; else process.env.OPTFLOW_RECORD = old;
  }
});
test('optflow-mount: explicit OPTFLOW_RECORD=0 keeps recording off', () => {
  const old = process.env.OPTFLOW_RECORD;
  process.env.OPTFLOW_RECORD = '0';
  const routes = {}; const app = { get: (p, h) => { routes[p] = h; } };
  const M = require('../oneside/optflow-mount')(app, { root: require('os').tmpdir() });
  try {
    let status; routes['/api/optflow/status']({}, { json: (body) => { status = body; } });
    assert.strictEqual(status.enabled, false);
  } finally {
    M.stop();
    if (old === undefined) delete process.env.OPTFLOW_RECORD; else process.env.OPTFLOW_RECORD = old;
  }
});
test('optflow-mount: records one symbol per step and flags unusual OI', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'of-'));
  const rows = [1, 2, 3, 4, 5].map((k) => ({ strike_price: k, underlying_spot_price: 3,
    call_options: { market_data: { ltp: 5, oi: k === 4 ? 1600 : 1000 + k, prev_oi: 1000, volume: 1 } }, put_options: { market_data: {} } }));
  const routes = {}; const app = { get: (p, h) => { routes[p] = h; } };
  const at = Date.parse('2026-11-27T10:00:00+05:30');
  const M = require('../oneside/optflow-mount')(app, { root, enabled: true, now: () => at, isTradingDay: () => true,
    universe: async () => ['X'], chain: { getFull: async () => ({ ok: true, expiry: 'E', rows }) } });
  await M.step(); M.stop();
  assert.ok(fs.existsSync(path.join(root, 'optflow', '2026-11-27.jsonl')));
  let body; routes['/api/optflow/unusual']({}, { json: (b) => { body = b; } });
  assert.strictEqual(body.rows.length, 1); assert.strictEqual(body.rows[0].strike, 4);
});

test('optflow-results: board meeting / results rows from filings, deduped, WAIT', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const R = require('../oneside/optflow-results');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ofr-'));
  const a = { symbol: 'abc', subject: 'Board Meeting Intimation', detail: 'x', sortTime: '2026-11-26 10:00:00', file: 'u1' };
  fs.writeFileSync(path.join(d, '2026-11-26.jsonl'), [a, a, { symbol: 'ABC', subject: 'Press Release', detail: 'new AC' }, { symbol: 'ZZZ', subject: 'Financial Results', detail: 'q2', file: 'u2' }].map((x) => JSON.stringify(x)).join('\n') + '\nbad\n');
  const out = R.rows(d, 3, new Set(['ABC']));
  assert.strictEqual(out.length, 1); assert.strictEqual(out[0].symbol, 'ABC'); assert.strictEqual(out[0].side, 'WAIT');
  assert.strictEqual(R.rows(d, 3).length, 2);
});
