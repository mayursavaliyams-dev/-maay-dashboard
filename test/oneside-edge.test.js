'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* LIVE EDGE /api/edge/* — shapes as vendor/oneside-kit/docs/API.yaml, nulls stay null, side always WAIT (no WORKING
   strategy), verifier on every row, options from one fake chain read cached 60 s. 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const mountEdge = require('../oneside/edge');

const DAY = '2026-11-25';
const T = (h, m) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
function bars(from, step, count) { const x = []; for (let i = 0; i < count; i++) { const c = from + step * (i + 1); x.push({ t: T(9, 15) + i * 60e3, o: c - step, h: Math.max(c, c - step) + 0.1, l: Math.min(c, c - step) - 0.1, c, v: 1000 }); } return x; }

function fakeState() {
  const aBars = bars(100, 0.5, 45), nBars = bars(24000, 3, 45);
  const rows = [
    { symbol: 'AAA', state: 'RUNNING', dir: 1, score: 7.6, moveATR: null, relVolume: 2.1, asOf: aBars[44].t + 60e3, why: null },
    { symbol: 'BBB', state: 'DATA_GAP', dir: 0, score: null, moveATR: null, relVolume: null, asOf: null, why: 'ATR (prior daily) missing' },
  ];
  // moveATR the kit verifier will recompute: (c - min low) / atr
  const lo = Math.min(...aBars.map((b) => b.l));
  rows[0].moveATR = Math.round(((aBars[44].c - lo) / 10) * 100) / 100;
  return { day: DAY, scanner: { rows: () => rows.map((r) => ({ ...r })) }, bars: new Map([['AAA', aBars], ['NIFTY', nBars]]),
    ctxBy: { AAA: { atr: 10, expiry: '2026-12-29' }, BBB: { atr: null, expiry: '2026-12-29' } }, alerts: [] };
}

const side = (ltp, id) => ({ instrument_key: `NSE_FNO|${id}`, market_data: { ltp, bid_price: ltp - 0.1, ask_price: ltp + 0.1, oi: 500, prev_oi: 400, volume: 1200 }, option_greeks: { iv: 22 } });
function chain(calls) {
  return { getFull: async (sym, { expiry }) => { calls.push([sym, expiry]);
    const rows = []; for (let k = 100; k <= 140; k += 5) rows.push({ strike_price: k, underlying_spot_price: 121, call_options: side(10, `C${k}`), put_options: k === 140 ? null : side(8, `P${k}`) });
    return { ok: true, symbol: sym, expiry: '2026-12-29', rows }; } };
}
const master = () => { const m = []; for (let k = 100; k <= 140; k += 5) { m.push({ exchange: 'NSE', expiry: '2026-12-29', strike_price: k, option_type: 'CE', securityId: `C${k}` }); m.push({ exchange: 'NSE', expiry: '2026-12-29', strike_price: k, option_type: 'PE', securityId: `P${k}` }); } return m; };

function mk(extra = {}) {
  const S = fakeState(); const calls = [];
  const routes = {};
  const app = { get: (p, h) => { routes[p] = h; } };
  let clock = T(10, 1);
  const e = mountEdge(app, { state: () => S, now: () => clock, deps: { chain: chain(calls), contracts: master, isHoliday: () => false, ...extra } });
  const call = async (p, q = {}) => { const o = { code: 200 }; const res = { status: (c) => { o.code = c; return res; }, json: (b) => { o.body = b; } }; await routes[p]({ query: q }, res); return o; };
  return { e, call, calls, routes, S, setClock: (t) => { clock = t; } };
}

test('routes registered: options, movers, strategies, when, analysis, verify/stats', () => {
  const { routes } = mk();
  for (const p of ['/api/edge/options', '/api/edge/movers', '/api/edge/strategies', '/api/edge/when', '/api/edge/analysis', '/api/edge/verify/stats']) assert.ok(routes[p], p);
});

test('movers: ranked, verifier recomputes %/moveATR from raw bars → VERIFIED; null moveATR rows left out', async () => {
  const { call } = mk();
  const { body } = await call('/api/edge/movers');
  assert.strictEqual(body.rows.length, 1);
  const r = body.rows[0];
  assert.strictEqual(r.rank, 1); assert.strictEqual(r.symbol, 'AAA');
  assert.deepStrictEqual(r.checks, []); assert.strictEqual(r.verified, true);
  assert.ok(typeof r.chgPct === 'number' && typeof r.rangeATR === 'number');
  assert.strictEqual(r.bestOption, null);
  assert.strictEqual(body.asOf, r.asOf);
});

test('movers: STALE when the row is older than 2 min (verifier, not the producer)', async () => {
  const m = mk(); m.setClock(T(10, 30));
  const { body } = await m.call('/api/edge/movers');
  assert.strictEqual(body.rows[0].verified, false); assert.ok(body.rows[0].checks.includes('STALE'));
});

