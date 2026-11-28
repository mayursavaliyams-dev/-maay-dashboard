# E23 પરિણામ (આંશિક: R2, R4) — 26-11 19:0x IST, ઓફલાઇન, 0 Dhan
PREREG: reports/s3/E23-PREREG.md (ગેટ ફ્રીઝ). ડેટા: data-s3/e14/m1, BUILD પહેલો અડધો / DECIDE બીજો અડધો, E14 exit+cost.
| નિયમ | BUILD n / PF | DECIDE n / PF | random p95 | મહિના+ | ચુકાદો |
|---|---|---|---|---|---|
| R2 Camarilla | 22,893 / 0.92 | 27,000 / 0.90 | 0.896 | 29 % | NO EDGE |
| R4 Turtle Soup | 25,740 / 0.80 | 30,138 / 0.82 | 0.905 | 14 % | NO EDGE |
R1 (trap/choppy filter) અને R3 (VCP) હજી ચલાવ્યા નથી — આગલા રનમાં. Underlying only, survivorship, ATR = 14-દિવસ સરેરાશ રેન્જ (E14 ATR નહીં) — કોઈ ટ્યુનિંગ નહીં.

## R3 VCP daily (E23-R3-result.json, 2020-04..2026-11, raw bhav, 218 F&O list)
| R3 VCP | BUILD 165 / PF 1.03 | DECIDE 182 / PF 0.77 | random p95 1.55 / baseline 1.09 | મહિના+ 49 % | NO EDGE |
R1 (trap/choppy filter) હજી બાકી — one-side signal replay જોઈએ. R3 માં corporate-action adjustment નથી.

## R1 trap+choppy veto on ONE-SIDE / LATE ONE-SIDE signals (E23-R1-result.json, 2025-11-24..2026-11-23, 247 sessions)
Signals = E12-15 + E12-17 per-symbol first signal (reused from the E12b checkpoint, same pipeline/costs, 0 Dhan).
| Row | BUILD n / PF | DECIDE n / PF | random p95 | months+ | verdict |
|---|---|---|---|---|---|
| ALL | 3,600 / 0.93 | 3,646 / 1.20 | 0.97 | 71 % | NO EDGE (PF<1.3, BUILD<1.1) |
| KEPT (after veto) | 3,570 / 0.92 | 3,612 / 1.20 | 0.98 | 71 % | NO EDGE |
| VETOED (reference) | 30 / 3.19 | 34 / 1.08 | 1.83 | 33 % | n too small |
Veto fired on only 64 of 7,246 signals (TRAP 51, CHOPPY 13); 7,005 signals were NOT evaluable (rangeLen 20 x 3-min = 60 min of bars needed, most signals come before 10:30). The veto changes nothing: R1 = NO EDGE.
Whole E23: R1, R2, R3, R4 = NO EDGE. Underlying only, survivorship, no live change.
