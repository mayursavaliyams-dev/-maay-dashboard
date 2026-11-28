'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const se = require('../shutdown-endpoint.js');

function post(port, headers) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: '/api/internal/shutdown', method: 'POST', headers }, (res) => {
      let b = ''; res.on('data', (d) => b += d); res.on('end', () => resolve({ s: res.statusCode, b: JSON.parse(b) }));
    });
    r.on('error', reject); r.end();
  });
}

test('shutdown endpoint: secret required, fires once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-'));
  const keyFile = path.join(dir, 'shutdown.key');
  const calls = [];
  const app = express();
  se.mount(app, { keyFile, onShutdown: (r) => calls.push(r) });
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const port = srv.address().port;
  try {
    assert.strictEqual((await post(port, {})).s, 401);
    assert.strictEqual((await post(port, { 'x-shutdown-secret': 'nope' })).s, 401);
    assert.strictEqual((await post(port, { 'x-shutdown-secret': fs.readFileSync(keyFile, 'utf8'), 'x-forwarded-for': '1.2.3.4' })).s, 403);
    assert.strictEqual(calls.length, 0);
    const key = fs.readFileSync(keyFile, 'utf8');
    assert.strictEqual(key.length, 64);
    const ok = await post(port, { 'x-shutdown-secret': key });
    assert.strictEqual(ok.s, 200);
    await new Promise((r) => setTimeout(r, 30));
    assert.deepStrictEqual(calls, ['API-SHUTDOWN']);
    assert.strictEqual((await post(port, { 'x-shutdown-secret': key })).b.already, true);
    assert.strictEqual(calls.length, 1);
  } finally { srv.close(); }
});

test('isLoopback', () => {
  assert.ok(se.isLoopback('::1'));
  assert.ok(!se.isLoopback('10.0.0.5'));
});
