/* TEST CATEGORIES — @test:unit @test:failure @test:integration
   Declared 2026-10-10 (PROGRESS-S1) from what this file ACTUALLY contains; nothing else is claimed. */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildDashboard, normalizeIndexQuotes, recordSample, historyFromCandles } = require('../dashboard-data');

const now = Date.parse('2026-10-05T05:00:00Z');
const metas = [
  { inst: 'NIFTY', underlyingKey: 'NSE_INDEX|Nifty 50', tradingEnabled: true },
  { inst: 'BANKNIFTY', underlyingKey: 'NSE_INDEX|Nifty Bank', tradingEnabled: true },
  { inst: 'FINNIFTY', underlyingKey: 'NSE_INDEX|Nifty Fin Service', tradingEnabled: false },
];
const quotes = Object.fromEntries(metas.map((m, i) => [m.underlyingKey.toUpperCase(), { price: 20000 + i, change: i === 0 ? 0 : null, at: now - 1000 }]));
const normalized = normalizeIndexQuotes(metas, quotes, { now, connector: 'dhan', marketOpen: true });
assert.equal(normalized.filter(q => q.price !== null).length, 3, 'mixed-case NSE registry keys must match uppercase broker keys');
assert.strictEqual(normalized[0].change, 0, 'a valid flat price change remains zero');
assert.strictEqual(normalized[1].changePct, null, 'missing change remains explicit null');
assert.strictEqual(normalized[0].source, 'dhan');
assert.equal(normalized[0].ageMs, 1000);
const bad = normalizeIndexQuotes(metas, { [metas[0].underlyingKey]: { price: null, error: 'not returned' } }, { now });
assert.strictEqual(bad[0].source, null, 'an error payload is not a broker quote');
assert.strictEqual(bad[0].change, null);
assert.equal(bad[0].error, 'not returned');
const undated = { [metas[0].underlyingKey]: { price: 24500 } };
const undatedCache = normalizeIndexQuotes(metas, undated, { now, marketOpen: true });
assert.strictEqual(undatedCache[0].updatedAt, null, 'projecting an undated cache must not invent an observation time');
assert.equal(undatedCache[0].freshness, 'missing');
const received = normalizeIndexQuotes(metas, undated, { now, receivedAt: now - 250, marketOpen: true });
assert.equal(received[0].ageMs, 250, 'a fresh source response may carry its explicit receipt time');
assert.equal(received[0].timestampBasis, 'receipt');

const samples = [];
assert.strictEqual(recordSample(samples, { price: 24500, at: 0 }, { now }), false, 'startup prices have no observation time');
assert.strictEqual(recordSample(samples, { price: 24500, at: now - 60000 }, { now }), false, 'stale prices must not acquire a new sample timestamp');
assert.strictEqual(recordSample(samples, { price: 24500, at: now - 1000, source: 'dhan' }, { now }), true);
assert.equal(samples[0].t, now - 1000, 'sample keeps the quote time');
assert.strictEqual(samples[0].volume, null, 'unknown volume is not zero');
assert.strictEqual(recordSample(samples, { price: 24500, at: now - 1000 }, { now }), false, 'cache replays do not create repeated ticks');
assert.strictEqual(recordSample(samples, { price: 0, at: now }, { now }), false);

