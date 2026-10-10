'use strict';
/**
 * fo-analyst — the reading layer, and the line the model is not allowed to cross.
 * Run: node test/fo-analyst.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE THING THIS GUARDS
 *
 * Adding a language model to a monitoring system adds exactly one new failure
 * mode, and it is a severe one: **fluent, confident, unmeasured output sitting in
 * the same alert as measured output, in the same typeface.**
 *
 * The design's task 9 says "never create a CALL/PUT watch from news alone". A
 * model handed a dramatic headline and asked for a stance will give one — WAIT is
 * the least satisfying of the three answers and the model is agreeable. Writing
 * "only say CALL WATCH when confirmed" into the prompt moves that guarantee into
 * a string, and a string is not a guarantee.
 *
 * So the assertions below are almost all about the same thing: the model
 * PROPOSES and the code DISPOSES, the two halves of an alert never merge, and no
 * failure of the model is ever shaped like success.
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const A = require(path.join(ROOT, 'fo-analyst.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* A model that is available and says whatever we tell it to. */
const avail = () => ({ enabled: true, keyPresent: true, model: 'test', reason: null });
const says = (obj) => async () => (typeof obj === 'string' ? obj : JSON.stringify(obj));
const deps = (obj) => ({ ask: says(obj), aiAvailable: avail });

const GOOD = {
  direction: 'NEGATIVE', stage: 'ALLEGATION', window: 'IMMEDIATE', stance: 'PUT WATCH',
  why: 'SEBI is alleging fund diversion by the promoter', missing: 'the order itself',
  invalidation: 'the company denies it and SEBI confirms no proceeding', confidence: 'MEDIUM',
};

const cand = {
  id: 'fo3:RELIANCE:x', symbols: ['RELIANCE'], eventType: 'REGULATORY',
  title: 'SEBI probes promoter fund diversion at RELIANCE', score: 9.1,
  basis: 'heuristic over disclosed parts', tier: 'B', source: 'Moneycontrol',
  at: new Date().toISOString(),
};
const lane = { id: 'governance', name: 'Fraud / governance / regulatory', status: 'PARTIAL' };

console.log('fo-analyst\n');

