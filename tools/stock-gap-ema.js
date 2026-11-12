'use strict';
/** Frozen, offline raw-gap research. All input evidence is injected; no files,
 * network, schedules, orders or live policy changes. Existing production source
 * is imported only through an explicit projectRoot. */
const path = require('path');
const { SOURCE: REFERENCE_SOURCE } = require('./stock-gap-reference');
const MIN = 60000, TF = 3 * MIN, IST = 330 * MIN;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const dayOf = t => new Date(t + IST).toISOString().slice(0, 10);
const at = (d, m) => Date.parse(d + 'T00:00:00+05:30') + m * MIN;
const iso = t => new Date(t).toISOString();
const dayOK = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const isoOK = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(s) && Number.isFinite(Date.parse(s));
const symbolOK = s => typeof s === 'string' && /^[A-Z0-9&._-]{1,40}$/.test(s) && !['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','SENSEX','NIFTYNXT50','BANKEX'].includes(s);
const ARMS = Object.freeze([{ id: 'EMA9_21', fast: 9, slow: 21, kind: 'GAP_EMA_9_21' }, { id: 'EMA5_13', fast: 5, slow: 13, kind: 'GAP_EMA_5_13' }].map(Object.freeze));
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const median = values => { const a = [...values].sort((x, y) => x - y), i = Math.floor(a.length / 2); return !a.length ? null : a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2; };
const sameNumber = (a, b) => a === b || (finite(a) && finite(b) && Math.abs(a - b) <= 1e-9);

function eligibilityReason(e, day, t) {
  if (!e || e.eligible !== true) return 'DATED_ELIGIBILITY_UNKNOWN_OR_INELIGIBLE';
  if (!isoOK(e.asOf) || dayOf(Date.parse(e.asOf)) !== day) return 'ELIGIBILITY_TIMESTAMP_INVALID';
  if (Date.parse(e.asOf) > t) return 'ELIGIBILITY_NOT_YET_AVAILABLE';
  if (e.banned !== false) return e.banned === true ? 'FNO_BAN' : 'BAN_STATUS_UNKNOWN';
  return null;
}

function referenceReason(ref, day, t, previousDay) {
  if (!ref || !finite(ref.prevClose) || ref.prevClose <= 0) return 'PREVIOUS_OFFICIAL_CLOSE_UNAVAILABLE';
  if (ref.source !== REFERENCE_SOURCE) return 'REFERENCE_SOURCE_UNVERIFIED';
  if (ref.day !== day || ref.referenceDay !== day) return 'REFERENCE_DAY_MISMATCH';
  if (!dayOK(previousDay) || ref.previousDay !== previousDay || ref.previousDayBasis !== 'INFERRED_NSE_PREVCLOSE_AND_CALENDAR') return 'PREVIOUS_SESSION_REFERENCE_UNVERIFIED';
  if (!isoOK(ref.availableAt) || dayOf(Date.parse(ref.availableAt)) !== day) return 'REFERENCE_TIMESTAMP_INVALID';
  if (Date.parse(ref.availableAt) > t) return 'REFERENCE_NOT_YET_AVAILABLE';
  return null;
}

function prefixReason(bars, slot, day, spanFor, minimum) {
  if (!bars.length || bars.length > 10000 || bars.at(-1).t !== slot) return 'EXPECTED_CLOSED_CANDLE_MISSING';
  let previous = null;
  for (const b of bars) {
    if (!Number.isSafeInteger(b.t) || b.t > slot || b.tf !== 3 || b.day !== dayOf(b.t) || b.full !== true || b.n !== 3 || b.sampled !== 0 || b.gapBefore === true ||
        !['o','h','l','c'].every(k => finite(b[k]) && b[k] > 0) || b.h < Math.max(b.o,b.c) || b.l > Math.min(b.o,b.c) || b.h < b.l) return 'INCOMPLETE_OR_INVALID_HISTORY';
    const span = spanFor(b.day);
    if (!span || span.unsupported || span.tradingDay !== true || typeof span.source !== 'string' || !span.source.trim() || !finite(span.openMin) || !finite(span.closeMin)) return 'HISTORY_SESSION_UNVERIFIED';
    const open = at(b.day, span.openMin), close = at(b.day, span.closeMin);
    if (b.t < open || b.t + TF > close || (b.t - open) % TF !== 0 || (previous && (b.t <= previous.t || (b.day === previous.day && b.t !== previous.t + TF)))) return 'HISTORY_DISCONTINUITY';
    previous = b;
  }
  const today = bars.filter(b => b.day === day), open = at(day, spanFor(day).openMin);
  if (!today.length || today[0].t !== open || today.length !== (slot + TF - open) / TF) return 'COMPLETE_SESSION_PREFIX_REQUIRED';
  if (today.some(b => !finite(b.v) || b.v < 0) || !today.some(b => b.v > 0)) return 'MEASURED_POSITIVE_SESSION_VOLUME_REQUIRED';
  if (bars.length < minimum) return 'WARMUP_INCOMPLETE';
  return null;
}

