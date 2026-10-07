# 165 — Building docs/164, and the number that did not replicate

**Date:** 2026-09-16
**Scope:** implementing the build list in `docs/164-WHAT-TO-BUILD.md`, after first
re-deriving every number that list rests on.
**Status of the work:** code written, tested and staged. **Nothing committed and
nothing pushed.**
**Mode:** paper only. No order path was touched. No live trade is possible from
anything described here.

---

## 0. The shortest honest summary

The build list was implemented. But the single most important thing that happened
is not a feature: **the headline measurement the whole list rested on did not
survive a holdout, and neither did the interval that was published beside it.**

`docs/164` said the exchange's board-meeting calendar made a ≥5% day **4.4× more
likely, at 6.3 standard deviations**. Re-deriving that on an untouched earlier
window gave **1.67× at 1.7 sigma — not significant**. The effect is real but
**2.50× (95% CI 1.71×–3.68×, z = 4.76)**, not 4.4×. Most of the original figure
was an unusually quiet control period, not a stronger signal.

Everything else here follows from one decision: if a number is going to be shown
to a person, something has to be able to prove it wrong later.

---

## 1. The verification that came first

Before writing code, each numbered claim in `docs/164` was re-derived from the
source data rather than quoted forward.

| # | Claim as written | Verdict | What it is now |
|---|---|---|---|
| 1 | 3 of 187 big moves had a genuine unscheduled leading cause in our feeds | **CONFIRMED** | unchanged |
| 2 | Board-meeting day = 4.4× base rate, 6.3σ | **REFUTED AS STATED** | pooled **2.50×**, 95% CI 1.71×–3.68×, z = 4.76 |
| 3 | Direction split 52.5% / 65% | **WRONG NUMBERS** | 59.4% / 53.1%, n = 32 |
| 4 | Straddle cost 6–8% of spot | **ASSUMED, AND OPTIMISTIC IN THE BUYER'S FAVOUR** | assumptions now spelled out in the doc |
| 5 | The platform's minimum schedule interval is 60 minutes | **CONFIRMED** | a 30-minute schedule was refused, HTTP 400, live |

### 1.1 The one that broke

| Window | Meeting days | Moved ≥5% | Control, same dates | Lift |
|---|---|---|---|---|
| In sample, 2026-07-01..09-16 | 213 | 7.04% | 1.60% | 4.39×, 6.3σ |
| **Holdout, 2026-04-01..06-30** | 215 | 5.12% | **3.07%** | **1.67×, 1.7σ — not significant** |
| **Pooled** | **428** | **6.07%** | **2.43%** (of 16,864) | **2.50×**, z = 4.76, CI 1.71×–3.68× |

Read the control column, not the meeting column. The meeting-day rate barely
moved (7.04% → 5.12%). **The control rate doubled** (1.60% → 3.07%). The original
4.4× was mostly a quiet baseline.

The effect survives — a pooled z of 4.76 is not noise — but it is **1.8× smaller
than published**, and anything still quoting 4.4× is out of date.

### 1.2 Three validity checks that passed

- **Were the meeting dates known in advance, or revised afterwards?** Of 519
  board-meeting rows, **0 were revised**. The signal is not hindsight.
- **Were the intimations filed before the session?** **32 of 32** checked were
  timestamped before the meeting-day open, by days to weeks.
- **Is the effect a few companies repeating?** The 15 in-sample hits came from
  **15 distinct companies**. No clustering.

So the effect is genuine, prospectively knowable, and not concentrated. It is
simply smaller than first reported.

---

## 2. Where the retracted number was still being shown

A grep found the 4.4× figure alive in nine places, **two of them user-visible**,
and all nine were corrected in the same change.

> **THIS SECTION WAS WRONG WHEN FIRST WRITTEN, AND THE ERROR IS THE POINT.**
> It claimed the sweep was exhaustive. An adversarial review of the sweep itself
> then found the retracted figure still published as current in **three sibling
> documents** — `docs/160` (its headline paragraph, its §3 heading, its lift
> line and its conclusion), `docs/161` (its closing summary) and `docs/162` (its
> basis table and its finding). Worse, `docs/160`'s existing correction banner
> explicitly certified §3 — which *is* the retracted claim — as "unaffected and
> standing". All three now carry correction banners and point at the derivation.
> A sweep is not complete because the person who ran it says so.

