'use strict';
/* greeks-b76.js — ported from tej-bazaar tests/test_fo_greeks.py (MIT). 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const G = require('../greeks-b76');

const D = '2026-10-30', E = '2026-11-23';
const T = 24 / 365, R = 0.0525;
const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a} vs ${b}`);

test('IV round trip (call/put, index and small prices)', () => {
  for (const [f, k, call] of [[23000, 22000, true], [23000, 24000, false], [100, 100, true]]) {
    const p = G.black76(f, k, 0.1, 0.05, 0.18, call);
    near(G.impliedVol(p, f, k, 0.1, 0.05, call), 0.18, 1e-9, `${f}/${k}`);
  }
});

test('IV null outside the no-arbitrage bounds', () => {
  assert.strictEqual(G.impliedVol(0, 100, 100, 0.1, 0.05, true), null);
  assert.strictEqual(G.impliedVol(1e9, 100, 100, 0.1, 0.05, false), null);
});

test('greeks match finite differences; put delta = call delta − e^(−rT)', () => {
  const f = 23100, k = 23000, s = 0.14, h = 0.01;
  const g = G.greeks(f, k, T, R, s, true);
  const fd = (G.black76(f + h, k, T, R, s, true) - G.black76(f - h, k, T, R, s, true)) / (2 * h);
  assert.ok(Math.abs(g.delta - fd) / fd < 1e-4);
  const fv = G.black76(f, k, T, R, s + 0.005, true) - G.black76(f, k, T, R, s - 0.005, true);
  assert.ok(Math.abs(g.vega - fv) / fv < 1e-3);
  const put = G.greeks(f, k, T, R, s, false);
  near(put.delta, g.delta - Math.exp(-R * T), 1e-9, 'put delta');
});

function chain({ fwd = 23000, vol = 0.15, withFuture = true, expiry = E } = {}) {
  const t = 24 / 365, r = G.repoRate(D);
  const rows = withFuture ? [{ date: D, instrument: 'FUTIDX', symbol: 'NIFTY', expiry, close: fwd, settle: fwd, contracts: 10 }] : [];
  for (const k of [22000, 22500, 23000, 23500, 24000]) for (const [ot, call] of [['CE', true], ['PE', false]]) {
    rows.push({ date: D, instrument: 'OPTIDX', symbol: 'NIFTY', expiry, strike: k, optionType: ot, close: G.black76(fwd, k, t, r, vol, call), settle: 0, contracts: 10 });
  }
  return rows;
}

test('repo rate in force on 2026-10-30 is 5.25 %', () => { assert.strictEqual(G.repoRate(D), 0.0525); assert.strictEqual(G.repoRate('2008-01-01'), null); });

test('recovers the vol from the future forward', () => {
  const g = G.computeGreeks(chain());
  assert.strictEqual(g.length, 10);
  assert.deepStrictEqual([...new Set(g.map((x) => x.forwardSource))], ['future']);
  for (const x of g) near(x.iv, 0.15, 1e-6, `${x.strike}${x.optionType}`);
});

test('parity forward when there is no future', () => {
  const g = G.computeGreeks(chain({ withFuture: false }));
  assert.deepStrictEqual([...new Set(g.map((x) => x.forwardSource))], ['parity']);
  near(g[0].forward, 23000, 23000 * 1e-9, 'forward');
  for (const x of g) near(x.iv, 0.15, 1e-6, `${x.strike}${x.optionType}`);
});

test('untraded and expiry-day rows are skipped', () => {
  const rows = chain();
  rows.push({ date: D, instrument: 'OPTIDX', symbol: 'NIFTY', expiry: E, strike: 25000, optionType: 'CE', close: 5, contracts: 0 });
  rows.push({ date: D, instrument: 'OPTIDX', symbol: 'NIFTY', expiry: D, strike: 23000, optionType: 'CE', close: 50, contracts: 10 });
  const g = G.computeGreeks(rows);
  assert.strictEqual(g.length, 10);
  assert.ok(!g.some((x) => x.strike === 25000));
});
