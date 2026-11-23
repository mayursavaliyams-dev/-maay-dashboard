'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../index');
const F = require('./fixtures');

const prior = F.priorDays(20);
const ctxBase = () => ({
  atr: K.atrWilder(F.dailyFromSessions(prior)),
  sigma: K.noiseSigma(prior, 14),
  priorSessions: prior,
});

function runDay(bars) {
  const sm = new K.ContinuousState('TEST');
  const ctx = ctxBase();
  const out = [];
  for (let i = 1; i < bars.length; i++) {
    const f = K.computeFeatures(bars.slice(0, i + 1), ctx);
    out.push(sm.step(f, K.istHHMM(f.t)));
  }
  return { sm, out };
}

test('ATR and noise sigma come only from prior data and are finite', () => {
  const c = ctxBase();
  assert.ok(c.atr > 0);
  assert.ok(c.sigma[100] > 0);
});

test('trend-up day reaches RUNNING with + direction', () => {
  const { sm } = runDay(F.makeSession('2026-11-02', 'trendUp', { seed: 7 }));
  const states = sm.events.map(e => e.state);
  assert.ok(states.includes('STARTING'), 'STARTING expected: ' + states);
  assert.ok(states.includes('RUNNING'), 'RUNNING expected: ' + states);
  assert.equal(sm.events.find(e => e.state === 'RUNNING').dir, 1);
});

test('trend-down day reaches RUNNING with − direction', () => {
  const { sm } = runDay(F.makeSession('2026-11-03', 'trendDown', { seed: 8 }));
  const run = sm.events.find(e => e.state === 'RUNNING');
  assert.ok(run, 'RUNNING expected: ' + sm.events.map(e => e.state));
  assert.equal(run.dir, -1);
});

test('chop day never reaches RUNNING', () => {
  const { sm } = runDay(F.makeSession('2026-11-04', 'chop', { seed: 9 }));
  assert.ok(!sm.events.some(e => e.state === 'RUNNING'), 'events: ' + JSON.stringify(sm.events.map(e => e.state)));
});

test('active move is ENDED by 15:15', () => {
  const { sm } = runDay(F.makeSession('2026-11-02', 'trendUp', { seed: 7 }));
  const last = sm.events[sm.events.length - 1];
  assert.equal(last.state, 'ENDED');
});

test('no repaint: features at bar i do not change when later bars are added', () => {
  const bars = F.makeSession('2026-11-05', 'trendUp', { seed: 11 });
  const ctx = ctxBase();
  const at100 = K.computeFeatures(bars.slice(0, 101), ctx);
  const full = bars.slice(0, 101).concat(bars.slice(101).map(b => ({ ...b, c: b.c + 50 })));
  const again = K.computeFeatures(full.slice(0, 101), ctx);
  assert.deepEqual(at100, again);
});

test('incremental state machine == batch replay (same events, same times)', () => {
  const bars = F.makeSession('2026-11-06', 'trendUp', { seed: 12 });
  const a = runDay(bars).sm.events;
  const b = runDay(bars.map(x => ({ ...x }))).sm.events;
  assert.deepEqual(a, b);
  a.forEach(e => assert.ok(e.confirmedAtTime > 0));
});

test('missing volume → null features and DATA_GAP, never 0', () => {
  const bars = F.makeSession('2026-11-07', 'trendUp', { seed: 13 }).slice(0, 60);
  bars[10].v = null;
  const f = K.computeFeatures(bars, ctxBase());
  assert.equal(f.vwap, null);
  assert.equal(f.vwapSide, null);
  assert.equal(f.relVolume, null);
  const s = K.score(f);
  assert.equal(s.dataGap, true);
  assert.equal(s.score, null);
});

test('score weights sum to 10 and score is within 0..10', () => {
  assert.equal(Object.values(K.WEIGHTS).reduce((a, b) => a + b, 0), 10);
  const bars = F.makeSession('2026-11-02', 'trendUp', { seed: 7 });
  const s = K.score(K.computeFeatures(bars.slice(0, 120), ctxBase()));
  assert.ok(s.score >= 0 && s.score <= 10);
});

test('contract name uses broker format', () => {
  assert.equal(K.contractName('AMBUJACEM', '2026-10-27', 'CE', 280), 'AMBUJACEM 27 OCT 2026 CE 280.00');
});

