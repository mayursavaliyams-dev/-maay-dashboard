'use strict';
/**
 * PHASE 1E — reversal engine (reversal-engine.js, docs/211-REVERSAL-ENGINE.md).
 *
 * @test:unit @test:integration @test:regression @test:failure
 *
 * §1 vwapBands (added to ema-scanner/indicators.js): centre = vwap(), sd formula, null rule, behaviour-neutral
 * §2 each of the ten signals on hand-made fixtures (true / false / null)
 * §3 confirmation required, score normalisation, side
 * §4 WAIT rules: after 14:30, before 09:30, event day, warm-up, no confirmation, low score
 * §5 stock success label (before/after ordering, same-minute, window, square-off), MFE/MAE
 * §6 option success label (+40% before −30%, gap, costs via charges.js, capital too low, real path)
 * §7 Wilson interval + n < 30 rule, profit factor, summary line
 * §8 no look-ahead: poisoned future bars leave every earlier row identical
 * §9 option context (evening IV, next-expiry rule), event-day file rule, stats reader, config consumer
 *
 * Every write goes to a temp directory. Nothing under data/ or bt-data/ is touched.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'reversal-'));
process.env.REVERSAL_DIR = path.join(TMP, 'reversal');
const RE = require('../reversal-engine.js');
const IND = require('../ema-scanner/indicators.js');
const CND = require('../ema-scanner/candles.js');
const { roundTripCharges } = require('../charges.js');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const near = (a, b, tol, m) => { n++; assert.ok(Math.abs(a - b) <= tol, `${m} (got ${a}, want ${b} ± ${tol})`); console.log(`  ✓ ${m}`); };

const C0 = RE.conf();
const esc = RE.escConf();
const clone = (o) => JSON.parse(JSON.stringify(o));
/* fixtures are 6 bars long: the warm-up is set to 1 bar for them; §4 tests the real 200 */
const withC = (patch) => { const c = clone(C0); c.candles.warmup_bars = 1; for (const [k, v] of Object.entries(patch)) { const [s, f] = k.split('.'); c[s][f] = v; } return c; };
const DAY = '2026-03-10';
const at = (hhmm, day = DAY) => CND.istMs(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), esc);

/* ── §1 vwapBands ─────────────────────────────────────────────────────── */
console.log('\n§1 — vwapBands (indicators.js addition)');
{
  const bars = [
    { day: 'A', h: 1, l: 1, c: 1, v: 1 }, { day: 'A', h: 3, l: 3, c: 3, v: 1 },
    { day: 'A', h: 2, l: 2, c: 2, v: null }, { day: 'A', h: 2, l: 2, c: 2, v: 5 },
    { day: 'B', h: 10, l: 10, c: 10, v: 2 },
  ];
  const B = IND.vwapBands(bars, 2);
  const V = IND.vwap(bars);
  ok(B.vwap.every((x, i) => x === V[i]), 'centre line is exactly vwap() (called, not re-derived)');
  eq(B.sd[0], 0, 'one bar: sd 0');
  eq(B.sd[1], 1, 'prices 1 and 3, equal volume: vwap 2, sd 1');
  eq(B.upper[1], 4, 'upper = vwap + 2 × sd');
  eq(B.lower[1], 0, 'lower = vwap − 2 × sd');
  ok(B.sd[2] === null && B.sd[3] === null, 'a null volume makes the rest of that day null (never 0)');
  eq(B.sd[4], 0, 'a new day resets');
  const keys = Object.keys(IND.computeAll([], { indicators: { emaFast: 9, emaSlow: 21, emaTrend: 50, emaSeed: 'sma', rsiPeriod: 14, atrPeriod: 14, adxDiPeriod: 14, adxSmoothing: 14, supertrendAtrPeriod: 10, supertrendFactor: 3, chopPeriod: 14, vwapSource: 'hlc3', volAvgPeriod: 20 }, warmup: { minBars: 1 } }).series);
  eq(keys.join(','), 'emaFast,emaSlow,emaTrend,rsi,atr,plusDI,minusDI,adx,stLine,stDir,chop,vwap,volAvgPrev,relVol', 'computeAll is unchanged: same series, no band added (behaviour-neutral)');
}

