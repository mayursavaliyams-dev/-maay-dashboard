# D1 — મોટી ચાલ પહેલાં શું દેખાય છે? (DISCOVERY 2012–2019, ફ્રીઝ)

**સ્થિતિ:** DISCOVERY પૂરું અને ફ્રીઝ (2026-10-21 09:21 IST). Confirmation 2020-01-01 → 2026-10-14 હજી **ગણ્યું નથી**
(R10: આ ફાઇલ + `data-s3/d1/discovery-cells.json` commit થયા પછી જ). એટલે નીચે "Lift confirm" અને "Use" ખાલી છે —
આ discovery નો આંકડો **ફિલ્ટર નથી, signal નથી**.

| વિગત | મૂલ્ય |
|---|---|
| Protocol | `STRATEGY-S3-D1.md` v1 + addendum A1, SHA-1 `f2bcc3b2497f24c8c7f3fc92192c274b18f387e0` |
| Table | `data-s3/d1/stock_days-discovery.parquet` (local, 36 MB), SHA-1 `c31d397f3db9…` (પૂરું `discovery-cells.json` માં) |
| Window | 2012-01-01 → 2019-12-31, ફક્ત NSE F&O stocks (એ દિવસે F&O માં હોય તે), 312 stocks |
| Stock-days | 342,197 (બહાર: `no_prev` 326, `unexplained_25` 96) |
| Cells | 972 tested (n ≥ 300, bucket ≠ NULL) · BH-FDR q 0.05 → 599 significant · confirm list 10 |
| Trials ledger | +972 (`D1 discovery`, `d1-discovery-2026-10-21`) |

## 1. Base rate (કેટલી વાર બને છે — discovery)

| Label | અર્થ | Base rate p0 |
|---|---|---|
| BIG | ±2 ATR બંધ, અથવા 2.5 ATR range + છેડે બંધ | 1.43 % |
| BIG_UP / BIG_DOWN | ઉપર / નીચે | 0.86 % / 0.57 % |
| GAP3 | ખૂલતાં ±3 % gap | 1.44 % |
| GAP3_UP / GAP3_DOWN | ઉપર / નીચે | 0.71 % / 0.74 % |
| OPT2X | ATM CE કે PE નો દિવસનો high ≥ 2 × ગઈકાલનો close | 9.73 % |
| OPT2X_CE / OPT2X_PE | CALL / PUT | 5.10 % / 5.38 % |

## 2. Confirm list (ફ્રીઝ — આ 10 જ cell 2020–2026 પર ચકાસાશે)

Rule (§4): BH-significant, lift > 1, discovery lift CI ના નીચલા છેડાથી ક્રમ, એક feature ના ≤ 2 cell, ≤ 10 cell.

| # | Feature | Bucket | Label | n | Base rate | Rate | Lift discovery | Lift CI 95 % | Direction | Lift confirm | Use |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | F26 results_near | yes | BIG_DOWN | 23,836 | 0.57 % | 1.88 % | 3.28 | 2.99–3.59 | − | બાકી | બાકી |
| 2 | F26 results_near | yes | BIG | 23,836 | 1.43 % | 4.17 % | 2.91 | 2.74–3.10 | ± | બાકી | બાકી |
| 3 | F28 expiry_week | yes | OPT2X_PE | 49,563 | 5.38 % | 14.17 % | 2.64 | 2.58–2.69 | − | બાકી | બાકી |
| 4 | F28 expiry_week | yes | OPT2X | 54,300 | 9.73 % | 24.80 % | 2.55 | 2.51–2.59 | ± | બાકી | બાકી |
| 5 | F11 straddle_pct | Q5 (> 7.82 %) | GAP3_UP | 53,753 | 0.71 % | 1.75 % | 2.48 | 2.32–2.64 | + | બાકી | બાકી |
| 6 | F27 in_ban | yes | GAP3 | 5,300 | 1.44 % | 3.75 % | 2.60 | 2.27–2.98 | ± | બાકી | બાકી |
| 7 | F11 straddle_pct | Q5 (> 7.82 %) | GAP3 | 53,753 | 1.44 % | 3.42 % | 2.37 | 2.27–2.48 | ± | બાકી | બાકી |
| 8 | F27 in_ban | yes | GAP3_DOWN | 5,300 | 0.74 % | 1.98 % | 2.69 | 2.23–3.25 | − | બાકી | બાકી |
| 9 | F17 gap_count20 | 2+ | GAP3_UP | 55,474 | 0.71 % | 1.64 % | 2.32 | 2.18–2.48 | + | બાકી | બાકી |
| 10 | F23 vix_level | > 20 | GAP3_UP | 56,409 | 0.71 % | 1.55 % | 2.19 | 2.05–2.34 | + | બાકી | બાકી |

## 3. Quintile edges (ફ્રીઝ — confirmation માં એ જ વપરાશે)

Q1 ≤ e1 < Q2 ≤ e2 < Q3 ≤ e3 < Q4 ≤ e4 < Q5 (R9).