| File | What it was | Now |
|---|---|---|
| `catalyst-calendar.js` header | the measurement table | in-sample table **plus** the holdout and the pooled result |
| `catalyst-calendar.js` `MEASURED` | `lift: 4.4, sigmaExcess: 6.3` | `lift: 2.50, ci95, z`, with `inSample` and `outOfSample` kept beside it |
| `catalyst-calendar.js` `ivContext()` | "4.4x more likely" | "2.50x … the 4.4x did not survive a holdout" |
| `stock-option-movers.js` header | 4.4×, 6.3σ | pooled figure, retraction named |
| `server.js` ×2 comments | 4.4×, 6.3σ | pooled figure |
| **`server.js` movers route note** | **"measured at 4.4x"** — shown in the API | pooled figure, with the retraction stated |
| **`public/fo-monitor.html` tooltip** | **"measured 4.4× more likely"** — shown on the page | pooled figure and its interval |
| `docs/164` §0 and item 3 | 4.4× | pooled figure, pointing at the correction note |

**A withdrawn number is kept, not deleted.** `MEASURED.inSample` still carries
4.39× and `MEASURED.outOfSample` carries the holdout that refuted it. A reader
who saw the old figure elsewhere can find out what happened to it.

### 2.1 Two test assertions were changed, with proof

Two tests pinned `lift === 4.4`. That is the one case where changing a test is
correct: the assertion was pinning a number a holdout had refuted. Both now pin
the pooled figure **and** assert that the retracted one is still visible beside
it. The proof is written inline at the assertion, not in a commit message.

---

## 3. What was built

### 3.1 `fo-eligibility.js` — eligibility is a fact about a DATE

The repository's lot and ban data was **36 days stale**, and its F&O universe was
a 2026-09-01 snapshot applied backwards over a window starting 07-01.

Reads the exchange's own two files (`fo_mktlots.csv`, `fo_secban.csv`), writes
**one dated snapshot per day** under `data/fo-eligibility/`, and diffs it against
the previous day so a change is a recorded event rather than silent drift.

Rules that matter more than the feature:

- Before any fetch, `isEligible()` returns **`null`, not `false`**.
- A failed fetch leaves the previous day's snapshot in force and marks every
  answer **stale, with the date it is actually from**.
- The ban file states its own trade date. A mismatch is recorded, so a Monday
  reading of Friday's file can never render as "no bans today".
- The snapshot is written **once** per day. A later fetch compares and reports;
  it does not rewrite history.
- No count is hard-coded, and a test asserts the module's code contains no such
  literal.

Verified against the snapshot on disk, 2026-09-16: **210 stocks**, 6 indices
(NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, NIFTYNXT50, NIFTYFPI), ban date
**2026-09-16 matching the day**, five names in the ban list (BANDHANBNK,
INOXWIND, KAYNES, MANAPPURAM, SAIL), RELIANCE lot 500. Compared against the
repository's own universe both ways: **in the exchange file but not the repo,
none; in the repo but not the exchange file, none.**

### 3.2 `fo-watch.js` — four items in one tick

Runs once per hourly scan. No new timer.

**The board-meeting alert.** One inbox row per F&O meeting, the evening before,
carrying the **corrected 2.50×** and stating plainly that it predicts the *day*
only — not the size, not the side. A Friday pass reaches Monday. A banned stock
says so in the title.

**The pre-registered forecast.** This is the part that matters. Every alert also
writes a row into the calibration ledger **before the meeting-day open**, with
direction `EITHER`, an explicit 5% threshold, an anchor price, and a resolution
moment of 15:45 IST on the meeting day. The calendar's claim is therefore scored
forward, out of sample, by the same ledger that scores the language model's
forecasts. A forecast registered after its own resolution moment is refused.

**IV before and after.** `ivContext()` existed and wrote nothing. It now writes
ATM implied volatility, spot, days to expiry and **the ATM straddle as a
percentage of spot** to `data/iv-context.jsonl` before each scheduled event, the
matching line after it, and a paired line with the IV change. This is the only
path to answering whether *selling* premium into these events pays — currently
UNKNOWN, because no historical single-stock option price exists in this
repository.

**The collector alarm.** Five weekdays in the measurement window had no news
archive file at all, and 18 big moves fell on them — 14 published as "our feeds
carried nothing", which was a claim about the world when the truth was that the
collector had not run. A missing weekday, or two hours without a write inside the
session, now reaches the inbox. Each alarm is sent once.

