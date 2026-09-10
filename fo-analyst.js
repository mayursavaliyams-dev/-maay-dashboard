'use strict';
/**
 * fo-analyst — the reading layer over the ten lanes.
 *
 * WHAT THIS IS FOR
 *
 * Lanes 1-8 (`fo-lanes.js`) match keywords against media headlines and score
 * them with a disclosed heuristic. That finds *candidates*. It cannot do the
 * three things the design actually asks for:
 *
 *   - tell an ALLEGATION from an INTERIM ORDER from a FINAL FINDING (task 3)
 *   - refuse to read "profit jumps 40%" as bullish when guidance was cut (task 2)
 *   - explain a TRANSMISSION CHANNEL from a global event to Indian equities (task 7)
 *
 * Each is a judgement about language. A language model can attempt them. So this
 * file asks one, in a fixed shape, and grades every word it returns [OPINION].
 *
 * WHAT THIS IS NOT FOR, AND THE LINE THAT IS DRAWN IN CODE
 *
 * The design's own task 9: **"Never create a CALL/PUT watch from news alone."**
 *
 * A model asked for a stance will produce one. It is agreeable, it has been
 * handed a dramatic headline, and WAIT is the least satisfying of the three
 * answers. Telling it "only say CALL WATCH if confirmed" moves the guarantee
 * into a prompt, and a prompt is not a guarantee.
 *
 * So the model's stance is read as a PROPOSAL and then clamped by
 * `clampStance()` against the computed confirmation from lane 9. If the
 * derivatives did not confirm, the stance is WAIT — whatever the model said,
 * however certain it sounded. `proposedStance` is kept beside it so the
 * disagreement is visible rather than erased.
 *
 * In this repository lane 9 is index-only, so **every single-stock catalyst is
 * UNEVALUABLE and therefore clamps to WAIT.** That is not a defect in this file.
 * It is the honest consequence of not having per-stock derivatives, and the
 * number of times the clamp fires is counted so the cost of that gap shows up as
 * a number instead of as an argument in a document.
 *
 * FOUR OUTCOMES, AND NONE OF THEM IS SHAPED LIKE SUCCESS
 *
 *   OK           the model answered in the required shape
 *   UNKNOWN      it read the headline and says it does not support a reading
 *   MALFORMED    it answered outside the shape; its text is kept, not guessed at
 *   UNAVAILABLE  no answer was obtained — disabled, no key, error, or timeout
 *
 * UNAVAILABLE is not UNKNOWN and neither one is a quiet all-clear. A consumer
 * that cannot tell "the model saw nothing alarming" from "the model was never
 * asked" will eventually read the second as the first.
 */

const { ask, aiAvailable } = require('./claude-ai');

/* ── the vocabulary, closed on purpose ──────────────────────────────────────
 * Every one of these is checked on the way out. An open vocabulary lets the
 * model return "CAUTIOUSLY BULLISH", which a downstream `=== 'POSITIVE'` reads
 * as false and a human reads as true. */
const DIRECTIONS = Object.freeze(['POSITIVE', 'NEGATIVE', 'MIXED', 'UNCLEAR']);
const STANCES    = Object.freeze(['CALL WATCH', 'PUT WATCH', 'WAIT']);
const WINDOWS    = Object.freeze(['IMMEDIATE', 'SAME_SESSION', 'MULTI_DAY', 'UNCLEAR']);
const STAGES     = Object.freeze(['ALLEGATION', 'INVESTIGATION', 'SHOW_CAUSE', 'INTERIM_ORDER',
                                  'FINAL_ORDER', 'NOT_ENFORCEMENT', 'UNCLEAR']);
const CONFIDENCE = Object.freeze(['HIGH', 'MEDIUM', 'LOW']);

/* Confirmation verdicts (from `fo-monitor.confirmLane`) that permit a
 * directional stance at all. Deliberately one entry long. `MOVING` is lane 9's
 * strongest verdict; it does not emit CONFIRMED, and this file does not invent a
 * level above what lane 9 is willing to say. */
