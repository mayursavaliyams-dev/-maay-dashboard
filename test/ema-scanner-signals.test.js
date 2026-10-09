'use strict';
/**
 * ema-scanner (Step 3) — cross detection, score, gates, EngineVerdict.
 * Run: node test/ema-scanner-signals.test.js
 *
 * NEW MODULE: contract tests. Markers:
 *   @test:unit @test:integration @test:regression @test:performance
 *   @test:memory-leak @test:failure @test:rollback
 *
 * The inputs below are written by hand (series arrays, not computed), so each
 * gate and each score component is tested against a number a reader can check.
 * The integration section then runs the real pipeline and checks the property that
 * matters most for a scanner: nothing it said about bar i changes after bar i+1.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log('  ✓ ' + m); };
const eq = (a, b, m) => ok(a === b, `${m} (${a} === ${b})`);

const ROOT = path.join(__dirname, '..');
const CFGMOD = require(path.join(ROOT, 'ema-scanner', 'config.js'));
const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const SIG = require(path.join(ROOT, 'ema-scanner', 'signals.js'));
const EV = require(path.join(ROOT, 'engine-verdict.js'));
const IVOI = require(path.join(ROOT, 'ema-scanner', 'ivoi.js'));

const RAW = JSON.parse(fs.readFileSync(CFGMOD.DEFAULT_FILE, 'utf8'));
const cfg = CFGMOD.validate(RAW);
const variant = (fn) => { const r = JSON.parse(JSON.stringify(RAW)); fn(r); return CFGMOD.validate(r); };
const at = (day, hhmm, sec = 0) => Date.parse(`${day}T${hhmm}:00+05:30`) + sec * 1000;
const DAY = '2026-09-25';
/* fix round 2 (docs/199 X10): a valid IV + OI snapshot as of the 10:30 close, built by the real
   ivoi.snapshot from observations — ATM IV 24 read at 10:14 (known 10:15), ATM CE/PE OI read
   every 20 s, put OI building faster than call OI (supports an UP cross) */
function obsSet({ ceSlope = 100, peSlope = 300, ivNow = 24, iv30 = 23.5 } = {}) {
  const ivObs = [
    { at: at(DAY, '09:16'), knownAt: at(DAY, '09:17'), day: DAY, iv: 23, k: 1400, src: 'test' },
    { at: at(DAY, '09:58'), knownAt: at(DAY, '09:59'), day: DAY, iv: iv30, k: 1400, src: 'test' },
    { at: at(DAY, '10:14'), knownAt: at(DAY, '10:15'), day: DAY, iv: ivNow, k: 1400, src: 'test' },
  ];
  const leg = (id, base, slope) => { const o = []; for (let t = at(DAY, '09:15', 20); t <= at(DAY, '11:00'); t += 20e3) o.push({ t, id, strike: 1400, oi: base + Math.round(slope * (t - at(DAY, '09:15')) / 60e3), day: DAY }); return o; };
  return { ivObs, ceObs: leg('CE1400', 40000, ceSlope), peObs: leg('PE1400', 40000, peSlope), priorCloses: [] };
}
const goodIvoi = (T = at(DAY, '10:30'), o = {}) => IVOI.snapshot(obsSet(o), T, cfg, DAY);

/* A hand-made 5-min input whose LAST bar (10:25-10:30) is a clean UP cross with
   every score component passing. Override pieces per test. */
function mk(over = {}) {
  const N = 6, tf = 5;
  const bars = Array.from({ length: N }, (_, k) => ({ t: at(DAY, '10:00') + k * 5 * 60e3, tf, day: DAY, o: 100, h: 101, l: 99, c: 100.5 + k * 0.1, v: 1000 }));
  const fill = (v) => new Array(N).fill(v);
  /* fix round 1 (docs/199 P1): EMA21 must slope with the cross (new gate slowSlope), so the
     model input's EMA21 rises into the cross instead of being flat */
  const series = {
    emaFast: [99, 99, 99, 99, 99.9, 100.4], emaSlow: [99.5, 99.6, 99.7, 99.8, 99.9, 100],
    emaTrend: fill(98), rsi: fill(60), atr: fill(2), adx: fill(25), plusDI: fill(28), minusDI: fill(15),
    stLine: fill(97), stDir: fill('UP'), chop: fill(45), vwap: fill(99.5), volAvgPrev: fill(500), relVol: fill(2),
  };
  Object.assign(series, over.series || {});
  const ind = { series, warm: over.warm !== undefined ? over.warm : true, bars: over.warm === false ? 120 : 400, last: {} };
  return {
    symbol: 'RELIANCE', kind: 'equity', tf, bars, ind,
    t15: over.t15 !== undefined ? over.t15 : { last: { close: 100.9, emaFast: 100.5, emaSlow: 100.1, emaTrend: 99 } },
    daily: over.daily !== undefined ? over.daily : { emaTrend: 95, asOf: '2026-09-24' },
    nowMs: over.nowMs || at(DAY, '10:30', 6),
    state: over.state,
    ctx: { banned: false, eventToday: false, news: { score: 7, dir: '+' }, ivoi: goodIvoi(), ...(over.ctx || {}) },
  };
}
const gateOf = (r, id) => r.card.gates.find((g) => g.id === id);

