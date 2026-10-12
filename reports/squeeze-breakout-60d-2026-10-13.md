# Index squeeze-breakout — 60 દિવસનો event-level બેકટેસ્ટ (T155), 2026-10-13

**પેપર / સંશોધન માત્ર. કોઈ ઓર્ડર નહીં. alerts-engine / config / server બદલ્યા નથી. Dhan કૉલ: 0** (બધું સંગ્રહેલી ફાઇલોમાંથી).
સાધન: `bt-squeeze-60d.js` · ટેસ્ટ: `test/bt-squeeze-60d.test.js` (29 ચકાસણી, look-ahead poison test + live parity) · પરિણામ: `bt-data/squeeze-60d-result.json`.

---

## 1. ચુકાદો (સાદી ભાષામાં)

- **INFO_ONLY.** squeeze breakout ની દિશામાં ATM option ખરીદવાથી 60 દિવસમાં **પૈસા ગયા**, અને **રેન્ડમ બાજુ (સિક્કો ઉછાળીને CE/PE) કરતાં પણ ખરાબ** પરિણામ આવ્યું.
- દિશા સાચી પડી ફક્ત **100 માંથી 43 વખત** — સિક્કા (50) કરતાં ઓછું.
- અપવાદ ફક્ત દિવસનો **પહેલો 5-મિનિટ bar (09:20 સંકેત)** — ત્યાં દિશા 100 માંથી ~72 વખત સાચી, પણ એ (a) entry સમય 09:30 પહેલાં છે, (b) ખર્ચ પછી PF ફક્ત 1.00, (c) આ આંકડો પછીથી શોધેલો ટુકડો છે → ફક્ત **આગળ ચકાસવાની ધારણા**, અમલ નહીં.
- 10-12 નો NIFTY "ખોટી દિશા" કેસ: એ જ પહેલો bar હતો; 29 માંથી 8 આવા સંકેત ખોટા પડ્યા — 10-12 એમાંનો એક.

| ગેટ (પહેલાંથી નક્કી) | જોઈએ | મળ્યું | પાસ? |
|---|---|---|---|
| n (EVENTS, contracts નહીં) | ≥ 30 | **156** જોડીવાળા event (179 tradeable) | ✅ |
| PF ખર્ચ પછી (ATM) | ≥ 1.3 | **0.57** | ❌ |
| રેન્ડમ બાજુ (B0) p95 ને હરાવે | PF > p95 | 0.57 vs B0 median 0.73, **p95 0.98** (rule ની જગ્યા: 11.2 મો percentile) | ❌ |
| **ચુકાદો** | | | **INFO_ONLY** |

પુરાવાની કક્ષા: PF / hit-rate / B0 = **Measured** (60 દિવસ, એક જ બજાર-સમય). first-bar ટુકડો = **Opinion / ધારણા** (post-hoc).

---

## 2. પદ્ધતિ (પહેલાંથી નક્કી, કોઈ આંકડો જોયા પહેલાં — script ના header માં લખેલું)

| વસ્તુ | વ્યાખ્યા |
|---|---|
| નિયમ | `alerts-engine.js` નું **`AlertsEngine.prototype.evSqueeze` જ બોલાવ્યું** (નકલ નહીં). પરિમાણ live config જેવાં જ: BB(20, 2), pctile 20, history 120 (hash 513da84f15dd). કોઈ re-tuning નહીં. |
| candle | Dhan official 1-min index → 5-min (`/api/chart/candles` જેવી જ ગ્રીડ), 15 કૅલેન્ડર-દિવસની બારી, ફક્ત **બંધ થયેલા** bar. દર 5-મિનિટ bar બંધ થાય ત્યારે તપાસ. |
| સમયગાળો | 60 સત્ર: **2026-07-17 → 2026-10-12** |
| index | NIFTY, BANKNIFTY, SENSEX (live માં આ 3 પર જ નિયમ ચાલે છે → **ચુકાદો આ 3 પર**) + FINNIFTY, MIDCPNIFTY (ફક્ત જાણ માટે) |
| EVENT | એક index ના એક સત્રમાં alerts **60 મિનિટથી ઓછા અંતરે** હોય તો એક જ event (સાંકળ); 60 મિનિટ ખાલી અથવા નવું સત્ર → નવો event. દિશા = પહેલો alert. |
| entry સમય | option-system `entry_start`–`entry_end` = **09:30–14:45** (બહારના event અલગ ગણ્યા) |
| option | ATM (Dhan rollingoption નું ATM) અને OTM1. UP → CE, DOWN → PE. પ્રીમિયમ: rollingoption 5-min cache (10-09 સુધી), 10-12 માટે official 1-min. signal candle માં volume 0 / candle ગાયબ → **unmeasured** (કદી બનાવટી નહીં). |
| exit | Phase 4 સિમ્યુલેટર બદલ્યા વગર: SL −30 %, +40 % પર અડધું, બાકી +60 % / trail (EMA21 / Supertrend 10,3, partial પછી), 15:15 square-off; fill = close + અડધો spread + 2 tick; ₹25,000 દીઠ lots; ખર્ચ `charges.js` |
| દિશા HIT | સંકેતના 5-min close થી 15:15 close સુધી index સંકેતની દિશામાં ગયો. Wilson 95 %. |
| B0 | એ જ સમયે, એ જ moneyness, **બીજી બાજુ** (CE ↔ PE); 2,000 seeded સિક્કા-ઉછાળ → PF વિતરણ |

