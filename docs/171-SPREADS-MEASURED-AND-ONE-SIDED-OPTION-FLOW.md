# 171 — Do option spreads pay? And: which stock options have only buyers?

Date: 2026-09-17 · Paper only · No order, no commit.
Grades: **Verified** (primary source or code), **Measured** (counted, window named), **Opinion**, **Unknown**.

---

## Part A — option spreads: how they make money, and whether they do

### A.1 What was asked

"How can a spread make a profit?" — clarified by the operator as option spread strategies (verticals, credit spreads, iron condors, calendars), on both index options and F&O stock options.

### A.2 The mechanics in one table (textbook, not measured)

| Spread | Paid or received | Profits when | Max loss |
|---|---|---|---|
| Bull call / bear put (debit) | pay the difference | the stock moves your way past breakeven before expiry | the debit |
| Bull put / bear call (credit) | receive the difference | the stock stays on the safe side of the short strike; time decay helps | width − credit |
| Iron condor | receive two credits | the stock stays between the short strikes; IV falling helps | wider wing − total credit |
| Calendar | pay | the stock stays near the strike and near-month decays faster; IV rising helps | the debit (roughly) |

A spread's profit therefore always needs one of: **a directional move, time passing without a move, or implied volatility changing** — and costs are paid on every leg.

### A.3 What this repository has MEASURED — index

`docs/115` (2026-09-08): iron condor on NIFTY, **448 expiries, 2014-09 → 2026-09**, real NSE bhavcopy, strikes from the prior session's close (no look-ahead), net of `charges.js`:

| Structure | n | Mean pts/expiry | Win % | Worst |
|---|---|---|---|---|
| Naked strangle | 448 | +4.8 | 82% | −521 |
| **Iron condor** | 444 | **−0.4** | 53% | −162 |

Weekly condor mean +0.79, **t = 0.57**; monthly −2.80. Both fail the deflated-Sharpe gate. The wings cost 5.2 points; the strangle earns 4.8. **The protection works (worst −521 → −162) and costs more than the edge.** The 89%-win selling claim was earlier shown to be look-ahead (`REVIEW-selling-edge-invalidated.md`: PF 7.41 → 0.55 once removed).

### A.4 MEASURED today — the bid-ask cost of a spread

One snapshot, 2026-09-17 11:14 IST. A one-strike-wide vertical at the ATM (buy ATM, sell the next strike), opened and closed at the quotes: each leg costs its full bid-ask once.

| | Round-trip bid-ask as % of the debit paid |
|---|---|
| NIFTY (50-pt wide) | 1.2% (call) · 1.8% (put) |
| BANKNIFTY (100-pt) | 5.6% · 5.5% |
| **208 F&O stocks** | **median 8.7%**, 75th pct 12.8%; median ₹364 per lot |

The five dearest stocks — SAIL, MANAPPURAM, KAYNES, BANDHANBNK, INOXWIND — were exactly that day's F&O ban list. One snapshot is an example, not a distribution over time. Statutory costs (brokerage, STT, exchange fees, GST, stamp) are on top.

### A.5 What published research says — verified 2026-09-17 (3-vote adversarial check)

| Finding | Source | Vote |
|---|---|---|
| FY22–FY24: **93%** of over 1 crore individual equity F&O traders lost money, average ~₹2 lakh each including costs; aggregate loss > ₹1.8 lakh crore. Not broken out by spreads | SEBI press release, Sep 2024 | 3-0 |
| Only **1%** earned more than ₹1 lakh after costs over FY22–FY24 | SEBI, Sep 2024 | 3-0 |
| Individuals spent ₹26,000 each on transaction costs in FY24; ~₹50,000 crore over FY22–FY24, 51% brokerage, 20% exchange fees | SEBI, Sep 2024 | 3-0 |
| NIFTY options backtest: every short-volatility strategy tested (short straddle, crash-neutral spread, put-writes, delta-hedged straddle) had a **negative** annual return after costs; the best, a deep-OTM put-write, **won 91.6% of months and still returned −0.9%/yr**; tail months, not costs, were the main cause (worst month −13.2% to −18.3% of margin). *Caveat: read via the abstract (SSRN returned 403), single-author working paper, window not visible* | SSRN 6876580 | 3-0 |
| S&P 500 options 1985–2002: selling options had high Sharpe **before** costs; bid-ask averaged ~10% of mid round trip; after costs short-option returns fell 4–6.9% a month and far-maturity short straddle/strangle Sharpe turned negative; modelling margin calls also turned the near-maturity strangle negative | Santa-Clara & Saretto (UCLA) | 3-0 / 2-0 |
| From 2026-04-01, STT on selling an option is **0.15%** of premium (was 0.10%); on an exercised option **0.15%** of intrinsic value, paid by the buyer (was 0.125%) | NSE STT page | 3-0 |
| Since 2024-11-20: one weekly-expiry index per exchange; +2% extreme-loss margin on short options on expiry day. Since 2025-02-01: no calendar-spread margin offset on expiry day for contracts expiring that day | SEBI circular via CSE | 3-0 / 2-1 |

