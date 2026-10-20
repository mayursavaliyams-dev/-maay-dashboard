# Stock-event local data extraction

**V1 calendar limitation discovered 20-Oct-2026:** the 1,238-session snapshot omitted the Saturday 01-Feb-2025 and Sunday 01-Feb-2026 Budget sessions. Its original calendar and study are preserved as diagnostic artifacts, not a fully validated five-year calendar. See `outputs/stock-event-study/calendar-v1-limitations.json` for official evidence and six held daily-index history crosschecks. V2 adds both sessions, all full-chain archives, and 33 pre-window warm-up sessions. V2 build/validation must complete before reporting corrected results.

`tools/stock-event-data.py` reads existing local sources without changing S3 data, provider jobs, budgets or bot configuration. No network requests.

```powershell
python tools/stock-event-data.py --root C:/Users/Admin/Downloads/Expiry-Friday-5x --out C:/Users/Admin/Downloads/Expiry-Friday-5x/outputs/stock-event-study
python -m unittest discover -s test -p test_stock_event_data.py
```

Default dates: 2021-10-20 through 2026-10-19 inclusive. Each completed day commits atomically; rerun resumes completed days. Output is isolated SQLite `event-data.sqlite`, plus `data-coverage.json`. Do not run two extractors against the same destination. Completed-day sources are not automatically re-imported if upstream data changes; use a new output directory for a new snapshot.

## Source priority and limitations

1. Local `data-s3/lake/raw/fo/**` official NSE ZIP archives: all historical OPTSTK CE/PE exact identities, including symbols absent from today's universe. `coverage=FULL_RAW_FO`.
2. `bt-data/bhav-stocks/stk-YYYYMMDD.csv.gz`: exact contracts but the original collector retained **only two nearest expiries and strikes within 10% of its reference underlying**. `coverage=FILTERED_NEAR2_BAND10`. This is not complete chain history. Full raw rows win overlapping values; disagreement records are written to `issues`.
3. `bt-data/bhav-equity/eq-YYYYMMDD.csv.gz`: actual cash prices available in the local filtered equity cache. Missing cash is not replaced with a stock future. Cache option `underlying_source=future` is retained as an explicit reference, never relabelled cash. Raw option rows may be enriched with that cached reference metadata; both input files are hashed in `sources`.

OI is underlying shares; option volume is contracts. `lot` remains null where unavailable. No automatic inferred lot conversion. Price INR; stock volume shares. Missing numeric values remain SQL NULL; genuine zero volume/OI remains zero. A zero-volume option close is not evidence of an executable trade. Inputs remain unadjusted: splits, bonuses, demergers and other corporate actions must be checked before drawing conclusions.

## Tables

- `options`: date,symbol,expiry,strike,option_type,open,high,low,close,settle,oi,change_oi,volume,lot,underlying,underlying_source,source_id,coverage. Exact primary key is date/symbol/expiry/strike/type; no rolling ATM stitching.
- `stocks`: date,symbol,open,high,low,close,prev_close,volume,source_id.
- `sources`: local path, SHA256, byte length, source kind.
- `sessions`: date,has_options,has_stocks,option_scope. **Observed union only**, not an exchange-verified holiday calendar. `data-coverage.json` lists absent weekdays without calling them confirmed missing trading sessions.
- `issues`: date,kind,identity,details; invalid records, same-source duplicates and cross-source numerical mismatches.
- `metadata`: units and analysis limitations.

The database is research evidence, not proof of an event's cause, insider trading, fraud, or an executable strategy. Two/three/five session lead windows must require continuous exact-contract observations and distinguish known-public event dates from hindsight dates. Calendar gaps and filtered chains reduce eligible sample coverage.

## 2026-10-20 validation and special sessions

`outputs/stock-event-study/raw-timestamp-audit.json` checks every OPTSTK row in all 678 available raw FO files (673 legacy + five UDiFF, through 2024-07-12) in the requested window: zero filename/row-date mismatches. The initial audit incorrectly assumed a trailing comma on 2023-02-13; it was corrected to read the TIMESTAMP column. The production extractor has always used named CSV columns, so that audit-parser defect did not affect option extraction.

`calendar.json` reconciles 1,238 observed exchange sessions against 70 absent weekdays. Every absent weekday is supported by downloaded official NSE annual holiday or amendment circulars, with URL and SHA256 provenance in `calendar-sources/sources.json`; unresolved weekday gaps are zero. This establishes the session sequence, not per-symbol completeness. Muhurat/holiday sessions and four special weekend sessions are identified separately for volume-comparability analysis.

