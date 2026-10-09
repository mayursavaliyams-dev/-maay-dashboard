# Buy Low → Sell High (high-low mapping) — STEP 1 DISCOVER audit — 2026-10-09

(ફક્ત વાંચીને તપાસ કરી છે. કોઈ code, config કે data બદલ્યું નથી. Commit નથી કર્યું. Broker ને કોઈ call નથી કર્યો.
Live bot (:3000) અને warehouse (:3100) ના ફક્ત read-only GET API વાંચ્યા છે.)

પુરાવાના ગ્રેડ: **Verified** = code/data માં જાતે જોયું · **Measured** = ગણતરી કરી · **Estimated** · **Opinion** · **Unknown**. ક્યારેય ભેળવ્યા નથી.

---

## 1. Header

| વિગત | કિંમત |
|---|---|
| તારીખ | 2026-10-09 (શુક્રવાર, બજાર બંધ થયા પછી) |
| Run | Owner નું "STEP 1 — DISCOVER", Buy Low → Sell High strategy |
| Rail tabs | "Buy Low → Sell High" (`public/capture.html`) · "Buy Low — measured" (`public/buylow-research.html`) |
| Engine | `buylow-engine.js` — **OFF** (`data/config-overrides.json`: `"BUYLOW_ENGINE_ENABLED": false`, 2026-10-09 owner નો નિર્ણય, PROGRESS.md:81) |
| Instruments | Page: NIFTY / SENSEX / BANKNIFTY ના index options. Engine: **ફક્ત NIFTY** |

---

## 2. ટૂંકો જવાબ (5 લીટી)

1. **"Low" નો અર્થ દરેક જગ્યાએ અલગ છે.** Page માં "low" = option નો **આજનો (session) low**. Engine માં "low" = **છેલ્લા 30 ભાવ કરતાં નીચો ભાવ**, અને એ 30 ભાવ દર 5 સેકન્ડે લેવાય છે, એટલે ફક્ત **આશરે 2.5 મિનિટ** નો low. Backtest માં એ જ "30" નો અર્થ **30 મિનિટ** છે. ત્રણેય એક વસ્તુ નથી.
2. **Previous day / week / swing / ORB / pivot / CPR / OI wall — આમાંનું કંઈ જ "low" કે "high" નક્કી કરવામાં વપરાતું નથી.** OI ફક્ત page પરની એક note (SUPPORT/CONFLICT) છે.
3. **Paper engine: 44 trades, 9 જીત (20.5%), ચોખ્ખું −₹63,783, PF 0.21** (2026-09-15 થી 2026-10-09, 16 દિવસ, charges ગણીને). Backtest કહેતું હતું −₹36.4 એક trade, live આવ્યું **−₹1,449.6 એક trade** — લગભગ 40 ગણું ખરાબ.
4. **Page નો "Day's best" ભાગ સંપૂર્ણ hindsight છે** (દિવસ પૂરો થયા પછી જ low ખબર પડે). Page પોતે એ લખે છે ("HINDSIGHT · UPPER BOUND"). પણ "**Low→High accuracy %**" નામનો આંકડો આગાહી નથી — એ ફક્ત એટલું કહે છે કે અત્યાર સુધીમાં high, low પછી આવ્યો કે નહીં.
5. Rail પરનો **નારંગી ટપકું = "તમે અત્યારે આ page પર છો"**, અને **ગ્રે ટપકું = "Not wired" લેબલનું સાદું ટપકું**. બેમાંથી કોઈ engine ચાલુ/બંધ છે એ વાંચતું નથી.

---

## 3. ફાઈલોનો નકશો (file:line)

### 3a. Pages અને rail