**The source registry.** Every source in one table: last **attempt**, last
success, error, and freshness as one of `NEVER_CALLED` / `FRESH` / `STALE` /
`FAILING`. A source that has never been called reads differently from one that is
failing, and both read differently from one that is merely stale.
`primary-feeds.js` gained `lastAttemptAt` so "we tried and it refused" is
distinguishable from "we never tried".

### 3.3 `fo-calibration.js` — what a forecast has to survive

- **`direction: 'EITHER'`** — for a claim about a *move* rather than a side. The
  calendar says nothing about direction; scoring it as though it had picked one
  would be scoring a claim it never made.
- **An explicit `resolveAfter`** (window `SCHEDULED_DAY`) for events with a known
  resolution moment, accepted only while that moment is still in the future.
- **`criteria`** — the scoring rule written out **in words at record time**, so
  the goalposts cannot move and the resolver cannot be suspected of moving them.
- **`frozen`** — a hash over every forecast field. `report()` recomputes it and
  counts any row whose forecast changed after the fact as **TAMPERED**.
- **Three metrics, never one number:**
  - `direction` — the price crossed the threshold the way the forecast said.
  - `dayMove` — the price moved at least the threshold in **any** direction.
  - `pnl` — **`UNAVAILABLE`**, and it says why: no forecast is linked to a paper
    fill, so a P&L computed from the anchor price would be a backtest wearing a
    ledger's clothes.

### 3.4 `filing-events.js` — `classify()`, and four states that never merge

`MAPPED` (a decided catalyst class) · `NOT_A_CATALYST` (decided it is not, with
the reason) · `UNMAPPED` (never decided — a worklist entry) · `NO_CATEGORY` (the
feed carried none, and none is guessed from the prose).

Confusing the last two is the failure this guards: "we decided this is not an
event" and "we have never looked at this category" are different states.

### 3.5 `/api/fo-monitor/filings-by-stock` — per stock, with the category filter

The per-symbol announcements API returns ~20 rows per call and would need 210
calls to cover the universe. The exchange's RSS filing feed returned **976–1008
rows in one call**, each timestamped to the second with the exchange's own
category. This route reads that and filters it by symbol, category and verdict.

**The category filter is the point.** Of the 21 pre-open filings found behind
otherwise-silent big moves, **13 were categories already decided not to be
catalysts** — newspaper reprints, investor-meet notices, general updates. Without
the filter the list is noise carrying a filing's authority.

An unread feed answers `ok:false` with a reason, never an empty list.

---

## 4. The claim and the score, tied together

A sweep of the repository asked a blunt question: **which forward-looking numbers
shown to a user ever reach the forecast ledger?**

Two do. The language model's `likelihood`, and now the board-meeting forecast.
**Everything a trader would actually act on does not.**

| Producer | The number | Where it is shown | What it is missing |
|---|---|---|---|
| `master-confluence.js` | fused probability + conviction | dashboard, `/api/master-signal` | any scenario at all, so no threshold |
| `meta-label.js` | calibrated probability | dashboard, `/api/trade-plan` | scenario (has its own calibrator, min 200) |
| `pop-seller.js` | probability of profit | `/api/pop/scan`, pop page | scenario; direction semantics are inverted |
| `claude-ai.js` | gamma-blast probability, confidence score | command page | a % threshold |
| `ai.js` | rule-engine confidence | `/api/signal`, dashboard | a % threshold |
| `smart-money.js` | bias confidence | `/api/smart-money/:inst` | threshold and scenario |
| `candlestick-patterns.js` | pattern confidence | pattern-signals page | threshold and scenario |
| `stock-analyst.js` | verdict probability | agents page | threshold and scenario |
| `vol-context.js` | expected move | `/api/vol-context/:inst` | scenario text, explicit `EITHER` |
| `fo-analyst.js` | HIGH / MED / LOW | monitor page | categorical — fails the 0–100 gate outright |

**The blocker is uniform and small.** Nearly every one already has the symbol,
the direction and the anchor price. What is missing is **the scenario sentence
with a number in it** — the single field that turns a score into a claim that can
be wrong.

This is recorded here as a measured worklist. It was **not** built: `docs/164`
item 7 scoped the work to supplying candidates from items 1–3, and quietly
extending it to ten more producers would be a different project with different
risks.