const STANCE_PERMITTING = Object.freeze(['MOVING']);

/**
 * The clamp. Code decides; the model only proposed.
 *
 * Returns the stance that will be published, the reason, and whether the model
 * was overruled. A caller cannot obtain the model's stance without also
 * obtaining the fact that it was overruled — they come from the same call.
 */
function clampStance(proposed, confirmVerdict) {
  const p = STANCES.includes(proposed) ? proposed : 'WAIT';
  if (p === 'WAIT') {
    return { stance: 'WAIT', clamped: false, reason: 'the reading itself says wait' };
  }
  if (STANCE_PERMITTING.includes(confirmVerdict)) {
    return { stance: p, clamped: false,
             reason: `derivatives confirmation is ${confirmVerdict}, so a directional watch is permitted` };
  }
  return {
    stance: 'WAIT',
    clamped: true,
    proposedStance: p,
    reason: `the model proposed ${p}; confirmation is ${confirmVerdict || 'not run'}, not `
          + `${STANCE_PERMITTING.join('/')}. The design forbids a CALL/PUT watch from news alone, `
          + 'so this is WAIT. The proposal is kept beside it so the disagreement is visible.',
  };
}

/* ── the prompt ─────────────────────────────────────────────────────────────
 * Written once, as a constant, so it is reviewable as text rather than
 * assembled from fragments scattered through a function. */

const SYSTEM = [
  'You read one Indian market news headline and report what KIND of event it is.',
  'You are not a trader and you are not being asked for a trade.',
  '',
  'RULES, in order of precedence:',
  '',
  '1. You have ONLY the headline text given to you. You do NOT have prices, volumes,',
  '   open interest, implied volatility, guidance figures, order values, or any',
  '   filing. Never state one. If a number is not in the text you were given, it does',
  '   not exist for you.',
  '',
  '2. If the headline does not support a reading, direction is "UNCLEAR" and stance is',
  '   "WAIT". That is a correct and expected answer, not a failure. A vague headline',
  '   read confidently is worse than no reading at all.',
  '',
  '3. Separate the STAGE of any enforcement or regulatory matter. An allegation, an',
  '   investigation, a show-cause notice, an interim order and a final order are five',
  '   different events with five different consequences. If the headline does not say',
  '   which, the stage is "UNCLEAR" - do not assume the most severe or the least.',
  '',
  '4. For results: a headline reporting good profit is NOT positive if it also reports',
  '   weak guidance, a margin fall, or a one-off gain. If the headline reports only one',
  '   side, say so in "missing" rather than treating the other side as absent.',
  '',
  '5. For global or macro events: a reading is POSITIVE or NEGATIVE for Indian equities',
  '   only if you can name the transmission channel in "why". If you cannot name one,',
  '   direction is "UNCLEAR". Do not gesture at "sentiment".',
  '',
  '6. Your "stance" is a PROPOSAL only. It is checked against live derivatives data you',
  '   cannot see, and it will be overridden to WAIT if that data does not confirm.',
  '   Propose CALL WATCH or PUT WATCH only when the headline itself is unambiguous.',
  '',
  'Reply with ONE JSON object and nothing else:',
  '{"direction":"POSITIVE|NEGATIVE|MIXED|UNCLEAR",',
  ' "stage":"ALLEGATION|INVESTIGATION|SHOW_CAUSE|INTERIM_ORDER|FINAL_ORDER|NOT_ENFORCEMENT|UNCLEAR",',
  ' "window":"IMMEDIATE|SAME_SESSION|MULTI_DAY|UNCLEAR",',
  ' "stance":"CALL WATCH|PUT WATCH|WAIT",',
  ' "why":"<=40 words, what changed and for whom",',
  ' "missing":"<=25 words, what you would need to be sure",',
  ' "invalidation":"<=25 words, what would show this reading is wrong",',
  ' "confidence":"HIGH|MEDIUM|LOW"}',
].join('\n');

