# રોજનો Stock Backtest Report

સમય: 15/11/2026, 18:34:56 IST | સમયગાળો: 2026-11-06 થી 2026-11-13

સ્થિતિ: **PRICE_REPLAY_COMPLETE_OPTION_PNL_UNAVAILABLE** · હાલના નિયમોથી જૂના dataનો અભ્યાસ · કોઈ trade નથી.

| દિવસ | Stocks | મળેલા 1m candles | અધૂરા minutes | EMA + ST matches | One-side ફેરફાર |
|---|---:|---:|---:|---:|---:|
| 2026-11-06 | 218/218 | 78480 | 0 | 2048 | 421 |
| 2026-11-09 | 218/218 | 78480 | 0 | 2408 | 436 |
| 2026-11-11 | 218/218 | 78480 | 0 | 2306 | 555 |
| 2026-11-12 | 218/218 | 78480 | 0 | 2309 | 434 |
| 2026-11-13 | 218/218 | 78480 | 0 | 2205 | 548 |

માપેલો સમય: 09:15–15:15 IST (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી; આખા 15:30 સુધીના sessionનો દાવો નથી.
Stocks = આ અભ્યાસના સમયગાળામાં સંપૂર્ણ ભાવ/volume coverageવાળા / અભ્યાસના સભ્યો. Membership અથવા warm-upની ખામી diagnosticsમાં અલગ છે.

| અભ્યાસ | પછીનો સમય | માપેલા / કુલ | દિશા પ્રમાણે સરેરાશ stock ફેરફાર |
|---|---:|---:|---:|
| EMA9/21 + ST10/2 | 9 મિનિટ | 10928/11276 | +0.010% |
| EMA9/21 + ST10/2 | 18 મિનિટ | 10573/11276 | +0.021% |
| One-side ફેરફાર | 9 મિનિટ | 2303/2394 | +0.018% |
| One-side ફેરફાર | 18 મિનિટ | 2225/2394 | +0.024% |

**આ stock ભાવનો ફેરફાર છે. CALL/PUTનો નફો, ખર્ચ બાદનું પરિણામ કે win rate નથી.** એકબીજા સાથે overlap થતાં observations સ્વતંત્ર trades નથી.

```text
જૂના 1m candles → બંધ થયેલા 3m candles → EMA9/21 + ST10/2
  ↑ UP match   → CALL અભ્યાસ → નિર્ણય પછીના પ્રથમ minute openથી +9/+18m stock ફેરફાર
  ↓ DOWN match → PUT અભ્યાસ  → નીચેનો stock ફેરફાર હકારાત્મક ગણાય
  ? gap / unknown eligibility / ban → WAIT
  exact option bid–ask મળ્યા નથી → option P&L: ડેટા મળ્યો નથી
```

સ્કોર નિયમો મળ્યાનો પુરાવો છે, જીતવાની સંભાવના નથી. આ જૂના signals છે; અત્યારે ખરીદવાની સલાહ નથી.

| છેલ્લાં 20 ઐતિહાસિક matches | IST સમય | અભ્યાસ | પુરાવા score /10 |
|---|---|---|---:|
| FORCEMOT | 13/11/2026, 15:12:05 IST | CALL | 10 |
| GODREJCP | 13/11/2026, 15:12:05 IST | CALL | 10 |
| HINDALCO | 13/11/2026, 15:12:05 IST | CALL | 10 |
| HINDZINC | 13/11/2026, 15:12:05 IST | CALL | 10 |
| IDEA | 13/11/2026, 15:12:05 IST | CALL | 10 |
| JSWSTEEL | 13/11/2026, 15:12:05 IST | CALL | 10 |
| KALYANKJIL | 13/11/2026, 15:12:05 IST | CALL | 10 |
| LAURUSLABS | 13/11/2026, 15:12:05 IST | CALL | 10 |
| LODHA | 13/11/2026, 15:12:05 IST | CALL | 10 |
| LTM | 13/11/2026, 15:12:05 IST | CALL | 10 |
| NAVINFLUOR | 13/11/2026, 15:12:05 IST | PUT | 10 |
| NMDC | 13/11/2026, 15:12:05 IST | CALL | 10 |
| OBEROIRLTY | 13/11/2026, 15:12:05 IST | PUT | 10 |
| RVNL | 13/11/2026, 15:12:05 IST | CALL | 10 |
| SAIL | 13/11/2026, 15:12:05 IST | CALL | 10 |
| SUPREMEIND | 13/11/2026, 15:12:05 IST | CALL | 10 |
| TIINDIA | 13/11/2026, 15:12:05 IST | PUT | 10 |
| TITAN | 13/11/2026, 15:12:05 IST | CALL | 10 |
| VMM | 13/11/2026, 15:12:05 IST | CALL | 10 |
| WIPRO | 13/11/2026, 15:12:05 IST | PUT | 10 |

| WAITનું કારણ | નિર્ણયોની સંખ્યા |
|---|---:|
| Fewer than five of six closes move in the direction | 100103 |
| Fewer than four of six candles have directional highs and lows | 93881 |
| Movement efficiency is below 0.65 | 93146 |
| Last three closes are not on the directional side of VWAP | 50566 |
| EMA9/21 alignment and slopes do not confirm the direction | 45370 |
| Pullback exceeds 35% of the seven-candle range | 40026 |
| Six-step net movement is smaller than 0.5 ATR | 35175 |
| F&O eligibility timestamp is stale or invalid | 5668 |
| Seven completed session candles are required | 4340 |
| NO_CHASE: price has moved more than 4% from the session open | 3588 |
| NO_CHASE: price is more than 2 ATR from EMA9 | 2477 |
| No net directional movement | 1875 |
| Stock is in the current F&O ban list | 569 |

WAITના કારણો overlap થઈ શકે; આ અલગ-અલગ tradesની ગણતરી નથી.
મર્યાદા: downloaded REST candles પાછળથી સુધરેલા હોઈ શકે. મૂળ live alert પહોંચ્યો હતો તેનો આ પુરાવો નથી. Eligibility મળવાના સમય પહેલાં WAIT. હાલના entry/risk gatesની સંપૂર્ણ trade simulation નથી.

Excluded sessions: 2026-11-15 NON_TRADING_DAY; 2026-11-14 NON_TRADING_DAY; 2026-11-10 NON_TRADING_DAY; 2026-11-08 SPECIAL_SESSION_EXCLUDED; 2026-11-07 NON_TRADING_DAY
Input diagnostics: {"status":"COMPLETE_INPUTS","membership":[{"day":"2026-11-06","path":"data/fo-eligibility/2026-11-06.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-06T04:52:46.065Z"},{"day":"2026-11-09","path":"data/fo-eligibility/2026-11-09.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-09T03:29:16.767Z"},{"day":"2026-11-11","path":"data/fo-eligibility/2026-11-11.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-11T03:14:52.941Z"},{"day":"2026-11-12","path":"data/fo-eligibility/2026-11-12.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-12T03:57:20.377Z"},{"day":"2026-11-13","path":"data/fo-eligibility/2026-11-13.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-13T02:59:04.371Z"}],"caches":[{"symbol":"360ONE","path":"data/ema-scanner/warm/360ONE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ABB","path":"data/ema-scanner/warm/ABB.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ABCAPITAL","path":"data/ema-scanner/warm/ABCAPITAL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ADANIENSOL","path":"data/ema-scanner/warm/ADANIENSOL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ADANIENT","path":"data/ema-scanner/warm/ADANIENT.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ADANIGREEN","path":"data/ema-scanner/warm/ADANIGREEN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ADANIPORTS","path":"data/ema-scanner/warm/ADANIPORTS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ADANIPOWER","path":"data/ema-scanner/warm/ADANIPOWER.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ALKEM","path":"data/ema-scanner/warm/ALKEM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"AMBER","path":"data/ema-scanner/warm/AMBER.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"AMBUJACEM","path":"data/ema-scanner/warm/AMBUJACEM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ANANDRATHI","path":"data/ema-scanner/warm/ANANDRATHI.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ANGELONE","path":"data/ema-scanner/warm/ANGELONE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"APLAPOLLO","path":"data/ema-scanner/warm/APLAPOLLO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"APOLLOHOSP","path":"data/ema-scanner/warm/APOLLOHOSP.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ASHOKLEY","path":"data/ema-scanner/warm/ASHOKLEY.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ASIANPAINT","path":"data/ema-scanner/warm/ASIANPAINT.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ASTRAL","path":"data/ema-scanner/warm/ASTRAL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ATHERENERG","path":"data/ema-scanner/warm/ATHERENERG.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"AUBANK","path":"data/ema-scanner/warm/AUBANK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"AUROPHARMA","path":"data/ema-scanner/warm/AUROPHARMA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"AXISBANK","path":"data/ema-scanner/warm/AXISBANK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BAJAJ-AUTO","path":"data/ema-scanner/warm/BAJAJ-AUTO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BAJAJFINSV","path":"data/ema-scanner/warm/BAJAJFINSV.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BAJFINANCE","path":"data/ema-scanner/warm/BAJFINANCE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BANDHANBNK","path":"data/ema-scanner/warm/BANDHANBNK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BANKBARODA","path":"data/ema-scanner/warm/BANKBARODA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BANKINDIA","path":"data/ema-scanner/warm/BANKINDIA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BDL","path":"data/ema-scanner/warm/BDL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BEL","path":"data/ema-scanner/warm/BEL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BHARATFORG","path":"data/ema-scanner/warm/BHARATFORG.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BHARTIARTL","path":"data/ema-scanner/warm/BHARTIARTL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BHEL","path":"data/ema-scanner/warm/BHEL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BIOCON","path":"data/ema-scanner/warm/BIOCON.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BLUESTARCO","path":"data/ema-scanner/warm/BLUESTARCO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BOSCHLTD","path":"data/ema-scanner/warm/BOSCHLTD.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BPCL","path":"data/ema-scanner/warm/BPCL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BRITANNIA","path":"data/ema-scanner/warm/BRITANNIA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"BSE","path":"data/ema-scanner/warm/BSE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CAMS","path":"data/ema-scanner/warm/CAMS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CANBK","path":"data/ema-scanner/warm/CANBK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CDSL","path":"data/ema-scanner/warm/CDSL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CGPOWER","path":"data/ema-scanner/warm/CGPOWER.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CHOLAFIN","path":"data/ema-scanner/warm/CHOLAFIN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CIPLA","path":"data/ema-scanner/warm/CIPLA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"COALINDIA","path":"data/ema-scanner/warm/COALINDIA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"COCHINSHIP","path":"data/ema-scanner/warm/COCHINSHIP.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"COFORGE","path":"data/ema-scanner/warm/COFORGE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"COLPAL","path":"data/ema-scanner/warm/COLPAL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CONCOR","path":"data/ema-scanner/warm/CONCOR.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"COROMANDEL","path":"data/ema-scanner/warm/COROMANDEL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CROMPTON","path":"data/ema-scanner/warm/CROMPTON.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CUB","path":"data/ema-scanner/warm/CUB.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"CUMMINSIND","path":"data/ema-scanner/warm/CUMMINSIND.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"DABUR","path":"data/ema-scanner/warm/DABUR.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"DATAPATTNS","path":"data/ema-scanner/warm/DATAPATTNS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"DELHIVERY","path":"data/ema-scanner/warm/DELHIVERY.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"DIVISLAB","path":"data/ema-scanner/warm/DIVISLAB.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"DIXON","path":"data/ema-scanner/warm/DIXON.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"DLF","path":"data/ema-scanner/warm/DLF.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"DMART","path":"data/ema-scanner/warm/DMART.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"DRREDDY","path":"data/ema-scanner/warm/DRREDDY.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"EICHERMOT","path":"data/ema-scanner/warm/EICHERMOT.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ENRIN","path":"data/ema-scanner/warm/ENRIN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ETERNAL","path":"data/ema-scanner/warm/ETERNAL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"FEDERALBNK","path":"data/ema-scanner/warm/FEDERALBNK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"FORCEMOT","path":"data/ema-scanner/warm/FORCEMOT.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"FORTIS","path":"data/ema-scanner/warm/FORTIS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"GAIL","path":"data/ema-scanner/warm/GAIL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"GLENMARK","path":"data/ema-scanner/warm/GLENMARK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"GMRAIRPORT","path":"data/ema-scanner/warm/GMRAIRPORT.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"GODFRYPHLP","path":"data/ema-scanner/warm/GODFRYPHLP.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"GODREJCP","path":"data/ema-scanner/warm/GODREJCP.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"GODREJPROP","path":"data/ema-scanner/warm/GODREJPROP.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"GRASIM","path":"data/ema-scanner/warm/GRASIM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"GVT&D","path":"data/ema-scanner/warm/GVT_D.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HAL","path":"data/ema-scanner/warm/HAL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HAVELLS","path":"data/ema-scanner/warm/HAVELLS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HCLTECH","path":"data/ema-scanner/warm/HCLTECH.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HDFCAMC","path":"data/ema-scanner/warm/HDFCAMC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HDFCBANK","path":"data/ema-scanner/warm/HDFCBANK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HDFCLIFE","path":"data/ema-scanner/warm/HDFCLIFE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HEROMOTOCO","path":"data/ema-scanner/warm/HEROMOTOCO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HINDALCO","path":"data/ema-scanner/warm/HINDALCO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HINDPETRO","path":"data/ema-scanner/warm/HINDPETRO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HINDUNILVR","path":"data/ema-scanner/warm/HINDUNILVR.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HINDZINC","path":"data/ema-scanner/warm/HINDZINC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"HYUNDAI","path":"data/ema-scanner/warm/HYUNDAI.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ICICIBANK","path":"data/ema-scanner/warm/ICICIBANK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ICICIGI","path":"data/ema-scanner/warm/ICICIGI.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ICICILIFE","path":"data/ema-scanner/warm/ICICILIFE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"IDEA","path":"data/ema-scanner/warm/IDEA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"IDFCFIRSTB","path":"data/ema-scanner/warm/IDFCFIRSTB.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"IEX","path":"data/ema-scanner/warm/IEX.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"INDHOTEL","path":"data/ema-scanner/warm/INDHOTEL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"INDIANB","path":"data/ema-scanner/warm/INDIANB.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"INDIGO","path":"data/ema-scanner/warm/INDIGO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"INDUSINDBK","path":"data/ema-scanner/warm/INDUSINDBK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"INDUSTOWER","path":"data/ema-scanner/warm/INDUSTOWER.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"INFY","path":"data/ema-scanner/warm/INFY.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"INOXWIND","path":"data/ema-scanner/warm/INOXWIND.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"IOC","path":"data/ema-scanner/warm/IOC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"IREDA","path":"data/ema-scanner/warm/IREDA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"IRFC","path":"data/ema-scanner/warm/IRFC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ITC","path":"data/ema-scanner/warm/ITC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"JINDALSTEL","path":"data/ema-scanner/warm/JINDALSTEL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"JIOFIN","path":"data/ema-scanner/warm/JIOFIN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"JSWENERGY","path":"data/ema-scanner/warm/JSWENERGY.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"JSWSTEEL","path":"data/ema-scanner/warm/JSWSTEEL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"JUBLFOOD","path":"data/ema-scanner/warm/JUBLFOOD.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"KALYANKJIL","path":"data/ema-scanner/warm/KALYANKJIL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"KARURVYSYA","path":"data/ema-scanner/warm/KARURVYSYA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"KAYNES","path":"data/ema-scanner/warm/KAYNES.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"KEI","path":"data/ema-scanner/warm/KEI.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"KFINTECH","path":"data/ema-scanner/warm/KFINTECH.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"KOTAKBANK","path":"data/ema-scanner/warm/KOTAKBANK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"KPITTECH","path":"data/ema-scanner/warm/KPITTECH.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"LAURUSLABS","path":"data/ema-scanner/warm/LAURUSLABS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"LICHSGFIN","path":"data/ema-scanner/warm/LICHSGFIN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"LICI","path":"data/ema-scanner/warm/LICI.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"LODHA","path":"data/ema-scanner/warm/LODHA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"LT","path":"data/ema-scanner/warm/LT.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"LTF","path":"data/ema-scanner/warm/LTF.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"LTM","path":"data/ema-scanner/warm/LTM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"LUPIN","path":"data/ema-scanner/warm/LUPIN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"M&M","path":"data/ema-scanner/warm/M_M.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MAHABANK","path":"data/ema-scanner/warm/MAHABANK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MANAPPURAM","path":"data/ema-scanner/warm/MANAPPURAM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MANKIND","path":"data/ema-scanner/warm/MANKIND.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MARICO","path":"data/ema-scanner/warm/MARICO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MARUTI","path":"data/ema-scanner/warm/MARUTI.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MAXHEALTH","path":"data/ema-scanner/warm/MAXHEALTH.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MAZDOCK","path":"data/ema-scanner/warm/MAZDOCK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MCX","path":"data/ema-scanner/warm/MCX.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MFSL","path":"data/ema-scanner/warm/MFSL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MOTHERSON","path":"data/ema-scanner/warm/MOTHERSON.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MOTILALOFS","path":"data/ema-scanner/warm/MOTILALOFS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MPHASIS","path":"data/ema-scanner/warm/MPHASIS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"MUTHOOTFIN","path":"data/ema-scanner/warm/MUTHOOTFIN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NAM-INDIA","path":"data/ema-scanner/warm/NAM-INDIA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NATIONALUM","path":"data/ema-scanner/warm/NATIONALUM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NAUKRI","path":"data/ema-scanner/warm/NAUKRI.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NAVINFLUOR","path":"data/ema-scanner/warm/NAVINFLUOR.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NBCC","path":"data/ema-scanner/warm/NBCC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NESTLEIND","path":"data/ema-scanner/warm/NESTLEIND.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NHPC","path":"data/ema-scanner/warm/NHPC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NMDC","path":"data/ema-scanner/warm/NMDC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NTPC","path":"data/ema-scanner/warm/NTPC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"NYKAA","path":"data/ema-scanner/warm/NYKAA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"OBEROIRLTY","path":"data/ema-scanner/warm/OBEROIRLTY.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"OFSS","path":"data/ema-scanner/warm/OFSS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"OIL","path":"data/ema-scanner/warm/OIL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ONGC","path":"data/ema-scanner/warm/ONGC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PAGEIND","path":"data/ema-scanner/warm/PAGEIND.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PATANJALI","path":"data/ema-scanner/warm/PATANJALI.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PAYTM","path":"data/ema-scanner/warm/PAYTM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PERSISTENT","path":"data/ema-scanner/warm/PERSISTENT.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PETRONET","path":"data/ema-scanner/warm/PETRONET.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PFC","path":"data/ema-scanner/warm/PFC.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PGEL","path":"data/ema-scanner/warm/PGEL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PHOENIXLTD","path":"data/ema-scanner/warm/PHOENIXLTD.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PIDILITIND","path":"data/ema-scanner/warm/PIDILITIND.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PIIND","path":"data/ema-scanner/warm/PIIND.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PNB","path":"data/ema-scanner/warm/PNB.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PNBHOUSING","path":"data/ema-scanner/warm/PNBHOUSING.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"POLICYBZR","path":"data/ema-scanner/warm/POLICYBZR.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"POLYCAB","path":"data/ema-scanner/warm/POLYCAB.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"POWERGRID","path":"data/ema-scanner/warm/POWERGRID.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"POWERINDIA","path":"data/ema-scanner/warm/POWERINDIA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PREMIERENE","path":"data/ema-scanner/warm/PREMIERENE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"PRESTIGE","path":"data/ema-scanner/warm/PRESTIGE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"RADICO","path":"data/ema-scanner/warm/RADICO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"RBLBANK","path":"data/ema-scanner/warm/RBLBANK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"RECLTD","path":"data/ema-scanner/warm/RECLTD.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"RELIANCE","path":"data/ema-scanner/warm/RELIANCE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"RVNL","path":"data/ema-scanner/warm/RVNL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SAGILITY","path":"data/ema-scanner/warm/SAGILITY.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SAIL","path":"data/ema-scanner/warm/SAIL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SBICARD","path":"data/ema-scanner/warm/SBICARD.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SBILIFE","path":"data/ema-scanner/warm/SBILIFE.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SBIN","path":"data/ema-scanner/warm/SBIN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SHREECEM","path":"data/ema-scanner/warm/SHREECEM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SHRIRAMFIN","path":"data/ema-scanner/warm/SHRIRAMFIN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SIEMENS","path":"data/ema-scanner/warm/SIEMENS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SOLARINDS","path":"data/ema-scanner/warm/SOLARINDS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SONACOMS","path":"data/ema-scanner/warm/SONACOMS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SRF","path":"data/ema-scanner/warm/SRF.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SUNPHARMA","path":"data/ema-scanner/warm/SUNPHARMA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SUPREMEIND","path":"data/ema-scanner/warm/SUPREMEIND.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SUZLON","path":"data/ema-scanner/warm/SUZLON.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SWIGGY","path":"data/ema-scanner/warm/SWIGGY.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"SYRMA","path":"data/ema-scanner/warm/SYRMA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TATACONSUM","path":"data/ema-scanner/warm/TATACONSUM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TATAELXSI","path":"data/ema-scanner/warm/TATAELXSI.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TATAPOWER","path":"data/ema-scanner/warm/TATAPOWER.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TATASTEEL","path":"data/ema-scanner/warm/TATASTEEL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TCS","path":"data/ema-scanner/warm/TCS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TECHM","path":"data/ema-scanner/warm/TECHM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TIINDIA","path":"data/ema-scanner/warm/TIINDIA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TITAN","path":"data/ema-scanner/warm/TITAN.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TMPV","path":"data/ema-scanner/warm/TMPV.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TORNTPHARM","path":"data/ema-scanner/warm/TORNTPHARM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TRENT","path":"data/ema-scanner/warm/TRENT.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"TVSMOTOR","path":"data/ema-scanner/warm/TVSMOTOR.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"UJJIVANSFB","path":"data/ema-scanner/warm/UJJIVANSFB.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ULTRACEMCO","path":"data/ema-scanner/warm/ULTRACEMCO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"UNIONBANK","path":"data/ema-scanner/warm/UNIONBANK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"UNITDSPR","path":"data/ema-scanner/warm/UNITDSPR.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"UNOMINDA","path":"data/ema-scanner/warm/UNOMINDA.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"UPL","path":"data/ema-scanner/warm/UPL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"VBL","path":"data/ema-scanner/warm/VBL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"VEDL","path":"data/ema-scanner/warm/VEDL.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"VMM","path":"data/ema-scanner/warm/VMM.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"VOLTAS","path":"data/ema-scanner/warm/VOLTAS.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"WAAREEENER","path":"data/ema-scanner/warm/WAAREEENER.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"WIPRO","path":"data/ema-scanner/warm/WIPRO.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"YESBANK","path":"data/ema-scanner/warm/YESBANK.1m.json","status":"VALID","rows":3295,"errors":[]},{"symbol":"ZYDUSLIFE","path":"data/ema-scanner/warm/ZYDUSLIFE.1m.json","status":"VALID","rows":3295,"errors":[]}],"warnings":["Historical caches do not prove live availability; coverage and signal validation belong to replay.","OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification."]}

Bot health checks: 6; બધા સફળ: હા. Source hash અને runtime boot અલગ પુરાવા છે.
Evidence ID: ed4c58edb7503955ab341a6741c58925b2f0fd550aca76793d95de6bbe5831a6

આગળનું પગલું: રોજ 18:30 IST છેલ્લા પાંચ પૂર્ણ regular sessions ફરી તપાસવા; missing dataને PARTIAL બતાવવું. ચોક્કસ option history અને executable bid–ask ચકાસાયા પછી જ option P&L ઉમેરવું.

## Sources
- stock-paper-movement.js — SHA256 a93c9caa9a48f4c8566f68dd00ed75904fdd34c536d07ff060bb656c54e6f26b
- ema-scanner/candles.js — SHA256 fa65bd2b055a3828fe320dfc10d39a7c903bccad1b73b3c3f6a982aa24bfdd1c
- ema-scanner/session.js — SHA256 1346e1bcfe612303196a1d60a13f9b37f1d9febe5e460909d41d6e05f4714a76
- ema-scanner/indicators.js — SHA256 55e11d1006e7c0fba5cecaccbe3345aa7f4dbd3dfe7ea077d84c91199f0daf34
- ema-scanner/config.js — SHA256 3ad8c55c2d128b63ae49248fc3649075b92312ea85d13f1bf00b1462361efed6
- market-calendar.js — SHA256 e888c82362a8f82a05548c6a696ddc3b1403a188a02690867056ae8578fd5cf3
- option-config.js — SHA256 b53bb0fef447763c2ccf29823f78f5c4d258af90fc6a50a6b2d35cf83ba50eba
- data-paths.js — SHA256 d0edb36a7727e26b5778901fb5be31f89834c0128336e3f6d61f8909db0fcf0f
- safe-write.js — SHA256 a85ad3244c2622778611af313dad7c9c8d9d3ea3c39e5590f518a6a3dcf2f3ff
- config/ema-scanner.json — SHA256 dbd61be080acbc8292567cff15ccccb30714cca603fe1a37f2f53770ed95b377
- config/option-system.json — SHA256 f3239a6c0db496262c5f685c65fd638620aa3a1363240e40c1b017263c19c70d
- config/market-holidays.json — SHA256 117188898bcfe52c96333153f0b69c94bad37969b2200be3007a52f7ccf1bb00
- data/fo-eligibility/2026-11-06.json — SHA256 c778864da2d978eb2a1839a072014d068eb3803dfceef2416c8029a518c4d535
- data/fo-eligibility/2026-11-09.json — SHA256 8f731ec80b7b21f9877ddc5bf06ba5da068ce882f72efab82d96b97268a48548
- data/fo-eligibility/2026-11-11.json — SHA256 412b8ddc57c82935aa7c59c5bf17fc417959f29acb998ff4be2bf84472208651
- data/fo-eligibility/2026-11-12.json — SHA256 1a1dfb92d40d8058fa93c60ea0b6b908ce6860766dceb1970442fcef86ba8313
- data/fo-eligibility/2026-11-13.json — SHA256 218a98d288bfa88f41826a8427432710df3d89701b64e5b814d34ee572491bcf
- data/ema-scanner/warm/360ONE.1m.json — SHA256 ca7d947fe820ce601e6b6aeea80b452ffe7f160618a632ab544f43fe38b838ec
- data/ema-scanner/warm/ABB.1m.json — SHA256 e14b68359f0a43449a861c96cc9f6a60e34925339b3bff4e0a2e87988cf17318
- data/ema-scanner/warm/ABCAPITAL.1m.json — SHA256 9e79744f37ac9fc1bd2971ee1458c5cd1b5bcfc2204c8d687098dda1bca61458
- data/ema-scanner/warm/ADANIENSOL.1m.json — SHA256 fe3b99f783f0b4eb72e865c93f531ee11e2645f50434d76d3440a91a973b2eac
- data/ema-scanner/warm/ADANIENT.1m.json — SHA256 eb880c170eb2f4426d717a4c3fc0b9255b61aa23bd6ae8d5a540e096c90662ed
- data/ema-scanner/warm/ADANIGREEN.1m.json — SHA256 3b463528dc5c5f389af8ca1201e5fdfb670291d059201ccd6da269fc3a391c5d
- data/ema-scanner/warm/ADANIPORTS.1m.json — SHA256 1a68d4ca51ffda20cd29cd9af1deec91027cc780a201a027779e424d7720df80
- data/ema-scanner/warm/ADANIPOWER.1m.json — SHA256 18627349c4271a74fb292c8b55e4c4683664220cc2a6bb57f759e845e5c01c7f
- data/ema-scanner/warm/ALKEM.1m.json — SHA256 a8387a3190886352ce98fa8b59bad15ce1c3a985cf7323d8888356ab05adf248
- data/ema-scanner/warm/AMBER.1m.json — SHA256 c001e1ecaf66259c23558ab7bdcba7aaf924380b88f13bf110966e4b9bcc6302
- data/ema-scanner/warm/AMBUJACEM.1m.json — SHA256 a9ff8e2af7e196423706796f20394d2af0621bf69c97e04ee0ecc332863676b2
- data/ema-scanner/warm/ANANDRATHI.1m.json — SHA256 aa4bf09984e5352651909914f84a271bfe9f8d674ac2b98f665ec4974398ae6a
- data/ema-scanner/warm/ANGELONE.1m.json — SHA256 588a9339d65be73117998c3c0d3a320759f9b8dc0a54de126de2bfaa5884aece
- data/ema-scanner/warm/APLAPOLLO.1m.json — SHA256 70e073de9b08aaec67e4246565e085b098b889f4e2b45468ebd45f3d2f18e3aa
- data/ema-scanner/warm/APOLLOHOSP.1m.json — SHA256 5603c934914c6125ede00e5a09bab243e835fd9d9de7ee2525389c2576cd6c33
- data/ema-scanner/warm/ASHOKLEY.1m.json — SHA256 5ad2424778cf978973a405ad4312143b119404abcef7db87ec64484241eac65e
- data/ema-scanner/warm/ASIANPAINT.1m.json — SHA256 9282931fbf178604fa319db1a9e28125a0b4cb89715155e4c5b30d6765633a08
- data/ema-scanner/warm/ASTRAL.1m.json — SHA256 002144baabc500c26d0e8f01280c64c5d46f4744074ae8054c8ea76c1e44cdd1
- data/ema-scanner/warm/ATHERENERG.1m.json — SHA256 06998784deabd6ab89bdcfb38ee504b4c57259f36e8b270d9e4b5c90cf3ad2ca
- data/ema-scanner/warm/AUBANK.1m.json — SHA256 4fec643db6527a423568fad7efbddc46ac70ec1d2eec32dfe6d1da32210da1a1
- data/ema-scanner/warm/AUROPHARMA.1m.json — SHA256 881865f29227c210b809e06d24192711d0b5b4e9ba3e3f638708a439d49945fb
- data/ema-scanner/warm/AXISBANK.1m.json — SHA256 93be5117fa487b42f2c0648e9c9e7e202ceeda06ba2a371dc3bbe2a5b4e1794d
- data/ema-scanner/warm/BAJAJ-AUTO.1m.json — SHA256 2ba0a09ef6b5fdf79cebfdceb41257afc821320f5f36a50584652b4f3198cc3e
- data/ema-scanner/warm/BAJAJFINSV.1m.json — SHA256 d469778e9f8a9357a4441984dbfab238f57c4c19fd9b5887fdba4ddb74c23393
- data/ema-scanner/warm/BAJFINANCE.1m.json — SHA256 b1ed2d572758c4258872195dcbe5975eb942e601f427b44132331420e6da02fe
- data/ema-scanner/warm/BANDHANBNK.1m.json — SHA256 63d52f4530b4c28aebf3813cefe5a7fcc7e26b52610dd5775ba912a9fee901d2
- data/ema-scanner/warm/BANKBARODA.1m.json — SHA256 204497ce9b04d8eff648fd953a71afa8c376537f8d4b3704e32cbc4436db83fd
- data/ema-scanner/warm/BANKINDIA.1m.json — SHA256 61389e95f8f06f602c3edfa6e4572919a24ebb657aeb98867fee24c28baec0c2
- data/ema-scanner/warm/BDL.1m.json — SHA256 7f68e50eeec07d0bd632cc8cdc8801604a97ecfe5f7b26c1af9a0dd118b59013
- data/ema-scanner/warm/BEL.1m.json — SHA256 a02a3f3b03a5d98f2fac01c58d6f0ef1312e49df9a6b0c3e817788f55bab3079
- data/ema-scanner/warm/BHARATFORG.1m.json — SHA256 5421436db181f720f51f4213e1d005a10c763be2a24004c331df71b0362187f7
- data/ema-scanner/warm/BHARTIARTL.1m.json — SHA256 871738d439540f08fea62af4705a405fe3e6bccfc8372dec8251b6cae7cd1aad
- data/ema-scanner/warm/BHEL.1m.json — SHA256 50471b6153caff350568d33ed877753588fc16171ab13b9395f720c6455fa9ce
- data/ema-scanner/warm/BIOCON.1m.json — SHA256 64c127c5800e49b4eebaa93fa887ebf1885fc3ec956b662b28bb29f9e240d5f1
- data/ema-scanner/warm/BLUESTARCO.1m.json — SHA256 8980fc327763fd689ff9ff1f6e4f981e47d16d018cc7d22684859a7efd0dd9c7
- data/ema-scanner/warm/BOSCHLTD.1m.json — SHA256 cec81f469ea325a60aae48142e09ca438c388dd64fccbc90344bdde6c394fecc
- data/ema-scanner/warm/BPCL.1m.json — SHA256 cb4e78d80b99b56a0106ea6786aea48cb05628b23a81e4b20b9ed2b225c5544e
- data/ema-scanner/warm/BRITANNIA.1m.json — SHA256 8a8816c2329fc5022a789394c9145cb45ebc48eea23a3caa8d694d90ddfd77c9
- data/ema-scanner/warm/BSE.1m.json — SHA256 bb1d976093884d134848ff2c299ca0cccc1d6031b55a243805d6d7248bbdf481
- data/ema-scanner/warm/CAMS.1m.json — SHA256 93e511288d0be3b8b46ff7f922828ad02a802957e5bb17ea015ac1470c32e1e9
- data/ema-scanner/warm/CANBK.1m.json — SHA256 25ffb3c9d6f9a987e228bbf86f7510142a116580d5fcdf99f9432e24c481c157
- data/ema-scanner/warm/CDSL.1m.json — SHA256 7fa3ff48cad06da32a7638a33cfb6eaebb1d416be0b2967f7960402313ffa7c6
- data/ema-scanner/warm/CGPOWER.1m.json — SHA256 6124fae6ae1d619a5b67e24166cd5cd2f70c10af97f2859d5a40742c3e80257d
- data/ema-scanner/warm/CHOLAFIN.1m.json — SHA256 e02dd60f370d27bfc4b574c846991f299e006aec916110f39b6624f03eb72c92
- data/ema-scanner/warm/CIPLA.1m.json — SHA256 6b02bb0a3e4881416bdb8db6cf086becda173019086323b54906b1b61890a3ba
- data/ema-scanner/warm/COALINDIA.1m.json — SHA256 20e7ec6de48ced7501838169c77f6b69b27093683e8aecb304c20f3e22ea93a5
- data/ema-scanner/warm/COCHINSHIP.1m.json — SHA256 85a257e649dba3c9411ca0f92341062393252ebc8ed8838cf6ee58f3f7ce1e95
- data/ema-scanner/warm/COFORGE.1m.json — SHA256 0df9ad269da0cf02d25b35ca58a251293865ad17d089a5fe261706374440d93f
- data/ema-scanner/warm/COLPAL.1m.json — SHA256 74c0671b873f5d5af43f5bfddedd1debf7b00f1b7c71a3c659caeb8b4ca0e3a8
- data/ema-scanner/warm/CONCOR.1m.json — SHA256 99734536ec90facbb94e02f8a70d15aa2d4062ad653f80bcb2ff4d46e8347d4a
- data/ema-scanner/warm/COROMANDEL.1m.json — SHA256 1ff3277f518198c94ecbb2af8121e6cdb37be38af4284483ef05d378fce426b2
- data/ema-scanner/warm/CROMPTON.1m.json — SHA256 8084a57ab6a888342ab8f1925ddfe1afdd6ed1d8ac6d631190573e7f5c6b568a
- data/ema-scanner/warm/CUB.1m.json — SHA256 c69885d29852c2ea64dcad2d33eca665d6f254b32740060c955a5ed9fd0ad62f
- data/ema-scanner/warm/CUMMINSIND.1m.json — SHA256 fe3c2b5335e98be9cf133c11d350df47175dccb4388921f00a03c3b45aa11865
- data/ema-scanner/warm/DABUR.1m.json — SHA256 3f443fff4a04e3746176062abaf80a47db8d2f600afafa70898ab7880aa1eb99
- data/ema-scanner/warm/DATAPATTNS.1m.json — SHA256 41adca4c3dd67c93115b59e48972d9d6004559680ed1c3f8f47a1db28ee004b0
- data/ema-scanner/warm/DELHIVERY.1m.json — SHA256 3822458dfa778f1436bb5df6911c7d107cf83016aa7479bc33fbb6561688f34a
- data/ema-scanner/warm/DIVISLAB.1m.json — SHA256 370bf825422d4196342d6f028a4dc7cfb0130feed51d1bda7f2ed5ec2fd62a1f
- data/ema-scanner/warm/DIXON.1m.json — SHA256 d3abe5fd465f64a5a70b2b36379e03a362628103337fa3e9bdfc81c69f634b5c
- data/ema-scanner/warm/DLF.1m.json — SHA256 814dfbc908fb4ee7b02adca07f95a20cf7caf5096d2bf8672cd4c876741c23c4
- data/ema-scanner/warm/DMART.1m.json — SHA256 8dd4ecd3c486188cc2715836b7cc83b3c3260ce0f923b63581f181bf7569b2ce
- data/ema-scanner/warm/DRREDDY.1m.json — SHA256 471e8fb52ec4c68ec12d2081272b214a29d671d463bf2de170fd73305e2187d7
- data/ema-scanner/warm/EICHERMOT.1m.json — SHA256 07a8806d766414602d2c95e88e3ae8013669980948b15127233b80d8df2df6c0
- data/ema-scanner/warm/ENRIN.1m.json — SHA256 9b8f22fdf2f7eecde98751ef3e1b5d409900d3eeb6db092b20623c036c7f26ef
- data/ema-scanner/warm/ETERNAL.1m.json — SHA256 ed67a4d1f8b7a03b9a16d1c0990b7d810cb70713677171d9074b8c6a4c4e0b2a
- data/ema-scanner/warm/FEDERALBNK.1m.json — SHA256 3aafc868da5df362712ece3e85b7a33413201cca8c53f21f138efe156c52e505
- data/ema-scanner/warm/FORCEMOT.1m.json — SHA256 7217aadf67ab0afad3cb73678515b0888f8e060c078b981652c186d2fc72e398
- data/ema-scanner/warm/FORTIS.1m.json — SHA256 400e41ac0e45f23cac7d6821a054fd8a46f4992d28a5bd14e679cad2b00998a8
- data/ema-scanner/warm/GAIL.1m.json — SHA256 fc0f86a220f8cbd2e2feca9f98d3e36efbc269d29e4a4281e4f7341e8485c1f1
- data/ema-scanner/warm/GLENMARK.1m.json — SHA256 afcb68f81c6df56f2d57e3294afb2a05bcd4d6cec866799d9a7ea3b0b72c557d
- data/ema-scanner/warm/GMRAIRPORT.1m.json — SHA256 e2ca47b8bd67ec638622d2063fff454d9d343aa8f57204b848822ce86860202e
- data/ema-scanner/warm/GODFRYPHLP.1m.json — SHA256 6b5abf9fd0f18232bc7bc5bed8ad8dc0979456753a307e3d8244adb5a8236772
- data/ema-scanner/warm/GODREJCP.1m.json — SHA256 c689993480c55223b464e72556447b659d44101acdf58b75401b5fda1f72682d
- data/ema-scanner/warm/GODREJPROP.1m.json — SHA256 15b288ff69950e383b2792df1a930562283072fff726d289d607152d2bbbbd34
- data/ema-scanner/warm/GRASIM.1m.json — SHA256 b1e411a86f628659138cf310ba74cd6ca430822fa48f6d58b46711d848ba10d7
- data/ema-scanner/warm/GVT_D.1m.json — SHA256 a51015fcf516dfe0b4adb10e367f1b8941a793467f4cfbb918b0b8b938baa8d0
- data/ema-scanner/warm/HAL.1m.json — SHA256 a91102d98df9578995fb6422fe92be79763b8b26da1d7f18d649b7fbb6bfc016
- data/ema-scanner/warm/HAVELLS.1m.json — SHA256 088867a9d9e272810d02f4aaf4d2e6812c200bbc259f5bf005afc1c45ac750c9
- data/ema-scanner/warm/HCLTECH.1m.json — SHA256 f34ddffe7b717e7a90ceb80d193739dd2069814cc2c5e0be04c1ec0f91c8884b
- data/ema-scanner/warm/HDFCAMC.1m.json — SHA256 b4bd1bb6205dbcd0f673305047695866563beac634a0c7c15640ef10b4e0f680
- data/ema-scanner/warm/HDFCBANK.1m.json — SHA256 93d2485191704e942052f55c59ff9935c04865be433cc38f4441aa3b208cc684
- data/ema-scanner/warm/HDFCLIFE.1m.json — SHA256 2377c126a217b4821f3317dd2bc5fb526b5d2e526346a7209c70c0b209708d29
- data/ema-scanner/warm/HEROMOTOCO.1m.json — SHA256 fdadb310d8c4c9bd1007984eb04d37547bfbfe6bb1216721c0e50950674e4928
- data/ema-scanner/warm/HINDALCO.1m.json — SHA256 8cc6712306e343675cca2f2151cd146a7b7f8f7c0501ef2c552d65eb922a6e9d
- data/ema-scanner/warm/HINDPETRO.1m.json — SHA256 9987c2dbe60f2bebedcacaf1135b35ec711f448393eca6f2cd08567193fcb443
- data/ema-scanner/warm/HINDUNILVR.1m.json — SHA256 f2ef57d5ba9c069095bfe57b5d4e57b6aec4cbf03bd455042ff5a4472ac09c10
- data/ema-scanner/warm/HINDZINC.1m.json — SHA256 da403ea363dff97d483617b0655b84abf17eb56af82d4095b189d9e21514767c
- data/ema-scanner/warm/HYUNDAI.1m.json — SHA256 cce51786c5ab95696af0997d7115c7297dfdee85728427f8771d86802c22bf58
- data/ema-scanner/warm/ICICIBANK.1m.json — SHA256 4f445dbe7014dfd97f89434f00c83202ee87224d64d31a83380dafe180168999
- data/ema-scanner/warm/ICICIGI.1m.json — SHA256 93e2fb9c7116a257c23b28ed5a008d1fa05b1c4960f940898baa1713e28ead56
- data/ema-scanner/warm/ICICILIFE.1m.json — SHA256 854e4c7bd7726a0a2be5ba05284b869a6461a7e78a7a1748b655e1d0e6854030
- data/ema-scanner/warm/IDEA.1m.json — SHA256 909293440509fc0c8196ec4b8e30bd05625188921718578e292a286258a1e7c5
- data/ema-scanner/warm/IDFCFIRSTB.1m.json — SHA256 f9fda6c616911cc50ccd6b4d5e175b654ff740e59e2be9705f3d348d41c1cb28
- data/ema-scanner/warm/IEX.1m.json — SHA256 b35a1515f1411fb45886ec11e6e82ea6aa00e4025b16313a376877dce507a891
- data/ema-scanner/warm/INDHOTEL.1m.json — SHA256 165ec3d78d624153ba224f985fa428a118faae0c02eea185ff0378b975b6d95c
- data/ema-scanner/warm/INDIANB.1m.json — SHA256 394df306c805255972e4a20f6d74369eec589c959eacf6b8b65742a26b4350c6
- data/ema-scanner/warm/INDIGO.1m.json — SHA256 7c19a83626edf48cd93545e9215cbf2db6402947e6a34cadb0945f59d623c157
- data/ema-scanner/warm/INDUSINDBK.1m.json — SHA256 0428d5e4d24efa3a4ca0f085f1daecca380d66ee016cd2bb21fbd28be50c5d3c
- data/ema-scanner/warm/INDUSTOWER.1m.json — SHA256 be92b03d7c89496d57b61757d140f0d7d74e0b455b120c94a46fbf26c669b8a3
- data/ema-scanner/warm/INFY.1m.json — SHA256 bf0516eccf66c04cf5f0a1fe6c3b905753a7737ab3f4ad72556d3852375f5556
- data/ema-scanner/warm/INOXWIND.1m.json — SHA256 553931a6e25ef128edca78001369a048ee5b6dc758f347bb610588ca6cdc672e
- data/ema-scanner/warm/IOC.1m.json — SHA256 81a79f44394ad89ec16fcdc63a84f7f648835f2ed32421e6084889a0a3581b81
- data/ema-scanner/warm/IREDA.1m.json — SHA256 d8d0d20c2f8ef0c0f3c2781f5d28aab5bfb52dc615e5a7d4fc40ee17743f1393
- data/ema-scanner/warm/IRFC.1m.json — SHA256 414cb950845266fddcc365dbdd03ce2be22631699da7a94c7c0346346b15378f
- data/ema-scanner/warm/ITC.1m.json — SHA256 240a623faf9fba457281bd671a4d4c979641261f0c980c6eb95775b064a9f5ec
- data/ema-scanner/warm/JINDALSTEL.1m.json — SHA256 f4c239e89d95da4c7bc459e72dc469b89498cdc8ca7cf15bae06c8093bcc4773
- data/ema-scanner/warm/JIOFIN.1m.json — SHA256 71d705a1508d9f0a547af4311ad1a6b47109b6edd9e3c4e853958292d5031bb3
- data/ema-scanner/warm/JSWENERGY.1m.json — SHA256 905e0f98f8e69688e84891d080460249006045a7dc4de62f136038f61616d305
- data/ema-scanner/warm/JSWSTEEL.1m.json — SHA256 8a405712708efdae5f697b3ca21fc33c6dfc7adb51743852c8f65e0b1fb5787c
- data/ema-scanner/warm/JUBLFOOD.1m.json — SHA256 cee418ad68f5b22abea2233c9c13a0631a5aaa3ccf0d37e9162b67e4b0ee989e
- data/ema-scanner/warm/KALYANKJIL.1m.json — SHA256 87dc051bd60dccae1ceafca6799df16726871ccfb2be1c83d2c787be21255650
- data/ema-scanner/warm/KARURVYSYA.1m.json — SHA256 c6a9c18e5cd58a70cdddc617350430dde1cd75974a8e294f3b5c7de522d6d161
- data/ema-scanner/warm/KAYNES.1m.json — SHA256 f3a115718a27f524c9f772e17d3bb9da7dc299aecb42654307dc8a24cca82003
- data/ema-scanner/warm/KEI.1m.json — SHA256 72523eb3b072f1fd9cae0b87856b3ae485e14c65b178a8492f12609959453974
- data/ema-scanner/warm/KFINTECH.1m.json — SHA256 bad657a80a5630148f17faa76020f7ba39ff6e9b49dda36ff54bd3cdb7ef8115
- data/ema-scanner/warm/KOTAKBANK.1m.json — SHA256 37337ba27bb2bcf8e96138a21ce0d5f9909f98a1c3a7f126569bc90760877dae
- data/ema-scanner/warm/KPITTECH.1m.json — SHA256 0dba1c99e1bdd67aa909f8200ad964dfcd2ba1c5d9cef58f3ae69d49bb24b83a
- data/ema-scanner/warm/LAURUSLABS.1m.json — SHA256 9dcd9d72b90c2bfe820b4c58fbbe4e36800a4d8f47f1d72f497f79d3ba87cb8b
- data/ema-scanner/warm/LICHSGFIN.1m.json — SHA256 5e1f7bf9213e45ab119875b3b17105d82efde6e2e989a6156def97491ca01380
- data/ema-scanner/warm/LICI.1m.json — SHA256 29f9533ca234b2caeac910faefdd73befd09b8617daad55666e2301e0d07eff1
- data/ema-scanner/warm/LODHA.1m.json — SHA256 de094367577f2a4fe886e2a283a58f6650e80bb8adac5c4034795b5d10cafc93
- data/ema-scanner/warm/LT.1m.json — SHA256 caf8425041cd53195e909b5c77717ad58452cbf44dfcdb7b039dba3392fb5d6e
- data/ema-scanner/warm/LTF.1m.json — SHA256 df94174fbff9c0f4b50eeeda17790881de41722703444faa957481a45ffa8503
- data/ema-scanner/warm/LTM.1m.json — SHA256 a4f4f8a5a8cdabd0a3834dd6f44ef7b4381c829188ea679ab5f7b28bc47b65d8
- data/ema-scanner/warm/LUPIN.1m.json — SHA256 46f6b654c643306531b18b3c4e658919db3580f3cb36bf2491856668fd934359
- data/ema-scanner/warm/M_M.1m.json — SHA256 05da0a4dd6e553661e2bc52c276b1ff7f926f5b342011a0407e16de5d9b5de29
- data/ema-scanner/warm/MAHABANK.1m.json — SHA256 e3655c16c9ed18730ecb1f9ecf8f309ae5ae5b6cc13703ea6fbc105e04a3ee2c
- data/ema-scanner/warm/MANAPPURAM.1m.json — SHA256 ed6d75e09b58b42da8ae76b24cef39a13c11db9f57e9d20666c5b2241c9ef406
- data/ema-scanner/warm/MANKIND.1m.json — SHA256 1d601d49fa208e4f38289d0d83081e58248bde74df41d66ef992e0188247e38a
- data/ema-scanner/warm/MARICO.1m.json — SHA256 7183559cebdc0cd2d1a2aa016932ced318a0384e30ab3e1cf6aef82e612608af
- data/ema-scanner/warm/MARUTI.1m.json — SHA256 de699e64fd8da176a20b5c9af77052b7c2792b705964f78eb34a96d640f5a248
- data/ema-scanner/warm/MAXHEALTH.1m.json — SHA256 0d896d7755f041ca6d3703d20e3382d7aedfac7143c230382cc060c6faf618b9
- data/ema-scanner/warm/MAZDOCK.1m.json — SHA256 6a681dfb72f3649327d2a0997aa8123838671e0bfdf03e273f91c5c8c1798a4d
- data/ema-scanner/warm/MCX.1m.json — SHA256 8d30e86360463c0db98a399f6b430c11c104d2c2c9c0b69a4517fbb0c20a2366
- data/ema-scanner/warm/MFSL.1m.json — SHA256 4caedd52ea694b37c929a45770e19d3956e92b7e6d5646bfd30007a737e924fa
- data/ema-scanner/warm/MOTHERSON.1m.json — SHA256 f7f4c1af503eaf410cff0aa2ff36752b0f90f551df19f4b944e595d6dec69e0d
- data/ema-scanner/warm/MOTILALOFS.1m.json — SHA256 3687e53906544a4fb23d9b0e2c3a78ae150184238fd1081f9da5f40a04cce9a7
- data/ema-scanner/warm/MPHASIS.1m.json — SHA256 5c7ef2fc02db1f748994f6beadae1ed9af98a547d637841ca60efe4d99a0794d
- data/ema-scanner/warm/MUTHOOTFIN.1m.json — SHA256 adddb9a75f90385e105c41ce474ae7f2b9f24e7ab53c1ba9fc083a618be80689
- data/ema-scanner/warm/NAM-INDIA.1m.json — SHA256 eac8c609354801ac6b73c89b4107279d843d30d14aa7a8690101c54f9bb1d6e7
- data/ema-scanner/warm/NATIONALUM.1m.json — SHA256 cf69a148c485a0bd3dae97b2a4ad5b73cd32960703889a7f6bb6ee8549653f4c
- data/ema-scanner/warm/NAUKRI.1m.json — SHA256 7589f1ecff485277df061c42874210a4bcda1887b781f13203f75c3739d21fc6
- data/ema-scanner/warm/NAVINFLUOR.1m.json — SHA256 ccb6a45d795f53cc0ead4ba1b198dbe9618165172c150dd947da4fafc6bc50b3
- data/ema-scanner/warm/NBCC.1m.json — SHA256 d36cc42fe46ba841a64a1d67e66bbe98fcad46b11002d57f755af553eecf135c
- data/ema-scanner/warm/NESTLEIND.1m.json — SHA256 cc5ca1afa22211f188d5f3de90f4fab761acb0f746aac130f2e0b41c2e63afaf
- data/ema-scanner/warm/NHPC.1m.json — SHA256 f03859d5ccd5bae37faadde714872406ab3f5d5768142f96cdced16cd1b7b894
- data/ema-scanner/warm/NMDC.1m.json — SHA256 6ada74e6c9545fda7f322177b13b8206e1330299014253a674b9fe6c1a559ba9
- data/ema-scanner/warm/NTPC.1m.json — SHA256 5b34646530064f721bcc80003468b7255ffeff2d01ae64bab3288775019adcee
- data/ema-scanner/warm/NYKAA.1m.json — SHA256 73fd48217072e771e04fa5687fa920c1644643b3179a22fc745d4ffeeb104fbd
- data/ema-scanner/warm/OBEROIRLTY.1m.json — SHA256 e14b877630ae4f5747ed124052366db18ae8bf9f4e01e0e88bf4d9c9a0cacfe5
- data/ema-scanner/warm/OFSS.1m.json — SHA256 50a46862b589813d1249c68c530694a240543e2c728f2cbd50981a585c6125b9
- data/ema-scanner/warm/OIL.1m.json — SHA256 fd7ce668c659f215d82d7218e31c20ec919ca2e26f954e1a9d42a5cb2646ebfe
- data/ema-scanner/warm/ONGC.1m.json — SHA256 ec92c5a1fe8551ed7881a7390262fbf94baabfb07aede4bfa5d20d9bd759bf59
- data/ema-scanner/warm/PAGEIND.1m.json — SHA256 a027be65cefa9bdd6307468796e9d521838dcefe43c2d274094afb56e212f796
- data/ema-scanner/warm/PATANJALI.1m.json — SHA256 2cadb5e68e1b1a83b199212961cc4d656e42ee321035f0173f966049066bd39c
- data/ema-scanner/warm/PAYTM.1m.json — SHA256 64b802efec7b087a9e83ff39cfbafd58bb061de8e9cd29aceaeac44527a336cf
- data/ema-scanner/warm/PERSISTENT.1m.json — SHA256 4cfabb88eb4842786a64a84148ce5ac826fb82b394ff0a067ec994da3ff28824
- data/ema-scanner/warm/PETRONET.1m.json — SHA256 12d204fb81c735496374075b54fd1279b5d3af8a1d673715cc5abfc5939b4630
- data/ema-scanner/warm/PFC.1m.json — SHA256 c381a67d54accad6122f914c5921952d653782444220f80cfff79f653edfbd3a
- data/ema-scanner/warm/PGEL.1m.json — SHA256 960894a2839cf670aec04882cc94c4a449d05ef2a0ac07184574c595f516e826
- data/ema-scanner/warm/PHOENIXLTD.1m.json — SHA256 eb691c1672a92da3fb39264965fd34c6993d9da7df5b3bf412a4d2d2addba848
- data/ema-scanner/warm/PIDILITIND.1m.json — SHA256 5974c85d5fd48ae88958071eacd7babc2487a44bfa38caf1df83cc343c15c154
- data/ema-scanner/warm/PIIND.1m.json — SHA256 5ae0d9d34c25b8a543bf426fe9a46fb82c11ba4b2b488baa04e8d020cb22e07f
- data/ema-scanner/warm/PNB.1m.json — SHA256 eb3073a76383b413dd82708cb40e3c1aebb770335e687473a69df8f6547bba93
- data/ema-scanner/warm/PNBHOUSING.1m.json — SHA256 1724647d3623088538cf9e11f1d20efb325d44afa4f501c5ea1f569d01bfc2e0
- data/ema-scanner/warm/POLICYBZR.1m.json — SHA256 963c2688a110fe4b757a79aa4efe0af07d779b0f5f14440cca3d24401674d698
- data/ema-scanner/warm/POLYCAB.1m.json — SHA256 108f3e3d28b0624763073b36034a16b5e1d5f83423b12d8fd36da4b234f9d0d9
- data/ema-scanner/warm/POWERGRID.1m.json — SHA256 f93de69d4f0cf93c063969db40bf5653f795de4851f46a8181b72eeb5f54d7cb
- data/ema-scanner/warm/POWERINDIA.1m.json — SHA256 86f5e0a7f29c1591912dffbc3ae000780b00f5458107af1ab033ddcbfd849e15
- data/ema-scanner/warm/PREMIERENE.1m.json — SHA256 0d03949c103eae677a1a8da9d00104d07efadc6980c1614da77131692a83eb13
- data/ema-scanner/warm/PRESTIGE.1m.json — SHA256 642085b2ef515912699f03a2e043c5957c653f42ac424ab0e701fd400740f02e
- data/ema-scanner/warm/RADICO.1m.json — SHA256 b2c76db904299103764cfd9d9b2c076c4ba7733b5d6ff97392d7c7ecd3ed8172
- data/ema-scanner/warm/RBLBANK.1m.json — SHA256 ea4d06298efc23aa1122c48b40073f58e34a1ccd5e09e54d9716456c3cd797e5
- data/ema-scanner/warm/RECLTD.1m.json — SHA256 b39925fdcf334d01647e62086c1c01c2594368d15304eb28624ce7b7c9e30ccd
- data/ema-scanner/warm/RELIANCE.1m.json — SHA256 27d1b9a8438c9060c32d6c603a414964bc85408dae1545231a30103b4763f0e1
- data/ema-scanner/warm/RVNL.1m.json — SHA256 2c14c3714a53f342c81a2bee4fe3238e499305452230ec3e36f0b94c720c2fbb
- data/ema-scanner/warm/SAGILITY.1m.json — SHA256 fa7e5caa8027b883adf78b1317a9a4bfbd314f2c7308a2248a5a30461844debe
- data/ema-scanner/warm/SAIL.1m.json — SHA256 9afa318bb31b266523f27941502bc2592d74353d15a31145903ff7ce3f7ac540
- data/ema-scanner/warm/SBICARD.1m.json — SHA256 42211c43c910a645b9d63ddff506addd9636080614fb2e33acda08864bfc0b63
- data/ema-scanner/warm/SBILIFE.1m.json — SHA256 e44a386e3fbe34dd84962d998c40d9aca5934dc06debe0b2a72c8c8262fde48c
- data/ema-scanner/warm/SBIN.1m.json — SHA256 a044463f30093980e090cd9ca44bf7acbf61bc7a45937c9d3b6bc71272ea24e3
- data/ema-scanner/warm/SHREECEM.1m.json — SHA256 3437e784ecaf48ba479f5917e02c63e287b2043384f898677c65fdd870ed172e
- data/ema-scanner/warm/SHRIRAMFIN.1m.json — SHA256 1e87442253aee05cbffc6b588155b30f141d06ca70a4e85f8ba3f1323c0a610d
- data/ema-scanner/warm/SIEMENS.1m.json — SHA256 2ca7e766b0c3deb0cc4d9187e51a38b52f33e05ae8729c942dac200c510664b1
- data/ema-scanner/warm/SOLARINDS.1m.json — SHA256 f56da64e3f3c42389e0f3702b617e92625c8ee48f08a2cca5a214c4443bc804b
- data/ema-scanner/warm/SONACOMS.1m.json — SHA256 9c8459bb9707a47ac9f067e0b948d6ae663188714083144a83401af31eeb2383
- data/ema-scanner/warm/SRF.1m.json — SHA256 698adf1538fcd19522c8ed0ad32896b38c0f232ec27c6a8c2c8717b479db75dc
- data/ema-scanner/warm/SUNPHARMA.1m.json — SHA256 58c92075a864b1fd15737a9734a5de4843862279bb335c09de5358179d68b69f
- data/ema-scanner/warm/SUPREMEIND.1m.json — SHA256 623e816e4f3c124da9514b8b4279b7db74a7fcd14b95f6258768e8c2cd9a1417
- data/ema-scanner/warm/SUZLON.1m.json — SHA256 c0857d3d316bc63c1eafd66aaef933ec7e1f3c63d7ca6aa44169dfce8270af5b
- data/ema-scanner/warm/SWIGGY.1m.json — SHA256 0d9dd4e728fd345867f31aa87a9e8129ca73e2985f8f5dbf3ce3fa179ce7a003
- data/ema-scanner/warm/SYRMA.1m.json — SHA256 bc88dbf5f6da371a2bee21437990d0aa265066e2fd05ad7b0d05342b5ece4b23
- data/ema-scanner/warm/TATACONSUM.1m.json — SHA256 ae263d5258e429692f576b6bd0ea01236bde636a53ba0d1ff52eaf696377d90f
- data/ema-scanner/warm/TATAELXSI.1m.json — SHA256 1570ee4616e08fd8a22e95226c780abde2e6fcb38bafa61fad3ae5a4f8a5caa1
- data/ema-scanner/warm/TATAPOWER.1m.json — SHA256 5f323854288d4f6744d1cf78ae5f9c7f9d8a973fabde4e9fcc29f8a50dd2a201
- data/ema-scanner/warm/TATASTEEL.1m.json — SHA256 1a81e312aca4badc8b19b4c3d2d0efd6d972230b7cd4a44bec2571531abde492
- data/ema-scanner/warm/TCS.1m.json — SHA256 e5286ba59e0a6eb029dd9f63ce760017f5326f1abab52f8ac9f44e0b1023c51a
- data/ema-scanner/warm/TECHM.1m.json — SHA256 12016714b602e0333e1d16e7da1185a4632bee414fbd866d630c74e2e8f4cae3
- data/ema-scanner/warm/TIINDIA.1m.json — SHA256 7e07690de0cd7c442c99d1fcd6ef181877f081add5f3729190038db6e3543a15
- data/ema-scanner/warm/TITAN.1m.json — SHA256 26fd1860895521f4bba3eb292a55214ad9dbc919d3da8d26f9369c8ff439c553
- data/ema-scanner/warm/TMPV.1m.json — SHA256 3691623867f15447eb0412e5a622e7a90174fcd3e948ce749155bdd9a1287bd6
- data/ema-scanner/warm/TORNTPHARM.1m.json — SHA256 6f1293d085c6cfc95be1afa4b6454cda0d793ff61e687a3e80f191c4f76a5b29
- data/ema-scanner/warm/TRENT.1m.json — SHA256 7d4f79365305b754445cf411c419ad61963b8f8dcf8a469fa12ee609a93d5ca0
- data/ema-scanner/warm/TVSMOTOR.1m.json — SHA256 7a15a99f2f029faab3bad2fb65622bd95484be298534e3567e96741715bea858
- data/ema-scanner/warm/UJJIVANSFB.1m.json — SHA256 f7b28867cf3b5d8b23546121a670b66ccfcfd3d7f24401f4243c6f1661964b3f
- data/ema-scanner/warm/ULTRACEMCO.1m.json — SHA256 de8caad5b07632b2b5c2709351dbed66b69eaaec78dd5a13f2af31ed316535b7
- data/ema-scanner/warm/UNIONBANK.1m.json — SHA256 b15bfa00bc1108224e775d24554263034419b162a941cec4e074bb7cf36e2656
- data/ema-scanner/warm/UNITDSPR.1m.json — SHA256 c6526098ce7df6d08b4ed9f9090284e91ab53f7e06888ef31aab7b03cda9f2b4
- data/ema-scanner/warm/UNOMINDA.1m.json — SHA256 91c84f827d0165954c212f338c3c6c2908986b22797d324bbdb75a297b7d2526
- data/ema-scanner/warm/UPL.1m.json — SHA256 7a3e37960104f2bfe60650a27e2e13e5d39f799c3d0eb25c95283cd7d0a62340
- data/ema-scanner/warm/VBL.1m.json — SHA256 40c935bfb828f28732eee5a1206631f92df2c0e233d6cd91101b7a159fbc3885
- data/ema-scanner/warm/VEDL.1m.json — SHA256 7fcb26c4c17e7a36497c69e763831e8073eb2e772a2fbd89af0789a0a95bf2cd
- data/ema-scanner/warm/VMM.1m.json — SHA256 d75d1df51d4b98215caa5dfc32d857eba36bb1bed49a19440b99dde89b0a98ba
- data/ema-scanner/warm/VOLTAS.1m.json — SHA256 36e7cfbb71b6954ac0d6ad8d42e33b66e62e1865d33a618a8704f84d123b42d3
- data/ema-scanner/warm/WAAREEENER.1m.json — SHA256 0e5213eff081740e619b087a69bf03b4fadf7493cd9a46b24f3eb498a651d743
- data/ema-scanner/warm/WIPRO.1m.json — SHA256 5d1b2ef5de535b75704aa480d6953db1e2b445f05311bdee0ee3275ff51b3f3a
- data/ema-scanner/warm/YESBANK.1m.json — SHA256 5e6d51d95c1486efdc3b58ba9f5da6b17b9e0e3463041b8de26c1c30312ee69d
- data/ema-scanner/warm/ZYDUSLIFE.1m.json — SHA256 ebef6de2543a148479c493a8f63cfdc5414ae623379e55369d3b31e2c0f4adf4
