'use strict';
/** @test:unit @test:integration @test:regression @test:failure
 * Synthetic finalized bars only; no broker, live bot, API, ledger or file writes. */
const assert = require('assert');
const { create, THRESHOLDS, SUPPORTED_INDICES } = require('../stock-paper-movement');
const IND = require('../ema-scanner/indicators');
let count = 0;
function check(value, label) { assert.ok(value, label); count++; }
const MIN = 60000, TF = 3 * MIN, day = '2026-10-16';
const open = Date.parse(`${day}T09:15:00+05:30`), start = open + 29 * TF, end = start + TF;
const clone = x => JSON.parse(JSON.stringify(x));
function candles(direction = 1) {
  const out = [];
  for (const d of ['2026-10-14', '2026-10-15', day]) {
    const opening = Date.parse(`${d}T09:15:00+05:30`), n = d === day ? 30 : 120;
    for (let k = 0; k < n; k++) {
      const c = 100 + (d === day ? direction * k * 0.04 : 0);
      out.push({ t: opening + k * TF, tf: 3, day: d, o: c - direction * 0.02,
        h: c + 0.10, l: c - 0.10, c, v: 100, n: 3, full: true, sampled: 0, gapBefore: false });
    }
  }
  return out;
}
function fixture(options = {}) {
  let clock = options.time === undefined ? end + 5000 : options.time;
  let bars = options.bars || candles(options.direction || 1), calls = [];
  const market = options.market || { universe: () => ({ ok: true, symbols: ['AAA'] }), eligibility: () => ({ day, eligible: true, banned: false, asOf: new Date(open - MIN).toISOString() }) };
  const calendar = options.calendar || { yearCovered: () => true, isTradingDay: () => true };
  const config = options.config || { warmup: { minBars: 200 }, indicators: { emaSeed: 'sma', emaFast: 4, emaSlow: 8 } };
  const provider = options.provider || ((symbol, tf, slot, t) => {
    const upto = bars.filter(b => b.t <= slot);
    return { state: 'FINAL', bar: upto.at(-1), bars: upto, gap: false, src: 'ws', decidedAt: t };
  });
  const api = create({ market, calendar, config, now: () => clock, finalAt: (...args) => { calls.push(args); return provider(...args); } });
  return { indices: api.indices, read: s => api.read(s === undefined ? 'AAA' : s), calls, setTime: t => { clock = t; }, bars };
}
const up = fixture(), a = up.read();
check(a.ok && a.status === 'DETECTED' && a.direction === 'UP' && a.studySide === 'CALL', 'smooth bullish movement detected without a fresh cross');
check(a.version === 'one-side-v1' && a.info === 'INFO_ONLY' && a.tfMin === 3, 'unmeasured version and three-minute scope explicit');
check(a.lastClosedAt === new Date(end).toISOString() && a.asOf === new Date(end + 5000).toISOString(), 'actual decision and candle close are separate');
check(up.calls[0][1] === 3 && up.calls[0][2] === start && up.calls[0][3] === end + 5000, 'provider receives exact latest finalized slot and observation time');
check(a.metrics.efficiency === 1 && a.metrics.directionalFraction === 1 && a.metrics.structureFraction === 1, 'six measured directional steps');
check(a.metrics.relativeVolume === 1 && a.metrics.vwap > 100 && a.closedBars === 270, 'measured volume, VWAP and warm history exposed');
check(a.metrics.ema9 === IND.ema(up.bars.map(b => b.c), 9, 'sma').at(-1) && a.metrics.ema21 === IND.ema(up.bars.map(b => b.c), 21, 'sma').at(-1), 'fixed EMA9/21 despite differing configured periods');
check(JSON.stringify(a) === JSON.stringify(up.read()), 'repeated same-context read is identical');
const before = JSON.stringify(up.bars); up.read(); check(JSON.stringify(up.bars) === before, 'provider data is never mutated');
a.thresholds.steps = 99; check(up.read().thresholds.steps === 6 && THRESHOLDS.steps === 6, 'returned thresholds cannot alter future reads');
const down = fixture({ direction: -1 }).read();
check(down.status === 'DETECTED' && down.direction === 'DOWN' && down.studySide === 'PUT', 'exact bearish mirror detected');
check(Math.abs(down.metrics.efficiency - 1) < 1e-12 && down.metrics.structureFraction === 1, 'bearish efficiency and structure mirror');
const indexConfig = { live: { enabled: true, indices: [...SUPPORTED_INDICES, 'UNKNOWN', 'BANKEX'] }, warmup: { minBars: 200 }, indicators: { emaSeed: 'sma' } };
const noStockMarket = { universe: () => { throw Error('index must not read stock universe'); }, eligibility: () => { throw Error('index must not read stock eligibility'); } };
function indexFixture(options = {}) { return fixture({ config: indexConfig, market: noStockMarket, ...options }); }
check(indexFixture().indices().join(',') === SUPPORTED_INDICES.join(','), 'index list only supported and enabled symbols');
check(indexFixture({ config: { ...indexConfig, live: { enabled: true, indices: ['nifty', 'nifty'] } } }).indices().join(',') === 'NIFTY', 'configured names normalize exactly like scanner and deduplicate');
for (const direction of [1, -1]) for (const volume of [0, null, 12345]) {
  const bars = candles(direction); bars.forEach(b => { b.v = volume; });
  const r = indexFixture({ bars }).read('NIFTY');
  check(r.status === 'DETECTED' && r.direction === (direction === 1 ? 'UP' : 'DOWN'), 'index price-only detects either direction without stock universe/eligibility');
  check(r.version === 'one-side-index-v1' && r.instrumentKind === 'INDEX' && r.basis === 'INDEX_PRICE_ONLY' && r.volumeApplicable === false, 'index mode/version explicit');
  check(r.metrics.vwap === null && r.metrics.relativeVolume === null && r.thresholds.vwapAlignedBars === null, 'index volume never manufactures VWAP even when vendor supplies a number');
  check(r.reasonsGu.some(s => s.includes('volume') && s.includes('લાગુ પડતાં નથી')), 'index successful reason discloses missing volume basis in Gujarati');
}
check(a.instrumentKind === 'STOCK' && a.volumeApplicable && a.basis === 'STOCK_PRICE_VOLUME', 'stock still uses measured price and volume');
for (const symbol of SUPPORTED_INDICES) check(indexFixture().read(symbol).status === 'DETECTED', `enabled index accepts held bars: ${symbol}`);
for (const live of [{ enabled: false, indices: SUPPORTED_INDICES }, { enabled: true, indices: [] }, { enabled: true, indices: ['BANKEX'] }]) {
  const f = indexFixture({ config: { ...indexConfig, live } });
  check(!f.indices().length && f.read('NIFTY').code === 'INVALID_SYMBOL' && !f.calls.length, 'disabled/unsupported index never reads FINAL candles');
}
const listCopy = indexFixture().indices(); listCopy.length = 0; check(indexFixture().indices().length === 5, 'index list mutation cannot change supported set');
const missingIndexCfg = indexFixture({ config: () => { throw Error('missing config'); } });
check(!missingIndexCfg.indices().length && missingIndexCfg.read('NIFTY').status === 'UNAVAILABLE', 'missing index config fails closed');
for (const mutation of [bs => bs.splice(-3, 1), bs => { bs.at(-1).full = false; }, bs => { bs.at(-1).t += TF; }, bs => bs.splice(-30, 1)]) {
  const bars = candles(); mutation(bars);
  const f = indexFixture({ bars, provider: () => ({ state: 'FINAL', bar: bars.at(-1), bars, gap: false, src: 'ws', decidedAt: end + 5000 }) });
  check(f.read('NIFTY').status === 'WAIT' && f.read('NIFTY').direction === null, 'index incomplete/gap/future history remains WAIT');
}
const closedIndex = indexFixture({ time: open + 375 * MIN });
check(closedIndex.read('NIFTY').status === 'WAIT' && !closedIndex.calls.length, 'index after-close never displays a current signal');
const chop = candles(); chop.slice(-7).forEach((b, k) => { b.c = 101 + (k % 2 ? 0.08 : 0); b.o = b.c; b.h = b.c + 0.1; b.l = b.c - 0.1; });
const ch = fixture({ bars: chop }).read(); check(ch.status === 'WAIT' && ch.direction === null && ch.studySide === 'WAIT' && ch.metrics.efficiency < 0.65, 'alternating chop is WAIT with no directional side');
for (const symbol of ['NIFTY', 'BANKNIFTY', 'UNKNOWN', '', null, '../AAA', 'A'.repeat(41)]) check(fixture().read(symbol).code === 'INVALID_SYMBOL', `invalid/universe symbol refused: ${symbol}`);
check(fixture().read(' aaa ').symbol === 'AAA', 'known symbol normalized');
for (const t of [open - 1, open + 375 * MIN, open + 500 * MIN]) { const f = fixture({ time: t }); check(f.read().status === 'WAIT' && f.calls.length === 0, 'closed market never calls candle provider'); }
check(fixture({ calendar: { yearCovered: () => false } }).read().status === 'UNAVAILABLE', 'uncovered calendar fails closed');
check(fixture({ calendar: { yearCovered: () => true, isTradingDay: () => false } }).read().status === 'WAIT', 'holiday produces no current detection');
const early = fixture({ time: open + TF + 4999 }); check(early.read().status === 'WAIT' && early.calls.length === 0, 'five-second completion grace enforced at first bar');
const boundary = fixture({ time: end + 4999 }); boundary.read(); check(boundary.calls[0][2] === start - TF, 'forming just-closed bar is excluded before grace');
const moved = fixture(); moved.read(); moved.setTime(end + TF + 5000); check(moved.read().status === 'WAIT', 'old final result does not survive a new missing slot');
moved.setTime(open + 375 * MIN); check(moved.read().metrics.ema9 === null, 'market close does not retain stale positive metrics');
for (const eligibility of [{ day: '2026-10-15', eligible: true, banned: false }, { day, eligible: null, banned: false }, { day, eligible: true, banned: true }, { day, eligible: true, banned: null }, { day, eligible: true, banned: false, asOf: new Date(end + 6000).toISOString() }]) {
  const f = fixture({ market: { universe: () => ({ ok: true, symbols: ['AAA'] }), eligibility: () => eligibility } });
  check(f.read().status === 'WAIT' && f.calls.length === 0, 'current eligibility/ban provenance required');
}
check(fixture({ market: { universe: () => { throw Error('missing'); } } }).read().status === 'UNAVAILABLE', 'unavailable universe is not fabricated invalid symbol');
check(fixture({ provider: () => null }).read().status === 'UNAVAILABLE', 'unmounted provider fails closed');
check(fixture({ provider: () => { throw Error('source'); } }).read().status === 'UNAVAILABLE', 'provider exception is unavailable');
for (const state of ['WAIT', 'NO_TRADE', 'UNCOVERED']) check(fixture({ provider: () => ({ state, reason: 'test unavailable' }) }).read().status === 'WAIT', `${state} is not a signal`);
function badHistory(mutator, label) {
  const bars = candles(); mutator(bars);
  const f = fixture({ bars, provider: (_, __, ___, t) => ({ state: 'FINAL', bar: bars.at(-1), bars, gap: false, src: 'ws', decidedAt: t }) });
  check(f.read().status === 'WAIT' && f.read().studySide === 'WAIT', label);
}
badHistory(bs => bs.splice(bs.length - 3, 1), 'missing recent three-minute slot rejected');
badHistory(bs => bs.splice(bs.length - 29, 1), 'missing early-session slot invalidates full-session VWAP');
badHistory(bs => bs.splice(10, 1), 'gap in EMA history rejected');
badHistory(bs => bs.splice(10, 0, clone(bs[10])), 'duplicate history rejected');
badHistory(bs => { const b = bs[4]; bs[4] = bs[5]; bs[5] = b; }, 'out-of-order history rejected');
badHistory(bs => { bs.at(-1).sampled = 1; }, 'sampled deciding bar rejected');
badHistory(bs => { bs[10].sampled = 1; }, 'sampled EMA-history bar rejected');
badHistory(bs => { bs.at(-2).full = false; bs.at(-2).n = 2; }, 'partial 3m candle rejected');
badHistory(bs => { bs.at(-2).untradedMinutes = 1; }, 'no-trade minute cannot be treated as continuous');
badHistory(bs => { bs.at(-2).gapBefore = true; }, 'explicit historical gap rejected');
badHistory(bs => { bs.at(-1).c = Infinity; }, 'nonfinite price rejected');
badHistory(bs => { bs.at(-1).h = 1; }, 'broken OHLC rejected');
badHistory(bs => { bs.at(-1).t += MIN; }, 'wrong timestamp alignment rejected');
badHistory(bs => { bs.at(-1).day = '2026-10-15'; }, 'false session-day stamp rejected');
badHistory(bs => { bs.at(-25).v = null; }, 'missing early measured volume prevents VWAP');
badHistory(bs => { bs.at(-25).v = -1; }, 'negative volume prevents VWAP');
badHistory(bs => { bs.slice(-30).forEach(b => { b.v = 0; }); }, 'all-zero volume cannot manufacture VWAP');
badHistory(bs => { bs.push({ ...bs.at(-1), t: end, c: 999, h: 1000 }); }, 'future poison candle rejected, not consumed');
badHistory(bs => { bs.splice(-30); }, 'previous-day final cannot replace expected today slot');
for (const more of [{ decidedAt: end + 6000 }, { decidedAt: end - 1 }, { gap: true }, { src: 'sampled' }]) {
  const bs = candles(); check(fixture({ provider: () => ({ state: 'FINAL', bar: bs.at(-1), bars: bs, gap: false, src: 'ws', decidedAt: end + 5000, ...more }) }).read().status === 'WAIT', 'invalid FINAL provenance is WAIT');
}
const short = candles().slice(-190); check(fixture({ bars: short }).read().missing.includes('warmup'), 'fewer than 200 bars stays unmeasured');
const noConfig = fixture({ config: { warmup: { minBars: 200 }, indicators: { emaSeed: 'wrong' } } }).read(); check(noConfig.status === 'UNAVAILABLE', 'invalid EMA seed cannot silently change implementation');
const elevated = candles(); elevated.slice(-30).forEach((b, k) => { const shift = 5; for (const field of ['o', 'h', 'l', 'c']) b[field] += shift; if (k === 0) { b.o = 100; b.l = 99.9; } });
const chase = fixture({ bars: elevated }).read(); check(chase.status === 'WAIT' && chase.direction === null && chase.studySide === 'WAIT' && chase.reasons.some(r => r.startsWith('NO_CHASE:')), 'large session move prevents chasing and clears direction');
const weakStructure = candles(); weakStructure.slice(-7).forEach(b => { b.h = 103; b.l = 99; });
check(fixture({ bars: weakStructure }).read().reasons.some(r => r.includes('directional highs')), 'rising closes alone cannot replace high/low structure');
const full = candles(); full.push({ ...full.at(-1), t: end, o: 999, c: 999, h: 1000, l: 998 });
check(JSON.stringify(fixture({ bars: full }).read()) === JSON.stringify(fixture({ bars: candles() }).read()), 'causal provider prefix is unchanged by a future poison candle');
const sparseRel = candles(); const f = fixture({ bars: sparseRel, time: open + 7 * TF + 5000 });
const r = f.read(); check(r.metrics.relativeVolume === null && !r.missing.includes('volume'), 'relative volume absent before twenty completed comparison bars is report-only');
const frozen = candles(); frozen.forEach(Object.freeze); Object.freeze(frozen);
check(fixture({ bars: frozen }).read().status === 'DETECTED', 'fully frozen source is supported without mutation');
check(/[\u0a80-\u0aff]/.test(up.read().reasonsGu[0]), 'Gujarati explanatory reasons accompany machine-readable English details');
let universeReads = 0, eligibilityReads = 0, banned = false, cacheTime = end + 5000;
const cached = create({ now: () => cacheTime, market: { universe: () => { universeReads++; return { ok: true, symbols: ['AAA'] }; }, eligibility: () => { eligibilityReads++; return { day, eligible: true, banned }; } },
  calendar: { yearCovered: () => true, isTradingDay: () => true }, config: { warmup: { minBars: 200 }, indicators: { emaSeed: 'sma' } }, finalAt: () => ({ state: 'WAIT' }) });
