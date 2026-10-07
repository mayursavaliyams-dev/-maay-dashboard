# 187 — Can the Greeks find a stock-option BUY? (searched until it would have, or couldn't)

Date: 2026-10-07 · Tool: `bt-greek-buy.js` · Verdict: **no buy signal survives** · Orders: none.

Owner: *"greek buy single deside thay khara"* — can a buy signal be decided from the Greeks?
Then: *"all parameter ad kari buy no single no male tyar suudhi kam chalu rakho"* — add every
parameter and keep working until a buy signal is found.

## 1. The instruction carries a trap, and the search is built against it

"Keep searching until something wins" is how a false strategy is manufactured: test enough
rules on enough noise and one will look excellent by chance. So "until" was defined as:
**until a rule passes all of the following, or the search space is exhausted.**

1. **Found on early days, judged on later days** the search never saw (9 train / 5 test).
2. **Charged for every rule tried** — the deflated Sharpe (bt-validate.js) with N = 5,168.
3. **Real fills** — buy at the ASK, sell at the BID, brokerage and taxes per lot (charges.js).
4. **One bet per moment** — thirty stocks bought at 10:29 are one bet on one market move, so
   returns are averaged per snapshot time before any statistic.
5. **Not fooled by the market** — measured as EXCESS over buying every ATM option of the
   same side at the same moment, so the market's own move cancels out.

## 2. Data and parameters

`data/stock-options/` — the 210-stock sweep, **14 trading days** (2026-09-17 → 10-06),
43,688 snapshots (~9 per stock per day, ~42 min apart), 24 strikes each. **78,742 candidate
ATM buys.** Delta, gamma, theta and vega were not archived; they are recomputed from the
archived IV with Black-Scholes, checked against textbook values first (ATM call delta 0.584,
gamma 0.039, vega 0.195, put–call delta parity exactly 1).

**17 parameters:** IV · IV rank (vs the stock's own earlier readings) · IV minus realised vol ·
delta · gamma (as % premium per 1% spot) · theta (% of premium per day) · vega (% premium per
vol point) · required move (spot % that pays the premium via delta) · days to expiry ·
bid-ask spread % · momentum since last snapshot · momentum since the day's first snapshot ·
OI change on the day · OI change since last snapshot · PCR (OI) · time of day · buy pressure.

**Search space:** every parameter at 6 quantile cuts, every pair of parameters at 30/70 cuts —
646 rules × CE/PE × 4 holding periods (~42 min, ~84 min, to the close, to the next morning) =
**5,168 trials**. All thresholds set from training days only; no feature uses a later snapshot.

## 3. Baseline — buy every ATM option

| | train, after costs | test, after costs | test, mid-to-mid (no costs) |
|---|---|---|---|
| CE ~42 min | −5.93% | −3.90% | −0.47% |
| CE to close | −11.95% | −6.85% | −3.61% |
| CE next day | −17.83% | −10.03% | −4.92% |
| PE ~42 min | −5.08% | −2.80% | +0.86% |
| PE to close | **+1.45%** | **+2.81%** | +6.54% |
| PE next day | **+5.06%** | **+1.63%** | +8.48% |

Two things are already visible. Costs are huge — an ATM stock option's spread averages
**4.1%** of the premium, so a 42-minute round trip starts several percent down. And puts made
money in both halves **with no filter at all**, because the market fell over these fourteen
days. Any "put rule" inherits that.

## 4. Pass one — after costs: two rules "pass"

`days to expiry ≥ 8.2 AND spread ≤ 1.68%`, buying PE, held ~84 min or to the close:
+0.52% / +4.93% on unseen days, +2.0% over the baseline, deflated Sharpe 100%.

**Taken apart, it is not a signal.** The same rule computed MID-to-MID (no spread):

| | rule | all ATM | **excess** | avg spread rule / all |
|---|---|---|---|---|
| PE ~84 min | 2.22% | 2.06% | **+0.12%** | 1.14% / 4.10% |
| PE to close | 6.69% | 6.54% | **+0.04%** | 1.14% / 4.10% |
| CE ~84 min | −1.17% | −1.08% | **−0.05%** | 1.11% / 4.10% |
| CE to close | −3.77% | −3.61% | **−0.05%** | 1.11% / 4.10% |

Its entire 2% advantage is the **spread it did not pay** (1.1% instead of 4.1%). Its profit is
the **market falling**: the same filter on calls also "beats the baseline" by 1.6% and still
loses money. It is a cost filter, and a correct one — but it chooses no direction.

(The first ranking also exposed a different trap: every one of its top 25 training rules was
"expiry within 5 days", built around the single expiry in the training window; the test days
had no such contract, so those rules could neither pass nor fail. Rules that cannot trade in
the test period are now dropped before ranking — 1,546 of them.)

## 5. Pass two — the real question, costs removed

Does any parameter pick options that move **more** than the rest, at mid prices?

| | |
|---|---|
| trials | 5,168 |
| top 25 by training excess that beat the baseline on unseen days | 13 |
| that passed the deflated Sharpe at 95% | **0** |

The training winners turned over on new days — `IV high AND expiry far`: +2.95% → **−2.67%**;
`spread in the top 20%`: +7.14% → **−3.29%**. The best test result reached a deflated Sharpe
of 29%, a long way from 95%. This is what a search over noise looks like.

## 6. Verdict, graded

| claim | grade |
|---|---|
| No Greek or other archived parameter picked better option buys out of sample | **Measured** — 5,168 trials, 0 pass; 14 days, one falling market |
| Bid-ask spread is the largest controllable cost of buying a stock option (avg 4.1%) | **Measured** |
| Buying tighter spreads and longer expiries loses less | **Measured** — a cost/theta effect, not direction |
| Greeks describe how an option reacts, not which way the market goes | **Theory**, consistent with the above |
| Selling, not buying, is where this platform's edge is | **Measured elsewhere** — docs/182 (1,329 expiries, passes DSR); directional buying PF 0.94 |

**What would change this:** more days. Fourteen days is one regime and one expiry roll; adding
rules adds false positives, adding *days* adds information. The archive grows by ~1,900
snapshots every trading day, so the honest continuation is to re-run the same search — same
rules, same gates — at 30 and at 60 trading days:

```
node bt-greek-buy.js              # after costs
GB_TARGET=mid node bt-greek-buy.js  # does anything pick better options at all?
```

**What to use now:** if buying anyway, a cost filter — expiry at least ~8 days away and spread
under ~1.7% — loses about 2–3% less per round trip. It does not make the trade right.
