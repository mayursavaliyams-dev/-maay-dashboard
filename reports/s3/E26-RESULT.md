# E26 RESULT — index direction at 09:20 (first 5 min price / ATM CE-PE flow)

PREREG `reports/s3/E26-PREREG.md` (037439e6e). 1160 index-days usable, skipped {'noBars': 77}. Underlying 09:20 → 15:15, cost 0.02 %. Option = side ATM bought 09:20, exit bhav close (not gated).

| H | part | n | PF | win % | avg net % | random p95 | months+ | option median % | option mean % | verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| H1 | BUILD | 375 | 0.92 | 53.30 | -0.03 | — | — | -1.20 | 1573.50 | (BUILD, not gated) |
| H1 | DECIDE | 416 | 1.41 | 52.60 | 0.09 | 1.17 | 0.71 | -1.20 | 1180.50 | PROMISING |
| H2 | BUILD | 396 | 1.26 | 58.30 | 0.07 | — | — | 3.60 | 2435.80 | (BUILD, not gated) |
| H2 | DECIDE | 424 | 0.83 | 48.30 | -0.05 | 1.17 | 0.43 | -7.50 | 1992.20 | NO EDGE — PF<1.3, not>random p95, months<70% |
| H3 | BUILD | 198 | 1.10 | 59.10 | 0.03 | — | — | 4.80 | 1487.40 | (BUILD, not gated) |
| H3 | DECIDE | 216 | 1.15 | 52.30 | 0.03 | 1.24 | 0.57 | -2.00 | 1817.00 | NO EDGE — PF<1.3, not>random p95, months<70% |

Per index (DECIDE, PF): H1-DECIDE: {"BANKNIFTY": {"n": 97, "pf": 1.28}, "FINNIFTY": {"n": 65, "pf": 2.01}, "MIDCPNIFTY": {"n": 87, "pf": 1.32}, "NIFTY": {"n": 82, "pf": 1.13}, "SENSEX": {"n": 85, "pf": 1.62}}; H2-DECIDE: {"BANKNIFTY": {"n": 84, "pf": 0.72}, "FINNIFTY": {"n": 57, "pf": 1.17}, "MIDCPNIFTY": {"n": 67, "pf": 0.67}, "NIFTY": {"n": 107, "pf": 0.93}, "SENSEX": {"n": 109, "pf": 0.83}}; H3-DECIDE: {"BANKNIFTY": {"n": 49, "pf": 0.92}, "FINNIFTY": {"n": 26, "pf": 1.45}, "MIDCPNIFTY": {"n": 33, "pf": 1.14}, "NIFTY": {"n": 53, "pf": 1.19}, "SENSEX": {"n": 55, "pf": 1.22}}
## S3 નોંધ (verdict બદલ્યો નથી — PREREG મુજબ)
- H1 DECIDE gate પાસ (PF 1.41 > p95 1.17, n 416, months 71%) → **PROMISING**, પણ નબળો:
  - BUILD (જૂના 6 મહિના) માં એ જ નિયમ PF 0.92 — બંને અડધામાં સ્થિર નથી (PREREG gate માં BUILD શરત નહોતી; E24 જેવા gate માં આ FAIL થાત).
  - 5 index એક જ દિવસે સાથે ચાલે: 416 trade = ફક્ત 126 અલગ દિવસ; દિવસ-સ્તરે PF 1.30 (gate ની ધાર પર).
  - Avg net ફક્ત +0.09% / trade; months+ 71% (ધાર પર).
  - Option (side ATM, 09:20 → bhav બંધ): DECIDE median **−1.2%** — underlying નો નાનો ફાયદો option માં ખર્ચાઈ જાય. Mean 1,180% અર્થહીન: 14 trade માં entry ભાવ લગભગ 0 (expiry દિવસ) — data issue, median જ માનવો.
- H2 (option flow) અને H3: NO EDGE.
- આગળ: H1 ને નવા, અજાણ્યા સમય (forward, live INFO_ONLY) પર ઓછામાં ઓછા 3 મહિના ચકાસ્યા વગર live trade નહીં.