cached.read('AAA'); cached.read('AAA'); check(universeReads === 1 && eligibilityReads === 2, 'short universe cache does not cache current eligibility');
banned = true; check(cached.read('AAA').reasons.some(r => r.includes('ban list')), 'ban change is observed immediately within cached universe');
cacheTime += 30000; cached.read('AAA'); check(universeReads === 2, 'universe cache expires after thirty seconds');
cacheTime += 86400000; cached.read('AAA'); check(universeReads === 3, 'universe cache never crosses IST day');
const sourcePath = require.resolve('../ema-scanner'), savedSource = require.cache[sourcePath];
let peekCount = 0, sourceCalls = 0;
try {
  require.cache[sourcePath] = { id: sourcePath, filename: sourcePath, loaded: true, exports: { peek: () => { peekCount++; return { finalAt: (s, tf, slot, t) => { sourceCalls++; check(s === 'AAA' && tf === 3 && slot === start && t === end + 5000, 'default adapter uses mounted scanner exact FINAL interface'); const bs = candles(); return { state: 'FINAL', bar: bs.at(-1), bars: bs, gap: false, src: 'rest' }; } }; } } };
  const native = create({ now: () => end + 5000, market: { universe: () => ({ ok: true, symbols: ['AAA'] }), eligibility: () => ({ day, eligible: true, banned: false }) }, calendar: { yearCovered: () => true, isTradingDay: () => true }, config: { warmup: { minBars: 200 }, indicators: { emaSeed: 'sma' } } });
  check(peekCount === 0, 'default adapter does not initialize scanner during create');
  const n = native.read('AAA'); check(n.status === 'DETECTED' && n.source.includes('exchange') && peekCount === 1 && sourceCalls === 1, 'default adapter reads held REST-final fallback without mount or network');
} finally { if (savedSource) require.cache[sourcePath] = savedSource; else delete require.cache[sourcePath]; }
// End-to-end provider shape: real minute aggregation/finality, all synthetic.
const C = require('../ema-scanner/candles');
const cfg = { warmup: { minBars: 200 }, indicators: { emaSeed: 'sma' }, timeframes: { signalMin: [3, 5, 15], trendMin: 15 },
  candles: { finalizeLagSec: 5, wsCloseGraceMs: 1500, maxBars1mPerSymbol: 2250, maxBarsPerTf: 400 },
  _derived: { tzOffsetMs: 330 * MIN, openMin: 555, closeMin: 930 } };