---

## 3. મુખ્ય પરિણામ (NIFTY + BANKNIFTY + SENSEX, 09:30–14:45)

| માપ | ATM | OTM1 |
|---|---|---|
| event (tradeable) / સત્ર | 179 / 54 | 179 / 54 |
| જોડીવાળા event (બંને બાજુ ₹ માં માપ્યા) | **156** | 163 |
| PF ખર્ચ પછી | **0.57** | 0.64 |
| ચોખ્ખો ₹ (જોડીવાળા) | **−₹2,02,369** (સરેરાશ −₹1,297 / event) | −₹1,77,561 |
| જીત % (Wilson) | 33.3 % [26.4–41.1] | 33.1 % [26.4–40.7] |
| B0 median / p95 | 0.73 / **0.98** | 0.76 / 1.03 |
| હંમેશાં ઊંધી બાજુ લીધી હોત તો PF | 0.92 (એ પણ < 1) | 0.90 |
| +40 % અડ્યો / 2X અડ્યો | 16.9 % / 6.8 % | 18.8 % / 7.4 % |
| exit: SL / target / trail / 15:15 | 54 / 17 / 7 / 99 | 53 / 20 / 7 / 96 |
| max drawdown / સૌથી લાંબી હાર-શ્રેણી | ₹2,08,462 / 18 | ₹1,87,807 / 18 |
| unmeasured | 2 (ATM label નહીં) + 9 "0-lot" (BANKNIFTY ATM ₹860–1,032 × 30 > ₹25,000) | 3 |

**દિશા:** 77 / 179 = **43.0 % [36.0–50.3]** (15:15 સુધી) · +30 મિનિટે 43.6 % [36.5–50.9]. UP 38/93, DOWN 39/86.

---

## 4. ટુકડાવાર (Wilson; PF = ATM, ખર્ચ પછી, જોડીવાળા)

### 4a. index પ્રમાણે (09:30–14:45)

| index | event | સત્ર | દિશા સાચી | ATM n | PF | B0 p95 | ચોખ્ખો ₹ |
|---|---|---|---|---|---|---|---|
| NIFTY | 56 | 41 | 42.9 % [30.8–55.9] | 56 | 0.48 | 1.14 | −1,07,505 |
| BANKNIFTY | 56 | 44 | 44.6 % [32.4–57.6] | 35 | 0.45 | 1.97 | −44,617 |
| SENSEX | 67 | 45 | 41.8 % [30.7–53.7] | 65 | 0.73 | 1.07 | −50,247 |
| FINNIFTY* | 64 | 41 | 46.9 % [35.2–58.9] | 38 | 0.57 | 1.23 | −26,237 |
| MIDCPNIFTY* | 60 | 47 | 46.7 % [34.6–59.1] | 33 | 0.87 | 1.72 | −8,300 |
| **5 index સાથે*** | 303 | 58 | 44.6 % [39.1–50.2] | 227 | 0.60 | 0.94 | −2,36,906 |

\*live engine આ 2 પર નિયમ ચલાવતું નથી — ફક્ત જાણ માટે. **કોઈ index પાસ નથી.**

### 4b. દિવસના સમય પ્રમાણે (3 live index, આખું સત્ર — 09:30 પહેલાં / 14:45 પછીના ફક્ત સરખામણી માટે)