/**
 * The user half. Only facts ABOUT THE ITEM are passed. Not the score, not the
 * rank, not "this cleared the 8.5 threshold" — those are this system's own
 * heuristic outputs, and feeding them back in would have the model agree with a
 * number it cannot check, which reads afterwards as independent corroboration.
 */
function buildUser(cand, lane) {
  return [
    `Lane: ${lane && lane.name ? lane.name : 'unknown'}`,
    `Symbols: ${(cand.symbols || []).join(', ') || 'none'}`,
    `Event class as tagged by a keyword detector: ${cand.eventType || 'UNCLASSIFIED'}`,
    `Source: ${cand.source || 'unknown'} (media report, not an exchange or regulator filing)`,
    `Time: ${cand.at || 'unknown'}`,
    '',
    'Headline:',
    String(cand.title || '').slice(0, 400),
  ].join('\n');
}

const inSet = (v, set) => (set.includes(String(v == null ? '' : v).toUpperCase())
  ? String(v).toUpperCase() : null);
const words = (v, max) => {
  const s = String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
  return s ? s.slice(0, max) : null;
};

/**
 * Parse the model's reply. Anything outside the closed vocabulary is MALFORMED —
 * not coerced to a default. A silently defaulted field is a fabricated answer
 * wearing the shape of a real one.
 */
function parseReply(text) {
  const raw = String(text == null ? '' : text).trim();
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, why: 'no JSON object in the reply', raw: raw.slice(0, 400) };

  let o;
  try { o = JSON.parse(m[0]); } catch (e) {
    return { ok: false, why: `unparseable JSON: ${e.message}`, raw: m[0].slice(0, 400) };
  }

  const direction  = inSet(o.direction, DIRECTIONS);
  const stage      = inSet(o.stage, STAGES);
  const window     = inSet(o.window, WINDOWS);
  const stance     = inSet(o.stance, STANCES);
  const confidence = inSet(o.confidence, CONFIDENCE);

  const bad = [];
  if (!direction)  bad.push(`direction=${JSON.stringify(o.direction)}`);
  if (!stage)      bad.push(`stage=${JSON.stringify(o.stage)}`);
  if (!window)     bad.push(`window=${JSON.stringify(o.window)}`);
  if (!stance)     bad.push(`stance=${JSON.stringify(o.stance)}`);
  if (!confidence) bad.push(`confidence=${JSON.stringify(o.confidence)}`);
  if (bad.length) {
    return { ok: false, why: `outside the closed vocabulary: ${bad.join(', ')}`, raw: m[0].slice(0, 400) };
  }

  return { ok: true, value: { direction, stage, window, stance, confidence,
                              why: words(o.why, 260), missing: words(o.missing, 180),
                              invalidation: words(o.invalidation, 180) } };
}

/**
 * Read one candidate.
 *
 * `deps.ask` is injectable so the shape can be tested without a network call and
 * without a key — including the shapes that matter most, which are the failures.
 */