const minutes = candles().flatMap(b => [0, 1, 2].map(k => ({ ts: b.t + k * MIN, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v / 3 })));
const builder = new C.CandleBuilder(cfg, 'AAA'); builder.upsert1m(minutes, { settledBy: end + 5000 });
const integrated = fixture({ config: cfg, provider: (s, tf, slot, t) => C.finalAt(builder, tf, slot, t) });
check(integrated.read().status === 'DETECTED' && integrated.read().source.includes('exchange'), 'actual CandleBuilder FINAL contract reaches detector without invented bar fields');
const early7 = open + 7 * TF;
integrated.setTime(early7 + 4999); check(integrated.read().status === 'WAIT' && integrated.read().missing.includes('structureWindow'), '09:36:04.999 includes only six completed candles');
integrated.setTime(early7 + 5000); check(integrated.read().lastClosedAt === new Date(early7).toISOString() && integrated.read().metrics.ema9 !== null, '09:36:05 uses seventh candle after exact five-second grace');
const gapBuilder = new C.CandleBuilder(cfg, 'AAA'); gapBuilder.upsert1m(minutes.filter(r => r.ts !== start - 2 * TF + MIN), { settledBy: end + 5000 });
check(fixture({ config: cfg, provider: (s, tf, slot, t) => C.finalAt(gapBuilder, tf, slot, t) }).read().status === 'WAIT', 'actual builder missing one constituent minute remains WAIT even when final deciding candle is complete');
const massive = Array.from({ length: 10001 }, () => ({}));
check(fixture({ provider: () => ({ state: 'FINAL', gap: false, src: 'ws', bar: {}, bars: massive }) }).read().missing.includes('history'), 'provider input is bounded at 10,000 history bars');
const measured = fixture(), original = JSON.stringify(measured.bars), begin = process.hrtime.bigint();
let allDetected = true; for (let k = 0; k < 100; k++) allDetected = measured.read().status === 'DETECTED' && allDetected;
const elapsedMs = Number(process.hrtime.bigint() - begin) / 1e6;
check(allDetected && JSON.stringify(measured.bars) === original, '100 repeated 270-bar evaluations remain correct and leave provider inputs unchanged');
console.log(`stock-paper-movement measured: 100 x 270 bars in ${elapsedMs.toFixed(1)} ms (synthetic, not a live latency claim)`);
// SuperTrend(10,2) + EMA is a separate observer using the same strict FINAL gates.
const stUp = fixture().read().supertrendEma, stDown = fixture({ direction: -1 }).read().supertrendEma;
check(stUp.length === 10 && stUp.factor === 2 && stUp.emaFast === 9 && stUp.emaSlow === 21, 'owner screenshot parameters fixed independently of global strategy settings');
check(stUp.line === IND.supertrend(candles(), 10, 2).line.at(-1), 'actual ratcheted SuperTrend line reused, not a static ATR-band approximation');
check(stUp.status === 'ALIGNED' && stUp.direction === 'UP' && stUp.studySide === 'WAIT' && stUp.signalId === null, 'ongoing bullish alignment does not emit another entry signal');
check(stDown.status === 'ALIGNED' && stDown.direction === 'DOWN' && stDown.studySide === 'WAIT', 'ongoing bearish alignment also waits for a new transition');
check(stUp.score === 10 && stUp.cancelLevel === Math.max(stUp.line, stUp.ema9), 'five checks score as evidence; bullish cancel level follows stricter price rule');
check(stDown.cancelLevel === Math.min(stDown.line, stDown.ema9), 'bearish cancel level mirrors bullish rule');
for (const direction of [1, -1]) {
  // Flat first eight bars, then a smooth trend: transition is observable after warm-up.
  const bs = candles(direction); bs.filter(b => b.day === day).forEach((b, k) => {
    const c = 100 + direction * Math.max(0, k - 8) * 0.04;
    Object.assign(b, { o: c - direction * 0.02, h: c + 0.10, l: c - 0.10, c });
  });
  const f = fixture({ bars: bs }), hits = [];
  for (let k = 7; k <= 30; k++) { f.setTime(open + k * TF + 5000); const r = f.read(); if (r.supertrendEma?.status === 'SIGNAL') hits.push({ k, r }); }
  check(hits.length === 1 && hits[0].r.supertrendEma.studySide === (direction > 0 ? 'CALL' : 'PUT'), 'one fresh combo transition per uninterrupted trend, mirrored');
  const h = hits[0]; f.setTime(open + h.k * TF + 5000);
  check(f.read().supertrendEma.signalId === h.r.supertrendEma.signalId, 'repeated reads of same signal have stable symbol/candle identity');
  const poisoned = clone(bs); poisoned.filter(b => b.t > open + (h.k - 1) * TF).forEach(b => { b.c *= 10; b.h = b.c + 1; b.l = b.c - 1; b.o = b.c; });
  check(JSON.stringify(fixture({ bars: poisoned, time: open + h.k * TF + 5000 }).read().supertrendEma) === JSON.stringify(h.r.supertrendEma), 'future price poison cannot change a prior signal');
}
for (const f of [fixture({ time: open - 1 }), fixture({ time: end + TF + 5000 }), fixture({ provider: () => ({ state: 'FORMING' }) }), fixture({ market: { universe: () => ({ ok: true, symbols: ['AAA'] }), eligibility: () => ({ day, eligible: true, banned: true }) } })]) {
  check(f.read().supertrendEma === null, 'closed market, missing slot, forming candle and ban cannot expose a SuperTrend signal');
}
const chaseBars = candles(); Object.assign(chaseBars.at(-1), { o: 106, c: 106, h: 106.1, l: 105.9 });
const chaseST = fixture({ bars: chaseBars }).read().supertrendEma;
check(chaseST.status === 'WAIT' && chaseST.studySide === 'WAIT' && !chaseST.checks.noChase, 'extended price blocks SuperTrend entry regardless of EMA alignment');
check(indexFixture().read('NIFTY').supertrendEma.direction === 'UP', 'enabled index has the same read-only price signal, no option-order scope');
{
  const specialOpen = Date.parse(`${day}T14:20:00+05:30`), specialClock = specialOpen + 10 * TF + 5000;
  const missingVerification = fixture({time:specialClock,calendar:{yearCovered:()=>true,isTradingDay:()=>true,sessionAt:()=>({yearCovered:true,special:true,openMin:860,closeMin:940,istMins:890,inMarketHours:true})}});
  const r=missingVerification.read();check(r.status==='WAIT'&&r.supertrendEma===null&&missingVerification.calls.length===0,'special hours without verified calendar timing/source remain WAIT before reading candles');
  const calendarRequests = [], coverageRequests = [];
  const verifiedCalendar = {
    yearCovered: (d, options) => { coverageRequests.push(options?.segment); return options?.segment === 'NSE_CASH'; },
    sessionAt: (timestamp, options) => {
      calendarRequests.push(options.segment);
      if (options.segment !== 'NSE_CASH') return {calendarKnown:false,yearCovered:false,timingsKnown:false,reason:'SEGMENT_NOT_VERIFIED'};
      const special = new Date(timestamp + 330 * MIN).toISOString().slice(0,10) === day;
      return {calendarKnown:true,yearCovered:true,timingsKnown:true,tradingDay:true,special,openMin:special?860:555,closeMin:915,source:'https://example.invalid/verified-cash-session'};
    }
  };
  const specialBars = candles().filter(b => b.day !== day || b.t < open + 10 * TF).map(b => b.day === day ? {...b,t:b.t + specialOpen - open} : b);
  const special = fixture({time:specialClock,bars:specialBars,calendar:verifiedCalendar}), result = special.read();
  check(result.info==='INFO_ONLY'&&result.lastClosedAt===new Date(specialOpen+10*TF).toISOString()&&result.supertrendEma!==null,'verified special session produces read-only observations from actual session anchor');
  check(special.calls[0][2]===specialOpen+9*TF&&calendarRequests.every(s=>s==='NSE_CASH')&&coverageRequests.every(s=>s==='NSE_CASH'),'underlying movement uses cash calendar and14:20-aligned finalized slot');
  check(result.session.special&&result.session.readOnly&&result.session.source==='https://example.invalid/verified-cash-session','observation exposes segment-specific session evidence without implying entry permission');
  special.setTime(specialOpen-1); special.read(); special.setTime(Date.parse(`${day}T15:15:00+05:30`)); special.read();
  check(special.calls.length===1,'special observations neither start before exchange open nor extend past cash close');
  const regularAnchored = fixture({time:specialClock,calendar:verifiedCalendar});
  check(regularAnchored.read().status==='WAIT'&&regularAnchored.read().supertrendEma===null,'special session rejects regular09:15 anchored candle history');
  const unknownHistory = fixture({time:specialClock,bars:specialBars,calendar:{...verifiedCalendar,sessionAt:(timestamp,options)=> timestamp < Date.parse(`${day}T00:00:00+05:30`) ? {calendarKnown:false,yearCovered:false,timingsKnown:false,reason:'HISTORY_NOT_VERIFIED'} : verifiedCalendar.sessionAt(timestamp,options)}});
  check(unknownHistory.read().missing.includes('historyCalendar'),'unverified historical session cannot warm indicators');
  const bse = indexFixture({time:specialClock,bars:specialBars,calendar:verifiedCalendar});
  check(bse.read('SENSEX').status==='WAIT'&&bse.calls.length===0&&calendarRequests.includes('BSE_CASH'),'NSE special-session source never establishes BSE index hours');
  const closed = fixture({time:Date.parse(`${day}T15:20:00+05:30`),calendar:verifiedCalendar});
  check(closed.read().status==='WAIT'&&closed.calls.length===0,'cash session closure cannot read a signal from cached candles');
}
// K4 consecutive-tape observer (S3 E8): INFO_ONLY, 3-minute adaptation, never an order.
for (const direction of [1, -1]) {
  const f = fixture({ direction }), hits = [];
  for (let k = 3; k <= 29; k++) { f.setTime(open + (k + 1) * TF + 5000); const r = f.read(); if (r.k4?.status === 'SIGNAL') hits.push({ k, r }); }
  check(hits.length === 1 && hits[0].k === 20, 'K4 fires once, on the first bar where the 0.8% session-return floor is met');
  const h = hits[0].r.k4;
  check(h.studySide === (direction > 0 ? 'CALL' : 'PUT') && h.direction === (direction > 0 ? 'UP' : 'DOWN'), 'K4 side mirrors direction');
  check(h.info === 'INFO_ONLY' && h.order === 'NO_ORDER' && h.evidence === 'UNMEASURED_3M_ADAPTATION' && h.backtest.timeframe === '5m' && h.backtest.pf.UP === 1.582, 'K4 labelled no-order, unmeasured adaptation, frozen backtest line attached');
  check(/^AAA:2026-10-16:[0-9]+:(UP|DOWN)$/.test(h.signalId), 'K4 signal identity carries symbol, day, candle and side');
  f.setTime(end + 5000); const last = f.read().k4;
  check(last.status === 'ALIGNED' && last.studySide === 'WAIT' && last.signalId === null, 'K4 continuing run does not re-signal');
}
check(fixture().read().status === 'DETECTED' && fixture().read().version === 'one-side-v1', 'K4 does not alter one-side-v1 result');
{
  const early = fixture({ time: open + 8 * TF + 5000 }).read();
  check(early.k4 === null || early.k4.status === 'WAIT', 'K4 never signals before 09:45 window or below 0.8%');
  const flat = candles(); flat.filter(b => b.day === day).forEach(b => { b.c = 100; b.o = b.c - 0.02; b.h = 100.1; b.l = 99.9; });
  check(fixture({ bars: flat }).read().k4.status === 'WAIT', 'four same-colour bars without the return floor do not fire');
  check(indexFixture().read('NIFTY').k4.studySide === 'WAIT', 'index K4 present, read-only');
  for (const f of [fixture({ time: open - 1 }), fixture({ provider: () => ({ state: 'FORMING' }) })]) check(f.read().k4 === null, 'closed market or forming candle exposes no K4');
}
console.log(`stock-paper-movement: ${count} assertions passed`);
