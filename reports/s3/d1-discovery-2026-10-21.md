# D1 — મોટી ચાલ પહેલાં શું દેખાય છે? (discovery 2012–2019 → confirmation 2020–2026)

**સ્થિતિ:** પૂરું (2026-10-21). Discovery ફ્રીઝ 09:21 IST અને commit `f2c841c1` થયા **પછી** જ confirmation ગણ્યું (R10).
10 માંથી **9 cell FILTER, 1 DROP**. આ **INFO_ONLY સંશોધન** છે: "મોટી ચાલની શક્યતા વધારે" — **નફાનો નિયમ નથી**
(કોઈ trade નિયમ નથી → PF after costs માપ્યો નથી; random baseline = base rate p0 = કોઈ પણ stock-day).

| વિગત | Discovery | Confirmation |
|---|---|---|
| Window | 2012-01-01 → 2019-12-31 | 2020-01-01 → 2026-10-14 |
| Stocks / stock-days | 312 / 342,197 | 311 / 309,337 (1,677 તારીખ) |
| બહાર રાખ્યા | `no_prev` 326, `unexplained_25` 96 | `no_prev` 176, `unexplained_25` 47 |
| Cells | 972 tested, BH q 0.05 → 599 significant, confirm list 10 | ફક્ત એ 10, એ જ edges |
| CI | Wilson 95 % | date-cluster bootstrap 95 % (1,000 draws, seed 20261015) + Wilson |
| Trials ledger | +972 | +10 (કુલ 1,070) |

Protocol `STRATEGY-S3-D1.md` v1 + addendum A1, SHA-1 `f2bcc3b2497f24c8c7f3fc92192c274b18f387e0`. Scope: ફક્ત NSE F&O stocks
(એ દિવસે F&O માં હોય તે; પછી નીકળી ગયેલા પણ રાખ્યા). Files: `data-s3/d1/discovery-cells.json` (edges + બધા cells + confirm list),
`data-s3/d1/confirmation-cells.json` (દર વર્ષનું lift + hit-date concentration), `reports/s3/d1-discovery-2026-10-21.json` (docs/261 §2).

## 1. પરિણામ (ક્રમ = discovery CI નો નીચલો છેડો)

| # | Feature | Bucket | Label | +/− | Base rate (conf) | Lift discovery [CI] | Lift confirm [bootstrap CI] | Wilson CI | Use |
|---|---|---|---|---|---|---|---|---|---|
| 1 | F26 results_near | yes | BIG_DOWN | − | 0.70 % | 3.28 [2.99–3.59] | **2.79 [2.35–3.30]** | 2.58–3.01 | **FILTER** |
| 2 | F26 results_near | yes | BIG | ± | 1.59 % | 2.91 [2.74–3.10] | **2.65 [2.42–2.91]** | 2.52–2.79 | **FILTER** |
| 3 | F28 expiry_week | yes | OPT2X_PE | − | 5.85 % | 2.64 [2.58–2.69] | **2.40 [2.13–2.71]** | 2.34–2.45 | **FILTER** ⚠ યાંત્રિક |
| 4 | F28 expiry_week | yes | OPT2X | ± | 11.21 % | 2.55 [2.51–2.59] | **2.53 [2.35–2.73]** | 2.49–2.56 | **FILTER** ⚠ યાંત્રિક |
| 5 | F11 straddle_pct | Q5 (> 7.82 %) | GAP3_UP | + | 0.90 % | 2.48 [2.32–2.64] | **3.56 [2.99–4.15]** | 3.37–3.77 | **FILTER** |
| 6 | F27 in_ban | yes | GAP3 | ± | 1.94 % | 2.60 [2.27–2.98] | **1.54 [1.25–1.90]** | 1.33–1.79 | **FILTER** (lift 1.544, ધાર પર) |
| 7 | F11 straddle_pct | Q5 (> 7.82 %) | GAP3 | ± | 1.94 % | 2.37 [2.27–2.48] | **3.35 [2.97–3.75]** | 3.23–3.48 | **FILTER** |
| 8 | F27 in_ban | yes | GAP3_DOWN | − | 1.04 % | 2.69 [2.23–3.25] | 1.24 [0.90–1.70] | 0.99–1.57 | **DROP** |
| 9 | F17 gap_count20 | 2+ | GAP3_UP | + | 0.90 % | 2.32 [2.18–2.48] | **2.97 [2.44–3.40]** | 2.82–3.12 | **FILTER** |
| 10 | F23 vix_level | > 20 | GAP3_UP | + | 0.90 % | 2.19 [2.05–2.34] | **2.98 [2.40–3.43]** | 2.84–3.12 | **FILTER** |

Use (§4): FILTER = bootstrap CI નીચલો છેડો > 1 અને lift ≥ 1.5 · CONTEXT = CI > 1 અને lift < 1.5 · DROP = CI ≤ 1.

## 2. સાદી ભાષામાં

