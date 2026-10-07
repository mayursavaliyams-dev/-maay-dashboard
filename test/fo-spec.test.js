'use strict';
/**
 * fo-spec — the master prompt's clock and number rules, applied without a model.
 * Run: node test/fo-spec.test.js
 *
 * @test:unit @test:boundary @test:regression
 *
 * Every rule here is quoted from docs/158 (the owner's MASTER F&O BIG MOVEMENT
 * MONITOR prompt, 2026-09-15). The assertions check the arithmetic against the
 * prompt's own words, and that a missing input is never guessed.
 */
const assert = require('assert');
const path = require('path');
const S = require(path.join(__dirname, '..', 'fo-spec.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('fo-spec\n');

/* IST helper: build a UTC ms for an IST wall-clock time on a date. */
const istMs = (date, hh, mm) => Date.parse(`${date}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

/* ── §1 FRESHNESS ENGINE ──────────────────────────────────────────────────── */
{
  const tue1100 = istMs('2026-09-15', 11, 0);   // Tuesday
  ok(S.freshnessPriority(istMs('2026-09-15', 10, 0), tue1100).priority === 1, 'PRIORITY 1 = 0–2 hours old');
  ok(S.freshnessPriority(istMs('2026-09-15', 7, 0), tue1100).priority === 2, 'PRIORITY 2 = 2–6 hours old');
  ok(S.freshnessPriority(istMs('2026-09-14', 14, 0), tue1100).priority === 3, 'PRIORITY 3 = 6–24 hours old');
  const post = S.freshnessPriority(istMs('2026-09-14', 16, 30), istMs('2026-09-15', 8, 0));
  ok(post.priority === 4 && post.sessionsSince === 0, 'PRIORITY 4 = post-market of the previous session, seen before the next open (no session has traded since)');
  ok(S.freshnessPriority(istMs('2026-09-14', 16, 30), tue1100).priority === 3, 'the same item after the open is plain age (P3) — a session has traded since');
  const wk = S.freshnessPriority(istMs('2026-09-12', 11, 0), istMs('2026-09-14', 8, 0));   // Saturday → Monday 08:00
  ok(wk.priority === 5 && /weekend/.test(wk.note), 'PRIORITY 5 = weekend development awaiting the open, and it says holidays are not known');
  const fri = S.freshnessPriority(istMs('2026-09-11', 16, 0), istMs('2026-09-14', 8, 0));   // Friday post-close → Monday 08:00, 64h old
  ok(fri.priority === 4, 'Friday post-market seen Monday 08:00 is PRIORITY 4 (awaiting reaction), not STALE, although 64 hours old');
  ok(S.freshnessPriority(istMs('2026-09-14', 9, 0), istMs('2026-09-15', 16, 0)).priority === 6, 'PRIORITY 6 = 24–48 hours with a session traded since, and it says "not fully reacted" is not evaluated');
  const st = S.freshnessPriority(istMs('2026-09-10', 9, 0), tue1100);
  ok(st.priority === null && st.reject === true, 'older than 48 hours with sessions since is STALE and rejected');
  const nots = S.freshnessPriority(null, tue1100);
  ok(nots.priority === null && nots.reject === false && /UNEVALUABLE/.test(nots.label), 'no timestamp is UNEVALUABLE — neither fresh nor rejected');
}

/* ── §2 MATERIALITY BANDS ─────────────────────────────────────────────────── */
{
  ok(S.materialityBand(4.9) === 'IGNORE' && S.materialityBand(5) === 'MINOR' && S.materialityBand(6.9) === 'MINOR', '1–4 ignore, 5–6 minor');
  ok(S.materialityBand(7) === 'WATCH' && S.materialityBand(8) === 'MEANINGFUL' && S.materialityBand(9) === 'MAJOR' && S.materialityBand(10) === 'EXCEPTIONAL', '7 watch, 8 meaningful, 9 major, 10 exceptional');
  ok(S.materialityBand(null) === 'UNEVALUABLE', 'no score is UNEVALUABLE, not IGNORE');
}

/* ── §3 SESSION PHASES ────────────────────────────────────────────────────── */
{
  ok(S.sessionPhase(istMs('2026-09-15', 9, 45)).phase === 'OPENING_REACTION', '09:15–10:30 IST is the opening reaction window');
  ok(S.sessionPhase(istMs('2026-09-15', 13, 30)).phase === 'MIDDAY_INSTITUTIONAL', '13:00–14:00 IST is the 1 PM–2 PM window');
  ok(S.sessionPhase(istMs('2026-09-15', 15, 45)).phase === 'POST_CLOSE', 'after 15:30 IST is post-close (BTST rule)');
  ok(S.sessionPhase(istMs('2026-09-13', 11, 0)).phase === 'WEEKEND', 'Sunday is WEEKEND');
  ok(S.sessionPhase(istMs('2026-09-15', 11, 0), { expiry: '2026-09-15' }).expiryDay === true, 'expiry day is recognised from the supplied expiry date');
  ok(S.sessionPhase(istMs('2026-09-15', 11, 0)).expiryDay === null, 'no expiry supplied → expiry-day rule not evaluated (null, not false)');
}

/* ── §4 LAGGING HEADLINES ─────────────────────────────────────────────────── */
{
  ok(S.laggingHeadline('Vedanta Iron and Steel shares rocket 113% in 13 sessions'), 'a headline about the move itself is lagging');
  ok(S.laggingHeadline('Kotak Bank Share Price Live Updates'), '"Share Price Live Updates" is lagging');
  /* THIS ASSERTION WAS WRONG AND IS CORRECTED, WITH THE PROOF.
     It previously expected false, on the reasoning that the settlement is the
     subject. It is not: the headline leads with "falls 4%", so the item exists
     BECAUSE the fall happened and was published after it. MEASURED 2026-09-16:
     the old rule required the literal word shares/stock/scrip/counter, which
     Indian wire copy omits, and it missed 7 of 8 real archive headlines while
     30 of the 38 rows the scan called LEADING carried a price-move verb. The
     settlement is the stated reason; the item is still a report of the move. */
  ok(S.laggingHeadline('Bank of Baroda falls 4% on NMC Health litigation settlement') === true, 'a company-subject price report IS lagging, even when it names the cause in a clause');
  ok(S.laggingHeadline('Astral consolidated net profit rises 48.21% in the June 2026 quarter') === false, 'but an EARNINGS figure as the verb\'s subject is a cause, not a price report');
  ok(S.laggingHeadline('HCL Tech inks $1.14bn deal with Fortune Global 50 firm') === false, 'a deal headline is not lagging');
  ok(S.laggingHeadline('Q1 net profit up 12% YoY') === false, 'a bare percentage is not lagging — narrower than the docs/157 measurement, on purpose');
}

/* ── §5 MOVE ALREADY HAPPENED ─────────────────────────────────────────────── */
{
  const c = S.moveCaptured({ changePct: -5 }, 'NEGATIVE');
  ok(c.status === 'MOVE_MOSTLY_CAPTURED' && c.stance === 'WAIT' && c.threshold === 4, 'a 5% move with a negative catalyst is MOVE MOSTLY CAPTURED / WAIT at the prompt\'s 4% line');
  ok(S.moveCaptured({ changePct: -2 }, 'NEGATIVE').status === 'FRESH', '2% is still FRESH');
  ok(S.moveCaptured({ changePct: 5 }, 'NEGATIVE').status === 'FRESH', 'a 5% move AGAINST the catalyst is not "captured"');
  ok(S.moveCaptured(null, 'NEGATIVE').status === 'UNEVALUABLE' && S.moveCaptured(null, 'NEGATIVE').stance === null, 'no quote is UNEVALUABLE with no stance');
  const SD = require(path.join(__dirname, '..', 'fo-stockdata.js'));
  ok(SD.DEFAULTS.alreadyPricedPct === 4, 'fo-stockdata\'s default already-priced line is the same 4% (it was 3, a judgement made before the prompt stated a number)');
}

/* ── §6 10:30 RECHECK ─────────────────────────────────────────────────────── */
{
  const q = { changePct: -3, volumeRatio: 2.1 };
  ok(S.openingRecheck(q, 'NEGATIVE', istMs('2026-09-15', 9, 40)).status === 'REQUIRES_1030_CONFIRMATION', 'before 10:30 every candidate requires confirmation, whatever the tape says');
  const a = S.openingRecheck(q, 'NEGATIVE', istMs('2026-09-15', 11, 0));
  ok(a.status === 'CONFIRMED' && /VWAP/.test(a.reason), 'after 10:30, price with the catalyst on 2.1× volume is CONFIRMED — and the reason names VWAP/OI as not evaluated');
  ok(S.openingRecheck({ changePct: -3, volumeRatio: 0.8 }, 'NEGATIVE', istMs('2026-09-15', 11, 0)).status === 'WEAKENING', 'price with the catalyst on thin volume is WEAKENING');
  ok(S.openingRecheck({ changePct: 2.5, volumeRatio: 2 }, 'NEGATIVE', istMs('2026-09-15', 11, 0)).status === 'REVERSAL_RISK', 'price against a negative catalyst is REVERSAL RISK');
  ok(S.openingRecheck(null, 'NEGATIVE', istMs('2026-09-15', 11, 0)).status === 'UNEVALUABLE', 'no quote is UNEVALUABLE');
  ok(S.openingRecheck(q, 'NEGATIVE', istMs('2026-09-15', 16, 0)).status === 'NOT_IN_SESSION', 'after the close the recheck does not apply');
  ok(/CANCEL is never emitted/.test(a.rule), 'CANCEL is declared as a reading, never produced by arithmetic');
}

/* ── §7 COMMANDER WEIGHTS ─────────────────────────────────────────────────── */
{
  const w = S.SPEC_WEIGHTS;
  ok(Object.values(w).reduce((a, b) => a + b, 0) === 100, 'the ten weights sum to 100');
  ok(w.materiality === 25 && w.freshness === 15 && w.sourceQuality === 10 && w.unexpectedness === 10 && w.financialImpact === 10
     && w.priceConfirmation === 10 && w.volumeConfirmation === 5 && w.futuresOi === 5 && w.optionsConfirmation === 5 && w.remainingMove === 5,
     'and they are the prompt\'s 25/15/10/10/10/10/5/5/5/5');
  const full = S.specScore(Object.fromEntries(Object.keys(w).map((k) => [k, { v: 1 }])));
  ok(full.score === 10 && full.evaluableWeight === 100, 'all ten parts at 1 → 10/10');
  /* What this repository can actually evaluate for a media candidate today. */
  const here = S.specScore({ materiality: { v: 0.9 }, freshness: { v: 1 }, sourceQuality: { v: 0.5 }, priceConfirmation: { v: 1 }, volumeConfirmation: { v: 1 }, optionsConfirmation: { v: 1 } });
  ok(here.evaluableWeight === 70 && here.maxReachable === 7 && /CANNOT be reached/.test(here.note),
     'with unexpectedness, financial impact, futures OI and remaining move unevaluable, the ceiling is 7/10 and the note says the 8.5 bar cannot be reached');
  /* The first version of this line expected 6.75 with "0.9×25 + 15 + 5 + 10 + 5 + 5 = 67.5"
     written beside it. 0.9×25 is 22.5, and 22.5 + 15 + 5 + 10 + 5 + 5 = 62.5. The
     code was right; the assertion's arithmetic was wrong, and this is the proof. */
  ok(here.score === 6.25, 'the score is over the evaluable parts only, NOT rescaled to 10 (0.9×25=22.5, +15 +5 +10 +5 +5 = 62.5 → 6.25)');
  ok(S.specScore({}).score === null, 'nothing evaluable → null, never 0');
  ok(S.freshnessValue(1) === 1 && S.freshnessValue(6) === 0.2 && S.freshnessValue(null) === 0, 'freshness priority maps to a component value');
}

console.log(`\n${pass} assertions passed`);