| શું | ક્યાં | શું કરે છે |
|---|---|---|
| Rail entry 1 | `public/js/rail.js:67` | `/capture.html` — "Buy Low → Sell High", કોઈ `s` (subtitle) નથી |
| Rail entry 2 | `public/js/rail.js:68` | `/buylow-research.html` — "Buy Low — measured", `s: 'Not wired'` |
| ટપકાનો CSS | `public/js/rail.js:202-206` | `.agrail-status` = 7px ટપકું, લખાણ છુપું (`font-size:0`). રંગ: `blocked` લાલ, `paper` પીળો/નારંગી, `research` આસમાની, બાકી બધું **ગ્રે** |
| ટપકું બનાવવું | `public/js/rail.js:292` | class = subtitle નું lower-case. "Not wired" → class `not wired` → કોઈ નિયમ નથી → **ગ્રે** |
| નારંગી ટપકું | `public/js/rail.js:211` | `a.on::after` … `#ffc24b` = **જે page ખુલ્લું છે તેના પર** |
| Capture page | `public/capture.html` (818 લીટી) | બે view: "Day's best" (hindsight) અને "At the low now" (live) |
| ચેતવણી banner | `public/capture.html:101-105` | "Buying these lows was measured and it loses … −₹33.5 per trade" |
| Hindsight badge | `public/capture.html:109`, note `:189-198` | "HINDSIGHT · UPPER BOUND", "This is perfect hindsight, not a strategy" |
| Warehouse URL | `public/capture.html:246` | `WH = :3100` |
| `/wh/days` call | `public/capture.html:270` | દિવસોની યાદી |
| `/wh/capture` call | `public/capture.html:296` | hindsight rows |
| `/api/opt-at-low` call | `public/capture.html:464` | live view, દર 20 સેકન્ડે (`:437`) |
| "Low→High accuracy" | `public/capture.html:489` | TRUE / (TRUE + PENDING) |
| `/api/opt-at-low/verify` | `public/capture.html:713` | VERIFY badge |
| `/api/opt-at-low/accuracy` | `public/capture.html:778` | ACCURACY badge |
| Research page | `public/buylow-research.html:148` | ફક્ત `/api/buylow-research` વાંચે છે (backtest નાં જૂનાં આંકડા) |

### 3b. Server routes (`server.js`)

| Route / ભાગ | લીટી | નોંધ |
|---|---|---|
| `_optHL` (live H/L tracker) | `server.js:1000`, update `:1120`, disk `data/opthl` `:1258` | દરેક strike નો આજનો high/low |
| `/api/options/snapshot` | `server.js:3528` | Capture page તેને **વાપરતું નથી** (comment `capture.html:431-436`: broker ને call કરાવે છે) |
| Buylow engine બનાવવું | `server.js:4861-4866` | `new BuyLowEngine({ enabled: _strangleCfg.BUYLOW_ENGINE_ENABLED })` |
| `/api/buylow/status` | `server.js:4875` | engine નો હિસાબ + backtest સાથે સરખામણી |
| `/api/buylow/enable` (POST) | `server.js:4880-4904` | config-overrides માં લખે છે |
| Halt hook | `server.js:4526` | |
| `/api/buylow-research` | `server.js:10491` | `bt-buylow-trail.measured()` — **સ્થિર, 2026-09-09 નાં આંકડા** |
| Engine ને ભાવ આપવો | `server.js:13611` | ફક્ત `buylowEngine.update('NIFTY', …)` |
| Engine loop | `server.js:13656` | `setInterval(runBotEngine, 5000)` = **દર 5 સેકન્ડે** |
| Boot પર switch લાગુ | `server.js:14760` | |
| Sell plan (targets/stop) | `server.js:12452` | |
| Outcome ledger | `server.js:12559` | `data/opt-low-outcomes.json` |
| Retest / Setup / Buy-start | `server.js:12670`, `:12750`, `:12785` | |
| `/api/opt-at-low` | `server.js:12854` (PoP `:12908`, Truth `:12913`, accuracy `:13031`) | |
| `/api/opt-at-low/verify` | `server.js:13062` | candles સાથે H/L ની ચકાસણી |
| `/api/opt-at-low/accuracy` | `server.js:13175` | signal vs random entry |
| `/api/opt-at-low/calibration` | `server.js:13309` | |
| `/api/opt-at-low/outcomes` | `server.js:13353` | |

