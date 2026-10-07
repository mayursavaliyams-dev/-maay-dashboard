'use strict';
/**
 * fo-rules — the lanes' questions, answered from the source's own words, with no model.
 *
 * WHY THIS EXISTS
 *
 * Nine of the ten fo-agents are language-model readers. The operator runs with
 * CLAUDE_AI_ENABLED=false — deliberately: there is no API key, only a
 * subscription. Measured 2026-09-17: every lane card on /fo-monitor carried a red
 * "could not assess — model ABSENT", and every stock candidate that reached the
 * reading layer came back UNAVAILABLE. The lanes were running and reading nothing.
 *
 * Most of what those agents are asked does not need a model, because the SOURCE
 * already says it:
 *
 *   SEBI titles its orders "Ex-Parte Interim Order", "Settlement Order",
 *   "Adjudication Order" — the enforcement STAGE is the title.
 *   openFDA states the recall classification in a field.
 *   RBI files a binding direction as a "notification", and a money-market
 *   operation under a title that says exactly that.
 *   NSE states a deal's quantity and price, so its value is arithmetic.
 *   A headline that says "UBS upgrades to Buy from Neutral" has stated the old and
 *   the new rating.
 *
 * WHAT A RULE READING IS — AND IS NOT
 *
 *   It answers the LANE'S QUESTION only ("which stage?", "binding or intention?",
 *   "is the size derivable?"), from a fixed phrase list, and names the phrases
 *   that decided it. When no phrase matches, the answer is UNCLEAR — never a
 *   guess towards either end.
 *
 *   It NEVER produces a direction, a stance or a likelihood. docs/164 forbids
 *   predicting direction from the event class (59.4% against a 53.1% null on 32
 *   rows), and a rule is exactly an event-class reader. A number from a phrase
 *   list would also land in the calibration ledger looking like a belief.
 *
 *   It reads the TITLE, the same text the model agents are given, so the two can
 *   be compared on equal terms when a model is switched on.
 *
 * EVERY PHRASE BELOW WAS CHECKED AGAINST THE ARCHIVE (data/news, 64 days,
 * 2026-07-01..2026-09-17) AND THE LIVE PRIMARY FEEDS ON 2026-09-17. The traps
 * that shaped it are named where they are handled — "Crisil Ratings upgrades" is
 * not a brokerage, "Sebi drops probe" is a closure, "MOFSL" contains "OFS",
 * "support pledges" is not a share pledge, and "initial guidance" for a bond is
 * not earnings guidance.
 */

const RULES_VERSION = '2026-09-17.1';

const LIMITS = 'a fixed phrase list over the title. It answers the lane question only — never a '
  + 'direction, a stance or a likelihood (docs/164: direction from event class is unsupported).';

/* ── matching ───────────────────────────────────────────────────────────────── */

const norm = (s) => String(s == null ? '' : s)
  .replace(/[‘’′]/g, "'").replace(/[“”]/g, '"')
  .replace(/\s+/g, ' ').trim().toLowerCase();

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A phrase is matched whole: "ofs" must not fire inside "mofsl", "mou" not inside "amount". */
function matcher(list) {
  return list.map((p) => (p instanceof RegExp
    ? { label: p.source, re: new RegExp(p.source, p.flags.includes('i') ? p.flags : p.flags + 'i') }
    : { label: p, re: new RegExp(`(?:^|[^a-z0-9])${esc(p)}(?=$|[^a-z0-9])`, 'i') }));
}

/** Every phrase of `list` found in `text`, by label. */
const hits = (m, text) => m.filter((x) => x.re.test(text)).map((x) => x.label);

/**
 * Ordered answer rules: the FIRST answer with a hit decides. Lower answers that
 * also matched are returned beside it, so an item that says two things shows
 * both rather than silently losing one.
 */
function decide(order, text) {
  let answer = null; let matched = []; const also = [];
  for (const r of order) {
    const h = hits(r.m, text);
    if (!h.length) continue;
    if (answer === null) { answer = r.answer; matched = h; } else also.push({ answer: r.answer, phrases: h });
  }
  return { answer: answer || 'UNCLEAR', matched, alsoMatched: also };
}

const rule = (answer, phrases) => ({ answer, m: matcher(phrases) });

/* ── extractors — null when absent, never 0 ─────────────────────────────────── */

