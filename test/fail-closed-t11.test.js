'use strict';
/**
 * T11 — FIVE HIDDEN UNSAFE STATES (found in PERF-DEBT batch 1, d1df5ae4). docs/228.
 *
 * Written in two stages, as TEAM-PROTOCOL §5 requires for order/risk code:
 *   STAGE 1 (characterization, run 2026-10-11 18:54 IST on the UNFIXED code, 23 assertions
 *     passed; kept verbatim in backups/T11-failclosed_2026-10-11/fail-closed-t11.characterization.test.js
 *     with its output in characterization-run.txt) pinned what the code did. Every "WAS:" line
 *     below quotes that pinned behaviour.
 *   STAGE 2 (this file) asserts the fixed, fail-closed behaviour, and that the paths which
 *     were already safe did not move.
 *
 * server.js routes are sliced out of the real file and run with stubbed dependencies —
 * booting server.js would start the engines and write the paper ledgers.
 *
 * @test:characterization @test:failure @test:regression @test:unit
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SERVER = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
let n = 0, failures = 0;
const pending = [];
const t = (name, fn) => pending.push([name, fn]);
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const ok = (c, m) => { n++; assert.ok(c, m); };

/** the text between two markers (start included, end excluded) — throws if either is missing */
function slice(src, start, end) {
  const a = src.indexOf(start);
  if (a < 0) throw new Error(`marker not found: ${start}`);
  const b = src.indexOf(end, a + start.length);
  if (b < 0) throw new Error(`end marker not found: ${end}`);
  return src.slice(a, b);
}
const quiet = () => {};
const noteCatch = Object.assign((tag) => { noteCatch.tags.push(tag); }, { tags: [] });
function withQuietConsole(fn) {
  return async () => {
    const w = console.warn, l = console.log;
    console.warn = quiet; console.log = quiet;
    try { await fn(); } finally { console.warn = w; console.log = l; }
  };
}
function fakeRes() {
  const r = { code: 200, body: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}
/** run a sliced server.js block that registers app.get routes; returns {path: handler} */
function routesFrom(block, deps) {
  const handlers = {};
  const app = { get: (p, ...fns) => { handlers[p] = fns[fns.length - 1]; }, patch: quiet, post: quiet };
  const names = Object.keys(deps);
  // eslint-disable-next-line no-new-func
  new Function('app', ...names, block)(app, ...names.map((k) => deps[k]));
  return handlers;
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. dhan-connector getPositions / getOrders — 2xx with a non-JSON body
//    WAS: getPositions() and getOrders() resolved to [] — the same value as a flat account.
// ═════════════════════════════════════════════════════════════════════════════
const DhanConnector = require(path.join(ROOT, 'dhan-connector.js'));
const { readBrokerPositions } = require(path.join(ROOT, 'broker-positions.js'));
const reconciliation = require(path.join(ROOT, 'reconciliation.js'));
/** a connector whose replies come from a queue of [status, body] */
function dhanReplying(...replies) {
  const q = replies.slice();
  return new DhanConnector({
    tokenProvider: async () => ({ ok: true, token: 't' }),
    fetchImpl: async () => { const [status, body] = q.length > 1 ? q.shift() : q[0]; return { status, text: async () => body }; },
  });
}
const HTML = [200, '<html>maintenance</html>'];
const POS = [{ tradingSymbol: 'NIFTY-Oct2026-24000-CE', securityId: '1', netQty: -65, positionType: 'SHORT' }];

t('1 FIX: getPositions on 2xx + HTML body THROWS a typed UNKNOWN error, not []', withQuietConsole(async () => {
  const c = dhanReplying(HTML);
  const e = await c.getPositions().then(() => null, (x) => x);
  ok(e, 'it must not resolve');
  eq(e.code, 'BROKER_POSITIONS_UNAVAILABLE');
  eq(e.unknown, true); eq(e.stale, true); eq(e.lastKnown, null);
  ok(/UNKNOWN, not empty/.test(e.message), e.message);
}));
t('1 FIX: getOrders on 2xx + HTML body THROWS BROKER_ORDERS_UNAVAILABLE', withQuietConsole(async () => {
  const e = await dhanReplying(HTML).getOrders().then(() => null, (x) => x);
  ok(e); eq(e.code, 'BROKER_ORDERS_UNAVAILABLE'); eq(e.unknown, true);
}));
t('1 FIX: an object without a list ({} / {data:null}) is UNKNOWN too', withQuietConsole(async () => {
  for (const body of ['{}', '{"data":null}', '{"status":"failure"}']) {
    const e = await dhanReplying([200, body]).getPositions().then(() => null, (x) => x);
    ok(e && e.unknown === true, `body ${body} must be UNKNOWN`);
  }
}));
t('1 FIX: the last good book rides on the error (marked stale), and is a copy', withQuietConsole(async () => {
  const c = dhanReplying([200, JSON.stringify(POS)], HTML);
  const good = await c.getPositions();
  eq(good.length, 1);
  const e = await c.getPositions().then(() => null, (x) => x);
  ok(e && e.lastKnown, 'lastKnown present');
  eq(e.lastKnown.rows.length, 1); ok(e.lastKnown.rows !== good, 'a copy, not the live array'); ok(typeof e.lastKnown.at === 'string');
  eq(c._stats.bookUnknown, 1);
}));
t('1 UNCHANGED: a real empty list [] and {data:[...]} still parse', withQuietConsole(async () => {
  const empty = await dhanReplying([200, '[]']).getPositions();
  ok(Array.isArray(empty) && empty.length === 0);
  const wrapped = await dhanReplying([200, JSON.stringify({ data: POS })]).getOrders();
  eq(wrapped.length, 1);
}));
t('1 UNCHANGED: an HTTP error still throws from _get (DHAN_HTTP)', withQuietConsole(async () => {
  const e = await dhanReplying([503, 'down']).getPositions().then(() => null, (x) => x);
  ok(e); eq(e.code, 'DHAN_HTTP');
}));
t('1 CALLERS: broker-positions -> UNAVAILABLE (positions null, stale, lastKnown); reconcile -> blocking', withQuietConsole(async () => {
  const c = dhanReplying([200, JSON.stringify(POS)], HTML);
  await c.getPositions();
  const view = await readBrokerPositions(c);
  eq(view.status, 'UNAVAILABLE'); eq(view.positions, null);
  eq(view.stale, true); eq(view.unknown, true); eq(view.lastKnown.rows.length, 1);
  const r = reconciliation.reconcile({ internal: { ok: true, positions: [] }, broker: view });
  eq(r.verdict, 'UNAVAILABLE'); eq(r.blocking, true);
  // WAS: the HTML body became [] -> EMPTY_UNVERIFIABLE (still blocking, but only because Dhan
  // lacks the marker; the connector itself had said "empty").
}));

// ═════════════════════════════════════════════════════════════════════════════
// 2. server.js _computeRegime — failed VIX / event-risk inputs
//    WAS: event-risk failure -> eventRisk 0, event score 100; VIX failure -> panic score 100
//    (a FAILED VIX scored safer than a real VIX 25 spike); no record of which inputs failed.
// ═════════════════════════════════════════════════════════════════════════════
const REGIME_BLOCK = slice(SERVER, 'const _regimeSmooth = {};', 'app.get(\'/api/regime/:inst');
const SERIES = Array.from({ length: 250 }, (_, i) => 10 + (i % 20) * 0.5);   // 10 .. 19.5
/** a _computeRegime bound to a mutable input state (so one smoothing window spans several calls) */
function regimeFn(state) {
  const volContext = require(path.join(ROOT, 'vol-context.js'));
  const closes = Array.from({ length: 300 }, (_, i) => 24000 + Math.sin(i / 3) * 40);
  const deps = {
    getInstrumentMeta: () => ({ priceGetter: async () => 24000,
      chainGetter: async () => { if (state.chainFails) throw new Error('chain down'); return { strikes: [{ ce: { oi: 100 }, pe: { oi: 100 } }] }; } }),
    eventEngine: {
      getVix: async () => { if (state.vixFails) throw new Error('vix feed down'); return { value: state.vix ?? 14 }; },
      getVixHistory: async () => state.hist || SERIES,
      eventRiskScore: async () => { if (state.eventFails) throw new Error('event engine down'); return { score: state.event ?? 20 }; },
    },
    volContext,
    _chartFetchCandles: async () => ({ timestamp: closes.map((_, i) => 1.7e9 + i * 86400), close: closes }),
    _noteCatch: noteCatch,
  };
  const names = Object.keys(deps);
  // eslint-disable-next-line no-new-func
  return new Function(...names, `${REGIME_BLOCK}\nreturn _computeRegime;`)(...names.map((k) => deps[k]));
}
const failedNames = (r) => r.failedInputs.map((f) => f.input).sort().join(',');

t('2 FIX: event-risk fetch fails -> verdict UNKNOWN, event score 0, eventRisk null, named', async () => {
  const r = await regimeFn({ eventFails: true })('NIFTY');
  eq(r.verdict, 'UNKNOWN'); eq(r.scores.event, 0); eq(r.components.eventRisk, null);
  eq(r.inputsOk, false); ok(failedNames(r).includes('eventRisk'));
});
t('2 FIX: VIX fetch fails -> verdict UNKNOWN, panic score 0, named (vix + the inputs that need it)', async () => {
  const r = await regimeFn({ vixFails: true })('NIFTY');
  eq(r.verdict, 'UNKNOWN'); eq(r.scores.panic, 0); eq(r.components.ivImplied, null);
  eq(failedNames(r), 'ivp,vix,vrp');
});
t('2 FIX: a failed VIX now scores no safer than a real VIX 25 spike', async () => {
  const failed = await regimeFn({ vixFails: true })('NIFTY');
  const spike = await regimeFn({ vix: 25 })('NIFTY');
  ok(failed.scores.panic <= spike.scores.panic);
});
t('2 FIX: everything failing is UNKNOWN (WAS: raw 63 = SELL-ON)', async () => {
  const r = await regimeFn({ vixFails: true, eventFails: true, chainFails: true })('NIFTY');
  eq(r.verdict, 'UNKNOWN'); ok(r.score < 45, `cautious score, got ${r.score}`);
});
t('2 FIX: a failed favourability input (IVP) cannot ride a smoothed SELL-ON', async () => {
  const st = { vix: 19 };
  const f = regimeFn(st);
  let r;
  for (let i = 0; i < 4; i++) r = await f('NIFTY');
  eq(r.verdict, 'SELL-ON'); eq(r.inputsOk, true);
  st.hist = [15, 16];                      // too short to rank → IVP unavailable
  r = await f('NIFTY');
  eq(failedNames(r), 'ivp'); eq(r.scores.ivp, 0);
  ok(r.score >= 62, 'the smoothed score alone would still say SELL-ON');
  ok(r.verdict !== 'SELL-ON', `verdict follows the cautious raw reading, got ${r.verdict}`);
});
t('2 UNCHANGED: all inputs good -> inputsOk, failedInputs [], a normal verdict', async () => {
  const r = await regimeFn({})('NIFTY');
  eq(r.inputsOk, true); eq(r.failedInputs.length, 0);
  ok(['SELL-ON', 'REDUCE', 'STAND-DOWN'].includes(r.verdict));
});
t('2 CALLERS: trade-planner UNKNOWN -> NO_TRADE (no credit, no debit spread)', () => {
  const tp = require(path.join(ROOT, 'trade-planner.js'));
  for (const decision of ['HOLD', 'BUY']) {
    const p = tp.planTrade({ regime: 'UNKNOWN', decision, probability: 90, spot: 24000, step: 50, emPts: 200, lotSize: 65 });
    eq(p.structure, 'NO_TRADE'); ok(/UNKNOWN/.test(p.reason));
  }
});
t('2 CALLERS: pop-seller market profile — UNKNOWN or missing regime blocks selling', () => {
  const P = require(path.join(ROOT, 'pop-seller.js'));
  const chain = [{ strike: 24000, ce: { ltp: 40, iv: 24, oi: 1000, volume: 100 }, pe: { ltp: 38, iv: 23, oi: 1000, volume: 100 } }];
  const now = new Date('2026-07-09T05:30:00.000Z');
  for (const regime of [{ verdict: 'UNKNOWN' }, null, { verdict: 'n/a' }]) {
    const m = P.buildMarketProfile({ inst: 'NIFTY', spot: 24000, chainStrikes: chain, atmIV: 24, regime, now });
    eq(m.allowSelling, false, `regime ${JSON.stringify(regime)} must block selling`);
  }
  const on = P.buildMarketProfile({ inst: 'NIFTY', spot: 24000, chainStrikes: chain, atmIV: 24, regime: { verdict: 'SELL-ON' }, now });
  eq(on.allowSelling, true, 'SELL-ON unchanged');
});
t('2 CALLERS: agents rangeGate — UNKNOWN is not SELL-ON, so no condor', () => {
  const ag = require(path.join(ROOT, 'agents-engine.js'));
  const g = ag.rangeGate({ inMarketHours: true, directionalGo: false, decision: 'HOLD', ivp: 80, ivpMin: 50,
    regime: 'UNKNOWN', eventRisk: 10, vix: 14, maxSell: 1, sellsToday: 0 });
  eq(g.go, false);
});

// ═════════════════════════════════════════════════════════════════════════════
// 3. execution-engine trend gate — gate ON and the trend provider throws
//    WAS: the entry went through un-gated (fails OPEN).
// ═════════════════════════════════════════════════════════════════════════════
const ExecutionEngine = require(path.join(ROOT, 'execution-engine.js'));
async function ticksWithGate({ gateOn, provider, ticks = 1 }) {
  const realNow = Date.now;
  const prevEnv = process.env.TREND_GATE_ENABLED;
  const prevWarn = console.warn;
  Date.now = () => Date.parse('2026-10-12T04:30:00Z');   // Mon 10:00 IST — inside the entry window
  process.env.TREND_GATE_ENABLED = gateOn ? 'true' : 'false';
  console.warn = quiet;
  try {
    const e = new ExecutionEngine({ instrumentName: 'TEST', getSignal: () => 'CALL', getOpenPosition: () => null,
      getTradesToday: () => 0, getMaxTrades: () => 2 });
    e.autoEnabled = true; e._lastSignal = 'WAIT'; e._consecLosses = 0;
    const entered = [];
    e._enter = async (s) => { entered.push(s); };
    e.setTrendProvider(provider);
    for (let i = 0; i < ticks; i++) await e.tick();
    return { e, entered };
  } finally {
    Date.now = realNow; console.warn = prevWarn;
    if (prevEnv === undefined) delete process.env.TREND_GATE_ENABLED; else process.env.TREND_GATE_ENABLED = prevEnv;
  }
}
const boom = () => { throw new Error('trend feed down'); };

t('3 FIX: gate ON + provider throws -> entry BLOCKED, counted, recorded', async () => {
  const { entered, e } = await ticksWithGate({ gateOn: true, provider: boom });
  eq(entered.length, 0);
  eq(e._trendGateErrors, 1); eq(e._blockedByTrendGateErrorCount, 1);
  eq(e._lastSignal, 'CALL'); ok(/trend feed down/.test(e._lastTrendGateError.error));
});
t('3 FIX: the blocked edge is not retried every tick (same rule as a trend block)', async () => {
  const { entered, e } = await ticksWithGate({ gateOn: true, provider: boom, ticks: 3 });
  eq(entered.length, 0); eq(e._trendGateErrors, 1);
});
t('3 UNCHANGED: gate OFF + provider throws -> entry goes through, provider never consulted', async () => {
  const { entered, e } = await ticksWithGate({ gateOn: false, provider: boom });
  eq(entered.join(), 'CALL'); eq(e._trendGateErrors, undefined);
});
t('3 UNCHANGED: gate ON + strong opposing trend -> blocked', async () => {
  const { entered } = await ticksWithGate({ gateOn: true,
    provider: () => ({ confidence: 80, recommend: 'BUY_PUT', lastOppositeMinsAgo: 10, trend: 'DOWN' }) });
  eq(entered.length, 0);
});
t('3 UNCHANGED: gate ON + agreeing trend -> enters', async () => {
  const { entered } = await ticksWithGate({ gateOn: true, provider: () => ({ confidence: 80, recommend: 'BUY_CALL' }) });
  eq(entered.join(), 'CALL');
});

// ═════════════════════════════════════════════════════════════════════════════
// 4. /api/nifty/position — LTP read fails
//    WAS: the stored price (400) was used, peak ratcheted 260 -> 400, the locked floor moved
//    up from 180, and the response had no stale flag.
// ═════════════════════════════════════════════════════════════════════════════
const STOP_FN = slice(SERVER, 'function updateAutomaticMovingStop(', '// Enter paper position');
const NIFTY_ROUTE = slice(SERVER, "app.get('/api/nifty/position'", "app.patch('/api/nifty/position/price'");
function niftyRoute(position, { ltpFails = false, strikes = null } = {}) {
  const session = { inMarketHours: true, status: 'OPEN' };
  const deps = {
    niftyOpenPosition: position, niftyClosedPositions: [],
    getLiveNiftyPrice: async () => 24000,
    live: { getNiftyOptionChain: async () => { if (ltpFails) throw new Error('chain down'); return { strikes: strikes || [{ strike: 24000, ce: { ltp: 300 }, pe: { ltp: 50 } }] }; } },
    getMarketSession: () => session,
    _noteCatch: noteCatch,
  };
  return routesFrom(`${STOP_FN}\n${NIFTY_ROUTE}`, deps)['/api/nifty/position'];
}
const openPos = (extra = {}) => ({ type: 'CE', strike: 24000, entryPrice: 100, currentPrice: 260, peakPrice: 260,
  sl: 50, trailLocked: true, lockedFloor: 180, movingStop: 180, ...extra });

t('4 FIX: LTP read fails -> stop NOT moved, stale:true with the age of the last good price', withQuietConsole(async () => {
  const at = Date.now() - 90000;
  const pos = openPos({ currentPrice: 400, priceAt: at });
  const res = fakeRes();
  await niftyRoute(pos, { ltpFails: true })({ query: {} }, res);
  eq(res.body.stale, true); eq(res.body.status, 'PRICE_STALE');
  ok(res.body.priceAgeMs >= 90000 && res.body.priceAgeMs < 120000, `age ${res.body.priceAgeMs}`);
  eq(res.body.lastGoodPriceAt, new Date(at).toISOString());
  eq(pos.peakPrice, 260, 'peak not ratcheted on a stale price');
  eq(pos.lockedFloor, 180, 'floor not moved'); eq(pos.movingStop, 180, 'moving stop not moved');
  eq(res.body.currentPrice, 400, 'the stored price is shown, labelled stale');
  ok(/chain down/.test(pos.lastPriceError));
}));
t('4 FIX: never priced -> stale:true, priceAgeMs null (unknown age, not 0)', withQuietConsole(async () => {
  const res = fakeRes();
  await niftyRoute(openPos(), { ltpFails: true })({ query: {} }, res);
  eq(res.body.stale, true); eq(res.body.priceAgeMs, null); eq(res.body.lastGoodPriceAt, null);
}));
t('4 FIX: strike missing from the chain / LTP 0 is a failed read too', withQuietConsole(async () => {
  for (const strikes of [[{ strike: 23000, ce: { ltp: 1 }, pe: { ltp: 1 } }], [{ strike: 24000, ce: { ltp: 0 }, pe: { ltp: 0 } }]]) {
    const pos = openPos({ currentPrice: 400 });
    const res = fakeRes();
    await niftyRoute(pos, { strikes })({ query: {} }, res);
    eq(res.body.stale, true); eq(pos.peakPrice, 260);
  }
}));
t('4 UNCHANGED: a fresh LTP moves the stop as before, stale:false, priceAt stamped', withQuietConsole(async () => {
  const pos = openPos();
  const res = fakeRes();
  await niftyRoute(pos)({ query: {} }, res);
  eq(res.body.stale, false); eq(res.body.currentPrice, 300);
  eq(pos.peakPrice, 300); ok(pos.lockedFloor > 180, 'floor ratchets on a fresh price');
  ok(typeof pos.priceAt === 'number');
}));

// ═════════════════════════════════════════════════════════════════════════════
// 5. /api/signal/:inst — the expiry check fails
//    WAS: a throw, or no row for the instrument, became isExpiry=false — a normal-day,
//    tradeable plan (60 min hold for HIGH conviction).
// ═════════════════════════════════════════════════════════════════════════════
const SIGNAL_ROUTE = slice(SERVER, "app.get('/api/signal/:inst(nifty|sensex)'", '// PAYOFF BUILDER');
function signalRoute({ detect, throws }) {
  const ms = { decision: 'BUY', direction: 'BULLISH', probability: 70, conviction: 'HIGH', net: 30, drivers: [],
    generatedAt: 'x', signalId: 's1',
    _chain: { spot: 24000, atm: 24000, step: 50, strikes: [{ strike: 24000, ce: { ltp: 100, iv: 14 }, pe: { ltp: 90, iv: 14 } }] } };
  const deps = {
    gatherMasterSignal: async () => ms,
    gammaBlastEngine: { status: () => { if (throws) throw new Error('detector down'); return { detect }; } },
    signalEngine: require(path.join(ROOT, 'signal-engine.js')),
    PS_INSTS: { NIFTY: { lot: 65 } },
    _noteCatch: noteCatch,
  };
  return routesFrom(SIGNAL_ROUTE.slice(0, SIGNAL_ROUTE.lastIndexOf('// ═')), deps)['/api/signal/:inst(nifty|sensex)'];
}
const callSignal = async (opts) => { const res = fakeRes(); await signalRoute(opts)({ params: { inst: 'nifty' }, query: {} }, res); return res.body; };

t('5 FIX: expiry check throws -> NO TRADE, expiryStatus UNKNOWN', async () => {
  const b = await callSignal({ throws: true });
  eq(b.tradeable, false); eq(b.signal, 'NO TRADE'); eq(b.expiryStatus, 'UNKNOWN'); ok(/UNKNOWN/.test(b.reason));
});
t('5 FIX: detector has no row for the inst -> UNKNOWN', async () => {
  const b = await callSignal({ detect: {} });
  eq(b.tradeable, false); eq(b.expiryStatus, 'UNKNOWN');
});
t('5 FIX: a row with no expiry (isExpiryToday false by construction) -> UNKNOWN', async () => {
  const b = await callSignal({ detect: { NIFTY: { expiry: null, isExpiryToday: false } } });
  eq(b.expiryStatus, 'UNKNOWN'); eq(b.tradeable, false);
});
t('5 UNCHANGED: known normal day -> tradeable, 60 min hold, expiryStatus NORMAL', async () => {
  const b = await callSignal({ detect: { NIFTY: { expiry: '2026-10-13', isExpiryToday: false } } });
  eq(b.tradeable, true); eq(b.expectedHoldingMin, 60); eq(b.expiryStatus, 'NORMAL');
});
t('5 UNCHANGED: known expiry day -> expiry rules (36 min hold), expiryStatus EXPIRY', async () => {
  const b = await callSignal({ detect: { NIFTY: { expiry: '2026-10-13', isExpiryToday: true } } });
  eq(b.expectedHoldingMin, 36); eq(b.expiryStatus, 'EXPIRY');
});
t('5 UNCHANGED: buildPlan with isExpiry undefined (a caller that never asked) keeps the old plan', () => {
  const se = require(path.join(ROOT, 'signal-engine.js'));
  const p = se.buildPlan({ decision: 'BUY', direction: 'BULLISH', probability: 70, conviction: 'HIGH', net: 30 },
    { inst: 'NIFTY', spot: 24000, atm: 24000, strikes: [{ strike: 24000, ce: { ltp: 100, iv: 14 }, pe: { ltp: 90 } }] });
  eq(p.tradeable, true); eq(p.expiryStatus, 'NOT_CHECKED');
});

(async () => {
  for (const [name, fn] of pending) {
    try { await fn(); console.log(`  ✓ ${name}`); }
    catch (e) { failures++; console.log(`  ✗ ${name}\n      ${e && e.message}`); }
  }
  console.log(failures ? `\nFAIL — ${failures} failing` : `\n${n} assertions passed`);
  if (failures) process.exit(1);
})();
