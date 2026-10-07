# 167 — The Long-Horizon Calendar, and Why It Has No Size

Date: 2026-09-17
Mode: paper only. **Research, not a trading signal.** No live orders. No profit claim.

---

## 1. The question

"Which F&O stock's option chain will see a big move — next week, and in the
coming months? Give me a score."

Answering it honestly means keeping three questions apart. Most wrong answers
come from merging them:

| | Question | Can it be answered? |
|---|---|---|
| 1 | **WHEN** might a move happen? | Yes — from dated calendars (§2) |
| 2 | **WHICH** stock tends to move at all? | Yes — from our own archive (§5) |
| 3 | **HOW BIG**, and in which **DIRECTION**? | **No.** Not for any event in this document (§4) |

Row 3 is not a gap that more effort will close. Three research runs tried to
close it, and every magnitude claim they produced was refuted.

---

## 2. What is dated and verified

Every date below survived adversarial verification against a primary source.
A surviving date means the event is scheduled. It does **not** mean a move will
happen, and it says nothing about size. Weekdays were checked with `date -d`.

| Date | Event | Notes |
|---|---|---|
| **Fri 2026-09-18** | FTSE GEIS September review — flow in the **closing auction** | Effective at the open of Mon 21-Sep |
| **Wed 2026-10-07** | RBI MPC decision | Meeting 5–7 Oct. Market-wide, not one chain |
| **Sat 2026-10-17** | INDIACEM board meeting (Q2) | **Not F&O** — there is no option chain |
| **Mon 2026-10-19** | ULTRACEMCO board meeting (Q2) | |
| **Fri 2026-10-23** | COFORGE board meeting (Q2) | |
| **Fri 2026-10-23** | INFY board meeting (Q2) | Filing mentions a dividend |
| **Wed 2026-11-11** | MSCI November review announced | |
| **Fri 2026-11-13** | ABB board meeting (Q2) | |
| **Mon 2026-11-30** | MSCI November rebalance — flow in the **closing auction** | Effective 1-Dec |
| **Fri 2026-12-04** | RBI MPC decision | Meeting 2–4 Dec |
| **Fri 2026-12-18** | FTSE GEIS December review — flow in the closing auction | |

**Board-meeting dates are the only event class with a measured predictive
value in this programme:** a pooled `2.50x` lift on the *day* of a >= 5% move
(95% CI 1.71–3.68, z = 4.76; see docs/161 and docs/165). It predicts the day.
It has never predicted the size or the side.

---

## 3. What could not be verified — recorded as unknown, not as no

| Claim | Status |
|---|---|
| NSE Nifty 50 September rejig effective 2026-09-30; "BSE replaces Wipro" | **UNVERIFIED.** An earlier run asserted it. A later run could not confirm either the date or the constituent lists from any primary source. **Do not act on it.** |
| NSE monthly expiry dates for Oct / Nov / Dec 2026 | Not retrieved. Read the exchange circular, not this document. |
| Corporate actions (split, bonus, buyback) inside the horizon | None produced by any run |
| Indian names that are MSCI or FTSE inclusion / exclusion candidates | None identified |

An earlier reply in this session promised that research would settle the
30-September rejig. It did not. The honest answer is **unknown**, which is a
third answer beside yes and no.

---

## 4. Why there is no size number anywhere in this document

Every India-specific claim about the **magnitude** of an index-rebalance move was
put to a 3-vote adversarial check. **Every one was refuted** (votes 0-3 or 1-2).

Exactly one body of evidence survived, and it points the other way:

> US S&P 500 index-**deletion** price effects have decayed toward statistical
> zero in modern samples.

It still cannot be used here, for three reasons:

1. It is US large-cap, not Indian single stocks — different liquidity, different
   participants, different auction mechanics.
2. It concerns deletions, and not one Indian deletion candidate was identified (§3).
3. Its own conclusion is an effect of roughly **zero**. Taken at face value it is
   an argument *against* expecting a large move, not for one.

**So this document ranks by WHEN and WHETHER, never by HOW MUCH.** Any "expected
% move" attached to these dates would be invented.

---

## 5. What our own data measures

**Window:** sessions dated **2026-07-01 .. 2026-09-16** — 56 trading sessions,
210 F&O symbols, 11,629 symbol-sessions, close-to-close.
**Source:** `docs/reports/big-move-news-5pct.json`, written by
`bt-big-move-news.js` at 2026-09-16T09:44:52Z. Recomputed from that file on
2026-09-17; every figure below reproduced.

> An earlier reply described this as "three months". That was loose. It is 56
> sessions, about two and a half months.

- **187** symbol-sessions moved >= 5% (172 in 5–10%, 15 in 10–20%, none >= 20%).
- **116 of 210** names did it at least once.
- **73 of those 116 did it exactly once.** One occurrence is not a habit.
- **43 names** did it more than once. Only inside that pool does "tends to move"
  mean anything.

Most frequent movers:

| Rank | Symbol | Moves >= 5% | Average size |
|---|---|---|---|
| 1 | KALYANKJIL | 8 | 7.9% |
| 2 | ATHERENERG | 6 | 7.8% |
| 3 | KAYNES | 5 | 7.3% |
| 4 | COFORGE | 5 | 6.7% |
| 5 | KPITTECH | 4 | 9.1% |
| 6 | PAYTM | 4 | 6.8% |
| 7 | LODHA | 4 | 6.6% |
| 8 | KEI | 3 | 8.4% |