/* ── fixtures for evaluate() ───────────────────────────────────────────── */
/* A TOP where every signal is true. bars 0..5 of one day; e = 4 (shooting star at the session high), c = 5. */
function topFixture() {
  const t = (i) => at('10:00') + i * 5 * 60e3;
  const bars = [
    { o: 100, h: 100.5, l: 99.8, c: 100.4, v: 1000 },
    { o: 100.4, h: 101.0, l: 100.3, c: 100.9, v: 1000 },
    { o: 100.9, h: 102.0, l: 100.8, c: 101.8, v: 1000 },     // pivot high
    { o: 101.8, h: 101.9, l: 101.0, c: 101.2, v: 1000 },
    { o: 101.3, h: 104.0, l: 101.2, c: 101.4, v: 5000 },     // e: shooting star, session high, climax
    { o: 101.3, h: 101.5, l: 100.5, c: 100.8, v: 2000 },     // c: closes below e's low
  ].map((b, i) => ({ ...b, t: t(i), tf: 5, day: DAY, n: 5, full: true, gapBefore: false }));
  const N = bars.length;
  const S = {
    emaF: [100, 100.5, 100.8, 101.0, 101.3, 101.2], emaS: [100, 100.2, 100.5, 101.0, 102.0, 102.0],
    atr: new Array(N).fill(1), rsi: [50, 60, 75, 60, 65, 50],
    band: { vwap: new Array(N).fill(101), sd: new Array(N).fill(0.5), upper: new Array(N).fill(102), lower: new Array(N).fill(100) },
    vol: { rel: [1, 1, 1, 1, 3.5, 1.2], avgPrev: new Array(N).fill(1400) },
  };
  const market = { sym: 'NIFTY', tf: 15, bars: [{ t: at('09:30'), day: DAY }, { t: at('09:45'), day: DAY }], emaF: [100, 100], emaS: [100, 100], atr: [10, 10] };
  return {
    sym: 'TEST', kind: 'STOCK', tf: 5, bars, S, e: 4, c: 5, dayStart: 0, type: 'TOP', dayHi: 102.0, dayLo: 99.8,
    orb: { day: DAY, high: 100.5, low: 99.8, n: 3, expected: 3, complete: true }, market, events: null,
    wall: () => ({ v: true, why: 'fixture wall', wall: 104 }), mismatch: () => ({ v: true, why: 'fixture mismatch', typeId: 'shortCovering' }),
    blockMin: 14 * 60 + 30, startMin: 9 * 60 + 30, sqMin: 15 * 60 + 15,
  };
}
/* the mirror: a BOTTOM where every signal is true */
function bottomFixture() {
  const x = topFixture();
  const m = (p) => 200 - p;
  x.bars = x.bars.map((b) => ({ ...b, o: m(b.o), h: m(b.l), l: m(b.h), c: m(b.c) }));
  x.S = { ...x.S, emaF: x.S.emaF.map(m), emaS: x.S.emaS.map(m), rsi: x.S.rsi.map((r) => 100 - r),
    band: { vwap: x.S.band.vwap.map(m), sd: x.S.band.sd, upper: x.S.band.lower.map(m), lower: x.S.band.upper.map(m) } };
  x.type = 'BOTTOM'; x.dayHi = m(99.8); x.dayLo = m(102.0);
  x.orb = { ...x.orb, high: m(99.8), low: m(100.5) };
  x.mismatch = () => ({ v: true, why: 'fixture', typeId: 'longUnwinding' });
  return x;
}
const ev = (x, C = withC({})) => RE.evaluate(x, C, esc);