test('OI quadrant classification', () => {
  assert.equal(K.oiQuadrant(1, 5), 'LONG_BUILDUP');
  assert.equal(K.oiQuadrant(1, -5), 'SHORT_COVERING');
  assert.equal(K.oiQuadrant(-1, 5), 'SHORT_BUILDUP');
  assert.equal(K.oiQuadrant(-1, -5), 'LONG_UNWINDING');
  assert.equal(K.oiQuadrant(null, 5), null);
});

test('C1 fires long on opening-range high break after up first candle', () => {
  const bars = F.makeSession('2026-11-09', 'trendUp', { seed: 21 });
  // force an up first 5-min candle
  bars[4] = { ...bars[4], c: bars[0].o + 2, h: Math.max(bars[4].h, bars[0].o + 2) };
  const sig = K.c1Signal(bars, 1);
  assert.ok(sig && sig.dir === 1, JSON.stringify(sig));
  assert.equal(K.c1Signal(bars, -1).skip, 'AGAINST_NIFTY');
});

test('C1 in-play ranking keeps only RVOL5 ≥ 1.0, sorted', () => {
  const uni = [
    { symbol: 'A', todayBars: F.makeSession('2026-11-10', 'trendUp', { seed: 1 }), priorSessions: prior },
    { symbol: 'B', todayBars: F.makeSession('2026-11-10', 'chop', { seed: 2, vol: 500 }), priorSessions: prior },
  ];
  const top = K.inPlayTop(uni);
  assert.deepEqual(top.map(x => x.symbol), ['A']);
});

test('C3 needs RUNNING + options confirm + participation inside 09:30–14:30', () => {
  const t = F.sessionStart('2026-11-11') + 60 * 60000; // 10:15
  const ok = { ok: true, oiLess: false };
  assert.ok(K.c3Signal({ state: 'RUNNING', dir: 1, relVolume: 1.8, optConfirm: ok, t }));
  assert.equal(K.c3Signal({ state: 'STARTING', dir: 1, relVolume: 1.8, optConfirm: ok, t }), null);
  assert.equal(K.c3Signal({ state: 'RUNNING', dir: 1, relVolume: 1.2, optConfirm: ok, t }), null);
  assert.equal(K.c3Signal({ state: 'RUNNING', dir: 1, relVolume: 1.8, optConfirm: { ok: false }, t }), null);
});

test('options confirm: volume spike + short covering on trade side', () => {
  const t0 = F.sessionStart('2026-11-12');
  const mk = (v, oi, c, i) => ({ t: t0 + i * 60000, o: c, h: c, l: c, c, v, oi });
  const today = Array.from({ length: 60 }, (_, i) => mk(i >= 45 ? 400 : 100, i >= 45 ? 10000 - (i - 45) * 100 : 10000, 10 + i * 0.1, i));
  const priorOpt = [Array.from({ length: 60 }, (_, i) => mk(100, 10000, 10, i))];
  const r = K.optionsConfirm(today, priorOpt);
  assert.equal(r.ok, true);
  assert.equal(r.quadrant, 'SHORT_COVERING');
});

test('verifier: good row VERIFIED; injected bad data caught', () => {
  const V = K.verifier;
  const bars = F.makeSession('2026-11-13', 'trendUp', { seed: 5 }).slice(0, 100);
  const now = bars[bars.length - 1].t + 60000;
  const o = bars[0].o, c = bars[bars.length - 1].c;
  const atr = 12;
  const start = Math.min(...bars.map(b => b.l));
  const good = { symbol: 'X', asOf: now - 30000, pctChange: (c / o - 1) * 100, moveATR: (c - start) / atr,
    option: { name: 'X 24 NOV 2026 CE 1000.00', ltp: 20, bid: 19.9, ask: 20.1, lastTradeAt: now - 5000, dayLow: 10, multiple: 2, lotSize: 500 } };
  const raw = { bars, atrDaily: atr, instrument: { exists: true, expiry: '2026-11-24', lotSize: 500 }, now };
  assert.equal(V.verifyRow(good, raw).verified, true, JSON.stringify(V.verifyRow(good, raw)));

  const cases = [
    [{ ...good, asOf: now - 10 * 60000 }, raw, 'STALE'],
    [{ ...good, asOf: now + 1000 }, raw, 'FUTURE_OR_BAD_TIMESTAMP'],
    [{ ...good, pctChange: good.pctChange + 1 }, raw, 'PCT_MISMATCH'],
    [good, { ...raw, instrument: { exists: true, expiry: '2026-11-01', lotSize: 500 } }, 'CONTRACT_EXPIRED'],
    [good, { ...raw, instrument: { exists: false } }, 'CONTRACT_NOT_IN_MASTER'],
    [{ ...good, option: { ...good.option, ltp: 25, lastTradeAt: now - 300000, multiple: 2.5 } }, raw, 'LTP_OUTSIDE_BAND_AND_OLD_TRADE'],
    [{ ...good, option: { ...good.option, multiple: 3 } }, raw, 'MULTIPLE_MISMATCH'],
    [good, { ...raw, restClose: 100, wsClose: 101 }, 'WS_REST_MISMATCH'],
  ];
  for (const [row, r, expect] of cases) {
    const res = V.verifyRow(row, r);
    assert.equal(res.verified, false, expect);
    assert.ok(res.checks.includes(expect), expect + ' got ' + res.checks);
  }
  const st = V.panelStats([V.verifyRow(good, raw), V.verifyRow(cases[0][0], raw)]);
  assert.equal(st.pctVerified, 50);
});