console.log('\nema-scanner — Step 3 signals\n');

/* ── cross ─────────────────────────────────────────────────────── @test:unit */
console.log('cross');
eq(SIG.crossAt([1, 2, 3], [2, 2, 2], 2), 'UP', 'fast 2→3 over slow 2 (fast was equal, now above) = UP at the closing bar');
eq(SIG.crossAt([1, 2, 3], [2, 2, 2], 1), null, 'fast 1→2 touching slow 2 is NOT a cross yet');
eq(SIG.crossAt([3, 2, 1], [2, 2, 2], 2), 'DOWN', 'mirror = DOWN');
eq(SIG.crossAt([null, 2, 3], [2, 2, 2], 1), null, 'a missing value on either bar is no cross, not a guess');
eq(SIG.crossAt([1, 3], [2, 2], 0), null, 'bar 0 has no previous bar');
eq(SIG.crossAt([500, 500], [500, 499.99999999999994], 1), null, 'EMA9 == EMA21 within float noise (1 ulp) is EQUAL, not a cross (docs/199 X2)');
eq(SIG.crossAt([500, 500.1], [500, 499.99999999999994], 1), 'UP', '…and a real move above it is the cross');
eq(SIG.barsSinceCross([3, 1, 1, 1, 3], [2, 2, 2, 2, 2], 4, 'DOWN', 6), 3, 'the DOWN cross at bar 1 is 3 bars before bar 4');

/* ── score ─────────────────────────────────────────────────────── @test:unit */
console.log('\nscore');
{
  const r = SIG.evaluate(mk(), cfg);
  ok(r.card.score === 100 && r.card.coveragePct === 100, 'every component passes → score 100, coverage 100');
  eq(r.card.state, 'ELIGIBLE', '→ ELIGIBLE');
  eq(r.card.leg, 'CE', 'an UP cross points at the CE leg');

  const nv = SIG.evaluate(mk({ series: { vwap: new Array(6).fill(null) } }), cfg);
  ok(nv.card.score === 100 && nv.card.coveragePct === 85,
    'VWAP missing: score stays 100 of the 85 weight that had data; coverage 85% — missing neither helps nor hurts');
  ok(nv.card.components.find((c) => c.key === 'vwap').pass === null, 'the missing component is pass:null, not false');

  const weak = SIG.evaluate(mk({ series: { rsi: new Array(6).fill(80), relVol: new Array(6).fill(1), stDir: new Array(6).fill('DOWN') } }), cfg);
  eq(weak.card.score, 65, 'RSI 80 (out of 50-70), relVol 1 (<1.5), Supertrend DOWN → 100-10-10-15 = 65');
  const weaker = SIG.evaluate(mk({ series: { rsi: new Array(6).fill(80), relVol: new Array(6).fill(1), stDir: new Array(6).fill('DOWN'), chop: new Array(6).fill(55), vwap: new Array(6).fill(101) } }), cfg);
  ok(weaker.card.score === 50 && weaker.card.state === 'WATCH', 'close below VWAP too → 50 < 60 → WATCH (reported, not eligible)');

  const none = SIG.scoreSetup('UP', {}, cfg);
  ok(none.score === null && none.coveragePct === 0, 'no data at all → score null (not 0), coverage 0');
  const daily = SIG.scoreSetup('UP', { close: 100, daily: { emaTrend: 101 } }, cfg);
  ok(daily.components.find((c) => c.key === 'dailyTrend').pass === false, 'price 100 under daily EMA50 101 fails the daily trend for CE');
}