const base = {
  now, metas, session: { inMarketHours: true, tradingDay: true, status: 'MARKET_OPEN' },
  quotes: { NIFTY: [{ price: 24500, at: now - 1000, source: 'upstox_ws' }] },
  book: { positions: [{ engine: 'bounce', inst: 'NIFTY', pnl: 100 }, { engine: 'pop-seller', inst: 'NIFTY', pnl: null, entryAt: '2026-09-02T10:00:00.000Z' }], unavailable: [] },
  closed: [{ exitAt: new Date(now).toISOString(), finalPnlAbs: 0 }],
  inbox: { ok: true, rows: [] }, gate: { feed: { level: 'CRITICAL' } },
};
const snapshot = buildDashboard(base);
assert.equal(snapshot.portfolio.openCount, 2, 'all book engines count, including engines outside /api/quant');
assert.strictEqual(snapshot.portfolio.realized, 0);
assert.strictEqual(snapshot.portfolio.knownUnrealized, 100);
assert.strictEqual(snapshot.portfolio.unrealized, null, 'partial P&L must not look like the total');
assert.strictEqual(snapshot.portfolio.total, null);
assert.strictEqual(snapshot.portfolio.complete, false);
assert(snapshot.issues.some(i => i.code === 'OLDER_POSITIONS'));
assert(snapshot.issues.some(i => i.code === 'FEED_HEALTH'));
assert.equal(snapshot.indices[0].freshness, 'fresh');
const enriched = buildDashboard({ ...base, quotes: { NIFTY: [
  { price: 24600, at: now - 200, source: 'dhan_ws' },
  { price: 24500, at: now - 1000, source: 'dhan', prevClose: 24400, high: 24700, low: 24300 },
] } });
assert.equal(enriched.indices[0].change, 200, 'a recent tick can reuse a measured previous close from the same source session');
assert.equal(enriched.indices[0].high, 24700);
const candleTs = [Date.parse('2026-10-01T05:00:00Z'), Date.parse('2026-10-05T03:40:00Z'), now - 60000, now, now + 60000];
const genuine = historyFromCandles({ timestamp: candleTs.map(t => t / 1000), close: [20000, 24400, 24500, 24600, 24700] }, { now });
assert.equal(genuine.length, 2, 'history excludes older sessions, pre-open and future candles');
assert.equal(genuine[0].t, now - 60000);
const charted = buildDashboard({ ...base, samples: {}, histories: { NIFTY: [...genuine, genuine[0]] } });
assert.equal(charted.indices[0].history.length, 2, 'broker history survives an empty live sample buffer without invented points');
const modes = buildDashboard({ ...base, engines: [
  { key: 'unknown', status: {} }, { key: 'known-paper', status: {}, paperOnly: true },
  { key: 'directional', status: { paperMode: false, autoEnabled: true } },
] });
assert.strictEqual(modes.engines[0].mode, null, 'an unknown engine mode must not be labeled paper');
assert.strictEqual(modes.engines[0].enabled, null);
assert.equal(modes.engines[1].mode, 'PAPER', 'paper-only capability is explicit');
assert.equal(modes.engines[2].mode, 'LIVE', 'an execution engine reports its actual independently selected mode');
const closed = buildDashboard({ ...base, session: { inMarketHours: false, afterClose: true, tradingDay: true, status: 'MARKET_CLOSED' } });
assert.equal(closed.indices[0].freshness, 'closed', 'after-hours quotes are explicitly closed');
assert.equal(closed.feeds.status, 'MARKET_CLOSED');
assert.strictEqual(closed.feeds.actionable, false);
assert(!closed.issues.some(i => i.code === 'FEED_HEALTH'), 'normal after-hours staleness must not claim an active outage');
const empty = buildDashboard({ ...base, book: { positions: [], unavailable: [] }, closed: [] });
assert.strictEqual(empty.portfolio.unrealized, 0, 'an empty known book really is zero');
const failed = buildDashboard({ ...base, book: null, closed: null, inbox: null });
assert.strictEqual(failed.portfolio.openCount, null);
assert.strictEqual(failed.portfolio.realized, null);
const unavailable = buildDashboard({ ...base, book: { positions: [], unavailable: ['bounce'] } });
assert.strictEqual(unavailable.portfolio.unrealized, null, 'an unavailable engine is not flat');
const future = buildDashboard({ ...base, quotes: { NIFTY: [{ price: 24500, at: now + 60000 }] } });
assert.strictEqual(future.indices[0].price, null, 'a future timestamp cannot certify freshness');
const midnightIST = Date.parse('2026-10-04T19:00:00Z');
const istDay = buildDashboard({ ...base, now: midnightIST, closed: [{ exitAt: '2026-10-04T18:40:00Z', finalPnlAbs: 42 }] });
assert.equal(istDay.market.day, '2026-10-05');
assert.equal(istDay.portfolio.realized, 42, 'today follows IST, including an exit on the previous UTC date');