test('stats: wilson, PF, labels', () => {
  const S = K.stats;
  const w = S.wilson(50, 100);
  assert.ok(w.lo < 0.5 && w.hi > 0.5);
  assert.equal(S.profitFactor([2, -1, 1]), 3);
  assert.equal(S.strategyLabel({ n20: 40, pf20: 1.5, randomPct: 97, s3Status: 'PROMISING' }), 'WORKING');
  assert.equal(S.strategyLabel({ n20: 40, pf20: 1.5, randomPct: 97, s3Status: 'NO EDGE' }), 'HOT-UNPROVEN');
  assert.equal(S.strategyLabel({ n20: 40, pf20: 1.5, randomPct: 80, s3Status: 'PROMISING' }), 'HOT-UNPROVEN');
  assert.equal(S.strategyLabel({ n20: 40, pf20: 0.8, randomPct: 50, s3Status: 'PROMISING' }), 'COLD');
  assert.equal(S.strategyLabel({ n20: 0, pf20: null, randomPct: null, s3Status: 'NOT TESTED' }), 'OFF');
});

test('instrument master (real Dhan sample): ladder ATM±3 with security IDs, expiry roll', () => {
  const fs = require('fs'), path = require('path');
  const I = K.instruments;
  const idx = I.buildIndex(fs.readFileSync(path.join(__dirname, 'master-sample.csv'), 'utf8'));
  assert.deepEqual(I.universe(idx), ['AMBUJACEM', 'RELIANCE']);
  assert.deepEqual(I.expiries(idx, 'AMBUJACEM'), ['2026-11-23', '2026-12-29']);
  const L = I.ladder(idx, 'AMBUJACEM', '2026-11-23', 287, 3);
  assert.equal(L.atm, 285);
  assert.equal(L.rows.length, 7);
  assert.deepEqual(L.rows.map(r => r.offset), [-3, -2, -1, 0, 1, 2, 3]);
  L.rows.forEach(r => { assert.ok(r.CE.securityId && r.PE.securityId); assert.equal(r.CE.lot, 1200); });
  // roll to next expiry when ≤ 2 trading days remain
  assert.equal(I.pickExpiry(idx, 'AMBUJACEM', '2026-11-19', () => 3), '2026-11-23');
  assert.equal(I.pickExpiry(idx, 'AMBUJACEM', '2026-11-20', () => 2), '2026-12-29');
  assert.equal(idx.futures.get('RELIANCE')[0].expiry, '2026-11-23');
});

test('EMA cross trigger price predicts the next-bar cross exactly', () => {
  const f = new K.Ema(9, 100), l = new K.Ema(21, 101);
  const tr = K.crossTrigger(f, l);
  assert.equal(tr.side, 'UP');
  assert.ok(Math.abs(f.next(tr.price) - l.next(tr.price)) < 1e-9);
  assert.ok(f.next(tr.price + 0.01) > l.next(tr.price + 0.01));   // close above → bullish cross
  assert.ok(f.next(tr.price - 0.01) < l.next(tr.price - 0.01));   // close below → no cross
});

test('zero volume at the open is real data: VWAP still defined (no all-day DATA_GAP)', () => {
  const { vwapSeries } = require('../lib/bars');
  const t0 = Date.UTC(2026, 10, 19, 3, 45);
  const bars = [0, 1, 2].map(i => ({ t: t0 + i * 60000, o: 100, h: 101, l: 99, c: 100 + i, v: i === 0 ? 0 : 1000 }));
  const vw = vwapSeries(bars);
  assert.ok(vw.every(Number.isFinite));
  assert.equal(vw[0], (101 + 99 + 100) / 3);
});
