# Q3: Bounded October Dhan/cache reproducibility audit

Run: 9 November 2026, 01:59:36.699–01:59:54.692 IST (8 November 20:29:36.699–20:29:54.692 UTC).

## Result

8 planned, attempted, sent and successful requests; all HTTP 200. No retries or failures. Frozen sample: October 6, ATM CALL and PUT, for ADANIENT, BAJAJ-AUTO, HDFCBANK and INFY. This is 8/784 daily selectors (1.02%), not a full October 6–19 refetch. Selection was frozen before any fetch: earliest common cached date, both ATM sides for all four symbols.

The response contained 6,158 raw market rows. The existing request uses fromDate=2026-10-06 and toDate=2026-10-07; Dhan also returned October 7 rows. The existing date-clipping rule retained 3,080 October 6 rows and excluded 3,078 October 7 rows from the PRIMARY denominator. All raw numerical market arrays remain saved locally; no response headers, credentials or arbitrary error text were saved. A separate post-hoc offline check compared those 3,078 spillover rows to October 7 cache rows: all matched, without further requests. This does not expand the prespecified primary sample.

Primary comparison: 3,080 common timestamps / 3,080 cached rows / 3,080 retained fresh rows. Missing fresh timestamps=0; extra fresh timestamps=0. Exact OHLC=3,080/3,080 (100%); OHLC absolute tolerance <= INR 0.01=3,080/3,080 (100%). The tolerance is a numerical QA threshold, not a verified contract tick size. All nine fields (OHLC, volume, OI, IV, spot, strike) match exactly on all 3,080 rows. Maximum absolute differences and null mismatches are zero. Arrays are aligned; timestamps are ordered, unique and minute-aligned; sampled OHLC and strike checks pass.

| Symbol | Requests | Raw rows | Oct6 retained | Primary exact match |
|---|---:|---:|---:|---:|
| ADANIENT | 2 | 1,540 | 770 | 100% |
| BAJAJ-AUTO | 2 | 1,538 | 770 | 100% |
| HDFCBANK | 2 | 1,540 | 770 | 100% |
| INFY | 2 | 1,540 | 770 | 100% |

## Identity and limitations

Underlying IDs are ADANIENT=25, BAJAJ-AUTO=16669, HDFCBANK=1333 and INFY=1594. They agree across cache, frozen backfill manifest and current local instrument map. Request identity: NSE_FNO, OPTSTK, MONTH expiryCode=1, interval=1, ATM, CALL/PUT. This is request/mapping consistency, not an independent response certification of underlying identity, exact expiry, option security ID, historical lot or fixed-contract continuity.

Every sampled side changes strike intraday. Per CALL or PUT stream: ADANIENT 2,850 (344 bars) / 2,900 (41); BAJAJ-AUTO 10,000 (384) / 10,100 (1); HDFCBANK 700 (15) / 710 (370); INFY 1,000 (296) / 1,020 (89). Each stream therefore cannot be treated as one fixed-strike option position.

Each sample spans 09:15–15:39 IST with 385 rows: zero internal gaps, but 10 rows after 15:29 per request (80 total). Those late rows remain explicitly flagged; their market-session interpretation was not established.

## Full cache inventory, offline only

844 files: 784 daily option files, 56 option aggregates and 4 stock files. The 56 aggregates duplicate the daily option arrays exactly (212,874 duplicated rows, zero field/timestamp disagreements) and are excluded from unique counts. There are 212,874 unique cached option rows, across 560 nonempty and 224 empty day/selector files. Empty days are October 10, 11, 17 and 18.

| Symbol | Unique option rows | Internal absent-minute slots | Absent regular-grid slots | Rows after15:29 |
|---|---:|---:|---:|---:|
| ADANIENT | 52,406 | 939 | 1,484 | 1,390 |
| BAJAJ-AUTO | 52,839 | 570 | 1,031 | 1,370 |
| HDFCBANK | 53,867 | 1 | 33 | 1,400 |
| INFY | 53,762 | 112 | 138 | 1,400 |
| Total | 212,874 | 1,622 | 2,686 | 5,560 |

Absent regular-grid slots are relative to a 375-minute 09:15–15:29 grid across 560 nonempty daily streams. They are not proof of missing trades or an independently certified historical calendar. Full cache coverage is not certified. No bars are filled or fabricated.

## Safety and verification

Existing phase4 gateway, shared quota and at least 2.5 seconds between starts were retained. Stored-auth hours-left guard fails closed; this process blocked every unexpected network path and only permitted the exact frozen chart POSTs to api.dhan.co. No new authentication, refresh/mint, account probes, feed/socket, order, source/config changes, restart, job alteration or existing-cache writes. The existing counter/ledger recorded 8 audit calls. Tool quota used changed 0 to 8; total shared counter changed 2,087 to 2,096, so one counter increment was concurrent and not attributed by this audit. All 844 cache files and 11 protected source/config/checkpoint files are byte-unchanged (855/855 SHA-256 checks).

Standalone offline fixture checks and a separate Python reconstruction passed; both independent raw-market checks and helper-ledger checks agree. This is limited same-vendor rolling-selector reproducibility, not independent ground truth, full G2 acceptance, completed-trade simulation, fixed-expiry certification or P&L. Historical contract/lot/calendar identity, fill/execution/slippage/cost assumptions, full intended coverage and rolling-boundary controls remain unresolved.

## Evidence hashes

audit: d96561cdd37059a3ad7bc5f14c8c4ef46948c7f5fc92c8f04bd43daee4ba2dde
plan: 5ae63b016cf0c3946ab5a73e92bdf79a7ce87462d14e3a14eb8cc9f1c197ff43
result: 548f8a8da9d37944ec427888242b2fa1ce6b8826bf5eba06b12fe48e86a1db05
independentVerification: 60a7ca478e2b3e7367328a357b19b945e9612ce84cd5baa8e9fa6712c5f4d436
helper: 3e535158b3eee39110aa0d34defab586e2ef2f2a40c20f29fc31099809a5d20f
normalizer: d567286a4735ad553195ce5e1a5ca9b0adb6de3b2fedee3f2819031b0e844b4a

Artifacts: plan.json, result.json, independent-verification.json, network-attempts.jsonl, audit.js, selftest.json and eight safe numerical response files in this directory. No further requests are scheduled.
