# PHASE 8 LEARNING REPORT — 2026-10-25 (T42)

**પેપર / સંશોધન માત્ર. કોઈ ઓર્ડર નહીં. 0 Dhan કૉલ. 0 config ફેરફાર.**
Trigger: ≥ 200 outcomes — જૂનું માપ્યું: 2,084 premium-measured (10-09: 933 + 10-12: 1,151).
Sources (સંકલિત, ગ્રાન્યુલર ધુકા દિવસવારના log files 10-24 tree-wipe માં ખોવાઈ ગયા):
- S1 published `reports/alert-scorecard-2026-10-11.md` (દિવસ 10-09, sampled bars)
- S1 published `reports/alert-scorecard-2026-10-12.md` (10-09 + 10-12, sampled)
- S1 published `reports/alert-scorecard-official-2026-10-13.md` (એ જ બંને દિવસ, Dhan official bars, 1,933 governed calls)
- 10-24/10-25: `data/alerts-engine/summary-*.json` → entry alerts 0 (પ્રશ્ન 5, ગેપ)

## 1. સાદી ભાષામાં

- 2 ટ્રેડિંગ દિવસ (10-09 CALL-તરફ, 10-12 PUT-તરફ) + 3,219 entry alerts + 2,084 premium-measured.
- બધા alerts લઈએ હોત: **PF 0.54, −₹21.2L** (ખર્ચ પછી). Random B0 = 0.36 → દિશા-પસંદગીમાં થોડું કંઈક છે, પણ ખર્ચ પછી ગુમાવે છે.
- Official bars પર પણ એ જ (PF 0.54 → 0.54, 2X 2.4% → 2.6%) — bars નો પ્રકાર નિર્ણય બદલતો નથી.
- 5 નિયમો n ≥ 30 છે; માત્ર **milestone** random B0 કરતાં સારો, પણ PF 0.77 < 1 → નફો નથી.

## 2. નિયમ (factor) પ્રમાણે — 2X / SL દર (બંને દિવસ, sampled; "—" = n < 30, માપ્યું નથી)

| નિયમ | n | +40% | −30% SL | 2X | PF (ખર્ચ પછી) | vs random B0 | ચુકાદો |
|---|---|---|---|---|---|---|---|
| milestone (P1) | 1,636 | 13.4% | 13.5% | 2.9% | 0.77 | બાજુ s > B0 p95 (pct 100) | random હારે છે, PF < 1 → નુકસાન |
| heavyWriting (P2, underlying, ખર્ચ વગર) | 725 | — | — | — | 0.92 | નહીં (pct 23.5) | INFO_ONLY યોગ્ય |
| volBurst (P2) | 405 | 3.3% | 16.7% | 0.3% | 0.19 | નહીં (pct 92.8 < p95) | INFO_ONLY યોગ્ય |
| lottery (P2) | 69 | 0% | **55.1%** | 0% | **0** | નહીં (pct 50) | સૌથી ખરાબ |
| emaCross (P2) | 35 (paired 25) | 3.3%* | 6.7%* | 0%* | 1.13* | — | **n < 30 → "—"** (*10-09 માત્ર) |
| squeezeBreakout (P2) | 14 | — | — | — | 1.94 | — | **n < 30 → "—"** |
| writersCovering (P1) | 24 | 4.5% | 0% | 0% | 0.43 | — | **n < 30 → "—"** |
| oiWallSqueeze (P1) | 11 | 37.5% | 0% | 25% | 14.16 | — | **n < 30 → "—"** |
| oiPriceMismatch / silentBuildup / oiWallShift | 68 / 39 / 25 | — | — | — | — | — | **દિશા નથી → "—"** |

Source: 10-12 report §3 (10-09 + 10-12 pooled), 10-13 official cross-check.

## 3. Score bucket પ્રમાણે (10-09 માપન, 10-11 report §4)

| bucket | n | PF | નોંધ |
|---|---|---|---|
| no score (milestone/lottery/volBurst) | 954 | 0.22 | ખર્ચ પછી |
| 9–10 | 305 | 0.70 | underlying, ખર્ચ વગર (ભિન્ન basis) |
| 7–8 | 31 | 0.57 | ઉપરોક્ત |

- **જો આ થાય** → **તો**: ઊંચો bucket = સારું પરિણામ, એવું માપ્યું નથી. 9–10 (0.70, ખર્ચ વગર) vs no-score (0.22, ખર્ચ પછી) — basis મિશ્કેલ, સીધું તુલના નિષ્ફળ.
- **અજવાળા/રેંજ દિવસે** → bucket નું કોઈ કારણભૂત સંબંધ દેખાતો નથી → માપણી "ડેટા મળ્યો નથી" (granular per-bucket costed outcomes હમણાં ફરી માપવી પડશે).

