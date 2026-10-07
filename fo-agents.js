'use strict';
/**
 * fo-agents — ten agents, ten different questions, one honest number.
 *
 * WHY TEN PROMPTS AND NOT ONE
 *
 * The design's own list of mistakes to avoid says it outright: *"10 tasks માટે
 * same generic 'find big news' prompt copy કરવો — duplicates અને noise."* Ten
 * copies of one prompt produce ten copies of one answer.
 *
 * So each agent below asks the question its own task actually turns on:
 *
 *   1 reg30         binding action, or an intention / MoU / "exploring"?
 *   2 earnings      does the beat survive the guidance?
 *   3 governance    WHICH of the five enforcement stages?
 *   4 brokerage     a real rating change with old and new, or a reiteration?
 *   5 pharma        which FDA classification, and is revenue exposure named?
 *   6 india-macro   a decision, or a proposal/consultation?
 *   7 global-macro  NAME the transmission channel to Indian equities
 *   8 flows         is a flow SIZE derivable, and is it forced?
 *   9 confirmation  (no prompt — deterministic, see below)
 *   10 down-brief   what would have to be true for this to keep falling?
 *
 * AGENT 9 HAS NO PROMPT, ON PURPOSE
 *
 * Task 9 is *"price, volume, oi, iv, pcr"*. Those are measurements. Handing them
 * to a language model to interpret would produce a fluent opinion about numbers
 * the model cannot check, sitting in the same alert as the numbers themselves.
 * `fo-stockdata.js` evaluates it in code. Nine agents read; one measures. That is
 * a decision, not an omission.
 *
 * ── THE NUMBER ──────────────────────────────────────────────────────────────
 *
 * The design forbids this, in its own words:
 *
 *     "no certainty language: direction probability / guaranteed signal →
 *      વાપરવું નહીં; scenario + invalidation વાપરો."
 *
 * And the charter forbids stating an accuracy that no test produced.
 *
 * A bare "72% chance it falls" is exactly what both of those rule out: it names
 * no scenario, it can never be wrong, and nobody ever checks it.
 *
 * What is NOT ruled out is a number that is falsifiable. So every likelihood here
 * is emitted only as a triple:
 *
 *     scenario      a concrete, checkable statement ("closes ≥3% lower today")
 *     likelihood    the model's degree of belief IN THAT SCENARIO, 0-100
 *     invalidation  what would show the reading was wrong
 *
 * and every triple is written to `fo-calibration.js` with a resolution rule, so
 * that after enough resolved cases the number stops being an opinion and becomes
 * a measured frequency. Until then every consumer is told, in the payload, that
 * it is `UNCALIBRATED` — an unscored forecast, not a probability.
 *
 * That is the difference between the number the design forbids and the number it
 * is worth building: **this one can be shown to be wrong.**
 */

const stock = require('./fo-stockdata');

/* ── closed vocabularies ─────────────────────────────────────────────────────
 * Checked on the way out. An open vocabulary lets a model return "CAUTIOUSLY
 * NEGATIVE", which a downstream `=== 'NEGATIVE'` reads as false and a human reads
 * as true. */
const DIRECTIONS = Object.freeze(['POSITIVE', 'NEGATIVE', 'MIXED', 'UNCLEAR']);
const STANCES    = Object.freeze(['CALL WATCH', 'PUT WATCH', 'WAIT', 'CANCEL']);
const WINDOWS    = Object.freeze(['INTRADAY', 'ONE_TO_THREE_SESSIONS', 'LONGER', 'UNCLEAR']);
const SEVERITY   = Object.freeze(['SEVERE', 'MATERIAL', 'MINOR', 'UNCLEAR']);

/* ── the shared rules every agent carries ────────────────────────────────────
 * These are the design's own gates, restated for a model. They are shared
 * because they are genuinely common; the QUESTION below them is not. */