### 3c. બીજી module ફાઈલો

| ફાઈલ | લીટી | કામ |
|---|---|---|
| `buylow-engine.js` | 405 | Paper engine. Rule `:76-95`, entry `:239`, exit `:283-297`, backtest સરખામણી `:378` |
| `warehouse-derive.js` | `:62` | Hindsight "best buy-low → sell-high" દરેક strike માટે (1-minute candles પરથી) |
| `warehouse-api.js` | `:80-118`, `:121-122` | `/wh/capture`, `/wh/days` (port 3100) |
| `hl-resolve.js` | 190 | H/L ના 6 સ્ત્રોત માંથી કયો સાચો (docs/132) |
| `low-signal.js` | server `:2170`, `/api/low-signal` `:2180` | બીજું જૂનું rule: index નો session low ખરીદો, close સુધી રાખો (docs/095) |
| `option-atl.js` | — | Stock option નો "all time low" panel (docs/185) — આ strategy નો ભાગ નથી |

### 3d. Backtests અને docs

| ફાઈલ | શું માપ્યું |
|---|---|
| `bt-buylow-trail.js` | Engine જેવો જ rule, 38 દિવસના 1-minute option candles પર (docs/123) |
| `bt-buylow-slippage.js` | Bhavcopy પર slippage ladder — **entry = દિવસનો low (hindsight)** (`:12-15` પોતે લખે છે) |
| `bt-hl-audit.js` | Live H/L tracker vs candles (docs/130) |
| docs/095 | low-signal: 43 sessions, t = 1.99, significant નથી |
| docs/105 | 12 વર્ષ, 495,223 NIFTY contract-days નો base rate |
| docs/111 | "low થી કેટલા ઉપર ખરીદો તો કેટલું બચે" — hindsight curve |
| docs/112, 130, 132, 143, 173 | H/L data ની ગુણવત્તા (expiry દિવસે 57.5% legs ખોટા, નકલી ₹5 lows, વગેરે) |
| docs/123 | buy-low + trail backtest |
| docs/151, 152 | Engine ચાલુ થયું (2026-09-15), stop sweep |
| docs/216, `reports/paper-engines-audit-2026-10-09.md` | આજનું paper engines audit (buylow = PAUSE) |

---

## 4. "Low" અને "High" કેવી રીતે નક્કી થાય છે

| જગ્યા | "Low" એટલે | "High" એટલે | Timeframe | પહેલેથી ખબર પડે? |
|---|---|---|---|---|
| Capture — **Day's best** | એ દિવસના 1-minute candles માં, sell પહેલાંનો સૌથી નીચો low | એ low **પછી** નો સૌથી ઊંચો high | 1 minute, આખો દિવસ | **ના — hindsight.** દિવસ પૂરો થયા પછી જ ખબર પડે |
| Capture — **At the low now** | આજનો running session low (અત્યાર સુધીનો) | આજનો running session high | Live tick (દર ~poll) | હા, એ ક્ષણે ખબર છે. પણ low પછી તૂટી શકે |
| Buy-start (START / WATCH / AVOID) | એ જ session low; "low ની નજીક" = range માં 12% સુધી અથવા low થી 8% સુધી | Targets = low થી high તરફ 40% / 70% / 90%; stop = low − 2% | Live | હા |
| **Buylow engine** (paper) | છેલ્લા **30 poll** કરતાં નીચો ભાવ, અને પછીનો poll ઊંચો | High નથી વપરાતો; ફક્ત peak (ખરીદી પછીનો સૌથી ઊંચો ભાવ) | Poll = **5 સેકન્ડ** → 30 poll ≈ **2.5 મિનિટ** | હા |
| `bt-buylow-trail.js` | છેલ્લી **30 minute** ના close કરતાં નીચો close, અને પછીની minute ઊંચી | એ જ peak | **1 minute** | હા (causal) |
| docs/105, 111, `bt-buylow-slippage.js` | **દિવસનો low** (bhavcopy) | દિવસનો close | Daily | **ના — hindsight** |
| low-signal.js | Index નો session low | Close | 5-minute | — |