- **Results ની આસપાસ (d−3 … d+3)**: મોટી ચાલ લગભગ **2.7 ગણી**, નીચેની મોટી ચાલ **2.8 ગણી** — બંને સમયગાળામાં, દર વર્ષે (2014 સિવાય 1.7–4.1). સૌથી મજબૂત અને ફેલાયેલું (hits 552 જુદી તારીખોએ, ટોચની 5 તારીખ = ફક્ત 5 %).
- **Expiry અઠવાડિયું → ATM option 2×** (2.5 ગણું): **યાંત્રિક** — expiry નજીક premium સસ્તું, નાની ચાલમાં પણ 2×. Stock ની દિશા કે નફો કહેતું નથી.
- **મોંઘો straddle (> 7.8 %), છેલ્લા 20 દિવસમાં 2+ gap, VIX > 20** → 3 % gap-up લગભગ **3 ગણું**. પણ આ hits ના **~30 % ફક્ત 5 તારીખ**ના છે (2020-04/05 COVID ઉછાળા, 2024-06-03, 2026-04-01 / 04-08) = આખું બજાર એકસાથે gap. એટલે આ **બજાર-સ્તરનો સંદર્ભ** છે, એક stock નો signal નહીં. ત્રણેય "ઊંચી volatility" જ માપે છે — એકબીજાથી સ્વતંત્ર નથી, **સરવાળો ન કરો**.
- **Ban list → gap**: 1.5 ગણું (ધાર પર); ban → gap-**down** confirmation માં પાસ ન થયું (DROP).

## 3. ⚠ આ નફો નથી

