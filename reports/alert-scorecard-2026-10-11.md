# એલર્ટ સ્કોરકાર્ડ — 2026-10-11 (T37) + INFO_ONLY યાદી (T38)

બનાવ્યું: 2026-10-11T18:06:55.996Z · ફાઇલ: data/alerts-engine/scorecard.json · API: GET /api/alerts-engine/scorecard (?rows=1 = દરેક એલર્ટની લાઇન) · ટૂલ: node alert-scorecard.js

**પેપર / સંશોધન માત્ર. કોઈ ઓર્ડર નહીં. Dhan ને કોઈ કૉલ નહીં — ફક્ત સંગ્રહેલો ડેટા.**

## 1. સાદી ભાષામાં જવાબ

- 2026-10-09 (એક જ ટ્રેડિંગ દિવસ) ના બોટે **1290** trade-type એલર્ટ (P1/P2) આપ્યા. 10-10 અને 10-11 શનિ-રવિ છે: ત્યાં ફક્ત system/info એલર્ટ છે, ટ્રેડ નહીં.
- 933 એલર્ટનો સાચો પ્રીમિયમ માર્ગ મળ્યો; 285 એલર્ટમાં strike/side ન હતી, એટલે underlying ની ચાલ માપી; 72 માપી શકાયા નહીં (કારણ નીચે). કશું ઘડી કાઢ્યું નથી.
- પ્રીમિયમ માપેલામાંથી: **7.3%** +40% સુધી ગયા, **17.4%** −30% સ્ટોપ પર બંધ થયા, **0.1%** 2X થયા (1 એલર્ટ), **0%** 5X થયા.
- ₹25,000 દરેક એલર્ટ પર, ખર્ચ પછી: 740 ટ્રેડ, કુલ −₹19,40,839, PF 0.23. એટલે કે બધા એલર્ટ લઈને ટ્રેડ કર્યા હોત તો પૈસા ગયા હોત.
- 4 rule પાસે ચુકાદા માટે પૂરતો ડેટા (n ≥ 30) હતો; તેમાંથી **1** (milestone) random બાજુ કરતાં સારો નીકળ્યો — પણ તેનો PF 0.32 છે, એટલે random કરતાં ઓછું ગુમાવે છે, કમાતો નથી.
- 3 rule random ને હરાવી શક્યા નહીં → **INFO_ONLY** કર્યા (નીચે વિભાગ 6). બાકી બધા rule માં "Not enough data".

## 2. મુખ્ય આંકડા (headline)

| માપ | કિંમત |
|---|---|
| કુલ એલર્ટ (બધા દિવસ) | 1527 |
| entry એલર્ટ (P1/P2) | 1290 |
| પ્રીમિયમ પરથી માપ્યા | 933 |
| underlying પરથી માપ્યા | 285 |
| માપ્યા નહીં | 72 |
| 0-lot (₹25,000 માં 1 lot ન આવે) | 193 |
| +40% પહોંચ્યા | 7.3% |
| −30% SL | 17.4% |
| 2X | 0.1% |
| 5X | 0% |
| 2X સુધી median મિનિટ | 297 |
| ટ્રેડ (≥ 1 lot) | 740 |
| નેટ ₹ (ખર્ચ પછી) | −₹19,40,839 |
| PF (ખર્ચ પછી) | 0.23 |
| બધાનો random B0 / p95 / pct | 0.21 / 0.25 / 99.9 |

## 3. Rule પ્રમાણે (alert type)

