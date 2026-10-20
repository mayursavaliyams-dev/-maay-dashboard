# Full stock-option archive recovery

The owner's full five-year event study requires complete exact-contract chains. The initial research database contains full raw FO through 12-Jul-2024, but only two-nearest-expiry/10%-strike-band cached contracts later. `tools/stock-event-archive.py` recovers the missing 560 observed trading sessions, 15-Jul-2024 through 19-Oct-2026 inclusive, into isolated `outputs/stock-event-study/full-fo-recovery/`. It never opens or changes `event-data.sqlite`, S3 source files, bot settings, orders, credentials or API quotas.

```powershell
python tools/stock-event-archive.py --root C:/Users/Admin/Downloads/Expiry-Friday-5x --out C:/Users/Admin/Downloads/Expiry-Friday-5x/outputs/stock-event-study/full-fo-recovery --calendar C:/Users/Admin/Downloads/Expiry-Friday-5x/outputs/stock-event-study/calendar.json
python -m unittest discover -s test -p test_stock_event_archive.py
```

- Official public NSE UDiFF URL only: `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_YYYYMMDD_F_0000.csv.zip`.
- A date plan is frozen against the calendar session list. Existing local S3 full raw ZIPs are reused read-only before a request; filtered cache is never substituted.
- At most one request starts per second, a single active collector, 40-second HTTP timeout, no automatic retries. First HTTP, payload, CRC, schema, date, identity, duplicate or numeric error stops the collector and records the exact date/reason.
- All rows must have the requested TradDt; stock CE/PE exact identity and nonnegative numeric fields are verified. Zip CRC is checked by reading the entire CSV. SHA256, size, source URL and counts are written per archive.
- Successfully validated ZIPs are atomically installed. Resume revalidates saved files and preserves original provenance. `--max-downloads N` bounds a run. Creating a `STOP` file inside the recovery directory stops before the next task. Less than 20 GiB free disk stops with `WAIT_DISK_RESERVE`.
- `status.json` reports live PID/checkpoint, but process inspection or the execution handle must confirm liveness. `COMPLETE` means archive recovery, not completion of the wider backtest.

The first bounded live fetch on 20-Oct-2026 succeeded: 15-Jul-2024, 1,225,491 bytes, 28,238 stock-option rows, 181 historical symbols; CE 14,031 and PE 14,207. SHA256 `9388a8c6428344538272fc1e5f85a513f944b42cfb23c8c834fe03916073b68e`. Five focused tests pass. Full job completion must be checked from authoritative output, not this initial probe.

After recovery, build a **new version** of the event-study database with these full archives taking precedence. Reconcile source values and rerun the backtest and reports. Until that new version is verified, current study results remain labelled filtered coverage for later sessions. The official archive also contains index/futures rows; their presence in the downloaded source does not authorize index trading or importing them into the stock study.


## Recovery completion and corrected session inventory

The original 560-date collector completed successfully with no errors. A subsequent systematic crosscheck of all dated bars in six held daily-index histories exposed two weekend Budget sessions absent from the original daily caches: **01-Feb-2025 and 01-Feb-2026**. Official NSE sources confirm both (CMTR65729, FAOP72352). Their full FO and cash UDiFF ZIPs were recovered separately under `budget-fo-recovery/` and `v2-full/special-session-cash/`; original v1 inputs remain unchanged.

The corrected v2 plan now contains 1,273 input sessions: **33 warm-up sessions from 01-Sep-2021**, plus **1,240 analysis sessions from 20-Oct-2021 through 19-Oct-2026**. `v2-full/input-manifest.json` hashes exactly one full official FO ZIP for every input session, totaling 1,182,557,612 compressed bytes. Annual official holiday circulars plus special-session circulars and held market-session history reconciliation support the calendar. Audit limits are explicit in `calendar.json`; this is not a claim that every NSE circular was exhaustively crawled.

The v2 extractor was launched with both `--additional-raw-dir` locations and `--from 2021-09-01`. It writes a separate `v2-full/event-data.sqlite`. Six-session cash enrichment (the original four plus two Budgets), version-specific indexes and input/analysis coverage partition follow extraction. Their completion must be verified before the final corrected backtest. No v1 database is overwritten.
