# L1 replay — 2026-10-13

Generated 2026-10-14T13:34:03.025Z by tools/l1-replay.js (read-only, no broker call).

**L1 replay 2026-10-13-lenient: gate C FAIL — 1826/2105 decisions identical (86.75%), crosses REST 2023 vs L1 2032, 211 stocks; L1 stays OFF**

| Measure | Value |
|---|---:|
| Stocks replayed | 211 (skipped 2) |
| Day minutes from WS (leg B) | 75884 |
| Covered minutes with no WS trade | 3051 (REST shows volume in 1) |
| Variant | lenient (no-trade minute → REST) |
| Uncovered minutes → REST | 0 |
| WS minutes whose close differs from REST (> 0.05) | 3747 of 75763 |
| Decisions (crosses + WAITs), union | 2105 |
| Identical | 1826 (86.75%) |
| Only in REST / only in L1 | 73 / 82 |

| TF | Decisions | Identical | % |
|---|---:|---:|---:|
| 3 min | 1141 | 952 | 83.44 |
| 5 min | 691 | 616 | 89.15 |
| 15 min | 273 | 258 | 94.51 |

## First differences (max 40)

| Stock | TF | Bar (UTC) | REST | L1 |
|---|---|---|---|---|
| 360ONE | 3 | 06:03 | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,oi,iv | — |
| 360ONE | 3 | 06:33 | CROSS UP BLOCKED null BLOCKED:crossGap,oi,iv | CROSS UP BLOCKED null BLOCKED:crossGap,adxFloor,oi,iv |
| 360ONE | 3 | 06:06 | — | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,chopCeiling,oi,iv |
| ABCAPITAL | 3 | 08:30 | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,adxFloor,oi,iv | — |
| ABCAPITAL | 3 | 08:27 | — | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,adxFloor,chopCeiling,oi,iv |
| ADANIENSOL | 3 | 07:48 | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,adxFloor,oi,iv | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,oi,iv |
| ADANIGREEN | 5 | 05:00 | CROSS UP BLOCKED null BLOCKED:crossGap,whipsaw,oi,iv | CROSS UP BLOCKED null BLOCKED:crossGap,whipsaw,adxFloor,oi,iv |
| ADANIGREEN | 5 | 05:05 | CROSS DOWN BLOCKED null BLOCKED:crossGap,slowSlope,trend15,whipsaw,oi,iv | CROSS DOWN BLOCKED null BLOCKED:crossGap,slowSlope,trend15,whipsaw,adxFloor,oi,iv |
| ADANIPOWER | 3 | 08:27 | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,adxFloor,chopCeiling,oi,iv | — |
| ADANIPOWER | 3 | 08:24 | — | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,adxFloor,chopCeiling,oi,iv |
| ALKEM | 3 | 07:30 | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,adxFloor,oi,iv | CROSS UP BLOCKED null BLOCKED:trend15,oi,iv |
| AMBER | 3 | 07:33 | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,oi,iv | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,adxFloor,oi,iv |
| AMBER | 5 | 04:00 | CROSS UP BLOCKED null BLOCKED:whipsaw,oi,iv | CROSS UP BLOCKED null BLOCKED:crossGap,whipsaw,oi,iv |
| ANGELONE | 5 | 06:50 | CROSS UP BLOCKED null BLOCKED:crossGap,oi,iv | — |
| ANGELONE | 5 | 06:45 | — | CROSS UP BLOCKED null BLOCKED:crossGap,oi,iv |
| APLAPOLLO | 3 | 04:36 | CROSS UP BLOCKED null BLOCKED:crossGap,oi,iv | — |
| APLAPOLLO | 3 | 04:45 | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,whipsaw,oi,iv | CROSS DOWN BLOCKED null BLOCKED:crossGap,slowSlope,trend15,whipsaw,oi,iv |
| APLAPOLLO | 3 | 08:18 | CROSS DOWN BLOCKED null BLOCKED:crossGap,slowSlope,trend15,whipsaw,adxFloor,chopCeiling,oi,iv | — |
| APLAPOLLO | 3 | 08:21 | CROSS UP BLOCKED null BLOCKED:crossGap,whipsaw,adxFloor,chopCeiling,oi,iv | — |
| APLAPOLLO | 3 | 08:24 | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,whipsaw,adxFloor,chopCeiling,oi,iv | — |
| APLAPOLLO | 3 | 08:42 | CROSS UP BLOCKED null BLOCKED:crossGap,whipsaw,adxFloor,chopCeiling,oi,iv | — |
| APLAPOLLO | 5 | 06:10 | CROSS UP BLOCKED null BLOCKED:trend15,adxFloor,oi,iv | CROSS UP BLOCKED null BLOCKED:trend15,oi,iv |
| APLAPOLLO | 3 | 04:33 | — | CROSS UP BLOCKED null BLOCKED:crossGap,oi,iv |
| APLAPOLLO | 3 | 08:27 | — | CROSS DOWN BLOCKED null BLOCKED:crossGap,slowSlope,trend15,whipsaw,adxFloor,chopCeiling,oi,iv |
| APLAPOLLO | 3 | 08:39 | — | CROSS UP BLOCKED null BLOCKED:crossGap,whipsaw,adxFloor,chopCeiling,oi,iv |
| APOLLOHOSP | 3 | 07:33 | CROSS UP BLOCKED null BLOCKED:trend15,adxFloor,oi,iv | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,adxFloor,oi,iv |
| ASTRAL | 3 | 04:09 | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,oi,iv | CROSS UP BLOCKED null BLOCKED:crossGap,oi,iv |
| ASTRAL | 3 | 07:15 | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,adxFloor,chopCeiling,oi,iv | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,adxFloor,oi,iv |
| ASTRAL | 5 | 05:10 | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,adxFloor,oi,iv | — |
| ASTRAL | 5 | 07:20 | CROSS UP BLOCKED null BLOCKED:trend15,adxFloor,oi,iv | CROSS UP BLOCKED null BLOCKED:trend15,oi,iv |
| ASTRAL | 15 | 05:45 | CROSS DOWN BLOCKED null BLOCKED:crossGap,adxFloor,chopCeiling,oi,iv | CROSS DOWN BLOCKED null BLOCKED:crossGap,adxFloor,oi,iv |
| ASTRAL | 5 | 05:05 | — | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,adxFloor,oi,iv |
| AUBANK | 3 | 06:27 | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,adxFloor,chopCeiling,oi,iv | — |
| AUBANK | 3 | 06:48 | CROSS UP BLOCKED null BLOCKED:crossGap,adxFloor,oi,iv | CROSS UP BLOCKED null BLOCKED:crossGap,whipsaw,adxFloor,oi,iv |
| AUBANK | 3 | 06:30 | — | CROSS DOWN BLOCKED null BLOCKED:crossGap,trend15,adxFloor,oi,iv |
| BAJAJHLDNG | 5 | 08:50 | CROSS DOWN BLOCKED null BLOCKED:crossGap,oi,iv | CROSS DOWN BLOCKED null BLOCKED:crossGap,slowSlope,oi,iv |
| BAJAJHLDNG | 5 | 09:05 | CROSS UP BLOCKED null BLOCKED:crossGap,trend15,whipsaw,oi,iv | — |
| BAJAJHLDNG | 5 | 09:00 | — | CROSS UP BLOCKED null BLOCKED:crossGap,slowSlope,trend15,whipsaw,oi,iv |
| BAJFINANCE | 15 | 04:00 | CROSS UP BLOCKED null BLOCKED:crossGap,oi,iv | CROSS UP BLOCKED null BLOCKED:crossGap,adxFloor,oi,iv |
| BANKBARODA | 5 | 07:10 | CROSS UP BLOCKED null BLOCKED:crossGap,oi,iv | — |

Limits: feed reconnects are not in the tick archive, so leg B treats every stock as covered from its first packet; ban / event / news / IV context are held identical (null / false) in both legs.
