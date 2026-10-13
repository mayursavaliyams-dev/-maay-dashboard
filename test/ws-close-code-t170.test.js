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
 * disconnect packet still fills lastDisconnect). §2 pins today's gap: after a close with code 1006 /
 * reason 'abnormal', no stats field holds the code, the reason or when it happened — the fix flips §2
 * (record {at, code, reason, openForMs} per close, bounded).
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

  console.log('T170 §2 — today (the fix flips these)');
  const s = JSON.stringify(feed.stats);
  ok(!/1006/.test(s), 'the close code 1006 is NOT recorded anywhere in stats');
  ok(!/abnormal/.test(s), 'the close reason is NOT recorded');
  ok(feed.stats.lastDisconnect === null && feed.stats.lastError === null, 'lastDisconnect + lastError stay null after a plain socket close (what the 14:09 live read showed)');
  ok(!('lastClose' in feed.stats) && !('closesLog' in feed.stats), 'no lastClose / per-close log exists');

  feed.stop();
  console.log(`\nT170 close-code characterization: ${n} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
