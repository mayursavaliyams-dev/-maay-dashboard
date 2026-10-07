'use strict';
/* @test:unit @test:integration @test:failure @test:performance — new module (30-09-2026): contract tests, no characterization (nothing prior to pin) */
/* upstox-tick-feed: protobuf decode, Dhan-id mapping, subscribe, serve/stale/depth rules, auth failure. */
const assert = require('assert'); const EventEmitter = require('events');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const U = require('../upstox-tick-feed.js');

/* ── a tiny protobuf ENCODER for the test (the module only decodes) ── */
const vint = (x) => { const b = []; x = Math.floor(x); do { let c = x % 128; x = Math.floor(x / 128); if (x) c |= 0x80; b.push(c); } while (x); return Buffer.from(b); };
const tag = (f, wt) => vint(f * 8 + wt);
const dbl = (f, v) => { const b = Buffer.alloc(8); b.writeDoubleLE(v); return Buffer.concat([tag(f, 1), b]); };
const vf = (f, v) => Buffer.concat([tag(f, 0), vint(v)]);
const msg = (f, body) => Buffer.concat([tag(f, 2), vint(body.length), body]);
const str = (f, s) => msg(f, Buffer.from(s));
const ltpc = (ltp, cp) => Buffer.concat([dbl(1, ltp), vf(2, 1790700000000), vf(3, 50), dbl(4, cp)]);
const quote = (bq, bp, aq, ap) => Buffer.concat([vf(1, bq), dbl(2, bp), vf(3, aq), dbl(4, ap)]);
const ohlc = (iv, o, h, l, c, v) => Buffer.concat([str(1, iv), dbl(2, o), dbl(3, h), dbl(4, l), dbl(5, c), vf(6, v), vf(7, 1790700000000)]);
function marketFF({ ltp, cp, bid, ask, vtt, oi, dayO, dayH, dayL }) {
  return Buffer.concat([msg(1, ltpc(ltp, cp)), msg(2, Buffer.concat([msg(1, quote(100, bid, 150, ask)), msg(1, quote(80, bid - 0.1, 90, ask + 0.1))])),
    msg(4, Buffer.concat([msg(1, ohlc('1d', dayO, dayH, dayL, ltp, vtt)), msg(1, ohlc('I1', ltp, ltp, ltp, ltp, 5))])), dbl(5, ltp), vf(6, vtt), dbl(7, oi), vf(99, 7)]);
}
const feedFull = (ff) => Buffer.concat([msg(2, msg(1, ff)), vf(4, 1)]);
const feedIndex = (ltp, cp) => Buffer.concat([msg(2, msg(2, Buffer.concat([msg(1, ltpc(ltp, cp)), msg(2, msg(1, ohlc('1d', ltp - 10, ltp + 5, ltp - 20, ltp, 0)))]))), vf(4, 1)]);
const response = (entries, type = 1) => Buffer.concat([vf(1, type), ...entries.map(([k, fb]) => msg(2, Buffer.concat([str(1, k), msg(2, fb)]))), vf(3, 1790700000000)]);

/* ── fakes ── */
let clock = 1790700000000; const now = () => clock;
const sockets = [];
class FakeWS extends EventEmitter {
  constructor(url, opts) { super(); this.url = url; this.opts = opts; this.sent = []; sockets.push(this); setImmediate(() => this.emit('open')); }
  send(b) { this.sent.push(JSON.parse(Buffer.from(b).toString())); }
  ping() {} close() { setImmediate(() => this.emit('close')); }
}
let authStatus = 200; const authCalls = [];
const fakeFetch = async (url, o) => { authCalls.push({ url, auth: o.headers.Authorization }); return { status: authStatus, text: async () => JSON.stringify(authStatus === 200 ? { status: 'success', data: { authorized_redirect_uri: 'wss://feed.example/one-time' } } : { status: 'error', errors: [{ message: 'Invalid token' }] }) }; };
const MAP = { 'NSE_EQ:2885': 'NSE_EQ|INE002A01018', 'NSE_FNO:50001': 'NSE_FO|12345', 'IDX_I:13': 'NSE_INDEX|Nifty 50' };
const resolveKey = async (seg, id) => MAP[`${seg}:${id}`] || null;
const tick = () => new Promise((r) => setImmediate(r));

