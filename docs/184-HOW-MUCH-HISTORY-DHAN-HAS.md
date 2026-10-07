# 184 — How much history Dhan actually has

Date: 2026-09-25 · Method: 50 requests against the live account, paced 2.6 s apart while the bot was running. Nothing written, nothing ordered.

The question was "how much historical data does Dhan have". It has four different
answers depending on what you ask for, and one of them is a hard wall.

## 1. Daily candles — twenty to twenty-five years

`POST /v2/charts/historical`, asked from 1990-01-01.

| | bars | from | span |
|---|---|---|---|
| NIFTY (index) | 5,139 | **2006-01-02** | 20.7 years |
| BANKNIFTY (index) | 5,138 | **2006-01-02** | 20.7 years |
| RELIANCE (equity) | 6,149 | **2002-01-01** | 24.7 years |
| TCS (equity) | 5,480 | **2004-08-25** | 22.1 years |

TCS starts at its own listing month, so the equity limit is the stock's life, not a
vendor cut-off. The two indices both stop at the same January 2006 date, which is a
vendor cut-off.

## 2. One-minute candles — about nine years

Walking backwards with five-day windows until the reply came back empty:

| probe | index | equity |
|---|---|---|
| 2018-09-03 | 1,875 bars | 1,875 bars |
| 2017-09-01 | 375 bars (one day) | — |
| **2017-06-01** | **375 bars** | — |
| 2017-03-01 | **empty** | — |
| 2016-09-01 | **empty** | — |
| 2015-09-01 | **empty** | **empty** |

So minute history begins **between March and June 2017** — call it nine years, and the
same boundary for an index and for a stock. Before that there is nothing at any interval
below a day.

## 3. The equity 15:15 truncation started in August 2026

docs/182 recorded that Dhan's intraday series for an equity stops at 15:15 while the
session runs to 15:30, and stated it as a property of the feed. **That was too broad, and
this correction matters.** RELIANCE, one day per call:

| day | bars | covers |
|---|---|---|
| 2026-06-02 | 375 | 09:15 → 15:29 |
| 2026-07-01 | 375 | 09:15 → 15:29 |
| 2026-07-15 | 375 | 09:15 → 15:29 |
| 2026-07-23 | 375 | 09:15 → 15:29 |
| 2026-07-30 | 375 | 09:15 → 15:29 |
| **2026-08-03** | **360** | **09:15 → 15:14** |
| 2026-08-18 | 360 | 09:15 → 15:14 |
| 2026-09-01 | 360 | 09:15 → 15:14 |
| 2026-09-24 | 360 | 09:15 → 15:14 |

NIFTY on 2026-09-24 returns the full 375, so it is equities only, and it began between
**30 July and 3 August 2026**. It is therefore about two months old and looks like a
change or a fault at the vendor rather than a permanent limit — which means it is worth
reporting to Dhan, and it means **equity minute data older than August 2026 is complete**.
`dhan-history.js` still routes whole-day statistics to `dayOHLC()`, which is right either
way.

## 4. Options — full life of a LIVE contract, and nothing once it expires

For NIFTY 23050 CE, expiry 2026-09-29, listed 2026-07-08:

- **daily**: 56 bars, 2026-07-08 → 2026-09-24 — the whole life of the contract.
- **one-minute**: **37 bars on its very first day**, 195 on its second. The minute feed
  goes back to listing too.

### The trap in reading that

A day with no minute bars is **not** evidence that the feed lacks history. A minute in
which nothing trades produces no bar. Of those 56 daily bars, **only 22 had any volume at
all — 34 were settlement prints with volume 0**, one of them printing a close of 1234.00
on a day nobody traded it. Probing those days finds no minute bars, which says the
contract did not trade, not that the feed is short.

That is the same defect the 1,329-expiry backtest found (docs/182 §4.3), where requiring
real volume cut MIDCPNIFTY's apparent edge by 97%, and the same one the live feed was
fixed for on the same day. Three places, one lesson: **a printed price is not a trade.**

### The wall

| | |
|---|---|
| contract master rows for NIFTY options | 4,010 |
| of those already expired | **0** |
| earliest expiry still listed | 2026-09-29 |
| `POST /v2/optionchain/expirylist` | 200 — **future expiries only**, to 2027-12 |
| `GET /v2/instrument/expired` | 404 |
| `POST /v2/expiredinstrument` | 404 |

Dhan's scrip master carries **live contracts only**. Once an option expires its security
id is gone from everything we can reach, and a security id is the only way to ask for its
candles. So **Dhan cannot give history for an expired option at all** — not daily, not
minute, at any age.

## 5. What this means for the work

| want | source | reach |
|---|---|---|
| index or stock EOD, long history | **Dhan daily** | 20–25 years |
| index or stock intraday | **Dhan 1-minute** | ~9 years (equities complete before Aug 2026) |
| a LIVE option's history | **Dhan** | its whole life, daily and minute |
| an EXPIRED option | **not Dhan** — NSE bhavcopy | 2014→2026 already on disk, 1,329 expiries (docs/182) |
| an expired option's INTRADAY | nobody we have | only what this bot recorded itself |

The 1,329-expiry backtest was built on NSE's bhavcopy for exactly this reason, and that
choice is now measured rather than assumed. The gap that remains is **intraday history for
expired options**: no source we have reaches it, which is why the bot's own premium-candle
archive is the only thing that will ever answer an intraday question about a contract that
has already expired — and why deleting it is expensive.
