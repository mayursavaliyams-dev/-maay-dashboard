# Phase 2 ચકાસણી — 2026-10-12 (સોમવાર)

**ટૂંકમાં:** બોટ live જે candle જાતે બનાવે છે (option candles, ema-cross 5-મિનિટ candles) તે Dhan ના સત્તાવાર 1-મિનિટ candle સાથે **મેળ ખાતા નથી**. કારણ એ છે કે બોટ દરેક trade નથી જોતો, થોડી-થોડી સેકન્ડે ભાવનો નમૂનો (sample) લે છે. એટલે High/Low સાંકડા રહે છે અને close પણ છેલ્લા trade નો નથી હોતો. **EMA scanner ના signal repaint થતા નથી** (2216 માંથી 0). કારણ: scanner Dhan નો સત્તાવાર ઇતિહાસ વાપરે છે. પણ **ema-cross (ORB) ના 124 stock alert માંથી 25 નો candle અને 18 ની EMA બાજુ સત્તાવાર ડેટા સાથે અલગ પડી**.

કુલ પરિણામ: **FAIL** (5 માંથી 1 check પૂરો PASS, એટલે કે C5 EMA-scanner ભાગ).

- સાધન: `node tools/phase2-verify-day.js --day 2026-10-12` (પેપર / માત્ર વાંચવાનું; `data/` માં કંઈ લખતું નથી)
- મશીન માટે પરિણામ: `reports/phase2-verify-2026-10-12.json`. સત્તાવાર option bars ની cache: `reports/phase2-official-opt-2026-10-12.json`
- Dhan calls: 42 (આજે 16:26–16:27 IST, governed `dhan-history` lane, gap ≥ 1500 ms, Upstox fallback બંધ). આ વખતે ફરી ચલાવ્યું ત્યારે **0 નવા calls**. કુલ 42, મર્યાદા 100.

## 1. પાસ થવાની શરત (તુલના પહેલાં નક્કી કરેલી: docs/198 §34/§41, PROMPT-OPTION-SYSTEM Phase 2, TASKS T47)

| Check | શરત |
|---|---|
| C1 OHLC | મેળ ખાતા candles માંથી ≥ 99 % માં O, H, L, C ચારેય 1 tick (0.05) ની અંદર |
| C2 Volume | ≥ 99 % candles માં volume 2 % ની અંદર |
| C3 Missing/Extra | ખૂટતા ≤ 1 % અને વધારાના ≤ 1 % |
| C4 સમય-છાપ | 100 % candle 09:15 grid પર; card માં barEnd = barT+tf, id-સમય = barEnd, calc/emit ક્રમ સાચો; 0 duplicate id |
| C5 Repaint | 0 signal એવા કે જેનો candle પછીથી બદલાયો (close > 1 tick ફરક, અથવા સત્તાવાર candle પર cross ગાયબ કે ઊલટો) |

## 2. Candle સરખામણી (સ્ત્રોત × timeframe)

| સ્ત્રોત (live બનેલા) | TF | સાધન | candles | C1 OHLC % | close % | range ની અંદર % | C2 Vol % | ખૂટતા | વધારાના | grid % |
|---|---|---|---|---|---|---|---|---|---|---|
| Stock 5m (ema-cross, provider tag `upstox`) | 5m | 20 stocks | 1440 | **30.5** ❌ | 72.0 | 96.3 | **92.0** ❌ | 0 | 0 | 100 |
| Index option (opt-candles) | 1m | 22 legs | 6624 | **0.6** ❌ | 13.9 | 98.5 | નોંધાયું નથી | **1626 (19.7 %)** ❌ | 0 | 100 |
| Index option (opt-candles) | 3m | 22 legs | 2516 | **0.2** ❌ | 12.2 | 98.8 | નોંધાયું નથી | **234 (8.5 %)** ❌ | 0 | 100 |
| Index option (opt-candles) | 5m | 22 legs | 1650 | **0.1** ❌ | 9.0 | 98.7 | નોંધાયું નથી | 0 | 0 | 100 |
| Index option (opt-candles) | 15m | 22 legs | 550 | **0.0** ❌ | 6.5 | 98.5 | નોંધાયું નથી | 0 | 0 | 100 |
| Stock option 5m (ema-cross) | 5m | 20 legs | 1500 | **75.9** ❌ | 94.0 | 97.4 | **89.5** ❌ | 0 | 0 | 100 |
| Index spot (scanner) | 1/3/5/15m | 5 indices | — | ડિસ્ક પર સાચવાતું નથી, સરખાવી ન શકાય | — | — | — | — | — | — |
| Equity 15:15–15:29 (tail) | 1m | 213 | — | Dhan આ મિનિટો આપતું જ નથી, સરખાવી ન શકાય | — | — | — | — | — | — |

