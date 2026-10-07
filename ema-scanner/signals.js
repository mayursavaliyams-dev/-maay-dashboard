'use strict';
/**
 * ema-scanner/signals — EMA 9/21 cross on a CLOSED bar → score → gates → EngineVerdict.
 *
 * WHAT THIS ENGINE MAY SAY (engine-verdict.js, the AI Architecture rule)
 *
 *   It never says BUY or SELL, and it carries no `side` / `signal` / `action` field.
 *   It returns an EngineVerdict whose `score` is signed: +0.72 means "a bullish
 *   setup that earned 72% of the available points", −0.72 the bearish mirror. A
 *   blocked setup is `status: 'abstain'` with the gate named in `abstainReason`.
 *   `reliability` is null: this engine has never been measured out-of-sample, so it
 *   can veto but not steer (weightOf() = 0). The paper book in Step 6 is how it gets
 *   measured.
 *
 *   Beside the verdict it returns a `card` for the page: which option leg the setup
 *   points at (`leg: 'CE' | 'PE'`), its state (ELIGIBLE / WATCH / BLOCKED), every
 *   score component and every gate. That card is a DESCRIPTION of the setup, not an
 *   instruction; Step 4 turns an ELIGIBLE card into a paper-only option pick.
 *
 * WHAT A CROSS IS
 *
 *   At closed bar i: EMA9 was <= EMA21 at i−1 and is > EMA21 at i (UP), or the
 *   mirror (DOWN). Both values must exist (warm series), and on bar i the gap must be
 *   at least `signals.crossMinGapAtr` × ATR14 — two lines that only touch are not a
 *   cross. Nothing reads bar i+1; a bar that is not closed never reaches this file
 *   (candles.closedBars is the only door).
 *
 * SCORE
 *
 *   Eight components, weights from config. A component whose input is missing earns
 *   nothing AND leaves the denominator; `coverage` = weight with data / total weight.
 *   So a missing VWAP neither helps nor hurts, but a setup scored on 40% of its
 *   evidence is blocked by `score.minCoveragePct`. null is never 0.
 *
 * GATES — every one is listed on the card with pass / fail / unknown.
 *
 *   warm · fresh · time window · cross quality · whipsaw · cooldown · per-day cap ·
 *   ADX floor · CHOP ceiling · F&O ban · results/event day · coverage · score.
 *   A gate whose input is unknown reads CLOSED when config says 'block' (ADR-003:
 *   a brake whose state is unknown reads ON).
 */

const EV = require('../engine-verdict');
const { istParts, barEnd } = require('./candles');
const IND = require('./indicators');

const ENGINE = 'ema-scanner';
const ENGINE_VERSION = '0.3.0';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** 'UP' | 'DOWN' | null at closed index i of two EMA series. */
function crossAt(fast, slow, i) {
  if (i < 1) return null;
  const f0 = fast[i - 1], s0 = slow[i - 1], f1 = fast[i], s1 = slow[i];
  if (![f0, s0, f1, s1].every(isNum)) return null;
  if (f0 <= s0 && f1 > s1) return 'UP';
  if (f0 >= s0 && f1 < s1) return 'DOWN';
  return null;
}

/** Bars since the most recent cross of direction `dir` strictly before i (null if none in lookback). */
function barsSinceCross(fast, slow, i, dir, lookback) {
  for (let k = 1; k <= lookback && i - k >= 1; k++) {
    if (crossAt(fast, slow, i - k) === dir) return k;
  }
  return null;
}

/**
 * Score one setup. `dir` 'UP'|'DOWN'. `x` holds the numbers at the signal bar:
 *   close, rsi, adx, plusDI, minusDI, stDir, vwap, relVol, chop       (signal timeframe)
 *   t15 { close, emaFast, emaSlow, emaTrend }                          (15-min, closed at or before the bar)
 *   daily { emaTrend, asOf }  daily EMA50 from sessions BEFORE the signal day, compared
 *                             with the signal bar's close (today's daily bar is not
 *                             closed yet, so using it would be look-ahead)
 */
