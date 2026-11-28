# રોજનો Stock Backtest Report

સમય: 19/11/2026, 21:02:54 IST | સમયગાળો: 2026-11-13 થી 2026-11-19

સ્થિતિ: **PARTIAL** · હાલના નિયમોથી જૂના dataનો અભ્યાસ · કોઈ trade નથી.

| દિવસ | Stocks | મળેલા 1m candles | અધૂરા minutes | EMA + ST matches | One-side ફેરફાર |
|---|---:|---:|---:|---:|---:|
| 2026-11-13 | 218/218 | 78480 | 0 | 2205 | 548 |
| 2026-11-16 | 218/218 | 78480 | 0 | 2251 | 497 |
| 2026-11-17 | 218/218 | 78480 | 0 | 2475 | 501 |
| 2026-11-18 | 218/218 | 78480 | 0 | 0 | 0 |
| 2026-11-19 | 0/218 | 0 | 78480 | 0 | 0 |

માપેલો સમય: 09:15–15:15 IST (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી; આખા 15:30 સુધીના sessionનો દાવો નથી.
Stocks = આ અભ્યાસના સમયગાળામાં સંપૂર્ણ ભાવ/volume coverageવાળા / અભ્યાસના સભ્યો. Membership અથવા warm-upની ખામી diagnosticsમાં અલગ છે.

| અભ્યાસ | પછીનો સમય | માપેલા / કુલ | દિશા પ્રમાણે સરેરાશ stock ફેરફાર |
|---|---:|---:|---:|
| EMA9/21 + ST10/2 | 9 મિનિટ | 6717/6931 | +0.010% |
| EMA9/21 + ST10/2 | 18 મિનિટ | 6506/6931 | +0.019% |
| One-side ફેરફાર | 9 મિનિટ | 1509/1546 | +0.022% |
| One-side ફેરફાર | 18 મિનિટ | 1465/1546 | +0.036% |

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
| DATAPATTNS | 17/11/2026, 15:12:05 IST | PUT | 10 |
| DELHIVERY | 17/11/2026, 15:12:05 IST | PUT | 10 |
| ETERNAL | 17/11/2026, 15:12:05 IST | CALL | 10 |
| HAL | 17/11/2026, 15:12:05 IST | PUT | 10 |
| IDFCFIRSTB | 17/11/2026, 15:12:05 IST | CALL | 10 |
| IRFC | 17/11/2026, 15:12:05 IST | PUT | 10 |
| JINDALSTEL | 17/11/2026, 15:12:05 IST | CALL | 10 |
| JSWSTEEL | 17/11/2026, 15:12:05 IST | CALL | 10 |
| LICHSGFIN | 17/11/2026, 15:12:05 IST | CALL | 10 |
| LICI | 17/11/2026, 15:12:05 IST | PUT | 10 |
| LT | 17/11/2026, 15:12:05 IST | PUT | 10 |
| MPHASIS | 17/11/2026, 15:12:05 IST | CALL | 10 |
| MUTHOOTFIN | 17/11/2026, 15:12:05 IST | PUT | 10 |
| NAM-INDIA | 17/11/2026, 15:12:05 IST | PUT | 10 |
| PAYTM | 17/11/2026, 15:12:05 IST | PUT | 10 |
| PIIND | 17/11/2026, 15:12:05 IST | PUT | 10 |
| SAIL | 17/11/2026, 15:12:05 IST | CALL | 10 |
| SBIN | 17/11/2026, 15:12:05 IST | CALL | 10 |
| TECHM | 17/11/2026, 15:12:05 IST | CALL | 10 |
| YESBANK | 17/11/2026, 15:12:05 IST | CALL | 10 |

| WAITનું કારણ | નિર્ણયોની સંખ્યા |
|---|---:|
| Fewer than five of six closes move in the direction | 61505 |
| Fewer than four of six candles have directional highs and lows | 57754 |
| Movement efficiency is below 0.65 | 57430 |
| Last three closes are not on the directional side of VWAP | 31047 |
| EMA9/21 alignment and slopes do not confirm the direction | 28282 |
| Current-day F&O eligibility is not verified | 25942 |
| F&O eligibility timestamp is stale or invalid | 25942 |
| Pullback exceeds 35% of the seven-candle range | 24162 |
| Six-step net movement is smaller than 0.5 ATR | 21276 |
| Seven completed session candles are required | 3918 |
| NO_CHASE: price has moved more than 4% from the session open | 1875 |
| NO_CHASE: price is more than 2 ATR from EMA9 | 1533 |
| No net directional movement | 1222 |
| Stock is in the current F&O ban list | 119 |

WAITના કારણો overlap થઈ શકે; આ અલગ-અલગ tradesની ગણતરી નથી.
મર્યાદા: downloaded REST candles પાછળથી સુધરેલા હોઈ શકે. મૂળ live alert પહોંચ્યો હતો તેનો આ પુરાવો નથી. Eligibility મળવાના સમય પહેલાં WAIT. હાલના entry/risk gatesની સંપૂર્ણ trade simulation નથી.

Excluded sessions: 2026-11-15 NON_TRADING_DAY; 2026-11-14 NON_TRADING_DAY
Input diagnostics: {"status":"PARTIAL","membership":[{"day":"2026-11-13","path":"data/fo-eligibility/2026-11-13.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-13T02:59:04.371Z"},{"day":"2026-11-16","path":"data/fo-eligibility/2026-11-16.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-16T02:40:37.562Z"},{"day":"2026-11-17","path":"data/fo-eligibility/2026-11-17.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-17T02:42:30.509Z"},{"day":"2026-11-18","path":"data/fo-eligibility/2026-11-18.json","status":"MISSING","errors":["ENOENT"],"symbols":null,"fetchedAt":null},{"day":"2026-11-19","path":"data/fo-eligibility/2026-11-19.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-19T10:50:31.521Z"}],"caches":[{"symbol":"360ONE","path":"data/ema-scanner/warm/360ONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABB","path":"data/ema-scanner/warm/ABB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABCAPITAL","path":"data/ema-scanner/warm/ABCAPITAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENSOL","path":"data/ema-scanner/warm/ADANIENSOL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENT","path":"data/ema-scanner/warm/ADANIENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIGREEN","path":"data/ema-scanner/warm/ADANIGREEN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPORTS","path":"data/ema-scanner/warm/ADANIPORTS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPOWER","path":"data/ema-scanner/warm/ADANIPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ALKEM","path":"data/ema-scanner/warm/ALKEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBER","path":"data/ema-scanner/warm/AMBER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBUJACEM","path":"data/ema-scanner/warm/AMBUJACEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANANDRATHI","path":"data/ema-scanner/warm/ANANDRATHI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANGELONE","path":"data/ema-scanner/warm/ANGELONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APLAPOLLO","path":"data/ema-scanner/warm/APLAPOLLO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APOLLOHOSP","path":"data/ema-scanner/warm/APOLLOHOSP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASHOKLEY","path":"data/ema-scanner/warm/ASHOKLEY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASIANPAINT","path":"data/ema-scanner/warm/ASIANPAINT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASTRAL","path":"data/ema-scanner/warm/ASTRAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ATHERENERG","path":"data/ema-scanner/warm/ATHERENERG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUBANK","path":"data/ema-scanner/warm/AUBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUROPHARMA","path":"data/ema-scanner/warm/AUROPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AXISBANK","path":"data/ema-scanner/warm/AXISBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJ-AUTO","path":"data/ema-scanner/warm/BAJAJ-AUTO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJFINSV","path":"data/ema-scanner/warm/BAJAJFINSV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJFINANCE","path":"data/ema-scanner/warm/BAJFINANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANDHANBNK","path":"data/ema-scanner/warm/BANDHANBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKBARODA","path":"data/ema-scanner/warm/BANKBARODA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKINDIA","path":"data/ema-scanner/warm/BANKINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BDL","path":"data/ema-scanner/warm/BDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BEL","path":"data/ema-scanner/warm/BEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARATFORG","path":"data/ema-scanner/warm/BHARATFORG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARTIARTL","path":"data/ema-scanner/warm/BHARTIARTL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHEL","path":"data/ema-scanner/warm/BHEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BIOCON","path":"data/ema-scanner/warm/BIOCON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BLUESTARCO","path":"data/ema-scanner/warm/BLUESTARCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BOSCHLTD","path":"data/ema-scanner/warm/BOSCHLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BPCL","path":"data/ema-scanner/warm/BPCL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BRITANNIA","path":"data/ema-scanner/warm/BRITANNIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BSE","path":"data/ema-scanner/warm/BSE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CAMS","path":"data/ema-scanner/warm/CAMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CANBK","path":"data/ema-scanner/warm/CANBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CDSL","path":"data/ema-scanner/warm/CDSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CGPOWER","path":"data/ema-scanner/warm/CGPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CHOLAFIN","path":"data/ema-scanner/warm/CHOLAFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CIPLA","path":"data/ema-scanner/warm/CIPLA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COALINDIA","path":"data/ema-scanner/warm/COALINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COCHINSHIP","path":"data/ema-scanner/warm/COCHINSHIP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COFORGE","path":"data/ema-scanner/warm/COFORGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COLPAL","path":"data/ema-scanner/warm/COLPAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CONCOR","path":"data/ema-scanner/warm/CONCOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COROMANDEL","path":"data/ema-scanner/warm/COROMANDEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CROMPTON","path":"data/ema-scanner/warm/CROMPTON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUB","path":"data/ema-scanner/warm/CUB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUMMINSIND","path":"data/ema-scanner/warm/CUMMINSIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DABUR","path":"data/ema-scanner/warm/DABUR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DATAPATTNS","path":"data/ema-scanner/warm/DATAPATTNS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DELHIVERY","path":"data/ema-scanner/warm/DELHIVERY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIVISLAB","path":"data/ema-scanner/warm/DIVISLAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIXON","path":"data/ema-scanner/warm/DIXON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DLF","path":"data/ema-scanner/warm/DLF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DMART","path":"data/ema-scanner/warm/DMART.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DRREDDY","path":"data/ema-scanner/warm/DRREDDY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"EICHERMOT","path":"data/ema-scanner/warm/EICHERMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ENRIN","path":"data/ema-scanner/warm/ENRIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ETERNAL","path":"data/ema-scanner/warm/ETERNAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FEDERALBNK","path":"data/ema-scanner/warm/FEDERALBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORCEMOT","path":"data/ema-scanner/warm/FORCEMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORTIS","path":"data/ema-scanner/warm/FORTIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GAIL","path":"data/ema-scanner/warm/GAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GLENMARK","path":"data/ema-scanner/warm/GLENMARK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GMRAIRPORT","path":"data/ema-scanner/warm/GMRAIRPORT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODFRYPHLP","path":"data/ema-scanner/warm/GODFRYPHLP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJCP","path":"data/ema-scanner/warm/GODREJCP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJPROP","path":"data/ema-scanner/warm/GODREJPROP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GRASIM","path":"data/ema-scanner/warm/GRASIM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GVT&D","path":"data/ema-scanner/warm/GVT_D.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAL","path":"data/ema-scanner/warm/HAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAVELLS","path":"data/ema-scanner/warm/HAVELLS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HCLTECH","path":"data/ema-scanner/warm/HCLTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCAMC","path":"data/ema-scanner/warm/HDFCAMC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCBANK","path":"data/ema-scanner/warm/HDFCBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCLIFE","path":"data/ema-scanner/warm/HDFCLIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HEROMOTOCO","path":"data/ema-scanner/warm/HEROMOTOCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDALCO","path":"data/ema-scanner/warm/HINDALCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDPETRO","path":"data/ema-scanner/warm/HINDPETRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDUNILVR","path":"data/ema-scanner/warm/HINDUNILVR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDZINC","path":"data/ema-scanner/warm/HINDZINC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HYUNDAI","path":"data/ema-scanner/warm/HYUNDAI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIBANK","path":"data/ema-scanner/warm/ICICIBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIGI","path":"data/ema-scanner/warm/ICICIGI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICILIFE","path":"data/ema-scanner/warm/ICICILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDEA","path":"data/ema-scanner/warm/IDEA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDFCFIRSTB","path":"data/ema-scanner/warm/IDFCFIRSTB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IEX","path":"data/ema-scanner/warm/IEX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDHOTEL","path":"data/ema-scanner/warm/INDHOTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIANB","path":"data/ema-scanner/warm/INDIANB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIGO","path":"data/ema-scanner/warm/INDIGO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSINDBK","path":"data/ema-scanner/warm/INDUSINDBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSTOWER","path":"data/ema-scanner/warm/INDUSTOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INFY","path":"data/ema-scanner/warm/INFY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INOXWIND","path":"data/ema-scanner/warm/INOXWIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IOC","path":"data/ema-scanner/warm/IOC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IREDA","path":"data/ema-scanner/warm/IREDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IRFC","path":"data/ema-scanner/warm/IRFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ITC","path":"data/ema-scanner/warm/ITC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JINDALSTEL","path":"data/ema-scanner/warm/JINDALSTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JIOFIN","path":"data/ema-scanner/warm/JIOFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWENERGY","path":"data/ema-scanner/warm/JSWENERGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWSTEEL","path":"data/ema-scanner/warm/JSWSTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JUBLFOOD","path":"data/ema-scanner/warm/JUBLFOOD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KALYANKJIL","path":"data/ema-scanner/warm/KALYANKJIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KARURVYSYA","path":"data/ema-scanner/warm/KARURVYSYA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KAYNES","path":"data/ema-scanner/warm/KAYNES.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KEI","path":"data/ema-scanner/warm/KEI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KFINTECH","path":"data/ema-scanner/warm/KFINTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KOTAKBANK","path":"data/ema-scanner/warm/KOTAKBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KPITTECH","path":"data/ema-scanner/warm/KPITTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LAURUSLABS","path":"data/ema-scanner/warm/LAURUSLABS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICHSGFIN","path":"data/ema-scanner/warm/LICHSGFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICI","path":"data/ema-scanner/warm/LICI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LODHA","path":"data/ema-scanner/warm/LODHA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LT","path":"data/ema-scanner/warm/LT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTF","path":"data/ema-scanner/warm/LTF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTM","path":"data/ema-scanner/warm/LTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LUPIN","path":"data/ema-scanner/warm/LUPIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"M&M","path":"data/ema-scanner/warm/M_M.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAHABANK","path":"data/ema-scanner/warm/MAHABANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANAPPURAM","path":"data/ema-scanner/warm/MANAPPURAM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANKIND","path":"data/ema-scanner/warm/MANKIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARICO","path":"data/ema-scanner/warm/MARICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARUTI","path":"data/ema-scanner/warm/MARUTI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAXHEALTH","path":"data/ema-scanner/warm/MAXHEALTH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAZDOCK","path":"data/ema-scanner/warm/MAZDOCK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MCX","path":"data/ema-scanner/warm/MCX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MFSL","path":"data/ema-scanner/warm/MFSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTHERSON","path":"data/ema-scanner/warm/MOTHERSON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTILALOFS","path":"data/ema-scanner/warm/MOTILALOFS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MPHASIS","path":"data/ema-scanner/warm/MPHASIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MUTHOOTFIN","path":"data/ema-scanner/warm/MUTHOOTFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAM-INDIA","path":"data/ema-scanner/warm/NAM-INDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NATIONALUM","path":"data/ema-scanner/warm/NATIONALUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAUKRI","path":"data/ema-scanner/warm/NAUKRI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAVINFLUOR","path":"data/ema-scanner/warm/NAVINFLUOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NBCC","path":"data/ema-scanner/warm/NBCC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NESTLEIND","path":"data/ema-scanner/warm/NESTLEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NHPC","path":"data/ema-scanner/warm/NHPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NMDC","path":"data/ema-scanner/warm/NMDC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NTPC","path":"data/ema-scanner/warm/NTPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NYKAA","path":"data/ema-scanner/warm/NYKAA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OBEROIRLTY","path":"data/ema-scanner/warm/OBEROIRLTY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OFSS","path":"data/ema-scanner/warm/OFSS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OIL","path":"data/ema-scanner/warm/OIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ONGC","path":"data/ema-scanner/warm/ONGC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAGEIND","path":"data/ema-scanner/warm/PAGEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PATANJALI","path":"data/ema-scanner/warm/PATANJALI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAYTM","path":"data/ema-scanner/warm/PAYTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PERSISTENT","path":"data/ema-scanner/warm/PERSISTENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PETRONET","path":"data/ema-scanner/warm/PETRONET.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PFC","path":"data/ema-scanner/warm/PFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PGEL","path":"data/ema-scanner/warm/PGEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PHOENIXLTD","path":"data/ema-scanner/warm/PHOENIXLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIDILITIND","path":"data/ema-scanner/warm/PIDILITIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIIND","path":"data/ema-scanner/warm/PIIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNB","path":"data/ema-scanner/warm/PNB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNBHOUSING","path":"data/ema-scanner/warm/PNBHOUSING.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLICYBZR","path":"data/ema-scanner/warm/POLICYBZR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLYCAB","path":"data/ema-scanner/warm/POLYCAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERGRID","path":"data/ema-scanner/warm/POWERGRID.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERINDIA","path":"data/ema-scanner/warm/POWERINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PREMIERENE","path":"data/ema-scanner/warm/PREMIERENE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PRESTIGE","path":"data/ema-scanner/warm/PRESTIGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RADICO","path":"data/ema-scanner/warm/RADICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RBLBANK","path":"data/ema-scanner/warm/RBLBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RECLTD","path":"data/ema-scanner/warm/RECLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RELIANCE","path":"data/ema-scanner/warm/RELIANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RVNL","path":"data/ema-scanner/warm/RVNL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAGILITY","path":"data/ema-scanner/warm/SAGILITY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAIL","path":"data/ema-scanner/warm/SAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBICARD","path":"data/ema-scanner/warm/SBICARD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBILIFE","path":"data/ema-scanner/warm/SBILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBIN","path":"data/ema-scanner/warm/SBIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHREECEM","path":"data/ema-scanner/warm/SHREECEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHRIRAMFIN","path":"data/ema-scanner/warm/SHRIRAMFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SIEMENS","path":"data/ema-scanner/warm/SIEMENS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SOLARINDS","path":"data/ema-scanner/warm/SOLARINDS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SONACOMS","path":"data/ema-scanner/warm/SONACOMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SRF","path":"data/ema-scanner/warm/SRF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUNPHARMA","path":"data/ema-scanner/warm/SUNPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUPREMEIND","path":"data/ema-scanner/warm/SUPREMEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUZLON","path":"data/ema-scanner/warm/SUZLON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SWIGGY","path":"data/ema-scanner/warm/SWIGGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SYRMA","path":"data/ema-scanner/warm/SYRMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATACONSUM","path":"data/ema-scanner/warm/TATACONSUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAELXSI","path":"data/ema-scanner/warm/TATAELXSI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAPOWER","path":"data/ema-scanner/warm/TATAPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATASTEEL","path":"data/ema-scanner/warm/TATASTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TCS","path":"data/ema-scanner/warm/TCS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TECHM","path":"data/ema-scanner/warm/TECHM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TIINDIA","path":"data/ema-scanner/warm/TIINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TITAN","path":"data/ema-scanner/warm/TITAN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TMPV","path":"data/ema-scanner/warm/TMPV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TORNTPHARM","path":"data/ema-scanner/warm/TORNTPHARM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TRENT","path":"data/ema-scanner/warm/TRENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TVSMOTOR","path":"data/ema-scanner/warm/TVSMOTOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UJJIVANSFB","path":"data/ema-scanner/warm/UJJIVANSFB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ULTRACEMCO","path":"data/ema-scanner/warm/ULTRACEMCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNIONBANK","path":"data/ema-scanner/warm/UNIONBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNITDSPR","path":"data/ema-scanner/warm/UNITDSPR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNOMINDA","path":"data/ema-scanner/warm/UNOMINDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UPL","path":"data/ema-scanner/warm/UPL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VBL","path":"data/ema-scanner/warm/VBL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VEDL","path":"data/ema-scanner/warm/VEDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VMM","path":"data/ema-scanner/warm/VMM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VOLTAS","path":"data/ema-scanner/warm/VOLTAS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WAAREEENER","path":"data/ema-scanner/warm/WAAREEENER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WIPRO","path":"data/ema-scanner/warm/WIPRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"YESBANK","path":"data/ema-scanner/warm/YESBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ZYDUSLIFE","path":"data/ema-scanner/warm/ZYDUSLIFE.1m.json","status":"VALID","rows":3655,"errors":[]}],"warnings":["Historical caches do not prove live availability; coverage and signal validation belong to replay.","OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification."]}

Bot health checks: 4; બધા સફળ: હા. Source hash અને runtime boot અલગ પુરાવા છે.
Evidence ID: 7c6c96163a92830474234b681aabb9b75594a7244cd88193b6319aec3b02fd35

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
- data/fo-eligibility/2026-11-13.json — SHA256 218a98d288bfa88f41826a8427432710df3d89701b64e5b814d34ee572491bcf
- data/fo-eligibility/2026-11-16.json — SHA256 0a21b8efaf3c6340e4c594e938908981dadd686816ae279e9ede9123a33d24f8
- data/fo-eligibility/2026-11-17.json — SHA256 144c81238c2d5e11ee0277caa06b32f9a40dc76d5cd2d47e79c3f476cebf67dc
- data/fo-eligibility/2026-11-18.json — SHA256 MISSING
- data/fo-eligibility/2026-11-19.json — SHA256 72b1a10384b073f959cbae7ebd48b3d4a0d5319a38b0c108637efd720fdc4ac3
- data/ema-scanner/warm/360ONE.1m.json — SHA256 6125dbd23deab01430b6f05dfc32470efdea3c6e5712104fd29e6f35c997bb8f
- data/ema-scanner/warm/ABB.1m.json — SHA256 784d36e039bdd21dc976292e922860ecf7e97a5d3044d4321b7fde73e2c02b24
- data/ema-scanner/warm/ABCAPITAL.1m.json — SHA256 b09e8a7f30c18402e655332adbc9c81d3ed3f044d3fec532530b6fb1c83ec8cf
- data/ema-scanner/warm/ADANIENSOL.1m.json — SHA256 8f8430128e9641260e2351c2b2d4334dd4deec08a6d51707eaedd7ffe031f716
- data/ema-scanner/warm/ADANIENT.1m.json — SHA256 4377e451fa7fdeac947a0b3cb28b4f800f39b8f756f463189aa6b74d786afd3f
- data/ema-scanner/warm/ADANIGREEN.1m.json — SHA256 ab41cfca39e12d5f30af30b919e05559fde5172c107a32414b0fedd6e2818a7a
- data/ema-scanner/warm/ADANIPORTS.1m.json — SHA256 b865b3f45d75d1e8472ab4acb074dc1bfc65e92ff3a697c13edb43b1ed3af488
- data/ema-scanner/warm/ADANIPOWER.1m.json — SHA256 c9628386e11f2a0b738372741987e464690373dd1b31d5215ae2ac2ca834535c
- data/ema-scanner/warm/ALKEM.1m.json — SHA256 521635e51b2de7af7f4afeb6ca196652248ffe19114abb3bf0a7a3e7be421835
- data/ema-scanner/warm/AMBER.1m.json — SHA256 a1bec27b1aeca7259a21dcc0d8819d72d67e06d8e0347a6d23dc0918602291bc
- data/ema-scanner/warm/AMBUJACEM.1m.json — SHA256 6cf6c5e1db015431a064b19d5c8278b2a44636d56c07782ef63892fa94e6581a
- data/ema-scanner/warm/ANANDRATHI.1m.json — SHA256 4655c10303acd27ee7b26b5a9f0f5345de635550818fa3dca78a1505810d96bd
- data/ema-scanner/warm/ANGELONE.1m.json — SHA256 31df9a725d09e3c17ef4f09aca0587b41f0530fbeb311b12f47907a47781c4cc
- data/ema-scanner/warm/APLAPOLLO.1m.json — SHA256 98b2af002c7f009e16f740b7f210f8295a44c203efb3ff24ea686d9b7b6f0b0a
- data/ema-scanner/warm/APOLLOHOSP.1m.json — SHA256 fb8cda20219138f381292f298c057667bd740d1bd01b615b0df72532598e963b
- data/ema-scanner/warm/ASHOKLEY.1m.json — SHA256 a6d231b3b8ffce9db367eea398f72977e3e4d56ef99898e89880b8243e63259f
- data/ema-scanner/warm/ASIANPAINT.1m.json — SHA256 0a87c84252c0f679062f6eae251006248009686185af9a3ae7acb3f78159ff73
- data/ema-scanner/warm/ASTRAL.1m.json — SHA256 8c3d88995c55f45d0e53a0ad17cb339ec975aa3c6b42a0e7e1dce88144af3a8d
- data/ema-scanner/warm/ATHERENERG.1m.json — SHA256 55af17d3646c560fd0996de7326b7684e350ae3b57fe13aeaf01a116ad711be1
- data/ema-scanner/warm/AUBANK.1m.json — SHA256 1aea0de1d57eef30fa33bde6cdd2ab13363a8cdd30af363b35ac39dbf0ea2884
- data/ema-scanner/warm/AUROPHARMA.1m.json — SHA256 e22086f86ee2cffe1c17a11f33ac6c4c435c267529bd2759fd67b2d6283ca5b2
- data/ema-scanner/warm/AXISBANK.1m.json — SHA256 91e03e35d854515ca3045195502d772aa488204598db42d62c9668fbba9aa421
- data/ema-scanner/warm/BAJAJ-AUTO.1m.json — SHA256 8e175f2f267e7be7b3186896d03116b3539a6ff5c4bd3ab70f46df64ba3c0cef
- data/ema-scanner/warm/BAJAJFINSV.1m.json — SHA256 2b1e30ad9778a835179eb68bd77caaa7b75021de0559b387f5c65cec85973b23
- data/ema-scanner/warm/BAJFINANCE.1m.json — SHA256 5c53078e0ff74bb37ab708a2594ced09d58c28987060bd5a9d54dfe5b39d476b
- data/ema-scanner/warm/BANDHANBNK.1m.json — SHA256 797a70f930d0f7cf42b7c31fb1948c1c3e4334c2bf731ca1faf44ed9c21e3236
- data/ema-scanner/warm/BANKBARODA.1m.json — SHA256 ce5b472ffb0f4901e58a632e78e5927a8791b8a9999ae37eaec66aa0dafe6d38
- data/ema-scanner/warm/BANKINDIA.1m.json — SHA256 d780735b31c2fc9dde81dfc765aa7e214881b2a30c2d17143acb6f032d03b2bb
- data/ema-scanner/warm/BDL.1m.json — SHA256 e2e3681ece7497d930c810d6c7cee88bf59737104034c82de019a4c2a733b302
- data/ema-scanner/warm/BEL.1m.json — SHA256 2d39d5ac1607bb0e19ef2e13244654008e037931e988a8ac7069a3c86a3b44a7
- data/ema-scanner/warm/BHARATFORG.1m.json — SHA256 ca307c239c1d811482e5fb16224c2cb6c527678c3e0a20395dfa9bc54215202d
- data/ema-scanner/warm/BHARTIARTL.1m.json — SHA256 864a19246bddb28917cfd8decbf95abddd954780a46ae8394009f84b900abda0
- data/ema-scanner/warm/BHEL.1m.json — SHA256 ebaefeb7609e779a607a829f4e00325a9790304f05c135e88a2b960d2db65676
- data/ema-scanner/warm/BIOCON.1m.json — SHA256 d63b1f8f68b706ff4a327ac585042afbf5cec6d03aaba43705930801266aa74e
- data/ema-scanner/warm/BLUESTARCO.1m.json — SHA256 a42f3a48b1e5e259504fec89fded7ab7727e9e14a6e3b55ce50323bdd46eb2cf
- data/ema-scanner/warm/BOSCHLTD.1m.json — SHA256 15f982ec417a081413c49dfe39ce9b6376f2f3d7bda1cf713ca7f10e820cab8d
- data/ema-scanner/warm/BPCL.1m.json — SHA256 e0383e947e68f71c6b06ec3c5b3434c86b2b3635f45b41294b3ccabc21ef24c9
- data/ema-scanner/warm/BRITANNIA.1m.json — SHA256 cbc75839c6ddd909b7a0686bcac726e39398ea849e4ea049497997fb2269a01e
- data/ema-scanner/warm/BSE.1m.json — SHA256 82c5f3c04738f46643af705e96dbbceb48eda108af128703960137fc155adf28
- data/ema-scanner/warm/CAMS.1m.json — SHA256 e975099d349dbbe601dffe43d5a37dec55184899a02d08fd1738b104ad1cbca7
- data/ema-scanner/warm/CANBK.1m.json — SHA256 6c1e59b48671d55c29cefb388a63c0762bea060031bb810babae572cd1310363
- data/ema-scanner/warm/CDSL.1m.json — SHA256 68acd8b3088ca6013100a15ecc98915b487b37e8a081935d3612d3a7f3c47829
- data/ema-scanner/warm/CGPOWER.1m.json — SHA256 1bfef8ac1b1b1ac2eeadd24a1f686c72193e4f2bb8af0d5c2e244748c16e7a8d
- data/ema-scanner/warm/CHOLAFIN.1m.json — SHA256 781949c647dcc8ad24eb0fbd210cc6d2ac449dc6880b77b5bb90c99edb9057b7
- data/ema-scanner/warm/CIPLA.1m.json — SHA256 22576e3e7c9bf00480c1c26794ef00c1d657bc7452053db5325d56c964826684
- data/ema-scanner/warm/COALINDIA.1m.json — SHA256 92e4473164b766f3e3322824d0ae5c0b09716850a96d8a8d3deccd2fa81d22a2
- data/ema-scanner/warm/COCHINSHIP.1m.json — SHA256 1eac8d06ee93298bc1dab697959dda75b3e8cd02a8009ff62bbc90f6d6f10514
- data/ema-scanner/warm/COFORGE.1m.json — SHA256 466ecdd721f1c11936dc434a3836f28e85645f2811b8f14399ba99a199ab8829
- data/ema-scanner/warm/COLPAL.1m.json — SHA256 b395bf0219cd1fcb2d83afceb938fca3f80c1d140b1cc852788e9d235561da9f
- data/ema-scanner/warm/CONCOR.1m.json — SHA256 058cba7d58659afaa592d7d980ef9b095eae2de6df2a216d12ede747cfb854de
- data/ema-scanner/warm/COROMANDEL.1m.json — SHA256 0d9eb372d2d1936d14f13e2987b62f45c1c6d7463b8fa493345c6cf40c8ee905
- data/ema-scanner/warm/CROMPTON.1m.json — SHA256 eaa1cd0cb8765847ad761a7384bcdd3f10c3136760fca89f29e7b8ad3741315f
- data/ema-scanner/warm/CUB.1m.json — SHA256 afaf949d444ab04cf1e2c0952f46a6267e08dc16a2c0d69c9d04ecd72ba36192
- data/ema-scanner/warm/CUMMINSIND.1m.json — SHA256 6abf54cdd80a246bb3a3c62162b3aad13e5dc7435770b0425ed6af649a890070
- data/ema-scanner/warm/DABUR.1m.json — SHA256 568e6186dba7ebccc5224ec4654fddfef16eb51775b27f68a636a8b9d1b91470
- data/ema-scanner/warm/DATAPATTNS.1m.json — SHA256 d8c2e38070fdba9e5b4504d2261e676bc0e02e1210facb7adb034975fc164464
- data/ema-scanner/warm/DELHIVERY.1m.json — SHA256 e77972fe8e581eb6255e473c947f4ea64c5dae5b47958da1deaf75aa87ed853b
- data/ema-scanner/warm/DIVISLAB.1m.json — SHA256 fc0252aecf6152da89028a124ecf5ba92b3a5c3b62e96995141f71a9e8235246
- data/ema-scanner/warm/DIXON.1m.json — SHA256 6c395f9868d08925dcdb4bc326fa642a22bdc00c8069f533cc61383586e39ead
- data/ema-scanner/warm/DLF.1m.json — SHA256 186999dec025007b16865b12afe26e4eacbd2498f39da7aea1399646a262fd9e
- data/ema-scanner/warm/DMART.1m.json — SHA256 914fd117677ccb5e861ba5565fb0d773687bcc2fb131851a9971e7cb8061e365
- data/ema-scanner/warm/DRREDDY.1m.json — SHA256 a7602594fb725b6546b88e6356723fcafe8faee5eabc85ecf2f531ed2c5e2508
- data/ema-scanner/warm/EICHERMOT.1m.json — SHA256 81a1e00acb71b060613389352afeda49007d951b9cd5a493346a077907db6b14
- data/ema-scanner/warm/ENRIN.1m.json — SHA256 8afea3157bba6aaf026a8a20329b533b7dc24f4ad5202d8f92471de2155614a9
- data/ema-scanner/warm/ETERNAL.1m.json — SHA256 df81dc0df6000c494a34a5e27936431e29ee78ccc2098bd5a3a62b61d01b1bd9
- data/ema-scanner/warm/FEDERALBNK.1m.json — SHA256 b8b8fef4b949090d1567e753a893ce98a26ae3f2fd1c3409377ac3798e46c7a2
- data/ema-scanner/warm/FORCEMOT.1m.json — SHA256 4f5bb0f0ce2ad8c4ee0af0e3f72e88e1f0a4065c9b9bcd6e84f3ed41e9ba24cb
- data/ema-scanner/warm/FORTIS.1m.json — SHA256 e30edeb4519719a23e1583094160a22a70ced8307f060f8847cfa73ab4b6461a
- data/ema-scanner/warm/GAIL.1m.json — SHA256 8f2ef4312924ace50369da5f200793617c97d94ead310adfd2ca1583eac98317
- data/ema-scanner/warm/GLENMARK.1m.json — SHA256 aec9b2335ad806b6e0ca0c28be76e15a23a9c32baef41c4a106368242ec713cb
- data/ema-scanner/warm/GMRAIRPORT.1m.json — SHA256 2b1d1f4dea0ede54ec559fe6ea0f5640bfc68c15e2d30918dab0856e9a76bbed
- data/ema-scanner/warm/GODFRYPHLP.1m.json — SHA256 8303c40329e87fd8149db5119e87d70d1e5aa7181495ce4b4f6b706341790917
- data/ema-scanner/warm/GODREJCP.1m.json — SHA256 1c6fb4dd494cbba1911e71e00ff302965d6b9310f86a0314e1625def5d66b9f3
- data/ema-scanner/warm/GODREJPROP.1m.json — SHA256 8d333eeab7e14f0aa1efffad0b9be8439fd27e4f6fe295a8edc93f500f79c2f2
- data/ema-scanner/warm/GRASIM.1m.json — SHA256 f7a70e8b5af58c90afb721b89778ed625a303f32cee3e757b8dddd0d50de179d
- data/ema-scanner/warm/GVT_D.1m.json — SHA256 1d40085b80f783d2f7408311f440c4869847f472f8c461dd9a5065528209027a
- data/ema-scanner/warm/HAL.1m.json — SHA256 c2196b0e8b51bb0f567e774cdb408629427acd9b5dd74716accf77925a6ae415
- data/ema-scanner/warm/HAVELLS.1m.json — SHA256 0ac5fd29a75845417cd9851c33f0bd350abdec1b33cb23de2478ae0e2d11ab57
- data/ema-scanner/warm/HCLTECH.1m.json — SHA256 2f81b8a94dbfda0361b82645a40e7ec21b992128306d04503527ce1f6d7db3ea
- data/ema-scanner/warm/HDFCAMC.1m.json — SHA256 2331afee1c3819aa7d32cdf6edb2b7a797ab40e636a9a662e2a05e539e9800a1
- data/ema-scanner/warm/HDFCBANK.1m.json — SHA256 53b8a539e91f9f0ff8001db2357b0a085d83eeeb052a92a93c2805be971c83f8
- data/ema-scanner/warm/HDFCLIFE.1m.json — SHA256 5abef016ca18886fc6b69f3bb4f909eae6ac4017a577fd8d869532cc07946040
- data/ema-scanner/warm/HEROMOTOCO.1m.json — SHA256 4350b709e9d97d8785aaa3716dd62d295d3c185d28478902a0179e52ac21ca63
- data/ema-scanner/warm/HINDALCO.1m.json — SHA256 795d8968fd9c9983637aad7b2a18e61fe33a360beafeff81d39080a6779499d1
- data/ema-scanner/warm/HINDPETRO.1m.json — SHA256 fce54df171547af0ce1968e2e3ae78b922457a4496260c31a63290bc4dee8dde
- data/ema-scanner/warm/HINDUNILVR.1m.json — SHA256 a7a26d28d1bd70fdd090ee3be026395552d70e55467c6153ce8a022dd95d7804
- data/ema-scanner/warm/HINDZINC.1m.json — SHA256 f0792abed08c5714837b7cf5c8ab1dee8c92744b625ef962902b6b05a2273b38
- data/ema-scanner/warm/HYUNDAI.1m.json — SHA256 f3df39497dbf4bd102936daa1c78fafb6235284e9df07e863afc433da4adbdac
- data/ema-scanner/warm/ICICIBANK.1m.json — SHA256 81f169c1d89cb2e2eb08f3e60afadbb5af9a3d69c6fe5ad91d22e6b31bc3ef31
- data/ema-scanner/warm/ICICIGI.1m.json — SHA256 87062148e058e1f7336fc579c106a6cf9aa422c89176881d5fc72527ffd58dfe
- data/ema-scanner/warm/ICICILIFE.1m.json — SHA256 b223fdd5b54c06db2c33b1dc602209e5ef04147ac59a15e6c43dd5f3bc2cae82
- data/ema-scanner/warm/IDEA.1m.json — SHA256 cc67be36de890c3d60379729c2f4b74c40a6f42eeb7460ab2b800e19dd5afefd
- data/ema-scanner/warm/IDFCFIRSTB.1m.json — SHA256 750c76176e2072403c19cb49ef3dfe2915dc7b8376c388ffa6a458c132840df0
- data/ema-scanner/warm/IEX.1m.json — SHA256 442b227790f69155e9e51545d30845d3e4952019e6d8bbedeb6c4324152b101e
- data/ema-scanner/warm/INDHOTEL.1m.json — SHA256 049b3e6bb4b92ea957e36a7e9f0b14dfe9fe49f1b12db4e8ba4720d35c3b2f49
- data/ema-scanner/warm/INDIANB.1m.json — SHA256 0c2466c507136c59d401f6337ec7b29548049943f4233c5d5ac4b25017fd0bc8
- data/ema-scanner/warm/INDIGO.1m.json — SHA256 34b2b0d6991955b71e05e36289b9a84e926d182e3f0ac8f9a0aa510b1617ba51
- data/ema-scanner/warm/INDUSINDBK.1m.json — SHA256 8a120ee1746cd709eee7c3fbf8c38b9d3b843d7de70266a31794a52c7afef44b
- data/ema-scanner/warm/INDUSTOWER.1m.json — SHA256 983a66724b6a4c166f41d8c95916245273e3e9a62ae00fbc73633f32b788ef18
- data/ema-scanner/warm/INFY.1m.json — SHA256 300edb711c20e3735b88ca08b45d8c26612a2bdec25322a1bc6603c8ec7d548e
- data/ema-scanner/warm/INOXWIND.1m.json — SHA256 fb60127f6eca731ce561ae4e2a92dffcb8899b1a3908842d84a47de2c50fa378
- data/ema-scanner/warm/IOC.1m.json — SHA256 b9727c6ab5facb20c32b394277346c918cf237574d23661eaea55827e2ecdbbd
- data/ema-scanner/warm/IREDA.1m.json — SHA256 9a530d3842332de8da29e64fd69a1c37ba165b4f0d82a5f117c8468b9bee05e5
- data/ema-scanner/warm/IRFC.1m.json — SHA256 9f1c0e46a7383f8cdbe14b65157685f5e2baf319d8f00372b672e7dbd00b5f77
- data/ema-scanner/warm/ITC.1m.json — SHA256 e94e8fdf48c4cdc625c3596fdeb2436d082dc0008d21624b3a8737a84fafa563
- data/ema-scanner/warm/JINDALSTEL.1m.json — SHA256 d9a4dbccf7bb4d1c0bcd51565433fa691a976cc73d926a0188a484739941ecf4
- data/ema-scanner/warm/JIOFIN.1m.json — SHA256 7bf5f71986ba2dfc8a015b7a4873ea38b40679e63e515f3469807e40f6aedb93
- data/ema-scanner/warm/JSWENERGY.1m.json — SHA256 4906e137fe4b8de4028e51b87cedd34e10f9575f4eb7f960802654876ef1d25f
- data/ema-scanner/warm/JSWSTEEL.1m.json — SHA256 fc6908dfd9521452e49b4900de42d04e6fe02d5f6b3cb3f020fcaa045be7f150
- data/ema-scanner/warm/JUBLFOOD.1m.json — SHA256 190e83165a6420f4630322f46e30c23d9408284a662e9b71e7dec2e16d63fb57
- data/ema-scanner/warm/KALYANKJIL.1m.json — SHA256 62fa3e59f0c33e44eb078a37c2e73c32abaf4d70b32981d77b0a44395026f223
- data/ema-scanner/warm/KARURVYSYA.1m.json — SHA256 4a0fc76467255272942a3e32940c5b82dc02321c0685743664a52286ef0972ed
- data/ema-scanner/warm/KAYNES.1m.json — SHA256 640b70d5e10ac70c1e12a7c91136d2c9224f2d3fd0cd2da9f468cbee9188b0e1
- data/ema-scanner/warm/KEI.1m.json — SHA256 92f1a6cbbd03117a0476da941155d96bd7106fe55d8c496df1ac49d2c0f78a69
- data/ema-scanner/warm/KFINTECH.1m.json — SHA256 231364ef458c5e94aec0fc3301f3cbebeb32d742c9bed43813eb5153f7ce62e3
- data/ema-scanner/warm/KOTAKBANK.1m.json — SHA256 94f455bce7287263d155cc6f0aee9e8425245ceccf49936331b24519f73980c6
- data/ema-scanner/warm/KPITTECH.1m.json — SHA256 24f94cafdf88dae461bd80f1b6c7b2caf954b9e2c7d49a40511d25f7b18645fe
- data/ema-scanner/warm/LAURUSLABS.1m.json — SHA256 ee047801f2d3be43ff3fea0535101dd7487128dc240cc81438de607fd5cdfa24
- data/ema-scanner/warm/LICHSGFIN.1m.json — SHA256 0ac396f364b74ec6f24a602bc42afd973630b07bd27c7a64d9c2790103df10d7
- data/ema-scanner/warm/LICI.1m.json — SHA256 1b3f55777c1ba179f6e4ec2bf3cfa7155adb10e5f94c2fba44784d4d817b00c7
- data/ema-scanner/warm/LODHA.1m.json — SHA256 e88f90291b3cdc044b3d2ff112655f63713f83bdd2b9ab6f299ae521367de0eb
- data/ema-scanner/warm/LT.1m.json — SHA256 056cccce8572cafda34cab733960812afe6ab6b383f8ee6414c7d5eb088ffc44
- data/ema-scanner/warm/LTF.1m.json — SHA256 af3d05712e16b4a19a9b9a751ea0db59c5bee35dc3e8e83562037186f9f698bc
- data/ema-scanner/warm/LTM.1m.json — SHA256 eb7c2822552626fd30e4f308354e3813a071edad1506aa5a49ddccf031af577d
- data/ema-scanner/warm/LUPIN.1m.json — SHA256 b0c28abcec007602574a98db7a6b4ad9efce5a99c68c617adc2e3c789e17f8c7
- data/ema-scanner/warm/M_M.1m.json — SHA256 43c29bfd71590e6e1ee0a869eedbcc3202f317eaf6aa76eebe6708096193d250
- data/ema-scanner/warm/MAHABANK.1m.json — SHA256 7a14620b5efd2b4c3e72b12e94aee1d95d953e7753863b3f56bcccb86a44d7d5
- data/ema-scanner/warm/MANAPPURAM.1m.json — SHA256 f67500e19c5174362f58ed9ce759197aa5fb76eb35cac6ddf806c0f217b738d3
- data/ema-scanner/warm/MANKIND.1m.json — SHA256 008d54c16ba2b5e6e8feb66f6476866b6bf49f2a289e74109e76ea988c3b03ed
- data/ema-scanner/warm/MARICO.1m.json — SHA256 e032aba4fbde7cd1efaa1971e06a8f56d06735ca45a1c900e9fe9e07fa084b84
- data/ema-scanner/warm/MARUTI.1m.json — SHA256 eccf1f52d5a6ce40cffeb77e3e2e74b0f73dc0fd023f7fb9ce5519d7bb18c862
- data/ema-scanner/warm/MAXHEALTH.1m.json — SHA256 e4bf62ccdebd1f9fef66b394223f9425da3e9213a73fbec56571ec1844d5091c
- data/ema-scanner/warm/MAZDOCK.1m.json — SHA256 48dbbfabd00c93cbf6493be670ade6995dd5e93fdd62dd8f5201fc95d19dc3d6
- data/ema-scanner/warm/MCX.1m.json — SHA256 61c913195d473e578a3472a535ddfe12b7e3acb3b4c866276d5124e1e4b01a45
- data/ema-scanner/warm/MFSL.1m.json — SHA256 b70f73b9707eac5329b171d4b5c6adfb4131c5dfdf3023a1fe2b36e05c12ac8d
- data/ema-scanner/warm/MOTHERSON.1m.json — SHA256 cb60b3c90a8863b3610e44ccd50c111f7825311ef96dbd850cf702e3903247b8
- data/ema-scanner/warm/MOTILALOFS.1m.json — SHA256 38018af178ba701a6b8614ef4fd7720e9c8675636b20d98db127d8b8a644a08c
- data/ema-scanner/warm/MPHASIS.1m.json — SHA256 5ea82bb0322726aeaca5786a3ab8a4d4146357278f276c1f5a3bb2698a60d2d8
- data/ema-scanner/warm/MUTHOOTFIN.1m.json — SHA256 a173bc8a258342dacff6aad65c635dfddc7ddc005d5dafcf462f07bafec0ecce
- data/ema-scanner/warm/NAM-INDIA.1m.json — SHA256 34d085e4815a24e7afa1a504fb97b5de3551908d12276f57147e5e126e745b88
- data/ema-scanner/warm/NATIONALUM.1m.json — SHA256 405c45ee769057d841c0a886cf2f024fc26870b115a191eb2e421f92a749d670
- data/ema-scanner/warm/NAUKRI.1m.json — SHA256 3275cc18c6a653a2b7325c78c5007f4811c83f09ea9e20c74ccce29369375241
- data/ema-scanner/warm/NAVINFLUOR.1m.json — SHA256 97f0099b3e240198d5ecab4988cfb8bc90d617e80d9e3bdbd1d9c6de680a2ff9
- data/ema-scanner/warm/NBCC.1m.json — SHA256 9a1f13349de31e710451b2e0c19414c0d0a47778f58e49aa2bdebfa698155095
- data/ema-scanner/warm/NESTLEIND.1m.json — SHA256 d3f5d47223dd753a2f36d9ff6b7b1eb06e0364e3a235c2241ea79a9ba4dbdadd
- data/ema-scanner/warm/NHPC.1m.json — SHA256 c2beaa63d93ce703b1570c8dbacd8a51cb1ea820cfd5b3bd2ade2fc955d774ec
- data/ema-scanner/warm/NMDC.1m.json — SHA256 5c501d9c19627a31dc7308148b8aae011c3df674b47560ce91d6092923b2be93
- data/ema-scanner/warm/NTPC.1m.json — SHA256 399dbb87c8c91c5be6f1f1aa86d4e297469d8f15ad7e158db1d840b9e713b3dc
- data/ema-scanner/warm/NYKAA.1m.json — SHA256 87ee49e4a4369456aa55e9d485f1b9414d875a277ea97d952cb93ff9b6d57fec
- data/ema-scanner/warm/OBEROIRLTY.1m.json — SHA256 a79581a667c4de517b3468337d014c7e32beae2f43559212dfe133957370c3eb
- data/ema-scanner/warm/OFSS.1m.json — SHA256 f9b0c39be3e58def4260dce6d4d2c7dc525a07271d42576f3b8838f47614407b
- data/ema-scanner/warm/OIL.1m.json — SHA256 f6725983f6a954a9dc9b3ff41e315a5972c7b51bc8d82683bd17708ece32ad0d
- data/ema-scanner/warm/ONGC.1m.json — SHA256 8f1bbb5d9d728a7601613f6acb1049f60323ef8b462b047ad99f36dd10d2a766
- data/ema-scanner/warm/PAGEIND.1m.json — SHA256 c67648b6edc04ee4103478032fe24db2d20fdeecfe2cb92de26c7535e12949cd
- data/ema-scanner/warm/PATANJALI.1m.json — SHA256 0fcced857f70d872269c828c8c92c9f22d2a2f3616430c47d4d5f59b1f41c5b2
- data/ema-scanner/warm/PAYTM.1m.json — SHA256 0471e94a7dc15427ef9571a95faf8ee69dd1a2dc0471c48c46095b50e37b3352
- data/ema-scanner/warm/PERSISTENT.1m.json — SHA256 f850506d231d2ae2129c8bde682e37836b7112dbb8c348883934c1e4c5e899fd
- data/ema-scanner/warm/PETRONET.1m.json — SHA256 5ede614656516897d9b5ad2395959aea26295f0cd6da22204f8d0de1fa24071b
- data/ema-scanner/warm/PFC.1m.json — SHA256 b3ddbbd0970a1f9c8419ad898614b55cebf1aa0b942ad176ee700de127dd3a11
- data/ema-scanner/warm/PGEL.1m.json — SHA256 ce992cab90fab1a24a6fd9b1595557df2edc15f8eaa7a29e4d8fd811a9ff8ead
- data/ema-scanner/warm/PHOENIXLTD.1m.json — SHA256 d2c694aefff031118dd48cb867b6105de22ad33f1fc40af64568a603e59dfa88
- data/ema-scanner/warm/PIDILITIND.1m.json — SHA256 d870a8b3fcbd4f1f7c90ba7f58f8fa2f164ae92ff473d66146415eb782b88d68
- data/ema-scanner/warm/PIIND.1m.json — SHA256 fbe52dc3bfbe9686185a580da3708a9133f5fac0eb3b5d34280a548d823dc0b5
- data/ema-scanner/warm/PNB.1m.json — SHA256 3ce1536ec11842db1a2fed06dc325ca362f4dd03d2c1cd97937d1f13d27ddc05
- data/ema-scanner/warm/PNBHOUSING.1m.json — SHA256 217e22139a42c5a6ada0964c5cc2c0bd27d9cf00b10964b9ba3b902c3a97cef0
- data/ema-scanner/warm/POLICYBZR.1m.json — SHA256 424cdddaf14306d7895094c10783a9da8301c0492c2eb9f8072a91698df5ca30
- data/ema-scanner/warm/POLYCAB.1m.json — SHA256 153b85d978872e7386a8f2c13a44ceb5b96646fd8077ecd1278edf00d1314fae
- data/ema-scanner/warm/POWERGRID.1m.json — SHA256 a65e478527c53e24fc03f2feed39d6c4053bdfe949b92d4d049e6e7860045280
- data/ema-scanner/warm/POWERINDIA.1m.json — SHA256 ec2521d51afc1a9b1d536b10b69c1754ed1392baf13b3845a5ba5b66e428f496
- data/ema-scanner/warm/PREMIERENE.1m.json — SHA256 6a46eb189c5abe5813e56cf5d4b2699f7d82dd26ad92ab564b69f4d95032a106
- data/ema-scanner/warm/PRESTIGE.1m.json — SHA256 fefe5990b83604c0b4ec0a21dee42281177ebef8799e239d0d9ea70ba5489c2f
- data/ema-scanner/warm/RADICO.1m.json — SHA256 44d593d2703bcaaef74b6208454079cabdf380b6a8cbf8ee17872f83ca4aae93
- data/ema-scanner/warm/RBLBANK.1m.json — SHA256 7d04b34ac251ecf09b0c792cdc3a481fe37203f36903958a1dcf371b0a075226
- data/ema-scanner/warm/RECLTD.1m.json — SHA256 e48ffe2bbef4c63409d03d8f6b6d967d58c673c1e38036233a911d4902f0c132
- data/ema-scanner/warm/RELIANCE.1m.json — SHA256 fe81a96e565e6f22ca8eee34c7e944418431ade6c00b4ffe7a9f3024f7a70e84
- data/ema-scanner/warm/RVNL.1m.json — SHA256 1f46b29c6b90772d2ff5dc641431808cb1d0b2d4ce0fe80090b3978653335dc6
- data/ema-scanner/warm/SAGILITY.1m.json — SHA256 029a8ab56d33146d28a40c625d13fa526b53acff15fb3ba96402ce632a42d740
- data/ema-scanner/warm/SAIL.1m.json — SHA256 af3deee806c7c2e1bcee9a1ca0df997e6b682f52cff85580f8dc2d4ce620ee66
- data/ema-scanner/warm/SBICARD.1m.json — SHA256 993cbc8d5ec916bc490706b828aa16e088712f655535f00814946a3db33e21cd
- data/ema-scanner/warm/SBILIFE.1m.json — SHA256 370f186720bf5842a58f0d0259d3739277318fe2ded8b124ba3c44d899a1f043
- data/ema-scanner/warm/SBIN.1m.json — SHA256 cfd65a319008737f127e1323eea113dbe194a758150dd747e7a38468fc840114
- data/ema-scanner/warm/SHREECEM.1m.json — SHA256 db1c2bebecacb3f65cc517a7e89491a5741df81e983f238570f2d8df04acd205
- data/ema-scanner/warm/SHRIRAMFIN.1m.json — SHA256 a3162f38e1f6a659df3922a3a7474385c3b1c1ff89915abf5b2c066f00c68d41
- data/ema-scanner/warm/SIEMENS.1m.json — SHA256 2f843c279d292e901a60d59fca724e6a4f7f44173d84aa9807c430d2ed0e472c
- data/ema-scanner/warm/SOLARINDS.1m.json — SHA256 f54c8f88ff56ec688e3994129553f7f0c4909b959138c44ac7899f9e3b7631a3
- data/ema-scanner/warm/SONACOMS.1m.json — SHA256 97adb9a9491fbb09b3e98ba1c75d84c9dfc0180633f525533d6a393ce12c0070
- data/ema-scanner/warm/SRF.1m.json — SHA256 0606b7b86d225648da00113de873c8b3167120c79f5c6546109a51c0b12fec99
- data/ema-scanner/warm/SUNPHARMA.1m.json — SHA256 774dc7ae3b408fd0cc9b9b4f5abafdae1766f6b6d2e7ac04f1db5356edfdec17
- data/ema-scanner/warm/SUPREMEIND.1m.json — SHA256 4c9882d9720a6059e03662f4bc3550f568b719be12c86ced948dab170e119c51
- data/ema-scanner/warm/SUZLON.1m.json — SHA256 f970229ea3026ca9d17053e4053b6ad97e982803237571046e333f38de9d060d
- data/ema-scanner/warm/SWIGGY.1m.json — SHA256 d5aaf67fec5a943f719c8ad765e537fea9c9e6cb93c55f0620abac4ca29a7bf4
- data/ema-scanner/warm/SYRMA.1m.json — SHA256 fde183ecfa44dcfd6615bf8dde5d10be0a71e5624c765e1f6cf4cd80cfb9a245
- data/ema-scanner/warm/TATACONSUM.1m.json — SHA256 e49888576634ed218d44fcd99a76f20734b3cd101d072de5f0768283bf1ab23c
- data/ema-scanner/warm/TATAELXSI.1m.json — SHA256 a4178ff6ceb4c75b4ea213cb413b8f6ea3f8a0dfbb72459999c1bae7d61a483d
- data/ema-scanner/warm/TATAPOWER.1m.json — SHA256 8770f93e737783430bf67c9ad226addeb80190b9ca7a16a9441d250d09bc8f6d
- data/ema-scanner/warm/TATASTEEL.1m.json — SHA256 1c12751a5b6572ca750d2f4d74dba075cbde7df28600de08c0dcfa968bc447f2
- data/ema-scanner/warm/TCS.1m.json — SHA256 675e92368d0fdb4a4ff74a12ca2694ba6c241833d9efca3dd48afb4f6713ebda
- data/ema-scanner/warm/TECHM.1m.json — SHA256 4e8638ac355f664025d567092633e0d9e0a685f39a79be6459463ff0a4a9c4d1
- data/ema-scanner/warm/TIINDIA.1m.json — SHA256 932b4fa39e19b33630d00432ee59d9ee01076aa24526ad91cd8737da4cb069d3
- data/ema-scanner/warm/TITAN.1m.json — SHA256 4314e831cc8ca9a078cc07b42ea03f10606c3c5683b370e75245a357ed600b53
- data/ema-scanner/warm/TMPV.1m.json — SHA256 85e927812fd2e6ad582ef9bb7f1e99ed07721e53e5d71c9fb0e6db313718c597
- data/ema-scanner/warm/TORNTPHARM.1m.json — SHA256 7a51fb0eb80d4b65c987c6a73966fab1465734a1de6c5dda4a033d05946fd1c0
- data/ema-scanner/warm/TRENT.1m.json — SHA256 a7ff5c1c213ab2ff4ab55b4c1388b8d53b5625aee6d882508295ed8434ef175f
- data/ema-scanner/warm/TVSMOTOR.1m.json — SHA256 c5987be2cba2a9f0cd82e864c7fe33cf87bdfaccade211ba000a4028d531e0fa
- data/ema-scanner/warm/UJJIVANSFB.1m.json — SHA256 90a39dadcc681ca77fe51ba36b7628f887a79d9a59d03c13fadbedb1014e360d
- data/ema-scanner/warm/ULTRACEMCO.1m.json — SHA256 fc5c7cef780f562a9f7673f48020bb4ca5c7e83ad94bfa5f58b1074b48802eb7
- data/ema-scanner/warm/UNIONBANK.1m.json — SHA256 370d29c893d6b9f7eb8141e2a5b0e5320938a3468b043feb801d4404dbab9262
- data/ema-scanner/warm/UNITDSPR.1m.json — SHA256 caec495f33f71fd645adba3cd3f340fc3e65b5a2fe8ad5d6a8a05c23ee76de86
- data/ema-scanner/warm/UNOMINDA.1m.json — SHA256 c4c61af3a64cbf19a6fd4d77e4b63d2299118197a6e69f103ff7a9e845f57dd8
- data/ema-scanner/warm/UPL.1m.json — SHA256 ffc6adcc624b151d368bdc99229cc44f8c229989784cb0ba6ee3d73f3c15a3c1
- data/ema-scanner/warm/VBL.1m.json — SHA256 b0c1fc3830e3b861ede75fbaffd9f96add4fa78bd2730d29068af322a77e3f69
- data/ema-scanner/warm/VEDL.1m.json — SHA256 c11c43df75f0e3461abf5bf021e4ad839fc6d125f788a122c2750f9c6c02d4fd
- data/ema-scanner/warm/VMM.1m.json — SHA256 2ced57182c45a8660fdb7e3f3eae95e76a20d6f12d9089838f6e2da7125208f7
- data/ema-scanner/warm/VOLTAS.1m.json — SHA256 458f3494f2d73324ee7c95ce957274d58128aa7e187a3bcaf7c6a5db965f1475
- data/ema-scanner/warm/WAAREEENER.1m.json — SHA256 ecf5e2f32b9cfee80b33a37ae4ab19963d7ea82167bc73685fdb1697a0865e33
- data/ema-scanner/warm/WIPRO.1m.json — SHA256 260fa7fde4cb7b763f4c2222f21500ecc8c602825f9fd19e3ef8f03a3e72e3c1
- data/ema-scanner/warm/YESBANK.1m.json — SHA256 237a429e727a80f0ad96279362ecbaf7f83fc58e17e62656bac29cc8900727c9
- data/ema-scanner/warm/ZYDUSLIFE.1m.json — SHA256 7060ff3ae91a2cf1a63c4b8289f54ec5d2814cb4ab101406f68e736449facdcf
