# ORB + High/Low + EMA (3-minute) — backtest report 2026-10-13-interim-index — INTERIM

Session S3 (backtest only). Rules: STRATEGY-S3 v1 (SHA-1 `34296bab57a6`, frozen before the run). Random baseline 1000 sims, seed 20261013. Trials 12. Paper research only — no order, no live config.

> **INTERIM:** INDEX ONLY (5 indices, underlying R) — stocks 39/110 and index options 97/4,718 files still fetching; full T163 report after the fetch

## 1. સાદી ભાષામાં

- **એક પણ variant PROMISING નથી.** PROMISING = PF ≥ 1.3, n ≥ 100, random ના 95% કરતાં સારું અને ≥ 70% test વર્ષમાં નફો — આ ચારેય એકસાથે કોઈ variant પૂરા કરતો નથી.
- Underlying માં સૌથી સારો: **ORB3-A Index** — PF 0.97 (n 8,170), random pct 100.0. PF 1 થી નીચે = ખર્ચ પછી નુકસાન.
- Walk-forward (underlying index, ફક્ત out-of-sample): PF 0.98, n 6,154 → NOT PROMISING ❌.
- Walk-forward (underlying stocks, ફક્ત out-of-sample): PF —, n 0 → — (n < 30).
- Random કરતાં સારું હોવું ≠ નફો: random entries એ જ ખર્ચ ભરે છે, એટલે random PF પણ 1 થી ઘણો નીચે છે.

## 2. મુખ્ય table — underlying (2017 / 2021 → 2026)

_UNDERLYING ONLY — R net of slippage (index 1 pt, stocks 2 ticks per side); charges.js not applied (options schedule)_

| Variant | Group | Years | n | Win % (range by year) | PF after costs | vs random pct (p95) | Max DD (R) | Avg R | Decision |
|---|---|---|---|---|---|---|---|---|---|
| ORB3-A | Index | 2017–2026 | 8,170 | 38.4 (35.2–40.8) | 0.97 | 100.0 (0.73) | 225.2 | -0.02 | NOT PROMISING ❌ |
| ORB3-B | Index | 2017–2026 | 5,300 | 39.8 (32.5–45.3) | 0.85 | 99.3 (0.75) | 356.4 | -0.06 | NOT PROMISING ❌ |
| ORB15-A | Index | 2017–2026 | 7,525 | 38.5 (33.0–40.0) | 0.96 | 98.7 (0.76) | 221.0 | -0.02 | NOT PROMISING ❌ |
| ORB15-B | Index | 2017–2026 | 5,110 | 39.8 (32.8–44.1) | 0.90 | 99.6 (0.78) | 259.6 | -0.04 | NOT PROMISING ❌ |
| ORB30-A | Index | 2017–2026 | 6,959 | 37.7 (32.1–40.4) | 0.94 | 99.4 (0.78) | 239.0 | -0.03 | NOT PROMISING ❌ |
| ORB30-B | Index | 2017–2026 | 4,877 | 37.1 (29.3–43.0) | 0.81 | 96.1 (0.79) | 417.2 | -0.08 | NOT PROMISING ❌ |

## 3. Walk-forward (train 3 વર્ષ → test 1 વર્ષ, ફક્ત OUT-OF-SAMPLE)

**Index** — out-of-sample કુલ: n 6,154, PF 0.98, random pct 99.3, 28.6 % test વર્ષ નફામાં, PBO 0.29 (7 વર્ષ) → **NOT PROMISING ❌**

| Test વર્ષ | પસંદ variant (3 train વર્ષ) | train PF (n) | test n | test PF | test win % | OOS ક્રમ |
|---|---|---|---|---|---|---|
| 2020 | ORB3-A | 0.72 (786) | 274 | 0.81 | 37.2 | 4 of 6 (1 = worst) |
| 2021 | ORB3-A | 0.75 (858) | 562 | 0.95 | 37.0 | 5 of 6 (1 = worst) |
| 2022 | ORB30-A | 0.87 (957) | 1,054 | 0.94 | 37.9 | 5 of 6 (1 = worst) |
| 2023 | ORB30-A | 0.94 (1,760) | 1,190 | 1.05 | 37.3 | 6 of 6 (1 = worst) |
| 2024 | ORB30-A | 1.00 (2,714) | 1,181 | 1.12 | 40.4 | 6 of 6 (1 = worst) |
| 2025 | ORB30-A | 1.04 (3,425) | 1,205 | 0.91 | 37.3 | 2 of 6 (1 = worst) |
| 2026 | ORB15-B | 1.07 (2,633) | 688 | 0.86 | 39.0 | 2 of 6 (1 = worst) |

