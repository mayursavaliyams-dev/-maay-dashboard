'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ES = require('../oneside/ema-state');
const { mountEmaRoutes } = require('../oneside/ema-mount');

function fakeApp() {
  const routes = {};
  return { routes, get: (p, h) => { routes[p] = h; } };
}
function call(h, query) {
  const out = { code: 200, body: null };
  const res = { status(c) { out.code = c; return res; }, json(b) { out.body = b; return res; } };
  h({ query }, res);
  return out;
}
const candles = (n) => Array.from({ length: n }, (_, i) => ({ t: 1e12 + i * 180e3, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 5 }));

test('GET /api/ema/triggers: 404 without state, rows with state, bad input 400', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ema-mount-'));
  const app = fakeApp();
  mountEmaRoutes(app, { root });
  const h = app.routes['/api/ema/triggers'];
  assert.strictEqual(call(h, { day: '2026-11-27' }).code, 404);
  assert.strictEqual(call(h, { day: 'x' }).code, 400);
  assert.strictEqual(call(h, { day: '2026-11-27', tf: '7' }).code, 400);

  ES.save(root, ES.buildState('2026-11-27', { AAA: { 3: candles(60), 5: candles(60), 15: [] } }));
  const all = call(h, { day: '2026-11-27' });
  assert.strictEqual(all.code, 200);
  assert.strictEqual(all.body.infoOnly, true);
  assert.strictEqual(all.body.rows.length, 3);
  assert.strictEqual(all.body.rows.find((r) => r.tf === 15).status, 'NO_STATE');
  const r3 = call(h, { day: '2026-11-27', tf: '3' }).body.rows;
  assert.strictEqual(r3.length, 1);
  assert.strictEqual(r3[0].status, 'OK');
  assert.ok(Number.isFinite(r3[0].ema9) && Number.isFinite(r3[0].ema21));
});
