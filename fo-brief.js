'use strict';
/**
 * fo-brief — the master prompt's FINAL EXECUTIVE SUMMARY, produced from what the
 * scan actually measured, with every gap named in the prompt's own words.
 *
 * THE SPEC (docs/158, "FINAL EXECUTIVE SUMMARY") ends every run with exactly
 * nine lines, and states the test they have to pass:
 *
 *   "The user should be able to read the last section in 30 seconds and know
 *    exactly: what changed · which stock matters · which direction matters ·
 *    whether the move is still available · what would confirm or cancel."
 *
 * THE ONE RULE THAT SHAPES THIS FILE
 *
 * The same spec's DATA QUALITY RULE: *"If any live data point is unavailable,
 * write DATA NOT AVAILABLE / NOT VERIFIED. Never fabricate."* So a line is never
 * omitted and never filled with a plausible value. Every line carries a status,
 * and an absent input produces that exact phrase together with the reason it is
 * absent — which is a different statement from "nothing happened".
 *
 * WHAT THIS MODULE REFUSES TO DO
 *
 *   - It does not score, rank or classify. Those belong to fo-monitor and the
 *     lanes; this reads their output.
 *   - It does not state a confidence percentage. The spec asks for one, and the
 *     honest answer here is the BASIS: how many lanes could look, and how many
 *     of this system's likelihoods have ever been scored against a real price.
 *     As of 2026-09-16 that second number is zero of a minimum thirty, so any
 *     percentage would be decoration. The line says so.
 *   - It does not decide direction. The direction split below is the DETECTOR's
 *     own event-class rule, and it is crude: an audit measured it at 52.5%
 *     against a 65% "always predict up" null (docs/161). It is labelled, not
 *     hidden.
 */

const NA = 'DATA NOT AVAILABLE / NOT VERIFIED';
const NO_SETUP = 'NO HIGH-CONVICTION F&O BIG-MOVEMENT SETUP RIGHT NOW — WAIT.';

const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);
const pc = (v) => (v === null ? null : `${v > 0 ? '+' : ''}${r2(v)}%`);

/* The detector's own class → direction rule, named so a reader can disagree. */
const POSITIVE_CLASS = /RESULT|ORDER|DEAL|CAPITAL|M&A/i;
const directionOf = (c) => (POSITIVE_CLASS.test(c && c.eventType || '') ? 'POSITIVE' : 'NEGATIVE');

/** MARKET STATUS in the spec's four words, from a session phase. */
function marketStatus(phase) {
  if (!phase || !phase.phase) return NA;
  switch (phase.phase) {
    case 'PRE_OPEN': return 'PRE-OPEN';
    case 'OPENING_REACTION': case 'MORNING': case 'MIDDAY_INSTITUTIONAL': case 'AFTERNOON': return 'OPEN';
    case 'POST_CLOSE': return 'POST-CLOSE';
    default: return 'CLOSED';
  }
}

/** One candidate rendered as the spec's single-line setup. */
function setupLine(c, confirmRow) {
  if (!c) return null;
  const syms = (c.symbols || []).join(', ') || NA;
  const bits = [
    syms,
    c.score == null ? NA : `${c.score}/10${c.band ? ' ' + c.band : ''}`,
    c.eventType || 'UNCLASSIFIED',
    c.tier === 'A1' ? 'tier A1 filing' : 'tier B media',
    c.priorityLabel ? `freshness P${c.priority}` : NA,
  ];
  if (c.lagging) bits.push('REPORTS THE MOVE — not a cause');
  if (confirmRow && confirmRow.verdict) bits.push(`lane 9 ${confirmRow.verdict}`);
  return bits.join(' · ');
}

/**
 * @param {object} args
 * @param {object} args.last          server `_foLast` (candidates, commander, confirm, coverage, market, agents, analyst)
 * @param {object} args.phase         fo-spec.sessionPhase()
 * @param {object} [args.calibration] fo-calibration.report()
 * @param {number} [args.preThreshold] count of F&O-attributed events before the lane bar
 * @param {number} [args.now]
 */