Not completed: the run hit a usage limit — 15 verifier agents and the synthesis step did not run, so claims about the FY22-only study and some STT details were not verified and are not used here.

### A.6 The honest answer

1. **Mechanically**, a spread makes money only from a move, from time passing without one, or from IV changing — and every leg pays the bid-ask and STT.
2. **Measured here**, on NIFTY over twelve years, the iron condor's expectancy is indistinguishable from zero (−0.4 pts, t = 0.57 weekly).
3. **Measured today**, a stock option spread costs about **7× NIFTY's** bid-ask share of the debit (median 8.7% vs 1.2%).
4. **Published evidence** agrees: short-volatility structures that win most months still lose after costs because of tail months, and 93% of Indian individual F&O traders lost money FY22–FY24.
5. **Unknown**: whether any spread on single-stock options has positive expectancy — this repository has no historical single-stock option price archive before today's sweep, so it has not been measured.

---

## Part B — "only buyers, sellers stepped away", per stock, per side

### B.1 What was asked

"Add a feature that measures which stock options have only buying going on, with selling stopped."

### B.2 What the data can and cannot say — Verified

The broker's option chain sends, per strike, the **best bid and ask price and their quantities** (`bid_qty`, `ask_qty`). `stock-options.js` received them on every read and dropped them. They are now kept, archived (new columns appended to `STRIKE_COLS`; older lines still decode with those columns null), and restored after a restart.

This is the **top of the book at the moment of the read** — not the whole order book and not the trade tape.

### B.3 The measure — `option-flow.js`

Per stock, separately for calls and puts, over the ATM and 2 strikes each side, between two reads of the same day:

| Leg | Measure |
|---|---|
| Queue | buy pressure = bid qty ÷ (bid qty + ask qty) |
| Sellers not quoting | strikes with a live bid and no ask price, or ask qty 0 |
| What changed, per strike, same contract, only where contracts traded | premium ↑ OI ↑ = **new buying** · premium ↑ OI ↓ = **sellers closing** · premium ↓ OI ↑ = **new selling** · premium ↓ OI ↓ = **buyers closing**, weighted by OI moved |

| State | Requires |
|---|---|
| **ONLY_BUYERS** | buy pressure ≥ 0.75 (bids ≥ 3× asks) **and** premium rose **and** contracts traded **and** ≥ 80% of OI moved was new buying or sellers closing — with which of the two stated |
| ONLY_SELLERS | the mirror image |
| MIXED | measured, neither dominates |
| NOT_EVALUABLE | no earlier read today · nothing traded · no queue quantities · OI did not move — each named |

**Opinion, stated on the page:** the thresholds (0.75, 80%, ±2 strikes). **Not a prediction:** it describes the last ~15 minutes; it has no measured predictive value and no direction, stance or likelihood is produced.

### B.4 On the page — `/option-chains.html`

Two plain-language columns, **"Calls: who is active"** and **"Puts: who is active"** (Gujarati: "Call: કોણ સક્રિય", "Put: કોણ સક્રિય"), in both the simple and full tables; hover gives the reason and the numbers. Filters: *Calls: only buyers*, *Puts: only buyers*, and the sellers mirror. A chip counts stocks with only buyers. The strike chain shows each strike's queue (buy : sell) and its change class.

### B.5 Tests

`test/option-flow.test.js` (new, 16): every NOT_EVALUABLE reason; ONLY_BUYERS requires all four legs (an even queue → MIXED; a falling premium → not ONLY_BUYERS); sellers closing is told apart from new buying; ONLY_SELLERS mirror; window of 5; no direction fields. `test/stock-option-table.test.js` (27): quotes archived and restored; a line in the old column layout still restores with quotes null. Full suite **181/181**.

### B.6 Live

Server restarted 13:42 IST; immediately after, all 210 stocks read NOT_EVALUABLE on both sides ("no queue quantities" — no read with quantities yet). The first evaluable readings arrive as each stock is re-read, about one sweep (~14 min) later. See §B.7.

### B.7 First live readings

13:57 IST, one sweep after the restart — **Measured, one snapshot**:

| | Only buyers | Only sellers | Mixed | Not evaluable |
|---|---|---|---|---|
| Calls | 2 | 1 | 202 | 5 |
| Puts | 2 | 1 | 198 | 9 |

Not-evaluable reasons: nothing traded near the ATM since the last read (8), contracts traded but OI did not move (6).

| Stock | Side | Buy pressure | Premium | Buying-side share of OI moved | Leading |
|---|---|---|---|---|---|
| BEL | calls | 0.78 | +3.9% | 93% | sellers closing |
| KAYNES | calls | 0.79 | +3.3% | 100% | new buying |
| DLF | puts | 0.75 | +3.7% | 100% | sellers closing |
| MARICO | puts | 0.75 | +6.0% | 100% | new buying |

The label is rare by construction (4 of 420 side-readings), which is what a four-leg requirement should produce. **Open question:** KAYNES was on that day's F&O ban list, where new positions may not be opened, yet its calls read "new buying" (OI up). Either the OI rise comes from the vendor's OI timing between two reads or the ban does not bind the way assumed; it is unexplained and is recorded here rather than filtered away.