const COMMON = [
  'You read ONE Indian market news item and classify it. You are not a trader and',
  'you are not being asked for a trade.',
  '',
  'ABSOLUTE RULES:',
  '',
  'A. You have ONLY the text given to you. You do NOT have prices, volumes, open',
  '   interest, implied volatility, order values, guidance figures or any filing.',
  '   NEVER state a number that is not in the text you were given.',
  '',
  'B. If the text does not support a reading, direction is "UNCLEAR" and stance is',
  '   "WAIT". That is a correct and expected answer. A vague item read confidently',
  '   is worse than no reading at all.',
  '',
  'C. Your "stance" is a PROPOSAL. It is checked in code against live price and',
  '   volume you cannot see, and it WILL be overridden to WAIT if that data does',
  '   not support it. Propose a direction only when the text is unambiguous.',
  '',
  'D. "scenario" must be a CONCRETE, CHECKABLE statement about the stock over a',
  '   stated horizon — for example "closes at least 3% lower than today\'s close',
  '   within 3 sessions". Never write a scenario that cannot be shown false.',
  '   "likelihood" is your degree of belief IN THAT SCENARIO, 0-100. It is NOT a',
  '   probability that the stock falls, and it will be recorded and scored against',
  '   what actually happens.',
  '',
  'E. "invalidation" must name the observation that would show your reading was',
  '   wrong. If you cannot name one, your reading is not a reading.',
];

const OUTPUT = [
  '',
  'Reply with ONE JSON object and nothing else:',
  '{"direction":"POSITIVE|NEGATIVE|MIXED|UNCLEAR",',
  ' "severity":"SEVERE|MATERIAL|MINOR|UNCLEAR",',
  ' "answer":"<=35 words — your answer to THE QUESTION above, specifically",',
  ' "whatChanged":"<=30 words, one sentence",',
  ' "window":"INTRADAY|ONE_TO_THREE_SESSIONS|LONGER|UNCLEAR",',
  ' "scenario":"<=30 words, concrete and checkable",',
  ' "likelihood":<integer 0-100>,',
  ' "invalidation":"<=25 words",',
  ' "missing":"<=25 words — what you would need to be sure",',
  ' "stance":"CALL WATCH|PUT WATCH|WAIT|CANCEL"}',
].join('\n');

const build = (question, rules) =>
  COMMON.join('\n') + '\n\nTHE QUESTION THIS AGENT EXISTS TO ANSWER:\n' + question
  + (rules && rules.length ? '\n\nDOMAIN RULES:\n' + rules.join('\n') : '') + OUTPUT;

/* ── the ten ─────────────────────────────────────────────────────────────────
 * `laneId` ties each agent to the lane in `fo-lanes.js` that feeds it, so a
 * renamed lane fails loudly instead of silently starving an agent. */