(async () => {
  console.log('upstox-tick-feed\n');
  /* decode */
  const buf = response([['NSE_FO|12345', feedFull(marketFF({ ltp: 27.5, cp: 18, bid: 27.4, ask: 27.6, vtt: 4200, oi: 5000, dayO: 21, dayH: 28, dayL: 20 }))], ['NSE_INDEX|Nifty 50', feedIndex(22716.2, 22780.25)]]);
  const d = U.decodeFeedResponse(buf);
  ok(d.type === 1 && Object.keys(d.feeds).length === 2, 'FeedResponse decoded: type live_feed, 2 feeds (unknown field skipped)');
  const q = U.toQuote(d.feeds['NSE_FO|12345'], false);
  ok(q.last_price === 27.5 && q.volume === 4200 && q.oi === 5000 && q.ohlc.open === 21 && q.ohlc.high === 28 && q.ohlc.low === 20 && q.ohlc.close === 18, 'option → Dhan quote shape: LTP, day volume, OI, day OHLC, prev close');
  ok(q.depth.buy[0].price === 27.4 && q.depth.sell[0].price === 27.6 && q.depth.buy.length === 2 && q.depthOk === true, 'order book levels read, sane book accepted');
  const qi = U.toQuote(d.feeds['NSE_INDEX|Nifty 50'], true);
  ok(qi.last_price === 22716.2 && qi.volume === null && qi.ohlc.close === 22780.25, 'index: price and prev close, volume null (never 0)');
  const bad = U.toQuote(U.decodeFeedResponse(response([['K', feedFull(marketFF({ ltp: 10, cp: 9, bid: 12, ask: 11, vtt: 1, oi: 1, dayO: 9, dayH: 11, dayL: 9 }))]])).feeds.K, false);
  ok(bad.depthOk === false, 'crossed book (bid > ask) is flagged — the option is not served from it');
  let threw = false; try { U.decodeFeedResponse(Buffer.from([0x12, 0x50, 0x01])); } catch (_) { threw = true; }
  ok(threw, 'a truncated message throws (the feed counts it and moves on)');

  /* integration with fakes */
  const F = new U.UpstoxTickFeed({ WebSocketImpl: FakeWS, fetch: fakeFetch, now, token: 'T0K', resolveKey });
  F.want('NSE_EQ', [2885]); F.want('NSE_FNO', [50001, 77777]); F.want('IDX_I', [13]);
  await tick(); await tick();
  F.want('NSE_EQ', [2885]); F.want('NSE_FNO', [50001, 77777]); F.want('IDX_I', [13]);
  for (let k = 0; k < 5; k++) await tick();
  ok(authCalls.length === 1 && authCalls[0].auth === 'Bearer T0K', 'authorized once with the Bearer token');
  ok(sockets.length === 1 && sockets[0].url === 'wss://feed.example/one-time' && sockets[0].opts.followRedirects === true, 'connected to the authorized wss URL');
  const subs = sockets[0].sent.flatMap((m) => m.data.instrumentKeys);
  ok(sockets[0].sent.every((m) => m.method === 'sub' && m.data.mode === 'full' && m.guid) && subs.length === 3 && subs.includes('NSE_FO|12345'), 'subscribed the 3 mapped keys in full mode');
  ok(F.status().unmapped === 1, 'an id with no Upstox key is not subscribed (counted unmapped)');
  let r = F.take('NSE_FNO', [50001, 77777]);
  ok(Object.keys(r.out).length === 0 && r.need.length === 2, 'before the first packet nothing is served');
  sockets[0].emit('message', buf);
  sockets[0].emit('message', response([['NSE_EQ|INE002A01018', feedFull(marketFF({ ltp: 1180.5, cp: 1175, bid: 1180.4, ask: 1180.6, vtt: 99000, oi: 0, dayO: 1176, dayH: 1185, dayL: 1170 }))]]));
  r = F.take('NSE_FNO', [50001, 77777]);
  ok(r.out['50001'] && r.out['50001'].last_price === 27.5 && r.out['50001'].source === 'upstox' && r.need.length === 1 && r.need[0] === 77777, 'served by Dhan id in the Dhan shape; unknown id left for REST');
  ok(F.take('IDX_I', [13]).out['13'].last_price === 22716.2 && F.take('NSE_EQ', [2885]).out['2885'].volume === 99000, 'index and stock served');
  clock += 25000;
  ok(Object.keys(F.take('NSE_FNO', [50001]).out).length === 0, 'socket silent > 20 s: nothing served (stale)');
  clock += 1000; sockets[0].emit('message', buf);
  ok(F.take('NSE_FNO', [50001]).out['50001'], 'fresh again after a new message');
  sockets[0].emit('message', response([['NSE_FO|12345', feedFull(marketFF({ ltp: 27.5, cp: 18, bid: 29, ask: 28, vtt: 4300, oi: 5000, dayO: 21, dayH: 28, dayL: 20 }))]]));
  ok(!F.take('NSE_FNO', [50001]).out['50001'] && F.take('NSE_FNO', [50001], { noDepth: true }).out['50001'].last_price === 27.5 && !F.take('NSE_FNO', [50001], { noDepth: true }).out['50001'].depth, 'crossed book: refused normally, served price-only (no book) to a caller that needs no depth');
  sockets[0].emit('close'); await tick();
  ok(Object.keys(F.take('NSE_FNO', [50001]).out).length === 0 && !F.live(), 'after a close nothing old is served');
  ok(F.status().closes === 1, 'close counted; reconnect scheduled with backoff');
  F.stop();

  /* capacity */
  process.env.UPSTOX_WS_CONNECTIONS = '2'; process.env.UPSTOX_WS_PER_CONN = '2';
  const many = {}; for (let i = 0; i < 6; i++) many[`NSE_FNO:${900 + i}`] = `NSE_FO|K${i}`;
  const G = new U.UpstoxTickFeed({ WebSocketImpl: FakeWS, fetch: fakeFetch, now, token: 'T', resolveKey: async (s, id) => many[`${s}:${id}`] });
  const ids = [900, 901, 902, 903, 904, 905];
  G.want('NSE_FNO', ids); await tick(); await tick(); G.want('NSE_FNO', ids); for (let k = 0; k < 6; k++) await tick();
  ok(G.status().wanted === 4 && G.status().overLimit >= 2 && G.conns.filter(Boolean).length === 2, '2 connections × 2 keys: 4 streamed, the rest counted overLimit');
  const modes = G.conns.filter(Boolean).map((c) => (sockets.find((w) => w === c.ws) || { sent: [] }).sent.map((m) => m.data && m.data.mode)).map((a) => a[0]);
  ok(modes[0] === 'full' && modes[1] === 'ltpc', `connection 0 subscribes in full mode, connection 1 in ltpc (${modes.join(', ')})`);
  G.stop(); delete process.env.UPSTOX_WS_CONNECTIONS; delete process.env.UPSTOX_WS_PER_CONN;
  /* defaults inside Upstox's per-user limits (30-09: 3 full connections got HTTP 403) */
  const D = new U.UpstoxTickFeed({ WebSocketImpl: FakeWS, fetch: fakeFetch, now, token: 'T', resolveKey: async () => null });
  const st = D.status(); D.stop();
  ok(st.maxConnections === 2 && st.modes.join() === 'full:1500,ltpc:2000', `default: 2 connections — ${st.modes.join(' + ')} = 3500 keys (limits: 2 connections, full 1500 / ltpc 2000 combined)`);

  /* failure: token refused → paused 30 min, no socket */
  authStatus = 401; sockets.length = 0;
  const H = new U.UpstoxTickFeed({ WebSocketImpl: FakeWS, fetch: fakeFetch, now, token: 'BAD', resolveKey });
  H.want('NSE_EQ', [2885]); await tick(); await tick(); H.want('NSE_EQ', [2885]); for (let k = 0; k < 5; k++) await tick();
  ok(sockets.length === 0 && H.status().authFails === 1 && H.status().pausedUntil && /Invalid token/.test(H.status().lastError), 'token refused: no socket, paused 30 min, reason shown (token never in it)');
  ok(!JSON.stringify(H.status()).includes('BAD'), 'the token never appears in status');
  H.stop();
  const E = new U.UpstoxTickFeed({ token: '' });
  ok(E.enabled() === false, 'no token → disabled (Dhan and REST as before)');

  /* performance: decode a 1500-instrument message */
  const big = []; for (let i = 0; i < 1500; i++) big.push([`NSE_FO|${i}`, feedFull(marketFF({ ltp: 10 + i % 50, cp: 9, bid: 9.9 + i % 50, ask: 10.1 + i % 50, vtt: i, oi: i, dayO: 9, dayH: 70, dayL: 5 }))]);
  const bb = response(big); const t0 = Date.now(); const dd = U.decodeFeedResponse(bb); for (const f of Object.values(dd.feeds)) U.toQuote(f, false); const ms = Date.now() - t0;
  ok(Object.keys(dd.feeds).length === 1500 && ms < 500, `1500-instrument snapshot decoded in ${ms} ms (< 500)`);

  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