**જે વસ્તુઓ "low/high" માટે વપરાતી નથી (Verified, code માં શોધ્યું):** previous day high/low, week high/low, swing high/low, ORB, pivot / CPR, OI wall. OI ફક્ત same-strike CE/PE change-OI ની note (SUPPORT / CONFLICT / NEUTRAL) તરીકે છે, અને CONFLICT હોય તો buy-start ને AVOID કરે છે.

---

## 5. Entry, Exit, શું ખરીદે

| | Buylow engine (paper) | Capture page buy-start flag | Backtest `bt-buylow-trail` |
|---|---|---|---|
| શું | **Index option ખરીદે** (CE અથવા PE) | Option (ફક્ત flag, trade નહીં) | Option |
| Instrument | ફક્ત **NIFTY** (`server.js:13611`) | NIFTY / SENSEX / BANKNIFTY | Archive માં જે હોય તે બધા |
| Strike | જે legs ને signal આવ્યું તેમાંથી **ATM ની સૌથી નજીકનો** | દરેક strike | દરેક leg |
| Expiry | Chain ની ચાલુ (નજીકની) expiry | એ જ | Archive માં જે હોય |
| Premium | ₹20 – ₹400 | ઓછામાં ઓછો ₹10 (બદલી શકાય) | ₹20 – ₹400 |
| Entry | Low પછીનો પહેલો ઊંચો poll. 09:15 થી 15:00 | "START" = low ની નજીક + "probability" ≥ 75 | Low પછીની minute નો close |
| Size | 1 lot (NIFTY = 65), વધારી ન શકાય | — | 1 lot |
| Stop | Entry થી −25% | Low − 2% | −25% |
| Trail | +15% નફો થાય પછી, peak થી 15% નીચે | — | Grid: 15/15, 20/20, 30/30 … |
| Time exit | 15:20 | — | 15:20 |
| મર્યાદા | દિવસમાં 6 trades, ₹3,000 દૈનિક નુકસાન | — | નથી (દિવસમાં ~138 trades) |

---

## 6. પરિણામો (દરેક આંકડાનો સ્ત્રોત સાથે)

### 6a. Paper engine — `data/buylow-trades.json` (Measured, આજે ગણ્યું)

| આંકડો | કિંમત |
|---|---|
| સમયગાળો | 2026-09-15 → 2026-10-09, **16 trading દિવસ** |
| Trades (n) | **44** (NIFTY CE 26, PE 18). ખુલ્લી position: 0 (`data/buylow-open.json`) |
| જીત | 9 (**20.5%**) |
| Charges પહેલાં (gross) | **−₹60,979.75** (−₹1,385.9 એક trade) |
| Charges | ₹2,803.10 (₹63.7 એક trade) |
| **ચોખ્ખું (net, charges પછી)** | **−₹63,782.85** = **−₹1,449.6 એક trade** |
| **PF (charges પછી)** | **0.21** (charges પહેલાં 0.22) |
| સરેરાશ જીત / સરેરાશ હાર | +₹1,863 / −₹2,301 |
| Exit પ્રમાણે | STOP 27 (−₹75,669) · TRAIL 10 (+₹16,696) · TIME 7 (−₹4,809) |
| Live API | `/api/buylow/status` એ જ આંકડા આપે છે; `vsBacktest.status = COMPARABLE`, ફરક −₹1,413.2 એક trade |

સાદી ભાષામાં: **નુકસાન charges ને કારણે નથી.** Charges પહેલાં જ −₹60,980 છે. Stop વાળા trades જ આખું નુકસાન છે.

### 6b. Backtest — `bt-buylow-trail.js` / docs/123 (Measured, 2026-09-09, આજે ફરી ચલાવ્યો નથી)