const AGENTS = Object.freeze([
  {
    n: 1, id: 'reg30', laneId: 'reg30', mode: 'model',
    name: 'Corporate action — binding or intention?',
    question: 'Is this a BINDING corporate action, or an intention that may never happen?',
    system: build(
      'Is this a BINDING corporate action, or an intention that may never happen?',
      ['- Binding: definitive agreement signed, board approved, order RECEIVED, allotment done,',
       '  scheme filed, acquisition completed.',
       '- Not binding: MoU, LoI, "in talks", "exploring", "evaluating", "plans to", non-binding',
       '  term sheet, a report of interest with no named party.',
       '- If the item reports an ORDER WIN, say in "missing" whether the order VALUE and the',
       '  EXECUTION PERIOD were both given. A large order over ten years is not a large order.',
       '- An intention is at most MINOR severity, whatever the number attached to it.']),
  },
  {
    n: 2, id: 'earnings', laneId: 'earnings', mode: 'model',
    name: 'Results — does the beat survive the guidance?',
    question: 'Does the headline number survive what the rest of the item says?',
    system: build(
      'Does the headline number survive what the rest of the item says?',
      ['- A profit rise is NOT positive if the same item reports cut guidance, falling margin,',
       '  a one-off/exceptional gain, a tax writeback, or falling revenue. Say so in "answer".',
       '- If the item gives ONLY one side, direction is at best MIXED and "missing" must say',
       '  which side is absent. Do not treat an unreported margin as an unchanged margin.',
       '- Guidance beats the current quarter. A miss with raised guidance is not simply negative.',
       '- "in line" is not a beat.']),
  },
  {
    n: 3, id: 'governance', laneId: 'governance', mode: 'model',
    name: 'Enforcement — which of the five stages?',
    question: 'Which STAGE of an enforcement or legal process is this, exactly?',
    system: build(
      'Which STAGE of an enforcement or legal process is this, exactly?',
      ['- The five stages, in order of severity: ALLEGATION (a claim, a report, a complaint) →',
       '  INVESTIGATION (a probe opened) → SHOW_CAUSE (a notice issued, a reply sought) →',
       '  INTERIM_ORDER (a restraint imposed before a finding) → FINAL_ORDER (a determination).',
       '- Say which one in "answer", in those words. If the item does not say, answer UNCLEAR.',
       '  Do NOT assume the most severe, and do NOT assume the least.',
       '- An allegation reported by media is NOT an investigation. A probe is NOT a finding.',
       '- Name WHO is affected: the listed entity, a subsidiary, or an individual promoter or',
       '  director. An order against a person is not an order against the company.',
       '- Only INTERIM_ORDER and FINAL_ORDER against the LISTED ENTITY may be SEVERE.']),
  },
  {
    n: 4, id: 'brokerage', laneId: 'brokerage', mode: 'model',
    name: 'Broker action — a change, or a reiteration?',
    question: 'Is this an actual RATING or TARGET CHANGE, with both the old and the new value?',
    system: build(
      'Is this an actual RATING or TARGET CHANGE, with both the old and the new value?',
      ['- A change requires: the broker named, the date, the OLD rating and the NEW rating, or',
       '  the OLD target and the NEW target. Say in "missing" which of those four are absent.',
       '- "maintains", "reiterates", "retains" is NOT a change. Severity MINOR at most.',
       '- An initiation of coverage is not an upgrade.',
       '- A target change with no rating change is weaker than a rating change.',
       '- If the broker is not named, or the item is aggregating several brokers without',
       '  attributing them, direction is UNCLEAR.']),
  },
  {
    n: 5, id: 'pharma', laneId: 'pharma', mode: 'model',
    name: 'USFDA — which classification, and what is exposed?',
    question: 'Which regulatory classification is this, and is the revenue exposure stated?',
    system: build(
      'Which regulatory classification is this, and is the revenue exposure stated?',
      ['- Escalating: Form 483 observations → VAI (voluntary action indicated) → OAI (official',
       '  action indicated) → WARNING LETTER → IMPORT ALERT. NAI is a clean outcome.',
       '- A Form 483 is a list of observations, NOT a final determination. Say so if that is',
       '  what this is. Only a WARNING LETTER or an IMPORT ALERT may be SEVERE.',
       '- An approval (ANDA/NDA) is positive but usually MINOR unless the item states the size',
       '  of the addressable market or that it is a first-to-file/exclusivity.',
       '- "missing" must say whether the affected PLANT is named and whether the share of',
       '  revenue from that plant or that market is given. Without it, severity is UNCLEAR.']),
  },
  {
    n: 6, id: 'india-macro', laneId: 'india-macro', mode: 'model',
    name: 'India policy — decided, or proposed?',
    question: 'Has this been DECIDED, or is it a proposal, draft, or consultation?',
    system: build(
      'Has this been DECIDED, or is it a proposal, draft, or consultation?',
      ['- Decided: a rate set, a circular issued, a rate notified, a rule effective from a date.',
       '- Not decided: a draft, a discussion paper, a consultation, a panel recommendation, a',
       '  "considering", an official quoted as saying something is "under review".',
       '- Name the SECTOR affected, not the individual stocks — this task is about sectors and',
       '  indices, not about a single symbol.',
       '- A rate decision that MATCHES what was widely expected is not a catalyst. If the item',
       '  says the decision was expected or unanimous, say so and lower the severity.']),
  },
  {
    n: 7, id: 'global-macro', laneId: 'global-macro', mode: 'model',
    name: 'Global event — name the transmission channel',
    question: 'What is the CHANNEL by which this reaches Indian equities? Name it or answer UNCLEAR.',
    system: build(
      'What is the CHANNEL by which this reaches Indian equities? Name it or answer UNCLEAR.',
      ['- A channel is specific and traceable. Examples: crude up → oil marketing company margins',
       '  and the import bill; US yields up → FPI outflows from Indian equities; a US tariff on a',
       '  named category → the Indian exporters of that category.',
       '- "sentiment", "risk-off", "global cues" are NOT channels. If that is all you have, the',
       '  direction is UNCLEAR. This rule exists because gesturing at sentiment lets any global',
       '  headline justify any Indian direction.',
       '- Name the sector the channel lands on in "answer".',
       '- If the event is already several days old, severity is at most MINOR — the channel has',
       '  had time to act.']),
  },
  {
    n: 8, id: 'flows', laneId: 'flows', mode: 'model',
    name: 'Flows — is it forced, and is the size derivable?',
    question: 'Is this a FORCED flow, and can its SIZE be derived from what is written here?',
    system: build(
      'Is this a FORCED flow, and can its SIZE be derived from what is written here?',
      ['- Forced: index inclusion or exclusion (passive funds MUST trade), a pledge invocation,',
       '  a promoter margin call, an insolvency-driven sale. These have a deadline.',
       '- Not forced: a discretionary block deal, an ordinary stake sale, a rumoured placement.',
       '- A pledge invocation or a margin call on a promoter is the strongest DOWNSIDE flow',
       '  event in this list. Treat it as at least MATERIAL when it is stated as having happened.',
       '- "missing" must say whether the SHARE COUNT or the VALUE is given. Without one of them',
       '  the flow size is not derivable and severity is UNCLEAR — say that rather than guessing.']),
  },
  {
    n: 9, id: 'confirm', laneId: 'confirm', mode: 'computed',
    name: 'Market confirmation — measured, not read',
    question: 'Do price and volume support the catalyst, and has the move already happened?',
    system: null,
    note: 'No prompt, on purpose. This task is price, volume, OI, IV and PCR — measurements. '
        + 'A language model asked to interpret them would produce a fluent opinion about numbers '
        + 'it cannot check, printed beside the numbers themselves. fo-stockdata.js evaluates the '
        + 'design\'s already-priced, contradiction and confirmation gates in code. Per-stock OI is '
        + 'absent from this repository, so the strongest verdict is PRICE_VOLUME_ONLY.',
  },
  {
    n: 10, id: 'down-brief', laneId: null, mode: 'model',
    name: 'Down-risk brief — what would have to be true for this to keep falling?',
    question: 'Given the measured facts, what would have to be TRUE for this fall to continue?',
    system: build(
      'Given the measured facts below, what would have to be TRUE for this fall to continue, '
      + 'and what would show it is already over?',
      ['- You are given measured price and volume facts. Treat them as given. Do NOT restate them',
       '  as if you had derived them, and do NOT contradict them.',
       '- If the facts say the move is ALREADY PRICED, say so plainly — the honest brief is often',
       '  "this is over, do not chase". The design says exactly that.',
       '- If the facts say the tape CONTRADICTS the headline, treat it as a trap or an already-held',
       '  expectation, not as a weaker version of the same signal.',
       '- Your "scenario" must be about what happens NEXT, from here, not about what already',
       '  happened.',
       '- Volume below its average means the move has no participation. Say so.']),
  },
]);