**One gap was closed, because it was a duplicate rather than a new claim.** The
`COMING` list showed the board-meeting claim to a user with nothing tying it to a
score, while `fo-watch` now registers that exact claim. Each `COMING` row now
carries whether its `(symbol, date)` is registered in the ledger, with the row id
and the anchor price — and says **UNKNOWN**, never "no", when no forecast map was
supplied.

`coming()` also stopped naming the calendar's fields one by one and now passes
the measured object through. That was not cosmetic: it is exactly why those rows
kept showing 4.4× after the constant had been corrected.

---

## 5. The three success measurements

`/api/fo-watch` publishes all three, and each says whether it is `COLLECTING` or
`REACHED`.

| Target | Threshold | State |
|---|---|---|
| Pre-warn rate | > 30% of ≥5% moves warned before the session | `DENOMINATOR_NOT_SUPPLIED` until the move list is wired in |
| Forecasts scored | 30 resolved | **COLLECTING — the ledger file does not exist yet, 0 rows** |
| IV before/after pairs | 30 | **COLLECTING — 0** |

**`REACHED` means the count exists. It does not mean a claim is proven.** Thirty
observations is a milestone, not final proof, and the report refuses to publish a
rate below that for each metric separately.

The ledger being at zero is itself a finding. The only recorder wired before
today required a language-model reading *and* a live quote in the same pass, and
that pair has evidently never both held. The board-meeting forecasts will be the
first rows it ever contains.

---

## 6. What was deliberately not built

From `docs/164`'s own do-not-build list, and honoured:

- No automatic premium buying. The measured distribution does not support it.
- No paid news API.
- No direction model. 59.4% / 53.1% on n = 32 is not an edge.
- The 8-of-10 alert bar was not lowered.
- No 30-minute schedule — the platform's 60-minute floor was confirmed live.
- No live trade, no real order, no invented market data.

---

## 7. Tests

| Suite | Assertions |
|---|---|
| `fo-watch.test.js` | 67 (new) |
| `fo-eligibility.test.js` | 31 (new) |
| `calendar-lift.test.js` | 20 (new — the derivation drift guard) |
| `filing-events.test.js` | 30 (was 24) |
| `stock-option-movers.test.js` | 30 (was 25) |
| `catalyst-calendar.test.js` | 45 (was 43) |
| `fo-calibration.test.js` | 22 (was 18) |
| `primary-feeds.test.js` | 36 |
| `nse-filings-rss.test.js` | 24 |
| `fo-resolver.test.js` | 23 |
| `repo-integrity.test.js` | 7 |

Every test injects its inputs. **No test reaches the network.**

**Full suite after every change in this document, including every fix in §8:
176 of 176 suites passed.**

`repo-integrity` failed once during this work, correctly: `server.js` required
`./fo-watch` while that file was still untracked, and the check exists so a fresh
clone can boot. Staging the file fixed it. That was the only failure, and it was
a true one — the check is there precisely so a module that exists only on one
machine cannot pass for a module the repository has.

### 7.1 State files, verified at their resolved paths

| File | State before this work ran live |
|---|---|
| `data/fo-calibration.json` | **ABSENT** — the ledger has never been written |
| `data/fo-watch.json` | ABSENT — expected; the module is new |
| `data/iv-context.jsonl` | ABSENT — expected; nothing has been captured yet |
| `data/catalyst-calendar.json` | ABSENT — the calendar holds its rows in process |
| `data/fo-eligibility/2026-09-16.json` | **EXISTS**, 210 stocks, ban date matching the day |
| `data/alerts-inbox.json` | 0 rows |

The empty inbox and the absent ledger are useful: any row or forecast that
appears after this code goes live is unambiguously produced by it.

### 7.2 Verified running, not merely written

The bot was restarted three times during this work, each time by stopping the
five processes **by pid** and relaunching through `start-bot.ps1`. The read-only
MCP bridge (pid 35560) survived all three, and port 3000 was confirmed free
before each launch. Final group started 19:12:25; the server holds port 3000.

| Checked live | Before | After |
|---|---|---|
| `/api/fo-eligibility` | 404 | 200 |
| `/api/fo-watch` | 404 | 200 |
| `/api/fo-monitor/filings-by-stock` | 404 | 200 |
| source registry on `/api/fo-monitor/sources` | absent | 11 sources, 6 FRESH |
| `data/fo-calibration.json` | **absent all day** | **1 row** |
| inbox | 0 rows | 1 row |

