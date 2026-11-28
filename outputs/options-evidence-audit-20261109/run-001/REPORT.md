# Offline stock-option evidence audit

Status: NO_CERTIFIED_OPTION_TRADES_NET_WIN_RATE_UNMEASURABLE

Frozen cohort: 12662 stock observations, 2026-11-02 through 2026-11-06. No active bot changes, provider calls or orders.

## Findings
- Certified option trades: 0. Net win rate, P&L and profit factor are unavailable, not zero.
- Archived chain snapshots: 13133; missing signal symbols: ANANDRATHI, COROMANDEL, CUB, DATAPATTNS, ENRIN, ICICILIFE, KARURVYSYA, NAVINFLUOR, SYRMA, UJJIVANSFB.
- Exact contract IDs/tick and confirmed provider/receipt times are not certified. Dated November lot evidence was tested separately.
- Entry-window diagnostic: 09:30 <= entry < 14:00 IST. Current-source comparison only.

## Quote proximity (not executable fills)
- SUPERTREND_EMA, 9m: 0/10629 nominal endpoint pairs within 5 seconds; 0 within 60 seconds; 0 complete minute-checkpoint paths.
- SUPERTREND_EMA, 18m: 0/10629 nominal endpoint pairs within 5 seconds; 0 within 60 seconds; 0 complete minute-checkpoint paths.
- ONE_SIDE_TRANSITION, 9m: 0/2033 nominal endpoint pairs within 5 seconds; 0 within 60 seconds; 0 complete minute-checkpoint paths.
- ONE_SIDE_TRANSITION, 18m: 0/2033 nominal endpoint pairs within 5 seconds; 0 within 60 seconds; 0 complete minute-checkpoint paths.

## Conservative cost feasibility
The audit does not calculate historical trade P&L from stale books. It reports only algebraic spread/fee hurdles on recorded one-lot books meeting the current capital/depth gates. Fees are scenarios, not fully verified date-effective bills. A low hurdle does not establish a valid trade.
- SUPERTREND_EMA: 6463 signal-weighted recorded books in the current entry window. Median spread-only hurdle 1.313%; legacy-default break-even bid-rise hurdle 1.816%; supplied-rate scenario 1.868%; double-charge stress 2.422%. These percentages use entry ask as denominator and include the spread already present.
- ONE_SIDE_TRANSITION: 1354 signal-weighted recorded books in the current entry window. Median spread-only hurdle 1.252%; legacy-default break-even bid-rise hurdle 1.739%; supplied-rate scenario 1.791%; double-charge stress 2.348%. These percentages use entry ask as denominator and include the spread already present.

The supplied-rate scenario uses STT 0.15% and exchange+IPFT 0.03553%, from parent-supplied NSE references, not independently verified here. Other rates are repository defaults. No added slippage is estimated; actual total frictions could be higher.

- https://www.nseindia.com/static/products-services/equity-derivatives-securities-transaction-tax
- https://nsearchives.nseindia.com/content/circulars/FA73061.pdf

## Required next evidence
1. Dated contract master proving exact identity, tick, expiry and lot for selected contracts.
2. Provider/receipt timestamps and sufficiently frequent executable bid/ask/depth, without backfilling unavailable observations.
3. Verified date-effective full broker/exchange charges, then an isolated fixed-protocol net replay.
4. Independent forward/out-of-sample evidence with expectancy and drawdown, not an optimized win-rate target.

## Reproduce
From the repository root:
node outputs/options-evidence-audit-20261109/audit.test.js
node outputs/options-evidence-audit-20261109/audit.js run-002
Use a fresh run name. Existing runs are never overwritten. Only the new audit folder is written. All listed input/protected-source hashes are checked before publication.

Full per-signal exclusions: signals.csv. Two fixed horizons per signal: horizons.csv. Descriptive hurdles: cost-scenarios.csv. Hashes and aggregate facts: report.json.