function scoreSetup(dir, x, cfg) {
  const S = cfg.score, W = S.weights;
  const up = dir === 'UP';
  const comps = [];
  const add = (key, has, pass, value, rule) => comps.push({
    key, weight: W[key], has, pass: has ? pass : null, points: has && pass ? W[key] : 0, value, rule,
  });

  const t = x.t15 || {};
  const hasT = [t.close, t.emaFast, t.emaSlow, t.emaTrend].every(isNum);
  add('trend15', hasT, hasT && (up
    ? t.emaFast > t.emaSlow && t.close > t.emaTrend
    : t.emaFast < t.emaSlow && t.close < t.emaTrend),
  hasT ? { close: t.close, emaFast: t.emaFast, emaSlow: t.emaSlow, emaTrend: t.emaTrend } : null,
  up ? '15m EMA9>EMA21 and close>EMA50' : '15m EMA9<EMA21 and close<EMA50');

  const d = x.daily || {};
  const hasD = isNum(x.close) && isNum(d.emaTrend);
  add('dailyTrend', hasD, hasD && (up ? x.close > d.emaTrend : x.close < d.emaTrend),
    hasD ? { close: x.close, emaTrend: d.emaTrend, asOf: d.asOf || null } : null, up ? 'price>daily EMA50' : 'price<daily EMA50');

  const hasA = [x.adx, x.plusDI, x.minusDI].every(isNum);
  add('adx', hasA, hasA && x.adx >= S.adxMin && (up ? x.plusDI > x.minusDI : x.minusDI > x.plusDI),
    hasA ? { adx: x.adx, plusDI: x.plusDI, minusDI: x.minusDI } : null,
    `ADX>=${S.adxMin} and ${up ? '+DI>-DI' : '-DI>+DI'}`);

  const hasS = x.stDir === 'UP' || x.stDir === 'DOWN';
  add('supertrend', hasS, hasS && x.stDir === dir, hasS ? x.stDir : null, `Supertrend ${dir}`);

  const hasV = isNum(x.vwap) && isNum(x.close);
  add('vwap', hasV, hasV && (up ? x.close > x.vwap : x.close < x.vwap),
    hasV ? { close: x.close, vwap: x.vwap } : null, up ? 'close>VWAP' : 'close<VWAP');

  const band = up ? S.rsiCe : S.rsiPe;
  add('rsi', isNum(x.rsi), isNum(x.rsi) && x.rsi >= band[0] && x.rsi <= band[1], isNum(x.rsi) ? x.rsi : null,
    `RSI in ${band[0]}-${band[1]}`);

  add('relVol', isNum(x.relVol), isNum(x.relVol) && x.relVol >= S.relVolMin, isNum(x.relVol) ? x.relVol : null,
    `volume >= ${S.relVolMin}x avg of previous ${cfg.indicators.volAvgPeriod}`);

  add('chop', isNum(x.chop), isNum(x.chop) && x.chop < S.chopTrendMax, isNum(x.chop) ? x.chop : null,
    `CHOP < ${S.chopTrendMax}`);

  const total = comps.reduce((a, c) => a + c.weight, 0);
  const avail = comps.filter((c) => c.has).reduce((a, c) => a + c.weight, 0);
  const earned = comps.reduce((a, c) => a + c.points, 0);
  return {
    components: comps,
    coveragePct: total > 0 ? (100 * avail) / total : 0,
    score: avail > 0 ? (100 * earned) / avail : null,   // null, not 0, when nothing had data
  };
}

/** One gate row. pass: true | false | null (unknown). */
const gate = (id, pass, note, unknownPolicy = 'block') => ({
  id, pass, note, blocks: pass === false || (pass === null && unknownPolicy === 'block'),
});

/**
 * Evaluate the LAST bar of `bars` (closed bars of one timeframe).
 * Returns null when that bar is not a cross, otherwise { verdict, card }.
 *
 * input = {
 *   symbol, kind: 'equity'|'index', tf, bars, ind (computeAll(bars)),
 *   t15: computeAll result for closed 15-min bars (or null),
 *   daily: { close, emaTrend } | null,
 *   nowMs, state: { lastSignal: {dir, t} | null, todayCount },
 *   ctx: { banned: bool|null, eventToday: bool|null, news: {score, dir}|null,
 *          futOi: {changePct} | null, orb: {...}|null }
 * }
 */