| નામ | કુલ | entry (P1/P2) | પ્રીમિયમ માપ્યું | underlying માપ્યું | માપ્યું નહીં | 0-lot | +40% પહોંચ્યું | −30% SL | 2X | 5X | 2X સુધી મિનિટ (median) | PF (ખર્ચ પછી) | નેટ ₹ | random જોડી n | B0 PF | random p95 | rule નો pct | ચુકાદો |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| milestone (P1) | 715 | 715 | 706 | 0 | 9 | 161 | 8.6% | 15.2% | 0% | 0% | — | 0.32 | −₹10,43,926 | 309 | 0.31 | 0.4 | 99.3 | random કરતાં સારું (p95 ઉપર) |
| heavyWriting (P2) | 294 | 294 | 0 | 259 | 35 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | random કરતાં સારું નથી |
| trailExit (P3) | 153 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| volBurst (P2) | 135 | 135 | 115 | 0 | 20 | 26 | 2.6% | 12.2% | 0% | 0% | — | 0.12 | −₹2,53,784 | 50 | 0.15 | 0.25 | 67.2 | random કરતાં સારું નથી |
| lottery (P2) | 69 | 69 | 69 | 0 | 0 | 0 | 0% | 55.1% | 0% | 0% | — | 0 | −₹6,34,941 | 52 | 0 | 0 | 50 | random કરતાં સારું નથી |
| emaCross (P2) | 35 | 35 | 30 | 0 | 5 | 5 | 3.3% | 6.7% | 0% | 0% | — | 1.13 | ₹3,141 | 25 | 0.39 | 0.91 | 98.3 | Not enough data |
| posPremium (P3) | 25 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| events (P4) | 24 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| silentBuildup (P1) | 16 | 16 | 0 | 15 | 1 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| rateLimit (P5) | 14 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| oiWallShift (P2) | 11 | 11 | 0 | 11 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| writersCovering (P1) | 7 | 7 | 7 | 0 | 0 | 0 | 0% | 0% | 0% | 0% | — | 0 | −₹19,046 | 7 | 0.46 | 1.82 | 1.3 | Not enough data |
| squeezeBreakout (P2) | 6 | 6 | 5 | 0 | 1 | 1 | 60% | 20% | 20% | 0% | 297 | 1.94 | ₹8,744 | 3 | 0.82 | ∞ | 69.5 | Not enough data |
| ivCrush (P3) | 6 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| digest (—) | 3 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| dataHealth (P5) | 3 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| news (P4) | 3 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| banList (P4) | 2 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| oiWallSqueeze (P1) | 2 | 2 | 1 | 0 | 1 | 0 | 0% | 0% | 0% | 0% | — | 0 | −₹1,028 | 1 | 0 | 0 | 50 | Not enough data |
| eodReminder (P3) | 2 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| dayStop (P3) | 1 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| buzzHealth (P5) | 1 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |

**Underlying ચાલ** (side કે strike વગરના એલર્ટ — PF ખર્ચ વગરનો, કારણ કે કોઈ instrument નથી):

| rule | n | median |ચાલ| % | median ઉપર % | median નીચે % | signed n | PF | random B0 | p95 | pct | ચુકાદો |
|---|---|---|---|---|---|---|---|---|---|---|
| heavyWriting | 259 | 0.18 | 0.21 | -0.16 | 259 | 1.08 | 1 | 1.39 | 65.2 | random કરતાં સારું નથી |
| silentBuildup | 15 | 0.37 | 0.58 | -0.23 | 0 | — | — | — | — | Not enough data (દિશા નથી અથવા n < 30) |
| oiWallShift | 11 | 0.38 | 0.55 | -0.05 | 0 | — | — | — | — | Not enough data (દિશા નથી અથવા n < 30) |

## 4. Family / Priority / Score bucket પ્રમાણે

**Family**

| નામ | કુલ | entry (P1/P2) | પ્રીમિયમ માપ્યું | underlying માપ્યું | માપ્યું નહીં | 0-lot | +40% પહોંચ્યું | −30% SL | 2X | 5X | 2X સુધી મિનિટ (median) | PF (ખર્ચ પછી) | નેટ ₹ | random જોડી n | B0 PF | random p95 | rule નો pct | ચુકાદો |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| milestone | 715 | 715 | 706 | 0 | 9 | 161 | 8.6% | 15.2% | 0% | 0% | — | 0.32 | −₹10,43,926 | 309 | 0.31 | 0.39 | 99.5 | random કરતાં સારું (p95 ઉપર) |
| writing | 294 | 294 | 0 | 259 | 35 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | random કરતાં સારું નથી |
| vol | 135 | 135 | 115 | 0 | 20 | 26 | 2.6% | 12.2% | 0% | 0% | — | 0.12 | −₹2,53,784 | 50 | 0.15 | 0.26 | 62.8 | random કરતાં સારું નથી |
| lottery | 69 | 69 | 69 | 0 | 0 | 0 | 0% | 55.1% | 0% | 0% | — | 0 | −₹6,34,941 | 52 | 0 | 0 | 50 | random કરતાં સારું નથી |
| ema | 35 | 35 | 30 | 0 | 5 | 5 | 3.3% | 6.7% | 0% | 0% | — | 1.13 | ₹3,141 | 25 | 0.38 | 0.86 | 98.8 | Not enough data |
| silent | 16 | 16 | 0 | 15 | 1 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| wallshift | 11 | 11 | 0 | 11 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| covering | 7 | 7 | 7 | 0 | 0 | 0 | 0% | 0% | 0% | 0% | — | 0 | −₹19,046 | 7 | 0.46 | 1.82 | 1.4 | Not enough data |
| squeeze | 6 | 6 | 5 | 0 | 1 | 1 | 60% | 20% | 20% | 0% | 297 | 1.94 | ₹8,744 | 3 | 0.82 | ∞ | 68.4 | Not enough data |
| oiwall | 2 | 2 | 1 | 0 | 1 | 0 | 0% | 0% | 0% | 0% | — | 0 | −₹1,028 | 1 | 0 | 0 | 50 | Not enough data |