**Stocks** — out-of-sample કુલ: n 0, PF —, random pct —, 0.0 % test વર્ષ નફામાં, PBO — (0 વર્ષ) → **— (n < 30)**

| Test વર્ષ | પસંદ variant (3 train વર્ષ) | train PF (n) | test n | test PF | test win % | OOS ક્રમ |
|---|---|---|---|---|---|---|
| 2020 | — | no variant with n ≥ 30 in the 3 train years | | | | |
| 2021 | — | no variant with n ≥ 30 in the 3 train years | | | | |
| 2022 | — | no variant with n ≥ 30 in the 3 train years | | | | |
| 2023 | — | no variant with n ≥ 30 in the 3 train years | | | | |
| 2024 | — | no variant with n ≥ 30 in the 3 train years | | | | |
| 2025 | — | no variant with n ≥ 30 in the 3 train years | | | | |
| 2026 | — | no variant with n ≥ 30 in the 3 train years | | | | |

## 4. વર્ષ પ્રમાણે

**Index** — PF after costs (n)

| Variant | 2017 | 2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|---|
| ORB3-A | 0.70 (202) | 0.71 (283) | 0.73 (301) | 0.81 (274) | 0.95 (562) | 0.93 (1241) | 1.00 (1420) | 0.93 (1414) | 1.15 (1394) | 1.02 (1079) |
| ORB3-B | 0.58 (144) | 0.74 (188) | 0.56 (194) | 0.74 (189) | 0.84 (367) | 0.70 (768) | 0.89 (952) | 0.90 (861) | 1.09 (934) | 0.86 (703) |
| ORB15-A | 0.60 (188) | 0.61 (268) | 0.79 (273) | 0.78 (257) | 0.94 (514) | 0.97 (1133) | 1.02 (1295) | 1.05 (1284) | 1.05 (1302) | 0.95 (1011) |
| ORB15-B | 0.54 (140) | 0.72 (198) | 0.69 (183) | 0.71 (185) | 0.77 (338) | 0.72 (745) | 1.02 (895) | 1.12 (799) | 1.09 (939) | 0.86 (688) |
| ORB30-A | 0.54 (178) | 0.57 (246) | 0.70 (251) | 0.83 (236) | 1.00 (470) | 0.94 (1054) | 1.05 (1190) | 1.12 (1181) | 0.91 (1205) | 0.93 (948) |
| ORB30-B | 0.37 (133) | 0.63 (196) | 0.65 (181) | 0.87 (167) | 0.67 (306) | 0.66 (735) | 0.94 (839) | 1.09 (767) | 0.84 (908) | 0.80 (645) |

## 5. Regime પ્રમાણે

Regime = આગલા દિવસની કિંમત (look-ahead નહીં). n < 30 → "—".

**Index — Trend (NIFTY vs daily EMA 200)** — PF (n), † = random p95 થી ઉપર

| Variant | BEAR | BULL |
|---|---|---|
| ORB3-A | 1.04† (1881) | 0.94† (6289) |
| ORB3-B | 0.84 (1224) | 0.86† (4076) |
| ORB15-A | 0.99† (1764) | 0.95† (5761) |
| ORB15-B | 0.90† (1215) | 0.90† (3895) |
| ORB30-A | 0.91† (1628) | 0.95† (5331) |
| ORB30-B | 0.77 (1142) | 0.82† (3735) |

**Index — Strength (daily ADX 14)** — PF (n), † = random p95 થી ઉપર