// Exercise the actual route without booting engines, touching ledgers or asking
// a broker. Two simultaneous tabs must share one index request.
(async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const start = src.indexOf('async function _refreshIndexSnapshot()');
  const end = src.indexOf('// The home dashboard reads local snapshots only.', start);
  assert(start > 0 && end > start);
  let route, requests = 0, release, marketOpen = true;
  const pending = new Promise(resolve => { release = resolve; });
  const cache = { at: 0, data: null, promise: null };
  const context = {
    app: { get: (_, handler) => { route = handler; } }, _idxCache: cache, IDX_CACHE_MS: 4000,
    require: () => ({ allInstruments: () => metas.map(m => m.inst), catalog: inst => metas.find(m => m.inst === inst) }),
    live: { getIndexQuotes: async () => { requests++; await pending; return quotes; } },
    CONNECTOR_NAME: 'dhan', dashboardData: require('../dashboard-data'),
    getMarketSession: () => ({ inMarketHours: marketOpen }), Date,
    _istDateStr: () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10),
    _observeIndexQuote: () => {}, setTimeout: () => ({ unref() {} }), setInterval: () => ({ unref() {} }), MARKET_DATA_POLL_MS: 15000,
  };
  vm.runInNewContext(src.slice(start, end), context);
  const responses = [];
  const res = () => ({ json: value => responses.push(value), status: () => { throw new Error('unexpected route error'); } });
  const a = route({}, res()), b = route({}, res());
  assert.equal(requests, 1);
  release(); await Promise.all([a, b]);
  assert.equal(responses.length, 2);
  assert.equal(responses[0].quoted, 3, 'actual /api/indices uses normalized connector keys');
  assert.strictEqual(cache.promise, null, 'in-flight state clears on completion');
  await route({}, res());
  assert.equal(requests, 1, 'a recent snapshot is reused');
  cache.data = null; cache.at = 0;
  await context._pollDashboardIndices();
  assert.equal(requests, 2, 'the background collector warms a cold snapshot without any dashboard request');
  marketOpen = false;
  await context._pollDashboardIndices();
  assert.equal(requests, 2, 'a closed same-session snapshot consumes no repeated broker requests');

  const dashboardStart = src.indexOf("app.get('/api/dashboard',");
  const dashboardEnd = src.indexOf("app.get('/api/market-data/indicators',", dashboardStart);
  let dashboardRoute, dashboardResponse, upstreamCalls = 0;
  const engine = { status: () => ({ enabled: true, paperMode: true }), getHaltStatus: () => ({ halted: false }) };
  const feed = { status: () => ({ live: true }), last: new Map([['IDX_I:13', { last_price: 24600, at: now - 500, prevClose: 24500 }]]) };
  const localContext = {
    app: { get: (_, handler) => { dashboardRoute = handler; } },
    require: name => name === './instrument-registry'
      ? { allInstruments: () => metas.map(m => m.inst), catalog: inst => metas.find(m => m.inst === inst) }
      : name === './dhan-tick-feed' ? { peek: () => feed }
      : name === './upstox-tick-feed' ? { peek: () => null }
      : name === './market-calendar' ? { nextTradingDay: () => '2026-10-06' }
      : (() => { throw new Error(`unexpected dependency ${name}`); })(),
    Date: class extends Date { static now() { return now; } },
    dashboardData: require('../dashboard-data'), CONNECTOR_NAME: 'dhan',
    DhanConnector: { INDEX: { NIFTY: { id: 13 }, BANKNIFTY: { id: 25 }, FINNIFTY: { id: 27 } } },
    _idxCache: { data: null }, _indexObservations: new Map(),
    _marketSamples: {}, _hlRecord: {}, _indexCandleHistory: { NIFTY: genuine }, _chartCandleCache: {}, _psCandleCache: {}, getMarketSession: () => base.session,
    _positionsBookAll: () => base.book, closedPositions: [], niftyClosedPositions: [],
    live: { connected: true, getIndexQuotes: () => { upstreamCalls++; throw new Error('must never fetch'); } },
    engine, niftyEngine: engine, afternoonEngine: engine, niftyAfternoonEngine: engine,
    strangleEngine: engine, gammaBlastEngine: engine, bounceEngine: engine,
    buylowEngine: engine, signalPaperEngine: engine, agentsEngine: engine, trendRideEngine: engine,
    botRunning: true, process: { env: { TRADE_MODE: 'paper' }, uptime: () => 100 },
    dataGate: { status: () => base.gate }, _dataHealth: { status: 'HEALTHY' },
    alerter: { inbox: () => ({ ok: true, rows: [] }) },
  };
  vm.runInNewContext(src.slice(dashboardStart, dashboardEnd), localContext);
  dashboardRoute({}, { setHeader: () => {}, json: value => { dashboardResponse = value; }, status: () => { throw new Error('unexpected dashboard error'); } });
  assert.equal(upstreamCalls, 0, 'dashboard opens no upstream request');
  assert.equal(dashboardResponse.indices[0].price, 24600, 'the local WebSocket quote reaches the actual route');
  assert.equal(dashboardResponse.indices[0].source, 'dhan_ws');
  assert.equal(dashboardResponse.indices[0].timestampBasis, 'receipt', 'WebSocket arrival time is labeled receipt, not exchange quote time');
  assert.equal(dashboardResponse.portfolio.openCount, 2, 'actual dashboard exposes the whole book');
  assert.strictEqual(dashboardResponse.portfolio.unrealized, null);
  assert.equal(dashboardResponse.indices[0].history.length, 2, 'the route reuses real backfill candles with no upstream history call');

  const getterStart = src.indexOf('async function getLiveNiftyPrice()');
  const getterEnd = src.indexOf('async function getLiveBankNiftyPrice()', getterStart);
  const getterContext = {
    _niftyLivePrice: 24500, _niftyLivePriceAt: 0,
    live: { getNiftyPrice: async () => { throw new Error('offline'); } },
    _withTimeout: promise => promise, QUOTE_TIMEOUT_MS: 50,
    _updateHL: () => {}, _observeIndexQuote: () => {}, Date,
  };
  vm.runInNewContext(src.slice(getterStart, getterEnd), getterContext);
  await assert.rejects(() => getterContext.getLiveNiftyPrice(), /No recorded NIFTY quote/, 'cold-start 24500 must not survive a failed source read');

  const observerStart = src.indexOf('function _observeIndexQuote(');
  const observerEnd = src.indexOf('function _withTimeout(', observerStart);
  const observations = new Map();
  const observerContext = { DATA_SOURCE: 'dhan', dashboardData: require('../dashboard-data'), Date, Map,
    live: { _quoteCache: new Map([['NIFTY', { price: 24500, at: now - 10000 }]]) },
    _indexObservations: observations };
  vm.runInNewContext(src.slice(observerStart, observerEnd), observerContext);
  observerContext._observeIndexQuote('NIFTY', { price: 24500, timestamp: new Date(now) }, 'dhan', now);
  assert.equal(observations.get('NIFTY').at, now - 10000, 'a connector cache wrapper cannot refresh the source receipt time');
  console.log('dashboard-data: quote mapping, observation freshness, honest book totals and shared index requests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
