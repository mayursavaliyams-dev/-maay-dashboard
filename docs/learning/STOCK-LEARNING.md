# Stock-option and NIFTY context learning

Owner request, 15 October 2026: make the bot learn **both** F&O stock-option movement on 3-minute charts and each stock's contribution to NIFTY. This authorizes the new learning implementation; it does not resolve A21/E5 or enable trading.

## What is implemented

- `stock-option-learning.js`: pure evaluation of official, costed simulated stock-option outcomes joined to the frozen raw alert by day/id and contemporaneous F&O eligibility. Invalid/conflicting duplicates, index instruments, side-to-ATM substitutions and underlying-only outcomes do not become stock-option training data.
- Historical scorecard expiry described the intended contract, while its lookup could fall back to a different series. Those old rows are labelled `INTENDED_ONLY`, retained only as diagnostic evidence. `alert-scorecard.js` now preserves the actual selected series' expiry and simulated entry/exit timestamps for future scorecards. It does not repair historical results or change their PnL.
- `running-strikes.mount.js`: each new H5 EVENT/CONTROL stores an immutable `learning` object: full contract, actual evaluation time, completed candle boundary, explicit timeframe, whitelisted features and validated NIFTY context. H5 thresholds, controls, entry/exit rules and existing trading behavior remain unchanged. Old rows are not retroactively assigned features.
- `stock-learning-context.js` + `nifty-contribution.js`: use already held **FINAL** underlying 1-minute bars to measure a common three-minute close-to-close window. No broker calls or new subscriptions. Actual observed index movement is distinct from the approximate known-constituent subtotal.
- `stock-learning-store.js`: read-only evidence adapter. Official costed simulations and forward FINAL-close observations remain separate. Only completed sessions, valid three-minute records, same-day F&O eligibility and unbroken outcomes can enter the forward study. Missing prices and interrupted tracking are unmeasured, never losses. Repeated calls do not append or double-count.
- `tools/stock-learning.js`: offline local report/record builder; default `outputs/stock-learning`. It refuses runtime/config data directories. It does not update any trading model or live ledger.

No paid AI or model API is used. This is statistical evidence learning and deterministic index attribution, not LLM fine-tuning. No strategy is promoted automatically. The existing legacy mixed learning screen remains separate.

## Read-only integration

The existing `iv-oi-ema.mount.js` mount now registers:

| GET route | Result |
|---|---|
| `/api/iv-oi-ema/learning/stocks` | Stock diagnostic + strict three-minute + forward feature-group summaries; one-minute read cache |
| `/api/iv-oi-ema/learning/nifty` | Latest frozen slot context and dated partial weights; unavailable is null |

The existing `/api/iv-oi-ema/learning` response contract is preserved. No new `server.js` block, background job, API request, order endpoint or live config change is introduced.

## Source and temporal limits

The [NSE Indices factsheet](https://www.niftyindices.com/Factsheet/ind_nifty50.pdf), dated **30 September 2026**, was verified **15 October 2026**. Its top ten weights sum to **52.27%**. `nifty-weights-2026-09-30.json` records `weightsAsOf` separately from `weightsAvailableAt`; today's verified source is never inserted into earlier decision features.

Formula: `starting index × weight% × stock return% / 10000`, consistent with the [free-float index method](https://niftyindices.com/resources/tutorial/calculation-of-indices). Weights are old and rounded. Remaining constituents are unknown, not flat. Therefore full-index estimates/direction are null for this partial list. This is attribution, not a prediction or causal trading edge. The observed index movement comes separately from its own finalized bars.

Forward H5 entry remains the nominal candle close while actual evaluation occurs after close grace. These are descriptive path outcomes without executable fills/costs, never costed profits. Outcomes at/before the actual decision are rejected. Existing H5's control design is not upgraded or advertised as an unbiased random benchmark.

## Initial local run

From completed **9 and 12 October** official scorecards, strict joining retained **1,246** diagnostic observations (284 day-symbol clusters); simulated costed PF **0.5158**. All retained records lack persisted measured-expiry proof, and none meets the strict three-minute learning requirements. This is selected, overlapping alert data, not independent trades or portfolio profit. New validated forward observations are initially **0**; none is fabricated from the old logs.

The report is reproducible with `node tools/stock-learning.js`. Exact counts and exclusions are in `outputs/stock-learning/report.json`; features/outcomes are separated in `records.jsonl`. The Gujarati report is `LEARNING.md`. Loss-making diagnostic groups generate review suggestions only, with `applied:false`; changing a strategy still requires its evidence gates.

## Activation

The code is prepared and the offline report has run. A running Node process must load the new modules before prospective logging and the added GET routes are active. **No restart was performed during this work.** Market-hours restart restrictions in TEAM-PROTOCOL and the current operator approval state still apply. This document does not claim deployment or schedule a restart.

At approximately 14:40 IST, both new routes returned **404** from the current local server. **At approximately 14:54 IST the owner approved S1 restarting after market close**, explicitly acknowledging that other pending code also loads. A20 is now answered; permission must not be requested again. Restart and subsequent route verification are operational steps, not yet proved by this approval.

The existing `\EF5X\EF5X-S1-LOOP` task is present and enabled; its first hourly cadence after today's market close is **16:03 IST**. This is an existing run slot, not a newly created guaranteed restart. The last inspected Windows task result was `0x800710E0`; actual execution must be confirmed. No new scheduled task was created.

The contradictory generic "never start servers" instruction in `scripts/run-session.ps1` now has a narrow A20 exception for this pending S1 activation, only for runs starting at/after 15:30 IST on/after 15 October. Current approval, closed market, passing tests, one-hour spacing, existing launcher and post-restart health/learning-route checks remain required. S2/S3, pre-open and intraday restrictions are unchanged. Seven isolated WhatIf scenarios passed (33 assertions); existing auto-start-kit tests passed (134 checks). This prompt correction did not restart or schedule the bot.

## Verification

Seven new suites passed: contribution (54 assertions), finalized-bar context (25), official stock evaluator (27), scorecard provenance (5), capture (21), store/adapters (48), routes/CLI (9). Relevant existing running-strikes, scorecard, learning/UI and data-path guards also passed. No full-project test-suite pass is claimed. Final-code record output is byte-identical on rebuild; no append/double-counting. No runtime activation test was possible without restart; the read-only route handlers were verified in-process with synthetic dependencies.

E5/A21 is unchanged. No runtime data/config/order/risk changes, external messages, commit or push were performed for this task.