function evaluate(input, cfg) {
  const { symbol, kind = 'equity', tf, bars, ind, nowMs } = input;
  const i = bars.length - 1;
  if (i < 1) return null;
  const S = ind.series;
  const dir = crossAt(S.emaFast, S.emaSlow, i);
  if (!dir) return null;

  const bar = bars[i];
  const endMs = bar.t + tf * 60e3;
  const endMin = istParts(endMs, cfg).minOfDay;
  const day = istParts(bar.t, cfg).day;
  const G = cfg.gates, SG = cfg.signals;
  const x = {
    close: bar.c, rsi: S.rsi[i], adx: S.adx[i], plusDI: S.plusDI[i], minusDI: S.minusDI[i],
    stDir: S.stDir[i], vwap: S.vwap[i], relVol: S.relVol[i], chop: S.chop[i], atr: S.atr[i],
    t15: input.t15 ? { close: input.t15.last.close, ...pick(input.t15.last, ['emaFast', 'emaSlow', 'emaTrend']) } : null,
    daily: input.daily || null,
  };
  const sc = scoreSetup(dir, x, cfg);
  const gap = Math.abs(S.emaFast[i] - S.emaSlow[i]);
  const st = input.state || { lastSignal: null, todayCount: 0 };
  const ctx = input.ctx || {};
  const ageSec = (nowMs - endMs) / 1000;
  const opp = dir === 'UP' ? 'DOWN' : 'UP';
  const oppAgo = barsSinceCross(S.emaFast, S.emaSlow, i, opp, SG.whipsawBars);
  const barsSinceLast = st.lastSignal && st.lastSignal.dir === dir ? Math.round((bar.t - st.lastSignal.t) / (tf * 60e3)) : null;

  const gates = [
    gate('warm', ind.warm, ind.warm ? `${ind.bars} closed bars` : `${ind.bars} of ${cfg.warmup.minBars} bars — indicators hidden`),
    gate('fresh', ageSec <= cfg.stale.candleMaxAgeSec, `bar closed ${Math.round(ageSec)} s ago (max ${cfg.stale.candleMaxAgeSec})`),
    gate('time', endMin >= cfg._derived.firstSignalMin && endMin <= cfg._derived.lastSignalMin,
      `bar closes ${hhmm(endMin)}; window ${G.firstSignalHHMM}-${G.lastSignalHHMM}`),
    gate('crossGap', isNum(x.atr) ? gap >= SG.crossMinGapAtr * x.atr : null,
      isNum(x.atr) ? `|EMA9-EMA21| ${gap.toFixed(2)} vs ${(SG.crossMinGapAtr * x.atr).toFixed(2)} (${SG.crossMinGapAtr} ATR)` : 'ATR missing'),
    gate('whipsaw', oppAgo === null, oppAgo === null ? `no ${opp} cross in last ${SG.whipsawBars} bars` : `${opp} cross ${oppAgo} bars ago`),
    gate('cooldown', barsSinceLast === null || barsSinceLast > SG.cooldownBars,
      barsSinceLast === null ? 'no recent same-direction signal' : `same direction ${barsSinceLast} bars ago (cooldown ${SG.cooldownBars})`),
    gate('dayCap', st.todayCount < SG.maxPerSymbolPerDay, `${st.todayCount} of ${SG.maxPerSymbolPerDay} today`),
    gate('adxFloor', isNum(x.adx) ? x.adx >= G.adxHardMin : null, isNum(x.adx) ? `ADX ${x.adx.toFixed(1)} (min ${G.adxHardMin})` : 'ADX missing'),
    gate('chopCeiling', isNum(x.chop) ? x.chop <= G.chopHardMax : null, isNum(x.chop) ? `CHOP ${x.chop.toFixed(1)} (max ${G.chopHardMax})` : 'CHOP missing'),
    kind === 'index'
      ? gate('foBan', true, 'n/a — index')
      : gate('foBan', ctx.banned === null || ctx.banned === undefined ? null : !ctx.banned,
        ctx.banned == null ? 'ban list UNKNOWN' : ctx.banned ? 'in F&O ban today' : 'not in ban list', G.banListUnknown),
    kind === 'index' || !G.blockEventDay
      ? gate('eventDay', true, kind === 'index' ? 'n/a — index' : 'event-day gate off in config')
      : gate('eventDay', ctx.eventToday === null || ctx.eventToday === undefined ? null : !ctx.eventToday,
        ctx.eventToday == null ? 'results/event calendar UNKNOWN' : ctx.eventToday ? 'results/board meeting today' : 'no event today', G.eventDayUnknown),
    gate('coverage', sc.coveragePct >= cfg.score.minCoveragePct, `${sc.coveragePct.toFixed(0)}% of score weight had data (min ${cfg.score.minCoveragePct}%)`),
  ];
  const blockedBy = gates.filter((g) => g.blocks).map((g) => g.id);
  const scoreOk = sc.score !== null && sc.score >= cfg.score.eligibleMin;
  const state = blockedBy.length ? 'BLOCKED' : scoreOk ? 'ELIGIBLE' : 'WATCH';
  const leg = dir === 'UP' ? 'CE' : 'PE';
  const computedAt = new Date(nowMs).toISOString();

  const assumptions = {
    ema_seed: cfg.indicators.emaSeed,
    fut_oi_unit: cfg.context.futOiUnitVerified ? 'VERIFIED' : 'UNVERIFIED',
    edge: 'NONE_MEASURED — directional option buying PF 0.94 (MASTER_PROMPT §2)',
  };
  const limitations = [
    'Unmeasured engine: reliability null, veto-only until the paper book has an out-of-sample record.',
    'Score is a checklist count, not a probability.',
    kind === 'equity' ? 'Equity history lacks Dhan\'s 15:15-15:30 bars; EMAs can drift slightly from TradingView.' : 'Index has no volume: VWAP and relVol are not scored.',
  ];
  const missingEvidence = sc.components.filter((c) => !c.has).map((c) => ({ input: c.key, reason: 'no data at the signal bar' }));
  const evidence = [
    { fact: 'ema_cross', value: `${cfg.indicators.emaFast}/${cfg.indicators.emaSlow} ${dir} on ${tf}m bar ${hhmm(istParts(bar.t, cfg).minOfDay)}`, source: 'dhan 1-min → built bars' },
    { fact: 'setup_score', value: sc.score, source: 'ema-scanner score' },
    { fact: 'coverage_pct', value: sc.coveragePct, source: 'ema-scanner score' },
  ];

  const verdict = state === 'BLOCKED'
    ? EV.abstain(ENGINE, ENGINE_VERSION, `BLOCKED:${blockedBy.join(',')}`, { limitations, missingEvidence, assumptions, computedAt })
    : EV.build({
      engine: ENGINE, engineVersion: ENGINE_VERSION, status: 'ok',
      score: sc.score === null ? null : ((dir === 'UP' ? 1 : -1) * sc.score) / 100,
      confidence: null, reliability: null, sampleSize: null,
      dataQuality: sc.coveragePct / 100, freshnessMs: Math.max(0, nowMs - endMs),
      evidence, limitations, missingEvidence, assumptions, computedAt,
    });

  const card = {
    symbol, kind, tf, day, barT: bar.t, barEnd: endMs, close: bar.c,
    cross: dir, leg, state, blockedBy,
    score: sc.score, coveragePct: sc.coveragePct, components: sc.components, gates,
    emaFast: S.emaFast[i], emaSlow: S.emaSlow[i],
    /* shown BESIDE the score, never inside it */
    beside: {
      news: ctx.news || null,
      futOi: ctx.futOi ? { ...ctx.futOi, unit: assumptions.fut_oi_unit } : null,
      orb: ctx.orb || null,
    },
    squareOffBy: G.squareOffHHMM,
  };
  return { verdict, card };
}

