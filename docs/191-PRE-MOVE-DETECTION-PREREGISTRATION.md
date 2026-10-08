# 191 — Can a big stock move be detected BEFORE it happens? (pre-registration)

Date written: 2026-10-08, **before any test-period result was computed**.
Owner's request: "movement aave te pehla detection thay — stock ane stock-option ma evu research banavo".
Tools: `bt-bhav-equity.js` (data), `bt-premove.js` (study). Results go to docs/193 (docs/192 is the ten-step plan).

This file fixes the question, the events, the features and the pass/fail gates IN ADVANCE.
Anything changed after the test numbers are seen must be listed in docs/192 as a deviation.

## 1. Question

At the close of day *t*, using only what is known by then, can we rank F&O stocks so that the
ones flagged make a big move on day *t+1* far more often than the rest? And if they do, does it
pay in the stock's options, or has the option market already priced the move in?

## 2. Data (all public NSE files, no broker calls)

| set | content | span |
|---|---|---|
| `bt-data/bhav-equity/` (new) | CM bhavcopy OHLC, NSE-adjusted prev close, volume, trades, turnover; MTO delivery qty and %; stock-future OI, OI change and volume summed over all expiries; nearest-future close | 2014-09 → 2026-10, F&O stocks only, as the F&O list actually was each day |
| `bt-data/bhav-stocks/` | stock options: two nearest expiries, strikes ±10%, close, OI, OI change, volume | 2014-09 → 2026-10, 373 stocks |

Returns use **close / NSE prevClose − 1**. NSE adjusts prevClose for splits and bonuses, so no
split day becomes a fake −50% move. Spot for option maths is the **CM close** in both eras
(not the future), which removes the basis problem from docs/189.

## 3. Events (targets)

Market move of a day, *mkt*, is the **median** next-day return across all F&O stocks that day.

| id | definition | role |
|---|---|---|
| **E1** | \|r(t+1) − mkt(t+1)\| ≥ 5% — idiosyncratic 5% move, close to close | **PRIMARY** |
| E2 | \|r(t+1)\| ≥ 5% raw | secondary |
| E3 | \|r(t+1)\| ≥ 3 × σ20(t) — 3-sigma for that stock | secondary |
| E4 | open(t+1) → close/high/low(t+1) excursion ≥ 4% — the part tradable after the gap | secondary |
| E5 | any of t+1..t+5 has an E1 move — "a move this week" | secondary |
| E1↑ / E1↓ | E1 split by direction | direction test |

## 4. Features at the close of day t (fixed list)

Stock: |r(t)|, 5-day return, range ÷ 20-day average range, NR7, σ20 ÷ σ120 (compression),
σ5 ÷ σ20, volume ÷ 20-day median, trades ÷ 20-day median, delivery % minus its 20-day mean,
delivery qty ÷ 20-day median, distance from 52-week high and low, close location in the day's
range, opening gap.

Stock future: OI change %, OI change z-score (20 days), futures volume ÷ 20-day median,
annualized basis and its change, build-up class (price up/down × OI up/down).

Options: ATM implied vol (near expiry), IV ÷ σ20, IV change over 1 and 5 days, term slope
(near ATM IV ÷ next-expiry ATM IV; above 1 = an event priced into the near month), implied
daily move, option volume ÷ 20-day median, call volume ÷ put volume, OTM call volume
(strike > spot +3%) ÷ 20-day median, OTM put volume likewise, option OI change %, PCR (OI) and
its change, skew (put IV at ~−5% minus call IV at ~+5%), days to expiry.

Traded legs only (volume > 0) for anything that uses an option price.

**Availability:** delivery (MTO) is published after the close. Delivery features are allowed
for E4 (actionable at the next open) and are reported as "after-close only" for E1–E3.

## 5. Method

- **Train** 2014-09-01 → 2020-12-31, **test** 2021-01-01 → 2026-10-07. Cut points (deciles)
  are computed on train only.
- **Single features:** lift = P(event | top decile) ÷ P(event), and the same for the bottom
  decile, on test. Confidence interval from a **day-block bootstrap** (500 resamples of whole
  days), because moves cluster on market days.
- **Combined score:** logistic regression on train-quantile ranks of every feature, L2,
  trained on train only. Every coefficient is published (white box).
