# 161 — The audit that overturned my own number, and the five live bugs it found

2026-09-16, afternoon. docs/160 published a measurement of what lies behind big
F&O moves. A 28-agent adversarial audit of that measurement — case-by-case
refutation of every claim, ten hand investigations, and five independent lenses
on the code — returned a verdict I have to report against myself: **the
headline number was wrong by a factor of about thirteen**, and five of the
defects behind it are live in the running system, not merely in a report.

This document records the corrected numbers, the bugs, the fixes, and what the
answer to the owner's question now is.

Grades: **[MEASURED]** counted here · **[VERIFIED]** asserted by a test or
observed live · **[AGENT]** an agent's analysis, reported as theirs ·
**[UNKNOWN]** not establishable. Never merged.

---

## 1. The correction

docs/160 §2 published: *"…and it preceded the move — 40 — 21.4% — the only
catchable set."*

| | count | of 187 |
|---|---|---|
| published in docs/160 | 40 | 21.4% |
| after the three classifier bugs in §2 were fixed, same script | 32 | 17.1% |
| **after hand refutation of every surviving claim** | **3** | **1.6%** |
| plus scheduled events (results, board outcomes — a calendar, not a detector) | 16 | 8.6% |

The refuters overturned 29 of the 46 claims they examined and upheld 17. The
full post-refutation tally over the 111 moves that had any archive item:

| verdict | count |
|---|---|
| report of the move, published at or after it | 61 |
| market round-up naming many stocks | 20 |
| scheduled event | 16 |
| unrelated to the move | 7 |
| items present, none explains it | 4 |
| **genuine unscheduled leading cause** | **3** |

**The automated classifier still cannot reach this answer.** After every fix it
says 32; hand inspection says 3. The gap is not a bug to be closed — it is the
distance between "a keyword matched" and "this caused the move", and it should
be assumed in every future automated count. [MEASURED]

## 2. Five live bugs, each confirmed independently before it was fixed

**2.1 `'ban'` matched as a substring.** `agents-engine.js` classified any
headline containing "bank", "banking", "urban" or "investment banks" as
REGULATORY. Of 2,929 items typed REGULATORY across the 23,091-item archive,
**only 38 contained the word "ban"** — 98.7% of the class was noise, and the
class gated the catalyst tag in the F&O lanes and the AI-agents pipeline.
Fixed with a leading and trailing word boundary plus an inflection group, so
"acquire" still matches "acquires" while "ban" no longer matches "bank".
REGULATORY is now **788**. [MEASURED, `test/agents-engine.test.js` 102 assertions]

*An intermediate figure of 457 was reported during this session and is VOID:
it was measured while the new matcher used `'\b'` in a JavaScript string, which
is the backspace character, not a word boundary. The matcher matched nothing.*

**2.2 Hand-written aliases matched without word boundaries.** `news-engine.js`
sent its 49 original alias rows down a loose branch: "Centre **divi**des
ministry" returned DIVISLAB, "closed in ap**ril**" returned RELIANCE. 845 false
symbol-item claims, 176 of them claiming a **different listed company** — M&M
claimed 77 Tech Mahindra items, RELIANCE claimed 47 Jio Financial items.
Fixed: every row now matches whole words on punctuation-normalised text, and a
cross-company table suppresses a short alias when a longer listed name is
present. [MEASURED; `test/news-attribution.test.js` 14 assertions still pass]

**2.3 The lagging-headline rule could not see Indian wire style.**
`fo-spec.laggingHeadline` required the literal word shares/stock/scrip/counter,
but Indian copy names the company: "PI Industries slumps after Q1 PAT falls
39%". It missed **7 of 8** real archive headlines, and that regex was the only
barrier between a report-of-the-move and the LEADING tag. Fixed with a
company-subject alternative, guarded so that an earnings figure as the verb's
subject is still a cause: "Astral consolidated net profit rises 48.21%" is not
a price report. Now **19 of 19** correct on the battery. [VERIFIED]

One assertion in `test/fo-spec.test.js` was itself wrong and has been corrected
with the proof written inline: "Bank of Baroda falls 4% on NMC Health
litigation settlement" leads with the move, so the item exists because the fall
happened. It is lagging.

**2.4 SILENT counted days the collector never ran.** Five weekdays in the
window have no archive file at all — 2026-07-13, 07-22, 08-03, 08-18, 09-04 —
and **18 sessions that moved ≥5% fall on them**, 14 of which were published as
"our feeds carried nothing". That is a claim about the world; the truth was
that nothing was being collected. `npm run news:retention` now reports missing
weekdays and exits non-zero while any exist, so `npm run truth` carries it.
[MEASURED, VERIFIED]

