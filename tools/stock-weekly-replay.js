'use strict';
/** Local, deterministic retrospective observation replay. No CLI, broker, timer,
 * persistence, trades or account dependencies. All evidence/config is supplied.
 * Historical REST candles can have revisions: this is NOT proof of what was
 * available live, alert delivery, executable option fills or trading profit. */
const path = require('path');
const MIN = 60000, TF = 3 * MIN, IST = 330 * MIN;
const finite = x => typeof x === 'number' && Number.isFinite(x);
const dayOf = t => new Date(t + IST).toISOString().slice(0, 10);
const at = (d, m) => Date.parse(d + 'T00:00:00+05:30') + m * MIN;
const iso = t => Number.isFinite(t) ? new Date(t).toISOString() : null;
const validDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const INDEX = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'NIFTYNXT50', 'BANKEX']);
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };

function normalizeRows(input) {
  if (!Array.isArray(input)) throw new TypeError('rows must be an array');
  const byTime = new Map(), duplicates = new Set();
  const stats = { inputRows: input.length, invalidTime: 0, invalidPrice: 0, unknownVolume: 0, sampledRows: 0, duplicateMinutes: 0, reordered: false };
  let previous = -Infinity;
  for (const r of input) {
    if (!r || !Number.isSafeInteger(r.t) || r.t < 0 || r.t > 8640000000000000 - IST || r.t % MIN !== 0) { stats.invalidTime++; continue; }
    if (r.t < previous) stats.reordered = true;
    previous = r.t;
    if (byTime.has(r.t) || duplicates.has(r.t)) { duplicates.add(r.t); byTime.delete(r.t); continue; }
    // Record every dated row before validation, so a second, conflicting row can
    // never silently replace a malformed first row.
    byTime.set(r.t, null);
    if (r.src === 'tick' || r.sampled > 0 || r.full === false) { stats.sampledRows++; continue; }
    if (!['o', 'h', 'l', 'c'].every(k => finite(r[k]) && r[k] > 0) || r.h < Math.max(r.o, r.c) || r.l > Math.min(r.o, r.c) || r.h < r.l) { stats.invalidPrice++; continue; }
    const v = finite(r.v) && r.v >= 0 ? r.v : null;
    if (v === null) stats.unknownVolume++;
    byTime.set(r.t, { t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v });
  }
  stats.duplicateMinutes = duplicates.size;
  const rows = [...byTime.values()].filter(Boolean).sort((a, b) => a.t - b.t);
  return { rows, index: new Map(rows.map(r => [r.t, r])), stats };
}

function underlyingOutcome(signal, index, span, untilMs = Infinity) {
  const sign = signal.direction === 'UP' ? 1 : signal.direction === 'DOWN' ? -1 : 0;
  const entryAt = (Math.floor(signal.decisionMs / MIN) + 1) * MIN;
  const base = { signalId: signal.signalId, symbol: signal.symbol, day: signal.day, kind: signal.kind,
    basis: 'DIRECTIONAL_UNDERLYING_MARKOUT_ONLY', entryRule: 'FIRST_MINUTE_OPEN_STRICTLY_AFTER_DECISION',
    direction: signal.direction, entryAt: iso(entryAt), entryPrice: null, horizons: {} };
  const open = span && at(signal.day, span.openMin), close = span && at(signal.day, span.closeMin);
  const validSession = span && span.tradingDay === true && !span.unsupported && !span.special;
  const entry = index.get(entryAt);
  let entryReason = null;
  if (!validSession || entryAt < open || entryAt >= close || dayOf(entryAt) !== signal.day) entryReason = 'OUTSIDE_VERIFIED_REGULAR_SESSION';
  else if (entryAt > untilMs) entryReason = 'OUTCOME_NOT_YET_OBSERVABLE';
  else if (!entry) entryReason = 'MISSING_ENTRY_MINUTE';
  else if (!sign) entryReason = 'UNKNOWN_DIRECTION';
  else base.entryPrice = entry.o;
  for (const minutes of [9, 18]) {
    const end = entryAt + minutes * MIN;
    const h = { minutes, exitAt: iso(end), exitPrice: null, directionalPct: null, status: 'MISSING', reason: entryReason };
    if (!h.reason && (end > close || dayOf(end - 1) !== signal.day)) h.reason = 'HORIZON_OUTSIDE_SESSION';
    if (!h.reason && end > untilMs) h.reason = 'OUTCOME_NOT_YET_OBSERVABLE';
    if (!h.reason) {
      for (let t = entryAt; t < end; t += MIN) if (!index.has(t)) { h.reason = 'MISSING_CONTIGUOUS_MINUTE'; break; }
    }
    if (!h.reason) {
      h.exitPrice = index.get(end - MIN).c;
      h.directionalPct = sign * (h.exitPrice / entry.o - 1) * 100;
      h.status = 'MEASURED';
    }
    base.horizons[minutes] = h;
  }
  return base;
}

