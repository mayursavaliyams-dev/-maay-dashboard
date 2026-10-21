'use strict';
/* T263 (docs/198 §67): "no BANKNIFTY quote" is 503 NO_QUOTE, not a 500 server fault.
 *
 * Measured 2026-10-20 (Dussehra holiday, boots 13:15 + 16:40, data/logs/server.log): Dhan's one IDX_I quote batch
 * carried NIFTY + SENSEX but no usable BANKNIFTY price 28 times ("Dhan returned no usable price for BANKNIFTY"),
 * and nothing was cached since boot → GET /api/banknifty 500 "Failed to fetch BANKNIFTY data" and
 * GET /api/trade-plan/banknifty 500 "No recorded BANKNIFTY quote is available" on every page poll (S2 14:0x).
 * The 10-21 08:49 trading-day boot answers 200 (0 errors) — the gap is "no data", not a broken route.
 *
 * The handlers are cut out of server.js and RUN against a fake res with stubbed free variables.
 * Failed first on the old code (2026-10-21 08:5x: "no quote and no cache → 503").
 * @test:characterization @test:regression
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

let n = 0;
function ok(cond, msg) {
  if (!cond) { console.error('  FAIL ' + msg); process.exit(1); }
  n++; console.log('  ok ' + msg);
}

function cut(needle) {
  const k = SRC.indexOf(needle);
  ok(k > 0 && SRC.indexOf(needle, k + 1) < 0, `server.js mounts ${needle.slice(9, -1)} exactly once`);
  const block = SRC.slice(k, SRC.indexOf('\n});', k) + 4);
  const h0 = block.indexOf(',', needle.length - 1);
  return block.slice(h0 + 1, block.lastIndexOf(');')).trim();
}
function fakeRes() {
  return {
    statusCode: 200, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; this.headersSent = true; return this; },
  };
}
const SESSION = { inMarketHours: false, status: 'MARKET_CLOSED_HOLIDAY' };

/* ── 1. /api/banknifty ── */
const BN_FREE = ['live', '_withTimeout', 'QUOTE_TIMEOUT_MS', 'DATA_SOURCE', '_bankNiftyLivePriceAt', '_bankNiftyLivePrice',
  '_observeIndexQuote', '_updateHL', 'getMarketSession', 'botRunning', 'console'];
const bnSrc = cut('app.get("/api/banknifty"');
function bnHandler(env) {
  const quiet = { error() {}, log() {}, warn() {} };
  return new Function(...BN_FREE, 'return (' + bnSrc + ');')(
    env.live, (p) => p, 2500, 'dhan', env.at || 0, env.price || 0,
    () => {}, () => {}, () => SESSION, false, quiet);
}
function noPrice() { const e = new Error('Dhan returned no usable price for BANKNIFTY'); e.code = 'DHAN_NO_PRICE'; return Promise.reject(e); }

(async () => {
  let res = fakeRes();
  await bnHandler({ live: { getBankNiftyPrice: noPrice } })({ query: {} }, res);
  ok(res.statusCode === 503, 'no quote and no cache → 503 (was 500)');
  ok(res.body && res.body.error === 'Failed to fetch BANKNIFTY data', 'error text unchanged, so pages that show it read the same');
  ok(res.body.code === 'NO_QUOTE', 'code NO_QUOTE, so a page can tell "no data yet" from "broken"');
  ok(typeof res.body.reason === 'string' && /no usable price for BANKNIFTY/.test(res.body.reason), 'reason carries the feed message');
  ok(res.body.marketStatus === 'MARKET_CLOSED_HOLIDAY' && res.body.marketOpen === false, 'marketStatus + marketOpen from getMarketSession');
  ok(!('price' in res.body), 'no price field — nothing that looks like data');

  res = fakeRes();
  await bnHandler({ live: { getBankNiftyPrice: () => Promise.reject(new Error('BANKNIFTY quote timed out after 2500ms')) } })({ query: {} }, res);
  ok(res.statusCode === 503 && res.body.code === 'NO_QUOTE' && /timed out/.test(res.body.reason), 'a quote timeout with no cache is the same 503 NO_QUOTE');

  res = fakeRes();
  await bnHandler({ live: { getBankNiftyPrice: noPrice }, at: 1, price: 51234.5 })({ query: {} }, res);
  ok(res.statusCode === 200 && res.body.price === '51234.50' && res.body.source === 'cache', 'a recorded quote still answers 200 source cache (unchanged)');

  res = fakeRes();
  await bnHandler({ live: { getBankNiftyPrice: () => Promise.resolve({ price: 51300, volume: 7 }) } })({ query: {} }, res);
  ok(res.statusCode === 200 && res.body.price === '51300.00' && res.body.source === 'dhan' && res.body.suggestedStrike === '51300 CE / 51300 PE',
    'a live quote answers 200 source dhan (unchanged)');

  /* ── 2. /api/trade-plan/:inst ── */
  const TP_FREE = ['_assembleSignalContext', 'metaLabel', '_metaInputFrom', '_metaCalibrator', 'tradePlanner', '_eventFilterFor', 'vrpMonitor', 'process'];
  const tpSrc = cut("app.get('/api/trade-plan/:inst(nifty|sensex|banknifty)'");
  const tp = (err) => new Function(...TP_FREE, 'return (' + tpSrc + ');')(
    async () => { throw err; }, {}, () => ({}), null, {}, () => null, {}, { env: {} });
  res = fakeRes();
  await tp(new Error('No recorded BANKNIFTY quote is available'))({ params: { inst: 'banknifty' }, query: {} }, res);
  ok(res.statusCode === 503 && res.body.ok === false && res.body.code === 'NO_QUOTE', 'trade-plan: "No recorded <INDEX> quote" → 503 NO_QUOTE (was 500)');
  ok(res.body.error === 'No recorded BANKNIFTY quote is available', 'trade-plan: error text unchanged');
  res = fakeRes();
  await tp(new Error('regime boom'))({ params: { inst: 'nifty' }, query: {} }, res);
  ok(res.statusCode === 500 && res.body.ok === false && res.body.error === 'regime boom' && !('code' in res.body),
    'trade-plan: any other failure stays 500 (a real fault is not hidden)');

  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error('  FAIL ' + (e && e.stack || e)); process.exit(1); });
