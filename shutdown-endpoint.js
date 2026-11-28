'use strict';
// P5 (ORDER-20261125-0940): loopback-only graceful shutdown for the safe-restart script.
// POST /api/internal/shutdown  header x-shutdown-secret = contents of data/shutdown.key.
// The key is random, written once per boot (never logged, never returned); only the script reads it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function isLoopback(addr) {
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function writeKey(keyFile) {
  const key = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, key, { mode: 0o600 });
  return key;
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// mount(app, { keyFile, onShutdown(reason) })
function mount(app, opts) {
  const keyFile = opts.keyFile;
  const key = writeKey(keyFile);
  let fired = false;
  app.post('/api/internal/shutdown', (req, res) => {
    const addr = req.socket && req.socket.remoteAddress;
    if (!isLoopback(addr)) return res.status(403).json({ ok: false, error: 'loopback only' });
    if (req.headers['x-forwarded-for']) return res.status(403).json({ ok: false, error: 'proxied request refused' });
    if (!safeEqual(req.headers['x-shutdown-secret'], key)) return res.status(401).json({ ok: false, error: 'bad secret' });
    if (fired) return res.json({ ok: true, already: true });
    fired = true;
    res.json({ ok: true, shuttingDown: true });
    setImmediate(() => opts.onShutdown('API-SHUTDOWN'));
  });
  return { keyFile };
}

module.exports = { mount, isLoopback, safeEqual };