async function readCandidate(cand, lane, confirm, deps = {}) {
  const askFn = deps.ask || ask;
  const availFn = deps.aiAvailable || aiAvailable;
  const started = Date.now();

  const confirmVerdict = confirm && confirm.verdict ? confirm.verdict : null;

  /* Everything computed, present whatever the model does. If the model is
     disabled, an alert built from this is still a complete alert minus the
     reading — it never degrades into nothing at all. */
  const base = {
    id: cand.id,
    symbols: cand.symbols || [],
    title: cand.title || '',
    lane: lane ? lane.id : null,
    laneStatus: lane ? lane.status : null,
    source: cand.source || null,
    url: cand.url || null,
    /* Computed by fo-monitor, not by the model, and labelled as such. */
    computed: {
      score: cand.score == null ? null : cand.score,
      scoreBasis: cand.basis || null,
      tier: cand.tier || 'B',
      confirmation: confirmVerdict,
      confirmationReason: confirm ? confirm.reason : null,
    },
    grade: 'OPINION',
    gradeNote: 'every field under `reading` is written by a language model from a media headline. '
             + 'It is not measured, not verified, and must never be merged with the `computed` block.',
    at: new Date().toISOString(),
  };

  const avail = availFn();
  if (avail.reason) {
    return { ...base, outcome: 'UNAVAILABLE', reading: null, detail: avail.reason, ms: 0,
             stance: 'WAIT', proposedStance: null, clamped: false,
             stanceReason: 'no reading was obtained, so there is no stance to clamp' };
  }

  let text;
  try {
    text = await askFn({ system: SYSTEM, user: buildUser(cand, lane), maxTokens: 400, timeoutMs: 20000 });
  } catch (e) {
    return { ...base, outcome: 'UNAVAILABLE', reading: null, detail: `ask threw: ${e.message}`,
             ms: Date.now() - started, stance: 'WAIT', proposedStance: null, clamped: false,
             stanceReason: 'no reading was obtained, so there is no stance to clamp' };
  }

  if (text == null || String(text).trim() === '') {
    return { ...base, outcome: 'UNAVAILABLE', reading: null,
             detail: 'the model returned no text — disabled, keyless, errored or timed out, and the '
                   + 'caller deliberately cannot tell which. All four mean the same thing: no answer.',
             ms: Date.now() - started, stance: 'WAIT', proposedStance: null, clamped: false,
             stanceReason: 'no reading was obtained, so there is no stance to clamp' };
  }

  const p = parseReply(text);
  if (!p.ok) {
    return { ...base, outcome: 'MALFORMED', reading: null, detail: p.why, rawReply: p.raw,
             ms: Date.now() - started, stance: 'WAIT', proposedStance: null, clamped: false,
             stanceReason: 'the reply could not be read, and an unreadable reply is not a stance' };
  }

  const c = clampStance(p.value.stance, confirmVerdict);
  /* A model that says UNCLEAR has read the headline and declined. That is a
     different event from OK, and it is counted separately so a run of them is
     visible as "the feed is carrying noise" rather than as quiet success. */
  const outcome = p.value.direction === 'UNCLEAR' ? 'UNKNOWN' : 'OK';

  return {
    ...base,
    outcome,
    reading: p.value,
    stance: c.stance,
    proposedStance: c.proposedStance || null,
    clamped: c.clamped,
    stanceReason: c.reason,
    ms: Date.now() - started,
  };
}

/* How long a reading of one candidate is reused. A headline does not change, so
 * re-reading it says nothing new; matched to the alert dedupe window in
 * `alerts.js` so a candidate is never re-read after its alert has already been
 * suppressed as a duplicate. */
const CACHE_MS = 14 * 3600 * 1000;
const CACHE_MAX = 500;

/**
 * Read the commander's top-2. Nothing below the commander is read: a model call
 * per candidate on every 60-second tick is a cost with no ceiling, and the
 * design has a commander precisely so a small number of things get the expensive
 * treatment.
 *
 * `deps.cache` is a Map of candidate id -> { at, row }. A candidate survives for
 * hours across ticks, so without it the same unchanged headline is sent to the
 * model every 60 seconds for the rest of the session. A cached row is returned
 * with `cached: true` — a reader must be able to tell a fresh reading from an
 * old one, and a stance published under today's timestamp from a reading taken
 * this morning is exactly the kind of quiet staleness this codebase keeps
 * finding.
 *
 * UNAVAILABLE is deliberately NOT cached. It means no answer was obtained, and
 * caching it would turn a transient timeout into a whole session of silence.
 */
