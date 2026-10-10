/* TEST CATEGORIES — @test:integration @test:failure
   Declared 2026-10-10 (PROGRESS-S1) from what this file ACTUALLY contains; nothing else is claimed. */
'use strict';
/* dhan-tick-feed + dhan-connector.quoteBatch against a LOCAL fake Dhan feed (no network). */
const assert = require('assert');
const { WebSocketServer } = require('ws');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function quotePkt(segc, id, ltp, vol, o, h, l) {
  const b = Buffer.alloc(50);
  b.writeUInt8(4, 0); b.writeUInt16LE(50, 1); b.writeUInt8(segc, 3); b.writeUInt32LE(id, 4);
  b.writeFloatLE(ltp, 8); b.writeUInt16LE(5, 12); b.writeUInt32LE(1790650000, 14); b.writeFloatLE(ltp, 18);
  b.writeUInt32LE(vol, 22); b.writeFloatLE(o, 34); b.writeFloatLE(0, 38); b.writeFloatLE(h, 42); b.writeFloatLE(l, 46);
  return b;
}
function fullPkt(segc, id, ltp, bid, ask, oi) {
  const b = Buffer.alloc(162);
  b.writeUInt8(8, 0); b.writeUInt16LE(162, 1); b.writeUInt8(segc, 3); b.writeUInt32LE(id, 4);
  b.writeFloatLE(ltp, 8); b.writeUInt16LE(75, 12); b.writeUInt32LE(1790650000, 14); b.writeFloatLE(ltp, 18);
  b.writeUInt32LE(123450, 22); b.writeUInt32LE(oi, 34); b.writeFloatLE(ltp - 5, 46); b.writeFloatLE(0, 50); b.writeFloatLE(ltp + 9, 54); b.writeFloatLE(ltp - 9, 58);
  for (let lv = 0; lv < 5; lv++) { const o = 62 + lv * 20; b.writeUInt32LE(750 * (lv + 1), o); b.writeUInt32LE(375 * (lv + 1), o + 4); b.writeUInt16LE(3, o + 8); b.writeUInt16LE(2, o + 10); b.writeFloatLE(bid - lv * 0.05, o + 12); b.writeFloatLE(ask + lv * 0.05, o + 16); }
  return b;
}
function tickerPkt(segc, id, ltp) { const b = Buffer.alloc(16); b.writeUInt8(2, 0); b.writeUInt16LE(16, 1); b.writeUInt8(segc, 3); b.writeUInt32LE(id, 4); b.writeFloatLE(ltp, 8); b.writeUInt32LE(1, 12); return b; }

