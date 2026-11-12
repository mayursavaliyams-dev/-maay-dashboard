# Held tick and dated-identity follow-up

This supplements the chain-snapshot audit. It does not invalidate the earlier finding that chain snapshots alone cannot support option fills. No active bot, configuration, schedule, orders or provider calls were changed.

## Actual scope and result
- Scanned all 41 held depth-NSE_FNO gzip files for November 2–6: 886,915,837 compressed bytes and 18,934,289 newline-terminated records, using the original frozen contract choices.
- 38 streams reached a valid gzip end. Three were truncated and their candidate prefixes were quarantined, never repaired or admitted: November 2 14:00, November 4 15:00 and November 5 14:00.
- Independently rebuilt the dated Dhan-ID candidates from original subscription-plan rows. These record dry-plan intent, and their emitted arrays truncate at 400 rows. They do not prove actual subscription or complete identity coverage.
- Of 12,662 frozen observations, 590 have no original logical contract tuple; 11,808 lack an unconflicted local ID observed by the decision time; 264 have a candidate ID (227 ST/EMA, 37 one-side).
- Only 608 observations' exact tuples occur anywhere in those day's plan logs. Of these, 344 are first recorded too late for their decision. 11,464 tuples are absent from the truncated logs; this does not prove those contracts were unavailable.
- Three entry/9-minute pairs and three entry/18-minute pairs have intact-source books received within five seconds of each endpoint, with displayed best-level quantity covering the dated lot. These six horizon pairs represent FOUR distinct ST/EMA signals, not six trades.
- All four are November 2 entries at 14:58, 15:04, 15:07 and 15:13 IST: AXISBANK, BAJFINANCE, ADANIENT and BAJAJ-AUTO. All are after the actual Stock Paper 14:00 entry cutoff. No eligible paper-entry pair was recovered.
- Two 9-minute observations have all minute checkpoints covered. No 18-minute observation has all checkpoints covered. These are sampling diagnostics, not tick-perfect stop paths.
- Certified trades remain zero. Net P&L and win rate remain unavailable, not zero.

## Identity evidence and limits
- Six November 4 COALINDIA IDs conflict with the same-day normalized Upstox identities and are quarantined. None entered the qualified subset.
- The dated normalized Upstox maps contain selected tuples for 2,526 observations on November 2, 2,509 on November 4 and 2,516 on November 5. No same-day files were found for November 3 or 6.
- Their file modification times precede the decisions for 2,526 / 102 / 973 matching observations respectively. File modification time is not an authoritative receipt/effective timestamp, and numeric Upstox/Dhan namespaces are not proven equivalent by coincidence alone. These counts are potential coverage, not certified joins.
- The current Dhan master has a November 6 15:45 IST modification time, after all target sessions. It was not back-projected into earlier sessions.
- Dated official November lot evidence exists in the prior audit. Missing dated ID/tick certification must not be described as no lot evidence.

## Why receipt stamps are not enough
The depth archive has receive r, normalized last-trade t, ID and five book levels. Unlike sparse chain snapshots, it therefore contains real receipt-axis evidence and quantities. However:
- collect-depth-oi-iv.js records q.at, not depthAt, packet type or connection ID.
- dhan-tick-feed.js retains per-instrument quote state across packet types. Non-FULL price packets can update q.at without updating depthAt. The collector can therefore retain a book alongside a newer packet timestamp; the saved fields cannot establish whether a particular archived row did so.
- t is normalized last-trade time, not provider book time; the raw original timestamp is not retained. No second timezone correction was made.
- The collector keeps the final changed book in each one-second bucket and skips unchanged books. It is not an all-packet or exchange-order-book reconstruction.
- None of this demonstrates actual fills, queue position, market impact, full-session continuity, dated tick/adjustment correctness or the complete fee schedule.

## Verification
26,044 assertions passed: synthetic timing/book/truncation boundaries, independent exact source-line checks for all six endpoint-pair witnesses and all 264 mapped signal identities, plus all 66 input/source hashes. This is NOT a second independent scan of every rejected depth row. Full source-file integrity was evaluated during the main scan. No production regression tests were run.

## Reproducible files
- protocol.json: frozen evidence rules, not a new trading strategy.
- audit-held.py: standalone scanner, built-ins only, no application imports.
- verify-held.py: independent source-witness checks plus synthetic tests.
- run-001/report.json: source hashes, inventory, exclusions and counts.
- run-001/signals.csv and horizons.csv: every original observation.
- run-001/mapping-evidence.json: dated local identity provenance.
- run-001/paired-witnesses.json: precise source files and line numbers.
- run-001/additional-inventory.json: alternative master coverage and its limits.

From the repository root, rerun into a new output folder:
python outputs/options-evidence-audit-20261109/alternative-evidence/audit-held.py run-002
The script refuses overwrite. Original input archives are not included in this bundle.

## Next safe independent work
1. Locate original historical contract-master receipts and establish Dhan security-ID versus Upstox exchange-token semantics, with effective times, rather than automatically promoting normalized maps.
2. If that evidence is sufficient, run a separately labelled coverage audit for the normalized-master-only candidates. This has NOT yet been run and may improve potential coverage, especially November 2.
3. Audit depth packet provenance/connection semantics on retained raw evidence if available. If the missing fields were never retained, historical execution freshness cannot be manufactured.
4. Design an isolated prospective evidence-capture specification, preserving existing caps and the live bot. Any runtime change or new provider activity requires a separate scoped decision.

The immediate bottleneck is reliable point-in-time contract and quote evidence, not a shortage of indicators.
