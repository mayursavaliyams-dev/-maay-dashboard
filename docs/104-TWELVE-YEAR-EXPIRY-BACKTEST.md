# 104 — Twelve Years of NIFTY Expiry Days: Buying vs Selling

Run 2026-09-02. Data: 2,959 daily NSE F&O bhavcopy files, 2014-09-01 → 2026-09-01,
896 MB. Script `bt-expiry-buy-vs-sell.js`, fetcher `bt-bhav-history.js`.

Grades: **[MEASURED]** a number this run produced · **[VERIFIED]** ran it and read
the output · **[OPINION]** judgement · **[UNKNOWN]** not established. Never merged.

Supersedes [099](099-EXPIRY-DAY-BUY-VS-SELL-BACKTEST.md), which covered 128
expiries. The direction is unchanged; the detail is different, and the difference
matters.

> ## ADDENDUM, 2026-09-08 — the weekly result does NOT clear the deflated-Sharpe bar
>
> This document's headline is **t = 2.50 on 303 weekly expiries**, and that number
> is unchanged. What has changed is that the result has now been put through
> `bt-validate.js` — the repository's own Probabilistic and **Deflated** Sharpe
> harness, which until today was called by no backtest at all.
>
> | | weekly | monthly |
> |---|---|---|
> | n (expiries) | 303 | 145 |
> | mean / expiry | +6.07 | −0.06 |
> | t | **2.50** | −0.02 |
> | Sharpe / expiry | 0.144 | −0.002 |
> | skew / kurtosis | **−1.52 / 11.31** | −2.02 / 12.54 |
> | PSR (SR > 0) | 0.9866 | 0.4922 |
> | **Deflated Sharpe (10 trials)** | **0.7918** | 0.0552 |
> | **verdict at 95%** | **FAILS** | **FAILS** |
>
> **A t-statistic answers a narrower question than this document implied.** It asks
> whether the mean beats zero. It does not account for the shape of the returns,
> and it does not account for how many configurations were looked at before this
> one was written down. The Deflated Sharpe does both, and the answer is 0.79
> against a 0.95 bar.
>
> ### It is sensitive to one judgement, and that judgement is mine
>
> ```
> declared trials   1     2     5     10    25    50
> DSR             1.00  0.96  0.88  0.79  0.67  0.57
>                  ✓     ✓     ·     ·     ·     ·
> ```
>
> **It passes up to 2 declared trials and fails from 5.** I declared **10** — five
> strike offsets × buy/sell, all of which this script prints rather than selects
> from. A reader who thinks "sell on expiry day" was specified in advance from the
> variance-risk-premium literature, rather than found by searching, would declare
> fewer and get a pass. That disagreement is legitimate and it is the whole
> verdict, so it is printed rather than buried.
>
> ### What is NOT established
>
> **[UNKNOWN] Whether the negative skew alone is what fails it.** Short premium is
> the return shape DSR penalises hardest, and the obvious check is to compare
> against a symmetric series of the same mean, size and Sharpe. Done with **one**
> seeded draw it said the shape flips pass→fail. Done with **200**, the median is
> 0.8371 with a p10–p90 band of **0.32 – 0.99** — a spread that straddles the
> threshold. One draw of n=303 carries its own sampling noise in exactly the two
> moments DSR reads. **The single-draw version of this claim was written, checked,
> and withdrawn before publication**; the tool now reports the band and declines
> the conclusion.
>
> ### What this does and does not change
>
> - **It does not make the edge fake.** DSR 0.79 is "79% confident the true Sharpe
>   beats the expected-maximum-under-null benchmark", not "no edge".
> - **It does remove the claim that this result is established at 95%.** Everywhere
>   this document, `docs/109` or `docs/113` is cited for "the one surviving
>   measured edge", that phrase now needs "…at t = 2.50, which does not clear a
>   deflated Sharpe at the trial count its author declared."
> - **Nothing here is a reason to trade it or not to.** It is a reason to stop
>   describing it as settled.
>
> Run it yourself: `node bt-expiry-buy-vs-sell.js` prints all of the above.

