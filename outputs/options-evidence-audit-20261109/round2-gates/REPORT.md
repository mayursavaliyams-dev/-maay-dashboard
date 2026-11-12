# Round 2: bounded read-only gate, lot and paper-log findings

These are 69 historical candidate observations, not 69 completed paper trades. They were deduplicated from 112 diagnostic horizon pairs. This folder reuses the previously checked archived source witnesses, then recomputes quantities and spread from each distinct entry. It does not rescan the entire tick archive or issue provider requests.

## Q4: counts with honest denominators

Scenario: one lot, the inspected on-disk defaults, and a 2.5% relative-spread cap. Historical process overrides are not attested.

| Observable entry check | Pass | Fail | Unknown |
|---|---:|---:|---:|
| Positive, uncrossed bid/ask | 69 | 0 | 0 |
| Relative spread <= 2.5% | 69 | 0 | 0 |
| Ask quantity >= twice one lot | 29 | 40 | 0 |
| Mid premium >= Rs 1 | 69 | 0 | 0 |
| Three scalar filters combined | 29 | 40 | 0 |

The 40 quantity failures are 31 on 2 November and nine on 5 November. Counts are overlapping checks, not a partition of all possible rejection reasons. All 69 still lack verifiable depth-specific receive time and connection identity. Historical authoritative master/contract/tick identity, complete order sequence/shared risk state, historical overrides and exact as-of ATM-band context remain unverified. They must fail closed for certified research. They are not 69 observed stale quotes or 69 recorded risk rejections. A full historical engine rejection count cannot be measured from this evidence. Certified fills remain zero; no win-rate or P&L result is calculated.

Code evidence: stock-paper-engine.js 74–88; liquidity-gate.js 91–154; execution-config.js 73–89. The per-entry CSV preserves original source file and line for reproduction.

The one-position-per-underlying rule does exist in the shared paper risk path, and its current on-disk configuration is true: stock-paper-engine.js 153 -> paper-gate.js 133 -> risk-module.js 316. Its historical state and exact order sequence were not reconstructed, so no historical pass/fail count follows.

## Q5: dated lots and sizing, without account amounts

Research used the saved daily F&O eligibility snapshots, whose recorded NSE source is `fo_mktlots.csv`: https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv. All 69 observations match the dated snapshot's `NOV-26` lot. The two relevant receipts are 2 November 08:30:17.954 IST and 5 November 08:53:48.360 IST, before the selected entries. The collector chooses the first positive expiry-month column, so this is not a general proof of every farther-expiry lot.

The manual paper engine has a different exact-contract source: Dhan authoritative master `lot_size`, plus contract identity/expiry/strike/side/tick checks. The dated NSE eligibility lot does not replace this master check.

- Units = caller-supplied positive whole lots × authoritative contract lot.
- Effective premium cap = min(source-code hard cap, configured capital_per_trade).
- Intent check: caller maxAsk or limitPrice × units <= effective premium cap.
- Fill check: current qualifying ask × units <= effective premium cap, with the original price bound preserved.
- No automatic budget-to-lots or stop/account-risk-based sizing exists in this manual engine.

Code: fo-eligibility.js 64–84; stock-paper-market.js 40–43, 65–68; stock-paper-engine.js 62–65, 85–88, 159–167; public/js/stock-paper.js 247–257, 353.

## Q6: what is saved, and what is missing

The inspected manual engine persists local request-processing time, order creation/update times, successful fill intent `{price: ask, depthAt, at}`, position entry price/quantity/opened time, and exit `{exitPrice: bid, exitDepthAt, closedAt, exitReason}`. `requests[id].at` is overwritten on result commit; it is not separate HTTP ingress/send/receive timing.

It does not persist a complete quote/event per decision: separate request send and response receive times, both bid and ask together, both book quantities, connection identity, packet/source sequence, LTP and last-traded time, every successful/failed gate measurement, or an immutable event for every inspection/tick. The market adapter exposes some of these values in memory but is not a quote logger. It consumes cached WebSocket data, not a new REST request for each decision.

The default paper state file was absent in this inspection. Alternate runtime path and loaded process state were not inspected. Therefore these are code-schema findings, not an assertion that historical paper fill records exist for this cohort.

The separate held depth archive has `r`, normalized last-traded time `t`, and bid/ask level prices and quantities. It does not have depth-specific receipt/connection provenance. The general tick archive stores `r`, `t`, LTP and top bid/ask, but not book quantities. Last-traded time is not a depth update time; adding LTP/LTT alone does not solve that gap.

Code: stock-paper-engine.js 126–157, 167, 181; stock-paper-market.js 73–102; tick-archive.js 180–197; collect-depth-oi-iv.js 320–364.

## Reproduction and safety

Run `python audit.py`, then `node verify.js` from this folder or by absolute path. The verifier invokes only the inspected pure liquidity function, with explicit fixture configuration and unknown missing values. It does not create a paper engine or load authentication. Outputs are confined to this folder. The report records source hashes and explicit limitations. No bot source/config changes, order, restart or provider request was made by this Q4–Q6 audit.
