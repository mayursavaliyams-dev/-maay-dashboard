# Round 4: direction, spread formula and bounded signal-date discovery

## Q11

All 10,629 frozen SuperTrend/EMA observations have a `direction` field. UP: **6,053**; DOWN: **4,576**; missing/other: **0**. `studySide` is CALL for every UP and PUT for every DOWN. The nested `snapshot.direction` agrees on every row. No future-return proxy is needed to define direction. These are replay decision records, not independently captured live receipt events.

## Existing spread formula relevant to Q12

`liquidity-gate.js` computes relative spread as `Number(((ask - bid) / ((ask + bid) / 2)).toFixed(5))` and accepts it at or below the configured maximum. `stock-paper-engine.js` supplies the smaller of `EXEC_MAX_REL_SPREAD` and finite `gates.max_spread_pct / 100`, falling back to the execution maximum if the latter is unavailable. This uses the midpoint denominator. A proposed threshold of 3% of ask is a different research rule, not code parity. Runtime overrides are not attested by this source inspection.

## Q15

The bounded search discovered matching-family observations dated **2, 3, 4, 5, 6 and 9 November 2026**. It is incorrect to say that records exist only on 2–6 November.

- Two weekly replay artifacts are byte-identical and cover 2–6 November. They are one frozen five-day cohort, not ten days.
- The current default SuperTrend/EMA inbox and daily per-symbol dedupe ledger contain 9 November events, including stock events. These are partial retained current-day evidence, not a reconstructed complete stock-only session. The general live scan can also include index observations.
- No matching family identifiers were found in 31 additional files: eight stock-moments JSONL files, 17 alerts-engine alert JSONL files, four stock-report JSON files, and the current signals and confirmed-signals JSON files.
- The inbox retention code may remove older rows. The per-symbol ledger resets on a new day. Neither establishes an earliest-ever signal date. The inbox `at` field is local send/storage timing, not raw exchange receipt time.

This search covered named default persistence paths and the specified report/log files. It did not search every repository archive or alternate runtime path. The earliest-ever date remains unknown. No complete 20-day or three-expiry signal cohort was established.

## Evidence and safety

`result.json` records the source inventory, snapshot hashes, exact counts and boundaries. `safe-live-identifiers.json` preserves only public-market event identifiers and timestamps needed to reproduce the date observation, without message bodies, credentials or account details. `inspect.py` is a read-only, offline reproduction script. No provider calls, auth, orders, configuration changes, bot changes or scheduling were performed.