The local equity/options filtered caches skipped four weekend sessions (2023-11-12, 2024-01-20, 2024-03-02, 2024-05-18). Raw FO archives include them. Four official cash ZIPs were downloaded into isolated `special-session-cash/`, all dates validated. `enrich-special-cash.py` waits for extraction completion then inserts actual EQ stock prices restricted to that day's exact OPTSTK universe. It updates source hashes, sessions, coverage and calendar; `special-session-cash/enrichment.json` proves completion. No index instruments are imported.

`index-after.py` creates `options_symbol_date` and `stocks_symbol_date` when extraction completes. Consumers must wait for extraction, both indexes and the special-session enrichment before the final study run. A file or plan is not proof that its corresponding process has completed.


## Verified extraction snapshot and reproducible auxiliary archive

The extraction and both companions exited successfully on 20-Oct-2026. Final snapshot: **41,640,286 exact CE/PE daily rows, 301 historical symbols, 244,829 cash rows, 1,238 sessions**. Every session has options and cash after the four-day enrichment (731 added cash rows, no missing symbols on those days). Raw/cache overlapping numeric comparisons and input identity checks produced zero issue records. This does not prove source data has no undiscovered errors. Full raw FO covers 678 dates through 12-Jul-2024; filtered cache covers 560 later dates. Both requested symbol/date indexes exist.

Auxiliary reproducibility artifact, stored beside the database:

- `stock-event-data-auxiliary-20261020.zip` (1,379,311 bytes), SHA256 `02e97cdc6a367c73312c015454452565b26c69a1b893391624b44343717c2d3d`.
- `auxiliary-manifest.json` hashes the six helper scripts, calendar, raw timestamp audit, eleven official holiday PDFs plus extracted text/provenance, and four official special-session cash ZIPs plus manifests.
- These are archived local study artifacts under the canonical main checkout's `outputs/stock-event-study/`, not S3 or bot files. Preserve the ZIP with the report/data snapshot. Scripts target the documented canonical root; review paths before moving to another machine.

Reproduction order, from the main checkout after extraction completes:

```powershell
python outputs/stock-event-study/fetch-calendar.py
python outputs/stock-event-study/build-calendar.py
python outputs/stock-event-study/audit-raw-timestamps.py
python outputs/stock-event-study/fetch-special-cash.py
python outputs/stock-event-study/index-after.py
python outputs/stock-event-study/enrich-special-cash.py
```

The two fetch scripts use public NSE archives, reuse existing cached bytes and make no Dhan calls. No key required. Missing official documents remain explicit in the calendar source manifest; date classification uses successfully retrieved supporting official circulars only. Rebuilding the calendar resets its initial cash-gap list; run enrichment afterward to restore the final coverage record. Do not confuse the archived snapshot with future source updates.

Final read-only SQLite verification: both indexes present; 1,238/1,238 sessions have cash and options; source count 3,150; PRAGMA quick_check returned ok. Five focused extraction tests passed.

### Full-chain v2 rebuild

The extractor now supports repeatable `--additional-raw-dir PATH`. Those raw archives take precedence over the base local raw directory; overridden source paths/hashes remain in the source ledger and `RAW_SOURCE_OVERRIDE` issues record that choice. The request identity includes additional directories. A different raw-input plan cannot resume an existing database, and additional raw inputs require a new directory when the older database has no request identity. Six extraction tests pass, including priority/provenance and immutable request checks.

After archive recovery reports COMPLETE, build an isolated version (never point this command at v1):

```powershell
python tools/stock-event-data.py --root C:/Users/Admin/Downloads/Expiry-Friday-5x --additional-raw-dir C:/Users/Admin/Downloads/Expiry-Friday-5x/outputs/stock-event-study/full-fo-recovery/archives --out C:/Users/Admin/Downloads/Expiry-Friday-5x/outputs/stock-event-study/v2-full
```

The v2 output still needs its own symbol/date indexes, four-session cash enrichment, copied verified calendar, coverage checks and backtest. The v1 auxiliary scripts use the canonical v1 path, so **do not run them unchanged for v2**; prepare version-specific copies with the v2 database/output path first. Source calendars and downloaded cash ZIPs may be reused read-only.

V2 execution uses `--from 2021-09-01` and two additional raw directories: `full-fo-recovery/archives` (560 dates) and `budget-fo-recovery/archives` (two newly recovered Budget sessions). The analysis window remains 20-Oct-2021 through 19-Oct-2026. `v2-full/input-manifest.json` binds all 1,273 full raw inputs to the corrected calendar. Version-specific helper scripts add all six missing cash sessions and publish separate `analysis_counts` after completion. The earlier example without warm-up is superseded by this execution plan.
