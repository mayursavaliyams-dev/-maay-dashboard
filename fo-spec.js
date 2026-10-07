'use strict';
/**
 * fo-spec — the rules the owner's MASTER F&O BIG MOVEMENT MONITOR prompt states
 * with a number or a clock, applied deterministically.
 *
 * The prompt (docs/158, 2026-09-15) is written for a language model. Most of it
 * is judgement and stays with the reading layer (fo-agents / fo-analyst). But a
 * handful of its rules are arithmetic on a timestamp or a quote, and arithmetic
 * does not need a model:
 *
 *   FRESHNESS ENGINE          PRIORITY 1–6 by age and by "has a session traded since"
 *   MATERIALITY SCORE bands   1–4 ignore · 5–6 minor · 7 watch · 8 meaningful · 9 major · 10 exceptional
 *   "MOVE ALREADY HAPPENED?"  moved ≈4–6% before the alert, no new information → MOVE MOSTLY CAPTURED / WAIT
 *   10:30 AM RECHECK          before 10:30 IST an opening move is not evidence; after it, CONFIRMED / WEAKENING / REVERSAL RISK
 *   1 PM–2 PM RULE            the institutional window is named as a phase
 *   POST-MARKET / EXPIRY-DAY  named as phases so a reader knows which rule applies
 *   COMMANDER weights         25/15/10/10/10/10/5/5/5/5 — computed over the parts that CAN be evaluated here,
 *                             with the evaluable weight stated, so the score cannot look like 10 when its ceiling is 7
 *
 * Every function is pure: it takes `now` and a quote, returns a status with the
 * rule it applied, and never guesses a missing input. A missing input is
 * UNEVALUABLE, which the prompt's own DATA QUALITY RULE spells as
 * "DATA NOT AVAILABLE / NOT VERIFIED".
 */

const stockdata = require('./fo-stockdata');

const SPEC_VERSION = '2026-09-15';
const SPEC_DOC = 'docs/158-MASTER-FO-BIG-MOVEMENT-MONITOR-PROMPT.md';

const IST_MS = 330 * 60e3;
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 30;
const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const r2 = (v) => Math.round(v * 100) / 100;

/** IST clock parts for a UTC millisecond timestamp. */
function ist(ms) {
  const d = new Date(ms + IST_MS);
  return { dow: d.getUTCDay(), mins: d.getUTCHours() * 60 + d.getUTCMinutes(), date: d.toISOString().slice(0, 10) };
}
const isWeekday = (dow) => dow >= 1 && dow <= 5;

/**
 * How many trading sessions have OPENED in (ts, now]. Weekends only — the
 * exchange holiday calendar is not in this repository, so a holiday counts as
 * a session here and the caller is told so.
 */
function sessionsOpenedBetween(ts, now) {
  let n = 0;
  let day = Date.parse(ist(ts).date + 'T00:00:00Z');   // IST midnight, expressed as a UTC date line
  for (let i = 0; i < 400; i++) {
    const openUtc = day - IST_MS + OPEN_MIN * 60e3;
    if (openUtc > now) break;
    if (openUtc > ts && isWeekday(new Date(day).getUTCDay())) n++;
    day += 86400e3;
  }
  return n;
}

/* ── FRESHNESS ENGINE ───────────────────────────────────────────────────────── */

const PRIORITY_LABEL = {
  1: '0–2 hours old', 2: '2–6 hours old', 3: '6–24 hours old',
  4: 'post-market, previous session — awaiting the next open',
  5: 'weekend/holiday development awaiting market reaction',
  6: '24–48 hours old — the prompt admits this only if the market has not fully reacted, and that condition is NOT evaluated here',
};

/**
 * @returns {{priority:number|null, label:string, ageH:number, sessionsSince:number, reject:boolean, note?:string}}
 */