The names that have a dated event, in the same ranking:

| Symbol | Dated event | Rank | Moves >= 5% | Those moves |
|---|---|---|---|---|
| COFORGE | 23-Oct board meeting | **4** | 5 | 07-01 −6.48%, 07-02 +5.19%, 07-28 +10.31%, 08-28 +5.93%, 09-09 −5.38% |
| FEDERALBNK | 17-Sep board meeting (today) | 68 | 1 | 07-17 +6.86% |
| ABB | 13-Nov board meeting | 74 | 1 | 07-16 +6.43% |
| INFY | 23-Oct board meeting | 93 | 1 | 07-02 +5.64% |
| ULTRACEMCO | 19-Oct board meeting | — | **0** | never in the window |
| POWERGRID | 18-Sep board meeting | — | **0** | never in the window |
| VEDL | 18-Sep board meeting | — | **0** | never in the window |

Note COFORGE's five moves: three up, two down. **The habit of moving says
nothing about direction.**

---

## 6. The score, and exactly what it is

The score uses only the two things that have evidence: **(a) is there a
verified date, and (b) has the name shown a habit of moving (more than one
>= 5% session in §5's window).** Nothing else enters it.

It is a **watch-priority order**. It is not a probability, not an expected
return, and not a reason to buy or sell anything.

| Priority | Name | Date | Why |
|---|---|---|---|
| **1 — highest** | **COFORGE** | Fri 23-Oct | The only name with BOTH a verified date AND a repeated habit (5 moves, rank 4) |
| 2 | INFY | Fri 23-Oct | Verified date; dividend in filing; but only 1 move in the window |
| 3 | ABB | Fri 13-Nov | Verified date; 1 move |
| 4 — lowest | ULTRACEMCO | Mon 19-Oct | Verified date; **never** moved >= 5% in the window |
| Not scored | KALYANKJIL, ATHERENERG, KAYNES, KPITTECH, PAYTM, LODHA | — | Strong habit but **no verified date**. Habit alone has no measured predictive value |
| Market-wide | RBI 7-Oct, 4-Dec | dated | Moves the whole market, not one chain. No size estimate exists |
| Mechanical flow | FTSE 18-Sep and 18-Dec; MSCI 30-Nov | dated | No verified Indian name attached, so nothing to watch per stock |

**Next week specifically:** the only dated item is Friday 18-Sep's FTSE closing
auction, and no Indian name was verified for it. The two board meetings on
18-Sep (POWERGRID, VEDL) are already in the forecast ledger, and **neither name
moved >= 5% even once in 56 sessions.** So for next week the honest answer is
**nothing scores above the floor**. Every scored name falls in October or later.

---

## 7. A defect found today, of the kind this programme exists to catch

Two inbox alerts, copied exactly from `data/alerts-inbox.json`:

```
news-silent:livemint:2026-09-17    at 2026-09-16T20:17:28Z (01:47 IST)
  no new item for 30 min; this source's median gap is 10 min.
  last ok fetch 2026-09-16T20:17:28Z · last error none · fetches 80/80 ok

news-silent:et-markets:2026-09-17  at 2026-09-16T21:17:28Z (02:47 IST)
  no new item for 50 min; this source's median gap is 25 min.
  last ok fetch 2026-09-16T21:17:28Z · last error none · fetches 92/92 ok
```

**Both are false alarms.** Every fetch succeeded. The feeds were quiet because it
was 2am in India, when no financial desk publishes. By ~08:47 IST the same day's
archive held 90 items, and these two sources were its most active
(et-markets 42, livemint 28).

**Cause, confirmed in code:** `_newsRefreshTick` in `server.js` runs on a bare
`setInterval(_newsRefreshTick, NEWS_REFRESH_SEC)`. The silence check inside it
compares the current gap with the source's **all-day** median gap, and has **no
time-of-day or market-hours gate**. It cannot tell "the feed broke" from "nobody
publishes at this hour".

That is the programme's central failure — not telling *nothing happened* from
*nothing was expected to happen* — found inside the programme's own detector.

**Fix (not implemented):** either suppress the silence check outside roughly
07:00–23:00 IST, or better, compare the gap with that source's median gap **for
the same hour of day**, so a feed that is normally quiet at night is not flagged.
The second fixes the cause; the first hides the symptom.

---

## 8. Honest status at 2026-09-17 08:55 IST

- Forecast ledger (`data/fo-calibration.json`): **3 forecasts, none resolved**.
  FEDERALBNK (anchor 341.80) resolves at 15:45 IST today; POWERGRID (262.80) and
  VEDL (256.00) on 18-Sep. Target before any claim: 30 resolved.
- IV before/after pairs: **0**. Target: 30.
- Eligibility snapshot 2026-09-17: 210 stocks, ban date matches the day, ban list
  unchanged, zero added / removed / lot-changed against 2026-09-16.
- The board-meeting lift counts are still **hardcoded** in `bt-calendar-lift.js`.
  The calendar history needed to recompute them is not persisted.

In one line: **the measuring instrument works and is holding its first three
forecasts; the measurement itself has not yet been taken.**