test('options: ATM±3 ladder (7 strikes), broker contract names, SNAPSHOT, oiChange, cached 60 s', async () => {
  const m = mk();
  const o = await m.call('/api/edge/options', { symbol: 'aaa' });
  assert.strictEqual(o.code, 200);
  assert.strictEqual(o.body.symbol, 'AAA'); assert.strictEqual(o.body.spot, 121); assert.strictEqual(o.body.expiry, '2026-12-29');
  assert.deepStrictEqual(o.body.rows.map((r) => r.strike), [105, 110, 115, 120, 125, 130, 135]);
  const atm = o.body.rows[3];
  assert.strictEqual(atm.ce.name, 'AAA 29 DEC 2026 CE 120.00');
  assert.strictEqual(atm.ce.source, 'SNAPSHOT'); assert.strictEqual(atm.ce.multipleFromLow, null);
  assert.strictEqual(atm.ce.oiChange, 100); assert.strictEqual(atm.verified, true);
  await m.call('/api/edge/options', { symbol: 'AAA' });
  assert.strictEqual(m.calls.length, 1, 'second read inside 60 s comes from the cache');
  assert.deepStrictEqual(m.calls[0], ['AAA', '2026-12-29'], 'expiry from the day ctx (early915 levels)');
  const bad = await m.call('/api/edge/options', {});
  assert.strictEqual(bad.code, 400);
});

test('options: contract missing from master → UNVERIFIED CONTRACT_NOT_IN_MASTER; chain failure → 503 with rows []', async () => {
  const m = mk({ contracts: () => [] });
  const o = await m.call('/api/edge/options', { symbol: 'AAA' });
  assert.ok(o.body.rows.every((r) => !r.verified && r.checks.includes('CONTRACT_NOT_IN_MASTER')));
  const f = mk({ chain: { getFull: async () => ({ ok: false, reason: 'NOT_CONFIGURED' }) } });
  const x = await f.call('/api/edge/options', { symbol: 'AAA' });
  assert.strictEqual(x.code, 503); assert.deepStrictEqual(x.body.rows, []); assert.strictEqual(x.body.spot, null);
});

test('strategies: StrategyRow[] with S3 status, live n 0 / nulls, label OFF (no live trades), never WORKING', async () => {
  const { call } = mk();
  const { body } = await call('/api/edge/strategies');
  assert.ok(Array.isArray(body) && body.length >= 3);
  for (const s of body) {
    assert.ok(['PROMISING', 'NO EDGE', 'NOT TESTED'].includes(s.s3Status));
    assert.strictEqual(s.label, 'OFF');
    assert.deepStrictEqual(s.live.d20, { n: 0, winPct: null, pfAfterCosts: null, avgR: null, maxDD: null, randomPct: null });
  }
  assert.strictEqual(body.find((s) => s.id === 'EARLY 9:15').s3Status, 'NO EDGE');
});

test('analysis: every side WAIT with a reason, score 1–10 or null, sign from dir, DATA_GAP row unverified', async () => {
  const { call } = mk();
  const { body } = await call('/api/edge/analysis');
  assert.strictEqual(body.length, 2);
  const a = body.find((r) => r.symbol === 'AAA'), b = body.find((r) => r.symbol === 'BBB');
  assert.strictEqual(a.side, 'WAIT'); assert.strictEqual(a.score, 8); assert.strictEqual(a.sign, '+'); assert.strictEqual(a.moverRank, 1);
  assert.ok(a.reasons.length >= 1 && a.reasons.length <= 3);
  assert.strictEqual(b.score, null); assert.strictEqual(b.sign, '±'); assert.strictEqual(b.verified, false); assert.strictEqual(b.moverRank, null);
  assert.ok(body.every((r) => r.side === 'WAIT'));
});

test('when: NIFTY 09:59 vs open ≥ +0.2 % → UP; expiryWeek false 24 trading days out', async () => {
  const { call } = mk();
  const { body } = await call('/api/edge/when');
  assert.strictEqual(body.nifty10, 'UP'); assert.strictEqual(body.expiryWeek, false);
});

test('when: no NIFTY bars → nulls (not guessed); empty scanner → movers/analysis empty', async () => {
  const routes = {}; const app = { get: (p, h) => { routes[p] = h; } };
  mountEdge(app, { state: () => ({ day: null, scanner: null, bars: new Map(), ctxBy: null, alerts: [] }), deps: {} });
  const call = (p) => { const o = {}; routes[p]({ query: {} }, { status: () => ({}), json: (b) => { o.body = b; } }); return o.body; };
  assert.deepStrictEqual([call('/api/edge/when').nifty10, call('/api/edge/when').expiryWeek], [null, null]);
  assert.deepStrictEqual(call('/api/edge/movers'), { asOf: null, rows: [] });
  assert.deepStrictEqual(call('/api/edge/analysis'), []);
});

test('verify/stats: panelStats per panel (rows, verified, pctVerified, reasons)', async () => {
  const m = mk();
  await m.call('/api/edge/options', { symbol: 'AAA' });
  const { body } = await m.call('/api/edge/verify/stats');
  for (const k of ['movers', 'options', 'analysis']) assert.ok(body[k] && typeof body[k].rows === 'number' && 'pctVerified' in body[k] && typeof body[k].reasons === 'object', k);
  assert.strictEqual(body.options.rows, 7);
  assert.strictEqual(body.movers.pctVerified, 100);
});
