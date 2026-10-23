# Stock event association study — frozen v1

Owner requested five years of NSE F&O stock CALL OI/volume spikes 2, 3 and 5 trading sessions before major events, subsequent moves, and source-backed explanations. This offline tool does not run an S3 strategy, send orders, access a broker, change the live bot, or infer insider activity.

## Prespecified measurement

Study dates: 2021-10-20 through 2026-10-19 inclusive. No parameter fitting. Each event remains in the denominator, including events with missing price or option history. Exact expiry + strike + CE identity is mandatory; never concatenate rolling ATM contracts. On each lag date, CALL OI must rise at least 20% over the immediately previous exchange session and volume must be at least 2x the median of the preceding 20 exchange sessions, requiring at least 10 valid prior observations. Baseline excludes current/future observations. Zero prior OI or zero median volume is missing, not infinity or a negative example. Missing previous-session contract is missing, not the previous available observation. Conflicting duplicate daily contract rows are unusable.

OI shares and volume contracts are separately compared within their own units. OI cannot prove buying/writing, informed trading, fraud, or the cause of a subsequent movement. `NO_SPIKE` means no qualifying spike in the observed evaluable contracts, not proof about uncollected contracts. Raw FO and filtered nearest-two-expiry/±10% caches retain separate coverage labels.

## Event timing and outcomes

Event occurrence, publication, and local first-seen time remain distinct. Precise timezone-aware occurrences at/after 15:30 IST anchor on the next session. For explicitly public-announcement/order events with a precise publication timestamp, that timestamp supplies the announcement anchor, labelled PUBLICATION_AS_ANNOUNCEMENT; occurrence is not invented. Otherwise the event date maps to the first session on/after that date. Records marked joinEligible:false stay in the denominator as EVENT_JOIN_EXCLUDED with their reason; they do not receive lag/return/control joins. Unknown occurrence time is explicitly `UNKNOWN_TIME`; date-only events are retrospective and cannot establish pre-event knowledge. `available_at`, then `publishedAt`, determine whether a public event was known by signal-session 15:30. Publication date alone is conservatively available on the following date; same-day timing is unknown. Collection `firstSeenAt` is never a historical publication timestamp.

Underlying baseline is the close immediately before the reaction session. 0 means reaction-session close; +1/+3/+5 mean the first/third/fifth subsequent trading-session close. The primary large move is absolute close return >=5%; upside/downside are kept separate. Maximum high/minimum low over the same windows are descriptive, not executable trade profits. Missing intermediate price bars invalidate the corresponding outcome. Prices are raw/unadjusted: corporate actions require review before interpreting a large move as a market reaction.

For qualifying spike contracts, optional close-to-close option returns run from signal-session close to each reaction-window endpoint, same expiry/strike/CE only. Missing/no-trade quotes and dates beyond expiry produce null. These are not executable P&L: no fills, spread, costs, IV attribution or delivery assumptions are invented.

## Calendar, controls, and complete move investigation

A verified exchange-session JSON list can be supplied with `--calendar`. Without it, the extracted observed union is explicitly `OBSERVED_ONLY`. A weekday hole in relevant baselines/outcomes blocks inference; weekends alone are allowed. This intentionally treats an unverified holiday as a coverage gap instead of silently pretending it is a trading holiday. Calendar completeness is necessary for final five-year claims.

One deterministic observational control per event is sought in the same stock, same weekday, at least 30 sessions earlier, excluding ±5 sessions around known ledger events. Event-ledger incompleteness means a control is not proven news-free. Controls can repeat across events and are not independent randomized trials. Results do not constitute a predictive validation or causal estimate.

The move-first census scans every available stock-session independently of event selection for absolute raw daily return >=5%. It records counts/denominators, source IDs, provider previous-close mismatch, forward outcomes, and same-day ledger links. Each candidate also receives lag2/3/5 CALL tests, preserving spike contract details and evaluated/missing counts, reason counts and coverage. This move-first sample is outcome-conditioned, not an unbiased predictive validation. Every candidate is `RAW_MOVE_REVIEW_REQUIRED`, corporate actions `UNREVIEWED`; historical eligibility remains unverified. Missing source news is `UNKNOWN`, not “no news.” This queue must be researched before explaining causes. Seed-story coverage is never treated as the full historical event universe.