Legs: NIFTY ATM±2 (13-Oct expiry), BANKNIFTY ATM±1 (27-Oct), SENSEX ATM±1 (15-Oct), CE+PE. ATM 12:00 ના સત્તાવાર spot પરથી પસંદ કર્યા. Stock options = પહેલા 10 stocks ના ATM CE/PE.

**Tick-path (blast-watch દર મિનિટે 1 ભાવ, 20 stocks):** 7220 નમૂનામાંથી 7215 સત્તાવાર range ની અંદર (99.93 %). Volume windows 440 માંથી 340 (77.3 %) 2 % ની અંદર ❌.

### ખરાબ ક્યાં છે (instrument મુજબ)
- **SENSEX options 1m:** દિવસમાં 375 ને બદલે માત્ર 104 candle. સવારે 09:15 થી 10:05 સુધી દર 5 મિનિટે એક જ નમૂનો હતો (78 ગાબડાં). NIFTY / BANKNIFTY માં 0 ગાબડું.
- **NIFTY options:** close મેળ 4–13 %; BANKNIFTY 18–38 %; SENSEX 1–5 %.
- **Stock 5m:** ITC 73.6 % અને WIPRO 86.1 % સૌથી સારા; RELIANCE, TCS, LT અને TITAN માત્ર 8.3 %.
- દાખલો (NIFTY 22350 CE, 10:56): બોટ `146 / 146 / 144.85 / 144.85`, સત્તાવાર `149.55 / 150.4 / 142.6 / 144.85`. Close સરખો છે, પણ open/high/low નમૂના વચ્ચે ચૂકાઈ ગયા. 1 મિનિટ આગળ કે પાછળ ખસેડીને જોયું તો મેળ વધુ બગડે છે (0 %). એટલે આ ઘડિયાળનો ફરક નથી, **નમૂના લેવાની (sampling) પદ્ધતિનો ફરક છે**.
- "range ની અંદર" 98.5 % છે, 100 % નથી. લગભગ 1.5 % candles માં બોટનો ભાવ સત્તાવાર high/low ની બહાર ગયો. આ વધુ તપાસ માંગે છે (feed નો ભાવ, કે minute boundary પાસેનો નમૂનો).

## 3. સમય-છાપ (C4): EMA scanner cards

| માપ | પરિણામ |
|---|---|
| cards | 2216 |
| 09:15 grid પર | 2216 / 2216 ✅ |
| barEnd = barT + tf | 2216 / 2216 ✅ |
| id-સમય = barEnd | 2216 / 2216 ✅ |
| calcStart ≥ barEnd | 2216 / 2216 ✅ |
| emitted ≥ calcEnd | 2216 / 2216 ✅ |
| duplicate id | **54** (બધા એકસરખી સામગ્રી ધરાવતી બેવડી પંક્તિઓ, દા.ત. `IDFCFIRSTB_3M_…09:45…_BULL ×2`) ❌ |
| `late` નિશાનવાળા cards | 1175 (માત્ર નોંધ માટે; શરતમાં ગણાતું નથી) |

Live બનેલા બધા candle (C1 ના તમામ સ્ત્રોત) 100 % grid પર છે ✅.

## 4. Repaint (C5)

| Signal સ્ત્રોત | ચકાસ્યા | fired (ELIGIBLE/WATCH) | candle/close બદલાયો | cross ગાયબ | cross ઊલટો | પરિણામ |
|---|---|---|---|---|---|---|
| EMA scanner cards (equity 3/5/15m, index 3/5/15m) | 2216 | 108 | 0 | 0 | 0 | **PASS** ✅ (EMA મહત્તમ ફરક 4×10⁻¹⁰ %) |
| ema-cross stock alerts (live 5m candle પર) | 124 | 124 | **25** | — | **18** (EMA9/21 ક્રમ ઊલટો) | **FAIL** ❌ |
| ema-cross option alerts | 11 (1807 માંથી જેના સત્તાવાર bars છે) | 11 | **1** (AXISBANK 1250 PE 09:35: 25.95 vs 25.65) | — | — | **FAIL** ❌ |