**Priority**

| નામ | કુલ | entry (P1/P2) | પ્રીમિયમ માપ્યું | underlying માપ્યું | માપ્યું નહીં | 0-lot | +40% પહોંચ્યું | −30% SL | 2X | 5X | 2X સુધી મિનિટ (median) | PF (ખર્ચ પછી) | નેટ ₹ | random જોડી n | B0 PF | random p95 | rule નો pct | ચુકાદો |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| P1 | 740 | 740 | 714 | 15 | 11 | 161 | 8.5% | 15% | 0% | 0% | — | 0.32 | −₹10,63,999 | 317 | 0.31 | 0.39 | 98.6 | random કરતાં સારું (p95 ઉપર) |
| P2 | 550 | 550 | 219 | 270 | 61 | 32 | 3.2% | 25.1% | 0.5% | 0% | 297 | 0.08 | −₹8,76,840 | 130 | 0.08 | 0.12 | 96.3 | random કરતાં સારું (p95 ઉપર) |
| P3 | 187 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| P4 | 32 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |
| P5 | 18 | 0 | 0 | 0 | 0 | 0 | — | — | — | — | — | — | — | 0 | — | — | — | Not enough data |

**Score bucket** (એલર્ટનો 1-10 score / strength; milestone, lottery, volBurst ને score નથી → "no score")

| નામ | કુલ | entry (P1/P2) | પ્રીમિયમ માપ્યું | underlying માપ્યું | માપ્યું નહીં | 0-lot | +40% પહોંચ્યું | −30% SL | 2X | 5X | 2X સુધી મિનિટ (median) | PF (ખર્ચ પછી) | નેટ ₹ | random જોડી n | B0 PF | random p95 | rule નો pct | ચુકાદો |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| no score | 954 | 954 | 896 | 26 | 32 | 188 | 7.5% | 17.9% | 0.1% | 0% | 297 | 0.22 | −₹19,24,934 | 415 | 0.2 | 0.25 | 99.8 | random કરતાં સારું (p95 ઉપર) |
| 9-10 | 305 | 305 | 17 | 250 | 38 | 4 | 5.9% | 11.8% | 0% | 0% | — | 0.7 | −₹6,681 | 13 | 0.58 | 1.68 | 62.1 | random કરતાં સારું નથી |
| 7-8 | 31 | 31 | 20 | 9 | 2 | 1 | 0% | 0% | 0% | 0% | — | 0.57 | −₹9,224 | 19 | 0.21 | 0.59 | 94.2 | Not enough data |

## 5. કેમ માપ્યા નહીં (unmeasured)

| કારણ | n |
|---|---|
| no underlying candle after the alert before square-off | 36 |
| no option candle after the signal before square-off | 30 |
| BLUESTARCO ATM CE not in the stored minute premiums (blast-watch ladder) | 1 |
| COLPAL ATM CE not in the stored minute premiums (blast-watch ladder) | 1 |
| PNB ATM CE not in the stored minute premiums (blast-watch ladder) | 1 |
| MAXHEALTH ATM CE not in the stored minute premiums (blast-watch ladder) | 1 |
| BOSCHLTD ATM PE not in the stored minute premiums (blast-watch ladder) | 1 |
| no premium in the 4 minutes up to the alert | 1 |

## 6. T38 — INFO_ONLY કરેલા rule (config/alerts.json, logged)