/* ── mirror ─────────────────────────────────────────────────────── @test:unit */
{
  const f = (a) => a.map((v) => (typeof v === 'number' ? 200 - v : v));
  const m = mk();
  const s = m.ind.series;
  const down = mk({
    series: { emaFast: f(s.emaFast), emaSlow: f(s.emaSlow), emaTrend: new Array(6).fill(102), rsi: new Array(6).fill(40),
      plusDI: new Array(6).fill(15), minusDI: new Array(6).fill(28), stDir: new Array(6).fill('DOWN'), vwap: new Array(6).fill(100.5) },
    t15: { last: { close: 99, emaFast: 99.5, emaSlow: 99.9, emaTrend: 101 } }, daily: { emaTrend: 105 },
  });
  down.bars = down.bars.map((b) => ({ ...b, c: 99.9 }));
  const r = SIG.evaluate(down, cfg);
  ok(r.card.cross === 'DOWN' && r.card.leg === 'PE' && r.card.score === 100 && r.verdict.score === -1,
    'the bearish mirror: DOWN, PE leg, score 100, verdict score −1');
}

/* ── gates ─────────────────────────────────────────────────────── @test:unit */
console.log('\ngates');
{
  const early = mk(); early.bars = early.bars.map((b) => ({ ...b, t: b.t - 75 * 60e3 })); early.nowMs = at(DAY, '09:15', 6);
  const r = SIG.evaluate(early, cfg);
  ok(r.card.state === 'BLOCKED' && r.card.blockedBy.includes('time'), 'a cross on the bar closing 09:15 is blocked by the 09:30 start');

  /* fix round 1 (docs/199 P1): "fresh" is now §9's "cross within the last 3 closed candles"
     (was: closed ≤ 90 s ago). 5 minutes later is 1 closed bar after → still valid; at 10:45:06
     three 5m bars have closed after the 10:30 cross bar → STALE DATA */
  const later1 = SIG.evaluate(mk({ nowMs: at(DAY, '10:35', 6) }), cfg);
  ok(!later1.card.blockedBy.includes('fresh') && later1.card.barsSinceCross === 1, 'decided one closed bar after the cross bar → barsSinceCross 1, still inside the 3-candle window');
  const stale = SIG.evaluate(mk({ nowMs: at(DAY, '10:45', 6) }), cfg);
  ok(stale.card.blockedBy.includes('fresh') && stale.card.waitReasons.includes('STALE DATA') && stale.card.barsSinceCross === 3, 'decided three closed bars after the cross bar → STALE DATA, blocked');
  const flat = SIG.evaluate(mk({ series: { emaSlow: new Array(6).fill(100) } }), cfg);
  ok(flat.card.blockedBy.includes('slowSlope'), 'EMA21 flat at the cross → slowSlope gate blocks (§9: EMA21 slope must agree)');
  const against15 = SIG.evaluate(mk({ t15: { last: { close: 99, emaFast: 99.5, emaSlow: 100.1, emaTrend: 101 } } }), cfg);
  ok(against15.card.blockedBy.includes('trend15'), '15m EMA9 < EMA21 against an UP cross → trend15 gate blocks (§9: a gate, not only a score part)');
  const no15 = SIG.evaluate(mk({ t15: null }), cfg);
  ok(no15.card.blockedBy.includes('trend15') && no15.card.waitReasons.includes('15M NOT CLOSED'), 'no closed 15m candle → WAIT "15M NOT CLOSED"');
  const zeroAtr = SIG.evaluate(mk({ series: { atr: new Array(6).fill(0) } }), cfg);
  ok(zeroAtr.card.blockedBy.includes('crossGap'), 'ATR 0 (flat, stale quotes) → crossGap blocks: no cross can be judged');

  const cold = SIG.evaluate(mk({ warm: false }), cfg);
  ok(cold.card.blockedBy.includes('warm'), 'fewer than 200 bars → blocked by warmup');

  const touch = SIG.evaluate(mk({ series: { emaFast: [99, 99, 99, 99, 99.9, 100.05] } }), cfg);
  ok(touch.card.blockedBy.includes('crossGap'), 'gap 0.05 is under 0.10 × ATR 2 = 0.20 (§9, fix round 1) → the lines only touched, blocked');

  const whip = SIG.evaluate(mk({ series: { emaFast: [101, 99, 99, 99, 99.9, 100.4] } }), cfg);
  ok(whip.card.blockedBy.includes('whipsaw') && /DOWN cross 4 bars ago/.test(gateOf(whip, 'whipsaw').note),
    'a DOWN cross 4 bars earlier (inside 6) → whipsaw, blocked');

  const ban = SIG.evaluate(mk({ ctx: { banned: true } }), cfg);
  ok(ban.card.blockedBy.includes('foBan'), 'stock in the F&O ban list → blocked');
  const banUnknown = SIG.evaluate(mk({ ctx: { banned: null } }), cfg);
  ok(banUnknown.card.blockedBy.includes('foBan') && gateOf(banUnknown, 'foBan').pass === null,
    'ban list UNKNOWN → pass:null and BLOCKED (unknown brake reads ON)');
  const warnCfg = variant((r) => { r.gates.banListUnknown = 'warn'; });
  const banWarn = SIG.evaluate(mk({ ctx: { banned: null } }), warnCfg);
  ok(!banWarn.card.blockedBy.includes('foBan') && gateOf(banWarn, 'foBan').pass === null, '…with banListUnknown=warn it passes but stays marked UNKNOWN');

  const ev = SIG.evaluate(mk({ ctx: { eventToday: true } }), cfg);
  ok(ev.card.blockedBy.includes('eventDay'), 'results day → blocked');

  const idx = mk({ ctx: { banned: null, eventToday: null } }); idx.kind = 'index'; idx.symbol = 'NIFTY';
  const ri = SIG.evaluate(idx, cfg);
  ok(ri.card.state === 'ELIGIBLE' && /n\/a/.test(gateOf(ri, 'foBan').note), 'an index has no ban list or results day → those gates are n/a, not unknown');

  const lowAdx = SIG.evaluate(mk({ series: { adx: new Array(6).fill(12) } }), cfg);
  ok(lowAdx.card.blockedBy.includes('adxFloor'), 'ADX 12 under the hard floor 15 → blocked');
  const choppy = SIG.evaluate(mk({ series: { chop: new Array(6).fill(70) } }), cfg);
  ok(choppy.card.blockedBy.includes('chopCeiling'), 'CHOP 70 above 61.8 → blocked');

  const thin = SIG.evaluate(mk({ t15: null, daily: null, series: { vwap: new Array(6).fill(null) } }), cfg);
  ok(thin.card.coveragePct === 55 && thin.card.blockedBy.includes('coverage'), 'no 15m, no daily, no VWAP → 55% coverage < 70% → blocked');

  const capped = SIG.evaluate(mk({ state: { lastSignal: null, todayCount: 4 } }), cfg);
  ok(capped.card.blockedBy.includes('dayCap'), 'the 5th eligible signal of the day on one symbol+tf is blocked');
}