- વધુ શક્યતા ≠ નફો: બજાર આ બધું (results તારીખ, ban, VIX, straddle) પહેલેથી ભાવમાં લે છે. **E1 (2026-10-13)** માં results પહેલાં straddle ખરીદવું ખોટમાં હતું (implied 6.2 % vs realized 2.6 %, PF 0.55, n 3,999).
- કોઈ trade નિયમ અહીં ચકાસ્યો નથી → **PF after costs: માપ્યો નથી**. વેપારમાં વાપરવા અલગ, પહેલાં-ફ્રીઝ કરેલો backtest (costs સાથે) જોઈએ (Phase C / E7 — E6 ની વ્યાખ્યા owner પાસે બાકી, T254).
- Cells એકબીજા પર ચઢેલા છે (#1 ⊂ #2, #5 ⊂ #7, #3 ⊂ #4; #5 / #9 / #10 એ જ volatility) — score બનાવતાં **એક જ ઘટના બે વાર ન ગણાય**.

## 4. Discovery નું વિતરણ

972 tested cells: CONFIRMED 9 · FAILED_CONFIRM 1 · DISCOVERY_ONLY 589 · NOT_SIGNIFICANT 373. 599 significant દેખાય છે કારણ કે
n બહુ મોટું (3 લાખ+ stock-days) — significant એટલે ઉપયોગી નહીં; એટલે જ ફક્ત 10 cell confirmation માં ગયા.

## 5. Quintile edges (discovery પર ફ્રીઝ, confirmation માં એ જ)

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

## 6. મર્યાદા / readings (Measured)

- OPT2X = daily bhavcopy નો દિવસનો high: પાતળા strike નો એક જ ઊંચો સોદો પણ "2×" ગણાય (નિયમ મુજબ રાખ્યું).
- OPT2X NULL share: 2012 31.9 %, 2013 14.1 %, 2014–2019 6.5–9.9 %; straddle_pct NULL 2012 45.1 % → 2019 13.5 %.
- results_near 2014-09 પહેલાં NULL (2012–2013 માં 0 hits, 2014 ફક્ત ભાગ). Sector index ઇતિહાસ disk પર નથી → sector UNMEASURED.
- VIX > 20 વગરના વર્ષો: 2017, 2023 (0 cell-days) — એ વર્ષોમાં #10 માપી શકાય નહીં.
- Feature check (outcome નહીં): RELIANCE 2015-06-15 નો vol_ratio 1.578 અને 52-week high distance −0.2146 lake માંથી સ્વતંત્ર રીતે ફરી ગણ્યા → મેળ.
- Confirmation table 4 DuckDB threads પર બન્યું (બજાર સમય, bot ધીમો ન પડે); પરિણામ પર અસર નથી.
- **Parity (2026-10-21 09:4x, trial નથી):** `backtest-s3/d1-parity.py` — spec પરથી અલગ લખેલો code (d1-build / d1-lift import નથી) — એ
  confirm list ના **10 માંથી 10 cell** lake માંથી ફરી ગણ્યા, બંને સમયગાળા: stock-days, `no_prev`, `unexplained_25`, label / feature
  non-NULL, base hits, straddle quintile edges, cell n / hits — **96 માંથી 96 આંકડા બરાબર** (`reports/s3/d1-parity-2026-10-21.json`).
  ફરી ન ગણ્યું: opt_summary નો straddle ATM નિયમ અને expiry_calendar નો monthly નિયમ (L2 ના value એમ જ વાંચ્યા).
  નાનો તફાવત (અસર 0): d1-build R4 વાળી હરોળો (discovery 79, confirmation 47) પર F26 results_near NULL રાખે છે, જ્યારે A1 R4
  "features filter નહીં" કહે છે — એ હરોળોમાં દરેક label NULL છે, એટલે કોઈ cell નો n / hits / lift બદલાતો નથી.
- **Bootstrap parity (2026-10-21 16:2x, trial નથી):** એ જ script હવે confirmation ના date-cluster bootstrap (§4) પણ ફરી ગણે છે —
  1,677 તારીખ, 10 cell ના CI નીચો / ઊંચો છેડો અને FILTER / DROP નિર્ણય: **127 માંથી 127 બરાબર** (9 FILTER, 1 DROP). એક જ
  seed (20261015) અને એ જ ક્રમ → CI બરાબર એકસરખા (તફાવત 0); એટલે આ તારીખ-જૂથ અને ગણતરી તપાસે છે, random generator નહીં.
- **Reproducibility (2026-10-21 20:5x, અનિયમિત સમયચક્ર, trial નથી):** `d1-build.py` ફરીથી બંને table — discovery
  (342,197 stock-days, 312 stocks, 192 s) અને confirmation (309,337 stock-days, 311 stocks, 243 s) — બંને નવે
  parquet નો SHA-1 published JSON માંthal frozen `table_sha1` બરાબર: discovery `c31d397f…` (બે ટેબલ, બંને
  નિષ્ફળ), confirmation `b82a2e92…`. આદોના JSON માંthal ફાકટા તફાવત = વાપરેલો સમય (seconds) જ — દરેક અન્ય કી
  (spec_sha1, stock_days, stocks, excluded, label/feature non-NULL, results_meetings_used) સમાન. `test/s3` 19/19 files
  pass. `data-s3/d1/stock_days-*.parquet` (35 + 36 MB) અને `confirmation-concentration.json` (duplicate,
  confirmation-cells માંthal rows[].concentration માંthal અમલગુજારા) untracked રહી છે — ગિત શાખામાંthal નહીં.

## 7. Regime (descriptive, test નથી)

Discovery માં VIX band અને NIFTY vs daily EMA 200 (d−1) મુજબ confirm-list cells: `data-s3/d1/discovery-cells.json` → `regimes` (48 rows).
દર વર્ષનું lift (બંને સમયગાળા): `data-s3/d1/confirmation-cells.json` → `rows[].years` અને API JSON `rows[].years`.

## 8. Phase C (E7) માટે parameter વિચારો — અને આગળનું પગલું

- Results-window (d−3 … d+3) ને **જોખમ-સંદર્ભ** તરીકે: સૌથી મજબૂત અને દર વર્ષે ટકેલું. Trade માટે અલગ backtest (costs સાથે) વગર ઉપયોગ નહીં.
- Volatility-સંદર્ભ (straddle Q5 / VIX > 20 / 2+ gaps) ને **એક જ** "high-vol" flag તરીકે; બજાર-વ્યાપી દિવસો અલગ ગણો.
- Expiry-week OPT2X ને signal ન ગણો (યાંત્રિક).
- આગળનું પગલું: S1 T256 માટે JSON તૈયાર (MAILBOX). E7 (T254) owner ની E6 વ્યાખ્યા પર, E5 (T220) A21 પર અટકેલા.
## 6b. D2 erratum 2026-10-24 (10-24 12:1x lake rewrite; the measured numbers are unchanged)

- 10-24 12:1x m push-gate restart em data-s3/lake/parquet/ in-place rewrite kari dewa: 10-21 na frozen table byte-SHA-1 (c31d397f... / b82a2e92...) stale rahyo — rebuild pari byte a b8f259e8... / 894402a1... bano. Count fields, cells JSON, lift numbers — sab ma 10-21 published value par match (10-24 12:1x loop + 01:0x/01:2x loop na reproducibility logs).
- Naya reproducibility rule (STRATEGY-S3-D1 erratum D2, 10-24 13:0x frozen): count fields + cells JSON (tracked) = actual check; parquet byte-SHA valid nathi (pyarrow re-zip + lake rewrite + untracked file). d1-build.py em nava field table_sha1 (count fields na SHA-1, wall-clock seconds except) add kari dewa — discovery b37a45b0..., confirmation a66c16b0... (10-24 13:0x rebuild). 10-21 na published c31d397f.../b82a2e92... = parke output file na byte-SHA, era output; they are now recorded as such (erratum D2) — they are NOT claims about the current data-s3/d1/*.parquet bytes.
- d1-build.py selftest 21/21 + test/s3/d1-build.test.js em nava D2 cross-check (Python re-derive vs published table_sha1) — sab PASS. trials ledger unchanged 1,118 (not a trial — this run em no new strategy outcome read).