દાખલા: NESTLEIND 09:45 CALL (ema9 1329.29, સત્તાવાર 1336.18, ક્રમ ઊલટો); GODREJPROP 11:35 CALL (close 1555.9 vs 1555.7, ક્રમ ઊલટો).

## 5. PASS / FAIL સારાંશ

| Check | Stock 5m | Index opt 1m | 3m | 5m | 15m | Stock opt 5m | Scanner cards | **કુલ** |
|---|---|---|---|---|---|---|---|---|
| C1 OHLC ≥ 99 % | FAIL | FAIL | FAIL | FAIL | FAIL | FAIL | (close 100 %) | **FAIL** |
| C2 Volume ≥ 99 % | FAIL | N/A* | N/A* | N/A* | N/A* | FAIL | — | **FAIL** |
| C3 Missing/Extra ≤ 1 % | PASS | FAIL (SENSEX) | FAIL | PASS | PASS | PASS | — | **FAIL** |
| C4 સમય-છાપ | PASS | PASS | PASS | PASS | PASS | PASS | FAIL (54 dup ids) | **FAIL** |
| C5 Repaint = 0 | — | — | — | — | — | — | PASS (0/2216) | ema-cross FAIL (25/124) → **FAIL** |

\* opt-candles માં volume સાચવાતું જ નથી, એટલે માપી શકાય નહીં.

## 6. અર્થ (સાદી ભાષામાં)

1. **EMA scanner ભરોસાપાત્ર છે.** તેના signal Dhan ના સત્તાવાર candle પર બને છે, તેથી પાછળથી બદલાતા નથી.
2. **બોટના જાતે બનાવેલા candles (opt-candles, ema-cross 5m) "નમૂના candles" છે, સાચા candles નથી.** તે high/low ચૂકી જાય છે. એટલે તેના પરથી High-Low, ATL અથવા ema-cross alert નો નિર્ણય લેવો જોખમી છે. ema-cross ના 124 માંથી 18 alert માં સત્તાવાર candle પર EMA ની બાજુ જ ઊલટી હતી.
3. **SENSEX options ની સવાર ખાલી છે** (09:15–10:05 દર 5 મિનિટે 1 નમૂનો). જ્યાં chain ની ગતિ મર્યાદિત છે, ત્યાં 1-મિનિટ SENSEX option નિર્ણય ન લેવો.
4. આગળનું સૂચન (બીજા owner ની ફાઇલો; આ task માં કોઈ ફેરફાર કર્યો નથી): ema-cross અને opt-candles ના નિર્ણય માટે candle બંધ થયા પછી સત્તાવાર Dhan 1-મિનિટ bar થી ફરી ખાતરી કરવી (scanner જેવું), અથવા ત્યાં સુધી તેમને INFO_ONLY રાખવા. Duplicate card ids માટે S1 card-writer માં dedupe કરવું.

Evidence ગ્રેડ: Measured (એક જ દિવસ, 20 stocks + 42 option legs). એક દિવસ પરથી કાયમી દર નક્કી ન કરવો.

## સુધારો (T80, 2026-10-12 22:5x, S1)

**54 "duplicate card ids" ખરેખર duplicate નહોતા.** Scanner દરેક ELIGIBLE/WATCH card પછી એ જ id ની બીજી લીટી (`_update`) લખે છે, જેમાં માત્ર option pick ઉમેરાય છે. Verify સાધન દરેક લીટીને card ગણતું હતું. સાચી ગણતરી: 2216 લીટી = 2162 card + 54 pick લીટી. એક જ id ની બે event લીટી: 0. Restart પછી ફરી લખાયેલું: 0. બે timeframe નો એક id: 0. સાધન સુધાર્યું (`cardLedger`), ફરી ચલાવ્યું (0 Dhan calls): C4 scanner cards હવે **PASS** (2162/2162, duplicate 0). Repaint `fired` 108 નહીં પણ 54 (બેવડી ગણતરી હતી). બાકીના FAIL (C1, C2, C3, ema-cross repaint) બદલાયા નથી. વિગત: docs/198 §63.