| સમય | event | દિશા સાચી | ATM n | PF | B0 p95 |
|---|---|---|---|---|---|
| 09:30 પહેલાં (entry બારી બહાર) | 32 | **71.9 % [54.6–84.4]** | 26 | 1.26 | 1.44 |
| 09:30–10:30 | 3 | 2/3 | 3 | — (n નાનું) | — |
| 10:30–12:00 | 24 | 58.3 % [38.8–75.5] | 20 | 0.71 | 0.84 |
| 12:00–13:30 | 84 | 42.9 % [32.8–53.5] | 75 | 0.50 | 1.17 |
| 13:30–14:45 | 68 | 36.8 % [26.3–48.6] | 58 | 0.59 | 1.42 |
| 14:45 પછી (બહાર) | 21 | 23.8 % [10.6–45.1] | 20 | 0.15 | 0.86 |

09:30–10:30 માં લગભગ event નથી: ખૂલતાંની ઊથલપાથલથી BB પહોળો થાય, એટલે "સાંકડો" ભાગ્યે જ રહે.

### 4c. expiry દિવસ વિ. બાકીના (3 live index, 09:30–14:45)

| | event | દિશા સાચી | ATM n | PF | B0 p95 | +40 % / 2X અડ્યો |
|---|---|---|---|---|---|---|
| expiry દિવસ | 26 | 46.2 % [28.8–64.5] | 26 | 0.61 | 1.30 | 50 % / 30.8 % |
| બાકીના દિવસ | 153 | 42.5 % [34.9–50.4] | 130 | 0.56 | 1.00 | 11.3 % / 2.6 % |

expiry દિવસે પ્રીમિયમ વધુ ઊછળે (2X 30.8 %), પણ દિશા સિક્કા જેટલી → PF 0.61.

### 4d. એક જ બજાર-ચાલ, ઘણા index

179 tradeable event = ફક્ત **130 અલગ (bar + બાજુ)**; 42 bar પર 2–3 index સાથે ફાયર થયા. એટલે સ્વતંત્ર n 156 કરતાં ઓછું (≈ 130) — તોય PF એટલો નીચે છે કે ચુકાદો બદલાતો નથી.

---

## 5. 10-12 નો NIFTY "ખોટી દિશા" કેસ — સંદર્ભમાં

| | |
|---|---|
| સંકેત | NIFTY **09:20 UP** (09:15 નો પહેલો bar), gap +0.32 %. entry બારી (09:30) પહેલાં → મુખ્ય આંકડામાં **ગણ્યો નથી** |
| પછી શું થયું | 30 મિનિટે −0.28 %, 15:15 સુધી **−1.19 %** (સંકેત વિરુદ્ધ) |
| ATM 22600 CE (official 1-min) | fill ₹105.85, 3 lot → **SL, −₹6,307** |
| ઊંધી બાજુ 22600 PE | fill ₹83.85 → **target, +₹10,696** (max 3.55X) |
| live વિ. official bar | live એ 09:20:40 એ **અધૂરો bar** જોયો: close 22,627.95 vs band 22,594.5. official (અંતિમ) close **22,585.10** vs band 22,579.1 — ફક્ત 6 point ઉપર. |

**સંદર્ભ (પહેલો bar = 09:20 સંકેત, 60 દિવસ):** 3 live index: 29 event, દિશા સાચી **72.4 % [54.3–85.3]**, ATM PF **1.00** (n 24, B0 p95 1.41). 5 index: 54 event, 63.0 % [49.6–74.6], PF 1.19 vs p95 1.09. 54 માંથી **46 સંકેત gap ની જ દિશામાં** → આ ખરેખર "gap ચાલુ રહેશે" નો સંકેત છે, squeeze નો નહીં. 10-12 એ 29 માંથી 8 ખોટા પૈકીનો એક (gap +0.32 % ઉપર, પછી બજાર તૂટ્યું).
→ **ધારણા H-SQ1 (અમલ નહીં):** "પહેલો bar squeeze-breakout gap ની દિશામાં" — forward n ≥ 30 event, 09:30 પહેલાં entry ના નિયમ સાથે, PF ≥ 1.3 અને B0 p95 થી ઉપર થાય તો જ APPROVALS. આજે INFO_ONLY.

---

## 6. live સાથે મેળ (parity) — **Measured**, અને મળેલી ખામી

| દિવસ | live alerts | replay alerts | live માંથી replay એ પકડ્યા | સરખો close/band |
|---|---|---|---|---|
| 10-09 | 6 | 11 | 6 / 6 | 3 / 6 |
| 10-12 | 8 (1 = 10-09 15:25 bar) | 9 | 8 / 8 (bar પર સરખાવીને) | 6 / 8 |