function firstComparison(candidate, baseline) {
  const classification = candidate && baseline ? 'MATCHED' : candidate ? 'CANDIDATE_ONLY' : baseline ? 'BASELINE_ONLY' : 'NEITHER';
  return { classification, candidateSignalId: candidate?.signalId || null, baselineSignalId: baseline?.signalId || null,
    candidateAt: candidate?.decisionAt || null, baselineAt: baseline ? iso(baseline.decisionMs) : null,
    leadMinutes: candidate && baseline ? (baseline.decisionMs - candidate.decisionMs) / MIN : null };
}

function pairedOutcomes(candidate, baseline, candidateOutcome, savedOutcome, computedBaseline) {
  const pairs = {};
  for (const minutes of [9,18]) {
    const row = { status: 'UNAVAILABLE', candidatePct: null, baselinePct: null, differencePct: null, reason: null };
    const a = candidateOutcome?.horizons?.[minutes], b = savedOutcome?.horizons?.[minutes], c = computedBaseline?.horizons?.[minutes];
    if (!candidate || !baseline) row.reason = 'UNMATCHED_SIGNAL';
    else if (!savedOutcome) row.reason = 'SAVED_BASELINE_OUTCOME_MISSING';
    else if (!a || a.status !== 'MEASURED') row.reason = 'CANDIDATE_HORIZON_UNAVAILABLE';
    else if (!c || c.status !== 'MEASURED') row.reason = 'BASELINE_HORIZON_UNAVAILABLE';
    else if (!b || b.status !== 'MEASURED' || savedOutcome.symbol !== baseline.symbol || savedOutcome.day !== baseline.day || savedOutcome.kind !== 'SUPERTREND_EMA' || savedOutcome.direction !== baseline.direction ||
      savedOutcome.basis !== 'DIRECTIONAL_UNDERLYING_MARKOUT_ONLY' || savedOutcome.entryRule !== 'FIRST_MINUTE_OPEN_STRICTLY_AFTER_DECISION' ||
      savedOutcome.entryAt !== computedBaseline.entryAt || !sameNumber(savedOutcome.entryPrice, computedBaseline.entryPrice) ||
      b.exitAt !== c.exitAt || !sameNumber(b.exitPrice, c.exitPrice) || !sameNumber(b.directionalPct, c.directionalPct)) row.reason = 'SAVED_BASELINE_OUTCOME_MISMATCH';
    else if (!finite(a.directionalPct) || !finite(b.directionalPct)) row.reason = 'NONFINITE_MARKOUT';
    else Object.assign(row, { status: 'MEASURED', candidatePct: a.directionalPct, baselinePct: b.directionalPct, differencePct: a.directionalPct - b.directionalPct });
    pairs[minutes] = row;
  }
  return pairs;
}

function armSummary(arm, cohorts, signals, outcomes) {
  const counts = { MATCHED: 0, CANDIDATE_ONLY: 0, BASELINE_ONLY: 0, NEITHER: 0, INELIGIBLE: 0 }, leads = [], pairs = [];
  for (const cohort of cohorts) {
    const c = cohort.comparisons[arm.id];
    if (cohort.status !== 'ELIGIBLE') { counts.INELIGIBLE++; continue; }
    counts[c.classification]++;
    if (c.leadMinutes !== null) leads.push(c.leadMinutes);
    pairs.push(c.paired);
  }
  const obs = outcomes.filter(o => o.kind === arm.kind), markouts = {}, paired = {};
  for (const minutes of [9,18]) {
    const measured = obs.map(o => o.horizons[minutes]).filter(h => h.status === 'MEASURED' && finite(h.directionalPct));
    const p = pairs.map(p => p[minutes]).filter(p => p.status === 'MEASURED');
    markouts[minutes] = { observations: obs.length, measured: measured.length, missing: obs.length - measured.length, meanDirectionalPct: mean(measured.map(h => h.directionalPct)) };
    paired[minutes] = { measured: p.length, unavailable: counts.MATCHED - p.length,
      meanCandidatePct: mean(p.map(x => x.candidatePct)), meanBaselinePct: mean(p.map(x => x.baselinePct)), meanDifferencePct: mean(p.map(x => x.differencePct)) };
  }
  return { id: arm.id, periods: [arm.fast,arm.slow], signals: signals.filter(s => s.arm === arm.id).length, counts,
    lead: { earlier: leads.filter(n => n > 0).length, equal: leads.filter(n => n === 0).length, later: leads.filter(n => n < 0).length, medianMinutes: median(leads) }, markouts, paired };
}

