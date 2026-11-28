# રોજનો Stock Backtest Report

સમય: 13/11/2026, 22:17:45 IST | સમયગાળો: 2026-11-06 થી 2026-11-13

સ્થિતિ: **PARTIAL** · હાલના નિયમોથી જૂના dataનો અભ્યાસ · કોઈ trade નથી.

| દિવસ | Stocks | મળેલા 1m candles | અધૂરા minutes | EMA + ST matches | One-side ફેરફાર |
|---|---:|---:|---:|---:|---:|
| 2026-11-06 | 218/218 | 78480 | 0 | 2048 | 421 |
| 2026-11-09 | 218/218 | 78480 | 0 | 2408 | 436 |
| 2026-11-11 | 218/218 | 78480 | 0 | 2306 | 555 |
| 2026-11-12 | 218/218 | 78480 | 0 | 2309 | 434 |
| 2026-11-13 | 0/218 | 0 | 78480 | 0 | 0 |

માપેલો સમય: 09:15–15:15 IST (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી; આખા 15:30 સુધીના sessionનો દાવો નથી.
Stocks = આ અભ્યાસના સમયગાળામાં સંપૂર્ણ ભાવ/volume coverageવાળા / અભ્યાસના સભ્યો. Membership અથવા warm-upની ખામી diagnosticsમાં અલગ છે.

| અભ્યાસ | પછીનો સમય | માપેલા / કુલ | દિશા પ્રમાણે સરેરાશ stock ફેરફાર |
|---|---:|---:|---:|
| EMA9/21 + ST10/2 | 9 મિનિટ | 8792/9071 | +0.009% |
| EMA9/21 + ST10/2 | 18 મિનિટ | 8508/9071 | +0.021% |
| One-side ફેરફાર | 9 મિનિટ | 1762/1846 | +0.021% |
| One-side ફેરફાર | 18 મિનિટ | 1695/1846 | +0.026% |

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
| CROMPTON | 12/11/2026, 15:12:05 IST | PUT | 10 |
| GODREJCP | 12/11/2026, 15:12:05 IST | CALL | 10 |
| GRASIM | 12/11/2026, 15:12:05 IST | PUT | 10 |
| IEX | 12/11/2026, 15:12:05 IST | CALL | 10 |
| IOC | 12/11/2026, 15:12:05 IST | PUT | 10 |
| IRFC | 12/11/2026, 15:12:05 IST | CALL | 10 |
| LTM | 12/11/2026, 15:12:05 IST | CALL | 10 |
| M&M | 12/11/2026, 15:12:05 IST | CALL | 10 |
| MARUTI | 12/11/2026, 15:12:05 IST | CALL | 10 |
| NBCC | 12/11/2026, 15:12:05 IST | CALL | 10 |
| NESTLEIND | 12/11/2026, 15:12:05 IST | CALL | 10 |
| OFSS | 12/11/2026, 15:12:05 IST | CALL | 10 |
| ONGC | 12/11/2026, 15:12:05 IST | PUT | 10 |
| PATANJALI | 12/11/2026, 15:12:05 IST | PUT | 10 |
| POLYCAB | 12/11/2026, 15:12:05 IST | CALL | 10 |
| PREMIERENE | 12/11/2026, 15:12:05 IST | CALL | 10 |
| SONACOMS | 12/11/2026, 15:12:05 IST | PUT | 10 |
| SRF | 12/11/2026, 15:12:05 IST | CALL | 10 |
| SUZLON | 12/11/2026, 15:12:05 IST | PUT | 10 |
| TITAN | 12/11/2026, 15:12:05 IST | CALL | 10 |

| WAITનું કારણ | નિર્ણયોની સંખ્યા |
|---|---:|
| Fewer than five of six closes move in the direction | 79936 |
| Fewer than four of six candles have directional highs and lows | 74892 |
| Movement efficiency is below 0.65 | 74275 |
| Last three closes are not on the directional side of VWAP | 40237 |
| EMA9/21 alignment and slopes do not confirm the direction | 35937 |
| Pullback exceeds 35% of the seven-candle range | 32220 |
| Six-step net movement is smaller than 0.5 ATR | 28222 |
| MISSING_COMPLETED_CANDLE | 25823 |
| F&O eligibility timestamp is stale or invalid | 5668 |
| NO_CHASE: price has moved more than 4% from the session open | 3105 |
| Seven completed session candles are required | 3038 |
| NO_CHASE: price is more than 2 ATR from EMA9 | 2003 |
| No net directional movement | 1478 |
| Stock is in the current F&O ban list | 569 |

WAITના કારણો overlap થઈ શકે; આ અલગ-અલગ tradesની ગણતરી નથી.
મર્યાદા: downloaded REST candles પાછળથી સુધરેલા હોઈ શકે. મૂળ live alert પહોંચ્યો હતો તેનો આ પુરાવો નથી. Eligibility મળવાના સમય પહેલાં WAIT. હાલના entry/risk gatesની સંપૂર્ણ trade simulation નથી.

Excluded sessions: 2026-11-10 NON_TRADING_DAY; 2026-11-08 SPECIAL_SESSION_EXCLUDED; 2026-11-07 NON_TRADING_DAY
Input diagnostics: {"status":"COMPLETE_INPUTS","membership":[{"day":"2026-11-06","path":"data/fo-eligibility/2026-11-06.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-06T04:52:46.065Z"},{"day":"2026-11-09","path":"data/fo-eligibility/2026-11-09.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-09T03:29:16.767Z"},{"day":"2026-11-11","path":"data/fo-eligibility/2026-11-11.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-11T03:14:52.941Z"},{"day":"2026-11-12","path":"data/fo-eligibility/2026-11-12.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-12T03:57:20.377Z"},{"day":"2026-11-13","path":"data/fo-eligibility/2026-11-13.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-13T02:59:04.371Z"}],"caches":[{"symbol":"360ONE","path":"data/ema-scanner/warm/360ONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABB","path":"data/ema-scanner/warm/ABB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABCAPITAL","path":"data/ema-scanner/warm/ABCAPITAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENSOL","path":"data/ema-scanner/warm/ADANIENSOL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENT","path":"data/ema-scanner/warm/ADANIENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIGREEN","path":"data/ema-scanner/warm/ADANIGREEN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPORTS","path":"data/ema-scanner/warm/ADANIPORTS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPOWER","path":"data/ema-scanner/warm/ADANIPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ALKEM","path":"data/ema-scanner/warm/ALKEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBER","path":"data/ema-scanner/warm/AMBER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBUJACEM","path":"data/ema-scanner/warm/AMBUJACEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANANDRATHI","path":"data/ema-scanner/warm/ANANDRATHI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANGELONE","path":"data/ema-scanner/warm/ANGELONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APLAPOLLO","path":"data/ema-scanner/warm/APLAPOLLO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APOLLOHOSP","path":"data/ema-scanner/warm/APOLLOHOSP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASHOKLEY","path":"data/ema-scanner/warm/ASHOKLEY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASIANPAINT","path":"data/ema-scanner/warm/ASIANPAINT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASTRAL","path":"data/ema-scanner/warm/ASTRAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ATHERENERG","path":"data/ema-scanner/warm/ATHERENERG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUBANK","path":"data/ema-scanner/warm/AUBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUROPHARMA","path":"data/ema-scanner/warm/AUROPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AXISBANK","path":"data/ema-scanner/warm/AXISBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJ-AUTO","path":"data/ema-scanner/warm/BAJAJ-AUTO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJFINSV","path":"data/ema-scanner/warm/BAJAJFINSV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJFINANCE","path":"data/ema-scanner/warm/BAJFINANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANDHANBNK","path":"data/ema-scanner/warm/BANDHANBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKBARODA","path":"data/ema-scanner/warm/BANKBARODA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKINDIA","path":"data/ema-scanner/warm/BANKINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BDL","path":"data/ema-scanner/warm/BDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BEL","path":"data/ema-scanner/warm/BEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARATFORG","path":"data/ema-scanner/warm/BHARATFORG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARTIARTL","path":"data/ema-scanner/warm/BHARTIARTL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHEL","path":"data/ema-scanner/warm/BHEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BIOCON","path":"data/ema-scanner/warm/BIOCON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BLUESTARCO","path":"data/ema-scanner/warm/BLUESTARCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BOSCHLTD","path":"data/ema-scanner/warm/BOSCHLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BPCL","path":"data/ema-scanner/warm/BPCL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BRITANNIA","path":"data/ema-scanner/warm/BRITANNIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BSE","path":"data/ema-scanner/warm/BSE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CAMS","path":"data/ema-scanner/warm/CAMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CANBK","path":"data/ema-scanner/warm/CANBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CDSL","path":"data/ema-scanner/warm/CDSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CGPOWER","path":"data/ema-scanner/warm/CGPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CHOLAFIN","path":"data/ema-scanner/warm/CHOLAFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CIPLA","path":"data/ema-scanner/warm/CIPLA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COALINDIA","path":"data/ema-scanner/warm/COALINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COCHINSHIP","path":"data/ema-scanner/warm/COCHINSHIP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COFORGE","path":"data/ema-scanner/warm/COFORGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COLPAL","path":"data/ema-scanner/warm/COLPAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CONCOR","path":"data/ema-scanner/warm/CONCOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COROMANDEL","path":"data/ema-scanner/warm/COROMANDEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CROMPTON","path":"data/ema-scanner/warm/CROMPTON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUB","path":"data/ema-scanner/warm/CUB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUMMINSIND","path":"data/ema-scanner/warm/CUMMINSIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DABUR","path":"data/ema-scanner/warm/DABUR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DATAPATTNS","path":"data/ema-scanner/warm/DATAPATTNS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DELHIVERY","path":"data/ema-scanner/warm/DELHIVERY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIVISLAB","path":"data/ema-scanner/warm/DIVISLAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIXON","path":"data/ema-scanner/warm/DIXON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DLF","path":"data/ema-scanner/warm/DLF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DMART","path":"data/ema-scanner/warm/DMART.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DRREDDY","path":"data/ema-scanner/warm/DRREDDY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"EICHERMOT","path":"data/ema-scanner/warm/EICHERMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ENRIN","path":"data/ema-scanner/warm/ENRIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ETERNAL","path":"data/ema-scanner/warm/ETERNAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FEDERALBNK","path":"data/ema-scanner/warm/FEDERALBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORCEMOT","path":"data/ema-scanner/warm/FORCEMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORTIS","path":"data/ema-scanner/warm/FORTIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GAIL","path":"data/ema-scanner/warm/GAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GLENMARK","path":"data/ema-scanner/warm/GLENMARK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GMRAIRPORT","path":"data/ema-scanner/warm/GMRAIRPORT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODFRYPHLP","path":"data/ema-scanner/warm/GODFRYPHLP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJCP","path":"data/ema-scanner/warm/GODREJCP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJPROP","path":"data/ema-scanner/warm/GODREJPROP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GRASIM","path":"data/ema-scanner/warm/GRASIM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GVT&D","path":"data/ema-scanner/warm/GVT_D.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAL","path":"data/ema-scanner/warm/HAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAVELLS","path":"data/ema-scanner/warm/HAVELLS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HCLTECH","path":"data/ema-scanner/warm/HCLTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCAMC","path":"data/ema-scanner/warm/HDFCAMC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCBANK","path":"data/ema-scanner/warm/HDFCBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCLIFE","path":"data/ema-scanner/warm/HDFCLIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HEROMOTOCO","path":"data/ema-scanner/warm/HEROMOTOCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDALCO","path":"data/ema-scanner/warm/HINDALCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDPETRO","path":"data/ema-scanner/warm/HINDPETRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDUNILVR","path":"data/ema-scanner/warm/HINDUNILVR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDZINC","path":"data/ema-scanner/warm/HINDZINC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HYUNDAI","path":"data/ema-scanner/warm/HYUNDAI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIBANK","path":"data/ema-scanner/warm/ICICIBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIGI","path":"data/ema-scanner/warm/ICICIGI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICILIFE","path":"data/ema-scanner/warm/ICICILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDEA","path":"data/ema-scanner/warm/IDEA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDFCFIRSTB","path":"data/ema-scanner/warm/IDFCFIRSTB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IEX","path":"data/ema-scanner/warm/IEX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDHOTEL","path":"data/ema-scanner/warm/INDHOTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIANB","path":"data/ema-scanner/warm/INDIANB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIGO","path":"data/ema-scanner/warm/INDIGO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSINDBK","path":"data/ema-scanner/warm/INDUSINDBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSTOWER","path":"data/ema-scanner/warm/INDUSTOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INFY","path":"data/ema-scanner/warm/INFY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INOXWIND","path":"data/ema-scanner/warm/INOXWIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IOC","path":"data/ema-scanner/warm/IOC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IREDA","path":"data/ema-scanner/warm/IREDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IRFC","path":"data/ema-scanner/warm/IRFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ITC","path":"data/ema-scanner/warm/ITC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JINDALSTEL","path":"data/ema-scanner/warm/JINDALSTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JIOFIN","path":"data/ema-scanner/warm/JIOFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWENERGY","path":"data/ema-scanner/warm/JSWENERGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWSTEEL","path":"data/ema-scanner/warm/JSWSTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JUBLFOOD","path":"data/ema-scanner/warm/JUBLFOOD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KALYANKJIL","path":"data/ema-scanner/warm/KALYANKJIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KARURVYSYA","path":"data/ema-scanner/warm/KARURVYSYA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KAYNES","path":"data/ema-scanner/warm/KAYNES.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KEI","path":"data/ema-scanner/warm/KEI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KFINTECH","path":"data/ema-scanner/warm/KFINTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KOTAKBANK","path":"data/ema-scanner/warm/KOTAKBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KPITTECH","path":"data/ema-scanner/warm/KPITTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LAURUSLABS","path":"data/ema-scanner/warm/LAURUSLABS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICHSGFIN","path":"data/ema-scanner/warm/LICHSGFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICI","path":"data/ema-scanner/warm/LICI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LODHA","path":"data/ema-scanner/warm/LODHA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LT","path":"data/ema-scanner/warm/LT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTF","path":"data/ema-scanner/warm/LTF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTM","path":"data/ema-scanner/warm/LTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LUPIN","path":"data/ema-scanner/warm/LUPIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"M&M","path":"data/ema-scanner/warm/M_M.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAHABANK","path":"data/ema-scanner/warm/MAHABANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANAPPURAM","path":"data/ema-scanner/warm/MANAPPURAM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANKIND","path":"data/ema-scanner/warm/MANKIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARICO","path":"data/ema-scanner/warm/MARICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARUTI","path":"data/ema-scanner/warm/MARUTI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAXHEALTH","path":"data/ema-scanner/warm/MAXHEALTH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAZDOCK","path":"data/ema-scanner/warm/MAZDOCK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MCX","path":"data/ema-scanner/warm/MCX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MFSL","path":"data/ema-scanner/warm/MFSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTHERSON","path":"data/ema-scanner/warm/MOTHERSON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTILALOFS","path":"data/ema-scanner/warm/MOTILALOFS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MPHASIS","path":"data/ema-scanner/warm/MPHASIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MUTHOOTFIN","path":"data/ema-scanner/warm/MUTHOOTFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAM-INDIA","path":"data/ema-scanner/warm/NAM-INDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NATIONALUM","path":"data/ema-scanner/warm/NATIONALUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAUKRI","path":"data/ema-scanner/warm/NAUKRI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAVINFLUOR","path":"data/ema-scanner/warm/NAVINFLUOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NBCC","path":"data/ema-scanner/warm/NBCC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NESTLEIND","path":"data/ema-scanner/warm/NESTLEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NHPC","path":"data/ema-scanner/warm/NHPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NMDC","path":"data/ema-scanner/warm/NMDC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NTPC","path":"data/ema-scanner/warm/NTPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NYKAA","path":"data/ema-scanner/warm/NYKAA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OBEROIRLTY","path":"data/ema-scanner/warm/OBEROIRLTY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OFSS","path":"data/ema-scanner/warm/OFSS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OIL","path":"data/ema-scanner/warm/OIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ONGC","path":"data/ema-scanner/warm/ONGC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAGEIND","path":"data/ema-scanner/warm/PAGEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PATANJALI","path":"data/ema-scanner/warm/PATANJALI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAYTM","path":"data/ema-scanner/warm/PAYTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PERSISTENT","path":"data/ema-scanner/warm/PERSISTENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PETRONET","path":"data/ema-scanner/warm/PETRONET.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PFC","path":"data/ema-scanner/warm/PFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PGEL","path":"data/ema-scanner/warm/PGEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PHOENIXLTD","path":"data/ema-scanner/warm/PHOENIXLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIDILITIND","path":"data/ema-scanner/warm/PIDILITIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIIND","path":"data/ema-scanner/warm/PIIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNB","path":"data/ema-scanner/warm/PNB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNBHOUSING","path":"data/ema-scanner/warm/PNBHOUSING.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLICYBZR","path":"data/ema-scanner/warm/POLICYBZR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLYCAB","path":"data/ema-scanner/warm/POLYCAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERGRID","path":"data/ema-scanner/warm/POWERGRID.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERINDIA","path":"data/ema-scanner/warm/POWERINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PREMIERENE","path":"data/ema-scanner/warm/PREMIERENE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PRESTIGE","path":"data/ema-scanner/warm/PRESTIGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RADICO","path":"data/ema-scanner/warm/RADICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RBLBANK","path":"data/ema-scanner/warm/RBLBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RECLTD","path":"data/ema-scanner/warm/RECLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RELIANCE","path":"data/ema-scanner/warm/RELIANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RVNL","path":"data/ema-scanner/warm/RVNL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAGILITY","path":"data/ema-scanner/warm/SAGILITY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAIL","path":"data/ema-scanner/warm/SAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBICARD","path":"data/ema-scanner/warm/SBICARD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBILIFE","path":"data/ema-scanner/warm/SBILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBIN","path":"data/ema-scanner/warm/SBIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHREECEM","path":"data/ema-scanner/warm/SHREECEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHRIRAMFIN","path":"data/ema-scanner/warm/SHRIRAMFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SIEMENS","path":"data/ema-scanner/warm/SIEMENS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SOLARINDS","path":"data/ema-scanner/warm/SOLARINDS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SONACOMS","path":"data/ema-scanner/warm/SONACOMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SRF","path":"data/ema-scanner/warm/SRF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUNPHARMA","path":"data/ema-scanner/warm/SUNPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUPREMEIND","path":"data/ema-scanner/warm/SUPREMEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUZLON","path":"data/ema-scanner/warm/SUZLON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SWIGGY","path":"data/ema-scanner/warm/SWIGGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SYRMA","path":"data/ema-scanner/warm/SYRMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATACONSUM","path":"data/ema-scanner/warm/TATACONSUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAELXSI","path":"data/ema-scanner/warm/TATAELXSI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAPOWER","path":"data/ema-scanner/warm/TATAPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATASTEEL","path":"data/ema-scanner/warm/TATASTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TCS","path":"data/ema-scanner/warm/TCS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TECHM","path":"data/ema-scanner/warm/TECHM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TIINDIA","path":"data/ema-scanner/warm/TIINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TITAN","path":"data/ema-scanner/warm/TITAN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TMPV","path":"data/ema-scanner/warm/TMPV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TORNTPHARM","path":"data/ema-scanner/warm/TORNTPHARM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TRENT","path":"data/ema-scanner/warm/TRENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TVSMOTOR","path":"data/ema-scanner/warm/TVSMOTOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UJJIVANSFB","path":"data/ema-scanner/warm/UJJIVANSFB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ULTRACEMCO","path":"data/ema-scanner/warm/ULTRACEMCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNIONBANK","path":"data/ema-scanner/warm/UNIONBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNITDSPR","path":"data/ema-scanner/warm/UNITDSPR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNOMINDA","path":"data/ema-scanner/warm/UNOMINDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UPL","path":"data/ema-scanner/warm/UPL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VBL","path":"data/ema-scanner/warm/VBL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VEDL","path":"data/ema-scanner/warm/VEDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VMM","path":"data/ema-scanner/warm/VMM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VOLTAS","path":"data/ema-scanner/warm/VOLTAS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WAAREEENER","path":"data/ema-scanner/warm/WAAREEENER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WIPRO","path":"data/ema-scanner/warm/WIPRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"YESBANK","path":"data/ema-scanner/warm/YESBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ZYDUSLIFE","path":"data/ema-scanner/warm/ZYDUSLIFE.1m.json","status":"VALID","rows":3655,"errors":[]}],"warnings":["Historical caches do not prove live availability; coverage and signal validation belong to replay.","OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification."]}

Bot health checks: 6; બધા સફળ: હા. Source hash અને runtime boot અલગ પુરાવા છે.
Evidence ID: 116154bf90f233321436fa7d053430023b885271571146a0c1b5ca479c8d8ad1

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
- data/ema-scanner/warm/360ONE.1m.json — SHA256 3c333fe7c0f0503997596fcd7911b60a588de77d60e4e7d7f6c8cd698bfe7669
- data/ema-scanner/warm/ABB.1m.json — SHA256 1958f54ea08ebbda6f9ab341b8267ad7ad7ef665e677c0e06f619aa19efa4397
- data/ema-scanner/warm/ABCAPITAL.1m.json — SHA256 89414c9ca6b0944ae6046467f337ad9bab4d60e2b8271993db50eca66643bc25
- data/ema-scanner/warm/ADANIENSOL.1m.json — SHA256 eaff1d09f92768462c1292cb5ddf6efc4b1244baa864b4f7f6dace2dc5454af5
- data/ema-scanner/warm/ADANIENT.1m.json — SHA256 815de88d71adc916f89f65fd9578dd60f97496774e739d30bec6ae9022a8bcfa
- data/ema-scanner/warm/ADANIGREEN.1m.json — SHA256 0583bc1de60251ba62aaccb5b17c139abd55c03e99a49a4b8091e3a68a668ed5
- data/ema-scanner/warm/ADANIPORTS.1m.json — SHA256 b215d0ad3d8c9e987df503379d4b776f01ac71ed4a5506c22104df5f39c890df
- data/ema-scanner/warm/ADANIPOWER.1m.json — SHA256 0c00382483ed492534a3cf87e2bbd9c5f888115f27df072b261b559fa4e6429f
- data/ema-scanner/warm/ALKEM.1m.json — SHA256 edbb33f10424ccebc9b1c4744f89a96223152902beb56f5b8bf1befa0515adee
- data/ema-scanner/warm/AMBER.1m.json — SHA256 956038d4307fe2b7e5ff87fe6386bbc2b3eeefc1fd1ace30f56d1d76c321f4d6
- data/ema-scanner/warm/AMBUJACEM.1m.json — SHA256 a386b99f0ca59e66630f88518539859a01d9df45c128a379c94c4e5dfc31793a
- data/ema-scanner/warm/ANANDRATHI.1m.json — SHA256 608a8ff53b3afc10c43c48446f5e85f40b0fa6fd432061de3ce7199562f77eb8
- data/ema-scanner/warm/ANGELONE.1m.json — SHA256 07228dd1935b0d811f58022820225ef45adddffc0a3f61ba0714a6e81b6aae8e
- data/ema-scanner/warm/APLAPOLLO.1m.json — SHA256 d6d6a2f496fa583d54625e54f3d92f838149c9ccc92dc0331d93f01d39756209
- data/ema-scanner/warm/APOLLOHOSP.1m.json — SHA256 2a5a81d3387255cc0b82f601e0a77640728e5083d6dfc317d943f37736497e71
- data/ema-scanner/warm/ASHOKLEY.1m.json — SHA256 71d7048b5c19ada875246c28a6d5acb2ee5321868c1d03b9fb091e8ee116f0e2
- data/ema-scanner/warm/ASIANPAINT.1m.json — SHA256 2c42bc3b69777f462a23892cda1a1dff083f0f9e34448745bfcb98f3d2034435
- data/ema-scanner/warm/ASTRAL.1m.json — SHA256 d71eb835d7defb7355611a9d1a9512ef00099a464dd665324be3e0af5e5c966e
- data/ema-scanner/warm/ATHERENERG.1m.json — SHA256 d8598b74231ae094ab8080ef9368653367fd22fd06469b203f1b2550beba256a
- data/ema-scanner/warm/AUBANK.1m.json — SHA256 949d9d939e548ab3e24fbf065163665ef24b446a3e46f0e62ad249a34d0f41ef
- data/ema-scanner/warm/AUROPHARMA.1m.json — SHA256 20d4703c4e75240dbbe8edc963df41d0db80932aed430f5cd889a040c517da96
- data/ema-scanner/warm/AXISBANK.1m.json — SHA256 ed2ee67ca5771d46be434c754f3375551b7b445b232bfa1f4afbe2c1bbf7a54c
- data/ema-scanner/warm/BAJAJ-AUTO.1m.json — SHA256 fa1139c52729d074a02e52237341976e88cb16f7575059658dee15c321a43104
- data/ema-scanner/warm/BAJAJFINSV.1m.json — SHA256 e3c8a764b1f698249387c2875406057b43b19f41dbc03e4e15520cdd766e1535
- data/ema-scanner/warm/BAJFINANCE.1m.json — SHA256 ef028f3d908943b7254deb13ab339923f243f05553dc49b66877ecf3530f6e61
- data/ema-scanner/warm/BANDHANBNK.1m.json — SHA256 eec33e9ba8cc248a32141f7e7de88a8d7d749f52c93aaa7a9e1b4b3636a3a09a
- data/ema-scanner/warm/BANKBARODA.1m.json — SHA256 c878d51012153f70b369bb280d7597c09b0ae57a1504d5a5ba4f4699bf168a8a
- data/ema-scanner/warm/BANKINDIA.1m.json — SHA256 844c7845271a83d8e315a398810a6c59af0f465a6a37431d6f0e9927cfc81669
- data/ema-scanner/warm/BDL.1m.json — SHA256 d3b3a77922c43eb83b9284eb62ea3286f655023531736a47a98f19e6fbca2eb0
- data/ema-scanner/warm/BEL.1m.json — SHA256 355b82b62ec03e3022d6e4d5fdf36a05db9dbff926668cbbf7c0bd788476163f
- data/ema-scanner/warm/BHARATFORG.1m.json — SHA256 94b0d1e7fc9b41537f8a7a18c3c3f9eb6a63da8681b082edf8658e8b69bbf186
- data/ema-scanner/warm/BHARTIARTL.1m.json — SHA256 4b0c74056702cea9b6c22c16ed49f436945d18e5b6feb1e2160ead68015fd96f
- data/ema-scanner/warm/BHEL.1m.json — SHA256 4fe6ab00109cfe5ad968720a8ec0948273bfd4b2ac36e0f0aaf957751eb60f65
- data/ema-scanner/warm/BIOCON.1m.json — SHA256 dc57dc87c2e4764bc20edd24d7df3324b62ab8e63517edf01a09688fc61aaf17
- data/ema-scanner/warm/BLUESTARCO.1m.json — SHA256 df8e4727ce0576604bcec4d67b1ced6ee0eb834af21415c913678467cf6947c8
- data/ema-scanner/warm/BOSCHLTD.1m.json — SHA256 e69cc0af3d56fa87fc36d94493027b0c8c589248633ad18b84ec131b95913e7e
- data/ema-scanner/warm/BPCL.1m.json — SHA256 b65888eb70de8713e53ed995a1fe69ac0aa21c9b6f95ac8017ab124798fabe4f
- data/ema-scanner/warm/BRITANNIA.1m.json — SHA256 62694c7d4af25d185b31cb2e4e79f7e8c225bbf856f1f63a8b43495188cf9a63
- data/ema-scanner/warm/BSE.1m.json — SHA256 5a42f0c7a44b8cf9dc72954f6483c8dd90a31743d46c8d9826618aa8c007f8ca
- data/ema-scanner/warm/CAMS.1m.json — SHA256 7ef2b16db790d51c2c131baa6fea9922c0ed79135541e216fe30f1f3089844e0
- data/ema-scanner/warm/CANBK.1m.json — SHA256 7001b6bbe309347fdf6abbdc30023527980a5d885e70de677099918b8210f7cf
- data/ema-scanner/warm/CDSL.1m.json — SHA256 6c301f48d0f38a5d6a130da2bd80c237731e7ac19b90ea1e7775a8979b55444f
- data/ema-scanner/warm/CGPOWER.1m.json — SHA256 5a768bbabdd77cac8ec44aa5fe1fd4a80a4e6aee048b23df3778867fe6985ab5
- data/ema-scanner/warm/CHOLAFIN.1m.json — SHA256 ef3320b112ca76c995d43951e10c5b34c2b3f328f12abd0cf612ee0218b310be
- data/ema-scanner/warm/CIPLA.1m.json — SHA256 9057f6864f052a753ff2b329048aa48e2a24e074657de4b22ff6a69c4b7b0b53
- data/ema-scanner/warm/COALINDIA.1m.json — SHA256 f79f0fc7ae8a9acd3faffffd81de334260ac2d512474543dec39a37355b25ef8
- data/ema-scanner/warm/COCHINSHIP.1m.json — SHA256 a16a04109506a59a228907ac369082ec444e34b68d0327be0dad9645bf235cba
- data/ema-scanner/warm/COFORGE.1m.json — SHA256 ea50508a0909aefa97112c4b7fadde28239ffdbd00476ca84316b61788bec819
- data/ema-scanner/warm/COLPAL.1m.json — SHA256 add6446a254c021ebf1fa7d3f4fa674df4135192516181e4d97205246649e8cd
- data/ema-scanner/warm/CONCOR.1m.json — SHA256 fbe0e678f7bf053099b49e71527a2cb29e790f56f9456998b665000f51e52db2
- data/ema-scanner/warm/COROMANDEL.1m.json — SHA256 f6d96f423d59732500e2ed6e19dcae0c6019274036e594c1c81b304016a331c7
- data/ema-scanner/warm/CROMPTON.1m.json — SHA256 f3fa99974b985ca46936ccbe59f2c088a3ce46f2f1f942d3d58540091562112b
- data/ema-scanner/warm/CUB.1m.json — SHA256 0deb7cf34d7337460a14139b63e2e8878cb1a48a7c72506c57d69623f9d878e2
- data/ema-scanner/warm/CUMMINSIND.1m.json — SHA256 5add48485021ef76abac832825f544c0a81cd032f884e669fab2fa651d3466fb
- data/ema-scanner/warm/DABUR.1m.json — SHA256 ad51b1be97e12b1876fb94ee75f92694bdf909321e585436aa030ad45972856f
- data/ema-scanner/warm/DATAPATTNS.1m.json — SHA256 88a0af51ee72a9518770ec5f3a1ea34c862a4b02b6a377e9998f6cb95d49e8fb
- data/ema-scanner/warm/DELHIVERY.1m.json — SHA256 4ddd0f46805a3c808283a88177f04d56c4903521eb85df498d0d8fcc6897bf34
- data/ema-scanner/warm/DIVISLAB.1m.json — SHA256 b2a263251895576027f9aab330fff7ed1139c627e7f2f40f03166257cdc6b6cd
- data/ema-scanner/warm/DIXON.1m.json — SHA256 d57d61cf0b58098edeba9817e28bcaefb31872673478f28cf318505c2314cce4
- data/ema-scanner/warm/DLF.1m.json — SHA256 1c56964db5747afe67ef1c56da64294435e9c5518a10e4fd4b693e90c5303652
- data/ema-scanner/warm/DMART.1m.json — SHA256 d4d2c8e2cee8b4dff3a58feaa8055b900b35f50d5ee93a29146c3618b8a360fb
- data/ema-scanner/warm/DRREDDY.1m.json — SHA256 e585b3a26e344cca5f32f39e254c9dab56938fc8566cbaa587d2c2c2cb37b9e5
- data/ema-scanner/warm/EICHERMOT.1m.json — SHA256 573f306587b28b76246f48969bb0943f03ae9d9d80108767ea11b4f4b6d6cbad
- data/ema-scanner/warm/ENRIN.1m.json — SHA256 abb281db8d73be115ce62f8c3d286f49da4c2c9728770fa09973242f2c64166c
- data/ema-scanner/warm/ETERNAL.1m.json — SHA256 9dc9bfce97f3070d2a132f577173d161d06811cac03e796ebef7f4aa38a5d2be
- data/ema-scanner/warm/FEDERALBNK.1m.json — SHA256 988a634834699b8d273493d7b114380155cfa00648a5b66ec3dcd0cbcd3d29c3
- data/ema-scanner/warm/FORCEMOT.1m.json — SHA256 0add46c8b67e716d14e5bd936d09748fb9020a8b191a30a16bebb8a604a98b52
- data/ema-scanner/warm/FORTIS.1m.json — SHA256 2343eeeb518ccbf43bf5b174de4b580d22d4907fa53b697674c95d00705ed588
- data/ema-scanner/warm/GAIL.1m.json — SHA256 a1c8a8ec0b3d8b128e78ece3bde78c6c3abdcde2c7ca9af1d5f4dfd1720e98a4
- data/ema-scanner/warm/GLENMARK.1m.json — SHA256 2269b5a2efd422a35334edad357dae6c1bdfe000bd45cd41dff37622127f9587
- data/ema-scanner/warm/GMRAIRPORT.1m.json — SHA256 f78d63b2f53985a66073a47a08819c3c2dba53ca89a820762a2e1091c2609525
- data/ema-scanner/warm/GODFRYPHLP.1m.json — SHA256 9a59dde94e7aceb18a1f956233a4468021ea5cc2aae0e2ea987567d4677a772e
- data/ema-scanner/warm/GODREJCP.1m.json — SHA256 150a0138c9f64ee0e88a7e94e500fa925e26b3598d18cf51a6a8ff01f6098142
- data/ema-scanner/warm/GODREJPROP.1m.json — SHA256 7e5b9303ffb1a432650f1b630b74c4b3a1ade71a5d8d9624b95fe903f589bc78
- data/ema-scanner/warm/GRASIM.1m.json — SHA256 46cb08be10931b78294b49f7bd60d62cd52606deb76e9a943ec04336881f1564
- data/ema-scanner/warm/GVT_D.1m.json — SHA256 b0abfb362072e1672b99f6238abc0244b753c3844e61c4e92b6f4be678113c4d
- data/ema-scanner/warm/HAL.1m.json — SHA256 4439733e8e8cf7f045c83e1bf01a4e951179047db253688da946fb6ef29b8af6
- data/ema-scanner/warm/HAVELLS.1m.json — SHA256 a008db201749af8c5b92ff0d744a95c867124398e7557e9e7b98f931173cdc96
- data/ema-scanner/warm/HCLTECH.1m.json — SHA256 55dea5224f56202d0fc9804ede84f1f7ce814f7af661b7c5e49012cc3d282cf2
- data/ema-scanner/warm/HDFCAMC.1m.json — SHA256 4a6645b3a2902140f1a6ebf91b999df7f53d6b54d7dbe38259e6388760c8fdc2
- data/ema-scanner/warm/HDFCBANK.1m.json — SHA256 4f7775e9b83c1f4a6de31c34ef1386952966798a714bef692ade08b40037f1d3
- data/ema-scanner/warm/HDFCLIFE.1m.json — SHA256 6dc6a298ffe10398efeb53aa5a169ab16f0d505064ee285b8472458bd1cd2e8e
- data/ema-scanner/warm/HEROMOTOCO.1m.json — SHA256 3ee917298661c2ccc1c94b13f92a0e555ca5b0adc8483c7708e4b83b9f32fdb0
- data/ema-scanner/warm/HINDALCO.1m.json — SHA256 25fc87a23fb9662ac7e64dddc61c7ac967c4f5fcc4a180f7be017fd5fe6f4b13
- data/ema-scanner/warm/HINDPETRO.1m.json — SHA256 da9da6eef246b4eaf185595fba095d7b11bf5ce7c89e07d0e8e2faaf43f57e26
- data/ema-scanner/warm/HINDUNILVR.1m.json — SHA256 18d9c3f75a77e3d62e0c200c7cd3f5dcf0bc9f99696949c939195b1058df9294
- data/ema-scanner/warm/HINDZINC.1m.json — SHA256 5c996df945338fe60fe35993b61709a4232c5f2538598a39c3d868e1a71d9b33
- data/ema-scanner/warm/HYUNDAI.1m.json — SHA256 c65a237976edf28bd1ae69eb1da9ec4f99561e4bcc223b291f91f0e53c03c007
- data/ema-scanner/warm/ICICIBANK.1m.json — SHA256 8dc3ca67e1050c56a9fb94c65aedb1cff24e3a0dc45a4f84e049b251e6dea7cf
- data/ema-scanner/warm/ICICIGI.1m.json — SHA256 62dc24a3edc0ec163a1c454a028aa2483b1019508d132cdfeb53abaaafd4962b
- data/ema-scanner/warm/ICICILIFE.1m.json — SHA256 923247d4fbb8aed50fcbf6705b69a248d9c4c1566276727a2f7adf517b516610
- data/ema-scanner/warm/IDEA.1m.json — SHA256 913ae19f05c26fe11e83d2bffb4eaaa455ce5c7e2196a8515f86c75a3945e86a
- data/ema-scanner/warm/IDFCFIRSTB.1m.json — SHA256 176834b48f9d47cffb00d58fffa4bf394f0e8380da330b8e718e1ce44d53df8c
- data/ema-scanner/warm/IEX.1m.json — SHA256 ffe1bc01c3ff2b341e306c5dd83d37d8527ab47ad74f9abb361b542159998822
- data/ema-scanner/warm/INDHOTEL.1m.json — SHA256 8350837698dd0805159f5d2aedf40cef7f10d5281bf7e5716310ea9b108aa4c3
- data/ema-scanner/warm/INDIANB.1m.json — SHA256 a5587bd8f3485eacd742dd73621f0a197a55199b8be81cd43f37de467176fd70
- data/ema-scanner/warm/INDIGO.1m.json — SHA256 aa9ba0297e148dd3dab1fb440c55cb662c0ab4f688129ea9e3237768c0498f94
- data/ema-scanner/warm/INDUSINDBK.1m.json — SHA256 e9327d1f6610ea6c359c76ae0e0a69dce49868befedfc283eadc3b439454ba1d
- data/ema-scanner/warm/INDUSTOWER.1m.json — SHA256 e4c41d09eba61f3d534a36da20fe53d352254158e00fff450178812fd071346b
- data/ema-scanner/warm/INFY.1m.json — SHA256 26b34d4da14d10deadac9bc970e3e7dff265986344eab54e899f6e7aa966a484
- data/ema-scanner/warm/INOXWIND.1m.json — SHA256 b4a493a452ed2ec6a1a609109828328507139c049705caba9f34bf6cf809d180
- data/ema-scanner/warm/IOC.1m.json — SHA256 39b4dabe4cbd4091ce75d61c8778757bbce5dbd1c803a5e4af39323e47d2c2bc
- data/ema-scanner/warm/IREDA.1m.json — SHA256 30be9100ee433df21562854645610db7a7042e8b026c011223e5ee4af141fe7e
- data/ema-scanner/warm/IRFC.1m.json — SHA256 abac0f9d16d99a31c00f13d9f17c08914f2e8ddd01bd50473f6a361ead08b1cd
- data/ema-scanner/warm/ITC.1m.json — SHA256 73dcf51007140e343d26b4a0ab8b4ca1a3f0ff5f12b394f7036a62a9ae135dc2
- data/ema-scanner/warm/JINDALSTEL.1m.json — SHA256 2d891e836879aca9d2af03a8f7ade34f4dabec2ded56ddca34bdeca6457b4907
- data/ema-scanner/warm/JIOFIN.1m.json — SHA256 64230832cf9e51bd3350bdb04aebd0100129776e33d2eccc75360397ce62f618
- data/ema-scanner/warm/JSWENERGY.1m.json — SHA256 a3e7e0aab1aaad7485ab43be0a3385abc65b7bf4d6de5d242d9e322179d358ab
- data/ema-scanner/warm/JSWSTEEL.1m.json — SHA256 2a8b80db1954ee1c67b119cea18b243b2b27a5ecfdfe1442afb7faadef087129
- data/ema-scanner/warm/JUBLFOOD.1m.json — SHA256 b4667c5fd83e77948fa0187de7f98736e3ca265b8292cdbd76bfbfc72e0a2486
- data/ema-scanner/warm/KALYANKJIL.1m.json — SHA256 36cb89ca058b965aef6b59f86e7b1ff159d38f1196906aabd20eb72a35508abb
- data/ema-scanner/warm/KARURVYSYA.1m.json — SHA256 e8df4bb0a0df9db2c86bd0608acce51345d3a64088fbff63ef34f2616b04e706
- data/ema-scanner/warm/KAYNES.1m.json — SHA256 633f1d7a68cd711d306208cc4d81f14858b50a238b79cbc9db62235754ff33e7
- data/ema-scanner/warm/KEI.1m.json — SHA256 d08354277a1cbeb6b489da88a2baa13d7e6e56484afef1ac0381e4b9b53f3d7a
- data/ema-scanner/warm/KFINTECH.1m.json — SHA256 57602c08fa9976dd7b11d1e4431d7b289e06719a6e7958780805797d81f2e2ba
- data/ema-scanner/warm/KOTAKBANK.1m.json — SHA256 4fc4bc65ab0be9a052b5d50f4af98fb0f39c4b735ff3bfda5a64fa449951f1fc
- data/ema-scanner/warm/KPITTECH.1m.json — SHA256 b37f59c996a893d168eafe67884258c72c6c7fb1580f79ece60b6b5c1ad6b437
- data/ema-scanner/warm/LAURUSLABS.1m.json — SHA256 6e629cccd9ae331e6fa4ce88fc879b049e94f41fb3b6b6a681af4fd2f0fcb9e4
- data/ema-scanner/warm/LICHSGFIN.1m.json — SHA256 6480e6733c14f456b69b17000255b94e99d88abd25cc85993a8589fcefc1289f
- data/ema-scanner/warm/LICI.1m.json — SHA256 81c0154201cfc3d3e8b19ffa2db608495ab15924c894b422f722f34e39f9b1dc
- data/ema-scanner/warm/LODHA.1m.json — SHA256 849a7faacb4ebceaa2706017a35e81869cb9a50c4636ea55da3b41a02b32f009
- data/ema-scanner/warm/LT.1m.json — SHA256 96b93207843416520ba2d6825aeeba259d9af03ff00fe239ad500181dc83e007
- data/ema-scanner/warm/LTF.1m.json — SHA256 405bc695401f8acfed4b369956b4b6acf7081ed6d854216b8c6c1c27b067e333
- data/ema-scanner/warm/LTM.1m.json — SHA256 b91e94ce2fef9d1ec38a7bbe9535a73e2d697243de86d58b321f9d6113eb0153
- data/ema-scanner/warm/LUPIN.1m.json — SHA256 4ef7a62f5362892d9bdc748679e5f0a3b8aa795aece57613b7b8c31591e82873
- data/ema-scanner/warm/M_M.1m.json — SHA256 43d4eda79e4fa8ef9df43a6a213f761c84d00a2c0ade916da35da95531b7c7e0
- data/ema-scanner/warm/MAHABANK.1m.json — SHA256 bdbf2ec29ece210737ff36a760c4132c96c2593d8366efaa6005d55efcaa5a2b
- data/ema-scanner/warm/MANAPPURAM.1m.json — SHA256 5714438dbc2e8c921d5e26bfb68af43368aac01a877159c0c3ef0c777f5cd664
- data/ema-scanner/warm/MANKIND.1m.json — SHA256 c8e475a271a4dae8dc0b61c5920d2e32f6246dfcea5573628e8ca0997dfc1a56
- data/ema-scanner/warm/MARICO.1m.json — SHA256 9993b3e88d809f0fa1e81dfe347875d23f2eb7a7bb7fb2efad5ef26114d06ce6
- data/ema-scanner/warm/MARUTI.1m.json — SHA256 e14b00eda55c1380837209f2b687d9f33b73b3a60bf6b1be3c207620f21772de
- data/ema-scanner/warm/MAXHEALTH.1m.json — SHA256 f0008470eede20c872f0480c2c7399b4536524f924cca011b70fe5c7d4f9c6ee
- data/ema-scanner/warm/MAZDOCK.1m.json — SHA256 0d55759487509c21668cc7b916e8a8f45b5f70c9479a5a03761df1494251a25f
- data/ema-scanner/warm/MCX.1m.json — SHA256 b2eb69044794795cfd2f6258200a1e69976ddb813f5b5295d098b72a507f8a9a
- data/ema-scanner/warm/MFSL.1m.json — SHA256 6f55cd2da727aaa80e55cc68d7da166f719343c8ac7792391f7e8453ee34fd3f
- data/ema-scanner/warm/MOTHERSON.1m.json — SHA256 5286a599337d3cb73ec97b7bd4ced2c3faa5ed89c3ac49a33bdb684230273ea8
- data/ema-scanner/warm/MOTILALOFS.1m.json — SHA256 d650052eda59b9bd3186972159f265ed45e9ed6af569a4d7593e4afdce20c6bd
- data/ema-scanner/warm/MPHASIS.1m.json — SHA256 1fd55ac6efd28f9ffc3e5dcb195cc838c286391fccb7972c97a73487bec9a224
- data/ema-scanner/warm/MUTHOOTFIN.1m.json — SHA256 5d533a49b2f27c9763a92f8f2f5dd314f81b9bec9cbe65814f2db1acb3a5938b
- data/ema-scanner/warm/NAM-INDIA.1m.json — SHA256 8a2db3d481e4f8f8f0e65ad3eb47084e6ed176696d6cd0605583d46125411600
- data/ema-scanner/warm/NATIONALUM.1m.json — SHA256 a324559326a3916972cd591073779b2e7f81ad05968f6ff1aceb28fd950be38d
- data/ema-scanner/warm/NAUKRI.1m.json — SHA256 fe42b0910e1047c8fe85aaed95684f4942b70897d7bab9390804ca016fb37069
- data/ema-scanner/warm/NAVINFLUOR.1m.json — SHA256 7740c40542052db485e86a61ff2e38629aa4fa60f7dadd9a091300b2ce35a423
- data/ema-scanner/warm/NBCC.1m.json — SHA256 d5df18722515f32d450bcc5bc83d0bfaf613049c0f446ec9a5e63e0ae4c00292
- data/ema-scanner/warm/NESTLEIND.1m.json — SHA256 bc9862700db4a38eb8fc192f604beab6443b193c1ab2e62668ffa75ecbb8c9a9
- data/ema-scanner/warm/NHPC.1m.json — SHA256 3970286ae162962b42770f0a2c16b29d1a3d45737c0371b2ba573351dd1dc3c2
- data/ema-scanner/warm/NMDC.1m.json — SHA256 e12fb163a67e41dfe01af1369cf571d8baef7f628d54f36ccc42c91607af0c29
- data/ema-scanner/warm/NTPC.1m.json — SHA256 18b3b9888558b6474b8e4e638d9b5cd2f9984e20408803feb47b598388d37fae
- data/ema-scanner/warm/NYKAA.1m.json — SHA256 10ad8b1b81600a3532ae34b03c24520ec7eda3eeb95faa893d38653b413694af
- data/ema-scanner/warm/OBEROIRLTY.1m.json — SHA256 2133be354520c00924f928434ee812bda32ab55da35cc13dce26a05fc10b0b49
- data/ema-scanner/warm/OFSS.1m.json — SHA256 42e5eded14059fb149ab9e7c538a8625bdb9dad4c42de70edabdc08d4c6d6723
- data/ema-scanner/warm/OIL.1m.json — SHA256 e0cee63bfd08eda60e3ab0cb72e5303b9294e22c5b9b10bc49d2d6c9bd51ab2a
- data/ema-scanner/warm/ONGC.1m.json — SHA256 5c2a086c40e748534761f1d52fea5ea1103462e35f13c05870c7a8687c32def1
- data/ema-scanner/warm/PAGEIND.1m.json — SHA256 6247ba042391f35c2cb3d693832b0d01ea2a3fccea588aec8a2ad79878db3c5c
- data/ema-scanner/warm/PATANJALI.1m.json — SHA256 2f400a8e736b450af2905ec5e42f0d350786f208cd8d4b95f7a5bd3ca1f77d91
- data/ema-scanner/warm/PAYTM.1m.json — SHA256 72378fe66958001ca77f553e5594dc6f5dad514c1cd9a1eb4cf60d8703a90c89
- data/ema-scanner/warm/PERSISTENT.1m.json — SHA256 67b80765277211ed8d07c0177e83b21796b4058b87c761fab80b6f091317f415
- data/ema-scanner/warm/PETRONET.1m.json — SHA256 bf08944510936d88a47da5d2899fc59304f047ad3b60afbc4fc9aea227e7d6f4
- data/ema-scanner/warm/PFC.1m.json — SHA256 3a89c1ad8817b10b383420c178c9f569d81716bc09bbb1aac69295cb579c15ee
- data/ema-scanner/warm/PGEL.1m.json — SHA256 9c76361e095bdeeca3ad9fef267bbb1115b15ad41fcf4f38954745b6c536ccf8
- data/ema-scanner/warm/PHOENIXLTD.1m.json — SHA256 0c9c41f6b3e0acd75567bc589603d2af54d6884b7d0c4cf921c4591239427f41
- data/ema-scanner/warm/PIDILITIND.1m.json — SHA256 07503d1b0706463ab1b185ca0fc32de9b2b9a625c39d3d67795b026531e1f434
- data/ema-scanner/warm/PIIND.1m.json — SHA256 3eccd04d7fee0ce919a803e858e60f748635cc5e0c9e9a6c66d7da26815f5946
- data/ema-scanner/warm/PNB.1m.json — SHA256 7336285136895049f2885eb5999c1d0399545718f4d102eb98151e1cf5d2406a
- data/ema-scanner/warm/PNBHOUSING.1m.json — SHA256 41dc3b27de3f3c31f30bd70ffe1e97211d9fe9c6ad2baab75cf568530e9f4cc6
- data/ema-scanner/warm/POLICYBZR.1m.json — SHA256 cea7e95d537e754d6af8b882ff421e7e80b526a7e9eb31397ad33f02dad8e66a
- data/ema-scanner/warm/POLYCAB.1m.json — SHA256 84465de2ac764f401138ecebc42244616a33920474eb3699e6bac90072e09ac2
- data/ema-scanner/warm/POWERGRID.1m.json — SHA256 dac4ee0ff4ccf9c88b9781d9f85768ca7958a6a19729b4c96b487727b1149954
- data/ema-scanner/warm/POWERINDIA.1m.json — SHA256 0f5201ce9a1f4c9237ba2bb4e90eeea007c5ddde00b82931720014a809315d2b
- data/ema-scanner/warm/PREMIERENE.1m.json — SHA256 dfe6ef74b64fc73e65f3b82c7d867d934f5f1e0cdca6552a6c77473cd1cb94bc
- data/ema-scanner/warm/PRESTIGE.1m.json — SHA256 2f16cfd70f97637f14625364c0140a753873abc1ac318967a557d839e7f30982
- data/ema-scanner/warm/RADICO.1m.json — SHA256 177154fec935c63338a8be5b22273b969b2b416b3d80bb07993cc9f3f55c3b40
- data/ema-scanner/warm/RBLBANK.1m.json — SHA256 58da5363c8aa2763f3f6533d306dbee6a33816b8e3763215a7c28941dedfa36c
- data/ema-scanner/warm/RECLTD.1m.json — SHA256 0b6d8e827853b06ce4501e437456c53c6038feb183b9ead610cd915469848dad
- data/ema-scanner/warm/RELIANCE.1m.json — SHA256 9b4631c4bda8e4002ecb6fda9341977dba9317e6adc669e1c66c72b6f5aa031f
- data/ema-scanner/warm/RVNL.1m.json — SHA256 3390ada5bf09c029936a59dcfab20b524b2fb09074ead0efc0eacd914f233719
- data/ema-scanner/warm/SAGILITY.1m.json — SHA256 62f523bc10292488ec00558b10377ec091fc3ca8c86ce60b5904ecaf344b8a8a
- data/ema-scanner/warm/SAIL.1m.json — SHA256 dffb9e823465d2b4ac40bf33993271b9d292a2ecd2c4bf8479f7242054f25ee0
- data/ema-scanner/warm/SBICARD.1m.json — SHA256 f27bea4be5ee0f86caf9665ca0707e248262ff1260c5d6be03bc3356ade56fee
- data/ema-scanner/warm/SBILIFE.1m.json — SHA256 b8de7de15fced240da368babf0ba55e417a418e389983d90bc185fae3f70cb0e
- data/ema-scanner/warm/SBIN.1m.json — SHA256 449e10f554aca977739298d7a614326af2d885a741934c784dfe05a55711574b
- data/ema-scanner/warm/SHREECEM.1m.json — SHA256 08a8b9a4afe624ad423ab6b4e1f24506b98160a02a8f3a07ef614c262a033513
- data/ema-scanner/warm/SHRIRAMFIN.1m.json — SHA256 f35690fe3961c29b224dde17e88a4625933fcd6b9f77feda8016aab40ef437c1
- data/ema-scanner/warm/SIEMENS.1m.json — SHA256 cb2716deb33b894569b5c53b9bf6c5ffabb0714df764e6334a88102cb1252261
- data/ema-scanner/warm/SOLARINDS.1m.json — SHA256 c6d00630ff3d64a9d6e1ff9bdaf85b8f793b34a38c11f4eacaff0d8092a6d7dc
- data/ema-scanner/warm/SONACOMS.1m.json — SHA256 184ae983433a61478206697754a1447575e38a5317a619fb76c9fd625a4b00a3
- data/ema-scanner/warm/SRF.1m.json — SHA256 5803137102646e3b0b4c1a39079ad95491a3b1cf4b4642179d9c024160371f09
- data/ema-scanner/warm/SUNPHARMA.1m.json — SHA256 6a7a991c1d8eb9ea51e8eea0f76043869cb13fb6ca5c8af006304e53cab3fc0d
- data/ema-scanner/warm/SUPREMEIND.1m.json — SHA256 2cc744703dd1eb801b984d3e1618c1f8465fce38d4474274e91dfbce5a035ee6
- data/ema-scanner/warm/SUZLON.1m.json — SHA256 929cdd5f3610a07fc7ab6d59428b3258c79f2a1bbee96819cbe9c31312c710e2
- data/ema-scanner/warm/SWIGGY.1m.json — SHA256 bc2f9d97bd8607e3f5a7c2f587ed3dc80d11688c48e8127a16a849399ed16c5d
- data/ema-scanner/warm/SYRMA.1m.json — SHA256 efa9fc309359ed1c6cc3c60dee01fc4172f23f92ec9b4ddaf0b9adabca9939d9
- data/ema-scanner/warm/TATACONSUM.1m.json — SHA256 4c049bb2f47f687fcf2f2ad9363eda933f4817a17ba7780c8ad1609087333ae4
- data/ema-scanner/warm/TATAELXSI.1m.json — SHA256 500b2776b40470fbd55224b47e290104f6df71d9cd18a98222ee590f9551b817
- data/ema-scanner/warm/TATAPOWER.1m.json — SHA256 0f4b46f0c047da27851772a53dfc077b7034d227f640656d18f9be33ab67c687
- data/ema-scanner/warm/TATASTEEL.1m.json — SHA256 bb9eb464bf684d310697940f74d1f0e23cefcedaa857b869db9f2490e01afdcd
- data/ema-scanner/warm/TCS.1m.json — SHA256 cd601f2c0e0a61cc776b606284ab15f2c2f33aef5735afe53a0f5441164cb9f3
- data/ema-scanner/warm/TECHM.1m.json — SHA256 68bc39dc2418a2fa5274123656131ad189cd592e8615b879176605e20eeab446
- data/ema-scanner/warm/TIINDIA.1m.json — SHA256 ec7bfc6dc532f9de7a357f83cfd6805f99245767be765ab3bdd93e7b317813af
- data/ema-scanner/warm/TITAN.1m.json — SHA256 aa34a27634e0e8f4cb02d36304994e5b692f29637a34ac7a616b6c39e3048d04
- data/ema-scanner/warm/TMPV.1m.json — SHA256 51965e8e1b141a6905881de2f44224ab2c259b64a4d6aeb80e30a548b97a8a5b
- data/ema-scanner/warm/TORNTPHARM.1m.json — SHA256 4daf4b0fd27d83725e56a5c25b96f7f8997aeb8f49976d671abbe80f3abb637e
- data/ema-scanner/warm/TRENT.1m.json — SHA256 8c16dec2a29eb21cc37238d1506bd40fe0a7f40e015ab0872306f8416224dbd4
- data/ema-scanner/warm/TVSMOTOR.1m.json — SHA256 d4f65ea006a33361ced47e96e796c0fc42cfc338d5b7d1e75bf7b88c472b28fc
- data/ema-scanner/warm/UJJIVANSFB.1m.json — SHA256 f84b52008803870f6cf52578fda843af8bc2b053c1750a1632e204214f9754eb
- data/ema-scanner/warm/ULTRACEMCO.1m.json — SHA256 c28ddae1a64bcfc3d249ae9aba9ce85e3c23880278abc955562c6636c59e6317
- data/ema-scanner/warm/UNIONBANK.1m.json — SHA256 ed46d111c54d6abf4b582aa53013a2013f930fd0094216fc6026cd635ca4d351
- data/ema-scanner/warm/UNITDSPR.1m.json — SHA256 2b04164291150fe4225b6f5ee3283b3935d18404e45ebe1160e66115c188a249
- data/ema-scanner/warm/UNOMINDA.1m.json — SHA256 4c2d8fd5d4dd456eb80495a0206f6185e9b9f768277817a48343aff2e8512b86
- data/ema-scanner/warm/UPL.1m.json — SHA256 b6baee51c86504b3a77ad115c524ef1e3674add9803e3a7d903a4b16fab7f1f8
- data/ema-scanner/warm/VBL.1m.json — SHA256 d854893f28856e9c8df92305691988e702323e63a4490f1fffbd823ae7220c32
- data/ema-scanner/warm/VEDL.1m.json — SHA256 8a46957758f086e0766420ce6069c89a8abcc7eabe942a8cae6268541add7bd1
- data/ema-scanner/warm/VMM.1m.json — SHA256 265ecb0a437d4f4156fd031c3e4b17c28912dd141e9197a350f886669880ef05
- data/ema-scanner/warm/VOLTAS.1m.json — SHA256 adfb29130b8baa3eaba5f91ca33173f5db46edbe43d1d1828576e8625cd03012
- data/ema-scanner/warm/WAAREEENER.1m.json — SHA256 a3535741240be39bff071deeb43f6145d8f509ed6a6e17e8449e92a1181e64de
- data/ema-scanner/warm/WIPRO.1m.json — SHA256 1f6ff94b1090c49d28390d949081d16d943f8b1583fd0c8a6d9880632cab8c66
- data/ema-scanner/warm/YESBANK.1m.json — SHA256 5c98d235d145d083463f77437444c25a314854b56697b39db30fb950def0ead2
- data/ema-scanner/warm/ZYDUSLIFE.1m.json — SHA256 c4305a5f5a7fbccf3979c7e7a2e7f599d9356c0c95ae27d5876750eec0010b7b