async function readTop(top, lanesById, confirmRows, deps = {}) {
  const list = Array.isArray(top) ? top : [];
  const cache = deps.cache instanceof Map ? deps.cache : null;
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  const rows = [];
  let reused = 0;
  let called = 0;

  for (const c of list) {
    const hit = cache ? cache.get(c.id) : null;
    if (hit && now - hit.at < CACHE_MS) {
      /* The confirmation is recomputed every tick from live quotes, so the CLAMP
         is re-applied to the cached reading rather than the cached stance being
         reused. A reading is durable; a confirmation is not. */
      const conf = (confirmRows || []).find((r) => r.id === c.id) || null;
      const verdict = conf && conf.verdict ? conf.verdict : null;
      const re = hit.row.reading ? clampStance(hit.row.reading.stance, verdict)
                                 : { stance: 'WAIT', clamped: false,
                                     reason: 'no reading was obtained, so there is no stance to clamp' };
      rows.push({ ...hit.row, cached: true, readAt: hit.row.at,
                  computed: { ...hit.row.computed, confirmation: verdict,
                              confirmationReason: conf ? conf.reason : null },
                  stance: re.stance, proposedStance: re.proposedStance || null,
                  clamped: re.clamped, stanceReason: re.reason });
      reused++;
      continue;
    }

    const lane = (lanesById && lanesById[c.lane]) || null;
    const conf = (confirmRows || []).find((r) => r.id === c.id) || null;
    const row = await readCandidate(c, lane, conf, deps);
    called++;
    if (cache && row.outcome !== 'UNAVAILABLE') {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(c.id, { at: now, row });
    }
    rows.push({ ...row, cached: false });
  }

  const tally = { OK: 0, UNKNOWN: 0, MALFORMED: 0, UNAVAILABLE: 0 };
  for (const r of rows) tally[r.outcome] = (tally[r.outcome] || 0) + 1;

  return {
    rows,
    tally,
    modelCalls: called,
    reusedReadings: reused,
    /* The count that turns the missing per-stock derivatives feed into a number
       instead of a paragraph in a document. */
    clampedToWait: rows.filter((r) => r.clamped).length,
    note: 'readings are [OPINION] from a language model over Tier B media headlines. '
        + 'A stance of WAIT is the default and the common case: this repository carries an INDEX '
        + 'option chain only, so a single-stock catalyst can never reach the confirmation that '
        + 'would permit a directional watch.',
  };
}

/**
 * The design's Universal Alert Format, rendered from a read row.
 *
 * Computed facts and model opinion sit in separate blocks with the boundary
 * printed between them, because the one thing a reader must never have to guess
 * is which half of an alert was measured.
 */
function formatAlert(row) {
  const r = row.reading;
  const lines = [
    `${(row.symbols || []).join(', ')} — ${row.title}`,
    '',
    'MEASURED',
    '  F&O                ELIGIBLE (gated against the broker contract master)',
    `  score              ${row.computed.score == null ? 'n/a' : row.computed.score}/10 — `
      + `${row.computed.scoreBasis || 'disclosed heuristic, not a probability'}`,
    `  source tier        ${row.computed.tier} — media report, not a filing`,
    `  derivatives        ${row.computed.confirmation || 'not run'}`,
    '',
    'READING [OPINION — language model, not measured]',
  ];

  if (!r) {
    lines.push(`  ${row.outcome} — ${row.detail || 'no reading'}`);
    lines.push('  This is NOT "nothing to report". No reading was obtained.');
  } else {
    lines.push(`  direction          ${r.direction}`);
    if (r.stage && r.stage !== 'NOT_ENFORCEMENT') lines.push(`  stage              ${r.stage}`);
    lines.push(`  what changed       ${r.why || '—'}`);
    lines.push(`  reaction window    ${r.window}`);
    lines.push(`  needs              ${r.missing || '—'}`);
    lines.push(`  invalidated if     ${r.invalidation || '—'}`);
    lines.push(`  confidence         ${r.confidence}`);
  }

  lines.push('', `STANCE  ${row.stance}`);
  lines.push(`  ${row.stanceReason}`);
  if (row.clamped) lines.push(`  (the model proposed ${row.proposedStance} and was overruled)`);
  if (row.url) lines.push('', row.url);
  return lines.join('\n');
}

module.exports = {
  DIRECTIONS, STANCES, WINDOWS, STAGES, CONFIDENCE, STANCE_PERMITTING, CACHE_MS,
  SYSTEM, buildUser, parseReply, clampStance,
  readCandidate, readTop, formatAlert,
};