/* ── §2 the ten signals ───────────────────────────────────────────────── */
console.log('\n§2 — each signal on fixtures');
{
  const r = ev(topFixture());
  for (const k of RE.SIGNALS) eq(r.signals[k].v, true, `TOP fixture: signal ${RE.SIGNAL_NO[k]} ${k} true`);
  const b = ev(bottomFixture());
  for (const k of RE.SIGNALS) eq(b.signals[k].v, true, `BOTTOM mirror: signal ${RE.SIGNAL_NO[k]} ${k} true`);

  /* 1 stretch */
  let x = topFixture(); x.S.band.vwap[4] = 103; x.S.band.upper[4] = 105; x.S.band.sd[4] = 1;
  eq(ev(x).signals.stretch.v, false, '1 stretch: 1.0 ATR from VWAP and inside the band → false');
  x = topFixture(); x.S.band.vwap[4] = 102.5; x.S.band.upper[4] = 103.5;
  eq(ev(x).signals.stretch.v, true, '1 stretch: 1.5 ATR (< 2.0) but beyond the +2 SD band → true');
  x = topFixture(); x.S.band.vwap[4] = null; x.S.band.upper[4] = null; x.S.band.lower[4] = null; x.S.band.sd[4] = null;
  eq(ev(x).signals.stretch.v, null, '1 stretch: no VWAP (no volume) → null, not false');
  x = topFixture(); x.S.band.upper[4] = 200;
  eq(ev(x, withC({ 'rev.vwap_stretch_atr': 3.5 })).signals.stretch.v, false, '1 stretch: threshold comes from config (3.5 ATR → false)');

  /* 2 EMA stretch */
  x = topFixture(); x.S.emaS[4] = 103;
  eq(ev(x).signals.emaStretch.v, false, '2 EMA stretch: 1.0 ATR from EMA21 → false');
  x = topFixture(); x.S.emaS[4] = null;
  eq(ev(x).signals.emaStretch.v, null, '2 EMA stretch: EMA warming up → null');

  /* 3 RSI divergence */
  x = topFixture(); x.S.rsi[4] = 80;
  eq(ev(x).signals.rsiDiv.v, false, '3 RSI div: RSI above the pivot\'s → false');
  x = topFixture(); x.bars[2].h = 101.5;      // highs now rise bar after bar: no pivot before e
  eq(ev(x).signals.rsiDiv.v, false, '3 RSI div: no earlier pivot today → false');
  ok(/no earlier pivot/.test(ev(x).signals.rsiDiv.why), '3 RSI div: the reason says so');
  x = topFixture(); x.S.rsi[4] = null;
  eq(ev(x).signals.rsiDiv.v, null, '3 RSI div: RSI warming up → null');
  x = topFixture(); x.S.rsi[3] = 90; x.bars[3].h = 101.95;  // bar 3 is not a pivot (bar 4 is higher)
  eq(ev(x).signals.rsiDiv.v, true, '3 RSI div: the pivot needs a closed right neighbour before e (bar e−1 never counts)');

  /* 4 exhaustion */
  x = topFixture(); x.bars[4] = { ...x.bars[4], c: 103.8 };
  eq(ev(x).signals.exhaustion.v, false, '4 exhaustion: wick 7% of range, no engulfing → false');
  x = topFixture(); x.bars[3] = { ...x.bars[3], o: 101.0, c: 101.8 }; x.bars[4] = { ...x.bars[4], o: 102.0, h: 102.5, l: 100.9, c: 100.95 }; x.bars[5] = { ...x.bars[5], c: 100.5 };
  const en = ev(x).signals.exhaustion;
  ok(en.v === true && /engulfing/.test(en.why), '4 exhaustion: bearish engulfing (wick only 31%) → true');
  x = topFixture();
  eq(ev(x, withC({ 'rev.wick_min_pct': 95 })).signals.exhaustion.v, false, '4 exhaustion: wick % from config (95% → false)');

  /* 5 climax */
  x = topFixture(); x.bars[5].v = 6000;
  eq(ev(x).signals.climax.v, false, '5 climax: next candle volume not lower → false');
  x = topFixture(); x.S.vol.rel[4] = 2.9;
  eq(ev(x).signals.climax.v, false, '5 climax: 2.9× avg20 (< 3) → false');
  x = topFixture(); x.S.vol.rel[4] = null; x.bars[4].v = null;
  eq(ev(x).signals.climax.v, null, '5 climax: no volume (index) → null');

  /* 6, 7 providers */
  x = topFixture(); x.wall = null; x.mismatch = null;
  const r67 = ev(x);
  ok(r67.signals.oiWall.v === null && r67.signals.mismatch.v === null, '6/7: no OI recording → null (not testable historically)');
  x = topFixture(); x.wall = () => ({ v: false, why: 'not near' }); x.mismatch = () => { throw new Error('boom'); };
  const r67b = ev(x);
  ok(r67b.signals.oiWall.v === false && r67b.signals.mismatch.v === null && /error/.test(r67b.signals.mismatch.why), '6/7: provider false → false; a throwing provider → null with the error');

  /* 8 failed breakout */
  x = topFixture(); x.bars[4] = { ...x.bars[4], o: 102.5, l: 102.3, c: 102.6 }; x.bars[5] = { ...x.bars[5], h: 102.9, c: 102.2 };
  eq(ev(x).signals.failedBreakout.v, false, '8 failed breakout: closes stay above the broken day high → false');
  x = topFixture(); x.bars[4] = { ...x.bars[4], c: 102.4 };      // e closes above the 102 level; c closes back inside
  eq(ev(x).signals.failedBreakout.v, true, '8 failed breakout: back inside on the next candle (within failed_breakout_bars) → true');
  x = topFixture(); x.dayHi = -Infinity; x.e = 0; x.c = 1; x.dayStart = 0; x.orb = null;
  eq(ev(x).signals.failedBreakout.v, null, '8 failed breakout: first bar of the day, no ORB → null');

  /* 9 confirmation */
  x = topFixture(); x.bars[5] = { ...x.bars[5], c: 101.3 };
  eq(ev(x).signals.confirmation.v, false, '9 confirmation: close not beyond e\'s low → false');
  x = topFixture(); x.S.emaF[5] = 101.4;
  eq(ev(x).signals.confirmation.v, false, '9 confirmation: EMA9 slope did not turn → false');
  x = topFixture(); x.S.emaF[3] = 101.4;      // slope already negative at e
  eq(ev(x).signals.confirmation.v, false, '9 confirmation: slope must change sign from e to c');

  /* 10 market */
  x = topFixture(); x.market = { ...x.market, emaF: [104, 105], emaS: [100, 100] };
  eq(ev(x).signals.market.v, false, '10 market: NIFTY 15-min trending hard UP → TOP false');
  x = bottomFixture(); x.market = { ...x.market, emaF: [104, 105], emaS: [100, 100] };
  eq(ev(x).signals.market.v, true, '10 market: the same trend agrees with a BOTTOM → true');
  x = topFixture(); x.market = { ...x.market, emaF: [106, 105], emaS: [100, 100] };
  eq(ev(x).signals.market.v, true, '10 market: gap up but EMA9 turning down → not hard → true');
  x = topFixture(); x.market = { ...x.market, bars: x.market.bars.map((b) => ({ ...b, day: '2026-03-09' })) };
  eq(ev(x).signals.market.v, null, '10 market: no NIFTY bar for this day → null (never a stale day)');
  x = topFixture(); x.market = { ...x.market, bars: [{ t: at('10:30'), day: DAY }, { t: at('10:45'), day: DAY }] };
  eq(ev(x).signals.market.v, null, '10 market: a 15-min bar not closed at decision time is not read');
}