function freshnessPriority(ts, now = Date.now()) {
  const t = num(ts);
  if (t === null) return { priority: null, label: 'UNEVALUABLE — no timestamp', ageH: null, sessionsSince: null, reject: false };
  const ageH = Math.max(0, (now - t) / 3600e3);
  const sessionsSince = sessionsOpenedBetween(t, now);
  const p = ist(t);
  if (sessionsSince === 0 && ageH > 2) {
    /* Nothing has traded since it was published: the market has not reacted
       yet, whatever the clock says. */
    if (!isWeekday(p.dow)) return { priority: 5, label: PRIORITY_LABEL[5], ageH: r2(ageH), sessionsSince, reject: false,
                                    note: 'weekend by the calendar; exchange holidays are not known to this module' };
    if (p.mins >= CLOSE_MIN) return { priority: 4, label: PRIORITY_LABEL[4], ageH: r2(ageH), sessionsSince, reject: false };
  }
  if (ageH <= 2) return { priority: 1, label: PRIORITY_LABEL[1], ageH: r2(ageH), sessionsSince, reject: false };
  if (ageH <= 6) return { priority: 2, label: PRIORITY_LABEL[2], ageH: r2(ageH), sessionsSince, reject: false };
  if (ageH <= 24) return { priority: 3, label: PRIORITY_LABEL[3], ageH: r2(ageH), sessionsSince, reject: false };
  if (ageH <= 48) return { priority: 6, label: PRIORITY_LABEL[6], ageH: r2(ageH), sessionsSince, reject: false };
  return { priority: null, label: 'STALE — older than 48 hours; the prompt rejects recycled headlines', ageH: r2(ageH), sessionsSince, reject: true };
}

/* ── MATERIALITY BANDS ──────────────────────────────────────────────────────── */

function materialityBand(score) {
  const s = num(score);
  if (s === null) return 'UNEVALUABLE';
  if (s < 5) return 'IGNORE';
  if (s < 7) return 'MINOR';
  if (s < 8) return 'WATCH';
  if (s < 9) return 'MEANINGFUL';
  if (s < 10) return 'MAJOR';
  return 'EXCEPTIONAL';
}

/* ── SESSION PHASES: which clock rule applies right now ─────────────────────── */

const PHASE_RULE = {
  WEEKEND: 'no session; developments queue as PRIORITY 5 until the next open',
  PRE_MARKET: 'before 09:00 IST; overnight items queue as PRIORITY 4',
  PRE_OPEN: '09:00–09:15 IST pre-open; no traded price yet',
  OPENING_REACTION: '09:15–10:30 IST — the prompt: "opening move may be misleading"; every candidate REQUIRES 10:30 CONFIRMATION',
  MORNING: '10:30–13:00 IST — recheck: price vs VWAP, opening range, volume, futures OI, option OI, index direction',
  MIDDAY_INSTITUTIONAL: '13:00–14:00 IST — the prompt\'s 1 PM–2 PM rule: re-evaluate midday news; institutional reaction often begins here',
  AFTERNOON: '14:00–15:30 IST',
  POST_CLOSE: 'after 15:30 IST — POST-MARKET / BTST rule: assess the next-session opening reaction, do not guarantee direction',
};

function sessionPhase(now = Date.now(), opts = {}) {
  const p = ist(now);
  const expiry = opts.expiry ? String(opts.expiry).slice(0, 10) : null;
  const expiryDay = expiry ? expiry === p.date : null;
  let phase;
  if (!isWeekday(p.dow)) phase = 'WEEKEND';
  else if (p.mins < 9 * 60) phase = 'PRE_MARKET';
  else if (p.mins < OPEN_MIN) phase = 'PRE_OPEN';
  else if (p.mins < 10 * 60 + 30) phase = 'OPENING_REACTION';
  else if (p.mins < 13 * 60) phase = 'MORNING';
  else if (p.mins < 14 * 60) phase = 'MIDDAY_INSTITUTIONAL';
  else if (p.mins < CLOSE_MIN) phase = 'AFTERNOON';
  else phase = 'POST_CLOSE';
  return { phase, rule: PHASE_RULE[phase], istDate: p.date, istMins: p.mins,
           inSession: isWeekday(p.dow) && p.mins >= OPEN_MIN && p.mins < CLOSE_MIN,
           expiryDay,
           expiryRule: expiryDay ? 'EXPIRY DAY — separate a fundamental catalyst move from expiry positioning (ATM OI, rapid OI change, IV, max pain, short covering)'
                                 : (expiryDay === null ? 'expiry not supplied — expiry-day rule not evaluated' : null) };
}

/* ── LAGGING HEADLINES: the report of a move is not a catalyst ──────────────── */

/* Narrower than the measurement in docs/157 §3, which also counted any bare
   percentage — "profit up 12%" is a results headline, not a lagging one. This
   flags only headlines whose subject IS the price move. */
/* MEASURED 2026-09-16: the first version required one of shares|stock|scrip|
   counter within 40 characters before the move verb, and Indian wire copy names
   the COMPANY instead — "PI Industries slumps after Q1 PAT falls 39%", "Ather
   Energy surges 9%", "CONCOR gains after Q1 PAT inches up". It missed 7 of 8
   real archive headlines, and 30 of the 38 rows the scan called LEADING carried
   a price-move verb. The second alternative below catches the company-subject
   form: a name at the head of the headline followed by a move verb inside the
   first 40 characters. */
