# PHASE 8 LEARNING REPORT — 2026-10-30 (T42, 3-din bandhi window ma owner-authorized)

**પેપર / સંશોધન માત્ર. કોઈ ઓર્ડર નહીં. 0 Dhan કૉલ. 0 config ફેરફાર. ફકત data/**files માંથી.**
Trigger: ≥ 200 outcomes — **મળ્યું: 5,398 outcomes** (spec trigger 200 દસ ગણું વધારે).
Source: `data/alerts-engine/learning.jsonl` (5,398 lines, 10-26 → 10-30, દિવસ-15:45 summary માંથી),
join થયેલું `summary-<day>.json` સાથે **exact count match દરેક દિવસે** (339/2128/961/785/1185).
Capture census 10-30 સુધી extended: `data/capture-census/2026-10-26 … 2026-10-30.json` (નવું, આ run માં બનવું).

## 1. સાદી ભાષામાં

- 5 ટ્રેડિંગ દિવસ (10-26 → 10-30) ની outcomes હમણાં **પ્રથમ વાર** granular (per-alert) ધુકા છે —
  10-24 tree-wipe પહેલાનું જૂનું log ખોવાયું, એટલે આ 5 દિવસ જ છેલ્લું માપ્યું ધુકા ડેટા.
- બધા alerts લઈએ: **milestone 2X 12.5% પણ −30% SL 43.8%** — SL દર 2X દર કરતાં 3.5 ગણો. 5 દિવસમાં
  milestone ની 517 માં 462 2X ફકત **10-27 (ઉપર-દિવસ)** થી — દિવસ-regime milestone ની 2X ને નક્કી કરે છે.
- **Capture recall દરેક દિવસે random baseline કે નીચે** (10-30: 0.25 vs 0.39) — predictive alerts
  "ક્યાં નજીક" એટલે random કરતાં ઓછું કામ કરે છે.
- 4 નિયમો માપ્યા (n ≥ 30: milestone, volBurst, lottery); oiWallSqueeze n 6 → "—".

## 2. નિયમ (factor) પ્રમાણે — 2X / SL દર (pooled 10-26 → 10-30; "—" = n < 30, માપ્યું નથી)

| નિયમ | n | 2X | −30% SL | 5X | avg મિનિટ→2X | SL-પહેલા-2X | ચુકાદો |
|---|---|---|---|---|---|---|---|
| milestone (P1) | 4,122 | 12.5% (517) | 43.8% (1,805) | 71 | 93 મિનિટ | 1,673 (56%) | 2X ઘટિયા, SL ઊંચું; PF pending |
| volBurst (P2) | 1,110 | 8.3% (92) | 24.2% (269) | 24 | 63 મિનિટ | 245 (85%) | 2X milestone કરતાં ઓછું; INFO_ONLY યોગ્ય |
| lottery (P2) | 160 | 2.5% (4) | 18.1% (29) | 0 | 126 મિનિટ | 29 | સૌથી ઓછું 2X, 5X શૂન્ય |
| oiWallSqueeze (P1) | 6 | — | — | — | — | — | **n < 30 → "—"** |

**દિવસવારનું 2X (મહત્વનું માપ):** 10-26: 7 · 10-27: **534** · 10-28: 27 · 10-29: 41 · 10-30: **4**
— 534 માં milestone 462, volBurst 72. એક જ દિવસ (ઉપર-દિવસ) સવાર-બધું, બાકી 4 દિવસ ઓછા. 10-30
(બજાર-બંધ, નિશાળ દિવસ): milestone 2X = 0.

## 3. Score bucket પ્રમાણે

- learning log માં `bucket` field ફકત **lottery** માં છે (INDEX|<2|09:15-10:30|2-4|OTM 3%+;
  p(25X) = 0.0109, n = 184 history). બાકી દરેક નિયમ માટે score-bucket **ડેટા મળ્યો નથી** —
  10-25 report માં એ જ ખામી ચાલુ; 10-30 સુધીના દિવસે alert rows માં `rank` field પણ 0.
- નિષ્કર્ષ: score-bucket section **"—" (ડેટા)** — નવું maપન PC પર official scorecard ફરવા પછી.

## 4. Family પ્રમાણે (pooled, 5 દિવસ)

- candidate/milestone family: 4,122 outcomes (2X 12.5%)
- vol family: 1,110 (2X 8.3%)
- lottery family: 160 (2X 2.5%, 5X 0)
- oiwall family: 6 → **"—" (n < 30)**
- **Capture census (T39, દિવસ-2X-moves vs કોઈ predictive alert):**

| દિવસ | 2X moves | EARLY | LATE | MISSED | recall | random |
|---|---|---|---|---|---|---|
| 10-26 | 37 | 21 | 9 | 7 | 0.57 | 0.78 |
| 10-27 | 1,252 | 343 | 97 | 812 | 0.27 | 0.29 |
| 10-28 | 127 | 27 | 42 | 58 | 0.21 | 0.32 |
| 10-29 | 109 | 14 | 25 | 70 | 0.13 | 0.21 |
| 10-30 | 81 | 20 | 28 | 33 | 0.25 | 0.39 |

- દરેક દિવસે recall ≤ random (10-27 માં લગભગ બરાબર, બાકી નીચે) → predictive value **કોઈપણ દિવસે
  random પાસે નથી**.

## 5. માપ્યું નહીં + ડેટા ખામી (પ્રામાણિક)

- PF (ખર્ચ પછી) **learning log માં નથી** — ફ્રીકવન્સી જ છે. PF માટે PC પર `alert-scorecard.js`
  (sampled bars + `--bars official`) ચલાવવું પડશે; official bars માટે `bt-data/official-opt-1min`
  + `bt-data/bhav-stocks` જોઈએ, જે VM માં નથી (PC-આધારિત).
- `unmeasured-<day>.json` દરેક દિવસે present: unmeasured buckets 10-26: 40 · 10-27: 40 · 10-28: 40 ·
  10-29: 17 · 10-30: 32 — એટલે દરેક દિવસે ઘણા alerts ને bars ન હોવાથી outcome મળ્યું નથી
  (એ 5,398 માં ગણાયલા **known** outcomes છે).
- 10-24/10-25: alerts log present પણ opt-candles 10-24/25 નથી → એ 2 દિવસ outcomes માપવાનો રહ્યા.

## 6. Bonferroni + પ્રમાણ-દરજત

- ટેસ્ટ k = 5 (milestone, volBurst, lottery, oiWallSqueeze, ALL-rule 2X-દર) · α' = 0.05/5 = **0.01**
  → કોઈ દાવો માટે baseline ને > **99th percentile** પાર કરવું પડે.
- પરિણામ: **કોઈ નિયમ 2X-દરે random baseline પાર નથી કરતો** (section 4: દરેક દિવસે recall ≤ random).
  milestone નું 12.5% 2X "સારું" લાગે, પણ SL 43.8% સાથે + census random નીચે → **Bonferroni પછી
  કોઈ નિયમ "સારો" માપાય એવું નથી.**
- પ્રમાણ-દરજત: **Measured** — section 2 (frequencies, 5,398 outcomes, 5 દિવસ, exact join summary સાથે)
  · **Unknown** — PF vs B0 (section 3, 5 — PC scorecard pending).

## 7. સૂચનો (APPROVALS A29–A32 નવી rows — ફકત સૂચન, 0 config ફેરફાર, owner approval જરૂરી)

10-25 report ના A31–A34 references **APPROVALS.md માં ક્યારેય વ્યવહાર થયા નથી** (table rows A1–A28
સુધી જ છે, કુલ 29 rows) — એટલે આ નવી IDs A29–A32 મૂકી, જૂના reference નો ઉલ્લેખ આપેલો:

| સૂચન | પુરાવા | A-id | (10-25 માં) |
|---|---|---|---|
| milestone દિવસ-regime gate: દિવસ-dominant move ની વિરુદ્ધ દિશામાં milestone 2X ન ગણશો; માપન-પહેલાં INFO_ONLY | 517 માં 462 (89%) 2X ફકત 10-27 ઉપર-દિવસ; 10-30 (બંધ) 2X = 0 | **A29** | જૂનું "A32" |
| lottery alert mute/digest: P2 માંથી INFO_ONLY, outcomes માપવા ચાલુ | 2X 2.5%, 5X 0, n 160 — 5 દિવસ | **A30** | જૂનું "A31" |
| volBurst → INFO_ONLY યાદીમાં સ્થાન ધ્યાનમાં રાખો (2X 8.3% < milestone, SL-પહેલા-2X 85%) | section 2 | **A31** | નવું (10-25 માં નહોતું) |
| PC પર official scorecard ફરે મૂકો (sampled + `--bars official`, 10-26 → 10-30) — PF + B0 માપન, section 3/5 ની ખામી બંડી | 0 Dhan call, ભાગ ભાગ દી 16:00–08:00 window | **A32** | જૂનું "A33" |

**કોઈપણ સૂચન auto-apply નહીં.** Phase-5 gate (OOS PF ≥ 1.3, n ≥ 30, p95 ઉપર, drawdown rule)
નજીક કોઈ family નથી — બધા INFO_ONLY / WAIT જ રહેશે.

## 8. ફરી માપવું (દિવસ-3 + PC)

1. PC: `node alert-scorecard.js --from 2026-10-26 --to 2026-10-30` (sampled bars) — PF ઓળખાય.
2. PC: `node alert-scorecard.js --from 2026-10-26 --to 2026-10-30 --bars official` (official bars
   દરખાસ્ત, A32) — નવું official run; 10-13 ને official ની અદલાવણી 10-30 સુધી.
3. 10-24/25 opt-candles backfill (જો હોય) → એ 2 દિવસ ના outcomes ઉમેરે; નહીં તો "ડેટા નથી" જ રહે.
4. કોઈપણ proposal લાગુ પડવા માટે: **n ≥ 30 + costed PF ≥ 1.3 + Bonferroni 99th-pct ઉપર** —
   હમણાં કોઈ family આ gate પાર નથી.

---
## INFO digest (દિવસ-2, યોજના-નામનું): SuperTrend / EMA alerts

| દિવસ | trailExit (કુલ) | EMA21-cross | Supertrend-flip | P4 digest | P3 કુલ |
|---|---|---|---|---|---|
| 10-26 | 3 | 3 | 0 | 9 | — |
| 10-27 | 6 | 6 | 0 | 20 | — |
| 10-28 | 3 | 3 | 0 | 19 | — |
| 10-29 | 14 | 14 | 0 | 15 | — |
| 10-30 | 19 | 17 | 2 | 14 | — |
| કુલ | 45 | 43 | 2 | 77 | 83 P3 rows |

- **દિશા mix (P3, 5 દિવસ):** SHORT (paper) 69 · LONG (paper) 4 · side-field વગર 10 —
  trailExit ખાસ: SHORT 41 / LONG 4. SHORT-dominant (paper pop-seller engine ના position પર).
- **cancel-levels:** alerts log માં `cancel` text **0 matches** (10-30) — cancel-level field હજી
  alert schema માં નથી; P3 fields = {premium, side, extra2, iv}. Square-off reminder
  (`eodReminder` 15:15) દરેક દિવસે present (2 rows 10-30).
- નિષ્કર્ષ: SuperTrend/EMA exit-signal **આવી રહ્યા** (45 trails, ઊંચાવતી દર 14 → 19 દિવસ-દિવસ)
  પણ **exit-તારીખ-પછીનું P&L** trailExit row માં માપ્યું નથી (P3 — કાઉન્ટ્ડ, traded નહીં).