- **14 / 14 live alerts** replay એ એ જ index + bar + બાજુ પર ફરી બનાવ્યા → નિયમનો અમલ સાચો.
- **ખામી (Measured, 5 / 14):** live engine bar બંધ થયા પછી **20–50 સેકન્ડમાં** candle મંગાવે છે; ત્યારે છેલ્લી 1-min હજુ અંતિમ નથી, એટલે **અધૂરા bar** પર નિર્ણય (ચારે 09:15-bar alerts + BANKNIFTY 10-12 12:30). 6 replay-only alerts live માં ન આવ્યા: 3 = live નું 15-મિનિટ dedupe (એ જ index નો alert 5–10 મિનિટ પહેલાં હતો — Measured), બાકી 3 (NIFTY 13:45, BANKNIFTY 11:15, SENSEX 13:40, 10-09) માં અંતિમ close band થી ફક્ત 0.6–3.7 point બહાર → સંભવતઃ અધૂરા bar નું જ કારણ (**Estimated**).
- **બીજી ખામી:** 10-12 09:15 એ live એ **ગયા સત્ર (10-09) ના 15:25 bar** પર SENSEX alert આપ્યો — સવારે જૂનો સંકેત.
- live નું 15-મિનિટ dedupe event ગણતરી બદલતું નથી (event શરૂ થવા 60 મિનિટ ખાલી જોઈએ).
- સુધારો **આ offline કામમાં નથી કર્યો** (alerts-engine ને અડવાની મનાઈ). સૂચન (અલગ task, S1): bar બંધ + ≥ 90 સેકન્ડ પછી જ evaluate; ગયા સત્રનો bar સવારે ન વાપરવો.

---

## 7. મર્યાદા

- ફક્ત 60 સત્ર (જુલાઈ–ઑક્ટોબર 2026), એક જ બજાર-સ્થિતિ. ચુકાદો આ સમયગાળા માટે Measured; બીજા વર્ષ માટે Unknown.
- option bars 5-minute (rollingoption): candle અંદર SL અને target બંને અડે તો **SL પહેલાં** (owner નિયમ) → થોડું સાવચેત. 10-12 ના 5 event official 1-min પર.
- spread = માપેલું મોડેલ (`bt-phase4-data.spreadPct`), સાચો bid/ask નથી (Estimated).
- 1 lot હોય તો +40 % પર અડધું વેચી ન શકાય — trail ફક્ત arm થાય (Phase 4 નિયમ).
- FINNIFTY / MIDCPNIFTY 10-12 ના option નથી → unmeasured.

## 8. ફરી ચલાવવા

```
node bt-squeeze-60d.js            (0 Dhan, ~15 s, લખે bt-data/squeeze-60d-result.json)
node bt-squeeze-60d.js --dry      (ફક્ત છાપે)
node test/bt-squeeze-60d.test.js  (29 ચકાસણી)
```

---

## Appendix — English summary (portable)

T155, 2026-10-13. Exact live rule (`AlertsEngine.prototype.evSqueeze`, BB 20/2, pctile 20, history 120, frozen) replayed on closed official Dhan 1-min→5-min index bars, 60 sessions 2026-07-17..2026-10-12, 0 broker calls. Event = alerts of one index chained while gaps < 60 min within a session (pre-registered). Tradeable = first alert 09:30–14:45. Phase 4 exits/costs (SL −30 %, half at +40 %, +60 % / trail, 15:15; spread + 2 ticks; charges.js; ₹25k sizing). B0 = opposite side, same moneyness, same timestamp, 2,000-draw bootstrap.
Decision scope NIFTY+BANKNIFTY+SENSEX, ATM: 179 tradeable events (54 sessions), 156 paired; **PF 0.57** after costs (net −₹2.02 L) vs B0 median 0.73 / **p95 0.98**; direction hit **43.0 % [36.0–50.3]**. OTM1 PF 0.64; all 5 indices PF 0.60. No index, time bucket inside the window, or expiry split passes. **Decision: INFO_ONLY.** Only the first 5-min bar (09:20 signal, outside the entry window) shows direction 72 % [54–85] (n 29) — it is a gap-continuation signal (46/54 in the gap's direction), PF 1.00 after costs, post-hoc → hypothesis H-SQ1 for forward test only. The 2026-10-12 NIFTY wrong-way case was one of its 8/29 misses. Parity: 14/14 live alerts reproduced (6 replay-only: 3 = live 15-min dedupe, 3 = closes 0.6–3.7 pt beyond the band, likely the not-final bar); 5/14 live alerts were decided on a not-yet-final 5-min bar (fetched 20–50 s after close) and one fired at 09:15 on the previous session's last bar — a live-engine fix to propose separately (not done: alerts-engine is out of scope for this offline task).
