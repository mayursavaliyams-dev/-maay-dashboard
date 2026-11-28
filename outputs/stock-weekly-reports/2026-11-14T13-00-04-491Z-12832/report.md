# રોજનો Stock Backtest Report

સમય: 14/11/2026, 18:35:58 IST | સમયગાળો: 2026-11-06 થી 2026-11-13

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

Excluded sessions: 2026-11-14 NON_TRADING_DAY; 2026-11-10 NON_TRADING_DAY; 2026-11-08 SPECIAL_SESSION_EXCLUDED; 2026-11-07 NON_TRADING_DAY
Input diagnostics: {"status":"COMPLETE_INPUTS","membership":[{"day":"2026-11-06","path":"data/fo-eligibility/2026-11-06.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-06T04:52:46.065Z"},{"day":"2026-11-09","path":"data/fo-eligibility/2026-11-09.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-09T03:29:16.767Z"},{"day":"2026-11-11","path":"data/fo-eligibility/2026-11-11.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-11T03:14:52.941Z"},{"day":"2026-11-12","path":"data/fo-eligibility/2026-11-12.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-12T03:57:20.377Z"},{"day":"2026-11-13","path":"data/fo-eligibility/2026-11-13.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-13T02:59:04.371Z"}],"caches":[{"symbol":"360ONE","path":"data/ema-scanner/warm/360ONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABB","path":"data/ema-scanner/warm/ABB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABCAPITAL","path":"data/ema-scanner/warm/ABCAPITAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENSOL","path":"data/ema-scanner/warm/ADANIENSOL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENT","path":"data/ema-scanner/warm/ADANIENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIGREEN","path":"data/ema-scanner/warm/ADANIGREEN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPORTS","path":"data/ema-scanner/warm/ADANIPORTS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPOWER","path":"data/ema-scanner/warm/ADANIPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ALKEM","path":"data/ema-scanner/warm/ALKEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBER","path":"data/ema-scanner/warm/AMBER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBUJACEM","path":"data/ema-scanner/warm/AMBUJACEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANANDRATHI","path":"data/ema-scanner/warm/ANANDRATHI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANGELONE","path":"data/ema-scanner/warm/ANGELONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APLAPOLLO","path":"data/ema-scanner/warm/APLAPOLLO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APOLLOHOSP","path":"data/ema-scanner/warm/APOLLOHOSP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASHOKLEY","path":"data/ema-scanner/warm/ASHOKLEY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASIANPAINT","path":"data/ema-scanner/warm/ASIANPAINT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASTRAL","path":"data/ema-scanner/warm/ASTRAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ATHERENERG","path":"data/ema-scanner/warm/ATHERENERG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUBANK","path":"data/ema-scanner/warm/AUBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUROPHARMA","path":"data/ema-scanner/warm/AUROPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AXISBANK","path":"data/ema-scanner/warm/AXISBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJ-AUTO","path":"data/ema-scanner/warm/BAJAJ-AUTO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJFINSV","path":"data/ema-scanner/warm/BAJAJFINSV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJFINANCE","path":"data/ema-scanner/warm/BAJFINANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANDHANBNK","path":"data/ema-scanner/warm/BANDHANBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKBARODA","path":"data/ema-scanner/warm/BANKBARODA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKINDIA","path":"data/ema-scanner/warm/BANKINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BDL","path":"data/ema-scanner/warm/BDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BEL","path":"data/ema-scanner/warm/BEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARATFORG","path":"data/ema-scanner/warm/BHARATFORG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARTIARTL","path":"data/ema-scanner/warm/BHARTIARTL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHEL","path":"data/ema-scanner/warm/BHEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BIOCON","path":"data/ema-scanner/warm/BIOCON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BLUESTARCO","path":"data/ema-scanner/warm/BLUESTARCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BOSCHLTD","path":"data/ema-scanner/warm/BOSCHLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BPCL","path":"data/ema-scanner/warm/BPCL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BRITANNIA","path":"data/ema-scanner/warm/BRITANNIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BSE","path":"data/ema-scanner/warm/BSE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CAMS","path":"data/ema-scanner/warm/CAMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CANBK","path":"data/ema-scanner/warm/CANBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CDSL","path":"data/ema-scanner/warm/CDSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CGPOWER","path":"data/ema-scanner/warm/CGPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CHOLAFIN","path":"data/ema-scanner/warm/CHOLAFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CIPLA","path":"data/ema-scanner/warm/CIPLA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COALINDIA","path":"data/ema-scanner/warm/COALINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COCHINSHIP","path":"data/ema-scanner/warm/COCHINSHIP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COFORGE","path":"data/ema-scanner/warm/COFORGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COLPAL","path":"data/ema-scanner/warm/COLPAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CONCOR","path":"data/ema-scanner/warm/CONCOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COROMANDEL","path":"data/ema-scanner/warm/COROMANDEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CROMPTON","path":"data/ema-scanner/warm/CROMPTON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUB","path":"data/ema-scanner/warm/CUB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUMMINSIND","path":"data/ema-scanner/warm/CUMMINSIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DABUR","path":"data/ema-scanner/warm/DABUR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DATAPATTNS","path":"data/ema-scanner/warm/DATAPATTNS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DELHIVERY","path":"data/ema-scanner/warm/DELHIVERY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIVISLAB","path":"data/ema-scanner/warm/DIVISLAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIXON","path":"data/ema-scanner/warm/DIXON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DLF","path":"data/ema-scanner/warm/DLF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DMART","path":"data/ema-scanner/warm/DMART.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DRREDDY","path":"data/ema-scanner/warm/DRREDDY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"EICHERMOT","path":"data/ema-scanner/warm/EICHERMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ENRIN","path":"data/ema-scanner/warm/ENRIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ETERNAL","path":"data/ema-scanner/warm/ETERNAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FEDERALBNK","path":"data/ema-scanner/warm/FEDERALBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORCEMOT","path":"data/ema-scanner/warm/FORCEMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORTIS","path":"data/ema-scanner/warm/FORTIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GAIL","path":"data/ema-scanner/warm/GAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GLENMARK","path":"data/ema-scanner/warm/GLENMARK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GMRAIRPORT","path":"data/ema-scanner/warm/GMRAIRPORT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODFRYPHLP","path":"data/ema-scanner/warm/GODFRYPHLP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJCP","path":"data/ema-scanner/warm/GODREJCP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJPROP","path":"data/ema-scanner/warm/GODREJPROP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GRASIM","path":"data/ema-scanner/warm/GRASIM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GVT&D","path":"data/ema-scanner/warm/GVT_D.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAL","path":"data/ema-scanner/warm/HAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAVELLS","path":"data/ema-scanner/warm/HAVELLS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HCLTECH","path":"data/ema-scanner/warm/HCLTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCAMC","path":"data/ema-scanner/warm/HDFCAMC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCBANK","path":"data/ema-scanner/warm/HDFCBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCLIFE","path":"data/ema-scanner/warm/HDFCLIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HEROMOTOCO","path":"data/ema-scanner/warm/HEROMOTOCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDALCO","path":"data/ema-scanner/warm/HINDALCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDPETRO","path":"data/ema-scanner/warm/HINDPETRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDUNILVR","path":"data/ema-scanner/warm/HINDUNILVR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDZINC","path":"data/ema-scanner/warm/HINDZINC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HYUNDAI","path":"data/ema-scanner/warm/HYUNDAI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIBANK","path":"data/ema-scanner/warm/ICICIBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIGI","path":"data/ema-scanner/warm/ICICIGI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICILIFE","path":"data/ema-scanner/warm/ICICILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDEA","path":"data/ema-scanner/warm/IDEA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDFCFIRSTB","path":"data/ema-scanner/warm/IDFCFIRSTB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IEX","path":"data/ema-scanner/warm/IEX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDHOTEL","path":"data/ema-scanner/warm/INDHOTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIANB","path":"data/ema-scanner/warm/INDIANB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIGO","path":"data/ema-scanner/warm/INDIGO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSINDBK","path":"data/ema-scanner/warm/INDUSINDBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSTOWER","path":"data/ema-scanner/warm/INDUSTOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INFY","path":"data/ema-scanner/warm/INFY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INOXWIND","path":"data/ema-scanner/warm/INOXWIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IOC","path":"data/ema-scanner/warm/IOC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IREDA","path":"data/ema-scanner/warm/IREDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IRFC","path":"data/ema-scanner/warm/IRFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ITC","path":"data/ema-scanner/warm/ITC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JINDALSTEL","path":"data/ema-scanner/warm/JINDALSTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JIOFIN","path":"data/ema-scanner/warm/JIOFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWENERGY","path":"data/ema-scanner/warm/JSWENERGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWSTEEL","path":"data/ema-scanner/warm/JSWSTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JUBLFOOD","path":"data/ema-scanner/warm/JUBLFOOD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KALYANKJIL","path":"data/ema-scanner/warm/KALYANKJIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KARURVYSYA","path":"data/ema-scanner/warm/KARURVYSYA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KAYNES","path":"data/ema-scanner/warm/KAYNES.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KEI","path":"data/ema-scanner/warm/KEI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KFINTECH","path":"data/ema-scanner/warm/KFINTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KOTAKBANK","path":"data/ema-scanner/warm/KOTAKBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KPITTECH","path":"data/ema-scanner/warm/KPITTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LAURUSLABS","path":"data/ema-scanner/warm/LAURUSLABS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICHSGFIN","path":"data/ema-scanner/warm/LICHSGFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICI","path":"data/ema-scanner/warm/LICI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LODHA","path":"data/ema-scanner/warm/LODHA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LT","path":"data/ema-scanner/warm/LT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTF","path":"data/ema-scanner/warm/LTF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTM","path":"data/ema-scanner/warm/LTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LUPIN","path":"data/ema-scanner/warm/LUPIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"M&M","path":"data/ema-scanner/warm/M_M.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAHABANK","path":"data/ema-scanner/warm/MAHABANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANAPPURAM","path":"data/ema-scanner/warm/MANAPPURAM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANKIND","path":"data/ema-scanner/warm/MANKIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARICO","path":"data/ema-scanner/warm/MARICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARUTI","path":"data/ema-scanner/warm/MARUTI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAXHEALTH","path":"data/ema-scanner/warm/MAXHEALTH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAZDOCK","path":"data/ema-scanner/warm/MAZDOCK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MCX","path":"data/ema-scanner/warm/MCX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MFSL","path":"data/ema-scanner/warm/MFSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTHERSON","path":"data/ema-scanner/warm/MOTHERSON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTILALOFS","path":"data/ema-scanner/warm/MOTILALOFS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MPHASIS","path":"data/ema-scanner/warm/MPHASIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MUTHOOTFIN","path":"data/ema-scanner/warm/MUTHOOTFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAM-INDIA","path":"data/ema-scanner/warm/NAM-INDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NATIONALUM","path":"data/ema-scanner/warm/NATIONALUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAUKRI","path":"data/ema-scanner/warm/NAUKRI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAVINFLUOR","path":"data/ema-scanner/warm/NAVINFLUOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NBCC","path":"data/ema-scanner/warm/NBCC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NESTLEIND","path":"data/ema-scanner/warm/NESTLEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NHPC","path":"data/ema-scanner/warm/NHPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NMDC","path":"data/ema-scanner/warm/NMDC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NTPC","path":"data/ema-scanner/warm/NTPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NYKAA","path":"data/ema-scanner/warm/NYKAA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OBEROIRLTY","path":"data/ema-scanner/warm/OBEROIRLTY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OFSS","path":"data/ema-scanner/warm/OFSS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OIL","path":"data/ema-scanner/warm/OIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ONGC","path":"data/ema-scanner/warm/ONGC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAGEIND","path":"data/ema-scanner/warm/PAGEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PATANJALI","path":"data/ema-scanner/warm/PATANJALI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAYTM","path":"data/ema-scanner/warm/PAYTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PERSISTENT","path":"data/ema-scanner/warm/PERSISTENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PETRONET","path":"data/ema-scanner/warm/PETRONET.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PFC","path":"data/ema-scanner/warm/PFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PGEL","path":"data/ema-scanner/warm/PGEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PHOENIXLTD","path":"data/ema-scanner/warm/PHOENIXLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIDILITIND","path":"data/ema-scanner/warm/PIDILITIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIIND","path":"data/ema-scanner/warm/PIIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNB","path":"data/ema-scanner/warm/PNB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNBHOUSING","path":"data/ema-scanner/warm/PNBHOUSING.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLICYBZR","path":"data/ema-scanner/warm/POLICYBZR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLYCAB","path":"data/ema-scanner/warm/POLYCAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERGRID","path":"data/ema-scanner/warm/POWERGRID.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERINDIA","path":"data/ema-scanner/warm/POWERINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PREMIERENE","path":"data/ema-scanner/warm/PREMIERENE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PRESTIGE","path":"data/ema-scanner/warm/PRESTIGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RADICO","path":"data/ema-scanner/warm/RADICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RBLBANK","path":"data/ema-scanner/warm/RBLBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RECLTD","path":"data/ema-scanner/warm/RECLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RELIANCE","path":"data/ema-scanner/warm/RELIANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RVNL","path":"data/ema-scanner/warm/RVNL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAGILITY","path":"data/ema-scanner/warm/SAGILITY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAIL","path":"data/ema-scanner/warm/SAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBICARD","path":"data/ema-scanner/warm/SBICARD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBILIFE","path":"data/ema-scanner/warm/SBILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBIN","path":"data/ema-scanner/warm/SBIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHREECEM","path":"data/ema-scanner/warm/SHREECEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHRIRAMFIN","path":"data/ema-scanner/warm/SHRIRAMFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SIEMENS","path":"data/ema-scanner/warm/SIEMENS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SOLARINDS","path":"data/ema-scanner/warm/SOLARINDS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SONACOMS","path":"data/ema-scanner/warm/SONACOMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SRF","path":"data/ema-scanner/warm/SRF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUNPHARMA","path":"data/ema-scanner/warm/SUNPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUPREMEIND","path":"data/ema-scanner/warm/SUPREMEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUZLON","path":"data/ema-scanner/warm/SUZLON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SWIGGY","path":"data/ema-scanner/warm/SWIGGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SYRMA","path":"data/ema-scanner/warm/SYRMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATACONSUM","path":"data/ema-scanner/warm/TATACONSUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAELXSI","path":"data/ema-scanner/warm/TATAELXSI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAPOWER","path":"data/ema-scanner/warm/TATAPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATASTEEL","path":"data/ema-scanner/warm/TATASTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TCS","path":"data/ema-scanner/warm/TCS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TECHM","path":"data/ema-scanner/warm/TECHM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TIINDIA","path":"data/ema-scanner/warm/TIINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TITAN","path":"data/ema-scanner/warm/TITAN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TMPV","path":"data/ema-scanner/warm/TMPV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TORNTPHARM","path":"data/ema-scanner/warm/TORNTPHARM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TRENT","path":"data/ema-scanner/warm/TRENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TVSMOTOR","path":"data/ema-scanner/warm/TVSMOTOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UJJIVANSFB","path":"data/ema-scanner/warm/UJJIVANSFB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ULTRACEMCO","path":"data/ema-scanner/warm/ULTRACEMCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNIONBANK","path":"data/ema-scanner/warm/UNIONBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNITDSPR","path":"data/ema-scanner/warm/UNITDSPR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNOMINDA","path":"data/ema-scanner/warm/UNOMINDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UPL","path":"data/ema-scanner/warm/UPL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VBL","path":"data/ema-scanner/warm/VBL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VEDL","path":"data/ema-scanner/warm/VEDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VMM","path":"data/ema-scanner/warm/VMM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VOLTAS","path":"data/ema-scanner/warm/VOLTAS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WAAREEENER","path":"data/ema-scanner/warm/WAAREEENER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WIPRO","path":"data/ema-scanner/warm/WIPRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"YESBANK","path":"data/ema-scanner/warm/YESBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ZYDUSLIFE","path":"data/ema-scanner/warm/ZYDUSLIFE.1m.json","status":"VALID","rows":3655,"errors":[]}],"warnings":["Historical caches do not prove live availability; coverage and signal validation belong to replay.","OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification."]}

Bot health checks: 7; બધા સફળ: હા. Source hash અને runtime boot અલગ પુરાવા છે.
Evidence ID: 2ecbd743b4f18f1c5c31431f660ff30f4703bbbfe5a059239f87d598936996c9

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
- data/ema-scanner/warm/360ONE.1m.json — SHA256 9d1037a39c1a729f9f5a75113f04933b0c604479339bdfacc3b36635f4994537
- data/ema-scanner/warm/ABB.1m.json — SHA256 7dd2b0e3b6c0d0a89fa3cfc624b4d0820892c91c6ce532abf0a83f55f314c273
- data/ema-scanner/warm/ABCAPITAL.1m.json — SHA256 448c40535ee1cec719d2f2c11d22a62cb17068a14e10a54712043d0741a1ac50
- data/ema-scanner/warm/ADANIENSOL.1m.json — SHA256 d270eeb75d986693931e97b790d8af000c977469ddf4bf535f36387607fd9428
- data/ema-scanner/warm/ADANIENT.1m.json — SHA256 1c67d57999936cf17b50b57a78bf8b24ee1648f318cf7316bfe424e7921d827d
- data/ema-scanner/warm/ADANIGREEN.1m.json — SHA256 981a3540c995297115b2c505c9917b9f8ef7b2878ba218211a82f2a3be2b260b
- data/ema-scanner/warm/ADANIPORTS.1m.json — SHA256 54a6893003db0a9ae4bd1de95e599986b4f3925df1d3c49a324cfb18a57df71e
- data/ema-scanner/warm/ADANIPOWER.1m.json — SHA256 6a000de34ceef5f3926a0a4c5bb42f0a81c936ad73258af9a9c91a763e814ce6
- data/ema-scanner/warm/ALKEM.1m.json — SHA256 135d93b1848df750e44db5425c3c57947fe83d414545386bd890d0080d467564
- data/ema-scanner/warm/AMBER.1m.json — SHA256 99e3022379d4eab8e45c6708f69b4e545b52da33408aa56ac4bffef18df47643
- data/ema-scanner/warm/AMBUJACEM.1m.json — SHA256 d85d90cec5f4155dcc7fa2644ba5064834b36972eaef8150829baed2a4cc68b4
- data/ema-scanner/warm/ANANDRATHI.1m.json — SHA256 3d04d9dde33bb341752bd8f8eb8b1b58c49c77e76d040511e04e4dbd74879b3f
- data/ema-scanner/warm/ANGELONE.1m.json — SHA256 0a053618fbba50ebae16b850fdce5d03765e4fa3fae6eca96d519748f76e58d6
- data/ema-scanner/warm/APLAPOLLO.1m.json — SHA256 5857eb19e2c510898a808365d4c6fd557da54e5c2ad43b4c54a4624b406ab546
- data/ema-scanner/warm/APOLLOHOSP.1m.json — SHA256 2e1c7844992707afe00b02e3b8ab432652bacc3bfc832e13ec965accf177b201
- data/ema-scanner/warm/ASHOKLEY.1m.json — SHA256 3579f8bbacb865e519d2556f80fbbcce1f055bda7c162f65b904cfe00623bd74
- data/ema-scanner/warm/ASIANPAINT.1m.json — SHA256 19c2539a3e470a9c6067d42f61c9e203d990d692eca460b6058fb517b731d845
- data/ema-scanner/warm/ASTRAL.1m.json — SHA256 5654bee67a50b9bc381bb6fa8f054dbbe02dc743ec97423b7a3a4c465b0a5e5a
- data/ema-scanner/warm/ATHERENERG.1m.json — SHA256 d559f59d952fe411945b550b847cfcdee88cca1ae01c19d83780d486fceb108d
- data/ema-scanner/warm/AUBANK.1m.json — SHA256 81a848155f54e570fda4188790d3bc5d9f9f29553c5b7f4aa3d1fa0650b09962
- data/ema-scanner/warm/AUROPHARMA.1m.json — SHA256 2e2514ae5dfc543353d66e7eac0d7a5cfaa85b21af46ad5a64f0ba0b9f70bdd2
- data/ema-scanner/warm/AXISBANK.1m.json — SHA256 bf478e85e71e3bb29560b3cc97f09c3db51e7bb4716bc2dd4cd2071112738bfb
- data/ema-scanner/warm/BAJAJ-AUTO.1m.json — SHA256 0425054f754da49bec8dcc4fa4b05dd668b9540e0cda1ab5372b622484a76534
- data/ema-scanner/warm/BAJAJFINSV.1m.json — SHA256 41e9b516ff3a07a17838e21badd573b8450c3b1957491345739f9337c8dfc0f7
- data/ema-scanner/warm/BAJFINANCE.1m.json — SHA256 6f76879fbc6775772f384553cb213bd789dbef9a0b4be889d0eea0abe1afdd83
- data/ema-scanner/warm/BANDHANBNK.1m.json — SHA256 c95f4b16c420e00b88d2b756bcce4be8651942024029415a4cb98f93bb472ded
- data/ema-scanner/warm/BANKBARODA.1m.json — SHA256 1fa3cc7d6a7521e5d008da384c9a7617b26fe808f262259495c56bff8122f631
- data/ema-scanner/warm/BANKINDIA.1m.json — SHA256 3740d6bb07a9163ddcf1550c82f5e4096394c2d87c83f0a174263ba2b2bc2b64
- data/ema-scanner/warm/BDL.1m.json — SHA256 a830e2dbdda8d560a2c01214efedac561bbb16bc537ecad49c36d8b850fd151f
- data/ema-scanner/warm/BEL.1m.json — SHA256 7928ec0b3f2f27b21c89f6328137cb04110b6160b0c53d725fd195fb8c927621
- data/ema-scanner/warm/BHARATFORG.1m.json — SHA256 1a9f2ce474d965841f2ccc5a914fc2d7ad5a3eb00c65fe4d744cf7d966f0c16f
- data/ema-scanner/warm/BHARTIARTL.1m.json — SHA256 e35851577e68766ef69853b92a8d8d6297273be0c262fa9a4f579e4f757b67b7
- data/ema-scanner/warm/BHEL.1m.json — SHA256 3c4e4111ceebd702f2b8cc1af797dd7366382ff76efd09e3ed1f772eb9107144
- data/ema-scanner/warm/BIOCON.1m.json — SHA256 8b70c305f6ea38235ff4f24b580f21ffda04f19b03e0cce30c083de1a392e20a
- data/ema-scanner/warm/BLUESTARCO.1m.json — SHA256 54d4bcdb5377913eca663e38e598ca666945fe6933ad0c0b855c2cfc04e11487
- data/ema-scanner/warm/BOSCHLTD.1m.json — SHA256 c2a016217d26ead522eb8530157a7b994fa6b564b8e4e2330ed2a7f4e792aab4
- data/ema-scanner/warm/BPCL.1m.json — SHA256 64813770048d91aeefe1a19181d1528ae20916bce5e1c487019c24aac1873c0f
- data/ema-scanner/warm/BRITANNIA.1m.json — SHA256 f343258f836207af42f811ca4a12ff29d2d70e7d3137132a1ff08c95b73442b4
- data/ema-scanner/warm/BSE.1m.json — SHA256 88bad696e535bf0bd1d9a93f8c8324addadddc94aac0ec25d0a5daad397c2ad7
- data/ema-scanner/warm/CAMS.1m.json — SHA256 bf85177a24a97cbfb40656407e118ca30c9123dcc0e10158e0786c2b6274b8d3
- data/ema-scanner/warm/CANBK.1m.json — SHA256 497cea5c279f1f7cc74999b63155e47eebd1299448675bdabe470d10d0a42d2e
- data/ema-scanner/warm/CDSL.1m.json — SHA256 9cf6e20103b6e383953f2565539d84e3ad136862417d9019c8185f992ac375c7
- data/ema-scanner/warm/CGPOWER.1m.json — SHA256 2b06d24561a67e2b59bd265a5cbdced92c57bf6fa97d0127e783565d1d12d054
- data/ema-scanner/warm/CHOLAFIN.1m.json — SHA256 b5dc63fba4828d7cfcc52319cbc5226426ffd9bb78d0c945ca28d0286ee62f99
- data/ema-scanner/warm/CIPLA.1m.json — SHA256 2194ae06ab0246d8f196555d2b519ad7201766eb4d6ef9eb79465267350a4b7d
- data/ema-scanner/warm/COALINDIA.1m.json — SHA256 c0ff3d334cacdb9ebb4b379d577fc14447e7031b9ecb17bac12044b3492e9bff
- data/ema-scanner/warm/COCHINSHIP.1m.json — SHA256 6c80bfe756fc428c4789037699998df7989d38b907c6c4df8383fc79c9d6a1e6
- data/ema-scanner/warm/COFORGE.1m.json — SHA256 499f61c5b1ff2d27a41b75ae2e70f9b416fac8c413c7a4a99f68684b4280b1be
- data/ema-scanner/warm/COLPAL.1m.json — SHA256 9fa15f717cfa2a96f9f7c4e4f66caae9a6d46fdf0e2f72e3dc1000014a160bad
- data/ema-scanner/warm/CONCOR.1m.json — SHA256 4ffbc5c9abfb270f4d57ace0289f4c72e658a797f1cb60716caffe84446380e4
- data/ema-scanner/warm/COROMANDEL.1m.json — SHA256 a9189e58336ab2ee46a9f707e00fa354bd98c44e327d52399755d11cc79e2e14
- data/ema-scanner/warm/CROMPTON.1m.json — SHA256 0a1f8f2c468ea4f923841bbf9ff88512fa3584f16b0a7d6d5ac1d231d0eb9669
- data/ema-scanner/warm/CUB.1m.json — SHA256 541669bb0c6cd8259c1cfd4455f90a77f047d1a03070cdf223a7cddff5c7d19c
- data/ema-scanner/warm/CUMMINSIND.1m.json — SHA256 f9eccdc98be32240471ef2d22c3cd455299edea385cfc45765f1dca7ba6bf94a
- data/ema-scanner/warm/DABUR.1m.json — SHA256 1f74b12cacb8b6a5e0b02220b53cefe632d8a1772aa4281e8ceded07833f269f
- data/ema-scanner/warm/DATAPATTNS.1m.json — SHA256 05c76875c590cd6884fa1281ffa361e2e80fa80d446ccabfb2c8c1d282f1e532
- data/ema-scanner/warm/DELHIVERY.1m.json — SHA256 ad2176d020a0f47e7b070d18dc7e23df7f678b005274670084ce13081db77279
- data/ema-scanner/warm/DIVISLAB.1m.json — SHA256 a0167ca77a38a9e22bdb79136990d129514daec2dd3b8924b7b6c5132952236a
- data/ema-scanner/warm/DIXON.1m.json — SHA256 2a8e9d83e06a213ab2fca7e5c27f1d1eb4c5f444774dee2f1f2c044ba7a4492e
- data/ema-scanner/warm/DLF.1m.json — SHA256 c87195823605afa16c0a926db108b19a57fd9d0287955c6e918adc0155a3fb71
- data/ema-scanner/warm/DMART.1m.json — SHA256 b55826a8dd422cf356349b2e901e9f57498fc68e0469fa423b40982375a0bb19
- data/ema-scanner/warm/DRREDDY.1m.json — SHA256 a2842371008dc5ec01351877d4574915d8a54722eb1e930760bd843b06b37478
- data/ema-scanner/warm/EICHERMOT.1m.json — SHA256 b4c9f56eda2deddcbf32180b4357a64d9166e7a23a5f652a08824bd176d22f4a
- data/ema-scanner/warm/ENRIN.1m.json — SHA256 44fbb9c3996f8a2c42bb6e528a8f2becfa2b145c463c4263d3f52b2c17837c43
- data/ema-scanner/warm/ETERNAL.1m.json — SHA256 fcee4dd459d3ab5f7764c96b503e8e1a60428ea510cd8a79348f92a46cb74bc5
- data/ema-scanner/warm/FEDERALBNK.1m.json — SHA256 014ccad26cfc72442f4297cd066488938ae42df3f51af2340a79a5263022c8e5
- data/ema-scanner/warm/FORCEMOT.1m.json — SHA256 68dc0193703b8007392925dc908aeba3cc2475821d6dc9d6627a46b883ce3da7
- data/ema-scanner/warm/FORTIS.1m.json — SHA256 92ef8ec66e249aaad62849e428018fe5df182489c07d2729f4e8616a929a701d
- data/ema-scanner/warm/GAIL.1m.json — SHA256 5943dd2089fc1c9f5c011e492ee9ba42da6e8ff2c1f671edce1c657665d18b35
- data/ema-scanner/warm/GLENMARK.1m.json — SHA256 b13bbbcba83d1ecc9f8d04ec333339cc793498adef6f9a300219b51ff88eb650
- data/ema-scanner/warm/GMRAIRPORT.1m.json — SHA256 fe2c59016cb63a53fd2823c882efc1a51a1aed95ab78a92865bcd8cb278c1f30
- data/ema-scanner/warm/GODFRYPHLP.1m.json — SHA256 a5b91f0550b23008d9531ea57d46535727875486f9d1da397e29f4bd89a8a543
- data/ema-scanner/warm/GODREJCP.1m.json — SHA256 058a08f3b51b0393b34230fb75eb5e21bf1584dae1588fb18e171c4c3abc4453
- data/ema-scanner/warm/GODREJPROP.1m.json — SHA256 76716c379e141bc793f4d357177b73288add91bc75fd3f64dd94c991406e3120
- data/ema-scanner/warm/GRASIM.1m.json — SHA256 c1a60988b8cd7bef4f4b63b84c77975b4a6cbcd325119fc23ba33d603238cc48
- data/ema-scanner/warm/GVT_D.1m.json — SHA256 788b2962019056b50244689302c1b924af6b13cd8c5dde35cf0af13dff2e146a
- data/ema-scanner/warm/HAL.1m.json — SHA256 7094e9cc45026ffb96bd5b6bf1cfad4e274b8b1640d7e389f62f2118253d5eda
- data/ema-scanner/warm/HAVELLS.1m.json — SHA256 9c6bb9676c16c0357201a86217623c154b66720c31b796e90c5a4dbb2782e769
- data/ema-scanner/warm/HCLTECH.1m.json — SHA256 ac10bc7d8a659b0e2c17391f6d504bab6c62462af55dee6efbd278b1177ffc9c
- data/ema-scanner/warm/HDFCAMC.1m.json — SHA256 9ddc978c249f1e8a6bdf9c74791aca246d87ff130294f565081bf992960437f1
- data/ema-scanner/warm/HDFCBANK.1m.json — SHA256 8ec68bc101958a2d5821e0d926d0189ec2024dfadd2aea7dfefd763456a06914
- data/ema-scanner/warm/HDFCLIFE.1m.json — SHA256 7ba30190ec91f141bdcb80a1d0ccdb6fc7f763f5fee40b8b920d085a7ed237f2
- data/ema-scanner/warm/HEROMOTOCO.1m.json — SHA256 51f6f789d65582e40f74411052e7fe8090099538751537c5d29920568be666a2
- data/ema-scanner/warm/HINDALCO.1m.json — SHA256 62cdc4481c9dc70b1052519d45396e4d971c6006ba4ce1edf88bd06f0127281c
- data/ema-scanner/warm/HINDPETRO.1m.json — SHA256 6d41b82937ccd4a0201b33a694acf1cee736a9c8ee83835f837e104c57adf53d
- data/ema-scanner/warm/HINDUNILVR.1m.json — SHA256 3fe637f63529c88d1082a3d5ff859411d35d2e12f04b959f1893a2fe4795846c
- data/ema-scanner/warm/HINDZINC.1m.json — SHA256 8b2ad077d69057e1e374b953d25418f6930f78a3bf721ffc4d10f7ec1cd54116
- data/ema-scanner/warm/HYUNDAI.1m.json — SHA256 54fa4969bd82ef56ce3b521d9ff6310fb49d6d76d1fe6875fa2a167ce1dfef14
- data/ema-scanner/warm/ICICIBANK.1m.json — SHA256 36645c1e06b2ee4415a4228d5af9ed12a896a6679fd15cc146984cb1f0b61b48
- data/ema-scanner/warm/ICICIGI.1m.json — SHA256 ff492e0d6aa84d50df7869dc8ab0d61bd482ab89b8f7c933e2354ccb1ccbee45
- data/ema-scanner/warm/ICICILIFE.1m.json — SHA256 14db5c4cbe19ddf85a5d344c7caf520176929597a3cf5b3e08a01d446b2d91bd
- data/ema-scanner/warm/IDEA.1m.json — SHA256 3006bf72e97e940e89d851f5ef8d84649470e97b6a5e5b6e5b05987426711d1f
- data/ema-scanner/warm/IDFCFIRSTB.1m.json — SHA256 0277b876f422b7a8ee8baa9fccd2c8961c2f41ae8f6b0fde2a211c09b5b11fe0
- data/ema-scanner/warm/IEX.1m.json — SHA256 5a0f223a80d5126a35c6860249c5c37cb5cffc5e9c5236cfdb21a375eb54c179
- data/ema-scanner/warm/INDHOTEL.1m.json — SHA256 6365479d837e0c13b883b9532121f709c05837b369dea97de8f669be97fa233f
- data/ema-scanner/warm/INDIANB.1m.json — SHA256 c4ab4d5a6b455053e65d1f38156e0f5d22d6ee1f20806a1852b8b7a9c57119bc
- data/ema-scanner/warm/INDIGO.1m.json — SHA256 fa6c43c645a899a80688709487ee55c3f125147bbb376660f0dac7d3aa2d42a5
- data/ema-scanner/warm/INDUSINDBK.1m.json — SHA256 f18b16060e5cfaf1b789016c4403e972ff1d78a63c3fee33b576eca1db4050fa
- data/ema-scanner/warm/INDUSTOWER.1m.json — SHA256 74378f7bcd8dc926916b4c89224462d402cd2470e879253c762e70e23589b010
- data/ema-scanner/warm/INFY.1m.json — SHA256 248e66a7f10f7ccc3d010bfe77a82ec40ce79c85e5dd068819fb2dd196d08546
- data/ema-scanner/warm/INOXWIND.1m.json — SHA256 19d7d8de97ac309fab7a651a021b1d81fa98882c0cec211c7231966e907fa2ed
- data/ema-scanner/warm/IOC.1m.json — SHA256 556273a17a17474de9f4ee441754183951d77aa5144eab69edc7893ea06fcc82
- data/ema-scanner/warm/IREDA.1m.json — SHA256 4d25dd941c89f7b475cf57f20caa708216c9151776047cec230cf218b1ddcdd8
- data/ema-scanner/warm/IRFC.1m.json — SHA256 18d6d2a690bfbd3ee0fc3ab5a70bf724e35262d5ff1e4844d3253905ddc830c9
- data/ema-scanner/warm/ITC.1m.json — SHA256 32e62f45b6481cb328cc5c568ffebb16bbe20dbe96b63f66a2b7e08eee56bf1d
- data/ema-scanner/warm/JINDALSTEL.1m.json — SHA256 951ef6019dd354c1e9c71bc45c5d6df6953b6c22b4193a9ebe6a748c03cd6cc0
- data/ema-scanner/warm/JIOFIN.1m.json — SHA256 895ab19c6358e8f0966969ea18786c96866b0dbdf538691c49f6ea553824bd77
- data/ema-scanner/warm/JSWENERGY.1m.json — SHA256 41284111fb6639a37407e2e852a87097c03570c43c306058f300e901e2cecf43
- data/ema-scanner/warm/JSWSTEEL.1m.json — SHA256 969e036d34d02b113540bf70bdfd0dd43ce0ca3102976b89a48657ff21377f4b
- data/ema-scanner/warm/JUBLFOOD.1m.json — SHA256 8fb505c77d3d772272707b7d6a9bf00f7f56a20424030c679c0932add57fa7f4
- data/ema-scanner/warm/KALYANKJIL.1m.json — SHA256 d02a15376d3d5c5fdbed83f701d7a694a877b21a00e99dff178b7ed68e93b160
- data/ema-scanner/warm/KARURVYSYA.1m.json — SHA256 56e8fa1121ffb5722b00007d1df71d0902580871a8c5932f40df2da397aea386
- data/ema-scanner/warm/KAYNES.1m.json — SHA256 ceb60ea19c6568070c5f8d44937a4b0e94dd456612aad576d120260237fefb54
- data/ema-scanner/warm/KEI.1m.json — SHA256 89c2eeed93ccf0f2eed403385ed5aab04da42497e174a87bd6a313aff80f4c3b
- data/ema-scanner/warm/KFINTECH.1m.json — SHA256 277023985f75db40ebb990cf13f6df652f7812a25103d66f8f1fa47e920a8b69
- data/ema-scanner/warm/KOTAKBANK.1m.json — SHA256 c0ba24f16cf679855b42e5c6486a186a91ba1886415188e010f096277009a6ed
- data/ema-scanner/warm/KPITTECH.1m.json — SHA256 09f8f1b78991b3f8ff224f048362308c54c03d88e82b773ad7804d0b33f3bfc3
- data/ema-scanner/warm/LAURUSLABS.1m.json — SHA256 1c549c70b5d2ebf4f517b7e0965526d0d3faad2f9b6728fc81deac21fe214b7b
- data/ema-scanner/warm/LICHSGFIN.1m.json — SHA256 500f25269057d6f57c2c5383c6a85c65c6edccd595a2bf8422f2d55391c307d1
- data/ema-scanner/warm/LICI.1m.json — SHA256 70eb86920b09830194843f876ab3f1a93acabbfb36bf804b678c594a2b2083ea
- data/ema-scanner/warm/LODHA.1m.json — SHA256 784cf8a934bbd832721456cb1c4c5677c84f30da66015c57dc26a174600433de
- data/ema-scanner/warm/LT.1m.json — SHA256 31d239532c7b8c8ab7c5e89cdd49afca6f3db24915c5df8faf06b6eb5df707b3
- data/ema-scanner/warm/LTF.1m.json — SHA256 7fcc75ebff7023d317821428d40782d75e3a38a58d49853658d9b6389787fa6a
- data/ema-scanner/warm/LTM.1m.json — SHA256 52d4daa481a40c9750392020e588cf0e291ac0c78a2603e1df9c564ed7cdb142
- data/ema-scanner/warm/LUPIN.1m.json — SHA256 eeccb2269353ed0dd9eae35c471f7b873b3dfeae36e42040d846a14141a01a84
- data/ema-scanner/warm/M_M.1m.json — SHA256 240ec8f10569b7c2ef2a8911a49662a152dce328f3ae922c402599d793facbdc
- data/ema-scanner/warm/MAHABANK.1m.json — SHA256 60eeb38d2530e1dcaff759a987b032166a369d254d3a308f8b8a935820a79da0
- data/ema-scanner/warm/MANAPPURAM.1m.json — SHA256 bd32c52907564d01f2c0db00ec51f84e323a5f29d17a4123ced10234ef7704fe
- data/ema-scanner/warm/MANKIND.1m.json — SHA256 24693a23effed3acc8f927f60937a4fd2c364c6a6e2e106a22451dcecc050a92
- data/ema-scanner/warm/MARICO.1m.json — SHA256 e841c0368df590b18a367a52ca452247ace8261e561d5f9b8aa849cc4f3e29c8
- data/ema-scanner/warm/MARUTI.1m.json — SHA256 4d30ea2780f0464a54e82b333386ce80965078115c3cdde1cfca6c35416392b3
- data/ema-scanner/warm/MAXHEALTH.1m.json — SHA256 0bdaa8864264b81c3acaece32fedd8b21ec0ece752f7e5c148f90f6f95e1ed2e
- data/ema-scanner/warm/MAZDOCK.1m.json — SHA256 ec8d24eba2a022aaa87a9dd80ab3c2c360575b9c7109f60c20b85c7689caff44
- data/ema-scanner/warm/MCX.1m.json — SHA256 99c9d1fd470b73b4dd949a75943bf668e0958d34a85412e3d9ec80810a7bbe6a
- data/ema-scanner/warm/MFSL.1m.json — SHA256 dfcd9742952153f459a16fddf6775023f4b08182cdb87c5d59c9fe52d2ad725a
- data/ema-scanner/warm/MOTHERSON.1m.json — SHA256 4737c137de773bc8e9ac4f089e68aa24fef9c80a3c707c8f39e28d13a89d3a1a
- data/ema-scanner/warm/MOTILALOFS.1m.json — SHA256 89229466e35e4c0b2a5d5c4046f7a5746ca444c50dc1fb332d37bbc9d32cb966
- data/ema-scanner/warm/MPHASIS.1m.json — SHA256 855745ce7ca8d17844d68ab018827eb3dbfc7bcdd489142f133bb40f16d5b26e
- data/ema-scanner/warm/MUTHOOTFIN.1m.json — SHA256 8bc33504faebb22e317fa47fc55ba332e08fd5693fbac94df1d23a2104fcd1ed
- data/ema-scanner/warm/NAM-INDIA.1m.json — SHA256 233583d86b250ce1e3415859bcede7ef40c69c43b0df8f94dbeb0761e1b8e3d1
- data/ema-scanner/warm/NATIONALUM.1m.json — SHA256 2336df6d175d78b4e907904cdf6756f270c7f2b76f250c70efaf7dd170cd8d03
- data/ema-scanner/warm/NAUKRI.1m.json — SHA256 9f91ef31a45a6626ec55a7da26c49129f355f08459193f625de883dae621297b
- data/ema-scanner/warm/NAVINFLUOR.1m.json — SHA256 51a9552bcbe3bce560cb018386a05850235356541602bf63016ebc58b325322c
- data/ema-scanner/warm/NBCC.1m.json — SHA256 925ae538492eaad2f396650aeedc551d670c8d3d9a796da79491499011b12e59
- data/ema-scanner/warm/NESTLEIND.1m.json — SHA256 001266ac9aa2dc3224e81019cf74798639215c5b84ff36ce495a2752ae547126
- data/ema-scanner/warm/NHPC.1m.json — SHA256 63d7a3c6cc4f361674a2ec5a19c9a3b4ef4e2cb3f67c79899acaa1b30854b20c
- data/ema-scanner/warm/NMDC.1m.json — SHA256 bbaf85b170de141d13c6ec7c35f6f073675f522257f6e1846cfe7f8c5396a8a0
- data/ema-scanner/warm/NTPC.1m.json — SHA256 c39e56c49cca1533a9dcf531cc4b4c49b5cc5452df1e7a95c470512ebdb38876
- data/ema-scanner/warm/NYKAA.1m.json — SHA256 e782bfc40435236a6881776719ab4e7b22621fdb397db9e1d3acdcecc1b79b9d
- data/ema-scanner/warm/OBEROIRLTY.1m.json — SHA256 8013b86c6028b32342f39e99e9ed3398d6fb92931e412d438eae159938051612
- data/ema-scanner/warm/OFSS.1m.json — SHA256 f9ca35c0941128acad83e692228833b69d8f6c8633103a0e54371c996e5fc3f1
- data/ema-scanner/warm/OIL.1m.json — SHA256 76d1710ba6573a6b808f163e1036c348e558c38e024689a481f4a371fc16981c
- data/ema-scanner/warm/ONGC.1m.json — SHA256 5ccc23a7c57f14da4afa2a49d1eae0d3b5f2a980b72535907d4dca57f567130d
- data/ema-scanner/warm/PAGEIND.1m.json — SHA256 8d7d80811f9301ae0a95bd27df401f6eed965615f155ebeca22afad32449abee
- data/ema-scanner/warm/PATANJALI.1m.json — SHA256 5c991df7881b89a6fb6bf2e9ea32eb5febc5196ad8109869021b4d5bf570f9f9
- data/ema-scanner/warm/PAYTM.1m.json — SHA256 05c0ff0affb57d89d7d2936526bea3055e873682156afe79570299bfe2b1c586
- data/ema-scanner/warm/PERSISTENT.1m.json — SHA256 ad2a8bfeb5f4db9c731c3e353f4316b2392e8d0009b08503a41142072c25695a
- data/ema-scanner/warm/PETRONET.1m.json — SHA256 9c061f462692e20a89d05df7b7518a7fba15864c20ccd83f647909e8cb74f6e1
- data/ema-scanner/warm/PFC.1m.json — SHA256 6094a0e6c40d70edf5a65d9ada94aa176a2c8d11e81f7e6f9426fb7945f59b24
- data/ema-scanner/warm/PGEL.1m.json — SHA256 7ac1e26966c1737a0eea5ccc88747f9c57a29360b9f4d73ed6b927ea9d1150be
- data/ema-scanner/warm/PHOENIXLTD.1m.json — SHA256 012a0552e20dfe2a6d08a63b5fe48586c21ed62ec48bd840423c10204daa479d
- data/ema-scanner/warm/PIDILITIND.1m.json — SHA256 ce8998cec095c30098be76510d2667de77a9e0b473210c510edcb55d7014dc60
- data/ema-scanner/warm/PIIND.1m.json — SHA256 3c51fdca0e70b32779c170deaef7c1401f00715615dab430bf714ebb31689489
- data/ema-scanner/warm/PNB.1m.json — SHA256 f21cab55fca5be9c0f0b794449241025229156b3ba70235201d30e48d4b3854f
- data/ema-scanner/warm/PNBHOUSING.1m.json — SHA256 39aabbd875e398eca08cd527e6b3aac51a27ac2cc23fb3b781b6123558ae9eb1
- data/ema-scanner/warm/POLICYBZR.1m.json — SHA256 5dffac66e1e389777021ad0c220c970bb462042507a3523b78ca53492b42a49a
- data/ema-scanner/warm/POLYCAB.1m.json — SHA256 5a6060f9c77cb8103717d4b97d0f5200983a50bdc645d72657f95fd1dcba69dc
- data/ema-scanner/warm/POWERGRID.1m.json — SHA256 f55fa4c63910f4475a251d717407a0ca9f866944d4b15a7ee7a27b8767e51a73
- data/ema-scanner/warm/POWERINDIA.1m.json — SHA256 9e2853c936055c45ec4f91ebb57a222d8824c5800bd0cb5a4969d06c2cc43392
- data/ema-scanner/warm/PREMIERENE.1m.json — SHA256 6f1a62fa7ca19e851b1bc03c7df6eb60bf67c2b0773a3718ffec4a46e49f3ade
- data/ema-scanner/warm/PRESTIGE.1m.json — SHA256 02df6d206fe92424c875b48e6fdfce58b2bf08217aea216396757c7ed309aaec
- data/ema-scanner/warm/RADICO.1m.json — SHA256 04fe8e5915ed288790f1071c338078407a3f9a8b08d3eb24428d2e18ed23ff6b
- data/ema-scanner/warm/RBLBANK.1m.json — SHA256 15334f7458eaa7376702e93d1c0dae492b9fefe8a1560bbb3e09c1edaebfacc0
- data/ema-scanner/warm/RECLTD.1m.json — SHA256 6f188e549048ac8467a4bd16f1b02ca34f08f25aa2bdb4047e31a64ef316bfa7
- data/ema-scanner/warm/RELIANCE.1m.json — SHA256 a7bd6b1424b130dfa75f89d17725c194dbf14036f81ae88fbc791cc507186ca3
- data/ema-scanner/warm/RVNL.1m.json — SHA256 1c2bd5da8edc747e30fc8185baf557a8d4f550e256b71d55c24cc74dbb67dbe9
- data/ema-scanner/warm/SAGILITY.1m.json — SHA256 73d306d4b241b4b904172c45d0f33a94832a5e6dfa77bdf1cf1d60491c9ae799
- data/ema-scanner/warm/SAIL.1m.json — SHA256 1fc22ccaae0ee02b3833a038a9ad53e2de7457bbd948b213561dd0eb77bf2e1b
- data/ema-scanner/warm/SBICARD.1m.json — SHA256 026f9a2c0994874e7c793d86549f2f2ef1ac71319112d1288d06af17ae80efc9
- data/ema-scanner/warm/SBILIFE.1m.json — SHA256 b10e2b651696eab024a66283301ce98a790772e7f980a2ac97126663b206b624
- data/ema-scanner/warm/SBIN.1m.json — SHA256 44c0d58c21b224976fd07f29b3bfe96c6a2243b9843c9ba66b78425cbfe1f547
- data/ema-scanner/warm/SHREECEM.1m.json — SHA256 4037dbac61c875f9483ec076b939e054955e81bfbdd749953fd43488a2fc1b75
- data/ema-scanner/warm/SHRIRAMFIN.1m.json — SHA256 7c5713b137c339a818dacd25a5dfbeec00778feab97aee849a5e1ac16fb4eb27
- data/ema-scanner/warm/SIEMENS.1m.json — SHA256 e871eefe29f5d8eff8eaaa7d3647265bff9db43e12096bb279c1bd38899ec8de
- data/ema-scanner/warm/SOLARINDS.1m.json — SHA256 f4d31de26bd63f52439f2c81b3b5495b00b68fe6609438dda7860454893d1735
- data/ema-scanner/warm/SONACOMS.1m.json — SHA256 a3c3a85b3f6fa60ac070b547a9c575edeafb3d4a674a67a5f9295d9e205c824f
- data/ema-scanner/warm/SRF.1m.json — SHA256 949f35c45249d481d11f9b8e2d3183b6188eceab1cf889607dfbd533a04574f6
- data/ema-scanner/warm/SUNPHARMA.1m.json — SHA256 9e45ae6a725060bfc35c5023cbab8d03bc4157395875bb4eac58ff520501a416
- data/ema-scanner/warm/SUPREMEIND.1m.json — SHA256 93d2d92e2d6aba12d7a5d0d58bb50dcd4d1cc5e7cf1706bc99373848106e45aa
- data/ema-scanner/warm/SUZLON.1m.json — SHA256 7c65c1db040067f48096b9168da955707614d0a298abc034de385f37aa73b245
- data/ema-scanner/warm/SWIGGY.1m.json — SHA256 c4da60ddf8dcc4f1d5f0ea5393a58edc3532ab95587938bb793e65c50fd017e4
- data/ema-scanner/warm/SYRMA.1m.json — SHA256 9e1e1613c2e1c3f34f5d6ffc871a300c0eebe900ed0c7d6d0134bc1289ba6687
- data/ema-scanner/warm/TATACONSUM.1m.json — SHA256 f73e564f1546245d8e671cf1022ccd1db1fc9be7306bbe1f751aa8850856f69f
- data/ema-scanner/warm/TATAELXSI.1m.json — SHA256 5b1d00851da3dc9c3980d1dd75fddeda9ea2dc824422ebdc8e7c686cf9b3d69a
- data/ema-scanner/warm/TATAPOWER.1m.json — SHA256 be71d45eb3e0e7eb571a7921184837e5f7ee145907e7a2ca59c51d77c69ed1d2
- data/ema-scanner/warm/TATASTEEL.1m.json — SHA256 812a19f713aef864a3b3570719dfd6f61532230f3938d2b33eed3838807f3108
- data/ema-scanner/warm/TCS.1m.json — SHA256 95004e8f7093e439dd860275ede5f3c420b2af64cff48f2378b5d4568fe5ca1c
- data/ema-scanner/warm/TECHM.1m.json — SHA256 4e2ea23c20e1c899406d0ff629b07f0fadb2f62c63e528218a092e2ee9fcbf46
- data/ema-scanner/warm/TIINDIA.1m.json — SHA256 3e455eae0ab86f302cc8689b41a882b963ba818553f7f89883b8589ddbf3c6a0
- data/ema-scanner/warm/TITAN.1m.json — SHA256 e577352c34e57504fdbbd71958fe42587087aaba04c48231ade809460f651525
- data/ema-scanner/warm/TMPV.1m.json — SHA256 46460764493e8724bb6a28db07680ffe197540546309fcedf3d662a8a61adf86
- data/ema-scanner/warm/TORNTPHARM.1m.json — SHA256 e8fdbc505f391571411fba09ad312a86f0e4249be06ed5344c8ae439321f8e1a
- data/ema-scanner/warm/TRENT.1m.json — SHA256 1c4c7d6fb1cc3cedb3f24b23eff0576afdf621579a420fa21356fafb01b2d6d2
- data/ema-scanner/warm/TVSMOTOR.1m.json — SHA256 d0519f26bf9bfc3ce145b5d71eb0d6085dd951c875e899acd5e4a6628b96ed19
- data/ema-scanner/warm/UJJIVANSFB.1m.json — SHA256 b271629052fe53e72637e0b0c9a4519f3b772a3142fde94445c076175aefce23
- data/ema-scanner/warm/ULTRACEMCO.1m.json — SHA256 9c6ff0db757b73b340f70dd038f39359deba63a3244f282ac805921144837be9
- data/ema-scanner/warm/UNIONBANK.1m.json — SHA256 e1373a0e3132ef24f8c54733b586c5dcfa6cdd5d07d74eb5f007af75145d9e08
- data/ema-scanner/warm/UNITDSPR.1m.json — SHA256 2aeb0df30e6f03af37ed3bfd5458689d9f976bc1f5a6e31ce7a8d3cb88b61643
- data/ema-scanner/warm/UNOMINDA.1m.json — SHA256 de65f92df457f3189418515649317d1dadbd1e4076f805a50c33a3b9cff767de
- data/ema-scanner/warm/UPL.1m.json — SHA256 94ba886ce103c8fe14e17bbf7c12417472a729e15500361a6e988fb0450ebea2
- data/ema-scanner/warm/VBL.1m.json — SHA256 eda3cebdf99391e63a0a582cbe98b29e73ed71febfd6904e93c1b6b692b0a990
- data/ema-scanner/warm/VEDL.1m.json — SHA256 e019c9d3c8d51fcf2867a6f802361f6a2482d88dcbff32d414b55efe791002cd
- data/ema-scanner/warm/VMM.1m.json — SHA256 9c031e8f456667bfaed44f8f575834420989ffb9810f3cb4bc7a2c6bdba88bf7
- data/ema-scanner/warm/VOLTAS.1m.json — SHA256 d3976d0512bc08f3c6d6c9ea788525b6b422b1f34a1f081947be23fae144de74
- data/ema-scanner/warm/WAAREEENER.1m.json — SHA256 3ebdbc9a4da7f1ff10a8303329a7e60151bbc7d8468b6f178bb3e6f95b9da14b
- data/ema-scanner/warm/WIPRO.1m.json — SHA256 3a704ff77442ab0852c0edc39a9bef063aaff78ccff6729fdc8b8de417b458d2
- data/ema-scanner/warm/YESBANK.1m.json — SHA256 addeb8874b3019dadb2af95d7571e3d56dfda685dc0126722cc40f0e674eb233
- data/ema-scanner/warm/ZYDUSLIFE.1m.json — SHA256 1c64a1ef5716743f9fe991bb25e257a2f209724f462337a040dce603682bcb36