---

## 1. THE HEADLINE

**448 expiries. 4,480 trades. 2014-09-25 → 2026-09-01.** [MEASURED]

| side | n | win% | net (points/unit) | PF |
|---|---|---|---|---|
| BUY | 4,480 | 30.0% | **−28,073** | 0.79 |
| SELL | 4,480 | 68.8% | **+18,313** | 1.16 |

Aggregated to the **expiry**, which is the independent unit — ten strikes on one
day move together and are not ten observations:

| | n | mean/expiry | t | win% | worst expiry | top 10 = |
|---|---|---|---|---|---|---|
| **SELL — all** | 448 | +40.9 | **2.13** | 68% | −2,689 | 53% of profit |
| **SELL — weekly** | 303 | +60.7 | **2.50** | 69% | −2,689 | 52% |
| **SELL — monthly** | 145 | **−0.6** | **−0.02** | 64% | −2,294 | — |
| **BUY — all** | 448 | −62.7 | **−3.27** | 30% | −1,738 | — |

---

## 2. THE THREE THINGS THIS SAYS

### 2.1 The most reliable finding is that buying loses

**BUY carries t = −3.27. SELL carries t = +2.13.** [MEASURED] Over twelve years
the evidence that expiry-day option *buying* destroys money is stronger than the
evidence that selling makes it. That is the sturdiest conclusion in this document,
and it is the one least likely to be reversed by more data.

### 2.2 Weekly and monthly are not the same trade, and merging them hides it

| | mean per expiry | t |
|---|---|---|
| weekly (n=303) | **+60.7** | **+2.50** |
| monthly (n=145) | **−0.6** | **−0.02** |

**The monthly series has no edge at all** — not a weak one, effectively zero.
[MEASURED] The whole result lives in the weeklies.

A merged number (t = 2.13) is a blend of a real weekly edge and a monthly
non-edge, and it misleads in both directions at once: it understates the weekly
case and invents a monthly one. NIFTY had **no weekly options before February
2019**, so any twelve-year study that concatenates the eras without this split is
averaging two different instruments and calling the result an edge.

Series is classified from the data — an expiry is monthly when no later expiry
exists in the same calendar month — not from a weekday rule, because the expiry
weekday itself changed during the period.

### 2.3 The edge is real in sign and thin in any single year

Weekly selling, per year: [MEASURED]

| year | n | mean | t | win% | worst |
|---|---|---|---|---|---|
| 2019 | 35 | +48.4 | 1.06 | 71% | −320 |
| 2020 | 41 | **−30.1** | −0.35 | 59% | **−2,689** |
| 2021 | 40 | +87.0 | 2.13 | 75% | −642 |
| 2022 | 40 | +77.1 | 1.19 | 65% | −1,045 |
| 2023 | 40 | +89.2 | 2.87 | 75% | −401 |
| 2024 | 40 | +48.6 | 0.54 | 68% | −1,724 |
| 2025 | 41 | +31.0 | 0.46 | 68% | −1,203 |
| 2026 | 26 | +176.9 | 1.60 | 77% | −1,221 |

**Seven of eight years positive; 2020 negative.** Only two years individually
clear t = 2. That is what a genuine but thin edge looks like — persistent in
sign, rarely decisive in a single sample.

**[UNKNOWN]** whether the weak 2024 and 2025 (t = 0.54, 0.46) reflect the
November 2024 regulatory changes compressing the edge, or ordinary variance.
2026 is the strongest year in the set, which argues against a decay story, but
2026 is partial (n = 26).

---

## 3. WHAT MAKES IT UNBANKABLE AS WRITTEN

1. **Concentration.** The best 10 of 448 expiries produce **53%** of all selling
   profit. [MEASURED] Half the twelve-year result comes from about 2% of the days.
