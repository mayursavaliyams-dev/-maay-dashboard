# 164 — What to build

2026-09-16. One file, one question: given everything measured in this repository
so far, what is worth building next and what is not. Every item below carries
the measurement that justifies it and the measurement that would prove it
worked. Nothing here is a plan for a plan.

Grades: **[MEASURED]** counted in this repo · **[VERIFIED]** observed live or
asserted by a test · **[UNKNOWN]** not establishable yet. Never merged.

---

## 0. The answer in one paragraph

Stop trying to predict moves from news. Over 187 F&O sessions that moved ≥5%,
exactly **3 (1.6%)** had a genuine unscheduled leading cause in our feeds. The
one thing that does predict is the exchange's own **board-meeting calendar**, at
**2.50× the base rate (95% CI 1.71×–3.68×, z = 4.76, pooled over two windows)**,
and it predicts only the *day*, not the size and not the side. An earlier draft
of this paragraph said 4.4× and 6.3σ; that figure came from the in-sample window
alone and did not replicate out of sample. See the correction in §1. Nothing measured supports buying option premium
into these events. So the build list is: make the cheap, exchange-sourced,
already-proven things run reliably, record the one number nobody has ever
recorded (what the option cost going in), and stop spending on prediction.

---

## 1. The evidence this rests on

| finding | number | where |
|---|---|---|
| F&O sessions moving ≥5% | 187 in 56 sessions, ~3.4/day of 210 names | docs/160 |
| …with a genuine unscheduled leading cause in our feeds | **3 (1.6%)** | docs/161 |
| …that were only a report of a move already made | 61 of 111 attributed | docs/161 |
| …with nothing at all in our feeds | 76 (36–40%, partly our own outage) | docs/160, 161 |
| Board-meeting day moved ≥5%, **pooled over two windows** | **6.07%** of 428 symbol-days | re-derived 2026-09-16 |
| Same dates, non-meeting stocks, pooled | **2.43%** of 16,864 | re-derived 2026-09-16 |
| **Lift, pooled** | **2.50×**, z = 4.76, 95% CI **1.71×–3.68×** | re-derived 2026-09-16 |
| …in sample only (2026-07-01..09-16) | 7.04% vs 1.60% = 4.39×, 6.3σ | docs/160 |
| …**out of sample** (2026-04-01..06-30) | 5.12% vs 3.07% = **1.67×, 1.7σ — not significant** | holdout, 2026-09-16 |

> **CORRECTION.** An earlier version of this document quoted **4.4× and 6.3σ** as
> the headline. That figure is **in-sample only and does not replicate**. Run out
> of sample on April–June 2026 the lift falls to 1.67× at 1.7σ, and the 95%
> interval on the meeting-day rate (2.17%–8.06%) contains the control rate. The
> reason is visible in the table: the meeting-day rate barely moved (7.04% →
> 5.12%) while the **control rate doubled** (1.60% → 3.07%). Most of the
> in-sample 4.4× was an unusually quiet baseline, not a stronger effect. The
> honest figure is the pooled **2.50× (1.71×–3.68×)**. It is a real effect and it
> is half the size the document claimed.
>
> **Validity checks that did pass**, on 519 F&O meeting rows: **0** meeting dates
> were revised after the fact, and **32 of 32** intimations for big-move days were
> timestamped before that session opened, with lead times of days to weeks. The
> 15 in-sample hits came from 15 distinct companies, so no clustering inflation.
> The calendar is therefore genuinely known in advance. It is **not** a proven
> predictive system, and nothing here has been tested against live forward data.
| Median move on a meeting day | **1.33%** | docs/160 |
| Direction on big meeting days | 9 up / 6 down of 15 | docs/160 |
| Same-session direction accuracy, 1,151 news events | 54.7% | docs/159 |
| Long straddle at an **assumed** 6–8% of spot | mean **−4.2% to −6.2%** per event, and this is the **optimistic** bound | docs/160, re-derived 2026-09-16 |
| …what that arithmetic assumes | entry at the prior close (so the 0.46% gap is captured), payoff = \|move\| − premium (delta 1 at expiry), **no** IV crush, theta, spread or brokerage; one ATM straddle, no strike or expiry choice. The move side is measured (mean 1.80%, n = 213); the cost side is not | re-derived 2026-09-16 |
| Live ATM straddle cost, measured today at 13 days to expiry | PAYTM 4.94%, PATANJALI 5.45%, POLICYBZR 4.90% of spot | this session |
| Live ATM straddle cost, measured today | PAYTM 4.94%, PATANJALI 5.45%, POLICYBZR 4.90% of spot | this session |
| Per-symbol exchange polling would pre-warn | **8 of 76** silent moves (10.5%) | docs/161 |
| …because 13 of the 21 pre-open filings are NOT_A_CATALYST categories | | docs/161 |
| Named news sources readable by our crawler | **2 of 6** (Upstox, NSE archives) | this session |
| Forecasts this system has ever scored against a real price | **0 of a minimum 30** | fo-calibration |
| Records ever written by the stock-options sweep | **0** | this session |