/* ── IV + OI, point-in-time (fix round 2, docs/199 X10) ─────────── @test:unit */
console.log('\nIV + OI — point-in-time inputs');
{
  const T = at(DAY, '10:30');
  const g = goodIvoi();
  ok(g.iv && g.iv.now === 24 && g.iv.at === at(DAY, '10:14') && g.iv.knownAt <= T, 'IV now = the newest observation KNOWN by the 10:30 close (24, read 10:14, known 10:15)');
  ok(g.iv.ago && g.iv.ago.v === 23.5 && g.iv.chgAgo === 0.5 && g.iv.open.v === 23 && g.iv.chgOpen === 1, 'IV 30 min ago (09:58 → 23.5, +0.5) and vs the session open (23, +1) are stored with their times');
  ok(g.oi && g.oi.ce.at <= T && g.oi.pe.at <= T && g.oi.ce.prevAt <= T - 15 * 60e3 && g.oi.ce.at - g.oi.ce.prevAt >= 15 * 60e3, 'OI now ≤ close and OI 15 min ago ≤ close − 15 min, same contract');
  ok(g.oi.ce.delta === 1500 && g.oi.pe.delta === 4500 && g.oi.tiltPct < 0, `Δ15m CE +1500, PE +4500 → put OI built faster (tilt ${g.oi.tiltPct}%)`);
  const r = SIG.evaluate(mk(), cfg);
  ok(r.card.ivAt === at(DAY, '10:14') && r.card.ivKnownAt === at(DAY, '10:15') && r.card.oiAt <= T && r.card.oiPrevAt <= T - 15 * 60e3 && r.card.ivoi.asOf === T,
    'the card stores ivAt, ivKnownAt, oiAt, oiPrevAt and the whole snapshot (asOf = the close) — a replay can verify each was known by the close');
  ok(gateOf(r, 'oi').pass === true && gateOf(r, 'iv').pass === true && r.card.state === 'ELIGIBLE', 'supporting OI and normal IV → both gates pass');

  /* poison: change everything AFTER the close — the snapshot at the close is identical */
  const P = obsSet();
  P.ivObs.push({ at: at(DAY, '10:29', 30), knownAt: at(DAY, '10:30', 30), day: DAY, iv: 77, k: 1400 }, { at: at(DAY, '10:31'), knownAt: at(DAY, '10:32'), day: DAY, iv: 99, k: 1400 });
  for (const o of P.ceObs) if (o.t > T) o.oi = 9e6;
  for (const o of P.peObs) if (o.t > T) o.oi = 1;
  ok(JSON.stringify(IVOI.snapshot(P, T, cfg, DAY)) === JSON.stringify(g), 'future IV / OI poisoned (incl. an IV read 10:29:30 but known only 10:30:30) → the 10:30 snapshot is byte-identical');
  const Tr = obsSet(); Tr.ivObs = Tr.ivObs.filter((o) => o.knownAt <= T); Tr.ceObs = Tr.ceObs.filter((o) => o.t <= T); Tr.peObs = Tr.peObs.filter((o) => o.t <= T);
  ok(JSON.stringify(IVOI.snapshot(Tr, T, cfg, DAY)) === JSON.stringify(g), 'truncated at the close → identical');

  /* missing → WAIT with the reason, never a fill */
  const noIv = SIG.evaluate(mk({ ctx: { ivoi: IVOI.snapshot({ ...obsSet(), ivObs: [] }, T, cfg, DAY) } }), cfg);
  ok(noIv.card.state === 'BLOCKED' && noIv.card.waitReasons.includes('IV DATA MISSING') && gateOf(noIv, 'iv').pass === null, 'no IV observation → WAIT "IV DATA MISSING"');
  const oldIv = IVOI.snapshot(obsSet(), at(DAY, '11:00'), cfg, DAY);
  ok(oldIv.ivMissing && /min old/.test(oldIv.ivMissing), `IV read 10:14 is 46 min old at 11:00 (max ${cfg.ivoi.iv.maxAgeMin}) → missing: ${oldIv.ivMissing}`);
  const gapOi = obsSet(); gapOi.ceObs = gapOi.ceObs.filter((o) => o.t < at(DAY, '10:05') || o.t > at(DAY, '10:20'));
  const noOi = SIG.evaluate(mk({ ctx: { ivoi: IVOI.snapshot(gapOi, T, cfg, DAY) } }), cfg);
  ok(noOi.card.waitReasons.includes('OI DATA MISSING') && /CE/.test(gateOf(noOi, 'oi').note), 'no CE OI observation near 10:15 (15 min before the close) → WAIT "OI DATA MISSING" — not interpolated');
  const staleOi = obsSet(); staleOi.peObs = staleOi.peObs.filter((o) => o.t < at(DAY, '10:25'));
  ok(/s old/.test(IVOI.snapshot(staleOi, T, cfg, DAY).oiMissing || ''), `newest PE OI 5 min old (max ${cfg.ivoi.oi.maxAgeSec} s) → OI DATA MISSING`);
  const swapped = obsSet(); for (const o of swapped.ceObs) if (o.t > at(DAY, '10:20')) o.id = 'CE1420';
  ok(/contract CE1420/.test(IVOI.snapshot(swapped, T, cfg, DAY).oiMissing || ''), 'the ATM contract changed inside the window → no Δ across two contracts → OI DATA MISSING');
  const none = SIG.evaluate(mk({ ctx: { ivoi: null } }), cfg);
  ok(none.card.waitReasons.includes('IV DATA MISSING') && none.card.waitReasons.includes('OI DATA MISSING') && none.card.ivoi && none.card.ivAt === null, 'no IV/OI source at all → both WAIT reasons, the card says so');

  /* the rules (config ivoi, owner may tune) */
  const callWriting = SIG.evaluate(mk({ ctx: { ivoi: goodIvoi(T, { ceSlope: 900, peSlope: 100 }) } }), cfg);
  ok(gateOf(callWriting, 'oi').pass === false && callWriting.card.blockedBy.includes('oi') && !callWriting.card.waitReasons.includes('OI DATA MISSING'),
    `ATM call OI building much faster than put OI against an UP cross (tilt > +${cfg.ivoi.oi.contradictPct}%) → oi gate blocks (a rule, not a WAIT)`);
  const down = mk({ ctx: { ivoi: goodIvoi(T, { ceSlope: 900, peSlope: 100 }) } });
  const ss = down.ind.series; ss.emaFast = ss.emaFast.map((v) => 200 - v); ss.emaSlow = ss.emaSlow.map((v) => 200 - v);
  const dr = SIG.evaluate(down, cfg);
  ok(dr.card.cross === 'DOWN' && gateOf(dr, 'oi').pass === true, '…the same OI does not contradict a DOWN cross');
  const hot = SIG.evaluate(mk({ ctx: { ivoi: goodIvoi(T, { ivNow: 85, iv30: 84 }) } }), cfg);
  ok(gateOf(hot, 'iv').pass === false && /IV EXTREME/.test(gateOf(hot, 'iv').note), `ATM IV 85 ≥ ${cfg.ivoi.iv.absMax} → IV EXTREME, blocked`);
  const spike = SIG.evaluate(mk({ ctx: { ivoi: goodIvoi(T, { ivNow: 36, iv30: 24 }) } }), cfg);
  ok(gateOf(spike, 'iv').pass === false && /pts in 30 min/.test(gateOf(spike, 'iv').note), `IV +12 pts in 30 min ≥ ${cfg.ivoi.iv.spikeMaxPts} → blocked`);
  const hist = obsSet(); hist.priorCloses = Array.from({ length: 25 }, (_, k) => ({ day: '2026-08-' + String(k + 1).padStart(2, '0'), iv: 10 + k * 0.5 }));
  const pc = IVOI.snapshot(hist, T, cfg, DAY);
  ok(pc.iv.percentile === 100 && pc.iv.pctDays === 25 && pc.iv.avg === 20.5 && pc.iv.avgDays === 7, 'percentile from 25 PRIOR sessions only (IV 24 above all → 100), 7-session mean 20.5');
  ok(gateOf(SIG.evaluate(mk({ ctx: { ivoi: pc } }), cfg), 'iv').pass === false, `percentile ≥ ${cfg.ivoi.iv.percentileMax} → blocked`);
  const fewDays = obsSet(); fewDays.priorCloses = hist.priorCloses.slice(0, 5);
  ok(IVOI.snapshot(fewDays, T, cfg, DAY).iv.percentile === null, `fewer than ${cfg.ivoi.iv.percentileMinDays} prior sessions → percentile null (stated on the card), not a guess`);
  const todayIn = obsSet(); todayIn.priorCloses = hist.priorCloses.concat([{ day: DAY, iv: 1 }, { day: '2026-09-26', iv: 1 }]);
  ok(IVOI.snapshot(todayIn, T, cfg, DAY).iv.pctDays === 25, 'closes of the decision day or later are never in the percentile');
  const off = variant((x) => { x.ivoi.enabled = false; });
  const ro = SIG.evaluate(mk({ ctx: { ivoi: null } }), off);
  ok(ro.card.state === 'ELIGIBLE' && /n\/a/.test(gateOf(ro, 'oi').note), 'ivoi.enabled false → both gates n/a (the pre-round-2 behaviour)');
}

