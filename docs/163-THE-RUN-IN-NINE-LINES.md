# 163 — The run in nine lines: the spec's own closing section, built

2026-09-16. The owner re-sent the MASTER F&O BIG MOVEMENT MONITOR prompt with
one instruction: *work with the F&O monitor*. The prompt is already recorded
verbatim in docs/158 with a clause-by-clause conformance map, so the question
was which unbuilt clause is worth the most. The answer is the spec's own last
section, because the spec states the test it has to pass:

> *"The user should be able to read the last section in 30 seconds and know
> exactly: what changed · which stock matters · which direction matters ·
> whether the move is still available · what would confirm or cancel."*

The monitor page had lanes, a top-2 ranking, an inbox, sources, moments and the
stock-option movers. It had no such section. It does now.

Grades: **[MEASURED]** counted · **[VERIFIED]** asserted by a test or observed ·
**[OPINION]** a disclosed judgement. Never merged.

---

## 1. The nine lines, and where each one comes from

`fo-brief.js`, pure, no I/O. Each line carries a value, a status, and the source
that produced it.

| # | line | source | when it is unavailable |
|---|---|---|---|
| 1 | MARKET BIAS | the index quotes lane 9 already fetched this scan | the scan retained no quote |
| 2 | BEST NEGATIVE SETUP | top-scoring candidate whose class the detector reads as negative | no candidate this run |
| 3 | BEST POSITIVE SETUP | the same, positive side | no candidate this run |
| 4 | FINAL #1 | commander ranking over 8.5/10 | the spec's own sentence, below |
| 5 | FINAL #2 | the second, or "only one setup was strong enough" | the spec allows one, or none |
| 6 | AVOID / ALREADY PRICED | `fo-spec.moveCaptured`, the spec's 4–6% "do not chase" rule at its lower bound | no candidate reached the reading layer, so the test ran on nothing |
| 7 | NEXT RECHECK | `fo-spec.sessionPhase` — the 10:30 rule, the 1–2 PM window, post-market, expiry | no phase |
| 8 | NEW MATERIAL EVENTS FOUND | lane scan counts, plus the pre-threshold F&O-attributed count | the scan has not run |
| 9 | CONFIDENCE IN THIS RUN | the basis, never a percentage — see §3 | the scan has not run |

## 2. What it refuses to do [VERIFIED by `test/fo-brief.test.js`, 25 assertions]

**A line is never dropped and never guessed.** The spec's DATA QUALITY RULE says
*"If any live data point is unavailable, write DATA NOT AVAILABLE / NOT
VERIFIED. Never fabricate."* With no scan at all, all nine lines print exactly
that phrase, each with the reason it is missing, and the page renders them in
amber. A missing input is not the same claim as "nothing happened", and the
distinction is visible rather than argued.

**A headline that reports the move cannot be a setup.** A 9.4-scoring PAYTM
headline that reports its own move is excluded from both the negative and
positive lines, however high it scored. That exclusion is asserted.

**Nothing cleared the bar is said in the spec's own words.** When the commander
has no top-2, FINAL #1 and FINAL #2 both read *"NO HIGH-CONVICTION F&O
BIG-MOVEMENT SETUP RIGHT NOW — WAIT."*

**The direction rule is labelled, not hidden.** Lines 2 and 3 use the
detector's event-class rule, and the source line carries its measured accuracy:
52.5%, against a 65% "always predict up" null (docs/161). A reader can dismiss
the line on its own stated evidence.

## 3. Confidence is a basis, not a percentage [OPINION, and the reason is measured]

The spec asks for "CONFIDENCE IN THIS RUN". A percentage would be the easiest
thing to print and the least honest. This system has never had a likelihood
scored against a real price: the calibration ledger stands at **0 of a minimum
30**. So the line states what confidence rests on instead:

- how many of the lanes had a real source this run
- how much of the F&O universe is detectable at all
- how many forecasts have ever been scored
- how many move-report headlines were kept out of the ranking

The test asserts that the value contains no confidence percentage, and that the
source line says why.

## 4. Where it appears

- **`GET /api/fo-monitor/brief`** — the nine lines, the market status in the
  spec's four words, the phase, and how many lines have no input.
- **`public/fo-monitor.html`** — at the top of the left column, above the top-2
  cards, as a definition list. Each row's title attribute carries the source.
  Measured at 2560×1330: **no vertical scroll, no horizontal scroll, no clipped
  region**. [VERIFIED, `tools/ui-measure.js`]
- One server change beyond the route: the scan **kept** the index quotes it
  already fetched for lane 9. They were being discarded, so MARKET BIAS had no
  source for a number the scan was holding in a local variable.

## 5. What this does not fix

The conformance map in docs/158 still stands for everything else. The lines are
only as good as the lanes behind them, and today four of ten lanes have a real
source, one has none at all, and the F&O universe is 18.1% detectable in the
running process because it predates the alias fix (docs/161 §2.2).

**The restart remains the single action that changes the most**: it turns on the
207-symbol alias table, the three live defects fixed in docs/161, the
stock-options sweep that has never written a record, and the calendar refresh.

## 6. State

Suite **172/172**. `test/fo-brief.test.js` 25 assertions. Page measured clean.
171 files staged, **nothing committed**.
