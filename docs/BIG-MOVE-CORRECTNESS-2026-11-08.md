# Big Move fact corrections — 8 November 2026

Scope: the derived `/api/big-move-watch` panel, not a change to EMA/SuperTrend
parameters, broker orders, S3 research or the frozen D1 protocol.

| Field | Corrected behavior | Remaining coverage |
|---|---|---|
| `volRatio` | Never substitutes option OI change for volume. | `null` + `NO_COMPARABLE_VOLUME_BASELINE`: the current move-watch row supplies no comparable volume baseline or unit. |
| `oiQuadrant` | Never combines spot direction with aggregate options OI to claim futures buildup. | `null` + `NO_SAME_CONTRACT_FUTURES_PRICE_OI`: no exact-expiry futures price/OI pair is supplied here. |
| `optionOiChgPct` | Preserves the existing ATM CE+PE aggregate under a separate name, including genuine zero. | Historical exact-contract/baseline identity remains `UNVERIFIED_CONTRACT_BASELINE_IDENTITY`; it is not buying/writing evidence. |
| `expiryWeek` | The next verified monthly expiry on/after the session must share the session's ISO week (Monday boundary, including year crossover). | Missing/ambiguous monthly classification is `null`, with source and master timestamp shown in `expiryWeekEvidence`. |

F28 follows `backtest-s3/d1-build.py` (query around line259): minimum monthly
expiry >= session, compared by ISO year-week. It uses the exact dates listed by
the Dhan master through `contract-name.js`; no weekday/holiday expiry is guessed.
One NSE futures expiry in a calendar month establishes the monthly date under
the frozen L2 rule (`backtest-s3/lake/build_l2.py`). Option-only dates cannot
promote themselves to monthly. Multiple/missing futures dates in a nearer month
leave that classification unknown rather than silently skipping to a later month.
Archived untyped expiry lists are not used as evidence of monthly kind.

The prior `basis: bhav <session>` label incorrectly implied that the current
bhavcopy had been read; the API now identifies the actual mixed evidence and its
partial coverage. `missing[]` carries Gujarati explanations. The desktop table
and mobile cards show `ડેટા મળ્યો નથી` for the missing volume/futures facts, and
display options ΔOI separately with an explicit aggregate/unverified-coverage
label. Existing All / UP / DOWN filters and table alignment are preserved.

The upstream `move-watch.js` aggregate now requires all four fields (CE OI,
PE OI and both deltas). Missing/blank/boolean/nonfinite values no longer count as
zero. Current and inferred previous-leg OI cannot be negative; a zero aggregate
baseline and an overflowing percentage remain unavailable. A complete measured
zero delta stays zero. This numerical check does not prove historical contract
identity or convert options OI into a futures quadrant.

Two caught-error branches also referenced undefined variables (`ivoi = ivoi` and
`ban = ban`), which could turn a missing input into a thrown error. These branches
now preserve the unavailable input instead.

Validation: `node test/big-move-facts.test.js` (70 offline assertions; VM endpoint
with fixture D1/master/board, unavailable board and unreadable ban-file paths,
including independent F26 evidence preserved), `node test/ui-big-move-watch.test.js` (55 assertions),
Node syntax checks and scoped `git diff --check`. Tests do not start the bot,
write production data, contact a broker or alter the frozen research.
`node test/move-watch.test.js` passes 86 assertions, including missing-vs-zero OI,
invalid baselines and the existing Ami detachment regressions.

Activation status belongs in `PROGRESS-CODEX.md`; passing these fixture tests is
not evidence of fresh live data or profitable signals.