(async () => {
  const wss = new WebSocketServer({ port: 0 });
  const port = wss.address().port;
  const subs = []; let urlSeen = '';
  wss.on('connection', (ws, req) => {
    urlSeen = req.url;
    ws.on('message', (m) => {
      const j = JSON.parse(String(m)); subs.push(j);
      const pk = [];
      for (const it of j.InstrumentList) {
        const id = Number(it.SecurityId);
        if (it.ExchangeSegment === 'IDX_I') pk.push(tickerPkt(0, id, 22716.2));
        else if (it.ExchangeSegment === 'NSE_FNO' && id === 777) pk.push(fullPkt(2, id, 50, 80, 20, 1));   // nonsense book
        else if (it.ExchangeSegment === 'NSE_FNO' || it.ExchangeSegment === 'BSE_FNO') pk.push(fullPkt(it.ExchangeSegment === 'NSE_FNO' ? 2 : 8, id, 120.5, 120.25, 120.75, 456000));
        else if (id !== 999) pk.push(quotePkt(it.ExchangeSegment === 'NSE_FNO' ? 2 : 1, id, 100 + id, 1000 * id, 99, 105 + id, 98));
      }
      if (pk.length) ws.send(Buffer.concat(pk));
    });
  });
  process.env.DHAN_WS_URL = `ws://127.0.0.1:${port}`;
  process.env.DHAN_CLIENT_CODE = 'TESTCLIENT';
  process.env.DHAN_QUOTE_MIN_GAP_MS = '10';

  const D = require('../dhan-connector.js');
  let rest = [];
  const c = new D({ tokenProvider: async () => ({ ok: true, token: 'tok-secret' }),
    fetchImpl: async (u, o) => { const b = JSON.parse(o.body); const seg = Object.keys(b)[0]; rest.push(b[seg]);
      const d = {}; for (const id of b[seg]) d[id] = { last_price: 1, volume: 1, ohlc: {} };
      return { status: 200, text: async () => JSON.stringify({ data: { [seg]: d } }) }; } });

  /* 1st call: feed not connected yet → REST answers, feed starts connecting */
  const ids = []; for (let i = 1; i <= 250; i++) ids.push(i); ids.push(999);
  const a = await c.quoteBatch('NSE_EQ', ids);
  ok(rest.length === 1 && rest[0].length === 251, 'feed not up yet: the whole basket goes to REST (no gap in data)');
  ok(Object.keys(a).length === 251, 'REST answered every id');
  await sleep(300);
  const st = c.feedStatus();
  ok(st.open && st.live, 'the WebSocket connected');
  ok(/clientId=TESTCLIENT/.test(urlSeen) && /authType=2/.test(urlSeen) && /version=2/.test(urlSeen), 'connect URL carries version=2, clientId and authType=2');
  ok(subs.length === 3 && subs.slice(0, 3).every((s) => s.RequestCode === 17 && s.InstrumentList.length <= 100), '251 ids subscribed as quote mode in chunks of at most 100');
  ok(!JSON.stringify(st).includes('tok-secret'), 'status never shows the token');

  /* 2nd call: served by the feed; only the id the feed never sent (999) goes to REST */
  rest = [];
  process.env.DHAN_QUOTE_REUSE_MS = '0';
  const b = await c.quoteBatch('NSE_EQ', ids);
  ok(rest.length === 1 && rest[0].length === 1 && rest[0][0] === 999, 'only the id with no feed packet asked REST');
  ok(b['7'].last_price === 107 && b['7'].volume === 7000 && b['7'].ohlc.high === 112 && b['7'].ohlc.low === 98, 'feed quote in REST shape: last_price, volume, ohlc high/low');
  ok(b['999'].last_price === 1, 'the REST answer fills the gap');

  /* index: ticker packet, volume null not zero */
  const ix = await c.quoteBatch('IDX_I', [13]);
  await sleep(150);
  const ix2 = await c.quoteBatch('IDX_I', [13]);
  ok(ix2['13'].last_price === 22716.2 && ix2['13'].volume === null, 'index from ticker packet; volume null, never 0');

  /* options: FULL mode (21), depth + OI served; a nonsense book falls back to REST */
  await c.quoteBatch('NSE_FNO', [555, 777]); await c.quoteBatch('BSE_FNO', [888]);
  await sleep(200);
  ok(subs.some((m) => m.RequestCode === 21 && m.InstrumentList.some((i) => i.SecurityId === '555')), 'option legs subscribed in FULL mode (RequestCode 21)');
  ok(subs.filter((m) => m.InstrumentList.some((i) => i.ExchangeSegment === 'NSE_EQ')).every((m) => m.RequestCode === 17), 'stocks stay in QUOTE mode (17)');
  rest = [];
  const fo = await c.quoteBatch('NSE_FNO', [555, 777]);
  ok(fo['555'].depth.buy[0].price === 120.25 && fo['555'].depth.sell[0].price === 120.75 && fo['555'].oi === 456000, 'option from feed with best bid 120.25 / ask 120.75 and OI');
  ok(fo['555'].depth.buy[0].quantity === 750 && fo['555'].depth.sell[4].price === 120.95, 'all 5 depth levels read (qty and price)');
  ok(rest.length === 1 && rest[0].length === 1 && rest[0][0] === 777, 'a book with bid above ask is rejected and REST answers that leg');
  const q5 = fo['555'];
  ok(q5.depth.buy[0].price === 120.25 && q5.depth.sell[0].price === 120.75 && q5.last_price === 120.5 && q5.oi === 456000 && Array.isArray(q5.depth.buy), 'feed quote has the REST shape the scanners parse (depth.buy[0].price, depth.sell[0].price, last_price, oi)');
  const bse = await c.quoteBatch('BSE_FNO', [888]);
  ok(bse['888'] && bse['888'].feedAt, 'SENSEX legs (BSE_FNO, segment code 8) served from the feed');

  /* all from feed → no REST call at all */
  rest = [];
  await c.quoteBatch('NSE_EQ', [1, 2, 3]);
  ok(rest.length === 0, 'a basket fully covered by the feed costs no REST call');

  /* feed dies → falls back to REST, nothing stale served */
  for (const cl of wss.clients) cl.terminate();
  await sleep(150);
  rest = [];
  const d = await c.quoteBatch('NSE_EQ', [1, 2]);
  ok(rest.length === 1 && d['1'].last_price === 1, 'socket closed: REST again, old feed values not served');

  /* reconnects on its own */
  await sleep(2600);
  ok(c.feedStatus().open, 'reconnected after the drop (backoff 2 s)');
  ok(c.feedStatus().connects === 2, 'two connections counted');

  /* disconnect code 807 (token expired) pauses reconnects */
  for (const cl of wss.clients) { const p = Buffer.alloc(10); p.writeUInt8(50, 0); p.writeUInt16LE(10, 1); p.writeUInt16LE(807, 8); cl.send(p); cl.close(); }
  await sleep(200);
  const s3 = c.feedStatus();
  ok(s3.lastDisconnect && s3.lastDisconnect.code === 807 && s3.pausedUntil, 'Dhan 807 (token expired) is recorded and reconnects pause 5 min');

  require('../dhan-tick-feed')._resetShared();
  wss.close();
  console.log(`\n${n} assertions passed`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
