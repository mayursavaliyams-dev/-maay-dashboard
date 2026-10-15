'use strict';
/** @test:unit @test:integration @test:regression @test:failure
 * Real ws-bars route/FINAL answer shape, fake sealed prices, no feed/API/file writes. */
const assert = require('assert');
const { captureNifty, weights } = require('../stock-learning-context');
const MIN = 60000, DAY = '2026-10-15';
const at = hm => Date.parse(`${DAY}T${hm}:00+05:30`);
const SLOT = at('14:30'), START = SLOT - 3 * MIN, DECISION = SLOT + 3500;
const calls = [];
let checks = 0;
const check = (yes, label) => { assert.ok(yes, label); checks++; };
const SNAP = { weightsAsOf: `${DAY}T09:15:00+05:30`, weightsAvailableAt: `${DAY}T09:15:01+05:30`,
  source: 'fixture only', universeComplete: false,
  rows: [{ symbol: 'AAA', member: true, weightPct: 10 }, { symbol: 'BBB', member: true, weightPct: 20 }] };

function fake({ missing = [], state = 'FINAL', wrongTime = false, futureSealed = false, slot = SLOT } = {}) {
  const routes = new Map();
  for (const [i, symbol] of ['NIFTY', 'AAA', 'BBB'].entries()) {
    const series = symbol === 'NIFTY' ? [25000, 24980] : symbol === 'AAA' ? [100, 101] : [200, 198];
    routes.set(`${symbol === 'NIFTY' ? 'IDX_I' : 'NSE_EQ'}:${i + 1}`, {
      kind: symbol === 'NIFTY' ? 'INDEX' : 'STOCK', key: symbol,
      builder: { wsFinal(tf, t, now) {
        calls.push({ symbol, tf, t, now });
        if (missing.includes(symbol) || (missing.includes('NIFTY_END') && symbol === 'NIFTY' && t === slot - MIN)) return { state: 'WAIT' };
        const c = t === slot - 4 * MIN ? series[0] : t === slot - MIN ? series[1] : null;
        return { state, t, tf, decidedAt: futureSealed ? now + 1 : now,
          bar: { t: wrongTime ? t + MIN : t, c } };
      } },
    });
  }
  // An option route must never substitute for its underlying stock.
  routes.set('NSE_FNO:999', { kind: 'OPTION', key: 'AAA', builder: { wsFinal() { throw new Error('option price used as underlying'); } } });
  return { routes };
}
const args = extra => ({ wsBars: fake(), slotEnd: SLOT, decisionAt: DECISION, weightSnapshot: SNAP, ...extra });
const before = JSON.stringify(SNAP);
let result = captureNifty(args());
check(result.ok && Math.abs(result.snapshot.knownContributionPoints + 25) < 1e-9, 'matched 3-minute +1%/-1% stock moves with 10%/20% weights contribute -25 points');
check(result.snapshot.estimatedIndexPoints === null && result.observedIndexPoints === -20 && result.snapshot.coverage.pricedWeightPct === 30, 'partial estimated subtotal and actual observed index move stay separate');
check(calls.length === 6 && calls.every(c => c.tf === 1 && (c.t === START - MIN || c.t === SLOT - MIN) && c.now === DECISION), 'wsFinal receives 1-minute slot STARTS and actual evaluation time after close grace');
check(result.input.windowStart === new Date(START).toISOString() && result.input.rows.every(r => r.windowStart === result.input.windowStart && r.windowEnd === result.input.windowEnd), 'every return has precisely the same index reference window');
check(JSON.stringify(SNAP) === before && Object.isFrozen(result.snapshot) && Object.isFrozen(result.snapshot.rows[0]), 'weight source unchanged and final context is deeply frozen');
result = captureNifty(args({ wsBars: fake({ missing: ['BBB'] }) }));
check(result.ok && result.snapshot.coverage.pricedWeightPct === 10 && result.snapshot.coverage.missingSymbols[0] === 'BBB' && result.snapshot.estimatedIndexPoints === null, 'missing stock bar leaves named partial coverage, never a flat constituent');
result = captureNifty(args({ wsBars: fake({ missing: ['AAA', 'BBB'] }) }));
check(result.ok && result.snapshot.knownContributionPoints === null, 'no measured stocks stays unavailable rather than zero');
check(!captureNifty(args({ wsBars: fake({ missing: ['NIFTY'] }) })).ok, 'missing index reference cannot manufacture attribution');
result = captureNifty(args({ wsBars: fake({ missing: ['NIFTY_END'] }) }));
check(result.ok && result.observedIndexPoints === null, 'missing index end makes actual movement unknown without erasing valid constituent subtotal');
check(!captureNifty(args({ slotEnd: at('09:18'), decisionAt: at('09:18') + 3500 })).ok, 'first 09:15-09:18 window cannot use a prior-session close as its starting reference');
check(captureNifty(args({ wsBars: fake({ slot: at('09:21') }), slotEnd: at('09:21'), decisionAt: at('09:21') + 3500 })).ok, '09:18-09:21 has a valid same-session starting close');
check(!captureNifty(args({ slotEnd: at('15:33'), decisionAt: at('15:33') + 3500 })).ok && !captureNifty(args({ slotEnd: SLOT + 1 })).ok, 'after-close and unaligned slots are refused');
for (const state of ['WAIT', 'NO_TRADE', 'UNCOVERED']) check(!captureNifty(args({ wsBars: fake({ state }) })).ok, `${state} is not FINAL evidence`);
check(!captureNifty(args({ wsBars: fake({ wrongTime: true }) })).ok && !captureNifty(args({ wsBars: fake({ futureSealed: true }) })).ok, 'a wrong-minute or later-sealed cached FINAL bar is not decision-time evidence');
check(!captureNifty(args({ decisionAt: SLOT - 1 })).ok && !captureNifty(args({ decisionAt: Infinity })).ok, 'future candle and invalid timestamp are refused');
check(!captureNifty(args({ slotEnd: 8640000000000000, decisionAt: 8640000000000000 })).ok, 'out-of-range IST conversion is refused before Date can throw');
check(!captureNifty(args({ weightSnapshot: null })).ok && !captureNifty(args({ weightSnapshot: { rows: [null] } })).ok, 'malformed weight input returns unavailable, never throws');
result = captureNifty(args({ weightSnapshot: { ...SNAP, weightsAsOf: new Date(SLOT).toISOString() } }));
check(!result.ok && /backfilled/.test(result.why), 'later effective weights cannot backfill the reference window');
result = captureNifty(args({ weightSnapshot: { ...SNAP, weightsAvailableAt: new Date(DECISION + 1).toISOString() } }));
check(!result.ok && /available after/.test(result.why), 'a source first available after the decision is excluded');
const verifiedAt = Date.parse(weights.weightsAvailableAt);
check(weights.universeComplete === false && weights.rows.length === 10 && verifiedAt >= Date.parse(DAY + 'T00:00:00+05:30'), 'shipped weights explicitly contain only 10 constituents first verified today');
const earlySlot = Math.floor((verifiedAt - 3 * MIN) / (3 * MIN)) * (3 * MIN);
// The fake bars deliberately provide historical values: only availability must veto them.
result = captureNifty(args({ wsBars: fake({ slot: earlySlot }), weightSnapshot: weights, slotEnd: earlySlot, decisionAt: earlySlot + 3500 }));
check(!result.ok && /available after/.test(result.why), 'verified-today source cannot be presented as pre-verification historical context even with historical FINAL prices');