/* ── EngineVerdict contract ─────────────────────────── @test:regression */
console.log('\nEngineVerdict — no engine emits BUY/SELL');
{
  const r = SIG.evaluate(mk(), cfg);
  const v = r.verdict;
  ok(v.status === 'ok' && v.score === 1 && v.reliability === null && v.confidence === null,
    'ok verdict: score +1 (100% bullish checklist), reliability null, confidence null');
  eq(EV.weightOf(v), 0, 'weight 0 → veto-only: this engine cannot steer a decision until measured');
  ok(EV.FORBIDDEN_DECISION_KEYS.every((k) => !(k in v)), 'the verdict carries no decision/signal/side/action/order key');
  ok(!/\b(BUY|SELL|BUY_CE|BUY_PE|LONG|SHORT)\b/.test(JSON.stringify(v)), 'and no BUY/SELL verb anywhere inside it');
  ok(!('side' in r.card) && !('signal' in r.card) && !('action' in r.card), 'the card says leg CE/PE and state, never side/signal/action');
  ok(v.limitations.some((l) => /veto-only/.test(l)) && /PF 0\.94/.test(v.assumptions.edge), 'it states that it is unmeasured and that no edge is measured');

  const b = SIG.evaluate(mk({ ctx: { banned: true } }), cfg).verdict;
  ok(b.status === 'abstain' && b.score === null && /BLOCKED:foBan/.test(b.abstainReason), 'blocked → abstain, score null (never 0), reason names the gate');
  const w = SIG.evaluate(mk({ series: { rsi: new Array(6).fill(80), relVol: new Array(6).fill(1), stDir: new Array(6).fill('DOWN'), chop: new Array(6).fill(55), vwap: new Array(6).fill(101) } }), cfg);
  ok(w.verdict.status === 'ok' && w.verdict.score === 0.5 && w.card.state === 'WATCH', 'WATCH is still an honest ok verdict (+0.5); the state, not the verdict, says it is below the bar');
  ok(r.card.beside.news.score === 7 && r.card.components.every((c) => c.key !== 'news'), 'news is shown BESIDE the score, never inside it');
}

