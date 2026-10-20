# Five-year stock event / CALL OI-volume study

Owner request:20 October2026. Scope frozen before analysis results:2021-10-20 through2026-10-19. Owner explicitly requested separate agents and full details of stocks/dates, pre-event CALL OI/volume spikes, subsequent large moves, news/legal/fraud/management events and data mismatches.

This is a new Codex-owned study, independent of S3 frozen E-series/D1 studies and live order/strategy configuration.

## Required deliverables and completion evidence

| Requirement | Evidence required for completion |
|---|---|
| Five years of stock and option inputs | Session/year coverage census, authoritative source paths, historical stock membership, exact contract keys, units and explicit gaps |
| Spikes 2/3/5 before events | Reproducible per-event/per-lag rows with baseline dates, same expiry/strike CALL OI change and volume ratio |
| How many stocks / when | Distinct-stock counts, event counts, dates and all eligible/unevaluable denominators, downloadable CSV |
| Large moves | Exhaustive stock-day move census, event-first outcome table, underlying and exact-option returns separated |
| News and event details | Dated linked official/media evidence, publication/first-seen/occurrence distinction, known-before vs retrospective context |
| Court/fraud/changes | Allegation, regulator/court finding, interim/final/correction/appeal distinguished; company attribution verified |
| Data mismatches | Duplicate/conflict/price/OI/unit/rollover/corporate-action and missing-time audits with exclusions |
| Why the move / impact | Per-case timeline and measured association, alternative sector/market explanations and explicit unknowns; no unsupported causal claim |
| Validation | Fixture tests for lookahead/expiry/baseline/session errors; real coverage/result reconciliation and held-out summaries |
| Final detailed report | Simple Gujarati summary + readable per-case detail/source links + machine-readable data; unmeasured scores never presented as prediction probabilities |

The goal is NOT complete merely because a downloader runs, a few historical stories are found, fixtures pass or a partial result table exists.

## Prespecified v1 measurement

Interpret owner “2-3-5 પહેલાં” as **2,3,5 exchange trading sessions before the event**, not calendar days. Preserve each lag separately.

1. On each lag's completed session, compare a **CALL with identical symbol, expiry and strike** against its immediately previous exchange-session OI. Positive previous OI is required. Candidate spike:OI rises at least20%.
2. Volume spike:current contract volume at least2× the median of its prior20 exchange sessions, using at least10 valid prior observations. Baseline excludes the lag session and all later information. Nonpositive/unknown median or incompatible units is unevaluable.
3. A joint spike requires both conditions. OI alone does not establish buying, writing, insider knowledge or advance awareness. Price/IV/premium context is recorded separately.
4. Report event-session and subsequent+1/+3/+5 session underlying close returns and maximum observed highs/lows. Primary “large” threshold is absolute close return≥5%; sign retained. Intraday extrema are not executable trade profits.
5. Report same-exact-option-contract close returns only where the contract still exists and tradable observations are available; expired/missing/untraded returns remain missing. Do not splice rolling ATM strikes into a hypothetical continuous trade.
6. Keep two independent views: **event-first** (all sourced events, including no-spike/no-move cases) and **move-first** (all eligible stock-days with absolute daily close return≥5%, including those with no found news). Neither is a substitute for the other.
7. Fixed thresholds are not tuned after reading results. Descriptive full-range summaries are separate from discovery2021-10-20..2024-10-19 and held-out2024-10-20..2026-10-19 summaries. Deterministic same-stock/weekday control dates, separated from identified events, measure association; incomplete event coverage limits those controls.

## Time and provenance

- Scheduled event date, actual occurrence, official filing publication, media publication and our collector's first-seen time are separate. A historical article discovered now is not evidence that the bot knew it then.
- Before-open, intraday and after-close publications map to the appropriate response session. If time is unknown, preserve a timing-unknown group; do not silently assume before-open.
- Rumours/allegations are never relabelled as proven fraud. Court stages and later corrections can be separate linked events.
- “Data mismatch” means evidence-quality disagreement, not automatically company fraud.
- Same source copied across outlets is not independent confirmation.
- News temporally associated with a move is not sufficient proof it caused it.

## Known coverage constraints at study start

- Dhan1m backfill is current213-stock, monthly-nearest rolling ATM±3 and therefore survivorship-biased. It is supplementary; historical exact-contract daily data is required for the primary OI-volume study.
- Local `bt-data/bhav-stocks` and `bhav-equity` contain2,991 daily files through19-Oct2026, starting2014. The stock-option cache was filtered to two nearest expiries and ±10% moneyness. Missing rows cannot be interpreted as no activity.
- Full NSE raw F&O archives exist for part of the five-year range; prefer them and retain raw/cache overlap comparisons. No rewrite of S3 input files.
- Local stock-news/media ledgers cover only July–October2026, and saved filings mainly September–October2026. Earlier evidence must be sourced separately. A small seed ledger does not establish complete five-year news coverage.

## Work ownership / artifacts

All code is developed in `codex/stock-paper-news`; isolated live study artifacts are under main `outputs/stock-event-study/`.

- `event_data`: exact-contract daily input extraction, sessions, units, coverage and raw/cache mismatches.
- `event_backtest`: frozen lag/outcome/control engine, exhaustive move census and fixture tests.
- `event_news`: canonical event/source ledger, historical evidence retrieval, news coverage and attribution.
- Root Codex: integration, protocol, completeness audit, investigation queue and Gujarati report.

Keep `PROGRESS-CODEX.md` and a live study status file current. New source discovery may expand coverage; changes to statistical definitions require a new protocol version and must not overwrite v1 results.
