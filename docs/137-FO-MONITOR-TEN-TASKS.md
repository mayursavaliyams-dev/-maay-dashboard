# 137 — F&O Monitoring: ten tasks, each with the measurement behind it

Surveyed 2026-09-11 against `fo-lanes.js`, `fo-agents.js`, `fo-stockdata.js`,
`fo-calibration.js`, `fo-analyst.js`, `fo-monitor.js`,
`public/fo-monitor.html`, `data/news/` and `data/alerts-inbox.json`.

Grades: **[MEASURED]** counted this run · **[VERIFIED]** observed ·
**[UNKNOWN]** not established. Never merged.

**Nothing in this document has been built.** It is the task list, and each task
names the number that justifies it so that a later reader can disagree with the
evidence rather than with the opinion.

---


> **Status 2026-09-14 (late):** tasks 1, 3, 5, 6, 8, 9, 10 done; task 2 corrected (a clock existed all along — hourly on the 60s tick, cadence now on `/api/fo-monitor`); task 4 not done. Task 7 was a false finding: the ratchet enumerates every page in `public/` (my search matched only literal names), and fo-monitor.html measured 0 px scroll on 2026-09-15 (`docs/149`). Details in `docs/148`.

## 0. WHERE THE FEATURE STANDS TODAY [MEASURED]

| | |
|---|---|
| modules | 6, 2,126 lines |
| page | `public/fo-monitor.html`, 570 lines |
| routes | 8 under `/api/fo-monitor` and `/api/alerts` |
| tests | 4 of 6 modules covered, 246 assertions |
| lanes | 10 defined — **4 LIVE, 5 PARTIAL, 1 NO_SOURCE** |
| **lanes still declaring a missing source** | **10 of 10** |
| news pool | 21,820 items, 60 days, median 393/day |
| news sources | **5, all Tier-B media** |
| forecasts ever recorded | **0** |
| alerts inbox | 21 rows, **20 of them test artefacts** |

The machinery is built and the honesty rules are enforced. What is missing is
that it does not run by itself, its inputs are all secondary, and nothing it says
has ever been scored.

---

## TASK 1 — Stop `npm test` writing into the production alerts inbox
**Severity: HIGH. This is the fossil pattern again.**

**[MEASURED]** `data/alerts-inbox.json` holds 21 rows. **20 of them are test
artefacts** — ids `r0`…`r11`, `x`, `y`, `z`, `e1`, plus `catalyst:ABC` and
`catalyst:XYZ`, plus three `legacy:` rows dated 2023.

**[VERIFIED]** The cause is exact and small:

- `test/run.js` redirects `ALERTS_LEDGER_FILE` but **not `ALERTS_INBOX_FILE`**.
- `test/alerts.test.js` calls `new Alerts()` **twice with no `inboxFile`
  override**, so both write to the real file.

This is `docs/129` — *the test suite was the writer* — in a place the earlier fix
did not reach. Every run of the suite plants rows; every visit to the page
harvests them.

**Do:** add `ALERTS_INBOX_FILE` to the runner's redirect block; give
`test/alerts.test.js` its own temp inbox; extend
`test/no-test-writes-production.test.js` to fail if any `data/*.json` is modified
by a suite run, and ratchet the count.

**Do not:** delete the 20 rows silently. They are evidence; clear them in a
separate, stated step.

---

## TASK 2 — The scan has no clock
**Severity: HIGH. Everything else depends on it.**

**[VERIFIED]** There is **no timer anywhere** for the F&O monitor. It runs only
when something calls `POST /api/fo-monitor/scan`. A monitor that only looks when
you ask it is a search box.

**Consequence, [MEASURED]:** `data/fo-calibration.json` and
`data/fo-forecasts.json` **do not exist**. Not one forecast has ever been
written, so not one has ever been scored — and that cannot change while the scan
is on demand.

**Do:** run the scan on a market-hours interval, coalesced, with a visible
`lastScanAt` and `nextScanAt` on the page. Off-hours it must say *not scanning
because the market is closed*, never simply go quiet.

**The distinction that matters:** *"nothing found"* and *"did not look"* must
never render the same way. That rule is already the page's founding principle —
a lane's colour comes from whether it HAS a source, not from whether it found
something — and the clock is the same rule applied to time.

---

## TASK 3 — Every lane is reading second-hand
**Severity: HIGH. It is the ceiling on the whole feature.**

**[MEASURED]** 21,820 news items over 60 days from exactly five sources:
`et-markets` (7,081), `bs-markets` (6,936), `livemint` (3,527), `et-economy`
(3,406), `moneycontrol` (870).

**All five are Tier-B media. There is not one primary source.** No NSE or BSE
corporate filings, no SEBI orders, no exchange bulletins.

And **all ten lanes already declare this themselves.** The Reg-30 lane's own
words, in `fo-lanes.js`:

> *"Without them this is discovery, not confirmation, and a large order reported
> nowhere in the media is invisible."*

**Do:** add ONE primary source first — NSE/BSE corporate announcements — and
measure what it changes before adding a second. The right measurement is not
"more items"; it is **how many catalysts the filings carried that the media pool
never mentioned**, and how much earlier the ones it did mention arrived.

**Do not** promote a lane from PARTIAL to LIVE because a feed was connected.
Promote it when the `missing` sentence is no longer true, and delete the sentence
in the same change.

---

## TASK 4 — Give the calibration ledger its first row
**Severity: HIGH. Without it nothing here can ever be judged.**

**[MEASURED]** `MIN_RESOLVED` is 30. Rows on disk: **0**. So `report()` correctly
returns `UNCALIBRATED` and publishes no hit rate — and always will, until the
scan writes forecasts and something later resolves them.