2. **The tail.** Worst single expiry **−2,689 points per unit** against a mean of
   **+40.9** — sixty-six times the average day, in one session. [MEASURED]
3. **No stops.** Every short is carried from open to close. A position that would
   have been closed at a loss mid-day is held to a better close, which flatters
   selling by an amount this run cannot measure. [VERIFIED — no path data]
4. **No slippage.** Fills assumed at the printed open and close.

---

## 4. TWO DECISIONS THAT CHANGED THE METHOD, AND WHY

### 4.1 Premium points per unit, not rupees per lot

The legacy bhavcopy (pre-2024) has **no lot-size column**, and NIFTY's lot changed
several times across twelve years. Filling one in per era would have buried an
assumption in every row, and a wrong guess would scale whole years of P&L by the
wrong factor while every number still looked plausible.

Working per unit removes the question: the edge is a property of the premium;
lots are position sizing layered on top. **[OPINION]** this is not a compromise —
it is the more honest unit for an edge question.

The one place a lot is unavoidable is cost: brokerage is a **flat per-order**
charge, so charging it against a single unit would make it look like the dominant
cost in the market. Costs are therefore computed on a whole lot and divided back
down, using the file's real lot where present and a named constant
(`COST_LOT = 50`) where it is absent. **That constant is the only assumption in
the file, it is printed with the results, and it touches the net columns only.**

### 4.2 Underlying from a second, independent file

The legacy bhavcopy also has no underlying-price column, and strike selection
needs it — from the **previous** session, never the expiry day's own close, which
would be look-ahead worth 639% on the earlier run.

Filled from NSE's index close file. Cross-checked on 2026-06-17: the index file
says NIFTY closed 24085.7; the UDiFF bhavcopy's own `UndrlygPric` says 24085.70.
Two independent files agree, so the substitution is measured, not assumed.
[VERIFIED]

---

## 5. A BUG THAT WOULD HAVE TILTED THE WHOLE STUDY

The first fetch reported **293 legacy days with no index close**. [MEASURED]

Cause: **NSE renamed the index from "CNX Nifty" to "Nifty 50" in late 2015**, and
the extractor matched only the new name. Every day before the rename was dropped.

Those are the **oldest** days in the study. Losing them would have removed most of
2014–2015 while looking like ordinary archive gaps, and quietly tilted a
twelve-year result toward recent years. 283 of the 293 were recovered from the
already-cached index files; the remaining 10 have no index file at NSE at all.

**[OPINION]** This is the same defect shape as everything else found this week: a
name was believed instead of its contents. It cost nothing to find because the
fetcher counted what it could not fill instead of writing a zero.

---

## 6. WHAT THIS RUN CANNOT SAY

- **Rupee P&L.** Deliberately, per §4.1. Sizing is a separate decision.
- **Intraday path, stops, or adjustments.** Open to close only.
- **Slippage or market impact.**
- **Weekly behaviour before February 2019.** Weekly options did not exist.
- **Other instruments.** NIFTY only. BANKNIFTY and SENSEX are **[UNKNOWN]**.
- **Whether any of this survives a stop-loss rule** — which is the single most
  useful next test, because §3.2 says the tail is where the money goes.

---

## 7. HONEST VERDICT

**[MEASURED]** Over twelve years and 448 expiries, expiry-day option buying loses
with t = −3.27. It is the strongest result here.

**[MEASURED]** Expiry-day option selling makes money in the **weekly** series
(t = 2.50, n = 303) and **nothing at all** in the monthly series (t = −0.02,
n = 145). The weekly edge draws 52% of its profit from ten days and gives up
2,689 points in its worst one.

**[OPINION]** This is enough evidence to keep studying the weekly series and no
evidence at all for the monthly one. The next test is a stop-loss variant, because
every number in §3 says the tail decides whether this survives contact with real
capital — and this run, by construction, never lets the tail happen.