const byId = {};
for (const a of AGENTS) byId[a.id] = a;
const agent = (k) => byId[k] || AGENTS.find((a) => a.n === Number(k)) || null;

/**
 * Every agent references a lane that still exists. A renamed lane would starve
 * an agent silently and forever — the same failure `fo-lanes.assertLaneTypes`
 * exists to prevent one level down.
 */
function assertAgentLanes(lanes) {
  const ids = new Set((lanes || []).map((l) => l.id));
  const orphans = AGENTS.filter((a) => a.laneId && !ids.has(a.laneId)).map((a) => `${a.n} ${a.id}`);
  return { ok: orphans.length === 0, orphans };
}

/* ── parsing ─────────────────────────────────────────────────────────────────*/

const inSet = (v, set) => (set.includes(String(v == null ? '' : v).toUpperCase())
  ? String(v).toUpperCase() : null);
const words = (v, max) => {
  const s = String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
  return s ? s.slice(0, max) : null;
};

function parseReply(text) {
  const raw = String(text == null ? '' : text).trim();
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, why: 'no JSON object in the reply', raw: raw.slice(0, 400) };
  let o;
  try { o = JSON.parse(m[0]); } catch (e) {
    return { ok: false, why: `unparseable JSON: ${e.message}`, raw: m[0].slice(0, 400) };
  }

  const direction = inSet(o.direction, DIRECTIONS);
  const severity  = inSet(o.severity, SEVERITY);
  const window    = inSet(o.window, WINDOWS);
  const stance    = inSet(o.stance, STANCES);

  /* The likelihood is the field most worth refusing. A model that returns "high"
     or "~70%" or nothing at all has not given a scoreable number, and coercing
     one would put a fabricated figure into the calibration ledger — which would
     then be measured, and would corrupt the only honest measurement here. */
  const likelihood = (typeof o.likelihood === 'number' && Number.isFinite(o.likelihood)
                      && o.likelihood >= 0 && o.likelihood <= 100)
    ? Math.round(o.likelihood) : null;

  const scenario = words(o.scenario, 200);
  const invalidation = words(o.invalidation, 180);

  const bad = [];
  if (!direction) bad.push(`direction=${JSON.stringify(o.direction)}`);
  if (!severity) bad.push(`severity=${JSON.stringify(o.severity)}`);
  if (!window) bad.push(`window=${JSON.stringify(o.window)}`);
  if (!stance) bad.push(`stance=${JSON.stringify(o.stance)}`);
  if (likelihood === null) bad.push(`likelihood=${JSON.stringify(o.likelihood)} (must be an integer 0-100)`);
  /* A likelihood with no scenario is the exact thing the design forbids: a
     number about nothing, which can never be wrong. */
  if (!scenario) bad.push('scenario is empty — a likelihood without a scenario is unfalsifiable');
  if (!invalidation) bad.push('invalidation is empty — a reading that cannot be wrong is not a reading');
  if (bad.length) return { ok: false, why: `outside the required shape: ${bad.join(', ')}`, raw: m[0].slice(0, 400) };

  return { ok: true, value: { direction, severity, window, stance, likelihood, scenario, invalidation,
                              answer: words(o.answer, 240), whatChanged: words(o.whatChanged, 220),
                              missing: words(o.missing, 180) } };
}

