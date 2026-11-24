'use strict';
/** One-direction stock/index movement, v1: descriptive, unmeasured, read-only.
 * Uses the mounted scanner's existing FINAL three-minute bars. No API, timer,
 * orders, subscriptions or persistence. A fresh EMA cross is not required.
 */
const IND = require('./ema-scanner/indicators');
const SESSION = require('./ema-scanner/session');
const MIN = 60000, TF = 3 * MIN, IST = 330 * MIN;
const finite = x => typeof x === 'number' && Number.isFinite(x);
const time = x => Number.isSafeInteger(x) && x >= 0 && x <= 8640000000000000 - IST;
const dayOf = t => new Date(t + IST).toISOString().slice(0, 10);
const at = (day, clock) => Date.parse(`${day}T${clock}:00+05:30`);
const SUPPORTED_INDICES = Object.freeze(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']);
const INDEX = new Set([...SUPPORTED_INDICES, 'NIFTYNXT50', 'BANKEX']);
const THRESHOLDS = Object.freeze({
  evidence: 'UNMEASURED_V1', tfMin: 3, closeGraceMs: 5000, steps: 6,
  efficiencyMin: 0.65, directionalFractionMin: 5 / 6, structureFractionMin: 4 / 6,
  emaFast: 9, emaSlow: 21, emaSlopeBars: 3, vwapAlignedBars: 3, atrPeriod: 14,
  minMoveAtr: 0.5, maxPullbackPct: 35, maxExtensionAtr: 2, maxSessionMovePct: 4,
  warmupMinBars: 200, relativeVolumePeriod: 20,
});
const blankMetrics = () => ({ movePct: null, ema9: null, ema21: null, vwap: null,
  efficiency: null, directionalFraction: null, structureFraction: null,
  pullbackPct: null, extensionAtr: null, relativeVolume: null });

// Separate read-only study: never changes one-side-v1 or an order decision.
function supertrendEma(bars, seed) {
  const closes = bars.map(b => b.c), st = IND.supertrend(bars, 10, 2);
  const fast = IND.ema(closes, 9, seed), slow = IND.ema(closes, 21, seed), atr = IND.atr(bars, 10);
  function snapshot(i) {
    const b = bars[i], direction = st.dir[i], sign = direction === 'UP' ? 1 : -1;
    const opening = bars.find(x => x.day === b.day).o;
    const checks = {
      supertrend: sign * (b.c - st.line[i]) > 0,
      emaOrder: sign * (fast[i] - slow[i]) > 0,
      closeBeyondEma9: sign * (b.c - fast[i]) > 0,
      emaSlopes: sign * (fast[i] - fast[i - 3]) > 0 && sign * (slow[i] - slow[i - 3]) > 0,
      noChase: Math.abs(b.c - fast[i]) <= 2 * atr[i] && Math.abs((b.c / opening - 1) * 100) <= 4,
    };
    const ready = ['UP', 'DOWN'].includes(direction) && [st.line[i], fast[i], slow[i], fast[i - 3], slow[i - 3], atr[i]].every(finite) && atr[i] > 0;
    return { ready, direction, checks, aligned: ready && Object.values(checks).every(Boolean) };
  }
  const i = bars.length - 1, cur = snapshot(i), prev = snapshot(i - 1);
  const fresh = cur.aligned && bars[i].day === bars[i - 1].day && prev.ready && (!prev.aligned || prev.direction !== cur.direction);
  const status = fresh ? 'SIGNAL' : cur.aligned ? 'ALIGNED' : 'WAIT';
  return { version: 'supertrend-ema-v1', evidence: 'UNMEASURED_V1', length: 10, factor: 2, emaFast: 9, emaSlow: 21,
    status, direction: cur.aligned ? cur.direction : null,
    studySide: fresh ? (cur.direction === 'UP' ? 'CALL' : 'PUT') : 'WAIT',
    signalId: fresh ? `${bars[i].day}:${bars[i].t}:${cur.direction}` : null,
    score: cur.ready ? Math.max(1, Object.values(cur.checks).filter(Boolean).length * 2) : null,
    checks: cur.checks, line: st.line[i], atr: atr[i], ema9: fast[i], ema21: slow[i], close: bars[i].c,
    cancelLevel: cur.aligned ? (cur.direction === 'UP' ? Math.max(st.line[i], fast[i]) : Math.min(st.line[i], fast[i])) : null,
    reasonGu: !cur.ready ? 'ડેટા મળ્યો નથી' : fresh ? 'પૂર્ણ candle પર બંનેની નવી પુષ્ટિ મળી.' : cur.aligned ? 'Trend પહેલેથી ચાલુ છે; આ candle પર નવો signal નથી.' : !cur.checks.noChase ? 'ભાવ EMA9થી 2 ATR અથવા session openથી 4%થી વધુ દૂર છે; પાછળ ન દોડો.' : 'SuperTrend અને EMAની તમામ શરતો મળતી નથી; રાહ જુઓ.' };
}

// K4 "consecutive tape" (S3 E8, STRATEGY-S3-E8.md): 4 same-colour bars AND session return >= 0.8%.
// Read-only INFO_ONLY observation. The frozen backtest used 5-minute INDEX bars; the bot holds FINAL
// 3-minute bars, so this is an UNMEASURED 3-minute adaptation. It never alters one-side-v1 or any order.
const K4 = Object.freeze({ run: 4, retFloor: 0.008, windowFrom: '09:45', windowTo: '14:30',
  backtest: Object.freeze({ id: 'K4', study: 'S3-E8', timeframe: '5m', scope: 'INDEX_GROUP_12Y',
    pf: Object.freeze({ UP: 1.582, DOWN: 1.515 }), n: Object.freeze({ UP: 636, DOWN: 875 }), testPf: Object.freeze({ UP: 1.750, DOWN: 1.440 }),
    window: '2014-2026 (train 2017-2023, test 2024-2026)', note: 'after costs, expiry-day excluded; index only, not stocks, not 3m' }) });
function k4Observation(today) {
  const sessionOpen = today[0].o;
  const stateAt = idx => {
    if (idx < K4.run - 1) return null;
    const b = today[idx], run = today.slice(idx - K4.run + 1, idx + 1), r = b.c / sessionOpen - 1;
    const clock = new Date(b.t + TF + IST).toISOString().slice(11, 16);
    const inWindow = clock >= K4.windowFrom && clock <= K4.windowTo;
    const up = run.every(x => x.c > x.o) && r >= K4.retFloor, down = run.every(x => x.c < x.o) && r <= -K4.retFloor;
    return { direction: up ? 'UP' : down ? 'DOWN' : null, inWindow, r };
  };
  const i = today.length - 1, cur = stateAt(i), prev = stateAt(i - 1);
  const active = !!(cur && cur.direction && cur.inWindow);
  const fresh = active && !(prev && prev.direction === cur.direction && prev.inWindow);
  const dir = active ? cur.direction : null;
  return { version: 'k4-tape-3m-v1', evidence: 'UNMEASURED_3M_ADAPTATION', info: 'INFO_ONLY', order: 'NO_ORDER',
    runBars: K4.run, retFloorPct: K4.retFloor * 100, window: K4.windowFrom + '-' + K4.windowTo,
    status: fresh ? 'SIGNAL' : active ? 'ALIGNED' : 'WAIT', direction: dir,
    studySide: fresh ? (dir === 'UP' ? 'CALL' : 'PUT') : 'WAIT',
    signalId: fresh ? today[i].day + ':' + today[i].t + ':' + dir : null,
    sessionReturnPct: cur ? cur.r * 100 : null, backtest: K4.backtest,
    reasonGu: !cur ? 'ડેટા મળ્યો નથી' : fresh ? 'સતત 4 સમાન રંગની 3-મિનિટ કેન્ડલ અને આજનો વધારો/ઘટાડો 0.8%થી વધુ; નવો અવલોકન સંકેત (ઓર્ડર નથી).' : active ? 'K4 શરત ચાલુ છે; આ કેન્ડલ પર નવો સંકેત નથી.' : 'K4 શરતો પૂરી નથી; રાહ જુઓ.' };
}

function create(o = {}) {
  const now = o.now || (() => Date.now());
  const market = o.market || require('./stock-paper-market').create({ now });
  const calendar = o.calendar || require('./market-calendar');
  const segmentFor = symbol => ['SENSEX', 'BANKEX'].includes(symbol) ? 'BSE_INDEX' : INDEX.has(symbol) ? 'IDX_I' : 'NSE_EQ';
  const calendarSegmentFor = symbol => segmentFor(symbol) === 'BSE_INDEX' ? 'BSE_CASH' : 'NSE_CASH';
  const bounds = (day, symbol) => SESSION.forDay(day, { _derived: { openMin: 555, closeMin: 930, equityEndMin: 915, tzOffsetMs: IST } }, calendar, segmentFor(symbol));
  const validBounds = span => span && !span.unsupported && finite(span.openMin) && finite(span.closeMin) && span.openMin >= 0 && span.closeMin <= 1440 && span.openMin < span.closeMin;
  const minuteAt = (day, minute) => Date.parse(day + 'T00:00:00+05:30') + minute * MIN;
  const finalAt = o.finalAt || ((symbol, tf, start, t) => {
    const scanner = require('./ema-scanner').peek();
    return scanner && typeof scanner.finalAt === 'function' ? scanner.finalAt(symbol, tf, start, t) : null;
  });
  const config = o.config || (() => require('./ema-scanner/config').load());
  const getConfig = () => typeof config === 'function' ? config() : config;
  const enabledIndices = cfg => cfg?.live?.enabled === true && Array.isArray(cfg.live.indices)
    ? SUPPORTED_INDICES.filter(symbol => cfg.live.indices.some(s => typeof s === 'string' && s.toUpperCase() === symbol)) : [];
  const indices = () => { try { return enabledIndices(getConfig()); } catch (_) { return []; } };
  let universeCache = null;

  function read(input) {
    const t = now(), symbol = typeof input === 'string' ? input.trim().toUpperCase() : '';
    const isIndex = INDEX.has(symbol);
    const out = { ok: true, info: 'INFO_ONLY', version: isIndex ? 'one-side-index-v1' : 'one-side-v1', symbol, tfMin: 3,
      instrumentKind: isIndex ? 'INDEX' : 'STOCK', volumeApplicable: !isIndex,
      basis: isIndex ? 'INDEX_PRICE_ONLY' : 'STOCK_PRICE_VOLUME',
      status: 'WAIT', direction: null, studySide: 'WAIT', asOf: time(t) ? new Date(t).toISOString() : null,
      lastClosedAt: null, source: null, session: null, closedBars: 0, metrics: blankMetrics(), supertrendEma: null, k4: null, reasons: [], missing: [],
      thresholds: { ...THRESHOLDS, vwapAlignedBars: isIndex ? null : THRESHOLDS.vwapAlignedBars,
        relativeVolumePeriod: isIndex ? null : THRESHOLDS.relativeVolumePeriod } };
    const wait = (reason, missing, status = 'WAIT') => {
      out.status = status; out.reasons.push(reason); if (missing) out.missing.push(missing); return out;
    };
    if (!symbol || symbol.length > 40 || !/^[A-Z0-9&._-]+$/.test(symbol)) {
      return { ...out, ok: false, code: 'INVALID_SYMBOL', reasons: ['Only an NSE F&O stock or enabled index symbol is accepted'] };
    }
    let cfg;
    if (isIndex) {
      try { cfg = getConfig(); } catch (_) { return wait('Indicator configuration unavailable', 'configuration', 'UNAVAILABLE'); }
      if (!enabledIndices(cfg).includes(symbol)) return { ...out, ok: false, code: 'INVALID_SYMBOL', reasons: ['Index is not enabled for movement observation'] };
    } else {
    let universe;
    try {
      if (time(t) && universeCache && universeCache.day === dayOf(t) && t >= universeCache.at && t - universeCache.at < 30000) universe = universeCache.value;
      else {
        universe = market.universe();
        if (time(t) && universe && universe.ok === true && Array.isArray(universe.symbols)) universeCache = { day: dayOf(t), at: t, value: { ok: true, symbols: universe.symbols.slice() } };
      }
    } catch (_) { return wait('F&O universe unavailable', 'universe', 'UNAVAILABLE'); }
    if (!universe || universe.ok !== true || !Array.isArray(universe.symbols)) return wait('F&O universe unavailable', 'universe', 'UNAVAILABLE');
    if (!universe.symbols.includes(symbol)) return { ...out, ok: false, code: 'INVALID_SYMBOL', reasons: ['Symbol is not in the NSE F&O stock universe'] };
    }
    if (!time(t)) return wait('Invalid observation time', 'asOf', 'UNAVAILABLE');
    const day = dayOf(t), sessions = new Map();
    const sessionFor = d => { if (!sessions.has(d)) sessions.set(d, bounds(d, symbol)); return sessions.get(d); };
    let session, open, close;
    try {
      session = sessionFor(day);
      if (!validBounds(session)) return wait('Verified exchange session timings unavailable', 'calendar');
      if (calendar.yearCovered(day, { segment: calendarSegmentFor(symbol) }) !== true) return wait('Trading calendar does not cover today', 'calendar', 'UNAVAILABLE');
      open = minuteAt(day, session.openMin); close = minuteAt(day, session.closeMin);
      out.session = { segment: calendarSegmentFor(symbol), special: session.special === true, readOnly: true, openMin: session.openMin, closeMin: session.closeMin, source: session.source || null };
      if (!session.tradingDay || t < open || t >= close) return wait('Market closed; no current movement detection');
    } catch (_) { return wait('Trading calendar unavailable', 'calendar', 'UNAVAILABLE'); }
    if (!isIndex) {
    let eligibility;
    try { eligibility = market.eligibility(symbol, t); } catch (_) { return wait('Current F&O eligibility unavailable', 'eligibility'); }
    if (!eligibility || eligibility.day !== day || eligibility.eligible !== true) return wait('Current-day F&O eligibility is not verified', 'eligibility');
    if (eligibility.asOf !== undefined && (!finite(Date.parse(eligibility.asOf)) || Date.parse(eligibility.asOf) > t || dayOf(Date.parse(eligibility.asOf)) !== day)) {
      return wait('F&O eligibility timestamp is stale or invalid', 'eligibility');
    }
    if (eligibility.banned !== false) return wait(eligibility.banned === true ? 'Stock is in the current F&O ban list' : 'Current F&O ban status is unknown', 'banStatus');
    }
    const slotEnd = open + Math.floor((t - open - THRESHOLDS.closeGraceMs) / TF) * TF;
    if (slotEnd < open + TF) return wait('First three-minute candle has not finalized', 'closedCandle');
    const barStart = slotEnd - TF;
    let answer;
    try { if (!cfg) cfg = getConfig(); }
    catch (_) { return wait('Indicator configuration unavailable', 'configuration', 'UNAVAILABLE'); }
    if (!cfg || !cfg.warmup || !Number.isInteger(cfg.warmup.minBars) || cfg.warmup.minBars < 1 || cfg.warmup.minBars > 10000 ||
        !cfg.indicators || !['sma', 'first'].includes(cfg.indicators.emaSeed)) return wait('Indicator configuration invalid', 'configuration', 'UNAVAILABLE');
    out.thresholds.warmupMinBars = Math.max(THRESHOLDS.warmupMinBars, cfg.warmup.minBars);
    try { answer = finalAt(symbol, 3, barStart, t); }
    catch (_) { return wait('FINAL candle provider unavailable', 'closedCandle', 'UNAVAILABLE'); }
    if (!answer) return wait('FINAL candle provider is not mounted', 'closedCandle', 'UNAVAILABLE');
    if (answer.state !== 'FINAL') return wait(answer.reason || (answer.state === 'NO_TRADE' ? 'No trade in the latest completed candle' : 'Latest candle is not FINAL'), 'closedCandle');
    if (answer.gap !== false || !['ws', 'rest'].includes(answer.src)) return wait('FINAL candle provenance or continuity unavailable', 'closedCandle');
    if (answer.decidedAt !== undefined && (!time(answer.decidedAt) || answer.decidedAt > t || answer.decidedAt < slotEnd)) return wait('FINAL decision timestamp is invalid', 'decisionTime');
    const bars = answer.bars;
    if (!Array.isArray(bars) || !bars.length || bars.length > 10000 || !answer.bar) return wait('FINAL candle history unavailable', 'history');
    let previous = null;
    for (const b of bars) {
      if (!b || !time(b.t) || b.t > barStart || b.tf !== 3 || b.day !== dayOf(b.t) ||
          !['o', 'h', 'l', 'c'].every(k => finite(b[k]) && b[k] > 0) || b.h < Math.max(b.o, b.c) || b.l > Math.min(b.o, b.c) || b.h < b.l ||
          b.n !== 3 || b.full !== true || b.sampled !== 0 || b.gapBefore === true || (b.untradedMinutes !== undefined && b.untradedMinutes !== 0)) {
        return wait('Candle history contains future, malformed, incomplete or sampled bars', 'validHistory');
      }
      let span;
      try { span = sessionFor(b.day); }
      catch (_) { return wait('Candle history session is not verified', 'historyCalendar'); }
      if (!validBounds(span) || !span.tradingDay) return wait('Candle history session is not verified', 'historyCalendar');
      const sessionOpen = minuteAt(b.day, span.openMin), sessionClose = minuteAt(b.day, span.closeMin);
      if (b.t < sessionOpen || b.t + TF > sessionClose || (b.t - sessionOpen) % TF !== 0 ||
          (previous && (b.t <= previous.t || (b.day === previous.day && b.t !== previous.t + TF)))) {
        return wait('Candle timestamps are duplicated, out of order or discontinuous', 'contiguousHistory');
      }
      previous = b;
    }
    const last = bars[bars.length - 1];
    if (last.t !== barStart || !['t', 'tf', 'day', 'o', 'h', 'l', 'c', 'v'].every(k => answer.bar[k] === last[k])) return wait('Latest expected completed candle is missing or inconsistent', 'closedCandle');
    out.lastClosedAt = new Date(slotEnd).toISOString(); out.source = answer.src === 'ws' ? 'FINAL WebSocket 3-minute bars' : 'FINAL exchange 1-minute bars → 3-minute';
    out.closedBars = bars.length;
    const today = bars.filter(b => b.day === day);
    if (!today.length || today[0].t !== open || today.length !== (slotEnd - open) / TF) return wait('Complete current-session history from its exchange open is required', 'sessionHistory');
    if (!isIndex && (today.some(b => !finite(b.v) || b.v < 0) || !today.some(b => b.v > 0))) return wait('Measured session volume is required for VWAP', 'volume');
    if (bars.length < out.thresholds.warmupMinBars) return wait('Indicator warm-up is incomplete', 'warmup');
    if (today.length < THRESHOLDS.steps + 1) return wait('Seven completed session candles are required', 'structureWindow');
    const closes = bars.map(b => b.c), seed = cfg.indicators.emaSeed;
    // Fixed v1 periods: configuration cannot silently turn these into different EMAs.
    const e9 = IND.ema(closes, 9, seed), e21 = IND.ema(closes, 21, seed), atr = IND.atr(bars, 14), vw = isIndex ? [] : IND.vwap(today, 'hlc3');
    const i = bars.length - 1, j = today.length - 1, a = atr[i], recent = today.slice(-7);
    if (![e9[i], e21[i], e9[i - 3], e21[i - 3], a, ...vw.slice(-3)].every(finite) || !(a > 0)) return wait('Required indicators are unavailable', 'indicators');
    out.supertrendEma = supertrendEma(bars, seed);
    if (out.supertrendEma.signalId) out.supertrendEma.signalId = `${symbol}:${out.supertrendEma.signalId}`;
    out.k4 = k4Observation(today);
    if (out.k4.signalId) out.k4.signalId = `${symbol}:${out.k4.signalId}`;
    const delta = recent.slice(1).map((b, k) => b.c - recent[k].c), net = last.c - recent[0].c;
    const dir = Math.sign(net), path = delta.reduce((sum, x) => sum + Math.abs(x), 0);
    const directional = dir ? delta.filter(x => x * dir > 0).length / 6 : 0;
    const structure = dir ? recent.slice(1).filter((b, k) => (b.h - recent[k].h) * dir > 0 && (b.l - recent[k].l) * dir > 0).length / 6 : 0;
    const hi = Math.max(...recent.map(b => b.h)), lo = Math.min(...recent.map(b => b.l));
    const pullback = hi > lo ? 100 * (dir > 0 ? hi - last.c : dir < 0 ? last.c - lo : hi - lo) / (hi - lo) : 0;
    const previousVolumes = isIndex ? [] : today.slice(-21, -1).map(b => b.v);
    const averageVolume = previousVolumes.length === 20 ? previousVolumes.reduce((sum, v) => sum + v, 0) / 20 : null;
    const m = out.metrics;
    Object.assign(m, { movePct: net / recent[0].c * 100, ema9: e9[i], ema21: e21[i], vwap: isIndex ? null : vw[j],
      efficiency: path > 0 ? Math.abs(net) / path : 0, directionalFraction: directional, structureFraction: structure,
      pullbackPct: pullback, extensionAtr: Math.abs(last.c - e9[i]) / a,
      relativeVolume: averageVolume > 0 ? last.v / averageVolume : null });
    out.direction = dir > 0 ? 'UP' : dir < 0 ? 'DOWN' : null;
    const check = (pass, reason) => { if (!pass) out.reasons.push(reason); };
    check(dir !== 0, 'No net directional movement');
    check(m.efficiency >= THRESHOLDS.efficiencyMin, 'Movement efficiency is below 0.65');
    check(directional >= THRESHOLDS.directionalFractionMin, 'Fewer than five of six closes move in the direction');
    check(structure >= THRESHOLDS.structureFractionMin, 'Fewer than four of six candles have directional highs and lows');
    check(dir * (e9[i] - e21[i]) > 0 && dir * (e9[i] - e9[i - 3]) > 0 && dir * (e21[i] - e21[i - 3]) > 0, 'EMA9/21 alignment and slopes do not confirm the direction');
    if (!isIndex) check(today.slice(-3).every((b, k) => dir * (b.c - vw[j - 2 + k]) > 0), 'Last three closes are not on the directional side of VWAP');
    check(Math.abs(net) >= THRESHOLDS.minMoveAtr * a, 'Six-step net movement is smaller than 0.5 ATR');
    check(pullback <= THRESHOLDS.maxPullbackPct, 'Pullback exceeds 35% of the seven-candle range');
    check(m.extensionAtr <= THRESHOLDS.maxExtensionAtr, 'NO_CHASE: price is more than 2 ATR from EMA9');
    check(Math.abs((last.c / today[0].o - 1) * 100) <= THRESHOLDS.maxSessionMovePct, 'NO_CHASE: price has moved more than 4% from the session open');
    if (!out.reasons.length) { out.status = 'DETECTED'; out.studySide = dir > 0 ? 'CALL' : 'PUT'; out.reasons.push(isIndex ? 'One-direction index movement confirmed by completed prices only; volume and VWAP not applicable; unmeasured study only' : 'One-direction stock movement confirmed by completed candles; unmeasured study only'); }
    else out.direction = null;
    return out;
  }
  return { indices, read: input => {
    const out = read(input);
    out.reasonsGu = out.reasons.map(reason => {
      const direct = GU_REASONS[reason];
      return direct || 'છેલ્લી પૂર્ણ 3-મિનિટ કેન્ડલની ચકાસણી બાકી છે; હાલ રાહ જુઓ.';
    });
    return out;
  } };
}
const GU_REASONS = Object.freeze({
  'Only an NSE F&O stock or enabled index symbol is accepted': 'NSE F&O શેર અથવા સક્રિય indexનો symbol સ્વીકારાય છે.',
  'Index is not enabled for movement observation': 'આ indexની ચાલની તપાસ સક્રિય નથી.',
  'Symbol is not in the NSE F&O stock universe': 'આ symbol NSE F&O શેરોની યાદીમાં નથી.',
  'F&O universe unavailable': 'F&O શેરોની યાદી મળી નથી.',
  'Invalid observation time': 'ચકાસણીનો સમય અમાન્ય છે.',
  'Trading calendar does not cover today': 'આજના દિવસનું ચકાસાયેલું બજાર કેલેન્ડર મળ્યું નથી.',
  'Market closed; no current movement detection': 'બજાર બંધ છે; હાલની ચાલની ઓળખ ઉપલબ્ધ નથી.',
  'Trading calendar unavailable': 'બજાર કેલેન્ડર મળ્યું નથી.',
  'Verified exchange session timings unavailable': 'આ exchangeના ચકાસાયેલા સત્રના સમય મળ્યા નથી; હાલ રાહ જુઓ.',
  'Candle history session is not verified': 'જૂની કેન્ડલના exchange અને સત્રનો સમય ચકાસાયેલો નથી; હાલ રાહ જુઓ.',
  'Current F&O eligibility unavailable': 'આજની F&O પાત્રતા મળી નથી.',
  'Current-day F&O eligibility is not verified': 'આજની F&O પાત્રતા ચકાસાયેલી નથી.',
  'F&O eligibility timestamp is stale or invalid': 'F&O પાત્રતાનો સમય જૂનો અથવા અમાન્ય છે.',
  'Stock is in the current F&O ban list': 'શેર હાલની F&O પ્રતિબંધ યાદીમાં છે.',
  'Current F&O ban status is unknown': 'આજની F&O પ્રતિબંધ સ્થિતિ મળી નથી.',
  'First three-minute candle has not finalized': 'પહેલી 3-મિનિટ કેન્ડલ હજી ચકાસણી સાથે પૂર્ણ નથી.',
  'Indicator configuration unavailable': 'સૂચકોની ગોઠવણી મળી નથી.',
  'Indicator configuration invalid': 'સૂચકોની ગોઠવણી અમાન્ય છે.',
  'FINAL candle provider unavailable': 'ચકાસાયેલી પૂર્ણ કેન્ડલનો સ્રોત મળ્યો નથી.',
  'FINAL candle provider is not mounted': 'પૂર્ણ કેન્ડલનો સ્રોત હજી સક્રિય નથી.',
  'No trade in the latest completed candle': 'છેલ્લી પૂર્ણ કેન્ડલમાં સોદો નોંધાયો નથી.',
  'Latest candle is not FINAL': 'છેલ્લી કેન્ડલ હજી ચકાસાયેલી પૂર્ણ નથી.',
  'FINAL candle provenance or continuity unavailable': 'કેન્ડલનો સ્રોત અથવા સતત ડેટા ચકાસાયેલો નથી.',
  'FINAL decision timestamp is invalid': 'કેન્ડલ ચકાસણીનો સમય અમાન્ય છે.',
  'FINAL candle history unavailable': 'પૂર્ણ કેન્ડલનો ઇતિહાસ મળ્યો નથી.',
  'Candle history contains future, malformed, incomplete or sampled bars': 'કેન્ડલ ઇતિહાસમાં ભવિષ્યનો, ખોટો, અધૂરો અથવા નમૂના પરથી બનેલો ડેટા છે.',
  'Candle timestamps are duplicated, out of order or discontinuous': 'કેન્ડલ સમય પુનરાવર્તિત, ખોટા ક્રમમાં અથવા વચ્ચે ખૂટતો છે.',
  'Latest expected completed candle is missing or inconsistent': 'અપેક્ષિત છેલ્લી પૂર્ણ કેન્ડલ ખૂટે છે અથવા ડેટા મેળ ખાતો નથી.',
  'Complete current-session history from 09:15 is required': 'આજનો 09:15થી સતત પૂર્ણ ઇતિહાસ જરૂરી છે.',
  'Complete current-session history from its exchange open is required': 'આજના exchange ખુલવાના સમયથી સતત પૂર્ણ ઇતિહાસ જરૂરી છે.',
  'Measured session volume is required for VWAP': 'VWAP માટે આજના સોદાનું માપેલું volume જરૂરી છે.',
  'Indicator warm-up is incomplete': 'સૂચકો ગણવા પૂરતો પૂર્ણ ઇતિહાસ મળ્યો નથી.',
  'Seven completed session candles are required': 'આજની ઓછામાં ઓછી 7 પૂર્ણ કેન્ડલ જરૂરી છે.',
  'Required indicators are unavailable': 'જરૂરી સૂચકોનો ડેટા મળ્યો નથી.',
  'No net directional movement': 'કુલ ભાવમાં એક દિશાની ચાલ નથી.',
  'Movement efficiency is below 0.65': 'કુલ હલનચલનની સામે એક દિશાની ચાલનું પ્રમાણ 0.65થી ઓછું છે.',
  'Fewer than five of six closes move in the direction': 'છેલ્લા 6માંથી ઓછામાં ઓછા 5 ભાવ-બંધ એક દિશામાં નથી.',
  'Fewer than four of six candles have directional highs and lows': 'છેલ્લા 6માંથી ઓછામાં ઓછા 4 કેન્ડલના high અને low એક દિશામાં નથી.',
  'EMA9/21 alignment and slopes do not confirm the direction': 'EMA9/21નો ક્રમ અને ઢાળ દિશાની પુષ્ટિ કરતાં નથી.',
  'Last three closes are not on the directional side of VWAP': 'છેલ્લા 3 ભાવ-બંધ VWAPની દિશા સાથે મેળ ખાતા નથી.',
  'Six-step net movement is smaller than 0.5 ATR': 'છેલ્લા 6 ફેરફારની કુલ ચાલ 0.5 ATRથી ઓછી છે.',
  'Pullback exceeds 35% of the seven-candle range': 'ભાવનું પાછું ખેંચાણ 7 કેન્ડલની રેન્જના 35%થી વધારે છે.',
  'NO_CHASE: price is more than 2 ATR from EMA9': 'પાછળ ન દોડો: ભાવ EMA9થી 2 ATRથી વધારે દૂર છે.',
  'NO_CHASE: price has moved more than 4% from the session open': 'પાછળ ન દોડો: ભાવ આજના ખુલતા ભાવથી 4%થી વધારે ચાલી ગયો છે.',
  'One-direction index movement confirmed by completed prices only; volume and VWAP not applicable; unmeasured study only': 'પૂર્ણ કેન્ડલના ભાવ પર indexની એક દિશાની ચાલ દેખાય છે; volume અને VWAP લાગુ પડતાં નથી; હજી નફાકારકતા ચકાસાયેલી નથી.',
  'One-direction stock movement confirmed by completed candles; unmeasured study only': 'પૂર્ણ કેન્ડલ પર શેરની એક દિશાની ચાલ દેખાય છે; હજી નફાકારકતા ચકાસાયેલી નથી.',
});
module.exports = { create, THRESHOLDS, SUPPORTED_INDICES };