---

## 2. BUILD — in this order

### 0. Restart the bot. Not a build; it gates everything.

**Corrected framing, 2026-09-16.** Nothing stopped. The bot is pid **21284**,
started 2026-09-15 11:21:57 IST, up 30 hours, and it owns port 3000. Four
sibling processes started in the same second — 21372 `option-warehouse`, 21380
`warehouse-derive`, 21388 `warehouse-api`, 21396 `warehouse-capture` — so a
restart is a **five-process group**, and starting `server.js` alone would either
collide on port 3000 or leave the warehouse processes on the old build. That is
the duplicate-process risk, and it is the reason this is not a one-line action.

What is actually wrong is simpler: every file that adds the sweep was written
**after** the process started (mtimes 2026-09-16 09:11–10:14 against an 09-15
11:21 start), so the running image never contained it. All four new routes
return 404 and `data/stock-options/` has never been created. Three live defects
fixed on 2026-09-16 are also still in that image: the `'ban'` substring that made
98.7% of the REGULATORY class noise, alias rows matching without word boundaries,
and a lagging-headline rule blind to Indian wire style. **[VERIFIED]**

### 1. Exchange files as the eligibility source, refreshed daily
The repo's lot-size and ban data was **36 days stale** (trade_date 2026-08-11).
Both are free and answered first try today:
`nsearchives.nseindia.com/content/fo/fo_mktlots.csv` (211 single stocks, current
lots, expiry columns) and `fo_secban.csv` (today: BANDHANBNK, INOXWIND, KAYNES,
MANAPPURAM, SAIL).
**Proof it worked:** lot size and ban status on any row match the exchange file
of that date, and a stale file is refused rather than used. **[VERIFIED today]**

### 2. The exchange's RSS filing feed, WITH the category filter — superseding per-symbol polling

**Changed 2026-09-16, after measuring both.** This item originally proposed 210
per-symbol calls to the announcements API. The exchange also publishes
`nsearchives.nseindia.com/content/RSS/Online_announcements.xml`, which today
returned **976 filings in one call**, timestamped to the second, each carrying
the exchange's own category after a `|SUBJECT:` marker — against **20 rows**
from the market-wide API. One call beats 210. Built as `nse-filings-rss.js`.

The catch is attribution: the feed names the *company*, not the ticker, and the
repo's existing name matcher recovered only **170 of 210** F&O symbols from
their own official names. The matcher in the new module recovers **209 of 210**
(IOC by a listed alias) and attributed 74 of today's 976 rows across 37 F&O
names, against 54 and 28 before.

The category filter still matters: 13 of the 21 pre-open filings behind silent
big moves were "Copy of Newspaper Publication", "Investor Meet", "Shareholders
meeting", "General Updates" — categories `filing-events.js` already calls
NOT_A_CATALYST. Without the filter this is noise.
**Proof it worked:** a filing in a mapped category reaches the inbox before the
next open, and the count of SILENT big moves falls below 30%.