/* ── §3 confirmation required, score normalisation ───────────────────── */
console.log('\n§3 — score and side');
{
  eq(Object.values(RE.POINTS).reduce((a, b) => a + b, 0), 13, 'spec points add up to 13 (spec says 0–14: conflict pinned, docs/211)');
  eq(RE.RAW_MAX_SPEC, 14, 'normalisation uses the spec\'s 14');
  eq(RE.shownOf(0), 1, 'raw 0 → shown 1 (clamped)');
  eq(RE.shownOf(14), 10, 'raw 14 → 10');
  eq(RE.shownOf(13), 9, 'raw 13 → 9');
  eq(RE.shownOf(10), 7, 'raw 10 → 7');
  eq(RE.shownOf(9), 6, 'raw 9 → 6');
  eq(RE.shownOf(13, 11), 10, 'available-points scale: 13 of 11 → clamped 10');
  const r = ev(topFixture());
  ok(r.raw === 13 && r.shown === 9 && r.score === '9 −' && r.side === 'PUT', 'all ten true on a TOP: raw 13, shown "9 −", side PUT');
  const b = ev(bottomFixture());
  ok(b.shown === 9 && b.sign === '+' && b.side === 'CALL', 'BOTTOM mirror: shown "9 +", side CALL');
  let x = topFixture(); x.bars[5] = { ...x.bars[5], c: 101.3 };
  const nc = ev(x);
  ok(nc.raw === 11 && nc.shown === 8 && nc.side === 'WAIT' && nc.reasons.includes('NO CONFIRMATION'), 'shown 8 without confirmation → WAIT "NO CONFIRMATION" (signal 9 required)');
  x = topFixture(); x.bars[5] = { ...x.bars[5], c: 101.3 };
  eq(ev(x, withC({ 'rev.require_confirmation': false })).side, 'PUT', 'require_confirmation false (config) → the same row may trade');
  x = topFixture(); x.S.band.vwap[4] = 103; x.S.band.upper[4] = 105; x.S.emaS[4] = 103; x.S.rsi[4] = 80;
  const lo = ev(x);
  ok(lo.raw === 8 && lo.shown === 6 && lo.side === 'WAIT' && lo.reasons.some((s) => /SCORE 6 < 7/.test(s)), 'confirmed but shown 6 → WAIT "SCORE 6 < 7"');
  x = topFixture(); x.wall = null; x.mismatch = null;
  const av = ev(x);
  ok(av.availMax === 11 && av.raw === 11 && av.shown === 8 && av.shownAvail === 10, 'missing 6/7: availMax 11, shown 8 (spec /14), shownAvail 10 (sensitivity)');
}

