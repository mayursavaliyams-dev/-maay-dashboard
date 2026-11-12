# Claude baseline versus DP545 INFO_ONLY: comparability assessment

**Status: NOT ESTIMABLE from the currently available matched evidence.** The signal-minus-baseline net-return difference, win-rate difference and day-clustered confidence interval are unknown, not zero. A bootstrap was not run on incompatible or invented trade outcomes.

## What Claude reported, not independently reproduced

The workbook section “Claude work log 2 – Baseline study on real NSE data” reports 25,334 option contract-days across 66 days, 4 August–6 November 2026, and 219 underlyings. At 2% modeled spread and a flat 0.4% round-trip cost assumption, it reports 37.2–38.5% net wins and mean net premium return −3.45% to −2.27%. Daily OHLC both-hit ambiguity is bounded by stop-first and target-first scenarios. Entry is the daily open; close is a proxy for 15:15. These are model-based daily-bar outcomes, not observed executable paper fills.

Source: https://docs.google.com/document/d/1C3KAgLyvSn_8w2CHfYZO10zDrM0S3MwtfchU4yo1P3s

The described `base_rate.py` and its trade-level/daily result rows were not found in the inspected project research/tools/outputs/bt-data locations, the Downloads top level, or the connected Drive search (which returned the workbook itself). This bounded search does not establish that the file is absent everywhere. The numerical baseline remains Claude-reported rather than reproduced here.

## Available signal evidence

The frozen DP545 replay covers 2–6 November: 10,629 SuperTrend/EMA INFO_ONLY observations, across 1,068 symbol-days. Of these, 7,894 have diagnostic entry times within the currently extracted paper-entry window. These are signals, not completed trades. The separate 2,033 one-side transitions must not be silently pooled with the SuperTrend/EMA family.

The signal CSV contains zero populated option net-P&L or net-win outcomes. The previously audited 69 candidates are not a completed trade ledger. Forty fail the default two-times-one-lot ask-depth check; every candidate still lacks full execution provenance. There are zero certified matching signal trades for this comparison.

The four-symbol option-minute cache inspected in Round 2 covers 6–19 October, not the November replay dates. The fresh eight-series sample was 6 October; its spillover check was 7 October. There is no date overlap between those checked option bars and the November signals. The local November bhavcopy files inspected contain NIFTY only, so they cannot substitute for F&O stock-option baseline records.

## Why a numerical subtraction would be misleading

1. **Date and universe mismatch:** a 66-day, 219-underlying aggregate cannot be subtracted from a five-day signal sample without reconstructing the same eligible dates, symbols, sides and weighting. Claude itself reports strong regime differences in early November.
2. **Look-ahead if used as a trading result:** choosing a contract-day because a signal appears later and buying that day's open uses future signal information. Such a filtered daily-open study could be labeled a retrospective association, but not executable signal performance.
3. **Unknown order within daily bars:** a day's high or low may precede the INFO_ONLY signal. Stop-first/target-first bounds do not repair using pre-entry extremes. Fixed-contract minute paths after the decision are needed.
4. **Different rule and fill models:** daily close is not the coded first eligible bid from 15:15; modeled spread and flat costs are not verified bid/ask, depth, lot-specific fees or risk gates. Both arms need one frozen model before comparison.
5. **Contract-selection gap:** the INFO_ONLY alert names an underlying and direction, not a demonstrated exact option contract automatically chosen by the manual engine. The research expiry/strike rule must be fixed before returns are examined.
6. **As-of liquidity:** if Claude's volume >=50 filter uses the completed day's volume, that filter was not known at the open. Its timing must be checked in the missing script and kept separate from an executable eligibility rule.

The claimed “signals must add +3.5% per trade” is not a portable threshold. Positive incremental performance and positive absolute net expectancy are different questions. The benchmark level must first be recalculated on the matched cohort and common model.

## Day-clustered bootstrap: what would be computed

First obtain the original baseline script and per-contract-day rows, and fixed-contract post-signal minute data for the same dated cohort. Freeze one signal family, exact option selection, entry latency, one-position-per-underlying behavior, exit rules, costs, missing-data treatment and the unit of comparison. A separate current-time signal-free control should be selected without looking at subsequent returns; a daily-open policy can be reported separately with its timing difference explicit.

For a predeclared matched comparison, keep all symbols, sides and control/signal rows for each trading day together. Resample whole days jointly with replacement. Within every replicate recompute both arms using the same fixed weighting, then subtract their net-return means and net-win proportions. Report percentage-point differences, percentile intervals, number of days, matching/exclusion counts and sensitivity to equal-day versus trade weighting. Do not bootstrap the two arms independently or reuse the aggregate baseline as a constant.

Only five replay days are currently available. Even after outcomes become measurable, a five-cluster interval would be exploratory and unstable, not strong evidence of superiority or an 80% win rate. More independent days and regimes are required.

## Work actually performed

Read Claude work log 2, checked the retained signal cohort and available option-date coverage, checked the local bhavcopy symbol scope, searched bounded locations for the cited script, and saved reproducible availability counts. No new provider requests, orders, bot/source/configuration changes or restart. No simulated return or confidence interval was fabricated.