// Exercise the actual router registration and CandleBuilder answer shape, offline.
const { CandleBuilder } = require('../ema-scanner/candles');
const { WsBars } = require('../ema-scanner/ws-bars');
const cfg = { _derived: { tzOffsetMs: 330 * MIN, openMin: 555, closeMin: 930 },
  candles: { wsCloseGraceMs: 1500 }, timeframes: { signalMin: [3], trendMin: 15 } };
const real = new WsBars({ cfg, feed: () => null, calendar: {}, timer: false });
for (const [i, [symbol, kind, a, b]] of [['NIFTY', 'index', 25000, 24980], ['AAA', 'stock', 100, 101]].entries()) {
  const builder = new CandleBuilder(cfg, symbol);
  const tick = (t, p) => builder.wsTick({ exch: t, recv: t, ltp: p, cum: null });
  tick(START - 2 * MIN, a); tick(START - MIN + 5000, a); tick(SLOT - MIN + 5000, b);
  real.registerUnderlying(kind === 'index' ? 'IDX_I' : 'NSE_EQ', i + 1, builder, { symbol, kind });
}
result = captureNifty(args({ wsBars: real }));
check(result.ok && Math.abs(result.snapshot.knownContributionPoints - 25) < 1e-9 && result.observedIndexPoints === -20,
  'actual WsBars registerUnderlying and CandleBuilder wsFinal integrate with the context reader');
result = captureNifty(args({ wsBars: real, decisionAt: SLOT + 2000 }));
check(!result.ok, 'actual cached FINAL records sealed at a later decision cannot be reused for an earlier one');
console.log(`stock-learning-context: ${checks} assertions passed`);