const toNum = (s) => { const n = Number(String(s).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };

/** "Rs 1,063 cr", "₹638-crore", "$300 million". Returns the first stated amount, or null. */
function money(title) {
  const t = String(title || '');
  let m = /(?:rs\.?|₹|inr)\s?([\d,]+(?:\.\d+)?)\s?-?\s?(crore|cr|lakh crore|lakh|bn|billion|mn|million)?\b/i.exec(t);
  if (m) {
    const v = toNum(m[1]); if (v === null) return null;
    const unit = (m[2] || '').toLowerCase();
    const crore = unit === 'lakh crore' ? v * 1e5 : unit === 'lakh' ? v / 100
      : unit === 'bn' || unit === 'billion' ? v * 100 : unit === 'mn' || unit === 'million' ? v / 10
        : unit === 'crore' || unit === 'cr' ? v : null;
    return { text: m[0].trim(), currency: 'INR', value: v, unit: unit || null, crore };
  }
  m = /\$\s?([\d,]+(?:\.\d+)?)\s?(million|billion|mn|bn)\b/i.exec(t);
  if (m) {
    const v = toNum(m[1]); if (v === null) return null;
    return { text: m[0].trim(), currency: 'USD', value: v, unit: m[2].toLowerCase(), crore: null };
  }
  return null;
}

const pctOf = (re, title) => { const m = re.exec(String(title || '')); return m ? toNum(m[1]) : null; };

/* ── lane 1 · reg30 — binding, or an intention? ─────────────────────────────── */

const REG30 = [
  /* "Paytm calls off its first-ever bonus issue proposal" read INTENTION from
     "proposal". It is a decision — the opposite one. */
  rule('CANCELLED', ['calls off', 'called off', 'scraps', 'scrapped', 'cancels', 'cancelled', 'terminates',
    'terminated', 'abandons', 'withdraws offer', 'drops plan', 'shelves', 'postpones', 'defers']),
  rule('INTENTION', ['mou', 'memorandum of understanding', 'letter of intent', 'loi', 'in talks', 'exploring',
    'evaluating', 'plans to', 'considering', 'to consider', 'proposes', 'proposal', 'non-binding', 'term sheet',
    'likely to', 'mulls', 'eyes', 'board meeting intimation']),
  rule('BINDING', ['bags', 'bagged', 'wins order', 'wins orders', 'wins contract', 'order win', 'receives order',
    'receives orders', 'received order', 'secures order', 'secures orders', 'letter of award', 'loa', 'awarded',
    'completes acquisition', 'completed acquisition', 'acquires', 'acquired', 'definitive agreement',
    'board approves', 'allots', 'allotment', 'record date', 'declares dividend', 'commissions', 'commissioned']),
];

function readReg30(ev) {
  const title = norm(ev.title);
  const d = decide(REG30, title);
  const value = money(ev.title);
  const period = /\b(?:over|within|in)\s+(\d+(?:\.\d+)?)\s+(years?|months?|quarters?)\b/i.exec(ev.title || '');
  const isOrder = /\border|contract|awarded|letter of award|\bloa\b/i.test(title);
  const missing = [];
  if (isOrder && !value) missing.push('order VALUE not stated');
  if (isOrder && !period) missing.push('EXECUTION PERIOD not stated — a large order over ten years is not a large order');
  if (d.answer === 'UNCLEAR') missing.push('no binding or intention phrase in the title');
  return { ...d, facts: { value, executionPeriod: period ? period[0] : null, isOrder }, missing };
}

/* ── lane 2 · earnings — does the headline survive the rest? ─────────────────── */

const EARNINGS = [
  /* "ICICI Bank sets initial guidance for first dollar bond" — a bond's price
     guidance, typed RESULTS by the detector because it contains "guidance". */
  rule('NOT_EARNINGS', ['dollar bond', 'bond sale', 'bond issue', 'bonds', 'bond yields', 'samurai',
    'price guidance', 'initial guidance', 'final guidance', 'bail-in']),
  /* "Infosys Q1 results LIVE: Guidance cut likely ... what brokerages expect?" is an
     EXPECTATION, not a reported cut. "loan" was in the list above until the
     archive showed it removing "SBI Q1 profit beats estimates on strong loan
     growth" — bank results talk about loans. */
  rule('PREVIEW_NOT_RESULT', ['preview', 'ahead of q1', 'ahead of q2', 'ahead of q3', 'ahead of q4',
    'ahead of results', 'likely', 'may rise', 'may fall', 'expected to', 'what to expect',
    'what brokerages expect', 'estimates for']),
  rule('GUIDANCE_CUT', ['cuts guidance', 'lowers guidance', 'trims guidance', 'reduces guidance',
    'slashes guidance', 'guidance cut', 'lowered guidance', 'cut guidance', 'cuts fy', 'lowers fy']),
  rule('GUIDANCE_RAISED', [/raises? (?:fy\d{2,4} )?guidance/, /ups (?:fy\d{2,4} )?guidance/,
    /hikes? (?:fy\d{2,4} )?guidance/, /lifts? (?:fy\d{2,4} )?guidance/, 'guidance raised', 'raised guidance']),
  rule('GUIDANCE_CHANGED_DIRECTION_NOT_STATED', ['guidance revised', 'revises guidance', 'revised guidance']),
  rule('ONE_OFF_FLAGGED', ['one-off', 'one off', 'one-time', 'one time', 'exceptional', 'exceptional item',
    'tax writeback', 'tax write-back', 'writeback', 'write-back', 'deferred tax', 'sans one-time']),
];

function readEarnings(ev) {
  const title = norm(ev.title);
  const d = decide(EARNINGS, title);
  const profit = /\b(profit|pat|net income|earnings|loss)\b/i.test(title);
  const revenue = /\b(revenue|sales|topline|top line|income from operations)\b/i.test(title);
  const margin = /\b(margin|margins|ebitda)\b/i.test(title);
  const facts = {
    sides: { profit, revenue, margin },
    profitChangePct: pctOf(/(?:profit|pat)[^%]{0,30}?(\d+(?:\.\d+)?)\s?%/i, ev.title),
    revenueChangePct: pctOf(/(?:revenue|sales)[^%]{0,30}?(\d+(?:\.\d+)?)\s?%/i, ev.title),
  };
  let answer = d.answer;
  const missing = [];
  if (answer === 'UNCLEAR' && (profit || revenue || margin)) {
    answer = profit && revenue ? 'BOTH_SIDES_STATED' : 'ONE_SIDED';
  }
  if (answer !== 'NOT_EARNINGS') {
    if (!profit) missing.push('profit not stated');
    if (!revenue) missing.push('revenue not stated');
    if (!margin) missing.push('margin not stated — an unreported margin is not an unchanged margin');
    if (!/guidance|outlook/i.test(title)) missing.push('guidance not stated');
  }
  return { ...d, answer, facts, missing };
}

/* ── lane 3 · governance — which stage? ──────────────────────────────────────── */

const GOVERNANCE = [
  /* SEBI's orders feed carries RTI appeals ("Appeal No. 7053 of 2026 filed by
     <person>"): 8 of 15 order rows on 2026-09-17. They are not enforcement. */
  rule('NOT_ENFORCEMENT', [/appeal no\.? ?\d+ of \d{4} filed by/, 'anti-dumping', 'safeguard duty',
    'countervailing', 'felicitation', 'techsprint']),
  /* FILING an appeal. The tribunal's NAME is not a stage: "SAT sets aside Sebi
     order" is the appeal's outcome and belongs to CLOSED, "SAT upholds" to FINAL. */
  rule('APPEAL', ['moves sc', 'moves supreme court', 'moves high court', 'moves sat', 'moves nclat',
    'appeal against', 'files appeal', 'challenges']),
  /* "Sebi drops Rs 3,912 crore probe against Max Financial" — the word "probe"
     is there, and the stage is the END of one. */
  /* The REGULATOR must be the one dropping it. "Sebi drops Rs 3,912 crore probe"
     is a closure; "Supriya Lifescience drops after customs probe" is a share price
     falling — both in the archive, and a loose "drops ... probe" reads the second
     as good news. */
  rule('CLOSED', [/\b(?:sebi|regulator|ed|cbi|sfio|court|supreme court|high court|cci|rbi|government|govt|tribunal|sat|nclt|nclat|income tax department|i-t department) (?:drops|withdraws|closes) (?!after\b)(?:[^ ]+ ){0,4}(?:probe|case|proceedings|charges|investigation|notice)/,
    'quashes', 'quashed', 'quashing', 'sets aside', 'set aside', 'exonerates', 'exonerated', 'disposes of',
    'closes proceedings', 'withdraws notice']),
  rule('FINAL_ORDER', ['final order', 'final enquiry order', 'adjudication order', 'settlement order',
    'summary settlement order', /imposes? (?:[^ ]+ ){0,4}penalty/, 'penalty of', 'fined', 'fines', 'upholds', 'debars',
    'confirmatory order', 'monetary penalty']),
  rule('INTERIM_ORDER', ['interim order', 'ex-parte', 'ex parte', 'impounds', 'restrains', 'freezes']),
  rule('SHOW_CAUSE', ['show cause', 'show-cause', 'scn']),
  rule('INVESTIGATION', ['probe', 'probes', 'probed', 'investigation', 'investigates', 'investigating', 'raid',
    'raids', 'search operation', 'inquiry', 'enquiry', 'summons', 'forensic audit', 'examining']),
  rule('ALLEGATION', ['alleges', 'alleged', 'allegation', 'allegations', 'accuses', 'accused', 'complaint',
    'whistleblower', 'short seller', 'short-seller']),
  /* LAST, so a stage phrase always wins: "Sebi bars X from the IPO market" is an
     order. Measured: most of lane 3's unread items were IPO nods and DRHP filings
     let in by the lane's "sebi" keyword. */
  rule('APPROVAL_OR_FILING_NOT_ENFORCEMENT', ['sebi nod', 'gets sebi nod', 'sebi approval', 'drhp', 'ipo papers',
    'files ipo', 'price band', 'ipo']),
];

function readGovernance(ev) {
  const title = norm(ev.title);
  const d = decide(GOVERNANCE, title);
  const persons = /\b(promoter|promoters|director|directors|ceo|md|chairman|management|executive|executives|officials|and others|individuals?)\b/i.test(title);
  const privateCo = /\bprivate limited\b|\bpvt\.? ltd\b|\bllp\b/i.test(title);
  const affects = persons ? 'PERSONS NAMED — an order against a person is not an order against the company'
    : privateCo ? 'A PRIVATE COMPANY — not a listed entity' : null;
  const missing = [];
  if (!affects) missing.push('who is affected (the listed entity, a subsidiary, or a person) is not stated');
  if (d.answer === 'UNCLEAR') missing.push('no stage phrase in the title — not assumed most or least severe');
  return { ...d, facts: { affects, penalty: money(ev.title) }, missing };
}

/* ── lane 4 · brokerage — a change, or a reiteration? ────────────────────────── */

const BROKERS = ['jefferies', 'morgan stanley', 'goldman sachs', 'goldman', 'nomura', 'clsa', 'citi', 'citigroup',
  'jp morgan', 'jpmorgan', 'j.p. morgan', 'macquarie', 'bernstein', 'ubs', 'hsbc', 'bofa', 'bofa securities',
  'bank of america', 'motilal oswal', 'motilal', 'mofsl', 'kotak institutional equities', 'kotak securities',
  'icici securities', 'nuvama', 'emkay', 'investec', 'elara', 'ambit', 'axis securities', 'axis capital',
  'hdfc securities', 'jm financial', 'prabhudas lilladher', 'antique', 'incred', 'phillipcapital',
  'phillip capital', 'sharekhan', 'anand rathi', 'choice broking', 'systematix', 'centrum', 'yes securities',
  'dolat capital', 'mirae asset', 'bnp paribas', 'deutsche bank', 'barclays', 'avendus', 'geojit', 'ventura',
  'sbi securities', 'iifl', 'batlivala', 'equirus', 'monarch networth', 'arihant capital', 'bob capital'];
const GENERIC_BROKER = matcher(['brokerage', 'brokerages', 'analysts', 'broker', 'brokers', 'foreign brokerage',
  'domestic brokerage']);
/* "Crisil Ratings upgrades LT ratings of Skipper", "CARE Ratings upgrades LT ratings
   of Arvind", "JCRA upgrades India sovereign rating" — credit rating actions,
   found in the archive, and not this lane. */
const CREDIT_AGENCY = matcher(['crisil', 'crisil ratings', 'icra', 'care ratings', 'careedge', 'india ratings',
  "moody's", 'moodys', 'fitch', 's&p global ratings', 'jcra', 'acuite', 'brickwork', 'infomerics',
  'sovereign rating', 'credit rating', 'lt ratings', 'st ratings', 'bank facilities']);
const BROKER_M = matcher(BROKERS);

const BROKERAGE = [
  rule('CHANGE_RATING', ['upgrade', 'upgrades', 'upgraded', 'downgrade', 'downgrades', 'downgraded',
    /to '?(?:buy|sell|hold|neutral|add|reduce|accumulate|overweight|underweight|outperform|underperform|equal-?weight)'? from/,
    'raises rating', 'cuts rating']),
  rule('INITIATION', ['initiates coverage', 'initiated coverage', 'initiate coverage', 'begins coverage',
    'starts coverage', 'initiates with']),
  rule('CHANGE_TARGET', [/(?:raises?|raised|hikes?|hiked|cuts?|slash(?:es|ed)?|lowers?|lowered|trims?|trimmed|revises?|revised|increases?|reduces?) (?:its |the )?target/,
    /target(?: price)?s? (?:raised|cut|hiked|slashed|lowered|revised|goes up|goes down|increased|reduced)/,
    /target(?: price)? to (?:rs\.?|₹)/]),
  rule('NOT_A_CHANGE', ['maintains', 'maintain', 'reiterates', 'reiterate', 'retains', 'retain', 'stays bullish',
    'remains bullish', 'still maintains', /sees \d+(?:\.\d+)?% (?:more )?upside/, /(?:buy|sell) rating for/]),
];

const RATING = '(buy|sell|hold|neutral|add|reduce|accumulate|overweight|underweight|outperform|underperform|equal-?weight)';

/** Is this item a brokerage action at all? Named broker (or "brokerage") AND not a credit agency. */
function isBrokerageItem(title) {
  const t = norm(title);
  if (hits(CREDIT_AGENCY, t).length) return false;
  const brokers = hits(BROKER_M, t);
  const generic = hits(GENERIC_BROKER, t);
  if (!brokers.length && !generic.length) return false;
  return decide(BROKERAGE, t).answer !== 'UNCLEAR' || /\btarget\b|\brating\b/.test(t);
}

function readBrokerage(ev) {
  const title = norm(ev.title);
  const d = decide(BROKERAGE, title);
  /* The longest name wins, so "motilal oswal" is not also listed as "motilal". */
  const named = hits(BROKER_M, title).sort((a, b) => b.length - a.length)
    .filter((b, i, arr) => !arr.slice(0, i).some((x) => x.includes(b)));
  const toFrom = new RegExp(`to '?${RATING}'? from '?${RATING}`, 'i').exec(title);
  const newRatingOnly = new RegExp(`(?:upgrade[sd]?|downgrade[sd]?)(?: [a-z]+){0,3} to '?${RATING}`, 'i').exec(title)
    || new RegExp(`'?${RATING}'? rating`, 'i').exec(title);
  const tgtTo = /target(?: price)?s?(?: [a-z]+){0,3} (?:to|at|of) (?:rs\.?|₹)\s?([\d,]+(?:\.\d+)?)/i.exec(ev.title || '');
  const tgtFrom = /from (?:rs\.?|₹)\s?([\d,]+(?:\.\d+)?)/i.exec(ev.title || '');
  const facts = {
    brokers: named, brokerNamed: named.length > 0,
    newRating: toFrom ? toFrom[1].toUpperCase() : newRatingOnly ? newRatingOnly[1].toUpperCase() : null,
    oldRating: toFrom ? toFrom[2].toUpperCase() : null,
    newTarget: tgtTo ? toNum(tgtTo[1]) : null,
    oldTarget: tgtFrom ? toNum(tgtFrom[1]) : null,
    upsidePct: pctOf(/(\d+(?:\.\d+)?)\s?%\s(?:more\s)?upside/i, ev.title),
  };
  const missing = [];
  if (!facts.brokerNamed) missing.push('broker not named — an unattributed or aggregated view is UNCLEAR by the lane\'s own rule');
  if (d.answer === 'CHANGE_RATING') { if (!facts.oldRating) missing.push('old rating'); if (!facts.newRating) missing.push('new rating'); }
  if (d.answer === 'CHANGE_TARGET' || d.answer === 'CHANGE_RATING') {
    if (!facts.oldTarget) missing.push('old target'); if (!facts.newTarget) missing.push('new target');
  }
  return { ...d, facts, missing };
}

/**
 * Judgement, not measurement, and stated as such: how much a brokerage headline
 * weighs in fo-monitor.materiality. A stated rating change is set EQUAL to an NSE
 * deal disclosure (0.75) — a named party's stated action — so it can reach the
 * same 8/10 bar and no lower one. A reiteration weighs almost nothing.
 */
const BROKERAGE_WEIGHT = { CHANGE_RATING: 0.75, CHANGE_TARGET: 0.5, INITIATION: 0.4, NOT_A_CHANGE: 0.2, UNCLEAR: 0.2 };

/** News items → lane-4 events. Only items that are brokerage actions; each carries its reading. */
function brokerageEvents(items, opts = {}) {
  const now = opts.now || Date.now();
  const maxAgeMs = (opts.maxAgeH || 48) * 3600000;
  const out = [];
  for (const it of items || []) {
    if (!it || !it.title || !isBrokerageItem(it.title)) continue;
    if (Number.isFinite(it.ts) && now - it.ts > maxAgeMs) continue;
    const r = readBrokerage(it);
    out.push({
      id: `brk:${it.id || norm(it.title).slice(0, 60)}`, title: it.title, url: it.url || null,
      source: it.source || null, sourceName: it.sourceName || null, ts: it.ts,
      stocks: it.stocks || [], sectors: it.sectors || [],
      eventType: 'BROKERAGE', eventWeight: BROKERAGE_WEIGHT[r.answer] ?? 0.2,
      impact: it.impactScore ?? it.impact ?? 0, sourceWeight: it.weight ?? 1,
      duplicateOf: it.duplicateOf || null,
      tier: 'B', tierNote: 'media headline reporting a broker note — the note itself is not read here',
      laneHint: 'brokerage',
    });
  }
  return out;
}

/* ── lane 5 · pharma — which classification? ─────────────────────────────────── */

const PHARMA = [
  rule('IMPORT_ALERT', ['import alert']),
  rule('WARNING_LETTER', ['warning letter']),
  rule('OAI', ['oai', 'official action indicated']),
  /* before FORM_483: "zero observations" contains "observations" */
  rule('NO_OBSERVATIONS', ['zero observations', 'nil observations', 'no observations', 'zero 483', 'nai',
    'no action indicated']),
  rule('FORM_483', ['form 483', 'form-483', '483 observations', 'procedural observations',
    /(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?: [a-z]+)? observations?/,
    'observations from the usfda', 'observations from usfda', 'flags observations']),
  rule('VAI', ['vai', 'voluntary action indicated']),
  rule('EIR_CLOSURE', ['eir', 'establishment inspection report']),
  rule('RECALL', ['recall', 'recalls', 'recalling']),
  rule('APPROVAL', ['approval', 'approvals', 'nod', 'tentative nod', 'tentative approval', 'final approval',
    'anda approval', 'approves']),
  rule('INSPECTION_OUTCOME_NOT_STATED', ['inspection', 'inspects', 'inspected', 'completes usfda inspection',
    'concludes inspection', 'audit']),
];

/* Lane 5's "approval" keyword admits "PM GatiShakti: 396 infra projects ...
   recommended for approval" (archive). With no drug-regulator context the item is
   not this lane's, and saying so beats calling it an APPROVAL. */
const PHARMA_CONTEXT = matcher(['usfda', 'us fda', 'fda', 'ema', 'dcgi', 'cdsco', 'anda', 'nda', 'drug', 'drugs',
  'tablet', 'tablets', 'injection', 'injectable', 'capsules', 'pharma', 'pharmaceutical', 'generic', 'generics',
  'api', 'biosimilar', 'formulation', 'mhra', 'pmda', 'tga', 'health canada', 'who prequalification']);

function readPharma(ev) {
  const title = norm(ev.title);
  if (!(ev.fda && ev.fda.classification) && !hits(PHARMA_CONTEXT, title).length) {
    return { answer: 'NOT_PHARMA', matched: [], alsoMatched: [], facts: {},
             missing: ['no drug-regulator context in the title'] };
  }
  /* openFDA states the class in its own field — that beats any phrase. */
  const fdaClass = ev.fda && ev.fda.classification ? String(ev.fda.classification) : null;
  let d = decide(PHARMA, title);
  if (fdaClass) {
    d = { answer: `RECALL_${fdaClass.toUpperCase().replace(/\s+/g, '_')}`, matched: [`openFDA classification: ${fdaClass}`], alsoMatched: [] };
  } else if (d.answer === 'RECALL') {
    const c = /class\s+(iii|ii|i)\b/i.exec(title);
    if (c) d = { ...d, answer: `RECALL_CLASS_${c[1].toUpperCase()}` };
  }
  const plant = /\b([a-z][a-z-]+(?: [a-z]+)?)\s+(?:plant|facility|unit|site)\b/i.exec(ev.title || '');
  const obs = /(\d+)\s+observations?/i.exec(ev.title || '');
  const exposure = /(\d+(?:\.\d+)?)\s?%\s+of\s+(?:its\s+)?(?:revenue|sales|us sales|us revenue)/i.exec(ev.title || '');
  const missing = [];
  if (!plant && !(ev.fda && ev.fda.firm)) missing.push('the affected PLANT is not named');
  if (!exposure) missing.push('revenue exposure to that plant or market is not stated');
  if (d.answer === 'FORM_483') missing.push('a Form 483 is observations, NOT a final determination');
  return { ...d, facts: { observations: obs ? toNum(obs[1]) : null, plant: plant ? plant[0] : null,
                          revenueExposurePct: exposure ? toNum(exposure[1]) : null,
                          firm: ev.fda ? ev.fda.firm || null : null }, missing };
}

/* ── lane 6 · india-macro — decided, or proposed? ───────────────────────────── */

/* 10 of RBI's 10 press releases on 2026-09-17 were market operations — money
   market operations, VRRR auctions, T-bill results. Without this they would fill
   lane 6 with the plumbing of the money market. */
const RBI_ROUTINE = matcher(['money market operations', 'auction', 'auctions', 't-bill', 'treasury bills',
  'vrrr', 'vrr', 'reverse repo auction', 'variable rate repo', 'sovereign gold bond', 'redemption price',
  'conversion/switch', 'government of india securities', 'state government securities',
  'weekly statistical supplement', 'reserve money', 'sanctions list', 'uapa', 'cut-off', 'underwriting auction',
  'lending to banks under', 'relief measures in areas affected']);

const INDIA_MACRO = [
  rule('ROUTINE_NOT_POLICY', RBI_ROUTINE.map((x) => x.label)),
  /* "JSW Dulux Q1 Results: ... board approves stock split" read DECIDED from
     "approves". A company's own action is not policy. */
  rule('COMPANY_ACTION_NOT_POLICY', ['q1 results', 'q2 results', 'q3 results', 'q4 results', 'results:',
    'stock split', 'record date', 'ex-record', 'ex-date', 'drhp', 'q1 preview', 'q2 preview', 'board approves',
    'ipo']),
  rule('PROPOSED', ['draft', 'discussion paper', 'consultation paper', 'consultation', 'seeks comments',
    'invites comments', 'comments invited', 'proposes', 'proposal', 'panel recommends', 'committee recommends',
    'working group', 'considering', 'under review', 'mulls', 'plans to', 'likely to', 'may consider']),
  rule('DECIDED', ['notification', 'directions', 'amendment directions', 'circular', 'notifies', 'notified',
    'issues guidelines', 'cabinet approves', 'approves', 'hikes', 'cuts repo', 'repo rate unchanged',
    'keeps repo', 'holds rate', 'monetary policy statement', 'imposes monetary penalty', 'effective from',
    'comes into effect', 'comes into force', 'raises', 'cuts', 'extends', 'mandates', 'bans']),
];

const BANKING = /\b(repo|crr|slr|bank|banks|nbfc|nbfcs|lending|deposits?|priority sector|credit|co-operative)\b/i;

function readIndiaMacro(ev) {
  const title = norm(ev.title);
  const d = decide(INDIA_MACRO, title);
  /* An RBI notification is binding by what it IS, whatever its title says. */
  if (d.answer === 'UNCLEAR' && ev.rbi && ev.rbi.kind === 'notification') {
    d.answer = 'DECIDED'; d.matched = ['RBI kind: notification (a binding instrument)'];
  }
  const sectors = [...new Set([...(ev.sectors || []), ...(BANKING.test(title) ? ['BANKING'] : [])])];
  const missing = [];
  if (!sectors.length) missing.push('no sector named — this lane is about sectors, and none is stated');
  if (d.answer === 'DECIDED' && !/expected|in line|unanimous|as expected/i.test(title)) {
    missing.push('whether the decision was expected is not stated — an expected decision is not a catalyst');
  }
  return { ...d, facts: { sectors }, missing };
}

/** RBI row → true when it is market plumbing, with the phrase that said so. */
function rbiRoutine(title) {
  const h = hits(RBI_ROUTINE, norm(title));
  return { routine: h.length > 0, matched: h };
}

/* ── lane 7 · global-macro — name the channel ────────────────────────────────── */

/**
 * The channels are a FIXED map, written down, not inferred per headline. Each one
 * names where it lands and the FRED series that measures its driver. "Global
 * cues", "Wall Street", "risk-off" are listed so they are RECOGNISED — as not a
 * channel, which is the lane's own rule.
 */
const CHANNELS = [
  { channel: 'CRUDE', series: 'DCOILBRENTEU', lands: 'oil marketing companies\' margins (BPCL, HPCL, IOC), India\'s import bill, paints and aviation input cost',
    m: matcher(['crude', 'brent', 'wti', 'opec', 'opec+', 'oil prices', 'oil price', 'crude oil']) },
  { channel: 'GAS', series: 'DHHNGSP', lands: 'city gas distributors and fertiliser input cost',
    m: matcher(['natural gas', 'lng', 'henry hub', 'gas prices']) },
  /* A central bank's NAME is not a channel. Measured on the live feeds
     2026-09-17: the Fed's press feed carries bank approvals and enforcement
     actions, and "Chancellor announces Bank of England appointments" matched on
     the name alone — 10 of 10 macro items became lane events. The name counts
     only beside a rate or policy word. */
  { channel: 'US_RATES', series: 'DGS10', lands: 'FPI flows into Indian equities and the rupee',
    m: matcher(['fomc', 'powell', 'treasury yield', 'treasury yields', 'us yields', 'us bond yields', 'rate hike',
      'rate cut', 'rate-cut', 'rate-hike', 'fed funds', 'hawkish', 'dovish',
      /\b(?:fed|fed's|federal reserve)\b.*\b(?:rate|rates|policy|hike|cut|hold|inflation|projections|statement|minutes|meeting|decision)\b/,
      /\b(?:rate|rates|policy|hike|cut|hold|meeting|decision)\b.*\b(?:fed|federal reserve)\b/]) },
  { channel: 'GLOBAL_RATES', series: 'DGS10', lands: 'global rates and FPI allocation — weaker than a US rate move',
    m: matcher(['monetary policy decisions', 'interest rate decision', 'policy rate', 'bank rate',
      /\b(?:ecb|european central bank|bank of england|boe|bank of japan|boj)\b.*\b(?:rate|rates|monetary policy|policy decision|hike|hikes|cut|cuts|hold|holds)\b/,
      /\b(?:rate|rates|hike|hikes|cut|cuts)\b.*\b(?:ecb|european central bank|bank of england|boe|bank of japan|boj)\b/]) },
  { channel: 'USD_INR', series: 'DEXINUS', lands: 'IT and pharma exporters\' rupee realisation, importers\' costs',
    m: matcher(['dollar index', 'dxy', 'rupee', 'usd/inr', 'us dollar', 'dollar']) },
  { channel: 'TRADE', series: null, lands: 'the Indian exporters of the NAMED category — no category named, no channel',
    m: matcher(['tariff', 'tariffs', 'sanction', 'sanctions', 'export ban', 'import duty', 'anti-dumping',
      'trade deal', 'trade war']) },
];
const NOT_A_CHANNEL = matcher(['global cues', 'wall street', 'risk-off', 'risk off', 'sentiment', 'nasdaq',
  's&p 500', 'dow jones', 'asian markets', 'gift nifty']);

function readGlobalMacro(ev, ctx = {}) {
  const title = norm(ev.title);
  const found = CHANNELS.map((c) => ({ c, h: hits(c.m, title) })).filter((x) => x.h.length);
  const noise = hits(NOT_A_CHANNEL, title);
  const world = ctx.world || null;
  const driverOf = (series) => {
    if (!series) return null;
    const row = world && Array.isArray(world.series) ? world.series.find((s) => s.id === series) : null;
    return row && row.value !== null
      ? { series, name: row.name, value: row.value, unit: row.unit, date: row.date, changePct: row.changePct,
          source: 'FRED (St. Louis Fed), daily close — not live' }
      : { series, value: null, why: world ? 'series not in the last world snapshot' : 'world data not loaded' };
  };
  const channels = found.map((x) => ({ channel: x.c.channel, phrases: x.h, lands: x.c.lands, driver: driverOf(x.c.series) }));
  const answer = channels.length ? channels[0].channel : 'NO_CHANNEL';
  const missing = [];
  if (!channels.length) missing.push(noise.length
    ? `"${noise.join('", "')}" is not a channel — sentiment lets any global headline justify any Indian direction`
    : 'no transmission channel phrase in the title');
  if (channels.some((c) => c.channel === 'TRADE')) missing.push('the traded CATEGORY must be named for TRADE to be a channel');
  return { answer, matched: channels.flatMap((c) => c.phrases), alsoMatched: channels.slice(1).map((c) => ({ answer: c.channel, phrases: c.phrases })),
           facts: { channels, notAChannel: noise }, missing };
}

/* ── lane 8 · flows — forced, and is the size derivable? ─────────────────────── */

const FLOWS = [
  rule('FORCED', ['index inclusion', 'index exclusion', 'msci', 'ftse', 'rebalancing', 'rebalance',
    'pledge invoked', 'invokes pledge', 'invocation of pledge', 'pledged shares invoked', 'margin call',
    'insolvency', 'forced sale', 'sensex rejig', 'nifty rejig']),
  rule('LOCK_IN_EXPIRY', ['lock-in expiry', 'lock-in ends', 'lock-in period ends', 'lock in expiry',
    'shareholder lock-in']),
  rule('DISCRETIONARY', ['block deal', 'bulk deal', 'stake sale', 'sells stake', 'offloads', 'ofs',
    'offer for sale', 'qip', 'large trade', 'pares stake', 'buys stake', 'picks stake', 'acquires stake']),
];

function readFlows(ev) {
  const title = norm(ev.title);
  const d = decide(FLOWS, title);
  const deal = ev.deal || null;
  let value = money(ev.title);
  /* The exchange states quantity and price: value is arithmetic, not a reading. */
  if (deal && Number.isFinite(deal.qty) && Number.isFinite(deal.price)) {
    const crore = (deal.qty * deal.price) / 1e7;
    value = { text: `${deal.qty} × ₹${deal.price}`, currency: 'INR', value: +crore.toFixed(2), unit: 'crore', crore: +crore.toFixed(2), computed: true };
  }
  const equityPct = pctOf(/(\d+(?:\.\d+)?)\s?%\s(?:equity|stake|of equity)/i, ev.title) ?? pctOf(/opens (\d+(?:\.\d+)?)\s?% ofs/i, ev.title);
  const shares = /([\d,.]+)\s?(crore|cr|lakh|million|mn)?\s?shares\b/i.exec(ev.title || '');
  const derivable = !!(value || equityPct !== null || shares);
  const missing = [];
  if (!derivable) missing.push('neither share count nor value is stated — flow size is NOT derivable');
  if (d.answer === 'FORCED' && !/effective|deadline|by \w+ \d+|on \w+ \d+/i.test(title)) missing.push('the date the forced flow must execute is not stated');
  return { ...d, facts: { sizeDerivable: derivable, value, equityPct, shares: shares ? shares[0] : null,
                          side: deal ? deal.side : null, client: deal ? deal.client : null, kind: deal ? deal.kind : null }, missing };
}

/* ── the table ───────────────────────────────────────────────────────────────── */

const READERS = {
  reg30: { question: 'Is this a BINDING corporate action, or an intention?', read: readReg30 },
  earnings: { question: 'Does the headline number survive what the rest of the item says?', read: readEarnings },
  governance: { question: 'Which STAGE of an enforcement or legal process is this?', read: readGovernance },
  brokerage: { question: 'Is this an actual rating or target CHANGE, with old and new?', read: readBrokerage },
  pharma: { question: 'Which regulatory classification is this, and is the exposure stated?', read: readPharma },
  'india-macro': { question: 'Has this been DECIDED, or is it proposed?', read: readIndiaMacro },
  'global-macro': { question: 'What is the CHANNEL to Indian equities?', read: readGlobalMacro },
  flows: { question: 'Is this a FORCED flow, and is its SIZE derivable?', read: readFlows },
};

const has = (laneId) => Object.prototype.hasOwnProperty.call(READERS, laneId);

/** One rule reading. `null` for a lane with no reader (confirm, commander) — never a fake answer. */
function read(laneId, ev, ctx = {}) {
  if (!has(laneId) || !ev) return null;
  const r = READERS[laneId].read(ev, ctx);
  return {
    lane: laneId, question: READERS[laneId].question,
    answer: r.answer, matched: r.matched, alsoMatched: r.alsoMatched || [],
    facts: r.facts || {}, missing: r.missing || [],
    grade: 'RULE', version: RULES_VERSION, limits: LIMITS,
  };
}

/** Answers counted over every event a lane saw — including those below the 8/10 bar. */
function tally(laneId, events, ctx = {}) {
  if (!has(laneId)) return null;
  const byAnswer = {};
  let n = 0;
  for (const ev of events || []) {
    const r = read(laneId, ev, ctx);
    if (!r) continue;
    n++; byAnswer[r.answer] = (byAnswer[r.answer] || 0) + 1;
  }
  return { read: n, byAnswer, version: RULES_VERSION };
}

module.exports = {
  RULES_VERSION, LIMITS, READERS, BROKERAGE_WEIGHT, CHANNELS,
  has, read, tally, brokerageEvents, isBrokerageItem, rbiRoutine, money, norm,
};