### 3. Wire the catalyst calendar to an alert
`catalyst-calendar.js` is built and tested. What is missing is the alert: one
inbox row per F&O board meeting, the evening before, carrying the measured
**2.50× (95% CI 1.71×–3.68×)** — not the retracted 4.4× — and the two things it
does not say. Notice is short — 69 of 95 forward rows gave
0–2 days — so the alert must fire on arrival, not on a weekly sweep.
**Proof it worked:** every F&O meeting day appears in the inbox before its open,
and the moments ledger shows whether those days were in fact bigger.

### 4. Record what the option cost going in
`ivContext()` exists and writes nothing yet. Record ATM IV, spot, days-to-expiry
and the ATM straddle as a % of spot, before and after every scheduled event.
This is the **only** path to answering the one open strategic question: buying
premium into these events is measured negative, but whether *selling* it pays is
UNKNOWN because no historical single-stock option price exists here.
**Proof it worked:** 30 before/after pairs, then a measured IV-crush number.

### 5. Capture-uptime alarm
Five weekdays in the measurement window had **no news file at all**, carrying 18
big moves between them, 14 of which were published as "our feeds carried
nothing". `npm run news:retention` now detects this and exits non-zero. It needs
to reach the inbox.
**Proof it worked:** a missing trading day raises an alert the same evening.

### 6. A readable-source registry
Measured today: of the six named sources, **NDTV Profit, Moneycontrol, Business
Standard and Livemint are all blocked or time out**; only Upstox and the NSE
archives answer. A scan that silently loses four of six channels reports a quiet
market. Record per source: last success, last failure, and the reason.
**Proof it worked:** the monitor page names which channels answered this run.

### 7. Score every likelihood this system states
The calibration ledger stands at **0 of a minimum 30**. Until it fills, every
score, probability and confidence on every page is unfalsifiable. Nothing new is
needed — `fo-calibration.record()` and `resolve()` both exist and run; they need
candidates to reach them, which items 1–3 supply.
**Proof it worked:** 30 resolved forecasts and a published hit rate.

---

## 3. DO NOT BUILD

| do not build | the measurement that kills it |
|---|---|
| Any strategy that buys option premium into a scheduled event | at a realistic 6–8% straddle cost, mean **−4.2% to −6.2%** of spot per event, before IV crush |
| More news feeds as a *leading* indicator | 3 genuine leading causes in 187 big moves |
| Direction prediction from the event class | **59.4% against a 53.1% "always predict up" null on 32 rows** — recomputed 2026-09-16; the document previously said 52.5% vs 65%, which was the pre-fix run and is withdrawn. At n = 32 neither number is decisive; the rule is still unsupported, but the *old* figures were wrong |
| A 30-minute schedule | the scheduler's minimum interval is **60 minutes**; 30 is not available |
| A paid news API | until item 7 says news predicts anything here, there is nothing to pay for |
| Lowering the 8/10 alert bar | the bar is not the problem; 66.5% of the headlines that would clear it report a move already made |

---

## 4. Decisions only the owner can make

1. **Restart** (item 0).
2. Enable the existing hourly routine? "F&O Global Risk Watch — Hourly" already
   exists and is **OFF**; 7 routines exist and 1 is ON. It is recurring and
   billable, so it stays off until you say otherwise.
3. Rates and cadences for item 2: proposal 30 symbols an hour on the cookie
   pattern already built.
4. Commit: 172 files staged, nothing committed.

---

## 5. What "done" looks like

Not a profitable strategy. Three numbers that do not exist today:

- the share of ≥5% moves our feeds pre-warned on, **above 30%** (today: 1.6% by
  genuine cause, 10.5% reachable by exchange filings);
- 30 scored forecasts with a published hit rate (today: 0);
- 30 IV before/after pairs on scheduled events (today: 0).

Until those exist, the honest description of this system is a **monitor**, not a
signal generator, and that is how every page in it is worded.
