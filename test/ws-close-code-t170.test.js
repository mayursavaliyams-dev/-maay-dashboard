'use strict';
/**
 * T170 step 1 — characterization FIRST (2026-10-13 14:1x, market hours, no live code changed).
 * Run: node test/ws-close-code-t170.test.js
 *
 * @test:characterization @test:regression @test:unit
 *
 * 10-13: 4 + 5 short Dhan WebSocket closes (10:33, 13:53-14:01) made ema-cross bars fall back to REST
 * (over30s 4 → 17). The scanner's ws-bars says only "feed not live" (= the socket closed), and dhan-tick-feed's
 * ws.on('close', () => …) ignores the close code + reason, so nothing names the cause.
 * §1 must survive the fix (a close is counted, the feed resets and schedules a reconnect; a Dhan
 * disconnect packet still fills lastDisconnect). §2 pinned the gap on unchanged code: after a close with
 * code 1006 / reason 'abnormal', no stats field held the code, the reason or the time — the T170 step-1 fix
 * (15:3x) flipped §2 (record {at, code, reason, openForMs, intended} per close, newest 50).
 * Fake WebSocket class (EventEmitter), fake token, fixed clock; no network, no timer left running.
 */
const assert = require('assert');
const EventEmitter = require('events');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

process.env.DHAN_CLIENT_CODE = process.env.DHAN_CLIENT_CODE || 'TEST-CLIENT';
process.env.DHAN_WS_FEED = '1';
const { DhanTickFeed } = require('../dhan-tick-feed.js');

class FakeWS extends EventEmitter {
  constructor(url) { super(); FakeWS.last = this; this.url = url; this.sentMsgs = []; }
  send(m) { this.sentMsgs.push(m); }
  ping() {}
  close() {}
}

(async () => {
  let t = Date.parse('2026-10-13T08:30:00Z');
  const feed = new DhanTickFeed({ WebSocketImpl: FakeWS, tokenProvider: async () => ({ ok: true, token: 'fake' }), now: () => t });
  feed.wanted.set('IDX_I:13', { seg: 'IDX_I', id: 13 });
  await feed._connect();
  const ws = FakeWS.last;
  ok(ws instanceof FakeWS, 'a fake socket was created');
  ws.emit('open');
  ok(feed.open === true && feed.stats.connects === 1, 'open: counted as a connect');

  console.log('T170 §1 — must survive the fix');
  t += 90e3;
  ws.emit('close', 1006, Buffer.from('abnormal'));
  ok(feed.stats.closes === 1, 'a close is counted (stats.closes 1)');
  ok(feed.open === false && feed.ws === null, 'the feed resets after a close');
  ok(feed.retryTimer !== null, 'a reconnect is scheduled (backoff)');
  clearTimeout(feed.retryTimer); feed.retryTimer = null;

  /* §2 pinned the gap on unchanged code (14:1x: code / reason / time recorded nowhere).
     FIXED 15:3x (T170 step 1): every close is kept as {at, code, reason, openForMs, intended}, newest 50. */
  console.log('T170 §2 — FIXED: the close code is recorded');
  const lc = feed.stats.lastClose;
  ok(lc && lc.code === 1006 && lc.reason === 'abnormal', 'FIXED (T170): lastClose holds the close code 1006 and the reason');
  ok(lc.at === new Date(t).toISOString() && lc.openForMs === 90e3 && lc.intended === false, 'and when it happened, how long the socket had been open (90 s) and that we did not close it ourselves');
  ok(Array.isArray(feed.stats.closesLog) && feed.stats.closesLog.length === 1 && feed.stats.closesLog[0] === lc, 'closesLog keeps every close (one so far)');
  ok(feed.stats.lastDisconnect === null && feed.stats.lastError === null, 'lastDisconnect stays the Dhan disconnect PACKET only (a socket close is not one)');

  // a close before the socket ever opened has no open time; the log is bounded at 50
  for (let i = 0; i < 60; i++) {
    await feed._connect();
    const w = FakeWS.last;
    w.emit('close', 1000 + (i % 3), i === 59 ? Buffer.from('token=abc123 secret') : undefined);
    clearTimeout(feed.retryTimer); feed.retryTimer = null;
  }
  const L = feed.stats.closesLog;
  ok(L.length === 50 && feed.stats.closes === 61, 'the log keeps the newest 50 closes; the count is exact (61)');
  ok(feed.stats.lastClose.openForMs === null && feed.stats.lastClose.reason === 'token=*** secret', 'never opened → openForMs null; a token in the reason is masked');
  ok(L.every((c) => c.code === null || Number.isInteger(c.code)), 'codes are integers (or null)');

  feed.stop();
  console.log(`\nT170 close-code characterization: ${n} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