| Variant | MIXED | RANGE | TRENDING | UNKNOWN |
|---|---|---|---|---|
| ORB3-A | 0.96† (1911) | 0.94† (3349) | 1.00† (2883) | — (27) |
| ORB3-B | 0.83† (1231) | 0.85† (2175) | 0.87† (1877) | — (17) |
| ORB15-A | 0.96† (1746) | 0.93† (3091) | 1.00† (2664) | — (24) |
| ORB15-B | 0.87 (1179) | 0.86 (2116) | 0.97† (1799) | — (16) |
| ORB30-A | 0.94† (1624) | 0.94† (2842) | 0.95† (2471) | — (22) |
| ORB30-B | 0.80 (1135) | 0.80 (1992) | 0.83† (1735) | — (15) |

**Index — Volatility (India VIX)** — PF (n), † = random p95 થી ઉપર

| Variant | HIGH | LOW | NORMAL |
|---|---|---|---|
| ORB3-A | 1.01† (1030) | 0.97† (2677) | 0.95† (4463) |
| ORB3-B | 0.81 (667) | 0.89† (1796) | 0.84† (2837) |
| ORB15-A | 1.00† (952) | 0.96† (2470) | 0.96† (4103) |
| ORB15-B | 0.85 (639) | 0.96† (1774) | 0.88† (2697) |
| ORB30-A | 1.03† (887) | 0.97† (2291) | 0.91† (3781) |
| ORB30-B | 0.77 (601) | 0.86† (1663) | 0.79 (2613) |

**Index — Expiry era (bhavcopy)** — PF (n), † = random p95 થી ઉપર

| Variant | UNKNOWN | monthly-Mon | monthly-Thu | monthly-Tue | monthly-Wed | weekly-Fri | weekly-Mon | weekly-Thu | weekly-Tue | weekly-Wed |
|---|---|---|---|---|---|---|---|---|---|---|
| ORB3-A | 1.07 (1268) | 1.24† (123) | 1.01† (854) | 0.99† (935) | 0.76 (125) | — (24) | 0.73 (422) | 0.92† (2473) | 0.94† (1455) | 1.12 (491) |
| ORB3-B | 1.05 (819) | 1.13† (77) | 0.85† (564) | 0.94 (635) | 0.94 (91) | — (13) | 0.91† (265) | 0.73 (1585) | 0.83† (928) | 0.76 (323) |
| ORB15-A | 1.07† (1179) | 1.32† (111) | 0.89† (788) | 0.90 (882) | 0.86 (117) | —† (20) | 0.79† (373) | 0.94† (2287) | 0.97† (1320) | 1.11† (448) |
| ORB15-B | 1.07 (797) | 1.33† (77) | 0.88† (560) | 0.85 (612) | 0.70 (90) | — (12) | 1.19† (247) | 0.83† (1530) | 0.85† (887) | 0.89 (298) |
| ORB30-A | 1.01 (1094) | 1.06† (107) | 0.82† (731) | 0.90† (817) | 0.62 (108) | —† (19) | 0.92† (337) | 0.91† (2116) | 0.98† (1226) | 1.20† (404) |
| ORB30-B | 0.91 (760) | 1.16 (74) | 0.78† (551) | 0.81 (576) | 0.70 (84) | — (12) | 1.10† (223) | 0.75 (1478) | 0.79 (849) | 0.78 (270) |

**Index — Expiry day** — PF (n)

| Variant | true |
|---|---|
| ORB3-A | 0.88 (1143) |
| ORB3-B | 0.74 (739) |
| ORB15-A | 0.91 (1048) |
| ORB15-B | 0.87 (704) |
| ORB30-A | 0.89 (962) |
| ORB30-B | 0.75 (663) |

**Index — Budget day** — PF (n)

| Variant | true |
|---|---|
| ORB3-A | 0.88 (54) |
| ORB3-B | 0.90 (45) |
| ORB15-A | 0.70 (54) |
| ORB15-B | 0.88 (46) |
| ORB30-A | 1.07 (49) |
| ORB30-B | 0.81 (41) |

## 6. Statistics — ઘણા trial નો દોષ