/* ── failure ───────────────────────────────────────────────────── @test:failure */
console.log('\nfailure');
{
  const noCross = mk({ series: { emaFast: new Array(6).fill(101) } });
  eq(SIG.evaluate(noCross, cfg), null, 'no cross on the last bar → null (nothing emitted)');
  const one = mk(); one.bars = one.bars.slice(0, 1);
  eq(SIG.evaluate(one, cfg), null, 'a single bar cannot cross');
  const holes = mk({ series: { adx: new Array(6).fill(null), atr: new Array(6).fill(null), chop: new Array(6).fill(null) } });
  const r = SIG.evaluate(holes, cfg);
  ok(r && r.card.state === 'BLOCKED' && ['adxFloor', 'chopCeiling', 'crossGap'].every((g) => r.card.blockedBy.includes(g)),
    'ADX, ATR and CHOP missing → no throw; the gates that need them read unknown and block');
}
{
  let msg = '';
  try { variant((x) => { x.score.weights.news = 10; }); } catch (e) { msg = e.message; }
  ok(/score\.weights/.test(msg), 'a weight for a component the code does not know (news) is refused — news stays beside');
}

/* ── context helpers: no look-ahead ─────────────────────── @test:regression */
console.log('\ncontext — no look-ahead');
{
  const rows = [];
  for (let t = at(DAY, '09:15'); t < at(DAY, '11:00'); t += 60e3) rows.push({ ts: t, open: 100, high: 101, low: 99, close: 100 + (t % 7) / 10, volume: 10 });
  const b15 = C.aggregate(C.fromDhanRows(rows).bars, 15, cfg);
  const ctx = SIG.trendContext(b15, at(DAY, '10:05'), cfg);
  eq(ctx.bars, 3, 'at 10:05 only the 09:15, 09:30, 09:45 fifteen-minute bars have closed — the 10:00 bar is not used');
  const daily = Array.from({ length: 205 }, (_, k) => ({ day: `2026-${String(1 + Math.floor(k / 28)).padStart(2, '0')}-${String(1 + (k % 28)).padStart(2, '0')}`, close: 100 + k }));
  daily.push({ day: DAY, close: 9999 });
  const d = SIG.dailyContext(daily, DAY, cfg);
  ok(d.asOf < DAY && d.bars === 205 && d.emaTrend < 400, 'daily EMA50 uses sessions before the signal day — today\'s unfinished 9999 is not in it');
  eq(SIG.dailyContext(daily.slice(0, 50), DAY, cfg).emaTrend, null, 'fewer than warmup.dailyBars sessions → null');
}