/* ── §4 WAIT rules ────────────────────────────────────────────────────── */
console.log('\n§4 — WAIT rules');
{
  const shift = (x, hhmm) => { const d = at(hhmm) - x.bars[0].t; x.bars = x.bars.map((b) => ({ ...b, t: b.t + d })); x.market.bars = x.market.bars.map((b) => ({ ...b, t: b.t + d })); return x; };
  let x = shift(topFixture(), '14:00');    // e 14:20, c 14:25, decision 14:30
  let r = ev(x);
  ok(r.time === '14:30' && r.side === 'PUT', 'decision at exactly 14:30 is allowed');
  x = shift(topFixture(), '14:05');        // decision 14:35
  r = ev(x);
  ok(r.side === 'WAIT' && r.reasons.includes('AFTER 14:30'), 'decision 14:35 → WAIT "AFTER 14:30"');
  eq(ev(shift(topFixture(), '14:05'), withC({ 'rev.block_after': '14:45' })).side, 'PUT', 'block time comes from config (14:45 → allowed)');
  x = shift(topFixture(), '09:00');        // decision 09:30? bars 09:00..; e 09:20, c 09:25 → decision 09:30
  ok(ev(x).side === 'PUT', 'decision at 09:30 (entry_start) is allowed');
  x = shift(topFixture(), '08:55');
  ok(ev(x).reasons.includes('BEFORE 09:30'), 'decision 09:25 → WAIT "BEFORE 09:30"');
  x = topFixture(); x.events = new Map([[DAY, 'results']]);
  r = ev(x);
  ok(r.side === 'WAIT' && r.reasons.includes('EVENT DAY (results)') && r.blocked, 'result day → WAIT "EVENT DAY (results)"');
  r = ev(topFixture(), withC({ 'candles.warmup_bars': 200 }));
  ok(r.side === 'WAIT' && r.reasons.some((s) => /WARMING UP/.test(s)), 'fewer than candles.warmup_bars closed bars → WAIT "WARMING UP"');
  x = topFixture(); x.bars[5].gapBefore = true;
  ok(ev(x).reasons.includes('DATA GAP'), 'a missing 5-min slot before e or c → WAIT "DATA GAP"');
}

/* ── §5 stock label ───────────────────────────────────────────────────── */
console.log('\n§5 — stock success label');
{
  const C = C0;
  const P = (arr) => arr.map((b, i) => ({ t: i * 60e3, o: b[0], h: b[1], l: b[2], c: b[3] }));
  let L = RE.labelStock({ dir: -1, entry: 100, atr: 2, path1m: P([[100, 100.5, 99.5, 99.8], [99.8, 100.2, 97.9, 98.2]]) }, C);
  ok(L.outcome === 'success' && L.R === 2 && L.exit === 98, 'TOP: −1.0 ATR before +0.5 ATR → success, R = +2');
  L = RE.labelStock({ dir: -1, entry: 100, atr: 2, path1m: P([[100, 101.2, 99.8, 101], [101, 101, 97, 97.5]]) }, C);
  ok(L.outcome === 'fail' && L.R === -1, 'TOP: +0.5 ATR against first, success later → fail (order matters)');
  L = RE.labelStock({ dir: +1, entry: 100, atr: 2, path1m: P([[100, 102.5, 98.5, 101]]) }, C);
  eq(L.outcome, 'fail', 'a minute touching both levels → fail (order inside a minute unknown)');
  L = RE.labelStock({ dir: +1, entry: 100, atr: 2, path1m: P([[100, 100.8, 99.6, 100.4], [100.4, 100.9, 100.1, 100.6]]) }, C);
  ok(L.outcome === 'timeout' && L.R === 0.6 && L.mfe === 0.45 && L.mae === 0.2, 'neither level → timeout, R from the last close; MFE 0.45 / MAE 0.2 ATR');
  eq(RE.labelStock({ dir: 1, entry: 100, atr: null, path1m: P([[1, 1, 1, 1]]) }, C), null, 'no ATR → no label (null, never 0)');

  /* window + square-off through labelRow */
  const day = DAY, mk = (hhmm, o, h, l, c) => ({ t: at(hhmm, day), o, h, l, c, v: 1 });
  const day1m = [];
  for (let m = 0; m < 70; m++) { const t = at('11:00') + m * 60e3; day1m.push({ t, o: 100, h: 100.1, l: 99.9, c: 100, v: 1 }); }
  day1m[61] = { ...day1m[61], l: 90 };       // the success level only at minute 61 after entry
  const row = { day, type: 'TOP', dir: -1, decisionMs: at('11:00'), atr: 2 };
  let LR = RE.labelRow(row, day1m, null, C, esc);
  eq(LR.stock.outcome, 'timeout', 'a hit after success_window_bars × 5 min (60 min) does not count');
  day1m[59] = { ...day1m[59], l: 90 };
  eq(RE.labelRow(row, day1m, null, C, esc).stock.outcome, 'success', 'the same hit at minute 59 counts');
  const late = [mk('15:05', 100, 100, 100, 100), mk('15:14', 100, 100, 100, 100), mk('15:16', 100, 100, 50, 60)];
  LR = RE.labelRow({ ...row, decisionMs: at('15:05') }, late, null, C, esc);
  eq(LR.stock.outcome, 'timeout', 'nothing at or after square-off 15:15 is read');
  LR = RE.labelRow({ ...row, decisionMs: at('15:15') }, late, null, C, esc);
  ok(LR.stock === null && /square-off/.test(LR.optWhy), 'no entry minute before square-off → no label');
  eq(RE.labelRow({ ...row, decisionMs: at('11:00') }, day1m, null, C, esc).entryMs, at('11:00'), 'entry = the next candle\'s first minute (its open)');
}