const MOVE_VERB = '(jumps?|surges?|soars?|rallies|rallied|gains?|rises?|rose|climbs?|falls?|fell|plunges?|slumps?|drops?|crashes|crashed|tumbles?|slides?|declines?|tanks?|zooms?|spikes?|sinks?|skyrockets?|rockets?)';
const LAGGING_RE = new RegExp(
  /* the stock is the stated subject: "Coforge shares surge 7%" */
  /* NOTE THE DOUBLED BACKSLASHES. These are JavaScript STRINGS handed to
     `new RegExp`, so a regex `\b` must be written `\\b` here; a single `\b`
     in a string literal is the backspace character and matches nothing. The
     same slip sat in agents-engine.js and made every keyword regex inert. */
  '\\b(shares?|stock|scrip|counter)\\b[^.]{0,40}?\\b' + MOVE_VERB + '\\b'
  /* the COMPANY is the stated subject, which is how Indian wires write it:
     "PI Industries slumps after Q1 PAT falls 39%", "CONCOR gains after Q1 PAT" */
  + '|^[a-z0-9&. -]{1,42}?\\b' + MOVE_VERB + '\\b'
  /* and the forms that are nothing but the move */
  + '|share price|live updates?|multibagger|52-week (high|low)|(upper|lower) circuit'
  + '|top (gainer|loser)|(gainers?|losers?) today|extends? (winning|losing) streak'
  + '|market cap (rises|falls|jumps|drops|crosses)', 'i');

/* WHOSE MOVE IS THE VERB DESCRIBING?
   The company-subject alternative cannot tell "Astral consolidated net profit
   rises 48.21%" — where the subject is an EARNINGS FIGURE and the headline is a
   genuine cause — from "PI Industries slumps", where the subject is the stock.
   The test is the subject of the FIRST move verb: if a financial metric stands
   in front of it, the headline reports results, not a price move. A headline
   that names shares/stock outright is always a price report and skips this. */
const METRIC_NOUN_RE = /\b(profits?|pat|revenues?|ebitda|margins?|sales|income|nii|nim|aum|volumes?|earnings|topline|bottom ?line|order book|deposits?|advances|collections?)\b/i;
const STOCK_SUBJECT_RE = /\b(shares?|stock|scrip|counter)\b/i;
const FIRST_MOVE_RE = new RegExp('\\b' + MOVE_VERB + '\\b', 'i');

function laggingHeadline(title) {
  const t = String(title || '');
  if (!LAGGING_RE.test(t)) return false;
  if (STOCK_SUBJECT_RE.test(t)) return true;
  const m = FIRST_MOVE_RE.exec(t);
  if (!m) return true;
  return !METRIC_NOUN_RE.test(t.slice(0, m.index));
}

/* ── "MOVE ALREADY HAPPENED?" ───────────────────────────────────────────────── */

/* The prompt says "approximately 4–6% or more before our alert". The lower bound
   is taken, because a rule that starts refusing at 4% is the conservative side
   of "do not chase". fo-stockdata's default already-priced line is now the same
   number (it was 3, a judgement made before the prompt stated one). */
const MOVE_CAPTURED_PCT = 4;

function moveCaptured(quote, direction, opts = {}) {
  const lim = num(opts.pct) ?? MOVE_CAPTURED_PCT;
  const g = stockdata.alreadyPriced(quote, direction, { alreadyPricedPct: lim });
  const rule = `prompt "MOVE ALREADY HAPPENED?": moved ≈${lim}–6% before the alert with no new incremental information → do not chase`;
  if (g.status === 'UNEVALUABLE') return { status: 'UNEVALUABLE', stance: null, movedWithCatalystPct: g.movedWithCatalystPct ?? null, threshold: lim, rule, reason: g.reason };
  if (g.status === 'PRICED') return { status: 'MOVE_MOSTLY_CAPTURED', stance: 'WAIT', movedWithCatalystPct: g.movedWithCatalystPct, threshold: lim, rule,
                                       reason: `${g.movedWithCatalystPct}% already moved with the catalyst — MOVE MOSTLY CAPTURED / WAIT unless new information has appeared after the move (not evaluated here)` };
  return { status: 'FRESH', stance: null, movedWithCatalystPct: g.movedWithCatalystPct, threshold: lim, rule, reason: g.reason };
}

