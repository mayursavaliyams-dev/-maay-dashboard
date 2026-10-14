# WS vs official bars — 2026-10-13

Generated 2026-10-14T13:30:26.723Z by tools/ws-mismatch-report.js (read-only).

**WS vs official 2026-10-13: gate B FAIL — OPTION tf1 close-miss 16.97% real-miss 8.47% · STOCK tf5 close-miss 3.79% real-miss 0% (limit 0.5% each)**

## STOCK tf5

Mismatch rows 5762 · contracts 212 · denominator 15900 (212 symbols × 75 five-minute slots (09:15–15:30))

| Class | Rows | % of denominator |
|---|---:|---:|
| REAL_MISS | 0 | 0 |
| ZERO_VOL_FILL | 0 | 0 |
| WS_EXTRA | 0 | 0 |
| LATE_TICK | 0 | 0 |
| CLOSE | 602 | 3.79 |
| OPEN_ONLY | 3831 | 24.09 |
| HIGH_LOW | 1212 | 7.62 |
| VOLUME_ONLY | 117 | 0.74 |

## OPTION tf1

Mismatch rows 551873 · contracts 1766 · denominator 250612 (WS FINAL 1-min bars of the 1766 contracts with ≥ 1 logged row)

| Class | Rows | % of denominator |
|---|---:|---:|
| REAL_MISS | 21236 | 8.47 |
| ZERO_VOL_FILL | 351263 | 140.16 |
| WS_EXTRA | 0 | 0 |
| LATE_TICK | 27041 | 10.79 |
| CLOSE | 15498 | 6.18 |
| OPEN_ONLY | 18015 | 7.19 |
| HIGH_LOW | 109742 | 43.79 |
| VOLUME_ONLY | 9078 | 3.62 |

## OPTION tf5

Mismatch rows 103169 · contracts 1763 · denominator 87801 (WS FINAL 5-min slots of the 1763 contracts with ≥ 1 logged row)

| Class | Rows | % of denominator |
|---|---:|---:|
| REAL_MISS | 3330 | 3.79 |
| ZERO_VOL_FILL | 33064 | 37.66 |
| WS_EXTRA | 0 | 0 |
| LATE_TICK | 23422 | 26.68 |
| CLOSE | 2563 | 2.92 |
| OPEN_ONLY | 9935 | 11.32 |
| HIGH_LOW | 29868 | 34.02 |
| VOLUME_ONLY | 987 | 1.12 |

Classes: REAL_MISS = WS lost a minute that traded; ZERO_VOL_FILL = vendor minute with volume 0 (not a trade);
LATE_TICK = tick arrived after the seal; CLOSE = close differs; OPEN_ONLY / HIGH_LOW / VOLUME_ONLY = the close is equal.