- **Operator metric:** precision@5. If the score flags the top 5 stocks every evening, what
  share of them make an E1 move the next day, against the base rate?
- **Is it already priced?** The same model with only implied vol, versus the full model. If
  IV alone ranks as well, the option market already knew.
- **Does it pay?** Buy the ATM straddle (near expiry, traded legs) at close t and sell at close
  t+1, for flagged stocks against all stocks, after a 2% / 4% / 6% round-trip cost.
  Mirror image for sellers: the short straddle on flagged stocks against unflagged.

## 6. Gates (decided now)

A single feature **detects** a move if, on test: lift ≥ 1.5, the bootstrap 95% CI excludes 1,
the same direction held on train, and it survives a Bonferroni cut for every feature × tail ×
target tried.

The combined score **detects** if test AUC ≥ 0.65 for E1 and precision@5 ≥ 2× the base rate,
with a CI that excludes 1×.

It **pays** only if the flagged long straddle is positive after a 4% round trip, with a
day-bootstrap CI above zero, on test. Detecting a move and profiting from it are separate
verdicts. Both are reported.

## 7. Companion studies (added 2026-10-08, still before any result)

MASTER_RESEARCH_PROMPT.md §7 item 2 asks two things: which STOCKS, and which DAYS. It also
names the market context. And the one positive overnight stock-option result (BTST, §5.2) was
found on 2024-07 → 2026-10 only, so twelve years of bhavcopy give it a true holdout. Four
companion studies are fixed here:

**S2 — big-move DAYS** (`bt-premove-days.js`). Target: next day's share of F&O stocks with
\|r\| ≥ 5% is in the top 5% of all days (a "big-move day"). Day features known by the India
open: market aggregates of the §4 stock features, NIFTY return / range / gap, India VIX
level and change, the S&P 500 and crude close-to-close return (the US closes after India's
close and before India's next open), and day of week / days to monthly expiry. Same split.
Gate: test AUC ≥ 0.65, and the top-decile day score has lift ≥ 2× with a CI excluding 1.
FII/DII flows are left out: no free 12-year history. That is stated as a limit.

**S3 — BTST holdout** (`bt-btst-12y.js`). The §5.2 rules are replicated as written: buy at
close T, sell at the T+1 OPEN print, one contract per stock-day, ATM to 3% OTM, ≥ 5
sessions to expiry; the four rules (close in top/bottom 20% of the day's range, volume ≥ 1.5×
own 5-day average, premium ↑ and OI ↑, breadth ≥ 60% / ≤ 40%). **Holdout = 2014-09-01 →
2024-07-05**, which the original study never saw; 2024-07-08 → 2026-10-07 is the replication
check. Deviation known in advance: legacy files have no trade count, so "≥ 100 trades" becomes
a contract-volume floor, set on the replication period to match its sample size. Costs: the
original's fees only, then 2% / 4% / 6% round trip, because a close and an open print are
not the ask you buy at or the bid you sell at.
Gate: 4/4 mean after a 4% round trip > 0 on the holdout, day-bootstrap CI above 0, positive in
a majority of holdout years, and deflated Sharpe ≥ 95% counting every variant tried.

**S4 — board-meeting calendar over twelve years** (`bt-data/board-meetings.json`, if NSE serves
the history). Feature: a results board meeting on t+1, announced by the close of t. The pooled
2.50× (docs/167) becomes a twelve-year test. Gate: same as a §6 single feature. If the history
is not served, S4 is reported as not answerable.

**S5 — intraday, exploratory** (`bt-premove-intraday.js`, `data/stock-options/`, 15 sessions).
At each ~14-minute sweep, can option-chain features (IV change since open, option volume,
OI change, ATM spread) rank which stocks move ≥ 1.5% by the next 1–4 sweeps? Fifteen sessions
cannot pass any gate. This is **exploratory only**: descriptive lift with day-clustered CIs,
no verdict.

## 8. Known limits, stated in advance

- No historical results / board-meeting calendar is in the data. The term slope and IV rise
  are the option market's own hint of a scheduled event, but scheduled events themselves are
  not a feature. docs/137–156 found the board-meeting calendar matters (2.5× for the day).
- Close-to-close targets include the overnight gap. A signal computed from the evening
  bhavcopy cannot trade that gap. That is why E4 exists.
