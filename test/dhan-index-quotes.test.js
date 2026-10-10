/* TEST CATEGORIES — @test:unit @test:integration
   Declared 2026-10-10 (PROGRESS-S1) from what this file ACTUALLY contains; nothing else is claimed. */
'use strict';
const assert = require('assert');
const DhanConnector = require('../dhan-connector');
const { buildDashboard } = require('../dashboard-data');

(async () => {
  let now = Date.parse('2026-10-05T05:00:00Z'), calls = 0, lastPath, lastBody;
  const rows = {
    13: { last_price: 20000, net_change: 100, volume: 0, ohlc: { open: 19850, close: 20000, high: 20050, low: 19800 } },
    25: { last_price: 52000, net_change: 0, ohlc: { high: 0, low: 0 } },
    27: { last_price: 25000 }, 442: { last_price: 13500, net_change: -100 },
    51: { last_price: 72000, net_change: 50 }, 69: { last_price: 60000, net_change: -50 },
  };
  const connector = new DhanConnector({ now: () => now });
  connector._serialiseQuote = fn => Promise.resolve().then(fn);
  connector._post = async (endpoint, body) => {
    calls++; lastPath = endpoint; lastBody = body;
    return { data: { IDX_I: rows } };
  };
  const [nifty, bank, quotes] = await Promise.all([
    connector.getNiftyPrice(), connector.getBankNiftyPrice(),
    connector.getIndexQuotes(['NSE_INDEX|Nifty 50', 'SENSEX', 'FINNIFTY']),
  ]);
  assert.equal(calls, 1, 'single-index prices and dashboard strip share one concurrent six-index request');
  assert.equal(lastPath, '/v2/marketfeed/quote', 'the full quote replaces LTP, without another request');
  assert.equal(new Set(lastBody.IDX_I).size, 6);
  assert.equal(nifty.price, 20000);
  assert.equal(nifty.prevClose, 19900, 'previous close uses net_change, never the equal-to-price day close');
  assert.equal(nifty.change, 100);
  assert.equal(nifty.changePct, 0.5);
  assert.equal(nifty.high, 20050);
  assert.equal(nifty.low, 19800);
  assert.strictEqual(nifty.volume, 0, 'a broker-reported zero volume is retained');
  assert.strictEqual(bank.change, 0, 'a real flat change remains zero');
  assert.strictEqual(bank.high, null, 'missing OHLC does not become a zero level');
  assert.strictEqual(quotes.FINNIFTY.change, null, 'an omitted change is unknown');
  assert.strictEqual(quotes.FINNIFTY.prevClose, null);
  assert.equal(quotes['NSE_INDEX|NIFTY 50'].at, now);
  const receipt = now;
  now += 100;
  const cached = await connector.getNiftyPrice();
  assert.equal(calls, 1);
  assert.equal(cached.timestamp.getTime(), receipt, 'cache access preserves the original receipt time');
  const snapshot = buildDashboard({
    now, session: { inMarketHours: true, tradingDay: true },
    metas: [{ inst: 'NIFTY', tradingEnabled: true }],
    quotes: { NIFTY: [connector._quoteCache.get('NIFTY')] },
    book: { positions: [], unavailable: [] }, closed: [], inbox: { ok: true, rows: [] },
  });
  assert.equal(snapshot.indices[0].prevClose, 19900, 'the local connector cache is enough to render dashboard change metadata');
  assert.equal(snapshot.indices[0].change, 100);
  assert.equal(snapshot.indices[0].ageMs, 100);
  const unknown = await connector.getIndexQuotes(['UNKNOWN']);
  assert.strictEqual(unknown.UNKNOWN.price, null);
  assert.equal(calls, 1, 'an unknown index consumes no request');
  now += 60000;
  delete rows[13];
  const missing = await connector.getIndexQuotes(['NIFTY']);
  assert.strictEqual(missing.NIFTY.price, null, 'a missing new source row cannot renew a stale cache timestamp');
  assert.equal(connector._quoteCache.get('NIFTY').at, receipt);
  assert.equal(calls, 2);
  console.log('dhan-index-quotes: batched full metadata, shared cache, original timestamps and missing source rows passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