/* ── SignalEngine: idempotent, cooldown ───────────────────── @test:unit */
console.log('\nSignalEngine');
{
  const E = new SIG.SignalEngine(cfg);
  const a = E.onBars(mk());
  ok(a && a.card.state === 'ELIGIBLE', 'first poll of the cross bar → one ELIGIBLE result');
  eq(E.onBars(mk()), null, 'polling the same closed bar again → nothing (no duplicate alert)');
  /* same-direction cross 2 bars later → cooldown */
  const later = mk({ series: { emaFast: [99, 99, 99, 99, 99.9, 100.4].concat([99.5, 100.6]), emaSlow: new Array(8).fill(100),
    emaTrend: new Array(8).fill(98), rsi: new Array(8).fill(60), atr: new Array(8).fill(2), adx: new Array(8).fill(25),
    plusDI: new Array(8).fill(28), minusDI: new Array(8).fill(15), stDir: new Array(8).fill('UP'), chop: new Array(8).fill(45),
    vwap: new Array(8).fill(99.5), relVol: new Array(8).fill(2) }, nowMs: at(DAY, '10:40', 6) });
  later.bars = Array.from({ length: 8 }, (_, k) => ({ t: at(DAY, '10:00') + k * 5 * 60e3, tf: 5, day: DAY, o: 100, h: 101, l: 99, c: 100.8, v: 1000 }));
  const c = E.onBars(later);
  ok(c && c.card.blockedBy.includes('cooldown') && c.card.blockedBy.includes('whipsaw'),
    'UP again 2 bars after the last UP (with a DOWN between) → cooldown and whipsaw both block');
}