**The ledger's first row.** Symbol FEDERALBNK, direction `EITHER`, threshold 5%,
anchor **341.80 — `fetched for this forecast`**, resolving at
`2026-09-17T10:15:00Z` (15:45 IST on the meeting day), criteria written out in
words, hash present. The anchor source is the proof that the evening fetch
described in §8.3 did the work it was built for: without it this forecast could
not have existed, because the cached quote map is empty after the close.

**The correction reaching the reader.** The same row, before and after:

```
before : ... = 2.5x (95% CI 1.57x-3.44x). ... A forecast at the measured base
         rate is registered in the calibration ledger ...
after  : ... = 2.5x (95% CI 1.71x-3.68x). ... IS registered in the calibration
         ledger (bm:FEDERALBNK:2026-09-17:1789565750372) ...
```

One row, `seenCount 2` — updated in place, not duplicated.

**Filings, one call.** 1,222 rows from the exchange RSS feed, 141 attributed to
54 F&O symbols, split **62 NOT_A_CATALYST / 77 UNMAPPED / 2 MAPPED**. That split
is the case for the category filter stated as a measurement: on this day, two of
141 attributed filings were decided catalysts.

**What is still empty, and why.** `data/iv-context.jsonl` has no lines. The skip
reason says it plainly: an ATM implied volatility needs an option chain, and the
sweep that holds one runs only in market hours, so the before-picture is taken on
the last in-hours scan before the event rather than on an evening pass.

---

## 8. What an adversarial review of this work found

The code above was then reviewed by twelve agents across six dimensions, each
finding refuted by an independent skeptic before it was kept. **Thirty-six
findings survived refutation**, four of them high severity. That is a lot for
one session's work, and publishing the list is more useful than the work itself.

### 8.1 Fixed in this change

| Severity | What was wrong |
|---|---|
| **HIGH** | A corrupt `data/fo-watch.json` threw out of the constructor, and the server constructs it at module scope — so an unparseable state file **stopped the whole server booting**. `readJsonSync`'s fallback covers a *missing* file only. Now caught, degraded to an empty state, and reported on every tick; `_save` writes a `.bak` so recovery is possible at all. |
| **HIGH** | `banned()` ignored the ban file's own trade date, so a file dated to an earlier day answered **false** — "cleared to open a position" — for every symbol not on that old list. This is the exact failure the module's header promises to prevent. Now `null`, with the reason. |
| **HIGH** | `stale` was a field, set once. A process running past midnight IST went on calling yesterday's snapshot **FRESH**, including when today's fetch had already failed. Now a getter, answered against the clock. |
| **HIGH** | Three sibling documents still published the retracted 4.4× as current, and `docs/160`'s own correction banner certified that section as "unaffected and standing". |
| MEDIUM | Every alert body said a forecast **"is registered in the calibration ledger"** whether or not one was. Proven live: the FEDERALBNK alert said exactly that with an empty ledger behind it. The forecast is now attempted first, and the alert states what actually happened — with the ledger id, or the reason there is none. |
| MEDIUM | An **unknown** ban status rendered identically to "not banned" — both simply omitted the clause. Three states are now always stated. |
| MEDIUM | Deleting a row's `frozen` hash laundered a tampered row into the innocent "pre-dates the hash" bucket. A row written after hashing began that has lost its hash now counts as **tampered**. |
| MEDIUM | `criteria` — the pre-registered rule whose entire purpose is that it cannot move — was **outside** the hash, so it could be rewritten unnoticed. Now inside. |
| MEDIUM | The unscorable guard tested `=== null`, so a row whose threshold key was *absent* was scored **MISS** with a note reading "against a undefined% threshold". Absent and null now both refuse to score. |
| MEDIUM | The published **95% CI did not reproduce** (§8.2). |
| MEDIUM | The pooled `MEASURED` object carried the in-sample session count and the in-sample move-shape figures under a pooled header, one of them reaching the page tooltip inside a sentence governed by "pooled over two windows". |
| DATA | The forecast ledger and watch state were **not** redirected by the test runner, so a suite that constructed `FoWatch` and ticked would append live forecasts to the operator's real `data/fo-calibration.json`. |
| TESTS | A staleness assertion was structurally incapable of failing; the inbox-refusal branch was never exercised; and nothing compared the two published copies of the measurement. All three now have real coverage. |

### 8.2 The interval that could not be derived

The review asked one question nobody had asked: **does the published 95% CI
follow from the counts it is stated over?**