| Variant | n | જીત % | Gross ₹ | Charges ₹ | Net ₹ | Net/trade | PF |
|---|---|---|---|---|---|---|---|
| **trail 15 / arm 15 (engine નો rule)** | **5,681** | **34.8%** | +117,224 | −323,852 | **−206,628** | **−36.4** | **0.92** |
| trail 20 / arm 20 | 5,256 | 32.6% | +57,735 | −299,885 | −242,150 | −46.1 | 0.90 |
| book +50% flat | 5,324 | 32.5% | −388,848 | −303,406 | −692,254 | −130.0 | 0.73 |
| Stop sweep નો સૌથી સારો (hard 10 / trail 10) | 10,037 | 33.0% | — | — | −182,340 | −18.2 | 0.94 |
| Brokerage ₹0 હોય તો (lookback 60) | 4,207 | — | — | — | — | +14.7 | 1.04 (t 0.52 = શૂન્ય જેવું) |

Data: 38 trading દિવસ (2026-09-09 એ પૂરા), 23,907 legs, 4.29M one-minute candles. **Spread ગણ્યો નથી**, stop હંમેશાં પહેલાં વાગે એમ માન્યું છે.

### 6c. Capture page ની "accuracy" (live API, આજે વાંચ્યું — Measured)

| આંકડો | કિંમત | સ્ત્રોત |
|---|---|---|
| Sessions | **14** (2026-09-11 → 2026-10-09). Gate 20 sessions — **હજુ પૂરો નથી** | `/api/opt-at-low/accuracy` |
| Signals | 4,204, જેમાંથી 1,505 ચકાસી ન શકાય |  |
| START: +1R સુધી પહોંચ્યું | n 18 · **33%** (CI 16–56) · random entry 28% · ફરક **+6** | |
| WATCH | n 118 · 21% · random 30% · ફરક **−8** | |
| AVOID | n 2,561 · 23% · random 31% · ફરક **−9** | |
| Calibration | 234 scored, hit 53.8%. **ઉલટું**: "probability" 10–19% વાળા 39/39 (100%) hit, 50–59% વાળા 2/33 (6%), 80–89% વાળા 0/7 | `/api/opt-at-low/calibration` |
| આજનું NIFTY "Low→High accuracy" | **44.9%** (31 TRUE / 38 PENDING) | `/api/opt-at-low?inst=NIFTY` |
| H/L ચકાસણી | NIFTY: **MISMATCH 4 / 176** · SENSEX VERIFIED 196 · BANKNIFTY VERIFIED 213 | `/api/opt-at-low/verify` |
| Hindsight ઉદાહરણ | 2026-10-09 NIFTY 22600 CE: ₹36.1 (09:15) → ₹115.85 (14:18) = +220.9% | `/wh/capture` |

### 6d. 12 વર્ષનો bhavcopy અભ્યાસ — docs/105, 111 (Measured, પણ **hindsight**)

| Entry | n | સરેરાશ | જીત % |
|---|---|---|---|
| દિવસના **low** પર ખરીદો (hindsight ceiling) | 465,400 | +21.4% | 95% |
| Low + 5% | 445,184 | +16.5% | 69% |
| Low + 40% | 192,202 | −0.2% | 32% |
| **Open પર ખરીદો** (કોઈ skill નહીં) | 465,400 | **+0.3%** | 43% |

Expiry દિવસે 56.6% near-ATM options પોતાના low પર જ બંધ થાય છે (docs/105).

### 6e. "Measured" એટલે શું?

| Tab | "Measured" નો અર્થ | Window |
|---|---|---|
| "Buy Low — measured" page | **ફક્ત backtest** (bt-buylow-trail), સ્થિર આંકડા. Live paper ledger આ page પર **દેખાતું નથી** | 38 દિવસ, 2026-09-09 સુધી |
| Engine `status()` | Backtest + live paper બંને, સરખામણી સાથે | Live 2026-09-15 → 10-09 |
| Capture page ACCURACY badge | Live signals ને પછીના candles સામે ચકાસ્યા (paper, costs વગર) | 14 sessions |

---

## 7. ચેતવણીઓ — look-ahead, costs, અને નવી મળેલી ખામીઓ

### 7a. Look-ahead (ભવિષ્યનો ડેટા) અને costs

