# 160 — The big moves, what was behind them, and the one thing that predicts them

2026-09-16. The owner asked how to find, in advance, the F&O stocks about to
move 5–20%, so that their single-stock options could be bought. docs/157 and
docs/159 had asked *"does our news predict a move?"*. This document asks the
question from the other end — **take the moves that WERE big and look behind
each one** — and reaches a different, firmer answer.

The short version: our news feeds are a poor predictor, but the exchange's own
**board-meeting calendar** is a real one for the DAY, at **2.50× the base rate
(95% CI 1.71×–3.68×, z = 4.76, pooled over two windows)**. This paragraph
originally said 4.4× at 6.3 standard deviations; that was the in-sample window
alone and it did not replicate — see the second correction below. It says nothing about the size or the side, and
the measured size is far too small to pay for long option premium.

> **CORRECTION, 2026-09-16 — read docs/161 before using any number in §2.**
> An adversarial audit overturned this document's headline. §2 below publishes
> "40 preceded the move / 21.4%, the only catchable set". Hand refutation of
> every one of those claims put the true count of genuine unscheduled leading
> causes at **3 of 187 (1.6%)**, with 16 more being scheduled events. Five
> defects behind the error were live bugs and are now fixed: a `'ban'`
> substring that made 98.7% of the REGULATORY class noise, alias rows matching
> without word boundaries, a lagging-headline rule blind to Indian wire style,
> SILENT counting five weekdays on which nothing was collected, and a claimed
> `data/stock-options/` archive that does not exist. **§1, §3, §4 and §5 — the
> base rates, the board-meeting finding and the module — are unaffected and
> stand.** The corrected §2 is in docs/161.
> **AMENDED 2026-09-16: §3 does NOT stand as written — see the second
> correction immediately below. §1, §4 and §5 are unaffected.**

> **CORRECTION, 2026-09-16 (second) — the board-meeting lift in §3 is RETRACTED
> as stated.** §3 below reports 7.04% vs 1.60% = 4.4x at 6.3 sigma, measured on
> 2026-07-01..09-16. Re-derived on an untouched EARLIER window (2026-04-01..
> 06-30) the same method gave 5.12% vs 3.07% = **1.67x at 1.7 sigma, which is
> not significant**. The meeting-day rate barely moved between the windows; the
> CONTROL rate doubled, so most of the 4.4x was an unusually quiet baseline.
> Pooled over both windows the honest figure is **2.50x (95% CI 1.71x-3.68x,
> z = 4.76)** — a real effect, 1.8x smaller than published here. Derivation:
> `node bt-calendar-lift.js`. The DAY-only caveat in §3 is unaffected and still
> holds: the calendar says nothing about the size or the side.


Grades: **[MEASURED]** counted here · **[VERIFIED]** observed live or asserted
by a test · **[ESTIMATED]** arithmetic on stated assumptions · **[UNKNOWN]** not
establishable from this repository. Never merged.

---

## 1. How often does an F&O stock move that much? [MEASURED]

Window 2026-07-01 → 2026-09-16, the span of the news archive. 210 F&O stocks,
11,629 symbol-sessions, Yahoo daily bars, close-to-close.

| move | count | share of symbol-sessions | across the whole universe |
|---|---|---|---|
| 3–5% | 773 | 6.4% | 13.3 per trading day |
| 5–10% | 181 | 1.5% | 3.1 per trading day |
| 10–20% | 16 | 0.1% | 0.3 per trading day |
| ≥ 20% | 0 | 0.0% | none in the window |

So "5–20%" is roughly **three opportunities a day across 210 stocks**, and
"10–20%" is one every three days. There were no 20%+ sessions at all.

### Two of the 187 were not moves [MEASURED]

Cross-checked against NSE's corporate-actions feed: no F&O stock had a split or
bonus in the window, but two of the ≥5% sessions were **ex-dividend dates**, and
in both the dividend was about 45% of the "move":

| | measured | dividend | net of it |
|---|---|---|---|
| MPHASIS 2026-07-08 | −5.59% | ₹62 on a 2374.60 close = 2.61% | **−2.98%** |
| UNIONBANK 2026-07-03 | −6.46% | ₹5 on a 174.35 close = 2.87% | **−3.59%** |

Both fall below the 5% bar once the dividend is removed. **187 is really 185.**
This matters beyond the arithmetic: the live moment detector fires at 3%, so
without a correction it calls a dividend an event. §5 is the fix.

## 2. What was behind the 187? [MEASURED]

For each big move, the repository's own archive (23,060 items, five RSS feeds)
was searched for items naming that stock, from 24 hours before the open through
the close, re-attributed with the current 207-symbol alias table (docs/156).

