# 16:00 authorized read-only follow-up

Executed 9 November 2026, 16:05:01–16:05:29 IST. Twelve requests sent and twelve HTTP 200 responses; no retries. Q13 is the same five active-contract Q8 requests, not five extra calls. The other seven calls complete the separately authorized Q7 offset fetch.

## Q13 / Q8 counts

| Sample day | Contract (23 November expiry) | Sent / returned | Unique regular bars |
|---|---|---:|---:|
| 2026-11-02 | ADANIENT|2026-11-23|2600|ce | 1 / 1 | 374 |
| 2026-11-03 | BAJAJ-AUTO|2026-11-23|10400|ce | 1 / 1 | 374 |
| 2026-11-04 | HDFCBANK|2026-11-23|730|pe | 1 / 1 | 374 |
| 2026-11-05 | INFY|2026-11-23|1154|ce | 1 / 1 | 374 |
| 2026-11-06 | RELIANCE|2026-11-23|1310|ce | 1 / 1 | 374 |

Total: 1,870 bars. Each response has consecutive labels 09:16–15:29 IST, no duplicates or interior timestamp gaps. Each request used 09:15:00 to 15:30:00. Relative to the declared 375-label grid, 09:15 is absent. This is not proof of lost market data: request inclusivity and bar-start/end semantics remain unverified. No extra probe was sent.

## Fresh Q7 check

5,386 raw rows = 2,694 on 6 October + 2,692 on 7 October excluded by date. The 6 October rows comprise 2,624 regular-grid rows and 70 labels at 15:30–15:39. All 2,694 same-day rows match the held cache on timestamp and nine market fields exactly. No duplicate strike-minute keys.

| Strike | Minutes / 375 | Full 9m / 366 starts | Full 18m / 357 starts |
|---:|---:|---:|---:|
| 670 | 14 | 5 | 0 |
| 680 | 375 | 366 | 357 |
| 690 | 375 | 366 | 357 |
| 700 | 375 | 366 | 357 |
| 710 | 375 | 366 | 357 |
| 720 | 375 | 366 | 357 |
| 730 | 375 | 366 | 357 |
| 740 | 360 | 351 | 342 |

A 9-minute elapsed hold requires ten consecutive timestamp labels; 18 minutes requires nineteen, including both endpoints. Pooled all-grid coverage is 2,552/2,928 = 87.1585% and 2,484/2,856 = 86.9748%. Conditioning on entry already present changes denominators to 2,561 and 2,498, giving 99.6486% and 99.4396%. These reproduce the held-cache diagnostic; no blanket G2, exact-expiry or executable-fill certification follows.

## Q9 remains unchanged

10,629 raw signals, 217 unique symbols, 7,894 decisions before 14:00 IST and 2,735 at/after. Raw option-contract count is undefined because the signals do not contain strike/expiry/option ID. The separate 2,150 inferred tuples remain diagnostic candidates.

## Provenance and scope

Frozen request payloads were unchanged. The updated current master still mapped all five requested IDs to the approved tuple and lot. This does not certify historical as-of identity. All 844 cache files within the previously protected four-stock scope and the gateway/auth/rate/budget sources remained unchanged during execution. server.js and backfill status changed concurrently; this task wrote neither, and full repository immutability is not claimed.

No orders, bot/settings changes, credential refresh/mint, extra provider calls, guard changes or P&L calculations. Normal shared API-counter/ledger recording was retained. Reproduce this offline verification with verify-independent.py.