| # | શું | Look-ahead? | Costs? | ગ્રેડ |
|---|---|---|---|---|
| L1 | Capture "Day's best" (`warehouse-derive.js:62`) | **હા — પૂરું hindsight.** Low અને high બંને દિવસ પછી જ ખબર પડે. Page પોતે "HINDSIGHT · UPPER BOUND" લખે છે, પણ default view એ જ છે અને % પ્રમાણે ક્રમ (+220%) આપે છે | ના | Verified |
| L2 | "Low→High accuracy %" (`server.js:12913`, `:13031`; `capture.html:489`) | Look-ahead નથી, પણ **આગાહી પણ નથી**: "TRUE" = અત્યાર સુધી high, low પછી આવ્યો. એ ભૂતકાળનું વર્ણન છે, "accuracy" નામ ભ્રમ ઊભો કરે છે | — | Verified |
| L3 | docs/105, 111, `bt-buylow-slippage.js` | **હા — entry = દિવસનો low.** ફાઈલ પોતે સ્વીકારે છે (`bt-buylow-slippage.js:12-15`, docs/111) | Charges હા | Verified |
| L4 | `bt-buylow-trail.js` | **ના** — low ફક્ત પાછલા candles પરથી, entry પછીની minute ના close પર | Charges હા, **spread ના**; stop ભાવ પર જ fill (gap નહીં) | Verified |
| L5 | Accuracy / calibration API | ના (signal પછીના candles જ) | **ના** — ફક્ત "ભાવ અડ્યો" ગણે છે, fill/spread/charges નહીં | Verified |
| L6 | "probability" / "Past PoP" (`server.js:12908`) | — | — | હાથે બનાવેલું સૂત્ર (25 + …), માપેલું નથી. Calibration ઉલટું બતાવે છે | Measured |

### 7b. નવી મળેલી ખામીઓ (આ audit માં)

| # | ખામી | પુરાવો | ગ્રેડ |
|---|---|---|---|
| **F1** | **Engine અને backtest નો "30" અલગ છે.** Engine: 30 poll × 5 સેકન્ડ ≈ **2.5 મિનિટ** નો low (`buylow-engine.js:76`, `server.js:13656`). Backtest: **30 મિનિટ** (`bt-buylow-trail.js:78`). એટલે live engine backtest વાળો rule ચલાવતું જ નથી | Ledger: 44 માંથી **16 trades 09:45 પહેલાં** (સૌથી વહેલો 09:17) — backtest નો rule 09:45 પહેલાં entry લઈ જ ન શકે. આ 16 નું નુકસાન −₹29,914 (કુલ ના 47%). બાકીના 28 પણ −₹33,869 | Verified (code) + Measured (ledger) |
| **F2** | **₹3,000 દૈનિક નુકસાન મર્યાદા અને 6 trades ની મર્યાદા memory માં જ છે**; restart પછી શૂન્ય થઈ જાય (`buylow-engine.js:153`, `_load` આજના trades ફરી ગણતું નથી) | દિવસનું નુકસાન −₹3,000 પહોંચ્યા **પછી** પણ **9 trades ખુલ્યા, 5 દિવસે** (09-17, 09-21, 09-22, 09-28, 09-30), એ 9 નું નુકસાન −₹8,199. 2026-09-30: બે trades પછી દિવસ −₹5,603 હતો, છતાં 4 વધુ ખુલ્યા; દિવસ **−₹12,318**. Restart થયો હતો એ સાબિત નથી | Verified (code), Measured (ledger), કારણ Unknown |
| **F3** | **એક position બે રાત ખુલ્લી રહી.** 2026-09-22 13:03 ખોલી, 2026-09-24 09:15 બંધ. 15:20 નો TIME exit ચાલ્યો નહીં | Exit ₹373, જ્યારે trail stop ₹424.66 હતો (gap) | Measured |
| **F4** | Stop પર live fill ખરાબ: STOP exits સરેરાશ **−26.2%** (rule −25%), સૌથી ખરાબ **−36.5%** | 27 STOP trades | Measured |
| **F5** | Engine નો સંદેશ ખોટો: `buylow-engine.js:399` હંમેશાં લખે છે "live coming out BETTER is the surprising direction", ભલે live **ખરાબ** હોય | Live API નો `vsBacktest.note` | Verified |
| **F6** | બે અલગ "measured" આંકડા: capture banner **−₹33.5** (lookback 60 વાળી row, `capture.html:102`) vs engine **−₹36.4** (lookback 30) | | Verified |
| **F7** | Backtest ફરી એ જ રીતે ચલાવી ન શકાય: `data/opt-candles` માં હવે 40 ફાઈલો (2026-08-11 → 10-09) છે; 38 દિવસનો મૂળ archive (2026-09-09 સુધી) તેની શરૂઆત **Unknown** | | Verified |
| **F8** | Rail ટપકાં engine ની સ્થિતિ વાંચતાં નથી: નારંગી = ખુલ્લું page (`rail.js:211`), ગ્રે = "Not wired" નું સ્થિર ટપકું (`rail.js:68`, `:202`, `:292`). "Not wired" લખાણ પણ છુપું છે (`font-size:0`) | | Verified |
| F9 | "Buy Low — measured" page પર live paper ledger (−₹63,783) દેખાતું જ નથી; ફક્ત 2026-09-09 નું backtest | `buylow-research.html:148` | Verified |
| F10 | H/L data: NIFTY આજે 4/176 strikes candles સાથે મેળ નથી ખાતા; docs/130 એ expiry દિવસે 57.5% legs ખોટા માપ્યા હતા | `/api/opt-at-low/verify` | Measured |