| | count | share |
|---|---|---|
| any item naming the stock | 100 | 53.5% |
| …a classified lane event | 49 | 26.2% |
| …and it preceded the move | 40 | 21.4% |
| …only a report of the move ("shares jump 11%") | 30 | 16.0% |
| only a market round-up (names 4+ stocks) | 11 | 5.9% |
| **nothing at all in our feeds** | **76** | **40.6%** |

Three corrections were made to reach those numbers, each caught by reading the
output rather than the code:

- **Sessions outside the archive window** were being counted as SILENT when
  nothing was being collected yet. Clipped.
- **Round-up articles** were being credited as causes — KPITTECH's −17% was
  attributed to *"Genus Power Infrastructures Ltd leads losers in 'A' group"*.
  An item naming four or more F&O symbols, or reading as a list, is now marked
  BROAD and is never a catalyst.
- **The report printed the wrong headline.** It showed the first item in the
  window rather than the one that earned the tag, which made the output
  impossible to audit. Fixed; the earning item is now printed and stored.

The 40 "preceding" cases are under independent adversarial review at the time of
writing; that review's verified count will land separately. Even taken at face
value, 40 of 187 is **one usable leading headline every 1.5 trading days across
210 stocks**.

### Of those that did precede, how much was left? [MEASURED]

| | n | mean gap | mean rest-of-session |
|---|---|---|---|
| news before the open | 15 | 2.49% | 4.54% |
| news during the day | 25 | — | 5.08% |

The gap is not available to anyone who was not already positioned, and the
option gaps with it. Entry is only ever possible after the open.

## 3. The finding: a board meeting is worth 2.50× [MEASURED, CORRECTED]

> The numbers in this section are the IN-SAMPLE window only, kept as they were
> published. They did not replicate: the pooled figure is **2.50× (95% CI
> 1.71×–3.68×)**. Read the correction at the top of this file first.

NSE publishes board-meeting intimations (Reg-29) through a public endpoint that
also serves **past** windows, so this could be measured immediately rather than
forward-tested. Over the same window, 231 F&O board-meeting symbol-days.

Against the whole window a meeting day looks 4.7× more likely to produce a 5%
move. But 140 of the 231 fall in July and 85 in August — results season, when
everything is more volatile. **Comparing against the whole window would have
measured the season, not the meeting.** The honest comparison is against other
symbols on the *same dates*:

| restricted to the 43 dates that had an F&O board meeting | symbol-days | moved ≥ 5% | |
|---|---|---|---|
| board-meeting days | 213 | 15 | **7.04%** |
| every other stock, same dates | 7,426 | 119 | **1.60%** |

**Lift 4.39× in this window — RETRACTED as a standalone claim; pooled 2.50×.**
If a meeting day were ordinary, 3.4 hits would be expected; 15
were observed — **6.3 standard deviations**. This survives the confound.

### The purpose does not discriminate [MEASURED]

| purpose | meeting-days | moved ≥ 5% | |
|---|---|---|---|
| RESULTS | 211 | 14 | 6.6% |
| FUND_RAISING | 17 | 1 | 5.9% — n<30, no claim |
| DIVIDEND | 3 | 0 | 0.0% — n<30, no claim |

Results meetings are effectively the whole population. No sub-filter is
justified by this data, so the module records the class and does not filter on
it.

## 4. The half that refuses the trade [MEASURED]

The calendar finds the **day**. It does not find the size, and it does not find
the side.

| restricted to the same 43 dates | mean \|move\| | median | p75 | p90 | ≥3% | ≥5% | ≥10% |
|---|---|---|---|---|---|---|---|
| board-meeting days (213) | 1.80% | 1.33% | 2.19% | 3.80% | 13.1% | 7.0% | 0.0% |
| non-meeting, same dates (7,426) | 1.23% | 0.88% | 1.67% | 2.72% | 7.9% | 1.6% | 0.2% |

The ratio of mean absolute move is **1.46×** — much smaller than the in-sample 4.4× lift
in the tail. A meeting day is mostly an ordinary day with a fatter tail.

**Direction**: of the 15 big meeting-day moves, 9 up and 6 down. Mean signed
move on all 213 meeting days was +0.29%, against +0.05% elsewhere. That is a
coin, and docs/159 found the same thing over 1,151 news events (54.7%). Nothing
here supports picking a side.

**But the move is catchable**: mean |gap| on meeting days was 0.46% and mean
|open→close| 1.65%. Unlike news-led moves, where the gap ate 2.49%, the
meeting-day move happens *during* the session.

### Long premium into these events is not supported [ESTIMATED]

The move distribution is measured; the option cost is assumed, because this
repository holds no historical single-stock option prices. An Indian
single-stock monthly ATM option runs roughly 3–4% of spot, so a straddle is
roughly 6–8%.