| Feature | e1 | e2 | e3 | e4 |
|---|---|---|---|---|
| F1 vol_ratio | 0.562 | 0.7455 | 0.9595 | 1.330 |
| F2 deliv_pct | 22.28 | 32.64 | 43.45 | 56.27 |
| F3 deliv_chg | −8.384 | −2.907 | 1.876 | 8.154 |
| F4 turnover_ratio | 0.5589 | 0.7423 | 0.9569 | 1.3323 |
| F5 fut_oi_chg_pct | −0.0245 | −0.0040 | 0.0102 | 0.0341 |
| F7 pcr_oi | 0.3203 | 0.4290 | 0.5412 | 0.7137 |
| F8 pcr_oi_chg | −0.0379 | −0.0091 | 0.0049 | 0.0351 |
| F9 ce_wall_dist | 0.7381 | 1.2782 | 1.8916 | 2.7949 |
| F10 pe_wall_dist | 0.5953 | 1.0732 | 1.6153 | 2.4150 |
| F11 straddle_pct | 3.1834 | 4.6956 | 6.0713 | 7.8238 |
| F15 atr_contraction | 0.8066 | 0.9195 | 1.0290 | 1.1777 |
| F16 bb_width_pctile | 0.1833 | 0.4000 | 0.6083 | 0.8167 |
| F18 dist_52w_high | −0.3405 | −0.2191 | −0.1333 | −0.0659 |
| F19 dist_52w_low | 0.1248 | 0.2385 | 0.3842 | 0.6198 |
| F24 vix_chg | −0.0326 | −0.0108 | 0.0076 | 0.0324 |
| F25 nifty_ret | −0.0059 | −0.0010 | 0.0023 | 0.0069 |

## 4. સાદી ભાષામાં શું દેખાયું (discovery જ — હજી સાબિત નથી)

- **Results ની આસપાસ (±3 દિવસ)** મોટી ચાલ લગભગ 3 ગણી વાર — ખાસ કરીને નીચે. આ જૂનું માપ (board-meeting calendar, ફક્ત એ દિવસ) સાથે મેળ ખાય છે.
- **Expiry અઠવાડિયામાં** ATM option નો 2× લગભગ 2.5 ગણી વાર. આ મોટે ભાગે **યાંત્રિક** છે: expiry નજીક premium સસ્તું, એટલે નાની ચાલમાં પણ 2× થાય — stock ની દિશા વિશે કંઈ કહેતું નથી.
- **મોંઘો straddle (implied move > 7.8 %)**, **ban list**, **છેલ્લા 20 દિવસમાં 2+ gap**, **VIX > 20** → 3 % gap 2–2.6 ગણી વાર. બજાર પોતે જ મોટી ચાલની અપેક્ષા રાખે છે ત્યાં gap વધુ.
- 972 માંથી 599 cell "significant" છે કારણ કે n બહુ મોટું (3 લાખ+ stock-days) — significant એટલે ઉપયોગી નહીં; ઉપયોગ confirmation (2020–2026, date-cluster bootstrap) પછી જ નક્કી થશે.

## 5. મર્યાદા / readings (Measured)

- OPT2X = daily bhavcopy નો દિવસનો high: પાતળા strike નો એક જ ઊંચો સોદો પણ "2×" ગણાય (rule મુજબ; તેને hit તરીકે જ રાખ્યો, બદલ્યો નથી).
- OPT2X NULL share: 2012 31.9 %, 2013 14.1 %, 2014–2019 6.5–9.9 % (ATM contract ગઈકાલે traded ન હતો). straddle_pct NULL 2012 45.1 % → 2019 13.5 %.
- Sector index ઇતિહાસ disk પર નથી → sector UNMEASURED. results_near 2014-09 પહેલાં NULL.
- Feature check (outcome નહીં): RELIANCE 2015-06-15 નો vol_ratio 1.578 અને 52-week high distance −0.2146 lake માંથી સ્વતંત્ર રીતે ફરી ગણ્યા → મેળ.

## 6. Regime (descriptive, test નથી)

VIX band અને NIFTY vs daily EMA 200 (d−1) મુજબ confirm-list cells ના આંકડા `data-s3/d1/discovery-cells.json` → `regimes` (48 rows) માં.

## 7. Confirmation (2020-01-01 → 2026-10-14)

બાકી. ઉપરના 10 cell જ, એ જ edges સાથે; lift + date-cluster bootstrap 95 % CI (1,000 draws, seed 20261015) + Wilson CI.
Use: FILTER = CI નીચલો છેડો > 1 અને lift ≥ 1.5 · CONTEXT = CI નીચલો છેડો > 1 અને lift < 1.5 · DROP = CI નીચલો છેડો ≤ 1.

## 8. આગળનું પગલું

`python backtest-s3/d1-build.py --period confirmation` → confirmation cells → આ report માં Lift confirm / Use ભરવા +
`reports/s3/d1-discovery-<date>.json` (docs/261 §2) → CONFIRMED FILTER / CONTEXT cells MAILBOX માં S1 ને ચોક્કસ formula સાથે.
