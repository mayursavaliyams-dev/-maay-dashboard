'use strict';
// STEP 3b FINAL + evening report (pure, INFO_ONLY). No I/O, no network.
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// 15:35 reconcile of one signal vs the OFFICIAL close of the same bar: KEPT / CHANGED / REJECTED.
// Alerts already sent are never withdrawn; this only labels the outcome.
function finalReconcile(sig, officialClose) {
  if (!sig || sig.stage === 'PROVISIONAL') return { final: 'REJECTED', reason: 'NEVER_CONFIRMED' };
  if (sig.stage === 'REJECTED') return { final: 'REJECTED', reason: (sig.history.at(-1) || {}).reason || 'REJECTED' };
  if (!isNum(officialClose)) return { final: 'CHANGED', reason: 'OFFICIAL_MISSING' };
  const crossed = (sig.side === 'UP' && officialClose > sig.triggerPrice) || (sig.side === 'DOWN' && officialClose < sig.triggerPrice);
  return crossed ? { final: 'KEPT', officialClose } : { final: 'REJECTED', reason: 'OFFICIAL_NOT_CROSSED', officialClose };
}
const pct = (arr, q) => { const d = arr.filter(isNum).sort((a, b) => a - b); return d.length ? d[Math.min(d.length - 1, Math.floor(q * d.length))] : null; };
// signals: tracker.signals with optional sig.final (from finalReconcile). oldDelayMs: old scanner delay for comparison.
function summarize(signals, { oldDelayMs = null } = {}) {
  const by = { PROVISIONAL: 0, CONFIRMED: 0, VERIFIED: 0, REJECTED: 0 };
  const fin = { KEPT: 0, CHANGED: 0, REJECTED: 0 };
  const verifyDelays = [], gained = [];
  for (const s of signals || []) {
    by[s.stage] = (by[s.stage] || 0) + 1;
    if (s.final && s.final.final) fin[s.final.final]++;
    const h = (n) => s.history.find((x) => x.stage === n);
    const c = h('CONFIRMED'), v = h('VERIFIED'), p = h('PROVISIONAL');
    if (c && v) verifyDelays.push(v.at - c.at);
    if (p && c) gained.push(c.at - p.at);   // time PROVISIONAL showed before the bar close confirmed it
  }
  const decided = fin.KEPT + fin.CHANGED + fin.REJECTED;
  return {
    total: (signals || []).length, byStage: by, final: fin,
    keptPct: decided ? Math.round((fin.KEPT / decided) * 1000) / 10 : null,   // null = no FINAL run yet, never 0
    verifyDelayMs: { p50: pct(verifyDelays, 0.5), p90: pct(verifyDelays, 0.9), n: verifyDelays.length },
    provisionalLeadMs: { p50: pct(gained, 0.5), p90: pct(gained, 0.9), n: gained.length },
    oldScannerDelayMs: oldDelayMs,
  };
}
module.exports = { finalReconcile, summarize };