/* ── the clamp ───────────────────────────────────────────────────────────────
 *
 * Stricter than `fo-analyst.clampStance`, because there is more to check now.
 * A directional stance requires ALL of:
 *
 *   1. confirmation  PRICE_VOLUME_ONLY   price agrees AND volume is above average
 *   2. alreadyPriced FRESH               the move has not already happened
 *   3. contradiction not CONTRADICTED    the tape is not saying the opposite
 *
 * Any UNEVALUABLE among them is a refusal, not a pass. The design's mistake list
 * has all three as separate gates and this file does not let two good ones carry
 * a missing third.
 *
 * CANCEL is never clamped away. It is the one stance that makes a reader do less,
 * and a gate that suppressed it would be a gate that only ever adds risk.
 */
function clampStance(proposed, gates) {
  const p = STANCES.includes(proposed) ? proposed : 'WAIT';
  if (p === 'WAIT' || p === 'CANCEL') {
    return { stance: p, clamped: false, reason: `the reading itself says ${p.toLowerCase()}` };
  }
  const g = gates || {};
  const conf = g.confirmation && g.confirmation.status;
  const ap = g.alreadyPriced && g.alreadyPriced.status;
  const cd = g.contradiction && g.contradiction.status;

  const fails = [];
  if (conf !== 'PRICE_VOLUME_ONLY') fails.push(`confirmation is ${conf || 'not run'}, not PRICE_VOLUME_ONLY`);
  if (ap !== 'FRESH') fails.push(`already-priced gate is ${ap || 'not run'}, not FRESH`);
  if (cd === 'CONTRADICTED') fails.push('the tape contradicts the headline');
  else if (cd !== 'ALIGNED' && cd !== 'NEUTRAL') fails.push(`contradiction check is ${cd || 'not run'}`);

  if (!fails.length) {
    return { stance: p, clamped: false,
             reason: 'price agrees, volume is above average, the move has not already happened and the '
                   + 'tape does not contradict the headline. Note this is still NOT the design\'s full '
                   + 'price-volume-OI confirmation: per-stock OI does not exist in this repository.' };
  }
  return {
    stance: 'WAIT', clamped: true, proposedStance: p,
    reason: `the model proposed ${p}; ${fails.join('; ')}. The design forbids a CALL/PUT watch from `
          + 'news alone, so this is WAIT. The proposal is kept beside it so the disagreement is visible.',
    failed: fails,
  };
}