/* ── §6 option label ──────────────────────────────────────────────────── */
console.log('\n§6 — option success label');
{
  const C = C0;
  const P = (arr) => arr.map((b, i) => ({ t: i * 60e3, o: b[0], h: b[1], l: b[2], c: b[3] }));
  const id = (t, S) => S;                       // CE premium = spot (makes the path readable)
  const slip = C.opt.slippage_ticks * RE.OPTION_TICK;
  let L = RE.labelOption({ type: 'CE', entryPrem: 100, path1m: P([[100, 120, 90, 110], [110, 141, 100, 135]]), premAt: id, lot: 100 }, C);
  const entry = 100 + slip;
  ok(L.outcome === 'success' && Math.abs(L.entry - entry) < 1e-9, `+40% before −30% → success; entry = model + ${C.opt.slippage_ticks} ticks`);
  const exitNet = entry * 1.4 - slip, qty = Math.floor(C.opt.capital_per_trade / (entry * 100)) * 100;
  const ch = roundTripCharges(entry, exitNet, qty).total;
  near(L.pnl, (exitNet - entry) * qty - ch, 0.01, 'P&L = (exit − entry) × qty − charges.js round trip');
  near(L.R, ((exitNet - entry) * qty - ch) / (0.3 * entry * qty), 0.001, 'R = P&L ÷ (sl_pct × entry × qty)');
  eq(L.lots, 2, 'lots for ₹25,000 at ₹100 × 100 = 2');
  near(L.maxMult, 141 / entry, 0.001, 'max multiple = highest premium ÷ entry');
  L = RE.labelOption({ type: 'CE', entryPrem: 100, path1m: P([[100, 105, 69, 75], [75, 150, 75, 150]]), premAt: id, lot: 100 }, C);
  ok(L.outcome === 'fail' && L.maxMult > 1.49, '−30% first, +40% later → fail (max multiple still recorded)');
  L = RE.labelOption({ type: 'CE', entryPrem: 100, path1m: P([[100, 150, 60, 100]]), premAt: id, lot: 100 }, C);
  eq(L.outcome, 'fail', 'both levels in one minute → fail');
  L = RE.labelOption({ type: 'CE', entryPrem: 100, path1m: P([[100, 101, 99, 100], [60, 61, 55, 58]]), premAt: id, lot: 100 }, C);
  ok(L.outcome === 'fail' && Math.abs(L.exit - (60 - slip)) < 1e-9, 'a gap through the stop exits at the open, not at the stop');
  L = RE.labelOption({ type: 'CE', entryPrem: 100, path1m: P([[100, 101, 99, 100], [100, 102, 98, 101]]), premAt: id, lot: 100 }, C);
  ok(L.outcome === 'timeout' && Math.abs(L.exit - (101 - slip)) < 1e-9, 'neither level → timeout at the last minute\'s close');
  const pe = (t, S) => 200 - S;
  L = RE.labelOption({ type: 'PE', entryPrem: 100, path1m: P([[100, 101, 59, 60]]), premAt: pe, lot: 100 }, C);
  eq(L.outcome, 'success', 'PE: the premium high comes from the spot LOW');
  L = RE.labelOption({ type: 'CE', entryPrem: 300, path1m: P([[300, 301, 299, 300]]), premAt: id, lot: 100 }, C);
  ok(L.capitalTooLow === true && L.lots === 0 && L.qty === 100, '₹25,000 buys 0 lots → CAPITAL TOO LOW (R still measured on 1 lot)');
  L = RE.labelOption({ type: 'CE', entryPrem: 10, realPath: [{ t: 0, p: 10 }, { t: 60e3, p: 12 }, { t: 120e3, p: 14.5 }], lot: 500 }, C);
  eq(L.outcome, 'success', 'real-price path (LTP per minute) is labelled by the same rule');
  eq(RE.labelOption({ type: 'CE', entryPrem: null, path1m: [], premAt: id, lot: 1 }, C), null, 'no entry premium → null');
}