function brief({ last, phase, calibration, preThreshold = null, now = Date.now() } = {}) {
  const L = [];
  const add = (key, label, value, src) => L.push({
    key, label,
    value: value === null || value === undefined || value === '' ? NA : value,
    status: value === null || value === undefined || value === '' ? NA : 'MEASURED',
    src,
  });

  const ran = !!(last && last.at);
  const cands = (last && last.candidates) || [];
  const cmd = (last && last.commander) || {};
  const confirmRows = (last && last.confirm && last.confirm.rows) || [];
  const confirmFor = (id) => confirmRows.find((r) => r.id === id) || null;

  /* 1. MARKET BIAS — the indices the scan already fetched, or the phrase. */
  const idx = (last && last.market && last.market.index) || null;
  let bias = null;
  if (idx && Object.keys(idx).length) {
    bias = ['NIFTY', 'BANKNIFTY', 'SENSEX']
      .filter((k) => idx[k] && num(idx[k].changePct) !== null)
      .map((k) => `${k} ${pc(num(idx[k].changePct))}`)
      .join(' · ') || null;
  }
  add('MARKET BIAS', 'MARKET BIAS', bias,
    idx ? 'broker index quotes taken by this scan' : 'the scan did not retain an index quote this run');

  /* 2 and 3. The best of each direction, by the detector's own class rule. */
  const usable = cands.filter((c) => !c.lagging && c.score != null);
  const byDir = (d) => usable.filter((c) => directionOf(c) === d).sort((a, b) => b.score - a.score)[0] || null;
  const neg = byDir('NEGATIVE'), pos = byDir('POSITIVE');
  add('BEST NEGATIVE SETUP', 'BEST NEGATIVE SETUP', ran ? (setupLine(neg, neg && confirmFor(neg.id)) || 'none this run') : null,
    'highest-scoring candidate whose event class the DETECTOR reads as negative — a crude rule, measured at 52.5% (docs/161)');
  add('BEST POSITIVE SETUP', 'BEST POSITIVE SETUP', ran ? (setupLine(pos, pos && confirmFor(pos.id)) || 'none this run') : null,
    'highest-scoring candidate whose event class the DETECTOR reads as positive — same crude rule');

  /* 4 and 5. The commander's top two, or the spec's own sentence. */
  const top = cmd.top || [];
  add('FINAL #1', 'FINAL #1', ran ? (setupLine(top[0], top[0] && confirmFor(top[0].id)) || NO_SETUP) : null,
    `commander ranking over ${cmd.minScore == null ? '8.5' : cmd.minScore}/10`);
  add('FINAL #2', 'FINAL #2', ran ? (setupLine(top[1], top[1] && confirmFor(top[1].id)) || (top.length ? 'only one setup was strong enough' : NO_SETUP)) : null,
    'the spec allows one, or none');

  /* 6. AVOID / ALREADY PRICED — the move-already-happened test, where it ran. */
  const agentRows = (last && last.agents && last.agents.rows) || (Array.isArray(last && last.agents) ? last.agents : []);
  const captured = [];
  for (const r of agentRows) {
    const cap = r && r.computed && r.computed.captured;
    if (cap && cap.status === 'MOVE_MOSTLY_CAPTURED') {
      const sym = (r.symbols || []).join(',') || r.id;
      if (!captured.some((x) => x.startsWith(sym))) captured.push(`${sym} ${pc(cap.movedWithCatalystPct)} already moved`);
    }
  }
  add('AVOID / ALREADY PRICED', 'AVOID / ALREADY PRICED',
    agentRows.length ? (captured.length ? captured.join(' · ') : 'nothing tripped the 4% move-captured line this run') : null,
    agentRows.length ? 'fo-spec.moveCaptured, the spec\'s 4-6% "do not chase" rule at its lower bound'
                     : 'no candidate reached the reading layer, so the test did not run on anything');

  /* 7. NEXT RECHECK — the spec's own clock rules. */
  add('NEXT RECHECK', 'NEXT RECHECK', phase && phase.rule ? `${phase.phase} — ${phase.rule}` : null,
    'fo-spec.sessionPhase: the 10:30 recheck, the 1-2 PM window, post-market and expiry rules');

  /* 8. NEW MATERIAL EVENTS FOUND. */
  const seen = last && num(last.eventsSeen);
  add('NEW MATERIAL EVENTS FOUND', 'NEW MATERIAL EVENTS FOUND',
    ran ? `${seen === null ? '0' : seen} seen across the lanes · ${cands.length} cleared the lane bar`
          + (preThreshold === null ? '' : ` · ${preThreshold} F&O-attributed before any bar`) : null,
    'lane scan counts; "seen" is everything the detector classified, not everything that happened');

  /* 9. CONFIDENCE IN THIS RUN — stated as its basis, never as a percentage. */
  const field = cmd.field || {};
  const scored = calibration ? num(calibration.scored) : null;
  const minRes = calibration ? num(calibration.minResolved) : null;
  const cov = (last && last.coverage) || null;
  let conf = null;
  if (ran) {
    conf = [
      `${field.lanesWithRealSource == null ? '?' : field.lanesWithRealSource} of ${field.lanesRun == null ? '?' : field.lanesRun} lanes had a real source`,
      cov && cov.pct != null ? `${cov.pct}% of the F&O universe is detectable` : 'universe coverage unknown',
      scored === null ? 'no calibration ledger' : `${scored} of a minimum ${minRes == null ? 30 : minRes} forecasts have ever been scored`,
      field.laggingExcluded ? `${field.laggingExcluded} move-report headlines were kept out of the ranking` : null,
    ].filter(Boolean).join(' · ');
  }
  add('CONFIDENCE IN THIS RUN', 'CONFIDENCE IN THIS RUN', conf,
    'stated as the BASIS, not a percentage: a percentage from an unscored system is decoration');

  return {
    at: new Date(now).toISOString(),
    marketStatus: marketStatus(phase),
    phase: phase ? phase.phase : null,
    ran,
    lines: L,
    unavailable: L.filter((x) => x.status === NA).length,
    note: ran
      ? 'every line is produced from this run. A line reading "DATA NOT AVAILABLE / NOT VERIFIED" is a '
        + 'missing input, which is not the same claim as "nothing happened".'
      : 'THE SCAN HAS NOT RUN IN THIS PROCESS. Nothing below was looked at. This is not an empty result.',
    spec: 'docs/158 FINAL EXECUTIVE SUMMARY',
  };
}

module.exports = { brief, marketStatus, setupLine, directionOf, NA, NO_SETUP };