**Do:** every scan that produces a stance writes a falsifiable row — scenario,
likelihood, horizon, and **what would invalidate it** — and a resolver scores it
when the horizon passes. `UNRESOLVABLE` must never fold into `MISS`.

**Precedent worth copying, and its warning:** `docs/136` measured
`data/opt-low-outcomes.json` and found that **74.1% of its resolved rows were not
tests at all** — they had already met their target when written. Design the
resolution rule *before* collecting, or spend weeks collecting nothing.

---

## TASK 5 — The page says "Model: on" for a model that is off
**Severity: MEDIUM. Half fixed; finish it.**

**[MEASURED]** `ANTHROPIC_API_KEY` is 26 characters and returns **HTTP 401**.
Every agent reads `UNAVAILABLE`.

`docs/131` replaced the string check with a real probe, and the Delivery panel now
reports `REJECTED`. But the **lane cards themselves do not**. A lane whose stance
could not be computed because the model is dead should not look like a lane that
computed a stance and found nothing.

**Do:** carry the model state onto every model-driven lane, so the card reads
*could not assess — model REJECTED*. Nine of ten lanes are model-driven; agent 9
(`confirm`) is `mode: 'computed'` on purpose and must stay unaffected, which is
the check that proves the wiring is right.

---

## TASK 6 — `fo-stockdata.js` and `fo-calibration.js` have no tests
**Severity: MEDIUM.**

**[MEASURED]** Coverage across the six modules:

| module | assertions |
|---|---|
| fo-analyst | 100 |
| fo-agents | 69 |
| fo-lanes | 41 |
| fo-monitor | 36 |
| **fo-stockdata** | **none** |
| **fo-calibration** | **none** |

These two are precisely the ones holding the rules that are easiest to erode:
`fo-stockdata`'s strict-null coercion and its refusal to ever return `CONFIRMED`
(per-stock OI does not exist here), and `fo-calibration`'s `MIN_RESOLVED` gate and
its refusal to fold `UNRESOLVABLE` into `MISS`.

**Do:** test the refusals, not the happy path. A test that proves the module
returns a number when given numbers protects nothing.

---

## TASK 7 — The page is not in the layout ratchet
**Severity: MEDIUM.**

**[MEASURED]** `test/ui-shell.test.js` covers seven pages: ami-heatmap, charts4,
command-pro, command, dashboard, login, signal-heatmap. **`fo-monitor.html` is not
among them**, and the page has since grown a full detail panel and an alerts
inbox.

The house rule is 2560×1330 with no page scroll, and `project_ui_shell` records
the method: measure by **attempting to scroll** in a headless browser, never by
trusting `scrollHeight`.

**Do:** add the page to the ratchet, at the widths the owner actually uses.

---

## TASK 8 — The inbox has no retention or ageing policy
**Severity: MEDIUM.**

**[MEASURED]** Three rows carry `legacy:` ids dated **2023-11-14**. They sit in
the same list as today's alerts with nothing separating them.

The inbox correctly updates a repeated id in place with a `seenCount`, so it does
not spam. What it lacks is the other end: **nothing ever leaves, and nothing looks
stale.**

**Do:** age rows visibly, cap the file, and keep unread-and-old distinct from
unread-and-new. An alert from 2023 presented as current is worse than no alert.

**Do not** auto-delete unread rows. Dropping something the operator has not seen
is the failure the inbox was built to prevent.

---

## TASK 9 — Close the ProPicks loop, or say plainly that it is open
**Severity: LOW-MEDIUM.**

**[MEASURED]** `propicks-track.js` computes a return only from an anchor
corroborated against the real close on the pick date. Result: **0 of 13 picks are
measurable.**

That is the correct behaviour and it is also a dead panel. It currently proves
only that the guard works.

**Do:** either source anchors that can be corroborated, or move the panel behind
a line that says *no pick has ever been measurable, and here is why*. A panel that
is right and empty still teaches the reader nothing.

---

## TASK 10 — Say what the monitor is FOR, on the page
**Severity: LOW. Highest leverage per line of code.**

**[MEASURED]** 946 of 1,000 calls in the low ledger are `AVOID`. Six of ten lanes
cannot see their primary source. Zero forecasts have been scored. Every measured
strategy in the repository loses money.

A reader opening this page cannot currently tell whether silence means *the market
is quiet* or *we cannot look*. `docs/131` put one such sentence on the page —
*"an empty inbox is not a quiet market"* — and it is the single most useful line
there.

**Do:** state at the top, in one sentence each, what the monitor can see, what it
cannot, and what has been scored. Update it from the code, not by hand, so it
cannot drift into a claim.

---

## SUGGESTED ORDER

| # | task | why here |
|---|---|---|
| 1 | Task 1 — stop the test writes | every day it runs adds false rows |
| 2 | Task 2 — the clock | nothing accumulates without it |
| 3 | Task 4 — first forecast row | 30 resolved rows is weeks; start the clock now |
| 4 | Task 5 — model state on the cards | cheap, and stops a live misreading |
| 5 | Task 3 — one primary source | the ceiling, but it takes real work |
| 6 | Tasks 6, 7 | protect what exists before extending it |
| 7 | Tasks 8, 9, 10 | polish, once the thing is actually running |

Tasks 1, 2, 4 and 5 are days of work between them. Task 3 is the one that decides
whether this feature is worth having, and it cannot be judged until 1, 2 and 4
have produced a scored ledger.

---

## WHAT THIS DOCUMENT DOES NOT ESTABLISH

- **[UNKNOWN] Whether the ten lanes are the right ten.** They have never been
  scored, so their usefulness is unmeasured — including the possibility that some
  should be deleted.
- **[UNKNOWN] What a primary filings feed costs**, in money or in rate limits.
- **[UNKNOWN] Whether a working model key changes any outcome.** It has never run
  against a live key here.