### 7c. Live 40 ગણું ખરાબ કેમ? (Opinion, ક્રમ પ્રમાણે)

1. F1 — live engine 2.5 મિનિટનો "low" ખરીદે છે, જે ખુલવાના સમયના ઉછાળામાં સહેલાઈથી તૂટે છે (Verified કે 16 trades 09:45 પહેલાં).
2. n = 44, 16 દિવસ — નાનો નમૂનો; એક ખરાબ સમયગાળો પણ હોઈ શકે.
3. Backtest બધા instruments નો સરવાળો છે (ઘણા નાના lot), live ફક્ત NIFTY 65 lot — એક trade નું ₹ જોખમ ઘણું મોટું.
4. Stop slippage (F4) — નાનું કારણ.

---

## 8. ચકાસ્યા વગરનું, અને આગળનું પગલું

**Unverified / Unknown:**
- 2026-09-30 એ restart થયો હતો કે નહીં (F2 નું કારણ) — logs ત્યાં સુધીના નથી.
- Backtest ના 38 દિવસની શરૂઆતની તારીખ.
- Live engine ના poll ખરેખર દર 5 સેકન્ડે આવ્યા કે નહીં (chain fetch નિષ્ફળ જાય તો sample ખૂટે) — skip counters restart સાથે ભૂંસાય છે.
- Backtest આજે ફરી ચલાવ્યું નથી; docs/123 નાં આંકડા જ લખ્યા છે.

**ભલામણ કરેલું આગળનું પગલું (owner નો નિર્ણય):**
1. Engine **OFF જ રાખો** — backtest અને live બંને નુકસાન બતાવે છે.
2. જો ફરી forward-test કરવો હોય, તો પહેલાં F1 સુધારો (lookback ને **મિનિટ** માં, backtest જેવો), F2 (દૈનિક મર્યાદા ledger પરથી ફરી ગણો), F3 (boot પર જૂની તારીખની position નો નિર્ણય), F5 (સંદેશ).
3. Capture page પર "Low→High accuracy" નું નામ બદલીને "High after low (so far)" જેવું રાખવું, જેથી આગાહી જેવું ન લાગે; default view hindsight ન રાખવો.
4. "Buy Low — measured" page પર live paper હિસાબ (n 44, −₹63,783, PF 0.21) પણ બતાવવો.

> માહિતી માટે છે, રોકાણ સલાહ નથી.