- Trials: 12 underlying (6 variants × groups). Deflated Sharpe = trial ની સંખ્યા ગણીને "ખરો Sharpe 0 થી ઉપર" ની સંભાવના:

| Variant | Group | Sharpe/trade | SR0 (trials) | DSR |
|---|---|---|---|---|
| ORB3-A | Index | -0.01 | 0.01 (6) | 0.01 |
| ORB3-B | Index | -0.06 | 0.02 (6) | 0.00 |
| ORB15-A | Index | -0.02 | 0.01 (6) | 0.00 |
| ORB15-B | Index | -0.04 | 0.02 (6) | 0.00 |
| ORB30-A | Index | -0.02 | 0.02 (6) | 0.00 |
| ORB30-B | Index | -0.08 | 0.02 (6) | 0.00 |

- PBO (train-best variant test વર્ષમાં median થી નીચે): underlying index 0.29 · underlying stocks —.

## 7. ડેટા અને ખામી (પ્રામાણિક)

| Instrument | 1-min દિવસ | થી → સુધી | trades (બધા variants) |
|---|---|---|---|
| NIFTY | 2,367 | 2017-04-03 → 2026-10-12 | 12,596 |
| BANKNIFTY | 1,297 | 2021-08-04 → 2026-10-12 | 6,696 |
| FINNIFTY | 1,297 | 2021-08-04 → 2026-10-12 | 6,620 |
| MIDCPNIFTY | 1,169 | 2022-01-31 → 2026-10-12 | 6,112 |
| SENSEX | 1,171 | 2021-08-04 → 2026-10-12 | 5,917 |

- **Dhan index 1-min ક્યારથી (માપેલું 2026-10-13):** NIFTY 2017-04, BANKNIFTY / FINNIFTY / SENSEX 2021-06, MIDCPNIFTY 2021-12. એટલે 12 વર્ષ નહીં; index માટે ~5-9 વર્ષ.
- **Index VWAP:** expired index futures નો 1-min ડેટા Dhan પાસે નથી (0 bars, માપેલું) → નિયમ મુજબ VWAP શરત છોડી "VWAP n/a": index 7,165 દિવસ / 7,300; stocks 0 / 0.
- **Survivorship:** આજે Dhan id ન હોય તેવા stocks (merge / delist) fetch ન થઈ શક્યા: HDFC (7 વર્ષ), RELINFRA (1 વર્ષ), BHARATFIN (2 વર્ષ), RELCAPITAL (3 વર્ષ), JETAIRWAYS (3 વર્ષ), HDIL (1 વર્ષ), JPASSOCIAT (1 વર્ષ), DHFL (2 વર્ષ), RCOM (1 વર્ષ), MINDTREE (1 વર્ષ), PEL (2 વર્ષ), IDFC (1 વર્ષ).
- SL entry ની ખોટી બાજુએ (gap) → trade નહીં: 0. 15:15 bar ન હોય (stocks Aug-2026 થી 15:14 cut) → છેલ્લા bar ના close પર exit: 0. 3 મિનિટથી ઓછા bucket: 1,989. Daily ડેટા ન હોય તેવા દિવસ: 1.
- Underlying ખર્ચ = ફક્ત slippage (charges.js options નું schedule છે; index level પર લગાડવું ખોટું ગણાય). Options ખર્ચ = charges.js + 1% slippage દરેક બાજુ (rollingoption માં spread history નથી).

## 8. નિર્ણય અને આગળ શું

- કોઈ variant PROMISING નથી → S1 ને કંઈ મોકલવાનું નથી; live માં આ strategy ઉમેરવાની ભલામણ **નથી**.
- નિયમ બદલીને ફરી ચલાવવું = નવું version (v2) + નવો trial count; એ જ ડેટા પર ઘણા પ્રયત્ન કરવાથી નસીબદાર variant મળે (DSR / PBO ઉપર).
- Files: `reports/s3/orb-ema-2026-10-13-interim-index-trades-underlying.csv.gz`, `reports/s3/orb-ema-2026-10-13-interim-index-equity-underlying.svg`; raw results `data-s3/out/interim-index-2026-10-13/result.json`.