| straddle cost (% of spot) | days the move covers it | mean gross edge per day |
|---|---|---|
| 3% | 13.1% | −1.20% |
| 5% | 7.0% | −3.20% |
| **6%** | **6.1%** | **−4.20%** |
| **8%** | **1.4%** | **−6.20%** |

And this is *before* the IV crush that lands on the event day and works against
the buyer. It ignores residual time value, which works for the buyer, and the
spread and brokerage on two legs, which do not.

This agrees with what the repository already knew: directional option buying
backtested at PF 0.94, a net loser. **Whether SELLING premium into these events
pays is [UNKNOWN]** — it depends entirely on what IV was priced at going in, and
that has never been recorded here. §5 starts recording it.

## 5. What was built [VERIFIED]

`catalyst-calendar.js`, with `test/catalyst-calendar.test.js` (39 assertions).
Suite **170/170**. Nothing committed; the running bot does not have it.

- **`BoardMeetings` / `CorporateActions`** inherit the `Feed` contract from
  `primary-feeds.js` (now exported): single-flight, minimum gap, `ok:false`
  never rendered as an empty day, and a status that distinguishes "never
  called" from "working". The NSE cookie is dropped on every failure — the
  lesson `nse-announcements.js` paid for, where a stale cookie made the
  endpoint hang while reporting `works: true`.
- **A window is required.** `fetch()` without `setRange()` is refused. Asked
  without dates, NSE's per-symbol announcements endpoint returned an archive
  ending in October 2025 — a working-looking feed carrying stale rows.
- **`mechanical(symbol, date, {dayPct, prevClose})`** returns `NOT_EX_DATE`,
  `UNKNOWN_SIZE`, or `ADJUSTED` with the move net of the dividend. A bonus or
  split returns UNKNOWN_SIZE on purpose: the change is a ratio, not a
  subtraction, and that day must not be scored at all. A dividend whose rupee
  amount cannot be read is UNKNOWN_SIZE, never 0.
- **The moment detector now subtracts it.** `stock-moments.assess()` takes an
  `exDate` argument; ADJUSTED replaces the move and adds a `mechanical` line,
  UNKNOWN_SIZE makes the price line UNEVALUABLE rather than letting a
  mechanical drop through as a hit. Verified on the two real cases.
- **A degenerate quote cannot become "0% mechanical"** [VERIFIED]: a −100%
  change makes the derived previous close infinite, and `num()` rejects a
  non-finite value, so the result is UNKNOWN_SIZE with `mechanicalPct: null`.
  Checked for Infinity, 0 and null.
- **`ivContext()`** records ATM IV, spot and days-to-expiry on a scheduled
  event day, so the open question in §4 becomes answerable. No claim is made
  until at least 30 before/after pairs exist.
- **Wiring**: refreshed on the existing hourly F&O scan — no new timer, because
  the timer count is ratcheted. `/api/catalyst-calendar` serves the upcoming
  F&O meetings with the notice each gave, the source statuses, and the measured
  numbers above including the straddle line.

### The notice problem, stated plainly [MEASURED]

Of 95 forward rows, **69 gave 0–2 days of notice** and 14 gave 3–7. Companies
file the intimation shortly before the meeting. This is a **two-day alarm, not a
quarterly map**. It is enough to position and it is free, but it should never be
described as a season calendar.

Live at the time of writing: 43 meetings and 117 ex-dates held; 3 F&O meetings
in the next 21 days — FEDERALBNK (+1d), POWERGRID (+2d), VEDL (+2d), all
FUND_RAISING. That is the class with n=17 and no claim attached, which is an
honest illustration of the limit rather than a failure.

## 6. What this changes about the answer

The owner's question was how to find 5–20% moves from news. The evidence says:

1. **News is not the instrument.** 40.6% of big moves had nothing in our feeds
   at all; 16% had only a report of the move; direction is a coin at 52–55%.
2. **The exchange calendar is a real instrument, for the day only.** **2.50×**
   lift (95% CI 1.71×–3.68×, z = 4.76, pooled), free, and knowable 0–2 days
   ahead. The 4.4× at 6.3σ first published here was in-sample only.
3. **Neither supports buying options.** The median meeting day moves 1.33%, and
   a realistic straddle needs 6–8%.
4. **The unanswered question is priced volatility**, not news. Everything the
   measurement points at — a fat tail on a known day, a coin-flip direction, a
   crush after the event — is a question about what the option cost going in.

## 7. Still with the owner

Restart the bot; nothing in this document runs in the live process. Then the
decisions in docs/157 §6 (filing category mappings, per-symbol polling rate,
feed cadence) and whether to record IV context for 30 events before any claim
about selling is entertained. Commit when told.