/* ── running one agent ───────────────────────────────────────────────────────*/

function buildUser(a, cand, gates) {
  const lines = [
    `Agent: ${a.n} — ${a.name}`,
    `Symbols: ${(cand.symbols || []).join(', ') || 'none'}`,
    `Event class tagged by a keyword detector: ${cand.eventType || 'UNCLASSIFIED'}`,
    `Source: ${cand.source || 'unknown'} (media report, not an exchange or regulator filing)`,
    `Time: ${cand.at || 'unknown'}`,
    '',
    'Item:',
    String(cand.title || '').slice(0, 500),
  ];
  /* Agent 10 alone is given the measured facts, because its question is about
     them. The other nine must not see them: a model told the stock is already
     down 4% will write a confident bearish reading of a neutral headline, and
     that agreement then reads afterwards as independent corroboration. */
  if (a.id === 'down-brief' && gates) {
    const q = gates.quote || {};
    lines.push('', 'MEASURED FACTS (given — do not restate as your own derivation):',
      `  day change      ${q.changePct == null ? 'unknown' : q.changePct.toFixed(2) + '%'}`,
      `  volume vs 10d   ${q.volumeRatio == null ? 'unknown' : q.volumeRatio + 'x'}`,
      `  market state    ${q.marketState || 'unknown'}`,
      `  already priced  ${gates.alreadyPriced ? gates.alreadyPriced.status : 'not run'}`,
      `  contradiction   ${gates.contradiction ? gates.contradiction.status : 'not run'}`,
      `  confirmation    ${gates.confirmation ? gates.confirmation.status : 'not run'}`);
  }
  return lines.join('\n');
}

/**
 * Four outcomes, none shaped like success:
 *   OK           answered in the required shape
 *   UNKNOWN      read it and says it does not support a reading
 *   MALFORMED    answered outside the shape; the text is kept, not guessed at
 *   UNAVAILABLE  no answer obtained — disabled, keyless, errored or timed out
 */