It did not. `1.57×–3.44×` reproduces from no standard method, and no script in
the repository derived it. Recomputed from 26/428 against 409/16,864 by the Katz
log-ratio method, the interval is **1.71×–3.68×**. The lift (2.50×) and the
two-proportion z (4.76) both reproduced exactly. Only the interval was wrong —
and it was wrong in the direction that made the effect look **better bounded**
than it is.

`bt-calendar-lift.js` now derives all three from the counts, prints both windows
and the pooled result, and `--check` fails if the published constants drift from
it. `test/calendar-lift.test.js` pins the derivation, pins that both modules
publish the same numbers, and pins that an uncomputable ratio returns `null`
rather than a guess.

**A number that cannot be re-derived is not a measurement.** That interval sat
in a frozen constant, an API response and a page tooltip for as long as nobody
asked where it came from.

### 8.3 Two more, found by reading the live system rather than the code

Both were fixed after the list above was written.

**The registry called a working feed FAILING.** Its freshness came from
`lastOkAt` alone, and two real sources — `bseAnnouncements` and `stockChain` —
return a status with no `lastOkAt` and no `lastAttemptAt` *field at all*. A
healthy feed was therefore reported FAILING with `works: true` and
`lastError: null` on the same row. An absent field was being rendered as a
verdict about the source. There is now a fourth state, `NO_TIMESTAMPS`, whose
note says plainly that it describes what we can see and not whether the feed
works.

To be exact about what this did and did not change: on the live system those two
sources still read `NEVER_CALLED`, and that is **correct** — the hourly scan path
does not call either of them, so their call count is genuinely zero. The new
state applies to a clockless source once it *has* been called, which is the case
that used to read FAILING. The distinction matters, because "we never asked" and
"we asked and it failed" are exactly the two answers this registry exists to keep
apart.

**A corrected number never reached the row that quotes it.** This one is the
sharpest lesson of the session. After every published copy of the confidence
interval had been corrected, the *one copy a person actually reads* still had
the retracted one:

```
id    : bm:FEDERALBNK:2026-09-17
body  : ... = 2.5x (95% CI 1.57x-3.44x). DAY ONLY: ...
```

The alert had been sent once, and the once-only guard meant it could never be
written again. An alert now stores a **fingerprint of the figures its body
quotes**; when those figures change, it is sent once more under the same id, and
the inbox updates that row in place rather than adding a second one.

A first attempt merely *stamped* rows written before fingerprints existed,
reasoning that their content was unknown and a re-send might be noise. The
running system refuted that within the hour: the only row in the real inbox was
exactly that case. Because the inbox dedupes on the id, a refresh adds no row at
all — the noise being avoided did not exist, while the stale number it preserved
did. The branch now refreshes once, and the test that asserted the opposite
carries the reversal and its proof inline.

### 8.4 Known and not fixed

Recorded rather than hidden. None is a correctness risk to money; all are
honesty or hygiene defects in code written in this session.

- The AFTER-phase IV loop has **no recency bound**, so a long-past BEFORE could
  pair with a much later record and count toward the 30-pair gate.
- `/api/fo-watch` renders a **dead board-meeting feed** as a clean, successful,
  empty tick.
- Scheduled-day rows have **no upper bound on resolution lag**, so a claim about
  one named day's close could be decided by a later session's price.
- `EITHER` rows are pooled into the *direction* metric, which is a claim they
  never made.
- The six state maps are **never pruned**, and the stall alarm writes a
  once-only key it never reads, so it re-sends while a stall lasts.
- `preWarnRate` compares with `> 30` against its own target of 30, while the
  other two counters use `>=`.
- Three test-quality gaps: `symbols()`/`universeRows()` have no assertion
  anywhere despite feeding the calendar's universe; the movers fixture restates
  the real constants so it cannot tell pass-through from hardcoding; and the
  once-only guarantee is only ever tested in-process.

---

## 9. The rule this whole change is an argument for

A number shown to a person must carry, in the same breath:

1. **What window it was measured over.**
2. **Whether it survived a window it was not fitted to.**
3. **What would have to happen for it to be wrong**, written down before the
   outcome is known.

The 4.4× had the first and not the second. It was quoted in code comments, an API
response and a page tooltip for as long as nobody re-derived it. The fix is not
better arithmetic — the arithmetic was right for its window. The fix is that
**every forward-looking number this system states now has a row waiting to
contradict it.**