function replay(input) {
  if (!input || !Array.isArray(input.days) || !input.days.length || input.days.some(d => !validDay(d)) || new Set(input.days).size !== input.days.length) throw new TypeError('unique valid days are required');
  if (!input.symbols || typeof input.symbols !== 'object' || Array.isArray(input.symbols)) throw new TypeError('symbols object is required');
  if (!input.config || !input.config._derived || !input.config.candles) throw new TypeError('explicit validated scanner config is required');
  if (!input.projectRoot && !input.modules) throw new TypeError('explicit projectRoot or injected modules required');
  if (input.untilMs !== undefined && (!Number.isSafeInteger(input.untilMs) || input.untilMs < 0)) throw new TypeError('untilMs must be epoch milliseconds');
  if (input.onSymbol !== undefined && typeof input.onSymbol !== 'function') throw new TypeError('onSymbol must be a synchronous function');
  const root = input.projectRoot, modules = input.modules || {};
  const movement = modules.movement || require(path.join(root, 'stock-paper-movement.js'));
  const candles = modules.candles || require(path.join(root, 'ema-scanner', 'candles.js'));
  const session = modules.session || require(path.join(root, 'ema-scanner', 'session.js'));
  const calendar = input.calendar || modules.calendar || require(path.join(root, 'market-calendar.js'));
  const cfg = input.config, days = [...input.days].sort(), untilMs = input.untilMs === undefined ? Infinity : input.untilMs;
  const names = Object.keys(input.symbols).sort();
  if (names.some(s => !/^[A-Z0-9&._-]{1,40}$/.test(s) || INDEX.has(s))) throw new TypeError('only explicitly named stock symbols are accepted');
  const result = { version: 'stock-weekly-replay-v1', scope: 'STOCK_ONLY_CURRENT_LOGIC_RETROSPECTIVE', days,
    parameters: { tfMin: 3, ema: [9, 21], supertrend: { length: 10, factor: 2 }, graceMs: 5000, minBars: Math.max(200, cfg.warmup?.minBars || 0) },
    symbolDays: [], signals: [], oneSideTransitions: [], outcomes: [],
    limitations: [
      'Historical retained REST candles may include later revisions; simulated finality is not observed live arrival or alert delivery.',
      'Indicator inputs contain only completed historical candles before each decision; dated eligibility is withheld until its recorded asOf.',
      'All supplied valid history is used. Retained warm-cache history need not equal the original live builder state.',
      'Missing/duplicate/sampled/invalid minutes are never filled. Missing volume remains null, not zero.',
      'Only directional underlying +9/+18 minute markouts are measured; no option fills, costs, lot P&L, risk sizing, win rate or probability.',
    ] };
  if (input.includeDecisions) result.decisions = [];
  const unique = new Set();
  let completedSymbols = 0;
  for (const symbol of names) {
    const spec = input.symbols[symbol];
    if (!spec || typeof spec !== 'object') throw new TypeError('symbol evidence object required');
    const normalized = normalizeRows(spec.rows), index = normalized.index;
    const verifiedSource = spec.provenance?.vendor === 'dhan' && spec.provenance?.kind === 'OFFICIAL_1M';
    const allBars = verifiedSource ? candles.aggregate(normalized.rows, 3, cfg, 'NSE_EQ', calendar) : [];
    let clock = 0;
    const observer = movement.create({ config: cfg, calendar, now: () => clock,
      market: { universe: () => ({ ok: true, symbols: [symbol] }), eligibility: () => {
        const day = dayOf(clock), e = spec.eligibilityByDay?.[day];
        // asOf is mandatory for retrospective evidence even though legacy live
        // callers of the observer can omit it.
        if (!e || typeof e.asOf !== 'string') return { day, eligible: null, banned: null };
        return { ...e, day };
      } },
      finalAt: (_symbol, tf, start, t) => {
        if (!verifiedSource) return { state: 'WAIT', reason: 'OFFICIAL_1M_SOURCE_UNVERIFIED' };
        if (tf !== 3 || t < start + TF + 5000) return { state: 'WAIT', reason: 'CANDLE_NOT_FINAL' };
        const bars = allBars.filter(b => b.t <= start && b.t + TF + 5000 <= t);
        const bar = bars.at(-1);
        if (!bar || bar.t !== start) return { state: 'WAIT', reason: 'MISSING_COMPLETED_CANDLE' };
        return { state: 'FINAL', bar, bars, gap: bar.gapBefore === true, src: 'rest', decidedAt: t };
      } });
    for (const day of days) {
      const span = session.forDay(day, cfg, calendar, 'NSE_EQ');
      const coverage = { symbol, day, sourceVerified: verifiedSource, inputDiagnostics: { ...normalized.stats },
        historyStart: normalized.rows.length ? iso(normalized.rows[0].t) : null,
        eligibilityAsOf: spec.eligibilityByDay?.[day]?.asOf || null, expectedMinutes: null, presentMinutes: 0,
        knownVolumeMinutes: 0, missingMinutes: null, full3mBars: 0, decisions: 0, indicatorDecisions: 0,
        stSignals: 0, oneSideTransitions: 0, waitReasons: {}, session: span };
      result.symbolDays.push(coverage);
      const regular = span && span.tradingDay === true && !span.unsupported && !span.special && calendar.yearCovered(day, { segment: 'NSE_CASH' }) === true;
      if (!regular) { bump(coverage.waitReasons, 'VERIFIED_REGULAR_SESSION_UNAVAILABLE'); continue; }
      const open = at(day, span.openMin), close = at(day, span.closeMin);
      coverage.expectedMinutes = Math.floor((close - open) / MIN);
      for (let t = open; t < close; t += MIN) {
        const r = index.get(t);
        if (r) { coverage.presentMinutes++; if (r.v !== null) coverage.knownVolumeMinutes++; }
      }
      coverage.missingMinutes = coverage.expectedMinutes - coverage.presentMinutes;
      coverage.full3mBars = allBars.filter(b => b.day === day && b.full && b.sampled === 0).length;
      let priorOneSide = null;
      for (let end = open + TF; end + 5000 < close && end + 5000 <= untilMs; end += TF) {
        clock = end + 5000;
        const observation = observer.read(symbol);
        coverage.decisions++;
        if (observation.supertrendEma) coverage.indicatorDecisions++;
        if (observation.status !== 'DETECTED') for (const reason of observation.reasons || ['UNKNOWN_WAIT']) bump(coverage.waitReasons, reason);
        const st = observation.supertrendEma;
        if (input.includeDecisions) result.decisions.push({ symbol, day, decisionMs: clock, status: observation.status,
          direction: observation.direction, reasons: observation.reasons, missing: observation.missing,
          closedBars: observation.closedBars, supertrendEma: st });
        if (st?.status === 'SIGNAL' && st.signalId && !unique.has(st.signalId)) {
          unique.add(st.signalId);
          const signal = { signalId: st.signalId, symbol, day, kind: 'SUPERTREND_EMA', direction: st.direction,
            studySide: st.studySide, decisionMs: clock, decisionAt: iso(clock), candleClosedAt: iso(end),
            evidenceScore: st.score, evidence: st.evidence, snapshot: st };
          result.signals.push(signal); coverage.stSignals++;
          result.outcomes.push(underlyingOutcome(signal, index, span, untilMs));
        }
        const direction = observation.status === 'DETECTED' ? observation.direction : null;
        if (direction && direction !== priorOneSide) {
          const signal = { signalId: `${symbol}:${day}:${end - TF}:${direction}:ONE_SIDE`, symbol, day,
            kind: 'ONE_SIDE_TRANSITION', direction, studySide: observation.studySide, decisionMs: clock,
            decisionAt: iso(clock), candleClosedAt: iso(end), metrics: observation.metrics };
          result.oneSideTransitions.push(signal); coverage.oneSideTransitions++;
          result.outcomes.push(underlyingOutcome(signal, index, span, untilMs));
        }
        priorOneSide = direction;
      }
    }
    completedSymbols++;
    if (input.onSymbol) {
      // Progress carries primitive values only: a wrapper cannot accidentally
      // mutate retained replay evidence through this callback argument.
      const value = input.onSymbol({ symbol, completedSymbols, totalSymbols: names.length,
        decisions: result.symbolDays.filter(d => d.symbol === symbol).reduce((n, d) => n + d.decisions, 0),
        signals: result.symbolDays.filter(d => d.symbol === symbol).reduce((n, d) => n + d.stSignals, 0),
        oneSideTransitions: result.symbolDays.filter(d => d.symbol === symbol).reduce((n, d) => n + d.oneSideTransitions, 0) });
      if (value && typeof value.then === 'function') throw new TypeError('onSymbol must be synchronous; await replay chunks in the wrapper');
    }
  }
  return result;
}

module.exports = { replay, normalizeRows, underlyingOutcome };
