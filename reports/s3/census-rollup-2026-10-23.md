# No-Repaint Alert Census — Rolling Rollup (2026-10-23)

0 Dhan calls. 0 network.

## 10-09 Alerts Engine (P1/P2)

| Metric | Value |
|---|---|
| Total alert rows (all priorities) | 1495 |
| P1 + P2 rows | 1290 |
| P1/P2 that reached 2X (from census) | 102 |
| 2X-reached rate (P1/P2) | 7.91% |

## Rolling Census (sampled-bar days only)

| Day | moves2x | recallEarly | medianLead | p25Lead | p75Lead | randomP95 | beatsRandom |
|---|---|---|---|---|---|---|---|
| 2026-10-09 | 102 | 0.3039 | 3.63m | 3.63m | 4.63m | 0.1275 | YES |
| 2026-10-12 | 149 | 0.2752 | 14.33m | 14.33m | 14.33m | 0.1879 | YES |
| 2026-10-13 | 196 | 0.3724 | 97.74m | 33.5m | 192.5m | 0.4184 | NO |
| 2026-10-14 | 163 | 0.0429 | 247.66m | 247.66m | 247.66m | 0.1104 | NO |
| 2026-10-15 | 380 | 0.3079 | 7.66m | 4.66m | 76.81m | 0.2000 | YES |
| 2026-10-16 | 238 | 0.2227 | 37.66m | 20.66m | 72.71m | 0.2143 | YES |
| 2026-10-19 | 348 | 0.1437 | 14.65m | 6.65m | 26.9m | 0.1351 | YES |
| 2026-10-21 | 1034 | 0.0184 | 14.72m | 7.56m | 36.24m | 0.0725 | NO |

## Aggregate

- Total 2X moves observed across sampled days: **5274**
- Days where recallEarly beat the random p95: **5** of 8
- Days where recallEarly was at or below random p95: **3**
- Mean recallEarly (non-zero days): **0.2109**

> No-repaint = the sign class does NOT change direction after the trade window ends. The alert fires ON the sign; if the sign is not no-repaint it does not count here.
> The medianLeadMin is the lead time of the FIRST sign that preceded the 2X move (0 = no sign before the move started).
> recallEarly < random p95 on most days → the sign-set is not reliably earlier than random entry at the same minute.