/* ── §7 Wilson + n<30 ─────────────────────────────────────────────────── */
console.log('\n§7 — Wilson interval and the n < 30 rule');
{
  const [a, b] = RE.wilson(5, 10, 'wilson95');
  near(a, 0.2366, 0.0005, 'Wilson 5/10 low 0.2366'); near(b, 0.7634, 0.0005, 'Wilson 5/10 high 0.7634');
  const [c, d] = RE.wilson(0, 10, 'wilson95');
  ok(c === 0 && Math.abs(d - 0.2775) < 0.0005, 'Wilson 0/10 = [0, 0.2775]');
  const [e, f] = RE.wilson(10, 10, 'wilson95');
  ok(Math.abs(e - 0.7225) < 0.0005 && Math.abs(f - 1) < 1e-9, 'Wilson 10/10 = [0.7225, 1]');
  ok(RE.wilson(0, 0)[0] === null, 'n = 0 → no interval (null)');
  eq(RE.pctCell(10, 29).text, 'Not enough data (n=29)', 'n 29 → "Not enough data (n=29)"');
  eq(RE.pctCell(15, 30).text, '50% (n=30, 33–67%)', 'n 30 → "50% (n=30, 33–67%)"');
  eq(RE.pctCell(10, 29, withC({ 'stats.min_samples_for_pct': 20 })).enough, true, 'the 30 comes from config (stats.min_samples_for_pct)');
  eq(RE.profitFactor([1, 1, -1]).pf, 2, 'profit factor = wins ÷ |losses|');
  ok(RE.profitFactor([1]).pf === null && RE.profitFactor([1]).note === 'no losing trade', 'no losing trade → PF null with the reason (never Infinity)');
  const tr = (s, o) => ({ day: DAY, stock: { outcome: s, R: s === 'success' ? 2 : -1 }, opt: { ATM: { outcome: o, R: o === 'success' ? 1.2 : -1 }, OTM1: null } });
  const sum = RE.summarise([...Array(18)].map(() => tr('success', 'fail')).concat([...Array(12)].map(() => tr('fail', 'success'))));
  ok(sum.stock.n === 30 && sum.stock.text.startsWith('60% (n=30') && sum.ATM.text.startsWith('40% (n=30'), 'summary: stock 60%, option 40% on n 30');
  near(sum.ATM.adj.avgR, sum.ATM.avgR - RE.MODEL_BIAS_PP / C0.opt.sl_pct, 0.002, 'adjusted line = model minus the docs/201 bias (in R)');
  ok(/^Stock 60% \(n=30, \d+–\d+%\) \| Option 40% \(n=30, \d+–\d+%\)$/.test(RE.successLine(sum)), 'line "Stock 60% (n=30, lo–hi%) | Option 40% (n=30, lo–hi%)"');
  const ms = [1, 3, 2, 4];
  const seq = [1, -1, 1, -1].map((R, i) => ({ day: DAY, decisionMs: ms[i], opt: { ATM: { outcome: R > 0 ? 'success' : 'fail', R } } }));
  const dd = RE.summarise(seq).ATM;
  ok(dd.maxDdR === 2 && dd.totalR === 0, 'max drawdown in R follows decision time (+1 +1 −1 −1 in time order → DD 2; array order would give 1)');
}

/* ── §8 no look-ahead ─────────────────────────────────────────────────── */
console.log('\n§8 — no look-ahead (poisoned future bars)');
{
  /* three synthetic sessions of 1-minute bars, deterministic */
  let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const days = ['2026-03-05', '2026-03-06', '2026-03-09'];
  const bars1m = []; let p = 500;
  for (const d of days) for (let m = 0; m < 375; m++) {
    const t = CND.istMs(d, 9 * 60 + 15 + m, esc); const o = p; p = Math.max(50, p + (rnd() - 0.5) * 3 + Math.sin(m / 25) * 0.6);
    bars1m.push({ t, o, h: Math.max(o, p) + rnd() * 0.8, l: Math.min(o, p) - rnd() * 0.8, c: p, v: Math.round(500 + rnd() * 3000 + (m % 40 === 0 ? 20000 : 0)) });
  }
  const C = withC({ 'candles.warmup_bars': 40 });
  const run = (b, nowMs) => RE.scanSymbol({ sym: 'SYN', kind: 'STOCK', bars1m: b, tf: 5, market: null, nowMs }, C, esc);
  const full = run(bars1m);
  ok(full.length > 10 && full.some((r) => r.signals.confirmation.v === true), `the synthetic series produces candidates (${full.length}) including confirmed ones`);
  const cut = CND.istMs('2026-03-09', 12 * 60 + 30, esc);
  const poisoned = bars1m.map((b) => (b.t >= cut ? { ...b, o: b.o * 3, h: b.h * 4, l: b.l * 0.2, c: b.c * 2.5, v: b.v * 100 } : b));
  const strip = (r) => JSON.stringify(r);
  const before = full.filter((r) => r.decisionMs <= cut);
  const after = run(poisoned).filter((r) => r.decisionMs <= cut);
  ok(before.length > 0 && before.length === after.length, `same number of rows decided by 12:30 (${before.length})`);
  ok(before.some((r) => r.day === '2026-03-09'), 'some of them are on the poisoned day itself (same-session VWAP / day high are prefix-only)');
  ok(before.every((r, i) => strip(r) === strip(after[i])), 'every row decided by 12:30 is byte-identical after poisoning everything later');
  const trunc = run(bars1m.filter((b) => b.t < cut));
  const tb = trunc.filter((r) => r.decisionMs <= cut);
  ok(tb.length === before.length && tb.every((r, i) => strip(r) === strip(before[i])), 'and identical to a run that never had the later bars');
  const live = run(bars1m, cut).filter((r) => r.decisionMs <= cut);
  ok(live.length === before.length && live.every((r, i) => strip(r) === strip(before[i])), 'nowMs (live clock) gives the same rows: only closed candles are read');
}