/* ── 10:30 AM RECHECK ───────────────────────────────────────────────────────── */

const RECHECK_MISSING = ['VWAP', 'opening range', 'futures OI', 'option OI', 'index direction'];

function openingRecheck(quote, direction, now = Date.now(), opts = {}) {
  const ph = sessionPhase(now, opts);
  const base = { phase: ph.phase, missing: RECHECK_MISSING,
                 rule: 'prompt "10:30 AM RECHECK RULE": before ~10:30 IST an opening move is not evidence; at/after it classify CONFIRMED / WEAKENING / REVERSAL RISK / CANCEL. CANCEL is never emitted by arithmetic — it is a reading.' };
  if (ph.phase === 'OPENING_REACTION') return { ...base, status: 'REQUIRES_1030_CONFIRMATION', reason: 'inside the opening reaction window' };
  if (!ph.inSession) return { ...base, status: 'NOT_IN_SESSION', reason: ph.rule };
  const con = stockdata.contradiction(quote, direction, opts);
  const cf = stockdata.marketConfirmation(quote, direction, opts);
  if (con.status === 'UNEVALUABLE') return { ...base, status: 'UNEVALUABLE', reason: con.reason, gates: { contradiction: con, confirmation: cf } };
  if (con.status === 'CONTRADICTED') return { ...base, status: 'REVERSAL_RISK', reason: con.reason, gates: { contradiction: con, confirmation: cf } };
  if (cf.status === 'PRICE_VOLUME_ONLY') return { ...base, status: 'CONFIRMED', reason: `${cf.reason} — CONFIRMED on price and volume only; ${RECHECK_MISSING.join(', ')} not evaluated`, gates: { contradiction: con, confirmation: cf } };
  if (cf.status === 'NOT_CONFIRMED' || con.status === 'NEUTRAL') return { ...base, status: 'WEAKENING', reason: cf.reason, gates: { contradiction: con, confirmation: cf } };
  return { ...base, status: 'UNEVALUABLE', reason: cf.reason, gates: { contradiction: con, confirmation: cf } };
}

/* ── COMMANDER SCORE, the prompt's ten weights ──────────────────────────────── */

const SPEC_WEIGHTS = Object.freeze({
  materiality: 25, freshness: 15, sourceQuality: 10, unexpectedness: 10, financialImpact: 10,
  priceConfirmation: 10, volumeConfirmation: 5, futuresOi: 5, optionsConfirmation: 5, remainingMove: 5,
});

/**
 * @param {object} parts  { [key]: { v: 0..1 | null, src: string } } — null = cannot be evaluated here
 * @returns {{score:number|null, evaluableWeight:number, maxReachable:number, parts, weights, note:string}}
 */
function specScore(parts = {}) {
  let sum = 0, evaluable = 0;
  const out = {};
  for (const [k, w] of Object.entries(SPEC_WEIGHTS)) {
    const p = parts[k] || { v: null, src: 'not supplied' };
    const v = num(p.v);
    if (v === null) { out[k] = { v: null, w, src: p.src || 'not evaluable' }; continue; }
    const c = Math.max(0, Math.min(1, v));
    sum += c * w; evaluable += w;
    out[k] = { v: r2(c), w, src: p.src || null };
  }
  const score = evaluable ? r2(sum / 10) : null;
  return {
    score, evaluableWeight: evaluable, maxReachable: r2(evaluable / 10), parts: out, weights: SPEC_WEIGHTS,
    note: evaluable === 100
      ? 'all ten parts evaluated'
      : `${evaluable} of 100 weight-points can be evaluated here, so the ceiling is ${r2(evaluable / 10)}/10 — the prompt's 8.5 bar ${evaluable / 10 < 8.5 ? 'CANNOT be reached' : 'can be reached'} with these sources. A score is never rescaled to hide that.`,
  };
}

/** Freshness priority → the prompt's freshness component (0..1). */
function freshnessValue(priority) {
  return ({ 1: 1, 2: 0.8, 3: 0.5, 4: 0.6, 5: 0.6, 6: 0.2 })[priority] ?? 0;
}

module.exports = { SPEC_VERSION, SPEC_DOC, SPEC_WEIGHTS, MOVE_CAPTURED_PCT, PRIORITY_LABEL, PHASE_RULE, LAGGING_RE,
                   ist, sessionsOpenedBetween, freshnessPriority, materialityBand, sessionPhase, laggingHeadline,
                   moveCaptured, openingRecheck, specScore, freshnessValue };