નિયમ: P3 સિવાયનો rule, n ≥ 30, અને ખર્ચ પછીનો PF random ના 95th percentile થી ઉપર **નથી** → INFO_ONLY. INFO_ONLY = rule ચાલુ રહે, log થાય, outcome માપાય, feed માં [INFO_ONLY] ટૅગ સાથે દેખાય; પણ toast / અવાજ / inbox નહીં અને P2 cap (30/દિવસ) માં ગણાય નહીં. random ને હરાવે ત્યારે પાછો ચાલુ.

| rule | P | n | PF | random B0 | random p95 | rule નો pct | આધાર |
|---|---|---|---|---|---|---|---|
| heavyWriting | P2 | 259 | 1.08 | 1 | 1.39 | 65.2 | underlying signed ચાલ (ખર્ચ વગર) vs random દિશા — heavyWriting ને side નથી, writing reading થી દિશા: CALL writing = નીચે, PUT writing = ઉપર |
| volBurst | P2 | 50 | 0.17 | 0.15 | 0.25 | 67.2 | પ્રીમિયમ PF ખર્ચ પછી vs random side |
| lottery | P2 | 52 | 0 | 0 | 0 | 50 | પ્રીમિયમ PF ખર્ચ પછી vs random side |

દરેક ફેરફાર data/alerts-engine/config-changes.jsonl માં છે: who = "owner order 2026-10-11 T38", reason માં n / PF / B0 / pct. config-guard: 0 findings.

**INFO_ONLY નથી કર્યા:** milestone (P1, n 309 જોડી) random ને હરાવે છે (pct 99.3, p95 0.4) પણ PF 0.32 → પૈસા ગુમાવે છે; owner નિર્ણય માટે મૂક્યું (APPROVALS સૂચન). emaCross (n 25), squeezeBreakout (3), writersCovering (7), silentBuildup / oiWallShift (દિશા નથી), oiWallSqueeze (1) → Not enough data. P3 / critical P5 ક્યારેય નહીં.

## 7. રીત (method)

- પ્રીમિયમ: index = data/opt-candles (1-min OHLC); stock = data/blast-watch/min (1-min LTP, o=h=l=c).
- reference = એલર્ટ પર લખેલો premium (fields.premium) — ન હોય તો એલર્ટ મિનિટનો છેલ્લો સંગ્રહેલો ભાવ. fill = reference + અડધો spread (bt-phase4-data.spreadPct) + 2 tick. માર્ગ = એલર્ટ મિનિટ પછીની candles (look-ahead નહીં).
- exit = Phase 4 simulator (bt-phase4-sim.js): SL −30%, +40% પર અડધું, target +60%, trail (underlying 5-min EMA21 / Supertrend 10,3), 15:15 square-off. lots = floor(₹25,000 ÷ (fill × lot)); 0 lot → multiples માપ્યા, ₹ નહીં. ખર્ચ = charges.js.
- +40% / 2X / 5X = entry પછી square-off સુધીનો સૌથી ઊંચો 1-min ભાવ ÷ fill (exit થી સ્વતંત્ર).
- random (B0) = એ જ મિનિટ, એ જ underlying, spot થી એ જ અંતર, CE/PE seeded સિક્કાથી; 2,000 draws; B0 = draws નો median PF; "random કરતાં સારું" = PF > p95.
- side હોય પણ strike ન હોય (emaCross stock, squeezeBreakout) → તે side નો ATM scorecard એ પસંદ કર્યો. writersCovering → covered contract (Phase 4 F5). side/strike બંને ન હોય → underlying ચાલ.
- n < 30 → "Not enough data".

## 8. મર્યાદા (ઈમાનદારીથી)

- બધું **એક જ સત્ર (2026-10-09)** પર છે. એક દિવસ = એક બજાર-મિજાજ; આ ચુકાદો કામચલાઉ છે, દર દિવસે ફરી ચલાવવો.
- એક જ contract ના ઘણા milestone (1.5X, 2X…) અલગ-અલગ ગણાય છે → overlapping; બુટસ્ટ્રેપ તેને સ્વતંત્ર માને છે, એટલે pct વધારે પડતો ચોક્કસ દેખાય.
- stock પ્રીમિયમ = દર મિનિટનો એક LTP (high/low નથી) → 2X/SL થોડા ઓછા પકડાય.
- index ના random બાજુમાં reference એ મિનિટની candle નો close છે (≤ 40 સેકન્ડ look-ahead, બંને બાજુ સરખું).
- heavyWriting નો ચુકાદો underlying પર છે (ખર્ચ વગર), પ્રીમિયમ પર નહીં — આ rule સ્વભાવે descriptive છે.