/* ── §9 option context, event file, stats reader, consumer ───────────── */
console.log('\n§9 — option context, events, stats');
{
  const C = C0;
  const prev = '2026-03-09', D = '2026-03-10';
  const T = RE.yearsTo('2026-03-30', Date.parse(`${prev}T15:30:00+05:30`));
  const sig = 0.3, S = 1000;
  const rows = [];
  for (const exp of ['2026-03-30', '2026-04-27']) for (const k of [980, 1000, 1020]) for (const type of ['CE', 'PE']) {
    const Te = RE.yearsTo(exp, Date.parse(`${prev}T15:30:00+05:30`));
    rows.push({ exp, k, type, close: RE.bs(type, S, k, sig, Te), vol: 100, under: S, src: 'spot', lot: 250 });
  }
  let ctx = RE.optionContext(rows, prev, D, C, () => 10);
  ok(ctx.ok && ctx.exp === '2026-03-30' && Math.abs(ctx.sigma - sig) < 1e-4 && ctx.lot === 250, 'evening ATM IV recovered from the bhav close (Black-Scholes inverse), lot from bhav');
  void T;
  ctx = RE.optionContext(rows, prev, D, C, () => 2);
  eq(ctx.exp, '2026-04-27', '≤ include_next_expiry_if_days_left_le trading days left → next expiry');
  ctx = RE.optionContext(rows.map((r) => ({ ...r, vol: 3 })), prev, D, C, () => 10);
  ok(!ctx.ok && /no ATM leg traded/.test(ctx.why), 'ATM legs barely traded → no evening IV (reason given, no guess)');
  ok(!RE.optionContext(rows.map((r) => ({ ...r, src: 'future' })), prev, D, C).ok, 'a future as underlying is refused');
  const ks = RE.strikesFor([980, 1000, 1020], 1004, 'PE');
  ok(ks.ATM === 1000 && ks.OTM1 === 980, 'PE OTM1 = one strike below ATM');
  eq(RE.strikesFor([980, 1000, 1020], 1004, 'CE').OTM1, 1020, 'CE OTM1 = one strike above ATM');

  const bm = path.join(TMP, 'bm.json');
  fs.writeFileSync(bm, JSON.stringify([
    { sym: 'AAA', meetingDate: '2026-03-10', announcedAt: '2026-03-01T10:00:00+05:30', isResults: true },
    { sym: 'BBB', meetingDate: '2026-03-10', announcedAt: '2026-03-10T09:20:00+05:30', isResults: true },
  ]));
  const evd = RE.eventDays(bm);
  ok(evd.get('AAA').get('2026-03-10') === 'results' && !evd.has('BBB'), 'event day only when announced before 09:15 of that day (no look-ahead)');

  const res = path.join(TMP, 'result.json'); const pd = path.join(TMP, 'paper');
  fs.writeFileSync(res, JSON.stringify({ generatedAt: 'x', verdict: { text: 'v' }, families: {}, lookup: { 'AAA|1+9': { n: 12, line: 'Stock Not enough data (n=12) | Option Not enough data (n=12)' }, '*|1+9': { n: 40, line: 'Stock 50% (n=40, 35–65%) | Option 10% (n=40, 4–23%)', avgR: -0.1 } } }));
  const st = RE.getReversalStats({ resultFile: res, paperDir: pd });
  ok(st.ok && st.backtest && st.paper.days === 0 && /Not enough data \(n=0\)/.test(st.paper.line), 'stats: backtest read, no paper outcomes yet → "Not enough data (n=0)"');
  const lf = st.lineFor({ sym: 'AAA', combo: '1+9' });
  ok(lf.src === 'all stocks, same combination' && lf.n === 40, 'row Success %: this stock has n < 30 → falls back to all stocks');
  const none = RE.getReversalStats({ resultFile: path.join(TMP, 'missing.json'), paperDir: pd });
  ok(none.backtest === null && /run node bt-reversal-wf.js/.test(none.backtestWhy), 'no backtest file → says how to make it');
  const OC = require('../option-config.js');
  const km = OC.keyMap();
  ok(km['reversal.trade_min_score'].some((c) => c.consumer === 'reversal-engine' && c.status === 'wired'), 'option-config shows reversal-engine as a wired consumer');
  const src = fs.readFileSync(path.join(ROOT, 'reversal-engine.js'), 'utf8');
  ok(!/placeOrder|\/orders|dhanhq|api\.dhan\.co|fetch\(/.test(src), 'no order code and no network call in reversal-engine.js');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${n} assertions passed`);