function study(input) {
  if (!input || typeof input.projectRoot !== 'string' || !input.projectRoot) throw new TypeError('explicit projectRoot required');
  if (!Array.isArray(input.days) || !input.days.length || input.days.some(d => !dayOK(d)) || new Set(input.days).size !== input.days.length) throw new TypeError('unique valid days required');
  if (!input.symbols || typeof input.symbols !== 'object' || Array.isArray(input.symbols) || Object.keys(input.symbols).some(s => !symbolOK(s))) throw new TypeError('stock symbols evidence object required');
  if (!input.config?._derived || !input.config.candles || !Number.isInteger(input.config.warmup?.minBars) || !['sma','first'].includes(input.config.indicators?.emaSeed)) throw new TypeError('explicit validated config required');
  if (!Array.isArray(input.baselineSignals) || !Array.isArray(input.baselineOutcomes)) throw new TypeError('saved baseline signals and outcomes required');
  if (input.untilMs !== undefined && (!Number.isSafeInteger(input.untilMs) || input.untilMs < 0)) throw new TypeError('untilMs must be epoch milliseconds');
  const root = input.projectRoot, cfg = input.config;
  const weekly = require(path.join(root, 'tools', 'stock-weekly-replay.js'));
  const IND = require(path.join(root, 'ema-scanner', 'indicators.js'));
  const C = require(path.join(root, 'ema-scanner', 'candles.js'));
  const SESSION = require(path.join(root, 'ema-scanner', 'session.js'));
  const calendar = input.calendar || require(path.join(root, 'market-calendar.js'));
  if (typeof calendar.prevExchangeTradingDay !== 'function' || typeof calendar.sessionAt !== 'function' || typeof calendar.yearCovered !== 'function') throw new TypeError('verified calendar with strict sessionAt and previous-session lookup required');
  const until = input.untilMs === undefined ? Infinity : input.untilMs;
  const days = [...input.days].sort(), minimum = Math.max(200,cfg.warmup.minBars), baselineIds = new Set(), outcomeMap = new Map(), baselineByKey = new Map();
  for (const b of input.baselineSignals) {
    if (!b || b.kind !== 'SUPERTREND_EMA' || typeof b.signalId !== 'string' || !b.signalId || baselineIds.has(b.signalId) || !symbolOK(b.symbol) || !dayOK(b.day) ||
        !['UP','DOWN'].includes(b.direction) || !Number.isSafeInteger(b.decisionMs) || dayOf(b.decisionMs) !== b.day) throw new TypeError('malformed or duplicate baseline signal');
    baselineIds.add(b.signalId);
    const key = `${b.symbol}|${b.day}|${b.direction}`;
    if (!baselineByKey.has(key)) baselineByKey.set(key, []);
    baselineByKey.get(key).push(b);
  }
  for (const list of baselineByKey.values()) list.sort((a,b) => a.decisionMs-b.decisionMs || a.signalId.localeCompare(b.signalId));
  for (const o of input.baselineOutcomes) {
    if (!o || typeof o.signalId !== 'string' || outcomeMap.has(o.signalId)) throw new TypeError('malformed or duplicate baseline outcome');
    outcomeMap.set(o.signalId, o);
  }
  const result = { version: 'stock-gap-ema-v1', days,
    protocol: { gapAbsoluteMinPct: 0.5, gapUpperCap: null, gapOpen: 'ACTUAL_09_15_OFFICIAL_1M_OPEN', previousClose: 'HELD_DATED_NSE_PREOPEN_PREVIOUS_CLOSE',
      previousDayBasis: 'INFERRED_NSE_PREVCLOSE_AND_CALENDAR', rawGapResearch: true, corporateActionAdjustment: 'UNKNOWN_NOT_A_LIVE_ELIGIBILITY_CLAIM',
      timeFrameMin: 3, barCloseWindow: ['09:18','10:30'], decisionGraceMs: 5000, minimumHistoryBars: minimum, emaSeed: cfg.indicators.emaSeed,
      slopeBars: 3, atrLength: 10, maxExtensionAtr: 2, maxMoveFromSessionOpenPct: 4, freshEmaCrossRequired: false, supertrendRequired: false,
      firstPassingOnly: true, matching: 'FIRST_SAME_DIRECTION_BASELINE_IN_JOINTLY_OBSERVABLE_WINDOW_INDEPENDENT_OF_CANDIDATE',
      informationOnly: true, paperEntryStartUnchanged: '09:30', optionPnl: null },
    cohorts: [], signals: [], outcomes: [], arms: [], limitations: [
      'Five-session exploratory raw-gap comparison; no tuning, profit, win probability, option fills or deployment conclusion.',
      'Previous-session date is inferred from held NSE previousClose semantics and the verified calendar; it is not a literal dated close field.',
      'Corporate-action adjustment is unknown. Raw gaps can include mechanical ex-date changes and are not certified directional news.',
      'Retained Dhan REST bars can be revised and do not establish historical live arrival or original alert delivery.',
      'Candidate-only signals have unknown lead, not proven earlier baseline confirmation. Signed matched lead includes later candidates.',
      'All outcomes are directional underlying markouts from the next minute open; early information does not change the paper09:30 entry gate.',
    ] };
  for (const symbol of Object.keys(input.symbols).sort()) {
    const spec = input.symbols[symbol], normalized = weekly.normalizeRows(spec.rows);
    const sourceKnown = spec.provenance?.vendor === 'dhan' && spec.provenance?.kind === 'OFFICIAL_1M';
    const bars = sourceKnown ? C.aggregate(normalized.rows,3,cfg,'NSE_EQ',calendar) : [];
    const spans = new Map(), spanFor = day => { if (!spans.has(day)) spans.set(day, SESSION.forDay(day,cfg,calendar,'NSE_EQ')); return spans.get(day); };
    for (const day of days) {
      const span = spanFor(day), ref = input.references?.[day]?.[symbol], eligible = spec.eligibilityByDay?.[day];
      const cohort = { symbol, day, status: 'WAIT', gapPct: null, direction: null, reference: ref ? { prevClose: ref.prevClose ?? null, availableAt: ref.availableAt ?? null, source: ref.source ?? null,
        referenceDay: ref.referenceDay ?? null, previousDay: ref.previousDay ?? null, previousDayBasis: ref.previousDayBasis ?? null } : null,
        eligibilityAsOf: eligible?.asOf || null, decisions: 0, readyDecisions: 0, waitReasons: {}, inputDiagnostics: normalized.stats, comparisons: {} };
      result.cohorts.push(cohort);
      const regular = span && !span.unsupported && span.tradingDay === true && !span.special && typeof span.source === 'string' && span.source.trim() && span.openMin === 555 && span.closeMin >= 630 && calendar.yearCovered(day,{segment:'NSE_CASH'}) === true;
      const previousDay = regular ? calendar.prevExchangeTradingDay(day,{segment:'NSE_CASH'}) : null;
      const previousSpan = dayOK(previousDay) && previousDay < day ? spanFor(previousDay) : null;
      const previousKnown = previousSpan && !previousSpan.unsupported && previousSpan.tradingDay === true && typeof previousSpan.source === 'string' && previousSpan.source.trim() && calendar.yearCovered(previousDay,{segment:'NSE_CASH'}) === true;
      const candidates = {}, candidateOutcomes = {}, readyTimes = new Set();
      if (!regular) bump(cohort.waitReasons, 'VERIFIED_REGULAR_SESSION_UNAVAILABLE');
      else if (!previousKnown) bump(cohort.waitReasons, 'PREVIOUS_EXCHANGE_SESSION_UNVERIFIED');
      else {
        for (let end = at(day,558); end <= at(day,630) && end + 5000 <= until; end += TF) {
          const t = end + 5000, slot = end - TF; cohort.decisions++;
          let reason = eligibilityReason(eligible,day,t) || referenceReason(ref,day,t,previousDay);
          if (!reason && !sourceKnown) reason = 'OFFICIAL_1M_SOURCE_UNVERIFIED';
          const prefix = reason ? [] : bars.filter(b => b.t <= slot && b.t + TF + 5000 <= t);
          if (!reason) reason = prefixReason(prefix,slot,day,spanFor,minimum);
          if (reason) { bump(cohort.waitReasons,reason); continue; }
          const opening = normalized.index.get(at(day,555));
          if (!opening) { bump(cohort.waitReasons,'ACTUAL_SESSION_OPEN_MISSING'); continue; }
          const gap = (opening.o / ref.prevClose - 1) * 100;
          cohort.gapPct = gap; cohort.direction = gap > 0 ? 'UP' : gap < 0 ? 'DOWN' : null;
          if (Math.abs(gap) + 1e-12 < 0.5) { bump(cohort.waitReasons,'GAP_BELOW_FIXED_THRESHOLD'); continue; }
          cohort.status = 'ELIGIBLE'; cohort.readyDecisions++; readyTimes.add(t);
          const sign = gap > 0 ? 1 : -1, i = prefix.length - 1, last = prefix[i], closes = prefix.map(b => b.c), atr = IND.atr(prefix,10)[i];
          for (const arm of ARMS) {
            if (candidates[arm.id]) continue;
            const fast = IND.ema(closes,arm.fast,cfg.indicators.emaSeed), slow = IND.ema(closes,arm.slow,cfg.indicators.emaSeed);
            if (![fast[i],slow[i],fast[i-3],slow[i-3],atr].every(finite) || atr <= 0) { bump(cohort.waitReasons,arm.id+':INDICATORS_UNAVAILABLE'); continue; }
            const checks = { gapDirectionFromOpen: sign*(last.c-opening.o)>0, emaOrder: sign*(fast[i]-slow[i])>0,
              emaSlopes: sign*(fast[i]-fast[i-3])>0 && sign*(slow[i]-slow[i-3])>0, closeBeyondFast: sign*(last.c-fast[i])>0,
              noChase: Math.abs(last.c-fast[i])<=2*atr && Math.abs((last.c/opening.o-1)*100)<=4 };
            if (!Object.values(checks).every(Boolean)) { for (const [k,pass] of Object.entries(checks)) if (!pass) bump(cohort.waitReasons,arm.id+':'+k); continue; }
            const signal = { signalId:`${symbol}:${day}:${slot}:${cohort.direction}:${arm.id}`,symbol,day,kind:arm.kind,arm:arm.id,direction:cohort.direction,
              studySide:sign>0?'CALL':'PUT',decisionMs:t,decisionAt:iso(t),candleClosedAt:iso(end),beforePaperEntryWindow:t<at(day,570),
              snapshot:{gapPct:gap,sessionOpen:opening.o,previousClose:ref.prevClose,referenceAvailableAt:ref.availableAt,emaFast:arm.fast,emaSlow:arm.slow,
                emaFastValue:fast[i],emaSlowValue:slow[i],atr10:atr,close:last.c,checks,historyBars:prefix.length,informationOnly:true} };
            candidates[arm.id]=signal;result.signals.push(signal);
            const outcome=weekly.underlyingOutcome(signal,normalized.index,span,until);candidateOutcomes[arm.id]=outcome;result.outcomes.push(outcome);
          }
        }
      }
      const sameDirection = baselineByKey.get(`${symbol}|${day}|${cohort.direction}`) || [];
      const baseline = sameDirection.find(b => readyTimes.has(b.decisionMs)) || null;
      for (const arm of ARMS) {
        const candidate = candidates[arm.id] || null;
        const comparison = firstComparison(candidate,baseline);
        comparison.paired = pairedOutcomes(candidate,baseline,candidateOutcomes[arm.id],baseline && outcomeMap.get(baseline.signalId),baseline && weekly.underlyingOutcome(baseline,normalized.index,span,until));
        cohort.comparisons[arm.id]=comparison;
      }
      if (cohort.status !== 'ELIGIBLE' && cohort.gapPct !== null && Math.abs(cohort.gapPct) + 1e-12 < 0.5) cohort.status='GAP_BELOW_THRESHOLD';
    }
  }
  for (const arm of ARMS) result.arms.push(armSummary(arm,result.cohorts,result.signals,result.outcomes));
  return result;
}

module.exports = { study, ARMS, firstComparison, eligibilityReason, referenceReason, prefixReason };