(async () => {

/* ── §1 — THE CLAMP. The single most important assertion in this file. ───────*/
console.log('  §1 — the model proposes, the code disposes');

const unev = await A.readCandidate(cand, lane, { verdict: 'UNEVALUABLE', reason: 'index chain only' }, deps(GOOD));
ok(unev.stance === 'WAIT',
  'the model said PUT WATCH and the published stance is WAIT — because lane 9 could not confirm');
ok(unev.clamped === true && unev.proposedStance === 'PUT WATCH',
  'the proposal is KEPT and marked as overruled, not silently discarded — a reader must be able to '
  + 'see that the model disagreed with the system that published under its name');
ok(/design forbids a CALL\/PUT watch from news alone/.test(unev.stanceReason),
  'and the reason cites the rule it is enforcing, not just the outcome');

for (const v of ['NOT_CONFIRMED', 'UNEVALUABLE', null, undefined, '', 'CONFIRMED', 'MOVING ']) {
  const r = A.clampStance('CALL WATCH', v);
  if (v === 'MOVING') continue;
  ok(r.stance === 'WAIT', `confirmation ${JSON.stringify(v)} does not permit a directional stance`);
}
ok(A.clampStance('CALL WATCH', 'MOVING').stance === 'CALL WATCH'
  && A.clampStance('CALL WATCH', 'MOVING').clamped === false,
  'MOVING — lane 9\'s strongest verdict — is the ONE state that permits one');
ok(A.STANCE_PERMITTING.length === 1,
  'and exactly one verdict permits it; this file does not invent a level above what lane 9 will say');

/* A stance this file has never heard of must not become a directional watch. */
ok(A.clampStance('STRONG BUY', 'MOVING').stance === 'WAIT',
  'an unrecognised stance falls to WAIT even when confirmation WOULD have permitted one — '
  + 'the permissive path is never the default');

/* ── §2 — the closed vocabulary is not coerced ──────────────────────────────*/
console.log('\n  §2 — a nearly-right answer is not a right answer');

const fuzzy = await A.readCandidate(cand, lane, null, deps({ ...GOOD, direction: 'CAUTIOUSLY BULLISH' }));
ok(fuzzy.outcome === 'MALFORMED' && fuzzy.reading === null,
  '"CAUTIOUSLY BULLISH" is MALFORMED — a downstream `=== "POSITIVE"` reads it as false while a '
  + 'human reads it as true, and that gap is where a wrong alert lives');
ok(/CAUTIOUSLY BULLISH/.test(fuzzy.detail) || /direction/.test(fuzzy.detail),
  'and the detail names the field that failed, so it is fixable');

const missing = { ...GOOD }; delete missing.confidence;
const miss = await A.readCandidate(cand, lane, null, deps(missing));
ok(miss.outcome === 'MALFORMED',
  'a MISSING field is MALFORMED too — never defaulted. A silently defaulted field is a fabricated '
  + 'answer wearing the shape of a real one');

const prose = await A.readCandidate(cand, lane, null, deps('I think this is quite bearish for the stock.'));
ok(prose.outcome === 'MALFORMED' && /no JSON/.test(prose.detail),
  'and free prose is MALFORMED — its text is kept in rawReply rather than parsed out of hope');
ok(prose.rawReply && /quite bearish/.test(prose.rawReply),
  'the raw reply is kept, because a model that keeps answering in prose is a prompt defect to fix');

/* Every MALFORMED path must still be safe. */
for (const r of [fuzzy, miss, prose]) {
  ok(r.stance === 'WAIT', 'a MALFORMED reply publishes WAIT — an unreadable reply is not a stance');
}

/* ── §3 — four outcomes, and none of them is quiet success ──────────────────*/
console.log('\n  §3 — no failure is shaped like success');

const off = await A.readCandidate(cand, lane, null,
  { ask: says(GOOD), aiAvailable: () => ({ enabled: false, keyPresent: false, reason: 'CLAUDE_AI_ENABLED is not true' }) });
ok(off.outcome === 'UNAVAILABLE' && /CLAUDE_AI_ENABLED/.test(off.detail),
  'a disabled model is UNAVAILABLE and says which of the four causes it was, when it can');
ok(off.reading === null, 'with no reading at all — not an empty one, which would render as a clean bill of health');

const silent = await A.readCandidate(cand, lane, null, { ask: async () => null, aiAvailable: avail });
ok(silent.outcome === 'UNAVAILABLE' && /no answer/.test(silent.detail),
  'a null answer is UNAVAILABLE, and the detail says all four causes mean the same thing');

const threw = await A.readCandidate(cand, lane, null,
  { ask: async () => { throw new Error('socket hang up'); }, aiAvailable: avail });
ok(threw.outcome === 'UNAVAILABLE' && /socket hang up/.test(threw.detail),
  'a thrown error is UNAVAILABLE and carries the cause — it does not escape and kill the scan');

const unclear = await A.readCandidate(cand, lane, null,
  deps({ ...GOOD, direction: 'UNCLEAR', stance: 'WAIT' }));
ok(unclear.outcome === 'UNKNOWN' && unclear.reading !== null,
  'a model that READ the headline and declined is UNKNOWN, and its reading is kept');
ok(unclear.outcome !== off.outcome,
  'UNKNOWN and UNAVAILABLE are different outcomes — "it saw nothing alarming" and "it was never '
  + 'asked" must never collapse into one, or the second will eventually be read as the first');

/* ── §4 — the two halves of an alert never merge ────────────────────────────*/
console.log('\n  §4 — measured and opinion, kept apart');

const good = await A.readCandidate(cand, lane, { verdict: 'MOVING', reason: 'NIFTY -1.4%' }, deps(GOOD));
ok(good.grade === 'OPINION' && /never be merged/.test(good.gradeNote),
  'every row is graded OPINION and says so in words, not only in a field name');
ok(good.computed.score === 9.1 && good.computed.tier === 'B',
  'the computed block carries the heuristic score and the source tier');
ok(good.reading.why && good.computed.score !== undefined
  && !Object.prototype.hasOwnProperty.call(good.reading, 'score'),
  'and the model never writes into the computed block — the score is not something it can revise');

const txt = A.formatAlert(good);
ok(/MEASURED/.test(txt) && /READING \[OPINION/.test(txt),
  'the rendered alert prints the boundary between the two, because a reader must never have to '
  + 'guess which half of an alert was measured');
ok(txt.indexOf('MEASURED') < txt.indexOf('READING'),
  'measured first, so the opinion is read in the context of what is actually known');
ok(/derivatives        MOVING/.test(txt), 'and the derivatives verdict is on the face of the alert');

const clampTxt = A.formatAlert(unev);
ok(/STANCE  WAIT/.test(clampTxt) && /proposed PUT WATCH and was overruled/.test(clampTxt),
  'a clamped alert prints the override on its face — invisible disagreement is the failure this '
  + 'whole mechanism exists to prevent');

const offTxt = A.formatAlert(off);
ok(/NOT "nothing to report"/.test(offTxt),
  'and an alert with no reading says so explicitly, rather than showing an empty section that '
  + 'reads as all-clear');

/* ── §5 — the prompt does not feed the system its own answer ────────────────*/
console.log('\n  §5 — no corroboration loop');

const user = A.buildUser(cand, lane);
/* WORD-BOUNDED, and the boundary is load-bearing. A bare /9\.1/ also matches the
 * ISO timestamp in `cand.at`: the only dot in an ISO string is SS.mmm, so seconds
 * ending in 9 with milliseconds starting 1 produce "59.123". Measured collision
 * rate: 1.00% of runs. This test failed once and passed on a re-run, which is
 * worse than failing every time — a flaky test teaches you to press the button
 * again. 9\.1 rejects "59.123" and still catches "score 9.1/10". */
ok(!/9\.1/.test(user) && !/score/i.test(user),
  'the score is NOT sent to the model — a model told "this scored 9.1/10" agrees with a number it '
  + 'cannot check, and that agreement reads afterwards as independent corroboration');
ok(!/8\.5|threshold|top.?2|rank/i.test(user),
  'nor the threshold, the rank, or that it reached the commander at all');
ok(/RELIANCE/.test(user) && /SEBI probes/.test(user) && /not an exchange or regulator filing/.test(user),
  'it gets the symbols, the headline, and the fact that the source is a media report');

ok(/Never state one/.test(A.SYSTEM) && /it does\n   not exist for you/.test(A.SYSTEM),
  'the prompt forbids stating any number not in the text — the model has no prices and must not '
  + 'produce one that looks like it did');
ok(/allegation, an\n.*investigation, a show-cause notice, an interim order and a final order/s.test(A.SYSTEM),
  'and it asks for the five enforcement stages the design requires to be told apart (task 3)');
ok(/weak guidance/.test(A.SYSTEM), 'and refuses good profit as bullish when guidance is weak (task 2)');
ok(/transmission channel/.test(A.SYSTEM),
  'and requires a named transmission channel before calling a global event directional (task 7)');
ok(/PROPOSAL only/.test(A.SYSTEM),
  'and tells the model plainly that its stance is a proposal — the clamp is not a trick played on it');

/* ── §6 — the batch, and the number that makes the gap visible ──────────────*/
console.log('\n  §6 — reading the commander\'s top-2');

const top = [
  { id: 'fo3:RELIANCE:x', ...cand, lane: 'governance' },
  { id: 'fo1:NIFTY:y', symbols: ['NIFTY'], title: 'RBI holds rate', score: 8.7, lane: 'reg30', tier: 'B' },
];
const batch = await A.readTop(top, { governance: lane, reg30: { id: 'reg30', name: 'Reg-30', status: 'LIVE' } },
  [{ id: 'fo3:RELIANCE:x', verdict: 'UNEVALUABLE', reason: 'single stock' },
   { id: 'fo1:NIFTY:y', verdict: 'MOVING', reason: 'NIFTY -1.4%' }], deps(GOOD));

ok(batch.rows.length === 2, 'both candidates are read');
ok(batch.clampedToWait === 1,
  'and clampedToWait COUNTS the overrides — the missing per-stock derivatives feed becomes a number '
  + 'on every run instead of a paragraph in a document nobody re-reads');
ok(batch.rows[0].stance === 'WAIT' && batch.rows[1].stance === 'PUT WATCH',
  'the single-stock catalyst clamps and the index one does not — which is exactly the shape of the gap');
ok(batch.tally.OK === 2, 'the tally counts outcomes by kind');
ok(/INDEX\s*\n?\s*option chain only/.test(batch.note.replace(/\s+/g, ' ')) || /INDEX option chain only/.test(batch.note),
  'and the note states why WAIT is the common case here rather than leaving it to be discovered');

const empty = await A.readTop([], {}, [], deps(GOOD));
ok(empty.rows.length === 0 && empty.tally.OK === 0 && empty.clampedToWait === 0,
  'an empty top-2 reads nothing and calls no model — the commander already refused to call that '
  + '"nothing happened", and this layer does not re-open the question');

/* ── §7 — the cache, and the thing it must NOT cache ────────────────────────
 *
 * The scan runs on a 60-second tick and a candidate survives for hours. Without
 * a cache the same unchanged headline goes to the model every minute for the
 * rest of the session — a cost with no ceiling, for no new information. */
console.log('\n  §7 — reading once, not every minute');

let calls = 0;
const counting = { ask: async () => { calls++; return JSON.stringify(GOOD); }, aiAvailable: avail };
const cache = new Map();
const one = [{ id: 'fo3:RELIANCE:x', ...cand, lane: 'governance' }];
const lanes = { governance: lane };
const stale = [{ id: 'fo3:RELIANCE:x', verdict: 'UNEVALUABLE', reason: 'single stock' }];

const first = await A.readTop(one, lanes, stale, { ...counting, cache });
ok(calls === 1 && first.modelCalls === 1 && first.rows[0].cached === false,
  'the first tick calls the model once');

const second = await A.readTop(one, lanes, stale, { ...counting, cache });
ok(calls === 1 && second.modelCalls === 0 && second.reusedReadings === 1,
  'the second tick calls it ZERO times — the headline did not change, so re-reading it says nothing new');
ok(second.rows[0].cached === true && second.rows[0].readAt === first.rows[0].at,
  'and the row says it is cached and when it was actually read — a stance published under today\'s '
  + 'timestamp from this morning\'s reading is exactly the quiet staleness this codebase keeps finding');

/* The confirmation is recomputed live every tick. The reading is durable; the
 * verdict is not. So the clamp must be re-applied, not replayed. */
const moved = await A.readTop(one, lanes,
  [{ id: 'fo3:RELIANCE:x', verdict: 'MOVING', reason: 'NIFTY -1.4%' }], { ...counting, cache });
ok(calls === 1, 'a changed confirmation still does not re-call the model');
ok(moved.rows[0].stance === 'PUT WATCH' && moved.rows[0].clamped === false,
  'but the CLAMP is re-applied against the new verdict — the cached row now publishes the stance it '
  + 'was refused a minute ago, because the derivatives moved');
ok(moved.rows[0].computed.confirmation === 'MOVING',
  'and the computed block carries the fresh verdict, not the one that was cached with the reading');

const backTo = await A.readTop(one, lanes, stale, { ...counting, cache });
ok(backTo.rows[0].stance === 'WAIT' && backTo.rows[0].clamped === true,
  'and it clamps back when the move fades — the permission is not sticky');

/* An UNAVAILABLE cached would turn one timeout into a whole session of silence. */
let attempts = 0;
const flaky = new Map();
const failing = { ask: async () => { attempts++; return null; }, aiAvailable: avail };
await A.readTop(one, lanes, stale, { ...failing, cache: flaky });
await A.readTop(one, lanes, stale, { ...failing, cache: flaky });
ok(attempts === 2 && flaky.size === 0,
  'UNAVAILABLE is NOT cached — a transient timeout must not become a whole session of silence');

const expired = new Map(cache);
const late = await A.readTop(one, lanes, stale,
  { ...counting, cache: expired, now: () => Date.now() + A.CACHE_MS + 1000 });
ok(calls === 2 && late.rows[0].cached === false,
  'and a reading older than the cache window is re-read rather than served forever');

/* ── §8 — the wiring, checked rather than assumed ───────────────────────────
 *
 * `test/fo-lanes.test.js` §9 caught two invented symbols this way — a
 * `_lastIndexQuotes` in no file, and a `getMeta().underlyingKey` that getMeta
 * does not return. Both would have looked wired and been permanently dead. The
 * same check, for the same reason. */
console.log('\n  §8 — server.js publishes the clamped stance, not the model\'s');

const fs = require('fs');
const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const code = server.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

ok(/foAnalyst\.readTop\(/.test(code) && /cache: _foReadCache/.test(code),
  'the scan reads the top-2 through readTop, with the cache attached — without it the same '
  + 'headline goes to the model every 60 seconds all session');
ok(/foAnalyst\.formatAlert\(row\)/.test(code),
  'and the delivered body is formatAlert, so the MEASURED/OPINION boundary and any override are '
  + 'on the face of the message rather than only in an API response nobody opens');
ok(/\$\{row\.stance\}/.test(code),
  'the title carries row.stance — the CLAMPED stance');

/* NARROWED 2026-09-08, with the proof kept.
 *
 * This was `!/reading\.stance/.test(code)` over the whole file. That forbids the
 * ONE correct use of the model's stance: passing it INTO the clamp. When the ten
 * agents were wired, `server.js` grew
 *
 *     foAgents.clampStance(hit.row.reading.stance, gates)
 *
 * — a cached reading being re-clamped against fresh gates, which publishes
 * `re.stance`. The old assertion failed on exactly the mechanism it exists to
 * guarantee, so its implementation was wrong while its intent was right.
 *
 * The intent is about what a NOTIFICATION SHOWS. So the scan is now the delivery
 * payloads, not the file. `assertNoRawStanceInTitles` is exercised below against a
 * synthetic defect to prove it is not merely a weaker assertion. */
const titles = [...code.matchAll(/title:\s*(`[^`]*`|[^,\n]+)/g)].map((m) => m[1]);
const assertNoRawStanceInTitles = (list) =>
  list.filter((t) => /reading\.stance|proposedStance/.test(t));

ok(titles.length >= 2, `${titles.length} alert titles found to scan`);
ok(assertNoRawStanceInTitles(titles).length === 0,
  'and NO notification title carries reading.stance or the proposal — the model\'s own answer must '
  + 'not be what a phone shows, whatever the code does with it internally');
ok(assertNoRawStanceInTitles(['`${row.reading.stance} · X`']).length === 1,
  'and the scan is proved to catch that: a synthetic title publishing the model\'s raw stance is flagged');
ok(/the model proposed \$\{row\.proposedStance\}/.test(code)
  || /proposed \$\{row\.proposedStance\}/.test(code),
  'while the proposal DOES appear in the body beside the word "proposed" — showing the override is '
  + 'the point; hiding the disagreement was never the goal');
ok(/analyst\.clampedToWait/.test(code),
  'and the override count is logged, so a missing feed shows up as a number in the console');

ok(!/claudeAi\./.test(code),
  'no `claudeAi.` — that identifier is not bound in server.js, and a route referencing it would '
  + 'throw only when someone finally opened it');

for (const fn of ['readTop', 'formatAlert', 'STANCE_PERMITTING']) {
  ok(typeof A[fn] !== 'undefined', `fo-analyst really exports ${fn}, which server.js calls`);
}

/* ── §9 — the page, which can commit the same failure more easily ───────────
 *
 * `docs/117` §0: a monitoring system's worst output is silence that reads as
 * "nothing happened" when it means "I cannot look". A UI commits that more
 * easily than an API does, because ten cards that look alike read as "all fine"
 * before anyone has read a word.
 *
 * Measured on the owner's 2560x1330 panel with tools/ui-measure.js against a
 * fully populated stub — ten lane cards and two alerts:
 *   scroll  none / none      clip  clean      fonts  dominant 13px, 2 of 126 under 12px
 * These assertions guard the properties that measurement cannot see. */
console.log('\n  §9 — the page does not launder blindness into calm');

const page = fs.readFileSync(path.join(ROOT, 'public', 'fo-monitor.html'), 'utf8');

/* Written against the INVARIANT, not against the exact class string. The first
 * version required a closing quote immediately after the status class, so adding
 * ` clickable` to the same attribute broke it while the invariant — the colour
 * comes from the SOURCE STATUS — was untouched. Proved below to still reject a
 * colour derived from anything else. */
const laneClass = /class="lane L-\$\{esc\(l\.status\)\}[^"]*"/;
const pillClass = /class="pill s-\$\{esc\(l\.status\)\}[^"]*"/;
ok(laneClass.test(page) && pillClass.test(page),
  'a lane\'s colour comes from l.status — whether it HAS a source — and never from whether it '
  + 'found something, so a blind lane can never render calm');
ok(!laneClass.test('class="lane L-${found > 0 ? A : B}"'),
  'and the check is proved to reject a colour derived from what the lane FOUND — which is exactly '
  + 'the substitution that would make six blind lanes look calm');
/* UPDATED 2026-10-10 (PROGRESS-S1): the page moved its colours onto the shared
   tokens (public/css/tokens.css, --red: #ff5470 on the dark theme), so the pill reads
   `color:var(--red)` where it used to read the literal #ffc8d1 — and this assertion
   failed on the spelling while the invariant held. It now accepts the literal OR the
   red token, and additionally refuses any green on the NO_SOURCE rules, which is the
   property the message actually claims. */
{
  const pillRule = (page.match(/\.s-NO_SOURCE\{[^}]*\}/) || [''])[0];
  const laneRule = (page.match(/\.L-NO_SOURCE\{[^}]*\}/) || [''])[0];
  /* and the lane's left border may be the literal rgba(255,84,112,…) or any
     expression built on the red token — the UI session moved it to
     color-mix(in srgb, var(--red) 60%, transparent) on 2026-10-10. */
  ok(/#ffc8d1|var\(--red\)/.test(pillRule) && /border-left-color:(rgba\(255,84,112|[^;}]*var\(--red\))/.test(laneRule)
     && !/green|#0a9d6e|#00ff9c|var\(--(green|ok|good)\)/i.test(pillRule + laneRule),
    'NO_SOURCE has its own alarm colour and is never green');
}
ok(/quiet — but blind/.test(page) && /cannot look/.test(page),
  'a quiet PARTIAL lane says "quiet — but blind" and a NO_SOURCE lane says "cannot look" — '
  + 'neither is allowed to render as an ordinary empty count');
ok(/'nothing this run'/.test(page),
  'while a LIVE lane with nothing is the ONE card allowed to be quiet and calm');

ok(/if \(!mon\.lastRun\)/.test(page) && /The scan has not run/.test(page)
  && /nothing has been looked at/.test(page),
  'a scan that never ran renders "nothing has been looked at" — NOT an empty result, which is the '
  + 'same distinction the lanes draw one layer down');
ok(/cmd\.note \|\| 'This is not evidence that nothing happened\.'/.test(page),
  'and an empty top-2 prints the commander\'s own refusal to mean "nothing happened"');

ok(/class="half measured"/.test(page) && /class="half opinion"/.test(page),
  'the alert splits measured from opinion into two blocks');
ok(/\.half\.opinion\{[^}]*border-top:1px dashed/.test(page),
  'with a printed rule between them, not merely different words');
ok(/\[OPINION\] written by a language model, not measured/.test(page),
  'and the opinion half is labelled in full on the page, not only in an API field');
ok(/This is <b>not<\/b> "nothing to report"\. No reading was obtained\./.test(page),
  'an UNAVAILABLE reading says so in words — an empty section would read as a clean bill of health');
ok(/Overruled: the model proposed/.test(page),
  'and a clamped stance shows the override on the card, not just in JSON');

ok(/const numOr = \(v, dash\) => \(v === null \|\| v === undefined/.test(page),
  'null renders as a dash, never as 0 — a count that was never computed must not be '
  + 'indistinguishable from a computed zero');
ok(/This page shows nothing rather than showing zeros/.test(page),
  'and an API failure blanks the page rather than filling it with zeros, which would be '
  + 'indistinguishable from a quiet market');

/* Headlines come from RSS. Every interpolation of them is escaped. */
const interps = [...page.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1].trim());
/* The two header fields are set with textContent, which cannot be made to
 * execute markup. Pinned here so the exemption below stays true: if either ever
 * becomes innerHTML, this fails before the scan gets a chance to pass. */
ok(/\$\('dtitle'\)\.textContent =/.test(page) && /\$\('dwho'\)\.textContent =/.test(page),
  'the detail header is set with textContent, not innerHTML — so it can never be the hole');
ok(!/\$\('dtitle'\)\.innerHTML|\$\('dwho'\)\.innerHTML/.test(page),
  'and neither is ever assigned innerHTML anywhere');

/* Everything that reaches innerHTML must be escaped. The two textContent-bound
 * object fields are excluded BY NAME, justified by the two assertions above —
 * escaping them would render a literal `&amp;` in a lane title, which is visible
 * corruption rather than safety. This exclusion caught a real one: `l.name` was
 * flagged, and the fix was to make the whole header text rather than to widen
 * the exemption. */
const RSS_FIELD = /\b(title|symbols|reason|detail|why|missing|invalidation|source|name)\b/;
/* Scanned per LINE, not per interpolation: the exemption is a property of where
 * the value LANDS, and only the surrounding line says that. An earlier attempt
 * tested the interpolation body itself — which is just `l.name`, and never
 * starts with `title:` — so the exemption silently matched nothing and the scan
 * failed on a value that was already safe. */
const risky = [];
for (const line of page.split('\n')) {
  if (/(^|[{,])\s*(title|who):/.test(line)) continue;    // textContent-bound, pinned above
  for (const m of line.matchAll(/\$\{([^}]*)\}/g)) {
    const x = m[1].trim();
    if (RSS_FIELD.test(x) && !/esc\(/.test(x)) risky.push(x);
  }
}
ok(risky.length === 0,
  `every RSS-derived field that reaches innerHTML is escaped${risky.length ? ': ' + risky.join(' | ') : ''}`);
ok(interps.length >= 50 && risky.length === 0,
  `${interps.length} interpolations scanned across the page`);

/* ── §10 — the detail panel ─────────────────────────────────────────────────
 *
 * Clicking a card opens a full panel listing everything point by point.
 * Measured in a real browser against a populated stub, 2560x1330:
 *   10 lane cards + 2 alert cards · lane detail 8 points · alert detail 21 points
 *   page scroll while the panel is open: 0 / 0 · Esc closes it
 *
 * These assertions guard the parts a screenshot cannot show. */
console.log('\n  §10 — click through to the full detail');

/* ── THE DEFECT THIS SECTION FAILED TO CATCH THE FIRST TIME ─────────────────
 *
 * Measured 2026-09-09 in a real browser against the live server:
 *
 *     #detail.hidden            true          <- the PROPERTY
 *     computed display          "flex"        <- NOT hidden
 *     bounding box              2378 x 1505   <- the whole viewport
 *     elementFromPoint(centre)  "dbody"       <- on top of everything
 *
 * `[hidden]{display:none}` comes from the USER-AGENT stylesheet, so any author
 * rule that sets display — here `.detail{display:flex}` — wins. The empty panel
 * sat over the page from load, showing the placeholder title, and swallowed every
 * click on the cards underneath. The scrim was unaffected only because it never
 * set display.
 *
 * The original assertions passed because the browser check read
 * `document.getElementById('detail').hidden` — the property, which was true.
 * That is the same error as trusting `scrollHeight` instead of attempting to
 * scroll: asking the DOM what it intends rather than what it renders.
 *
 * `public/dashboard.html` already carried `[hidden]{ display:none; }`. The
 * convention existed; this page omitted it. So it is a rule now. */
const HIDDEN_GUARD = /\[hidden\]\s*\{[^}]*display\s*:\s*none/i;
ok(HIDDEN_GUARD.test(page),
  'the page defines [hidden]{display:none} — without it the UA rule loses to any author display '
  + 'rule, and an element with hidden=true still renders');
ok(/\[hidden\]\{display:none!important\}/.test(page),
  'and marks it !important, so a later display rule on the panel cannot silently undo it');
ok(page.indexOf('[hidden]') < page.indexOf('.detail{position:fixed'),
  'declared before the rule that broke it, so the file reads in the order it applies');

/* Every page that toggles `hidden` needs the guard. Two do today; both have it.
   A ratchet, so a third page cannot ship without one. */
{
  const PUB = path.join(ROOT, 'public');
  const usesHidden = fs.readdirSync(PUB).filter((f) => f.endsWith('.html'))
    .filter((f) => /<[a-z][^>]*\shidden(?=[\s>])/i.test(fs.readFileSync(path.join(PUB, f), 'utf8'))
                || /\.hidden\s*=/.test(fs.readFileSync(path.join(PUB, f), 'utf8')));
  const unguarded = usesHidden.filter((f) => !HIDDEN_GUARD.test(fs.readFileSync(path.join(PUB, f), 'utf8')));
  ok(usesHidden.length >= 2 && unguarded.length === 0,
    `all ${usesHidden.length} page(s) that toggle the hidden attribute define the guard`
    + (unguarded.length ? ` — missing: ${unguarded.join(', ')}` : ''));
}

ok(/data-detail="lane"/.test(page) && /data-detail="alert"/.test(page),
  'both lane cards and alert cards are marked as openable');
ok(/tabindex="0"[\s\S]{0,80}role="button"/.test(page) || /role="button"[\s\S]{0,80}tabindex="0"/.test(page),
  'and they are reachable by keyboard — a detail panel only a mouse can open is one half the '
  + 'operators cannot open');
ok(/e\.key !== 'Enter' && e\.key !== ' '/.test(page), 'Enter and Space activate a card');
ok(/e\.key === 'Escape'/.test(page) && /scrim.*addEventListener\('click', closeDetail\)/.test(page),
  'Escape and a backdrop click close it');
ok(/document\.addEventListener\('click', onActivate\)/.test(page),
  'the handler is delegated — the cards are re-rendered on every refresh, and a listener bound to a '
  + 'replaced node is a listener bound to nothing');

/* THE DEFECT THIS SECTION WAS WRITTEN FOR.
 *
 * The first version built the row list separately in the grid and in the detail
 * panel, in OPPOSITE orders. Two readers can carry the same id, so a card
 * rendered the agent's reading while its own detail panel rendered the index
 * reader's — different data, same id, same click. Found by clicking it in a real
 * browser, not by reading the code. */
ok(/function allRows\(\)/.test(page),
  'there is ONE row list function');
const gridUsesAll = /const rows = allRows\(\)/.test(page);
const detailUsesAll = /allRows\(\)\.find\(\(r\) => r\.id === id\)/.test(page);
ok(gridUsesAll && detailUsesAll,
  'and BOTH the card grid and the detail panel use it — otherwise a card and its own detail can '
  + 'show different data for the same id, which is what happened');
ok(/seen\.has\(r\.id\)/.test(page),
  'it dedupes by id, so a candidate reaching both readers renders once, not twice');

ok(/counter-increment:pt/.test(page) && /content:counter\(pt\)/.test(page),
  'the points are NUMBERED BY CSS, so inserting a fact can never leave the list mis-numbered');
ok(/\.detail\{position:fixed/.test(page) && /\.dbody\{[^}]*overflow:auto/.test(page),
  'the panel is fixed and scrolls INSIDE itself — opening it never makes the page scroll, which is '
  + 'the same rule /js/fit.js applies to the page body');

/* The summary view's honesty rules must survive into the detail view, which is
   where a reader actually decides something. */
ok(/sec\('m', 'Measured/.test(page) && /sec\('o', 'Reading — \[OPINION\]/.test(page),
  'the detail keeps MEASURED and OPINION in separate labelled sections');
ok(/NOT a probability that the stock falls/.test(page),
  'and the likelihood point says in full that it is not a probability the stock falls');
ok(/UNCALIBRATED until enough have been scored/.test(page),
  'and that it is uncalibrated');
ok(/The model was OVERRULED/.test(page),
  'a clamped stance gets its own numbered point naming the override');
ok(/never be asked/.test(page),
  'and a NO_SOURCE lane\'s detail says its agent will never be asked anything — the blindness is '
  + 'followed through to its consequence rather than left as a status word');

/* The rail owns the page list; an unreachable page is the defect it exists for. */
const rail = fs.readFileSync(path.join(ROOT, 'public', 'js', 'rail.js'), 'utf8');
ok(/h: '\/fo-monitor\.html'/.test(rail), 'the page is listed in the rail, so it is reachable');
ok(/data-fit/.test(page) && /js\/fit\.js/.test(page) && /js\/rail\.js/.test(page),
  'and it opts into the shared shell rather than inventing its own');

console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
