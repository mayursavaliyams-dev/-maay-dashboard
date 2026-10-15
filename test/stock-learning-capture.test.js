'use strict';
/** @test:integration @test:regression @test:failure
 * Frozen decision metadata only; all H5 writes are isolated to an OS temp directory.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RunningLive, learningSnapshot } = require('../running-strikes.mount');

const DAY = '2026-10-15';
const SLOT = Date.parse(DAY + 'T10:30:00+05:30');
const AT = new Date(SLOT).toISOString();
const DECISION = new Date(SLOT + 3500).toISOString();
const CFG = { h5_log_score: 7, h5_target_x: 2, h5_stop_pct: 30, h5_min_n: 30 };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-learning-capture-'));
const row = (extra = {}) => ({ key: 'TEST|CE|100|2026-10-27', securityId: '123', underlying: 'TEST',
  optionType: 'CE', strike: 100, expiry: '2026-10-27', segment: 'STOCK', contractName: 'TEST 27 OCT 2026 CE 100.00',
  runScore: 8, close: 40, direction: 'UP', rawPoints: 8.5, candleCloseAt: AT, bars: 'ws-trades',
  continuity: { windowMin: 30, tradedMinutes: 30, missingMinutes: 0, ok: true },
  liquidity: { spreadPct: 0.5, maxPct: 2.5, known: true, ok: true },
  ema9Above21: true, aboveVwap: true, vwap: 39, vwapSource: 'exchange-atp', flow: 'BUYING',
  oiChg: 50, volRatio: 2.5, r2_30m: 0.9, r2_60m: 0.8, slope_30m: 0.5, greenPct: 75,
  runningSinceMinutes: 30, multipleFromDayLow: 1.5, multipleFromDayHigh: 1, higherLows: 10, lowerHighs: 0,
  candlesRead: 20, barsUsed: 75, ...extra });
let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks++; };

try {
  const event = row();
  const control = row({ key: 'OTHER|PE|200|2026-10-27', securityId: '456', underlying: 'OTHER', optionType: 'PE',
    strike: 200, contractName: 'OTHER 27 OCT 2026 PE 200.00', runScore: 2, close: 10 });
  const out = { slot: AT, tf: 3, decisionAt: DECISION, rows: [event, control] };
  const live = new RunningLive({ cfgFn: () => CFG, wsBarsFn: () => null, feedFn: () => null, dir: tmp, timer: false, log: { warn() {} } });
  live._newDay(DAY);
  live.openH5(out, SLOT);
  const rows = live.readH5();
  const ev = rows.find((r) => r.kind === 'EVENT');
  const ct = rows.find((r) => r.kind === 'CONTROL');
  check(rows.length === 2 && ev.id === DAY + '|' + event.key && ct.forEvent === ev.id && ev.controlId === ct.id,
    'existing H5 event identity and one same-slot control remain unchanged');
  check(ev.entry === 40 && ev.target === 80 && ev.stop === 28 && ct.entry === 10 && ct.target === 20 && ct.stop === 7,
    'existing entries, target and stop calculations are unchanged');
  live.openH5(out, SLOT);
  check(live.readH5().length === 2 && live.stats.h5Opened === 1 && live.h5Summary().verdict === 'PENDING',
    'existing once-a-day selection and pending verdict are unchanged');

  check(typeof learningSnapshot === 'function', 'pure learningSnapshot helper exported');
  const snap = learningSnapshot(event, out, SLOT);
  assert.deepStrictEqual(snap.contract, { key: event.key, securityId: '123', underlying: 'TEST', optionType: 'CE',
    strike: 100, expiry: '2026-10-27', segment: 'STOCK' }); checks++;
  check(snap.tfMin === 3 && snap.decisionAt === DECISION && snap.slotEnd === AT && snap.decisionAtSource === 'evaluation-clock',
    'timeframe comes from evaluated output; actual decision time and candle boundary stay distinct');
  check(snap.closedBar.at === AT && snap.closedBar.source === 'ws-trades' && snap.closedBar.final === true,
    'closed bar provenance retained separately from actual decision time');
  check(ev.learning.contract.optionType === 'CE' && ct.learning.contract.optionType === 'PE' && ct.learning.tfMin === 3,
    'both event and control persist their own identity and evaluated timeframe');
  const before = JSON.stringify(snap);
  event.continuity.missingMinutes = 99; event.liquidity.spreadPct = 99; event.underlying = 'CHANGED';
  check(JSON.stringify(snap) === before && snap.features.continuity.missingMinutes === 0 && snap.features.liquidity.spreadPct === 0.5,
    'snapshot is detached from mutable input objects');
  const poisoned = row({ outcome: 'TARGET', target: 1000, stop: 1, multiple: 20, futureReturn: 19,
    continuity: { ok: true, outcome: 'TARGET' }, liquidity: { known: true, futureBid: 1000 } });
  const safe = learningSnapshot(poisoned, out, SLOT);
  check(!/outcome|futureReturn|futureBid|"target"|"stop"|"multiple"/.test(JSON.stringify(safe.features)),
    'feature whitelist excludes outcome labels and future additions');
  const missing = learningSnapshot({ tf: 3, runScore: NaN, close: '', liquidity: { spreadPct: Infinity } }, {}, SLOT);
  check(missing.tfMin === null && missing.contract.strike === null && missing.contract.optionType === null &&
    missing.features.close === null && missing.features.runScore === null && missing.features.ema9Above21 === null &&
    missing.features.liquidity.spreadPct === null && missing.niftyContext === null,
  'unknowns remain null; row timeframe and fake numeric values cannot backfill an unknown evaluation');
  check(missing.closedBar.final === null && missing.decisionAt === AT && missing.decisionAtSource === 'slot-boundary-fallback',
    'missing closed-bar provenance stays unknown and fallback decision time is explicit');
  const futureBar = learningSnapshot(row({ candleCloseAt: new Date(SLOT + 60000).toISOString() }), out, SLOT);
  check(futureBar.closedBar.final === false, 'future candle cannot be marked FINAL for this slot');
  const contextInput = { startIndex: 25000, weightsAsOf: '2026-09-30T10:00:00.000Z', weightsAvailableAt: '2026-10-15T03:30:00.000Z',
    windowStart: new Date(SLOT - 180000).toISOString(), windowEnd: AT, universeComplete: false,
    rows: [{ symbol: 'TEST', member: true, weightPct: 10, returnPct: 1, windowStart: new Date(SLOT - 180000).toISOString(), windowEnd: AT }] };
  const context = { ok: true, decisionAt: DECISION, source: 'FINAL underlying 1-minute closes', weightSource: 'test-only fixture', input: contextInput, observedIndexPoints: 30 };
  const withContext = learningSnapshot(row(), { ...out, niftyContext: context }, SLOT);
  check(withContext.niftyContext && withContext.niftyContext.knownContributionPoints === 25 &&
    withContext.niftyContext.estimatedIndexPoints === null && withContext.niftyContext.observedIndexPoints === 30,
  'valid partial Nifty context keeps measured subtotal separate from full index estimate');
  contextInput.rows[0].returnPct = 50;
  check(withContext.niftyContext.knownContributionPoints === 25 && Object.isFrozen(withContext.niftyContext.rows[0]),
    'validated context is a detached deeply frozen decision snapshot');
  const futureContext = { ...context, input: { ...contextInput, weightsAvailableAt: new Date(SLOT + 60000).toISOString() } };
  check(learningSnapshot(row(), { ...out, niftyContext: futureContext }, SLOT).niftyContext === null,
    'weights obtained after the decision cannot enter learning context');
  check(learningSnapshot(row(), { ...out, niftyContext: { ok: true, snapshot: withContext.niftyContext } }, SLOT).niftyContext === null,
    'a precomputed snapshot without original timestamped inputs cannot bypass validation');
  let captures = 0;
  const captureLive = new RunningLive({ cfgFn: () => ({ ...CFG, tf_min: 3 }), wsBarsFn: () => null, feedFn: () => null, dir: tmp,
    now: () => SLOT + 3500, timer: false, log: { warn() {} }, niftyContextFn(args) {
      captures++; assert.strictEqual(args.decisionAt, SLOT + 3500); assert.strictEqual(args.slotEnd, SLOT); return context;
    } });
  const evaluated = captureLive.evaluate(SLOT, []);
  check(captures === 1 && evaluated.decisionAt === DECISION && evaluated.slot === AT,
    'context is captured once per evaluation using the actual clock and separate closed slot');
  captureLive.niftyContextFn = () => { throw new Error('fixture unavailable'); };
  const failedContext = captureLive.evaluate(SLOT, []);
  check(failedContext.niftyContext === null && failedContext.rows.length === 0 && captureLive.stats.errors === 1,
    'context failure is reported and leaves the original scoring result available');

  live.wsBarsFn = () => ({ optionMinutes() { const p = new Float64Array(76).fill(NaN), st = new Uint8Array(76); p[75] = 80; st[75] = 1;
    return new Map([[ev.key, { p, st }]]); } });
  live.trackH5(SLOT + 60000);
  const closed = live.readH5().find((r) => r.type === 'close' && r.id === ev.id);
  check(closed && closed.outcome === 'TARGET' && closed.multiple === 2 && !Object.hasOwn(closed, 'learning'),
    'existing subsequent FINAL-close outcome resolution stays unchanged and labels are not copied into features');
  fs.appendFileSync(path.join(tmp, 'h5.jsonl'), JSON.stringify({ type: 'open', kind: 'EVENT', id: 'old', day: '2026-10-14', key: event.key }) + '\n');
  check(!Object.hasOwn(live.readH5().find((r) => r.id === 'old'), 'learning'), 'old H5 rows are read unchanged with no inferred 3-minute metadata');
  console.log(`stock-learning-capture: ${checks} passed`);
} finally {
  const root = path.resolve(os.tmpdir()) + path.sep;
  if (!path.resolve(tmp).startsWith(root)) throw new Error('refusing cleanup outside OS temp directory');
  fs.rmSync(tmp, { recursive: true, force: true });
}
