# રોજનો Stock Backtest Report

સમય: 09/11/2026, 18:34:06 IST | સમયગાળો: 2026-11-03 થી 2026-11-09

સ્થિતિ: **PARTIAL** · હાલના નિયમોથી જૂના dataનો અભ્યાસ · કોઈ trade નથી.

| દિવસ | Stocks | મળેલા 1m candles | અધૂરા minutes | EMA + ST matches | One-side ફેરફાર |
|---|---:|---:|---:|---:|---:|
| 2026-11-03 | 218/218 | 78480 | 0 | 1930 | 328 |
| 2026-11-04 | 218/218 | 78480 | 0 | 2156 | 476 |
| 2026-11-05 | 218/218 | 78480 | 0 | 2283 | 372 |
| 2026-11-06 | 218/218 | 78480 | 0 | 2048 | 421 |
| 2026-11-09 | 0/218 | 0 | 78480 | 0 | 0 |

માપેલો સમય: 09:15–15:15 IST (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી; આખા 15:30 સુધીના sessionનો દાવો નથી.
Stocks = આ અભ્યાસના સમયગાળામાં સંપૂર્ણ ભાવ/volume coverageવાળા / અભ્યાસના સભ્યો. Membership અથવા warm-upની ખામી diagnosticsમાં અલગ છે.

| અભ્યાસ | પછીનો સમય | માપેલા / કુલ | દિશા પ્રમાણે સરેરાશ stock ફેરફાર |
|---|---:|---:|---:|
| EMA9/21 + ST10/2 | 9 મિનિટ | 8124/8417 | +0.007% |
| EMA9/21 + ST10/2 | 18 મિનિટ | 7861/8417 | +0.012% |
| One-side ફેરફાર | 9 મિનિટ | 1542/1597 | +0.002% |
| One-side ફેરફાર | 18 મિનિટ | 1503/1597 | +0.007% |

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
| BAJAJFINSV | 06/11/2026, 15:12:05 IST | CALL | 10 |
| BAJFINANCE | 06/11/2026, 15:12:05 IST | CALL | 10 |
| DLF | 06/11/2026, 15:12:05 IST | CALL | 10 |
| GAIL | 06/11/2026, 15:12:05 IST | PUT | 10 |
| HCLTECH | 06/11/2026, 15:12:05 IST | CALL | 10 |
| HDFCBANK | 06/11/2026, 15:12:05 IST | CALL | 10 |
| HDFCLIFE | 06/11/2026, 15:12:05 IST | CALL | 10 |
| ICICILIFE | 06/11/2026, 15:12:05 IST | CALL | 10 |
| IDFCFIRSTB | 06/11/2026, 15:12:05 IST | PUT | 10 |
| INDHOTEL | 06/11/2026, 15:12:05 IST | PUT | 10 |
| IOC | 06/11/2026, 15:12:05 IST | CALL | 10 |
| JINDALSTEL | 06/11/2026, 15:12:05 IST | CALL | 10 |
| LODHA | 06/11/2026, 15:12:05 IST | CALL | 10 |
| MANAPPURAM | 06/11/2026, 15:12:05 IST | CALL | 10 |
| MANKIND | 06/11/2026, 15:12:05 IST | CALL | 10 |
| NAUKRI | 06/11/2026, 15:12:05 IST | CALL | 10 |
| PREMIERENE | 06/11/2026, 15:12:05 IST | CALL | 10 |
| SAIL | 06/11/2026, 15:12:05 IST | CALL | 10 |
| SUPREMEIND | 06/11/2026, 15:12:05 IST | CALL | 10 |
| TVSMOTOR | 06/11/2026, 15:12:05 IST | CALL | 10 |

| WAITનું કારણ | નિર્ણયોની સંખ્યા |
|---|---:|
| Fewer than five of six closes move in the direction | 74545 |
| Fewer than four of six candles have directional highs and lows | 70377 |
| Movement efficiency is below 0.65 | 69045 |
| Last three closes are not on the directional side of VWAP | 37924 |
| EMA9/21 alignment and slopes do not confirm the direction | 33369 |
| Pullback exceeds 35% of the seven-candle range | 30243 |
| Six-step net movement is smaller than 0.5 ATR | 26405 |
| MISSING_COMPLETED_CANDLE | 25823 |
| F&O eligibility timestamp is stale or invalid | 13952 |
| NO_CHASE: price has moved more than 4% from the session open | 3849 |
| NO_CHASE: price is more than 2 ATR from EMA9 | 1783 |
| No net directional movement | 1443 |
| Seven completed session candles are required | 1296 |
| Stock is in the current F&O ban list | 846 |

WAITના કારણો overlap થઈ શકે; આ અલગ-અલગ tradesની ગણતરી નથી.
મર્યાદા: downloaded REST candles પાછળથી સુધરેલા હોઈ શકે. મૂળ live alert પહોંચ્યો હતો તેનો આ પુરાવો નથી. Eligibility મળવાના સમય પહેલાં WAIT. હાલના entry/risk gatesની સંપૂર્ણ trade simulation નથી.

Excluded sessions: 2026-11-08 SPECIAL_SESSION_EXCLUDED; 2026-11-07 NON_TRADING_DAY
Input diagnostics: {"status":"COMPLETE_INPUTS","membership":[{"day":"2026-11-03","path":"data/fo-eligibility/2026-11-03.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-03T05:15:27.405Z"},{"day":"2026-11-04","path":"data/fo-eligibility/2026-11-04.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-04T04:22:22.845Z"},{"day":"2026-11-05","path":"data/fo-eligibility/2026-11-05.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-05T03:23:48.360Z"},{"day":"2026-11-06","path":"data/fo-eligibility/2026-11-06.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-06T04:52:46.065Z"},{"day":"2026-11-09","path":"data/fo-eligibility/2026-11-09.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-09T03:29:16.767Z"}],"caches":[{"symbol":"360ONE","path":"data/ema-scanner/warm/360ONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABB","path":"data/ema-scanner/warm/ABB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABCAPITAL","path":"data/ema-scanner/warm/ABCAPITAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENSOL","path":"data/ema-scanner/warm/ADANIENSOL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENT","path":"data/ema-scanner/warm/ADANIENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIGREEN","path":"data/ema-scanner/warm/ADANIGREEN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPORTS","path":"data/ema-scanner/warm/ADANIPORTS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPOWER","path":"data/ema-scanner/warm/ADANIPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ALKEM","path":"data/ema-scanner/warm/ALKEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBER","path":"data/ema-scanner/warm/AMBER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBUJACEM","path":"data/ema-scanner/warm/AMBUJACEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANANDRATHI","path":"data/ema-scanner/warm/ANANDRATHI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANGELONE","path":"data/ema-scanner/warm/ANGELONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APLAPOLLO","path":"data/ema-scanner/warm/APLAPOLLO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APOLLOHOSP","path":"data/ema-scanner/warm/APOLLOHOSP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASHOKLEY","path":"data/ema-scanner/warm/ASHOKLEY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASIANPAINT","path":"data/ema-scanner/warm/ASIANPAINT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASTRAL","path":"data/ema-scanner/warm/ASTRAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ATHERENERG","path":"data/ema-scanner/warm/ATHERENERG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUBANK","path":"data/ema-scanner/warm/AUBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUROPHARMA","path":"data/ema-scanner/warm/AUROPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AXISBANK","path":"data/ema-scanner/warm/AXISBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJ-AUTO","path":"data/ema-scanner/warm/BAJAJ-AUTO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJFINSV","path":"data/ema-scanner/warm/BAJAJFINSV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJFINANCE","path":"data/ema-scanner/warm/BAJFINANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANDHANBNK","path":"data/ema-scanner/warm/BANDHANBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKBARODA","path":"data/ema-scanner/warm/BANKBARODA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKINDIA","path":"data/ema-scanner/warm/BANKINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BDL","path":"data/ema-scanner/warm/BDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BEL","path":"data/ema-scanner/warm/BEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARATFORG","path":"data/ema-scanner/warm/BHARATFORG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARTIARTL","path":"data/ema-scanner/warm/BHARTIARTL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHEL","path":"data/ema-scanner/warm/BHEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BIOCON","path":"data/ema-scanner/warm/BIOCON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BLUESTARCO","path":"data/ema-scanner/warm/BLUESTARCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BOSCHLTD","path":"data/ema-scanner/warm/BOSCHLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BPCL","path":"data/ema-scanner/warm/BPCL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BRITANNIA","path":"data/ema-scanner/warm/BRITANNIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BSE","path":"data/ema-scanner/warm/BSE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CAMS","path":"data/ema-scanner/warm/CAMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CANBK","path":"data/ema-scanner/warm/CANBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CDSL","path":"data/ema-scanner/warm/CDSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CGPOWER","path":"data/ema-scanner/warm/CGPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CHOLAFIN","path":"data/ema-scanner/warm/CHOLAFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CIPLA","path":"data/ema-scanner/warm/CIPLA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COALINDIA","path":"data/ema-scanner/warm/COALINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COCHINSHIP","path":"data/ema-scanner/warm/COCHINSHIP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COFORGE","path":"data/ema-scanner/warm/COFORGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COLPAL","path":"data/ema-scanner/warm/COLPAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CONCOR","path":"data/ema-scanner/warm/CONCOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COROMANDEL","path":"data/ema-scanner/warm/COROMANDEL.1m.json","status":"VALID","rows":3685,"errors":[]},{"symbol":"CROMPTON","path":"data/ema-scanner/warm/CROMPTON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUB","path":"data/ema-scanner/warm/CUB.1m.json","status":"VALID","rows":3685,"errors":[]},{"symbol":"CUMMINSIND","path":"data/ema-scanner/warm/CUMMINSIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DABUR","path":"data/ema-scanner/warm/DABUR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DATAPATTNS","path":"data/ema-scanner/warm/DATAPATTNS.1m.json","status":"VALID","rows":3685,"errors":[]},{"symbol":"DELHIVERY","path":"data/ema-scanner/warm/DELHIVERY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIVISLAB","path":"data/ema-scanner/warm/DIVISLAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIXON","path":"data/ema-scanner/warm/DIXON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DLF","path":"data/ema-scanner/warm/DLF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DMART","path":"data/ema-scanner/warm/DMART.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DRREDDY","path":"data/ema-scanner/warm/DRREDDY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"EICHERMOT","path":"data/ema-scanner/warm/EICHERMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ENRIN","path":"data/ema-scanner/warm/ENRIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ETERNAL","path":"data/ema-scanner/warm/ETERNAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FEDERALBNK","path":"data/ema-scanner/warm/FEDERALBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORCEMOT","path":"data/ema-scanner/warm/FORCEMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORTIS","path":"data/ema-scanner/warm/FORTIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GAIL","path":"data/ema-scanner/warm/GAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GLENMARK","path":"data/ema-scanner/warm/GLENMARK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GMRAIRPORT","path":"data/ema-scanner/warm/GMRAIRPORT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODFRYPHLP","path":"data/ema-scanner/warm/GODFRYPHLP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJCP","path":"data/ema-scanner/warm/GODREJCP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJPROP","path":"data/ema-scanner/warm/GODREJPROP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GRASIM","path":"data/ema-scanner/warm/GRASIM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GVT&D","path":"data/ema-scanner/warm/GVT_D.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAL","path":"data/ema-scanner/warm/HAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAVELLS","path":"data/ema-scanner/warm/HAVELLS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HCLTECH","path":"data/ema-scanner/warm/HCLTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCAMC","path":"data/ema-scanner/warm/HDFCAMC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCBANK","path":"data/ema-scanner/warm/HDFCBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCLIFE","path":"data/ema-scanner/warm/HDFCLIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HEROMOTOCO","path":"data/ema-scanner/warm/HEROMOTOCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDALCO","path":"data/ema-scanner/warm/HINDALCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDPETRO","path":"data/ema-scanner/warm/HINDPETRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDUNILVR","path":"data/ema-scanner/warm/HINDUNILVR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDZINC","path":"data/ema-scanner/warm/HINDZINC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HYUNDAI","path":"data/ema-scanner/warm/HYUNDAI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIBANK","path":"data/ema-scanner/warm/ICICIBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIGI","path":"data/ema-scanner/warm/ICICIGI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICILIFE","path":"data/ema-scanner/warm/ICICILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDEA","path":"data/ema-scanner/warm/IDEA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDFCFIRSTB","path":"data/ema-scanner/warm/IDFCFIRSTB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IEX","path":"data/ema-scanner/warm/IEX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDHOTEL","path":"data/ema-scanner/warm/INDHOTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIANB","path":"data/ema-scanner/warm/INDIANB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIGO","path":"data/ema-scanner/warm/INDIGO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSINDBK","path":"data/ema-scanner/warm/INDUSINDBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSTOWER","path":"data/ema-scanner/warm/INDUSTOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INFY","path":"data/ema-scanner/warm/INFY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INOXWIND","path":"data/ema-scanner/warm/INOXWIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IOC","path":"data/ema-scanner/warm/IOC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IREDA","path":"data/ema-scanner/warm/IREDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IRFC","path":"data/ema-scanner/warm/IRFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ITC","path":"data/ema-scanner/warm/ITC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JINDALSTEL","path":"data/ema-scanner/warm/JINDALSTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JIOFIN","path":"data/ema-scanner/warm/JIOFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWENERGY","path":"data/ema-scanner/warm/JSWENERGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWSTEEL","path":"data/ema-scanner/warm/JSWSTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JUBLFOOD","path":"data/ema-scanner/warm/JUBLFOOD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KALYANKJIL","path":"data/ema-scanner/warm/KALYANKJIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KARURVYSYA","path":"data/ema-scanner/warm/KARURVYSYA.1m.json","status":"VALID","rows":3685,"errors":[]},{"symbol":"KAYNES","path":"data/ema-scanner/warm/KAYNES.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KEI","path":"data/ema-scanner/warm/KEI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KFINTECH","path":"data/ema-scanner/warm/KFINTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KOTAKBANK","path":"data/ema-scanner/warm/KOTAKBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KPITTECH","path":"data/ema-scanner/warm/KPITTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LAURUSLABS","path":"data/ema-scanner/warm/LAURUSLABS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICHSGFIN","path":"data/ema-scanner/warm/LICHSGFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICI","path":"data/ema-scanner/warm/LICI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LODHA","path":"data/ema-scanner/warm/LODHA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LT","path":"data/ema-scanner/warm/LT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTF","path":"data/ema-scanner/warm/LTF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTM","path":"data/ema-scanner/warm/LTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LUPIN","path":"data/ema-scanner/warm/LUPIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"M&M","path":"data/ema-scanner/warm/M_M.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAHABANK","path":"data/ema-scanner/warm/MAHABANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANAPPURAM","path":"data/ema-scanner/warm/MANAPPURAM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANKIND","path":"data/ema-scanner/warm/MANKIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARICO","path":"data/ema-scanner/warm/MARICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARUTI","path":"data/ema-scanner/warm/MARUTI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAXHEALTH","path":"data/ema-scanner/warm/MAXHEALTH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAZDOCK","path":"data/ema-scanner/warm/MAZDOCK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MCX","path":"data/ema-scanner/warm/MCX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MFSL","path":"data/ema-scanner/warm/MFSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTHERSON","path":"data/ema-scanner/warm/MOTHERSON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTILALOFS","path":"data/ema-scanner/warm/MOTILALOFS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MPHASIS","path":"data/ema-scanner/warm/MPHASIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MUTHOOTFIN","path":"data/ema-scanner/warm/MUTHOOTFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAM-INDIA","path":"data/ema-scanner/warm/NAM-INDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NATIONALUM","path":"data/ema-scanner/warm/NATIONALUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAUKRI","path":"data/ema-scanner/warm/NAUKRI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAVINFLUOR","path":"data/ema-scanner/warm/NAVINFLUOR.1m.json","status":"VALID","rows":3685,"errors":[]},{"symbol":"NBCC","path":"data/ema-scanner/warm/NBCC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NESTLEIND","path":"data/ema-scanner/warm/NESTLEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NHPC","path":"data/ema-scanner/warm/NHPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NMDC","path":"data/ema-scanner/warm/NMDC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NTPC","path":"data/ema-scanner/warm/NTPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NYKAA","path":"data/ema-scanner/warm/NYKAA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OBEROIRLTY","path":"data/ema-scanner/warm/OBEROIRLTY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OFSS","path":"data/ema-scanner/warm/OFSS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OIL","path":"data/ema-scanner/warm/OIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ONGC","path":"data/ema-scanner/warm/ONGC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAGEIND","path":"data/ema-scanner/warm/PAGEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PATANJALI","path":"data/ema-scanner/warm/PATANJALI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAYTM","path":"data/ema-scanner/warm/PAYTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PERSISTENT","path":"data/ema-scanner/warm/PERSISTENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PETRONET","path":"data/ema-scanner/warm/PETRONET.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PFC","path":"data/ema-scanner/warm/PFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PGEL","path":"data/ema-scanner/warm/PGEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PHOENIXLTD","path":"data/ema-scanner/warm/PHOENIXLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIDILITIND","path":"data/ema-scanner/warm/PIDILITIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIIND","path":"data/ema-scanner/warm/PIIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNB","path":"data/ema-scanner/warm/PNB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNBHOUSING","path":"data/ema-scanner/warm/PNBHOUSING.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLICYBZR","path":"data/ema-scanner/warm/POLICYBZR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLYCAB","path":"data/ema-scanner/warm/POLYCAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERGRID","path":"data/ema-scanner/warm/POWERGRID.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERINDIA","path":"data/ema-scanner/warm/POWERINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PREMIERENE","path":"data/ema-scanner/warm/PREMIERENE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PRESTIGE","path":"data/ema-scanner/warm/PRESTIGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RADICO","path":"data/ema-scanner/warm/RADICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RBLBANK","path":"data/ema-scanner/warm/RBLBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RECLTD","path":"data/ema-scanner/warm/RECLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RELIANCE","path":"data/ema-scanner/warm/RELIANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RVNL","path":"data/ema-scanner/warm/RVNL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAGILITY","path":"data/ema-scanner/warm/SAGILITY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAIL","path":"data/ema-scanner/warm/SAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBICARD","path":"data/ema-scanner/warm/SBICARD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBILIFE","path":"data/ema-scanner/warm/SBILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBIN","path":"data/ema-scanner/warm/SBIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHREECEM","path":"data/ema-scanner/warm/SHREECEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHRIRAMFIN","path":"data/ema-scanner/warm/SHRIRAMFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SIEMENS","path":"data/ema-scanner/warm/SIEMENS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SOLARINDS","path":"data/ema-scanner/warm/SOLARINDS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SONACOMS","path":"data/ema-scanner/warm/SONACOMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SRF","path":"data/ema-scanner/warm/SRF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUNPHARMA","path":"data/ema-scanner/warm/SUNPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUPREMEIND","path":"data/ema-scanner/warm/SUPREMEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUZLON","path":"data/ema-scanner/warm/SUZLON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SWIGGY","path":"data/ema-scanner/warm/SWIGGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SYRMA","path":"data/ema-scanner/warm/SYRMA.1m.json","status":"VALID","rows":3685,"errors":[]},{"symbol":"TATACONSUM","path":"data/ema-scanner/warm/TATACONSUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAELXSI","path":"data/ema-scanner/warm/TATAELXSI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAPOWER","path":"data/ema-scanner/warm/TATAPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATASTEEL","path":"data/ema-scanner/warm/TATASTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TCS","path":"data/ema-scanner/warm/TCS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TECHM","path":"data/ema-scanner/warm/TECHM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TIINDIA","path":"data/ema-scanner/warm/TIINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TITAN","path":"data/ema-scanner/warm/TITAN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TMPV","path":"data/ema-scanner/warm/TMPV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TORNTPHARM","path":"data/ema-scanner/warm/TORNTPHARM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TRENT","path":"data/ema-scanner/warm/TRENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TVSMOTOR","path":"data/ema-scanner/warm/TVSMOTOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UJJIVANSFB","path":"data/ema-scanner/warm/UJJIVANSFB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ULTRACEMCO","path":"data/ema-scanner/warm/ULTRACEMCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNIONBANK","path":"data/ema-scanner/warm/UNIONBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNITDSPR","path":"data/ema-scanner/warm/UNITDSPR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNOMINDA","path":"data/ema-scanner/warm/UNOMINDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UPL","path":"data/ema-scanner/warm/UPL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VBL","path":"data/ema-scanner/warm/VBL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VEDL","path":"data/ema-scanner/warm/VEDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VMM","path":"data/ema-scanner/warm/VMM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VOLTAS","path":"data/ema-scanner/warm/VOLTAS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WAAREEENER","path":"data/ema-scanner/warm/WAAREEENER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WIPRO","path":"data/ema-scanner/warm/WIPRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"YESBANK","path":"data/ema-scanner/warm/YESBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ZYDUSLIFE","path":"data/ema-scanner/warm/ZYDUSLIFE.1m.json","status":"VALID","rows":3655,"errors":[]}],"warnings":["Historical caches do not prove live availability; coverage and signal validation belong to replay.","OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification."]}

Bot health checks: 5; બધા સફળ: હા. Source hash અને runtime boot અલગ પુરાવા છે.
Evidence ID: 0e4390b477fef1f4a8272e441535179b8be8d3f7b19928269a0f75d16660802f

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
- data/fo-eligibility/2026-11-03.json — SHA256 26d6dee3c8cb8a087aeda060af916d37084c3260787c854a3a61088c1385b69d
- data/fo-eligibility/2026-11-04.json — SHA256 2b173d7ff557e43c39e6c04be01dda22f674a81e2eb62cc4c608077de84a9940
- data/fo-eligibility/2026-11-05.json — SHA256 59f085166ad9340072b5513b004fa355fc63c24bcd9ba6ff9258899814c06db3
- data/fo-eligibility/2026-11-06.json — SHA256 c778864da2d978eb2a1839a072014d068eb3803dfceef2416c8029a518c4d535
- data/fo-eligibility/2026-11-09.json — SHA256 8f731ec80b7b21f9877ddc5bf06ba5da068ce882f72efab82d96b97268a48548
- data/ema-scanner/warm/360ONE.1m.json — SHA256 662ef7f26dd837b1842fadf07040e7a9931a1115074c04f42ffb6eb0d37bf578
- data/ema-scanner/warm/ABB.1m.json — SHA256 107476b1546cff8069953c917757d47870ed436585acbeb831f3dd0b00cc9cf7
- data/ema-scanner/warm/ABCAPITAL.1m.json — SHA256 9aaf965a05fc984624153b893cf4382db7d907636d01f78667ba453327e0d93c
- data/ema-scanner/warm/ADANIENSOL.1m.json — SHA256 0e153e36cc8b5a4384d9bed265e16403ec07ff54c3488e1f7fb8b5d871dbd1ac
- data/ema-scanner/warm/ADANIENT.1m.json — SHA256 97ceaf0d59c805d6b62b71d0c5c695d533d70e5cab49a2a6acd44ce9256d48ef
- data/ema-scanner/warm/ADANIGREEN.1m.json — SHA256 9abb5ed5fcdbdd705987c487d53eb5b6debf3ac38683188cd3a313b2fba28c1f
- data/ema-scanner/warm/ADANIPORTS.1m.json — SHA256 775d04edf7dbe15fd410c18d9ad04a7e9ba1dd564cd1961cdfc726c7f4bab7fd
- data/ema-scanner/warm/ADANIPOWER.1m.json — SHA256 dacb087c1d1aaae391818d7746ae285ee7bbbcf1d7c869ad80f0d5e1fdd8ca48
- data/ema-scanner/warm/ALKEM.1m.json — SHA256 c4c83411bb1eb164be4642153a3e59742a9b8cd5b23cf77c5a338b6a568ed51b
- data/ema-scanner/warm/AMBER.1m.json — SHA256 a653f20a52f0c5c1cd1a80d899096c3e12e9b7fec94f70f45e0f1ac27c08b26b
- data/ema-scanner/warm/AMBUJACEM.1m.json — SHA256 53e7cedf46a8d79c794ba1f0614509608b4366b7d160777bb445a5542a439f47
- data/ema-scanner/warm/ANANDRATHI.1m.json — SHA256 1e1d7903d26c49e5def8383f8e237702482bf527adf177492e15f6faf8cf0fff
- data/ema-scanner/warm/ANGELONE.1m.json — SHA256 087d2e79d0ddf6a74a212465e88b61b55ee29c14934e8ab02e71d59a242a2244
- data/ema-scanner/warm/APLAPOLLO.1m.json — SHA256 2e67a864c095049152c51ac564078c0f5250aec4b04825ecbb457b647d118df6
- data/ema-scanner/warm/APOLLOHOSP.1m.json — SHA256 c4b9bd194c3559919df6896291f6f547f915e039eb2915204ed3bbaceee9e246
- data/ema-scanner/warm/ASHOKLEY.1m.json — SHA256 2d0a8813e10b9371f70907aa0dff9a7245cdf5673bfacbaaab3f0deb84db125d
- data/ema-scanner/warm/ASIANPAINT.1m.json — SHA256 c5215c9b4bee51d4e7c270cb219204651985ce970d92dffe91e014a4c6c75ab4
- data/ema-scanner/warm/ASTRAL.1m.json — SHA256 4507b5eb13c79e181d56cb72629f74aa1bd612ea498781d4f07bcfb7f50d19c8
- data/ema-scanner/warm/ATHERENERG.1m.json — SHA256 5d9211dd2390086ffdd2c786af158d3c8cacfa7056adf81b243dd53ef7295b93
- data/ema-scanner/warm/AUBANK.1m.json — SHA256 ccfcf00735cbdf913e0e832c799e4290ff0fd9ad7b1277a97bbc0f026a5dddab
- data/ema-scanner/warm/AUROPHARMA.1m.json — SHA256 2544f8ee87815712755039590b5ee735e78f311038310a00dd446259f629df69
- data/ema-scanner/warm/AXISBANK.1m.json — SHA256 5a762383d6510d6be83735d1fd50036f8b6b0d20d686dd53bc62c9a4d8c9077c
- data/ema-scanner/warm/BAJAJ-AUTO.1m.json — SHA256 308d9ea7bc6a7533540165d77f7dbd5e056dfc2c45977041159ddb41759778b8
- data/ema-scanner/warm/BAJAJFINSV.1m.json — SHA256 8faafe827c34de07bbf90e04edab0230e2cb39f225fa749465d0be725ec3a594
- data/ema-scanner/warm/BAJFINANCE.1m.json — SHA256 e89835aeeb56be411800aed2b9836edb3ed3875255c2f3ec40f4ebe4e167972b
- data/ema-scanner/warm/BANDHANBNK.1m.json — SHA256 3af452d515ec820c9a2d728b9a33ae38ac98724caa7ad06d19f91d56012f0219
- data/ema-scanner/warm/BANKBARODA.1m.json — SHA256 e94232a4911a1296f32c2063f862cf76e10079cc847c4257b6c834fbeb08aa71
- data/ema-scanner/warm/BANKINDIA.1m.json — SHA256 e576af3a7b28202259dc8c8c624ec2eb890393e4261400c580f326d0c480124f
- data/ema-scanner/warm/BDL.1m.json — SHA256 cae3fd0c76e34500c1c9e008b186fb9168a941768ae8ba70d00868ab0f07eab5
- data/ema-scanner/warm/BEL.1m.json — SHA256 55dbaa21c485feed36c82b5fc9763f9e905c480859e6a98a74cf30aaeb8815e7
- data/ema-scanner/warm/BHARATFORG.1m.json — SHA256 2f3968844753ab769563e75e5261a7a2b84bc95fcf185fb16e22f40d88a8c025
- data/ema-scanner/warm/BHARTIARTL.1m.json — SHA256 0ff92df9a67fb06b90ef0365e561ea95a126539ba05c7ef9cccdf8040a493609
- data/ema-scanner/warm/BHEL.1m.json — SHA256 214927ec844d31ee1b9b85175c21b607d17120b749eabe4b2b29b7c12d6ace8e
- data/ema-scanner/warm/BIOCON.1m.json — SHA256 3aef5f2bf59b0cb9864252d915da30f167220e24213e8571fe1a91a2376ba646
- data/ema-scanner/warm/BLUESTARCO.1m.json — SHA256 ab3a94a21675ebb589f58786626a1b0379687a6b7cfc9d5864f67c93f4a3928d
- data/ema-scanner/warm/BOSCHLTD.1m.json — SHA256 4f774baf0502ea68a2ee13919f4303a163e7e2d2d395b08855dc3b58547fab2e
- data/ema-scanner/warm/BPCL.1m.json — SHA256 ef2c066130d465d05e8c39855d81911eee4cf0c17930c903db1d7ca39d97819a
- data/ema-scanner/warm/BRITANNIA.1m.json — SHA256 b43e348795f45b50dc72f32b8b0cc9beac0fe749013791d6618723b26ee55e00
- data/ema-scanner/warm/BSE.1m.json — SHA256 24272c7b41809ddf3d2a370b9ea4c489c64b1643bc0caa1ea924391e4b8fd798
- data/ema-scanner/warm/CAMS.1m.json — SHA256 37a811c78c1549a040ca50955ab7439883f509021d0b4984130de104630b0648
- data/ema-scanner/warm/CANBK.1m.json — SHA256 797cc4ea5375e7bcc07a6d9830715b0927d3e02b7e3b1e1b0905fe46f2712d04
- data/ema-scanner/warm/CDSL.1m.json — SHA256 aa944175be0d6ab0af4d71298f8901fb0b702341994621eda4e8a0e1cbdb7e2c
- data/ema-scanner/warm/CGPOWER.1m.json — SHA256 8c1dd261731465e9b06503f085b2a2906412c752a6a81ffc69f88d75f6cabffe
- data/ema-scanner/warm/CHOLAFIN.1m.json — SHA256 b15dc6502375cd6ea958427a49d26406eed8ee5883cb13e5544a72b017ae5ed5
- data/ema-scanner/warm/CIPLA.1m.json — SHA256 07867b86a1ffa4189afde9a5d9a6712a2ccbe67fc81853dd2b965861f982f837
- data/ema-scanner/warm/COALINDIA.1m.json — SHA256 f04dae86fe1c9ce1f13aa370b3367745300f8689544ceac1d9d21cdc53b8bcd1
- data/ema-scanner/warm/COCHINSHIP.1m.json — SHA256 da50536ddd69848c814de36968f257b3c98747abd53c5404fb4081b498a0f756
- data/ema-scanner/warm/COFORGE.1m.json — SHA256 c30691ca59a4d60209f34f8f208f5776b2557cae279492b4826b4369f691f532
- data/ema-scanner/warm/COLPAL.1m.json — SHA256 2988075ad1c89d784d3c2664f6c387d93cefbd53a4f136d77342cde23f51dc4f
- data/ema-scanner/warm/CONCOR.1m.json — SHA256 5c2265937b4d3eae13edaf706a1c38ad8423b5b3bd93c092d252a1abca3a3404
- data/ema-scanner/warm/COROMANDEL.1m.json — SHA256 377d48325300102ff9491c6c67ce42b1688d3cc85a83a0d153f1289e133b8e3d
- data/ema-scanner/warm/CROMPTON.1m.json — SHA256 317dd5ad26b56da9206d479493e07e4caebe6748d48b1086ece2cdb7ed5a0c59
- data/ema-scanner/warm/CUB.1m.json — SHA256 8757aa9973adf7684485448b68e2ac8f8b932f883b74d3400932815e8a8f82f2
- data/ema-scanner/warm/CUMMINSIND.1m.json — SHA256 e8c79c81243ebc081711c28e362b5f7641ada76a0b02df6d254d8facd85e0fa5
- data/ema-scanner/warm/DABUR.1m.json — SHA256 7323f06980ce55f3019c08732647202b16d42d4f10ef7ddef0963ff20eeb0b67
- data/ema-scanner/warm/DATAPATTNS.1m.json — SHA256 d73fe3eb8f882b451e451549fc98b2bd21ce46c57da67316015a23c11e7eeb8d
- data/ema-scanner/warm/DELHIVERY.1m.json — SHA256 ad49482ee3c7daee1b94789ec990ced3b6be26d90b8c3cd3d967528cf4887db5
- data/ema-scanner/warm/DIVISLAB.1m.json — SHA256 8bfb050f85ab6e70a580ac6b394922c8f9b2f939cba2fbf33147226ab8efebea
- data/ema-scanner/warm/DIXON.1m.json — SHA256 1e2908c38516bb106eb246a643a24176e4e4f2139f3b521cddf10100a01a7140
- data/ema-scanner/warm/DLF.1m.json — SHA256 08e95dff25b673b12cd598b7b0915c69f763e38763079073a0ef230e3a4cf7b1
- data/ema-scanner/warm/DMART.1m.json — SHA256 ff8eb0242a70ba40583f0859d78e15c7d4c0b6cf7d4e9d9ac9552d0a691954ed
- data/ema-scanner/warm/DRREDDY.1m.json — SHA256 7a93e3ef4c15269ea7b47ffc3daf20e69f602b60ba4e1f8f4886bbd7ea47d599
- data/ema-scanner/warm/EICHERMOT.1m.json — SHA256 a9a802ac7dd7825553d38ad4903d0a4bf5860403a0eb077552104b105c3b82da
- data/ema-scanner/warm/ENRIN.1m.json — SHA256 974f7dbae2f364fab0184ec63eab2b38b5d533e99591bb46f8190c2eaaba10e2
- data/ema-scanner/warm/ETERNAL.1m.json — SHA256 c9b2c16fd5a6034e98146a3bfb515393577998cdddd8a0881de6869625c832c3
- data/ema-scanner/warm/FEDERALBNK.1m.json — SHA256 f7e6156898b90e5910cba9119923ee69f2ffed853605d1d687936d149860a954
- data/ema-scanner/warm/FORCEMOT.1m.json — SHA256 6caf4038027d1bec401584ab491411f9b4f9e32869014df497d75277d328fec1
- data/ema-scanner/warm/FORTIS.1m.json — SHA256 6dc7333eadbe29f6c071432b1ab19c250a3f25935351d6e2fa57c595ba235561
- data/ema-scanner/warm/GAIL.1m.json — SHA256 eca3199d43d5e7a79e96203dd99159d5f878b5ec8cf19534d581a8b3d685c3b5
- data/ema-scanner/warm/GLENMARK.1m.json — SHA256 c3e8dad313a35b7ab8e50e3831b9fbcf8dffea9f8a83d4445ca533dbbbdc8e25
- data/ema-scanner/warm/GMRAIRPORT.1m.json — SHA256 e5b10b13e9537b913748386c3494f4fd620d58d884c96c67b6f02ec5fb38ba0d
- data/ema-scanner/warm/GODFRYPHLP.1m.json — SHA256 6424735d8f867f52fd0d7afa5efad723c379f54a4dbc154cbe7bf99aad14d28c
- data/ema-scanner/warm/GODREJCP.1m.json — SHA256 c6337feec9f0d374ff3c84cb90d17bbe93aded50f60448cc3e5bff514c3913a2
- data/ema-scanner/warm/GODREJPROP.1m.json — SHA256 6b200f44c02f8a79c61723ac52520525b87b58af298e2b18ef5e4595a53cace7
- data/ema-scanner/warm/GRASIM.1m.json — SHA256 dc8d96f7628393187e3943ec3ca82ca7a604cc9e653c9932b2dc7a7140674171
- data/ema-scanner/warm/GVT_D.1m.json — SHA256 67a2086a40336e09aa4f202cf4cc5f6acec9b69ce49aadc11f8b44ed7f891db8
- data/ema-scanner/warm/HAL.1m.json — SHA256 f11ac5e1f01fab88bdac8c8d8ee585c2f0c9997950ec5c1776c20fb5d05575c7
- data/ema-scanner/warm/HAVELLS.1m.json — SHA256 d865c3e0ed386262993479e26f41be60acf7366855806b7ef17ec7e3751d88ef
- data/ema-scanner/warm/HCLTECH.1m.json — SHA256 ac5439fa408673ac90f0fef11bf979358b1a50adc78c9ed06b77e12f8edbf52a
- data/ema-scanner/warm/HDFCAMC.1m.json — SHA256 6db68667dffbbcf78f2d101782c45a924634b90b3e052a8ac1810409b69c301b
- data/ema-scanner/warm/HDFCBANK.1m.json — SHA256 0012b9e9f42d31d50a06b4509d542f11ba1f18e116b525e451144a0ec59b3e6d
- data/ema-scanner/warm/HDFCLIFE.1m.json — SHA256 928eb41fe3f7785a75936fe847db379974e2fb796cd1e863003681fd74e3c825
- data/ema-scanner/warm/HEROMOTOCO.1m.json — SHA256 dac9bf4d2074b3d3e35692614f5afa92e21f53cdba1c40220fea6699c5d7b3c1
- data/ema-scanner/warm/HINDALCO.1m.json — SHA256 ae95d989d70cc2a04fe91b6936d992b89a04f0d11a46d0ee035dd5428466be03
- data/ema-scanner/warm/HINDPETRO.1m.json — SHA256 754f95568d68d2b71f5f9ef6da481d419ef082347d62d38640d3eae41b8703ad
- data/ema-scanner/warm/HINDUNILVR.1m.json — SHA256 07c2a200c19e10eb76e222bdecaeb72ed9aad160ed0259bf6468bbc5e0a98331
- data/ema-scanner/warm/HINDZINC.1m.json — SHA256 901c2cff5a524ea29e1e240b870010416cfa81fb33da11df5f7626fda775e419
- data/ema-scanner/warm/HYUNDAI.1m.json — SHA256 115f0e4dd0474445aa351eb151adf18fd6dbebc91f04c3ca69fa304b62f4b579
- data/ema-scanner/warm/ICICIBANK.1m.json — SHA256 a15f7543a75e6ada6598de21c5c9e9b107fe06f8d17fa3e3f930a36eec940233
- data/ema-scanner/warm/ICICIGI.1m.json — SHA256 5e976b211acafec3e1444385bd6ba5ce3c3f0f79e168fdd155984dc38ce6d6bd
- data/ema-scanner/warm/ICICILIFE.1m.json — SHA256 61559fdb391cc728b53a79efcfd7718573a59cc25b74827557358c6d88900b0f
- data/ema-scanner/warm/IDEA.1m.json — SHA256 8ef141b0c1dc3a922af33b4508deac7f01057e5ff6b4d8a3a02ab1bc4e74607e
- data/ema-scanner/warm/IDFCFIRSTB.1m.json — SHA256 c346f15760f9496474eccaf3b767c67f39b62032eea84b8e21a740c4c62c3920
- data/ema-scanner/warm/IEX.1m.json — SHA256 be266ed084e1db262d4cffc38e71f36b55e49090e7c78a915b25d1c4de926a9f
- data/ema-scanner/warm/INDHOTEL.1m.json — SHA256 ee74913aa4e3d8aba65e4f6033956664f2529768f633e43b1f9befb75f167cee
- data/ema-scanner/warm/INDIANB.1m.json — SHA256 4f2e4a2478501cc01fce997834b82e9f7cc3a4a049b060a8b0d97c0fdbd08b09
- data/ema-scanner/warm/INDIGO.1m.json — SHA256 147580026b69e49244eb29b0f80d0886a963d629ec313bf12eb9d8feee36bef3
- data/ema-scanner/warm/INDUSINDBK.1m.json — SHA256 c3ba1e1cbb0d5fc517dfc5521e812e37790208e5ad81d16abe74469a70c4a893
- data/ema-scanner/warm/INDUSTOWER.1m.json — SHA256 3ee0c720b7182f3f5c9343a2122f1d0aaf192be537b759cc7077a8c6f435e507
- data/ema-scanner/warm/INFY.1m.json — SHA256 78cd57fdecca4b0e8e971418ff008449d971fface05eb3fe10dac0e32d73b77c
- data/ema-scanner/warm/INOXWIND.1m.json — SHA256 50ad25596b9a458546e3038a5cccd2a370f7570ad98024a004a37baecc0f8029
- data/ema-scanner/warm/IOC.1m.json — SHA256 24f049e21cd7885a73a80b30fb214b96412314da9b0900370bc94b3f17018a05
- data/ema-scanner/warm/IREDA.1m.json — SHA256 fabe358285c1c7db4457291690692a915f30a49fec7cb17c31cbaa3905ab858f
- data/ema-scanner/warm/IRFC.1m.json — SHA256 8b0924dc47f8e0c50a16cf758d07fa839f32908a3d7782a0ee68010184eed2fa
- data/ema-scanner/warm/ITC.1m.json — SHA256 10f7e8d8bfb2afe209fc49c9b7c123f5459a03523843502329363575f5131890
- data/ema-scanner/warm/JINDALSTEL.1m.json — SHA256 3a33592e095d6aca5d9efae306d7bb1441d2735dc9e5979a7961eb01f93fb5c4
- data/ema-scanner/warm/JIOFIN.1m.json — SHA256 2ff8340ed090ff2b58be485c26a4d28b75ca66700fcfe1d0c94c1c08b96739f3
- data/ema-scanner/warm/JSWENERGY.1m.json — SHA256 94a606771b0c8ddb867afb531255f31e4f11018799ee7704810eaeaa3fb35403
- data/ema-scanner/warm/JSWSTEEL.1m.json — SHA256 b9fe998c7d35c090649f9fcfcc5bd900cc6e6040ca38e6a0aee71ac46e540e97
- data/ema-scanner/warm/JUBLFOOD.1m.json — SHA256 b3df0bf919d93048bc9e37cb97b1e34358f67bb65fc163e3df226687a94da9fc
- data/ema-scanner/warm/KALYANKJIL.1m.json — SHA256 96ea587855f4f8e779833567fea1ded2a4e5b543acfd77450b5f24792f00cb73
- data/ema-scanner/warm/KARURVYSYA.1m.json — SHA256 b3be90bfbd710a255f52eda61a8ea078f8b4e8498a1451d21a2452ba79c7596a
- data/ema-scanner/warm/KAYNES.1m.json — SHA256 46e2a47a383562be405aa4637819ff3f3bab7d0e6aab1ec5781e6cb1d18be0bd
- data/ema-scanner/warm/KEI.1m.json — SHA256 c52acae0560a098858cec34549068968cb2e063e038c779a9c1ee757de4d370f
- data/ema-scanner/warm/KFINTECH.1m.json — SHA256 db6705b2e6a3ead8395a424f90ead2eef22246fef8fe42470b252b526c3da345
- data/ema-scanner/warm/KOTAKBANK.1m.json — SHA256 9c997af583d25ca65845067754293f957dc8de0f2642ed917e11582873eb8c5f
- data/ema-scanner/warm/KPITTECH.1m.json — SHA256 d05fe673d9c3bc0b8c18305699b41f6628686588f77a47c9a5716ab6b6041711
- data/ema-scanner/warm/LAURUSLABS.1m.json — SHA256 f4b935c6b4e05b7ce4805e227084ceaeb567c135d1f23b114faf486d7e5e40c7
- data/ema-scanner/warm/LICHSGFIN.1m.json — SHA256 c087d39be8fe6ca9ad54f0adf5e0b8f1e290423579f63811bf8dd801e37e05f4
- data/ema-scanner/warm/LICI.1m.json — SHA256 7723b9941de392363c38343da420e5557a76215e169e18fce06bcd5142f69ba0
- data/ema-scanner/warm/LODHA.1m.json — SHA256 50744ed1e9e401316402ef5883dbe38fd2b736b686e4890a2b8832bd8f140f9d
- data/ema-scanner/warm/LT.1m.json — SHA256 bbfb956ef5c2ade74ca227304010a30933844553171ff5561d7be5d5bb36a0ac
- data/ema-scanner/warm/LTF.1m.json — SHA256 c2093ba4159a7910a659ed293dcda749b63406d8735c48dc93bc5b782fe3ad55
- data/ema-scanner/warm/LTM.1m.json — SHA256 d32657690fb5381fbbed1576e58a90fbd1753ba08d2436d6d686953e97e0ad56
- data/ema-scanner/warm/LUPIN.1m.json — SHA256 9e86beb3face2783d385cf4949bc30fb4b8c64ce1469a2ce4de058d090aa65d1
- data/ema-scanner/warm/M_M.1m.json — SHA256 91ceee65037533eea5feb39a81cc1e2b27d9752be18b7b835e727cd9443d2d3c
- data/ema-scanner/warm/MAHABANK.1m.json — SHA256 f65568e9c5399978d810892acff1dc3a5af8ec338246f0d0e2200fa4dde52800
- data/ema-scanner/warm/MANAPPURAM.1m.json — SHA256 cefb560066b4d240b49dd87f7364e19e99cd2f195edb8a6ea33c8644c2a449c1
- data/ema-scanner/warm/MANKIND.1m.json — SHA256 a1ce3c91487db8b6761e9c3626b76ff1c92408c97d7f246add47873922fdbce5
- data/ema-scanner/warm/MARICO.1m.json — SHA256 451f66985ea01c2d187b7d9c01f1d818b63c9ef48cda0b28fc5c9f4862561fc7
- data/ema-scanner/warm/MARUTI.1m.json — SHA256 1278a5a2273c02c73caa9bae7711305129e890f56c5dae1e690efcea213be21f
- data/ema-scanner/warm/MAXHEALTH.1m.json — SHA256 0388eafcced8de9494f4effe86d28b5cf519f9a944eca43a1e5b4244f9f61fdb
- data/ema-scanner/warm/MAZDOCK.1m.json — SHA256 cbfb344fc301472b3a6eef898f6689ff3a68d3c25a9422dad7ae34bc919a8954
- data/ema-scanner/warm/MCX.1m.json — SHA256 e8c8273f78325bd3adbea7f192011ecd3ac5239ad2a9b2876b9ebb6f4f80333d
- data/ema-scanner/warm/MFSL.1m.json — SHA256 c946e97823fafcf2e957f3b3f9d6158cb3d2379c3d6e9eebb4e76da33a092139
- data/ema-scanner/warm/MOTHERSON.1m.json — SHA256 466e34a20af2ba5cb7f88261ea6e36028b40063d967bde8991ef7ca3e95e93fe
- data/ema-scanner/warm/MOTILALOFS.1m.json — SHA256 8d2316caa7ce36c7837def1678f3f205b6dd7f3d98c26cda6a4f5d63562fedf6
- data/ema-scanner/warm/MPHASIS.1m.json — SHA256 234029f5584ad8e1ea321c570010b7daa3c299ec1d60c8c65eee36b0cbf7d78f
- data/ema-scanner/warm/MUTHOOTFIN.1m.json — SHA256 7169a6ee08191507acf30e801ac5cb20559498af1c6d25d0ee63e7996b9e4383
- data/ema-scanner/warm/NAM-INDIA.1m.json — SHA256 4999d3820525cd20c9a9795bc8eec001eb0ebaf77573d86d886c92533f18410f
- data/ema-scanner/warm/NATIONALUM.1m.json — SHA256 f7b244bec7b5778929bedc408de37478a30f931475cc2ebd010b295cdc597209
- data/ema-scanner/warm/NAUKRI.1m.json — SHA256 012c9540ea46ad4098691aa65083769d2c997c09b2ff2c4c1f877debfcf7a977
- data/ema-scanner/warm/NAVINFLUOR.1m.json — SHA256 9f0862d0498f5de6b71c63fc8138cbe046fd6cf3852b871615ed17c4ab66d6cc
- data/ema-scanner/warm/NBCC.1m.json — SHA256 311056bdc0ca6a6541b785ce55c52f1995023572bab7b6f1a4faede99b22b86b
- data/ema-scanner/warm/NESTLEIND.1m.json — SHA256 73760ebd7a415665cf8f5ff347ae424ed42bd294dd53c49715eb670a3d9458c0
- data/ema-scanner/warm/NHPC.1m.json — SHA256 57162a179e81bc9e7db185dededad177794dcb7f71425ccd41de3f29bbae13e8
- data/ema-scanner/warm/NMDC.1m.json — SHA256 d87751488403c87cfec69ad74409681fb51a81c568250ccfc4b1b0a0f468a615
- data/ema-scanner/warm/NTPC.1m.json — SHA256 2b836d957ffcb0ba378c0b261942b0be4ad11bf80566a6911b9497858bceae3b
- data/ema-scanner/warm/NYKAA.1m.json — SHA256 8aa59e650aa870fda4ec2df9cffab8dbc51fa6e0fe8f3df17946faf3a1e14e70
- data/ema-scanner/warm/OBEROIRLTY.1m.json — SHA256 da49b5172109076dcb42a500d257cd3bf57278ad36b8b88c6b8c1462629234f4
- data/ema-scanner/warm/OFSS.1m.json — SHA256 a1693aca55b2ece322fdbaf55cd93aae935d66c5fe609075c2d4dfc4a8b71d83
- data/ema-scanner/warm/OIL.1m.json — SHA256 ad171dae3e1a06304a74b6c9fe587f6a45aeb2f32063652eb2ce0b2a4e1ac6e9
- data/ema-scanner/warm/ONGC.1m.json — SHA256 da5387a80a89fc1783add281c6674c4b991e339ce636c3ded761425dc28d7fd5
- data/ema-scanner/warm/PAGEIND.1m.json — SHA256 bc604b5e31a85c91f9342558bbf735f0954bb329882dcef018f95c3cdf51f903
- data/ema-scanner/warm/PATANJALI.1m.json — SHA256 eba0e55859e141e9d0334a28e61554e4b36e604e8e490f4363136d2be567cb15
- data/ema-scanner/warm/PAYTM.1m.json — SHA256 fdf433a005ae15835acb661ef80936a729a92c457801781058468e05bc8e7e4c
- data/ema-scanner/warm/PERSISTENT.1m.json — SHA256 ec4e9a3285d9205cccc62093cdd020ffc50b88a3237dd2d1973d2f2028f413e5
- data/ema-scanner/warm/PETRONET.1m.json — SHA256 b5ee3468f02bf43d349a4ba46ce25645f5aa2baf89bfa79b59a4b4af4a94be9f
- data/ema-scanner/warm/PFC.1m.json — SHA256 683907191b43b6a8d23d4a15476e88fc9395d5c0b49269bacec7aae404561a9a
- data/ema-scanner/warm/PGEL.1m.json — SHA256 c114baf8053015846d28b8ac7442197943b215aa2afd1962d9ae8c37adb4fba5
- data/ema-scanner/warm/PHOENIXLTD.1m.json — SHA256 5207b0744f4c17a770de4953f547d11ee642ad9ffeedbe75333f3203c9a300a7
- data/ema-scanner/warm/PIDILITIND.1m.json — SHA256 5837490f3c65e2f692152b64679b0a6055b9bb5c290e0e62ff4b3fb3de670623
- data/ema-scanner/warm/PIIND.1m.json — SHA256 e0a4a977f8556cf14d42341c8cf087c22f54d7a0dae6bcfdb8a59fe0655031ff
- data/ema-scanner/warm/PNB.1m.json — SHA256 f682babe1452484c57cd138afbc97980b3cbf722b99de883a328cb0af92074e6
- data/ema-scanner/warm/PNBHOUSING.1m.json — SHA256 62e643b41e0cf2d4247c1f2751b1cc176549960d01ddeb88f687a59b386ab945
- data/ema-scanner/warm/POLICYBZR.1m.json — SHA256 d2522fca305f6b105643598fabb7faf3295956054bfb22a9fe83a095915b854c
- data/ema-scanner/warm/POLYCAB.1m.json — SHA256 ed92a0a0862a4f73ceea62036430a0f16a8e90ebddd88f0a8443609236232389
- data/ema-scanner/warm/POWERGRID.1m.json — SHA256 89f52098ed0167cfe0d93d42f23bbc94a7a6b01189af93422874de7f5377ce6b
- data/ema-scanner/warm/POWERINDIA.1m.json — SHA256 c9bd13c2ac7bb506c2ec8be0de2e1c34fbb9976aae806c1b2a8004c0f81d371d
- data/ema-scanner/warm/PREMIERENE.1m.json — SHA256 9c76edce106dc54effad3de2168f623396071aba8c1fdc0d535540a4a83e45c3
- data/ema-scanner/warm/PRESTIGE.1m.json — SHA256 323c439a2aa9702d10acaff0cd61b95b190b6080e151d542f06e1cb7e559be4d
- data/ema-scanner/warm/RADICO.1m.json — SHA256 8a8d4cc84b0425481ff6994d82ddcbfcdb393b60415519786edf9c685901df7c
- data/ema-scanner/warm/RBLBANK.1m.json — SHA256 3186a51491da64978683dbfb67fe9f61e8e7bd97c2896e9d45c020a31ecada73
- data/ema-scanner/warm/RECLTD.1m.json — SHA256 c8d90cfe9ee5284bfb08abdac871f3e2ea5e55c329055fc95c924565fe10ec9e
- data/ema-scanner/warm/RELIANCE.1m.json — SHA256 aeaa9b7065bf6496fd716473c46d8991ce0e69e5f89ab69ac520668205f61cf4
- data/ema-scanner/warm/RVNL.1m.json — SHA256 75fcb5c602254728238e02724580b245fd997ae5040e43594d0ae77d2a57e5a8
- data/ema-scanner/warm/SAGILITY.1m.json — SHA256 59da73ceb6a1f45f219fa7ddba2b1fd81c7bf190ef0c237e06403e6740fd8f35
- data/ema-scanner/warm/SAIL.1m.json — SHA256 b6e85f7059196853c8d5c4dcef88c84e9ff1859bd7c70055dda6e95d75d799f3
- data/ema-scanner/warm/SBICARD.1m.json — SHA256 e2aebf50bc037eef790ab7353de54388a3bbea8283863bba1dc28602143923f3
- data/ema-scanner/warm/SBILIFE.1m.json — SHA256 0b7f2252a1a2ecfdd857d50558f2b0e6f5a4260fddf257c3a15dc25275bd6ec5
- data/ema-scanner/warm/SBIN.1m.json — SHA256 37924129aef4bf09604bb7c3684e1e848451e9ff17fa1db18087f0da343fb51c
- data/ema-scanner/warm/SHREECEM.1m.json — SHA256 510b6e239cf2e04563a62e41e1397fa1e7b49be69da941cd47c6208a802e24ed
- data/ema-scanner/warm/SHRIRAMFIN.1m.json — SHA256 1c34cd106dac0ec96b63bec2e0ef7e3744e0e5bbca6a03593668d5148eb71477
- data/ema-scanner/warm/SIEMENS.1m.json — SHA256 061e5f453f4ff66abb8c00fe4bfeec2a7242f7f5c7594bba0a5c370c9684fab1
- data/ema-scanner/warm/SOLARINDS.1m.json — SHA256 fd9eccbf9bf8f05e1d0af4c6b9568f4ad94adc46cbc5a84aff3e119a0ae9ae86
- data/ema-scanner/warm/SONACOMS.1m.json — SHA256 09a25ae21c10333f87b37d29a7172f507ade25518090b46ecd63f5068f0920aa
- data/ema-scanner/warm/SRF.1m.json — SHA256 29903abb918c0d9878cec02ba20157f39c2e9843b79fde03d580ca59d4a08b89
- data/ema-scanner/warm/SUNPHARMA.1m.json — SHA256 fdb4b4e497fa1659b1db657679c2166fbc7880dc52a03846663921197c5901df
- data/ema-scanner/warm/SUPREMEIND.1m.json — SHA256 ee3c21d3ca2632c3fafd913a7f8c09f525777b4a608daea352bcd509abbb21de
- data/ema-scanner/warm/SUZLON.1m.json — SHA256 cec99aa454d207b4757dbcf0e8fa6ac9201af23db4127ae590a1d26ef4d03ca1
- data/ema-scanner/warm/SWIGGY.1m.json — SHA256 126b0528e703f520b45f53dc0fc43d95932435f564ab517ca23317ceddbdb92f
- data/ema-scanner/warm/SYRMA.1m.json — SHA256 bda30a6d5642ac63499dad90cbcea127fb552b4b95e1268b47af7f4d3018668f
- data/ema-scanner/warm/TATACONSUM.1m.json — SHA256 73dd462d487f98f1f808d3fae5f3bf289904206a7f44f141c80ed59618c48f07
- data/ema-scanner/warm/TATAELXSI.1m.json — SHA256 8d700c8207ebc5a3df2d87f9e23d65c02f879b8093f113f298a695931c568e11
- data/ema-scanner/warm/TATAPOWER.1m.json — SHA256 d7ab75cb60b0d0b54ec963c8f909b04fd6a58fbfaf2fc098e3fce83de4d3b160
- data/ema-scanner/warm/TATASTEEL.1m.json — SHA256 0fb2f057ee9888210a5425fbc90036241c724e820ce3ff538be4062991e29d92
- data/ema-scanner/warm/TCS.1m.json — SHA256 b8f3910f967d38528ff5b3df8e18025c49bf4767419f928c2d07d9c8f7fcf177
- data/ema-scanner/warm/TECHM.1m.json — SHA256 eb171ee30052c7d3210318211adcfb21e84a52399174275f7247bc78228dca6f
- data/ema-scanner/warm/TIINDIA.1m.json — SHA256 cf54410905d8e558c21ee94446e28db8c992240a06cd3c7fefead6c79d220710
- data/ema-scanner/warm/TITAN.1m.json — SHA256 7eb96206d3bcd85146d4a8d294e9d14b8fbe3040486b5829dca40c6940eacbfc
- data/ema-scanner/warm/TMPV.1m.json — SHA256 7891f64809ef86c27937dfc6fb9e705c4be35a96794bfb1dba459133ea7fafa4
- data/ema-scanner/warm/TORNTPHARM.1m.json — SHA256 077348f38a9732989566847b83f1520a4fc769eda96b705aa6c10d354c62218d
- data/ema-scanner/warm/TRENT.1m.json — SHA256 43f77254b8e8fcc92740927d6ec3683646cd8a1d32a6397434ac8f6713984b6b
- data/ema-scanner/warm/TVSMOTOR.1m.json — SHA256 80efb960a739d1bf8c65f56a148171a5cdea7bb7eb4c2324359d28cb06f7ab20
- data/ema-scanner/warm/UJJIVANSFB.1m.json — SHA256 fbeb8b76220a2f44f8b6c3b7e42b02df94e69dd967fc8c2e420837ebdf4bddff
- data/ema-scanner/warm/ULTRACEMCO.1m.json — SHA256 a019477e67db6ab02a2625fbcb528208247cff02c9b844cad1b7bfb7e75b75ce
- data/ema-scanner/warm/UNIONBANK.1m.json — SHA256 79a9f6ee35e85d5c190ffb9a0d64390a2ee431df12771af4c68af2d154358ebb
- data/ema-scanner/warm/UNITDSPR.1m.json — SHA256 0d128270fb011c3551e74c80ab1490f75212573eb9210f0c68e57faba1e947f0
- data/ema-scanner/warm/UNOMINDA.1m.json — SHA256 baea938a64039ebdddcf974b0010789d5077631cd4ea6986866ab0864d620674
- data/ema-scanner/warm/UPL.1m.json — SHA256 5982a19cb9cf323dd5714f893f2ce6243d155f28890e683523e53a577ea39057
- data/ema-scanner/warm/VBL.1m.json — SHA256 d3136bc03b78c683941f8cf69e9c60773a343b17396c67277f0fe6d3fef213aa
- data/ema-scanner/warm/VEDL.1m.json — SHA256 e2c699812b369e82783d78a962ce24c7a455716b57a37771de483bf562008785
- data/ema-scanner/warm/VMM.1m.json — SHA256 af95d676b1ef04bb376254b7a09f31da625785184eb7294b33a5c67ce246b0d6
- data/ema-scanner/warm/VOLTAS.1m.json — SHA256 d535c7ea32c8dca21b8c3820ca014f8530c03e177e335c7d542e8a73d7cdfdb5
- data/ema-scanner/warm/WAAREEENER.1m.json — SHA256 15643745c156660ec707af2f640798b90f2e25a3c6acaa2feec593d51bf92c25
- data/ema-scanner/warm/WIPRO.1m.json — SHA256 c8891143c1f280a4e319b14c13fc73767c5df11865f81141bdc3bb53793225d4
- data/ema-scanner/warm/YESBANK.1m.json — SHA256 d85090c7c774f7a124ce3a6f1854514c5a58571e78c63b612e69ccc6ecff7c48
- data/ema-scanner/warm/ZYDUSLIFE.1m.json — SHA256 615b32f0691eacb81317ff3ed2b7d2c8e226604e09bbcd9b2288a8e31f088e4c