## Files and execution

`tools/stock-event-study.py` reads the data agent's SQLite database in read-only mode: `options`, `stocks`, `sessions`. Events are JSONL using `id,symbol,eventDate,eventAt,publishedAt,available_at,publicationDate,category,sourceUrl/sourceUrls`; the news agent also preserves snake_case aliases. Same eventGroupId is merged, or symbol/date/category conservatively groups duplicate stories, preserving all links and duplicate count. Distinct same-day same-category events need explicit distinct group IDs.

```powershell
python tools/stock-event-study.py --db C:/Users/Admin/Downloads/Expiry-Friday-5x/outputs/stock-event-study/event-data.sqlite --events C:/Users/Admin/Downloads/Expiry-Friday-5x/outputs/stock-event-study/events.jsonl --out C:/Users/Admin/Downloads/Expiry-Friday-5x/outputs/stock-event-study/study.json
python -m unittest discover -s test -p test_stock_event_study.py -v
```

JSON output contains every event, every lag, exact contract evidence/missing reasons, option and underlying outcomes, matched controls, per-lag event denominators and outcome counts split by SPIKE/NO_SPIKE/MISSING, plus exhaustive raw movement candidates. Historical F&O eligibility, full source/calendar coverage, and corporate-action audit remain explicit completion requirements, not properties assumed by this script.




## Frozen cohort and reaction-anchor conventions

`lagAnchor=REACTION_SESSION`: lag2/3/5 means that many exchange sessions before the mapped reaction session, including after-close publications that shift to the next session. Original eventDate, publication/occurrence basis, reactionSession and each signal date are retained; the lag is not silently relabelled as calendar days before an occurrence.

Discovery is 2021-10-20..2024-10-19; heldout is 2024-10-20..2026-10-19. Event membership follows original eventDate, and matched controls follow their parent event's cohort. Both have separate SPIKE/NO_SPIKE/MISSING denominators and outcome summaries, plus raw move counts; thresholds are unchanged and were not fitted. This split is descriptive, not a claim of completed predictive validation.

Census eventLinks map to reactionSession and preserve original date/timing; controls exclude ±5 reaction sessions. A reviewed calendar object can replace the raw JSON array when `unresolved_gaps=[]` and `verified_closed_dates` are present. Its `session_dates` includes special weekend trading sessions, and source evidence is copied to output. A missing stock quote on a special session remains missing and is never skipped from session counts.

## Corporate actions

Optional `--corporate-actions corporate-actions-reviewed.jsonl` supplies reviewed effective dates, priceNormalizationFactor and source URLs. Any known action inside a CALL's prior20-session-to-signal baseline invalidates its spike inference (`CORPORATE_ACTION_BASELINE_DISCONTINUITY`); an action between signal and forward option endpoint makes option return null. No split-adjusted OI, strike, lot or contract stitching is assumed.

Raw underlying returns remain visible. Known factors and evidence are attached separately. An adjusted close return is exposed only for explicitly `chainComplete:true` verified official factor chains; a partial list of verified splits stays `KNOWN_ACTION_INCOMPLETE_CHAIN`, adjusted return null. The ledger itself is labelled incomplete, so unlisted actions remain a data-quality risk. Census raw split-related moves stay in the review queue with their action flag, never silently disappear.

## Special-session comparability (before real-data run)

Frozen raw-session thresholds remain unchanged. Calendar `observed_holiday_sessions` marks Muhurat/other short-session observations. Each lag preserves current/baseline special dates and its raw SPIKE/NO_SPIKE/MISSING result, but `primaryComparable=false` if any current/prior20 session is special. Primary aggregates retain that event in the denominator under EXCLUDED_SPECIAL_SESSION; separate specialSessionSensitivity raw-status counts retain descriptive results. Thus a short-session baseline does not silently validate a comparable ordinary-session signal. Exact observation details and outcomes remain available for sensitivity review.

## Exploratory candidate extension