## 4. Family પ્રમાણે (pooled, 10-12 report)

milestone 1,636 (PF 0.77) · writing 725 (0.92, underlying) · vol 405 (0.19) · lottery 69 (0) · ema 35 ("—") · silent/wallshift/covering/squeeze/oiwall → **દરેક n < 30 → "—"**.

## 5. માપ્યું નહીં + ડેટા ખામી (પ્રામાણિક)

- 10-12: 244 alerts "no underlying minute prices stored" (index 1-min આર્કાઇવ 10-09 15:29 સુધીનું જ હતું).
- **10-24 (શુક્રવાર, ટ્રેડિંગ દિવસ): entry alerts 0** — 12:46 tree-wipe પછી bot restart; alert log માં ફકત system alerts. આ દિવસના outcomes **મળ્યા નથી, "શૂન્ય" નહીં**.
- granular per-alert rows (10-09/10-12 jsonl) git-untracked + wiped → આ report published aggregate માંથી બન્યો છે. Factor-level cross-tabulation (કયું input factor કયા outcome સાથે) = **ડેટા મળ્યો નથી**.
- 2 દિવસ = 2 બજાર-mood; દિવસ-દિવસ PF (0.23 ↔ 0.92) stable evidence નથી.

## 6. Bonferroni + પ્રમાણ-દરજત

- પરીક્ષાઓ k = 10 (5 rules × premium/underlying + 2 buckets + 3 families, ફકત n ≥ 30).
- α' = 0.05 / 10 = **0.005** → દાવો રાખવા B0 ને > **99.5th pct** જોઈએ (2,000 draws, percentile ઘડું); T38 નો "p95" ધ્યેય Bonferroni પછી નબળો છે.
- પરિણામ: **કોઈપણ નિયમ Bonferroni પછી "સારો" નથી માપવાય.** milestone p95-ઉપર છે પણ PF 0.77 < 1 → વજન વધારવાનું કારણ નથી.
- Evidence grade: **Measured** (section 2–4, published S1 numbers, 3 sources, 10-11/12/13) · **Estimated** (bucket basis mix) · **Unknown** (factor-level cross-tab, 10-24 outcome).

## 7. સૂચનો (APPROVALS A31–A34; ફકત સૂચન — 0 config ફેરફાર, owner approval જરૂરી)

| સૂચન | પુરાવો | A-id |
|---|---|---|
| lottery alert mute/digest (P2, non-P3 — protocol મંજૂર; outcome માપવા ચાલુ) | PF 0, SL 55.1%, n 69, 2 દિવસ | A31 |
| milestone ને દિશા-regime gate (દિવસના dominant move ની વિરુદ્ધ-dire direction block) — માપણી-સૂચન | દિવસ-દિવસ PF 0.23 ↔ 0.92; pooled 0.77 | A32 |
| score-bucket ને ફરી costed basis પર માપો (9–10 vs no-score same-basis) | section 3 — basis મિશ્કેલ | A33 |
| ગ્લોબલ પેપર-કપ 50k → <35k/દિવસ ટાર્ગેટ પર જ રાખો; alert-digest cap 30/diસ જ રાખો, ફકત INFO_ONLY યાદી અપડેટ | T159 cuts યોગ્ય, 45% નીચે | A34 |

**કોઈપણ સૂચન auto-apply નહીં.** Phase 5 gate (OOS PF ≥ 1.3, n ≥ 30, beats p95, drawdown rule) નજીક કોઈ family નથી — બધા INFO_ONLY / WAIT જ રહેશે.

## 8. ફરી માપવું

1. `node alert-scorecard.js --from 2026-10-09 --to 2026-10-12` (પૂરતી opt-candles + index 1-min રહી ત્યારે) → per-row granular ફરી.
2. 10-24 (શુક્રવાર) ની 15:45 job ચલાવવા પહેલાં `data/opt-candles/2026-10-24.json` + `alerts-2026-10-24` entry-rows એકદમ હોય એ ચકાસો; નહીંતર T199-style backfill (same-day 15:35 ની ગાળી, docs મિસડ-સેશન પેટર્ન).
3. કોઈપણ proposal લાગુ પડવા માટે: **n ≥ 30 + costed PF ≥ 1.3 + random p95-ઉપર + drawdown rule** (TEAM-PROTOCOL §5 family-switch gate) — હમણાં કોઈ family આ gate પાર નથી કરતું.