/**
 * 15-min trend context for a signal bar ending at `endMs`: only 15-min bars that had
 * CLOSED by then. A 15-min bar still forming at 10:05 must not vote on a 10:05 signal.
 */
function trendContext(bars15, endMs, cfg) {
  const upto = bars15.filter((b) => barEnd(b) <= endMs);
  return upto.length ? IND.computeAll(upto, cfg) : null;
}

/** Daily EMA50 from sessions strictly before `day`. null until warmup.dailyBars exist. */
function dailyContext(dailyRows, day, cfg) {
  const prior = (dailyRows || []).filter((r) => r.day < day && isNum(r.close));
  if (prior.length < cfg.warmup.dailyBars) return { emaTrend: null, asOf: prior.length ? prior[prior.length - 1].day : null, bars: prior.length };
  const e = IND.ema(prior.map((r) => r.close), cfg.indicators.emaTrend, cfg.indicators.emaSeed);
  return { emaTrend: e[e.length - 1], asOf: prior[prior.length - 1].day, bars: prior.length };
}

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o ? o[k] : null]));
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Stateful wrapper: call `onBars` every poll with the current CLOSED bars; it returns
 * only results for bars it has not evaluated before (idempotent — polling the same
 * bar twice never produces two alerts). Keeps per symbol+tf: last signal, count today.
 */
class SignalEngine {
  constructor(cfg) {
    this.cfg = cfg;
    this._seen = new Map();     // key → last evaluated bar t
    this._state = new Map();    // key → { lastSignal, day, todayCount }
  }

  onBars(input) {
    const { symbol, tf, bars } = input;
    const key = `${symbol}:${tf}`;
    const last = bars[bars.length - 1];
    if (!last || this._seen.get(key) === last.t) return null;
    this._seen.set(key, last.t);
    const day = istParts(last.t, this.cfg).day;
    let st = this._state.get(key);
    if (!st || st.day !== day) { st = { lastSignal: st ? st.lastSignal : null, day, todayCount: 0 }; this._state.set(key, st); }
    const r = evaluate({ ...input, state: { lastSignal: st.lastSignal, todayCount: st.todayCount } }, this.cfg);
    if (r && r.card.state !== 'BLOCKED') {
      st.lastSignal = { dir: r.card.cross, t: last.t };
      if (r.card.state === 'ELIGIBLE') st.todayCount++;
    }
    return r;
  }

  size() { return this._seen.size; }
}

module.exports = { crossAt, barsSinceCross, scoreSetup, evaluate, trendContext, dailyContext, SignalEngine, ENGINE, ENGINE_VERSION };