After the reviewed-seed run, `--reuse-census <primary-study.json> --compact-contracts --exploratory` computes separate candidate event/control results without rerunning the exhaustive census. Candidate stories conservatively group by symbol/date/category (distinct same-day stories may collapse); IDs, titles, source statuses and links remain. `studyClass=EXPLORATORY_UNREVIEWED_EVENT_CANDIDATES` forbids treating classifier attribution or listing metadata as a verified event outcome. Compact evidence preserves spike contracts and every evaluable/missing count/reason. Reused census links remain those of the original reviewed ledger, explicitly labelled, and are not silently rejoined to candidates.

Reviewed event-only reruns cheaply rejoin reused census links to the corrected reviewed reaction-session ledger; exploratory reruns keep original reviewed links. Output writes use a temporary file and atomic replace. Primary economic outcome summaries exclude known incomplete corporate-action chains (`excludedKnownAction`), while `rawMeasured`/`rawBigMove` retain raw descriptive counts. If a complete verified chain is supplied, adjusted return determines the economic move; unknown actions remain an explicit unresolved risk. Historical full runs, input snapshots, script snapshots and run manifests remain separate from revised outputs.

## Warm-up and calendar audit correction

Analysis remains 2021-10-20..2026-10-19. V2 inputs may begin 2021-09-01 so initial lag/20-session baselines have preceding observations. `inputSessionRange` and `analysisRange` are distinct. Pre-scope sessions can support baselines but never become counted events, move-census candidates or matched controls.

The first observed-union/weekday-closure calendar was subsequently found to omit official Budget weekend sessions 2025-02-01 and 2026-02-01. All v1 outputs are diagnostic only and have `calendarAudit.status=KNOWN_INCOMPLETE`; earlier per-row VERIFIED labels are withdrawn by this audit. Immutable raw output/script/input snapshots and manifests preserve what actually ran. The data agent owns the complete source-backed calendar-v1-limitations.json; this engine does not overwrite that audit. Corrected full-chain data, full special-session calendar and warm-up require a fresh full census before promoting revised results.

Explicit `available_at:null` means historical safe availability is unknown. It never falls back to an asserted older publishedAt/publicationDate. This was fixed and regression-tested before the completed exploratory run; the terminated attempt and its surviving Windows child termination are retained in attempt1 manifest.

## Historical F&O scope correction (V2)
Event denominators now require dated membership evidence on the reaction session: an exact daily option record (CE or PE), or a cash record from the extractor's daily FUTSTK/STF-filtered universe (special-session cash uses exact-date OPTSTK symbols). Ever having been in F&O, the current F&O list, and an unreviewed news symbol are insufficient. Missing cash alone does not exclude a day with option evidence. Unknown/excluded reaction anchors and dates lacking membership evidence are retained in `scopeExclusions`, outside event/cohort denominators; absence of evidence is not proof of ineligibility. `scopeEligibility` reconciles all input groups. Controls search only dated membership sessions and `unmatchedControls` records failures. The stock table must retain this extractor provenance; arbitrary all-equity cash tables are not valid membership inputs.

V1 all-symbol exploratory summaries are diagnostic only and must not be described as an F&O-only sample. V2 does not stitch renamed contracts or infer historical membership between observed dates. For corporate actions with an unknown factor (including demergers), `knownActionPriceFactor` is null; `knownPartialActionPriceFactor` is only the product of known factors, never a complete adjustment claim.

Signal contract audit includes previous OI session/value/source, current OI and volume, and the exact prior volume dates/values/source IDs used for the median. Compact mode retains this evidence on spike contracts; all-contract evaluation counts remain unchanged.

## Descriptive paired comparison (23 October 2026)
`tools/stock-event-pairs.py` joins each event to its pre-existing matched control by ID and symbol. Both sides must be evaluable and ordinary-session comparable at the same lag; a missing/special side removes the pair. It exports the complete 2x2 SPIKE/NO_SPIKE table, excluded pairs, percentage-point difference and repeated control-date usage. This is a descriptive audit, not a new signal definition or hypothesis test. Correlated event groups, repeated controls, multiple strikes and incomplete news coverage preclude interpreting the counts as independent trials, accuracy or causal evidence. Unknown release times in supplemental earnings remain unknown; next-session scenarios are separately labelled sensitivity, never invented timestamps.