/* ── integration: real pipeline, nothing changes after the fact ── @test:integration */
console.log('\nintegration — real bars, replay');
const days = ['2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25'];
const rows = [];
{
  let s = 42, p = 1000;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (const d of days) {
    let drift = 0;
    for (let t = at(d, '09:15'); t < at(d, '15:15'); t += 60e3) {
      if ((t / 60e3) % 45 === 0) drift = (rnd() - 0.5) * 1.2;       // regimes, so crosses exist
      const o = p, c = Math.round((p + drift + (rnd() - 0.5) * 1.5) * 100) / 100;
      rows.push({ ts: t, open: o, high: Math.max(o, c) + rnd() * 0.6, low: Math.min(o, c) - rnd() * 0.6, close: c, volume: 500 + Math.floor(rnd() * 3000) });
      p = c;
    }
  }
}
const m1 = C.fromDhanRows(rows).bars;
const b5 = C.aggregate(m1, 5, cfg);
const b15all = C.aggregate(m1, 15, cfg);
let results = [];
{
  /* the synthetic bars have no IV / OI observations; with ivoi on every cross would be BLOCKED
     (IV/OI DATA MISSING — tested above), which would empty the time-window check below */
  const E = new SIG.SignalEngine(variant((x) => { x.ivoi.enabled = false; }));
  const t0 = Date.now();
  for (let i = 1; i < b5.length; i++) {
    const bars = b5.slice(0, i + 1);
    const nowMs = C.barEnd(bars[i]) + cfg.candles.finalizeLagSec * 1000;
    const ind = I.computeAll(bars, cfg);
    const r = E.onBars({ symbol: 'SYN', kind: 'equity', tf: 5, bars, ind, t15: SIG.trendContext(b15all, C.barEnd(bars[i]), cfg),
      daily: { emaTrend: 1000, asOf: '2026-09-11' }, nowMs, ctx: { banned: false, eventToday: false } });
    if (r) results.push(r);
  }
  const ms = Date.now() - t0;
  ok(results.length > 5, `the synthetic 10 days produce ${results.length} crosses (states: ${['ELIGIBLE', 'WATCH', 'BLOCKED'].map((s) => s + ' ' + results.filter((r) => r.card.state === s).length).join(', ')})`);
  const full = I.computeAll(b5, cfg).series;
  const repaint = results.filter((r) => {
    const i = b5.findIndex((b) => b.t === r.card.barT);
    return SIG.crossAt(full.emaFast, full.emaSlow, i) !== r.card.cross;
  });
  ok(repaint.length === 0, 'every cross reported at bar i is still a cross at bar i in the full 10-day series — no repaint');
  const allCrosses = b5.map((_, i) => SIG.crossAt(full.emaFast, full.emaSlow, i)).filter(Boolean).length;
  eq(results.length, allCrosses, 'and every cross in the full series was reported exactly once — none missed, none doubled');
  ok(results.every((r) => Date.parse(r.verdict.computedAt) >= r.card.barEnd), 'no result is computed before its bar closed');
  ok(results.filter((r) => r.card.state !== 'BLOCKED').every((r) => {
    const end = C.istParts(r.card.barEnd, cfg).minOfDay; return end >= cfg._derived.firstSignalMin && end <= cfg._derived.lastSignalMin;
  }), 'every non-blocked result closes inside 09:30-14:45');

  /* @test:performance — generous, order-of-magnitude */
  ok(ms < 60000, `replaying ${b5.length} bars bar-by-bar with full recompute took ${ms} ms (bound 60 s)`);
}
{
  const E = new SIG.SignalEngine(cfg);
  const ind = I.computeAll(b5, cfg);
  const t15 = SIG.trendContext(b15all, C.barEnd(b5[b5.length - 1]), cfg);
  const t0 = Date.now();
  for (let s = 0; s < 210; s++) for (const tf of [3, 5, 15]) E.onBars({ symbol: 'S' + s, tf, bars: b5, ind, t15, daily: null, nowMs: C.barEnd(b5[b5.length - 1]) + 6000, ctx: {} });
  const ms = Date.now() - t0;
  ok(ms < 5000, `one poll for 210 symbols × 3 timeframes (indicators precomputed) in ${ms} ms (bound 5 s)`);

  /* @test:memory-leak */
  for (let k = 0; k < 50; k++) for (let s = 0; s < 210; s++) E.onBars({ symbol: 'S' + s, tf: 5, bars: b5.slice(0, b5.length - (k % 5)), ind, t15, daily: null, nowMs: 0, ctx: {} });
  eq(E.size(), 630, 'after 50 more polls the engine still holds one entry per symbol×timeframe (630) — nothing accumulates per poll');
}

/* ── rollback ──────────────────────────────────────────────── @test:rollback */
console.log('\nrollback');
{
  let msg = '';
  try { const r = JSON.parse(JSON.stringify(RAW)); delete r.signals; delete r.score; delete r.gates; CFGMOD.validate(r); } catch (e) { msg = e.message; }
  ok(/signals\.crossMinGapAtr: missing/.test(msg) && /gates\.firstSignalHHMM: missing/.test(msg),
    'rolling the config back to Step 2 stops the engine with every missing Step-3 key named — it cannot run on silent defaults');
  const step2 = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
  ok(typeof step2.computeAll === 'function' && !fs.readFileSync(path.join(ROOT, 'ema-scanner', 'indicators.js'), 'utf8').includes('signals'),
    'Step 2 modules do not depend on signals.js — deleting it leaves candles/indicators/verify working');
}

console.log(`\n${n} assertions passed`);
