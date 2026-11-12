'use strict';
/** Synthetic isolated tests; no broker, live process, file writes or network. */
const assert = require('assert');
const path = require('path');
const { replay, normalizeRows, underlyingOutcome } = require('../tools/stock-weekly-replay');
const projectRoot = process.env.STOCK_WEEKLY_TEST_ROOT || path.resolve(__dirname, '..');
const calendar = require(path.join(projectRoot, 'market-calendar')).create({
  coverage: [{ year: 2026, complete: true, segments: ['NSE_CASH', 'NSE_FNO'] }],
  regular: { NSE_CASH: { open: '09:15', close: '15:15', verified: true, source: 'SYNTHETIC_TEST' } },
});
const MIN = 60000, day = '2026-11-02', open = Date.parse(day + 'T09:15:00+05:30');
const config = { _derived: { openMin: 555, closeMin: 930, equityEndMin: 915, tzOffsetMs: 330 * MIN },
  candles: { finalizeLagSec: 5 }, warmup: { minBars: 200 }, indicators: { emaSeed: 'sma' } };
let count = 0;
function check(v, m) { assert.ok(v, m); count++; }
function fixture() {
  const rows = [];
  for (const d of ['2026-10-29', '2026-10-30', day]) {
    const start = Date.parse(d + 'T09:15:00+05:30');
    for (let i = 0; i < 360; i++) {
      // Flat warm-up; a controlled current-day reversal produces a new ST match.
      const k = Math.floor(i / 3), c = d === day ? 100 + (k < 20 ? -k * .02 : (k - 40) * .03) : 100;
      rows.push({ t: start + i * MIN, o: c - .005, h: c + .12, l: c - .12, c, v: 100 });
    }
  }
  return { days: [day], symbols: { AAA: { rows, provenance: { vendor: 'dhan', kind: 'OFFICIAL_1M' },
    eligibilityByDay: { [day]: { asOf: day + 'T08:30:00+05:30', eligible: true, banned: false } } } },
  config, projectRoot, calendar, includeDecisions: true };
}
const baseInput = fixture(), before = JSON.stringify(baseInput.symbols), base = replay(baseInput);
check(JSON.stringify(baseInput.symbols) === before, 'input rows and eligibility remain unchanged');
check(base.symbolDays[0].expectedMinutes === 360 && base.symbolDays[0].presentMinutes === 360, 'full regular-session price coverage counted');
check(base.symbolDays[0].decisions === 119, 'no after-close decision uses the final session candle');
check(base.signals.length > 0, 'synthetic reversal yields an actual current observer SuperTrend+EMA signal');
check(base.oneSideTransitions.length > 0, 'one-side transitions separately reported');
check(new Set(base.signals.map(x => x.signalId)).size === base.signals.length, 'ST signals deduplicated');
check(base.signals.every(x => x.snapshot.length === 10 && x.snapshot.factor === 2 && x.snapshot.emaFast === 9 && x.snapshot.emaSlow === 21), 'current Stock Paper settings are used');
check(base.decisions.filter(d => d.decisionMs < open + 21 * MIN + 5000).every(d => !d.supertrendEma), 'seven complete current-day bars required');
const progress = [], withCallback = fixture();
withCallback.onSymbol = p => { progress.push({ ...p }); p.signals = -1; };
check(JSON.stringify(replay(withCallback)) === JSON.stringify(base), 'synchronous progress callback does not alter replay evidence');
check(progress.length === 1 && progress[0].symbol === 'AAA' && progress[0].completedSymbols === 1 && progress[0].totalSymbols === 1 && progress[0].decisions === 119 && progress[0].signals === base.signals.length, 'callback runs once after a complete symbol with primitive progress counts');
const cutoff = open + 130 * MIN;
const truncated = fixture(); truncated.untilMs = cutoff; truncated.symbols.AAA.rows = truncated.symbols.AAA.rows.filter(r => r.t + MIN <= cutoff);
const full = fixture(); full.untilMs = cutoff;
const a = replay(truncated), b = replay(full);
check(JSON.stringify(a.decisions) === JSON.stringify(b.decisions), 'full future history cannot change earlier decisions');
check(JSON.stringify(a.signals) === JSON.stringify(b.signals), 'prefix replay signal identities match');
check(JSON.stringify(a.outcomes) === JSON.stringify(b.outcomes), 'outcomes respect the explicit evidence cutoff');
const poisoned = fixture(); poisoned.untilMs = cutoff;
poisoned.symbols.AAA.rows.filter(r => r.t >= cutoff).forEach(r => { r.o *= 100; r.h *= 100; r.l *= 100; r.c *= 100; });
check(JSON.stringify(replay(poisoned).decisions) === JSON.stringify(b.decisions), 'future price spike cannot alter indicators or signals');
const late = fixture(); late.symbols.AAA.eligibilityByDay[day].asOf = day + 'T10:45:27+05:30';
const lateResult = replay(late), knownAt = Date.parse(day + 'T10:45:27+05:30');
check(lateResult.decisions.filter(d => d.decisionMs < knownAt).every(d => !d.supertrendEma && d.missing.includes('eligibility')), 'dated eligibility is unavailable before fetchedAt');
check(lateResult.decisions.some(d => d.decisionMs > knownAt && d.supertrendEma), 'eligible decisions resume after actual evidence time');
for (const e of [{ eligible: true, banned: false }, { asOf: day + 'T08:30:00+05:30', eligible: true, banned: null }, { asOf: day + 'T08:30:00+05:30', eligible: true, banned: true }]) {
  const f = fixture(); f.symbols.AAA.eligibilityByDay[day] = e;
  check(replay(f).signals.length === 0, 'unknown asOf/ban or actual ban cannot produce signals');
}
const noWarm = fixture(); noWarm.symbols.AAA.rows = noWarm.symbols.AAA.rows.filter(r => r.t >= open);
check(replay(noWarm).signals.length === 0, 'insufficient warmup is not forced ready');
const noCache = fixture(); noCache.symbols.AAA.rows = [];
const missingCache = replay(noCache);
check(missingCache.signals.length === 0 && missingCache.symbolDays[0].presentMinutes === 0 && missingCache.symbolDays[0].missingMinutes === 360, 'empty cache yields explicit missing coverage and no signals');
const staleEligibility = fixture(); staleEligibility.symbols.AAA.eligibilityByDay[day].asOf = '2026-10-30T08:30:00+05:30';
check(replay(staleEligibility).signals.length === 0, 'wrong-day eligibility timestamp cannot establish current-day membership');
const gap = fixture(); gap.symbols.AAA.rows = gap.symbols.AAA.rows.filter(r => r.t !== open + 2 * MIN);
const gapResult = replay(gap);
check(gapResult.signals.length === 0 && gapResult.symbolDays[0].missingMinutes === 1, 'missing open-session minute prevents signals and remains counted');
const duplicate = fixture(); duplicate.symbols.AAA.rows.push({ ...duplicate.symbols.AAA.rows.find(r => r.t === open) });
check(replay(duplicate).signals.length === 0 && replay(duplicate).symbolDays[0].inputDiagnostics.duplicateMinutes === 1, 'duplicate minute is quarantined instead of last-write wins');
const volume = fixture(); volume.symbols.AAA.rows.find(r => r.t === open).v = null;
check(replay(volume).signals.length === 0, 'unknown session volume remains null and blocks VWAP');
const zeros = fixture(); zeros.symbols.AAA.rows.filter(r => r.t >= open).forEach(r => { r.v = 0; });
check(replay(zeros).signals.length === 0, 'all-zero session volume cannot establish VWAP');
const source = fixture(); delete source.symbols.AAA.provenance;
check(replay(source).signals.length === 0, 'unverified source is not promoted to FINAL official history');
const invalid = normalizeRows([{ t: open, o: 1, h: .5, l: .1, c: 1, v: 0 }, { t: open, o: 1, h: 2, l: .1, c: 1, v: 0 }]);
check(invalid.rows.length === 0 && invalid.stats.duplicateMinutes === 1, 'invalid row followed by valid duplicate is quarantined');
const span = { tradingDay: true, openMin: 555, closeMin: 915, special: false };
const index = normalizeRows(fixture().symbols.AAA.rows).index;
const signal = { signalId: 'test', symbol: 'AAA', day, kind: 'TEST', direction: 'UP', decisionMs: open + 21 * MIN + 5000 };
const outcome = underlyingOutcome(signal, index, span);
check(Date.parse(outcome.entryAt) === open + 22 * MIN, '09:36:05 decision measures from09:37 open, never09:36 open');
check(outcome.horizons[9].exitAt === new Date(open + 31 * MIN).toISOString() && outcome.horizons[9].status === 'MEASURED', 'nine complete minute horizon uses09:45 close at09:46');
const missing = new Map(index); missing.delete(open + 25 * MIN);
check(underlyingOutcome(signal, missing, span).horizons[9].reason === 'MISSING_CONTIGUOUS_MINUTE', 'intermediate missing prices invalidate markout');
const noEntry = new Map(index); noEntry.delete(open + 22 * MIN);
check(underlyingOutcome(signal, noEntry, span).entryPrice === null, 'missing earliest entry is not delayed to a favorable price');
check(underlyingOutcome({ ...signal, direction: 'DOWN' }, index, span).horizons[9].directionalPct === -outcome.horizons[9].directionalPct, 'PUT label measures bearish underlying sign only');
check(underlyingOutcome({ ...signal, decisionMs: open + 354 * MIN + 5000 }, index, span).horizons[9].reason === 'HORIZON_OUTSIDE_SESSION', 'markout does not cross session end');
check(underlyingOutcome(signal, index, { ...span, special: true }).entryPrice === null, 'special-session outcome is explicitly refused');
for (const change of [f => { f.days = ['2026-02-30']; }, f => { f.days.push(day); }, f => { f.symbols.NIFTY = f.symbols.AAA; }, f => { delete f.config; }, f => { f.untilMs = NaN; }, f => { f.onSymbol = true; }, f => { f.onSymbol = () => Promise.resolve(); }]) {
  const f = fixture(); change(f); let threw = false; try { replay(f); } catch (_) { threw = true; } check(threw, 'malformed protocol input rejected');
}
console.log(`stock-weekly-replay: ${count} checks PASS (synthetic, no I/O or broker)`);