**2.5 A claimed archive that does not exist.** The report stated that
`data/stock-options/` "began filling on 2026-09-15 and is the only path to a
measured version" of the option-leverage line. The directory has never been
created and holds zero records: the sweep runs only inside the live process and
the bot has not been restarted since it was wired. Corrected in the script,
which now says so plainly. [VERIFIED]

**Plus two found before the audit**: MPHASIS and UNIONBANK were ex-dividend
dates where the dividend was ~45% of the "move"; both fall below 5% once
removed, so the true count of big moves is **185, not 187** (docs/160 §1).

## 3. Would per-symbol exchange polling fix the silence? Partly. [MEASURED]

docs/157 F3 argued the fix for the 40.6% silent share was polling NSE
announcements per symbol rather than market-wide. `bt-silent-filings.js`
(`npm run bigmove:silent`) asked the exchange directly for all 76 silent moves,
57 symbols, date-ranged:

| | count | share |
|---|---|---|
| a filing landed before the open | 21 | 27.6% |
| a filing landed during the session | 5 | 6.6% |
| **the exchange had nothing** | **49** | **64.5%** |
| our own fetch failed | 1 | 1.3% |

But the categories matter more than the count. Of the 21 pre-open filings,
**13 carry only categories `filing-events.js` already classifies as
NOT_A_CATALYST** — "Copy of Newspaper Publication", "Analysts/Institutional
Investor Meet", "Shareholders meeting", "General Updates". Only **8** carry a
category the repository would treat as an event:

| date | symbol | move | category |
|---|---|---|---|
| 2026-07-22 | BANDHANBNK | −16.92% | Outcome of Board Meeting, Investor Presentation, Record Date |
| 2026-09-08 | GVT&D | +8.77% | Bagging/Receiving of orders/contracts |
| 2026-09-01 | KEI | −6.83% | Reply to Clarification – Financial results |
| 2026-07-08 | LTF | −5.95% | Allotment of Securities |
| 2026-08-06 | BLUESTARCO | −5.65% | Outcome of Board Meeting, Appointment |
| 2026-07-03 | KAYNES | +5.55% | Outcome of Board Meeting, Change in Management |
| 2026-07-10 | GODREJPROP | +5.08% | Amalgamation/Merger |
| 2026-08-03 | ASHOKLEY | +5.04% | Monthly Business Updates |

**So per-symbol polling converts 8 of 76 silent moves — 10.5% — into a
pre-open warning.** Real, free, and far smaller than the argument assumed.

The ten hand investigations reached a more optimistic figure on the largest
moves: 9 of 10 causes were knowable in advance and 9 of 10 were reachable by a
feed already polled, with exchange filings ranked first at 6 of 10. [AGENT]
Both can be true: the biggest moves are better covered than the median one.

## 4. What the answer to the owner's question now is

1. **News is not a leading indicator here.** Three genuine unscheduled leading
   causes in 187 big moves. Sixty-one of the 111 attributed rows are reports of
   a move that had already happened.
2. **The strongest free signal remains the board-meeting calendar** (docs/160),
   though smaller than this document first said. **CORRECTED 2026-09-16:** the
   figure below is the in-sample window only and did not replicate on a
   2026-04-01..06-30 holdout (1.67×, 1.7σ, not significant). Pooled over both
   windows it is **2.50× (95% CI 1.71×–3.68×, z = 4.76)**; derive it with
   `node bt-calendar-lift.js`. As published here: a scheduled meeting day moved
   ≥5% on 7.04% of 213 symbol-days against 1.60% on non-meeting days of the
   same dates — 4.39×, 6.3 standard deviations.
3. **Neither supports buying options.** The median meeting day moves 1.33%; a
   realistic straddle costs 6–8% of spot.
4. **The one measurement that would change the picture is priced volatility**,
   and it cannot be taken until the bot runs the stock-options sweep.

## 5. What changed in the tree

`agents-engine.js` (word-boundary keywords), `news-engine.js` (whole-word
aliases, cross-company suppression), `fo-spec.js` (lagging rule + subject
guard), `test/fo-spec.test.js` (one assertion corrected with proof),
`news-retention.js` (missing-weekday check, non-zero exit), `truth.js` (carries
it), `bt-big-move-news.js` (false archive claim removed), plus
`bt-silent-filings.js` and its report. Suite **170/170**. Nothing committed.

## 6. Still with the owner

Restart the bot — 2.1, 2.2 and 2.3 are live defects in the running process, and
the stock-options sweep has never produced a record. Then the decisions in
docs/157 §6 and docs/160 §7. Commit when told.