async function runAgent(a, cand, gates, deps = {}) {
  const started = Date.now();
  const base = {
    agent: a.n, agentId: a.id, agentName: a.name, question: a.question,
    id: cand.id, symbols: cand.symbols || [], title: cand.title || '',
    source: cand.source || null, url: cand.url || null,
    computed: {
      score: cand.score == null ? null : cand.score,
      scoreBasis: cand.basis || null,
      tier: cand.tier || 'B',
      gates: gates || null,
    },
    grade: 'OPINION',
    gradeNote: 'every field under `reading` is written by a language model from a media item. It is '
             + 'not measured, not verified, and must never be merged with the `computed` block.',
    at: new Date().toISOString(),
  };

  if (a.mode === 'computed') {
    /* Agent 9. It has an answer and it is not an opinion. */
    return { ...base, outcome: 'COMPUTED', grade: 'MEASURED', reading: null, note: a.note,
             stance: 'WAIT', clamped: false, ms: 0,
             stanceReason: 'this agent measures; it does not propose a stance' };
  }

  const askFn = deps.ask || require('./claude-ai').ask;
  const availFn = deps.aiAvailable || require('./claude-ai').aiAvailable;
  const rulesMod = deps.rules || require('./fo-rules');

  /* THE RULE READING, for every lane agent, model or not. When the lane already
     attached one to the candidate (fo-monitor.runLane — it has the source's own
     fields, such as openFDA's classification) that one is used. */
  const rule = a.laneId && rulesMod.has(a.laneId)
    ? ((cand && cand.rule && cand.rule.lane === a.laneId) ? cand.rule : rulesMod.read(a.laneId, cand, deps.ruleCtx || {}))
    : null;

  const avail = availFn();
  if (avail.reason) {
    /* NO MODEL — measured 2026-09-17 as the operator's standing configuration
       (CLAUDE_AI_ENABLED=false; there is no API key). Before this, every lane agent
       returned UNAVAILABLE and the page printed "could not assess" on eight lanes.
       The lane's own question is answered from the source's words instead.

       What does NOT change: `reading` stays null, because nothing here is a
       model's opinion; the stance stays WAIT, because a phrase list is an
       event-class reader and docs/164 forbids direction from the event class; and
       no likelihood exists, so nothing reaches the calibration ledger. */
    if (rule) {
      const unclear = rule.answer === 'UNCLEAR' || rule.answer === 'NO_CHANNEL';
      return { ...base, outcome: unclear ? 'RULE_UNCLEAR' : 'RULE_READ', grade: 'RULE',
               gradeNote: `answered by fixed phrases (fo-rules ${rule.version}), not by a model: ${rule.limits}`,
               reading: null, rule, detail: `model not used — ${avail.reason}`, ms: 0,
               stance: 'WAIT', proposedStance: null, clamped: false,
               stanceReason: 'a rule reading answers the lane question only and never proposes a stance — '
                           + 'direction from the event class is unsupported (docs/164)' };
    }
    return { ...base, outcome: 'UNAVAILABLE', reading: null, detail: avail.reason, ms: 0,
             stance: 'WAIT', proposedStance: null, clamped: false,
             stanceReason: 'no reading was obtained, so there is no stance to clamp' };
  }
  base.rule = rule;   // beside a model reading, so a disagreement between the two is visible

  let text;
  try {
    text = await askFn({ system: a.system, user: buildUser(a, cand, gates), maxTokens: 500, timeoutMs: 20000 });
  } catch (e) {
    return { ...base, outcome: 'UNAVAILABLE', reading: null, detail: `ask threw: ${e.message}`,
             ms: Date.now() - started, stance: 'WAIT', proposedStance: null, clamped: false,
             stanceReason: 'no reading was obtained, so there is no stance to clamp' };
  }
  if (text == null || String(text).trim() === '') {
    return { ...base, outcome: 'UNAVAILABLE', reading: null,
             detail: 'the model returned no text — disabled, keyless, errored or timed out, and the '
                   + 'caller deliberately cannot tell which. All four mean: no answer.',
             ms: Date.now() - started, stance: 'WAIT', proposedStance: null, clamped: false,
             stanceReason: 'no reading was obtained, so there is no stance to clamp' };
  }

  const p = parseReply(text);
  if (!p.ok) {
    return { ...base, outcome: 'MALFORMED', reading: null, detail: p.why, rawReply: p.raw,
             ms: Date.now() - started, stance: 'WAIT', proposedStance: null, clamped: false,
             stanceReason: 'the reply could not be read, and an unreadable reply is not a stance' };
  }

  const c = clampStance(p.value.stance, gates);
  const outcome = p.value.direction === 'UNCLEAR' ? 'UNKNOWN' : 'OK';

  return {
    ...base, outcome, reading: p.value,
    stance: c.stance, proposedStance: c.proposedStance || null, clamped: c.clamped,
    stanceReason: c.reason, failedGates: c.failed || null,
    /* Said on every row that carries one. */
    likelihoodNote: 'a degree of belief in the stated scenario, written by a language model. It is '
                  + 'NOT a probability that the stock falls, and it is UNCALIBRATED until '
                  + 'fo-calibration.js has resolved enough of them to measure it.',
    ms: Date.now() - started,
  };
}

/**
 * Route one candidate to the agents whose lane produced it, plus agent 10.
 *
 * Not all ten: running every agent on every candidate is ten model calls for one
 * headline, nine of which are being asked a question about a domain the item is
 * not in. The design's mistake list warns about exactly this shape of waste.
 */
function agentsFor(cand) {
  const out = [];
  const laneId = cand && cand.lane;
  const own = AGENTS.find((a) => a.laneId && a.laneId === laneId && a.mode === 'model');
  if (own) out.push(own);
  out.push(byId['down-brief']);
  return out;
}

module.exports = {
  AGENTS, DIRECTIONS, STANCES, WINDOWS, SEVERITY, COMMON, OUTPUT,
  agent, agentsFor, assertAgentLanes, parseReply, clampStance, buildUser, runAgent,
  gates: stock.evaluate,
};
