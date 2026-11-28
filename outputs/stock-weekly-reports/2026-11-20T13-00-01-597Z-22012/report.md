# રોજનો Stock Backtest Report

સમય: 20/11/2026, 18:31:16 IST | સમયગાળો: 2026-11-16 થી 2026-11-20

સ્થિતિ: **PARTIAL** · હાલના નિયમોથી જૂના dataનો અભ્યાસ · કોઈ trade નથી.

| દિવસ | Stocks | મળેલા 1m candles | અધૂરા minutes | EMA + ST matches | One-side ફેરફાર |
|---|---:|---:|---:|---:|---:|
| 2026-11-16 | 218/218 | 78480 | 0 | 2251 | 497 |
| 2026-11-17 | 218/218 | 78480 | 0 | 2475 | 501 |
| 2026-11-18 | 218/218 | 78480 | 0 | 0 | 0 |
| 2026-11-19 | 218/218 | 78480 | 0 | 0 | 0 |
| 2026-11-20 | 0/218 | 0 | 78480 | 0 | 0 |

માપેલો સમય: 09:15–15:15 IST (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી; આખા 15:30 સુધીના sessionનો દાવો નથી.
Stocks = આ અભ્યાસના સમયગાળામાં સંપૂર્ણ ભાવ/volume coverageવાળા / અભ્યાસના સભ્યો. Membership અથવા warm-upની ખામી diagnosticsમાં અલગ છે.

| અભ્યાસ | પછીનો સમય | માપેલા / કુલ | દિશા પ્રમાણે સરેરાશ stock ફેરફાર |
|---|---:|---:|---:|
| EMA9/21 + ST10/2 | 9 મિનિટ | 4581/4726 | +0.008% |
| EMA9/21 + ST10/2 | 18 મિનિટ | 4441/4726 | +0.018% |
| One-side ફેરફાર | 9 મિનિટ | 968/998 | +0.030% |
| One-side ફેરફાર | 18 મિનિટ | 935/998 | +0.046% |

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
| F&O eligibility timestamp is stale or invalid | 51884 |
| Fewer than five of six closes move in the direction | 41338 |
| Fewer than four of six candles have directional highs and lows | 38765 |
| Movement efficiency is below 0.65 | 38559 |
| Current-day F&O eligibility is not verified | 25942 |
| Last three closes are not on the directional side of VWAP | 20718 |
| EMA9/21 alignment and slopes do not confirm the direction | 18849 |
| Pullback exceeds 35% of the seven-candle range | 16356 |
| Six-step net movement is smaller than 0.5 ATR | 14323 |
| Seven completed session candles are required | 2616 |
| NO_CHASE: price has moved more than 4% from the session open | 1392 |
| NO_CHASE: price is more than 2 ATR from EMA9 | 1059 |
| No net directional movement | 825 |

WAITના કારણો overlap થઈ શકે; આ અલગ-અલગ tradesની ગણતરી નથી.
મર્યાદા: downloaded REST candles પાછળથી સુધરેલા હોઈ શકે. મૂળ live alert પહોંચ્યો હતો તેનો આ પુરાવો નથી. Eligibility મળવાના સમય પહેલાં WAIT. હાલના entry/risk gatesની સંપૂર્ણ trade simulation નથી.

Excluded sessions: કોઈ નહીં
Input diagnostics: {"status":"PARTIAL","membership":[{"day":"2026-11-16","path":"data/fo-eligibility/2026-11-16.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-16T02:40:37.562Z"},{"day":"2026-11-17","path":"data/fo-eligibility/2026-11-17.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-17T02:42:30.509Z"},{"day":"2026-11-18","path":"data/fo-eligibility/2026-11-18.json","status":"MISSING","errors":["ENOENT"],"symbols":null,"fetchedAt":null},{"day":"2026-11-19","path":"data/fo-eligibility/2026-11-19.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-19T10:50:31.521Z"},{"day":"2026-11-20","path":"data/fo-eligibility/2026-11-20.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-20T10:13:59.021Z"}],"caches":[{"symbol":"360ONE","path":"data/ema-scanner/warm/360ONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABB","path":"data/ema-scanner/warm/ABB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABCAPITAL","path":"data/ema-scanner/warm/ABCAPITAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENSOL","path":"data/ema-scanner/warm/ADANIENSOL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENT","path":"data/ema-scanner/warm/ADANIENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIGREEN","path":"data/ema-scanner/warm/ADANIGREEN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPORTS","path":"data/ema-scanner/warm/ADANIPORTS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPOWER","path":"data/ema-scanner/warm/ADANIPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ALKEM","path":"data/ema-scanner/warm/ALKEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBER","path":"data/ema-scanner/warm/AMBER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBUJACEM","path":"data/ema-scanner/warm/AMBUJACEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANANDRATHI","path":"data/ema-scanner/warm/ANANDRATHI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANGELONE","path":"data/ema-scanner/warm/ANGELONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APLAPOLLO","path":"data/ema-scanner/warm/APLAPOLLO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APOLLOHOSP","path":"data/ema-scanner/warm/APOLLOHOSP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASHOKLEY","path":"data/ema-scanner/warm/ASHOKLEY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASIANPAINT","path":"data/ema-scanner/warm/ASIANPAINT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASTRAL","path":"data/ema-scanner/warm/ASTRAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ATHERENERG","path":"data/ema-scanner/warm/ATHERENERG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUBANK","path":"data/ema-scanner/warm/AUBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUROPHARMA","path":"data/ema-scanner/warm/AUROPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AXISBANK","path":"data/ema-scanner/warm/AXISBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJ-AUTO","path":"data/ema-scanner/warm/BAJAJ-AUTO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJFINSV","path":"data/ema-scanner/warm/BAJAJFINSV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJFINANCE","path":"data/ema-scanner/warm/BAJFINANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANDHANBNK","path":"data/ema-scanner/warm/BANDHANBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKBARODA","path":"data/ema-scanner/warm/BANKBARODA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKINDIA","path":"data/ema-scanner/warm/BANKINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BDL","path":"data/ema-scanner/warm/BDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BEL","path":"data/ema-scanner/warm/BEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARATFORG","path":"data/ema-scanner/warm/BHARATFORG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARTIARTL","path":"data/ema-scanner/warm/BHARTIARTL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHEL","path":"data/ema-scanner/warm/BHEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BIOCON","path":"data/ema-scanner/warm/BIOCON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BLUESTARCO","path":"data/ema-scanner/warm/BLUESTARCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BOSCHLTD","path":"data/ema-scanner/warm/BOSCHLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BPCL","path":"data/ema-scanner/warm/BPCL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BRITANNIA","path":"data/ema-scanner/warm/BRITANNIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BSE","path":"data/ema-scanner/warm/BSE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CAMS","path":"data/ema-scanner/warm/CAMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CANBK","path":"data/ema-scanner/warm/CANBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CDSL","path":"data/ema-scanner/warm/CDSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CGPOWER","path":"data/ema-scanner/warm/CGPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CHOLAFIN","path":"data/ema-scanner/warm/CHOLAFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CIPLA","path":"data/ema-scanner/warm/CIPLA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COALINDIA","path":"data/ema-scanner/warm/COALINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COCHINSHIP","path":"data/ema-scanner/warm/COCHINSHIP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COFORGE","path":"data/ema-scanner/warm/COFORGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COLPAL","path":"data/ema-scanner/warm/COLPAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CONCOR","path":"data/ema-scanner/warm/CONCOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COROMANDEL","path":"data/ema-scanner/warm/COROMANDEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CROMPTON","path":"data/ema-scanner/warm/CROMPTON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUB","path":"data/ema-scanner/warm/CUB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUMMINSIND","path":"data/ema-scanner/warm/CUMMINSIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DABUR","path":"data/ema-scanner/warm/DABUR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DATAPATTNS","path":"data/ema-scanner/warm/DATAPATTNS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DELHIVERY","path":"data/ema-scanner/warm/DELHIVERY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIVISLAB","path":"data/ema-scanner/warm/DIVISLAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIXON","path":"data/ema-scanner/warm/DIXON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DLF","path":"data/ema-scanner/warm/DLF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DMART","path":"data/ema-scanner/warm/DMART.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DRREDDY","path":"data/ema-scanner/warm/DRREDDY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"EICHERMOT","path":"data/ema-scanner/warm/EICHERMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ENRIN","path":"data/ema-scanner/warm/ENRIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ETERNAL","path":"data/ema-scanner/warm/ETERNAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FEDERALBNK","path":"data/ema-scanner/warm/FEDERALBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORCEMOT","path":"data/ema-scanner/warm/FORCEMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORTIS","path":"data/ema-scanner/warm/FORTIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GAIL","path":"data/ema-scanner/warm/GAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GLENMARK","path":"data/ema-scanner/warm/GLENMARK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GMRAIRPORT","path":"data/ema-scanner/warm/GMRAIRPORT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODFRYPHLP","path":"data/ema-scanner/warm/GODFRYPHLP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJCP","path":"data/ema-scanner/warm/GODREJCP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJPROP","path":"data/ema-scanner/warm/GODREJPROP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GRASIM","path":"data/ema-scanner/warm/GRASIM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GVT&D","path":"data/ema-scanner/warm/GVT_D.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAL","path":"data/ema-scanner/warm/HAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAVELLS","path":"data/ema-scanner/warm/HAVELLS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HCLTECH","path":"data/ema-scanner/warm/HCLTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCAMC","path":"data/ema-scanner/warm/HDFCAMC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCBANK","path":"data/ema-scanner/warm/HDFCBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCLIFE","path":"data/ema-scanner/warm/HDFCLIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HEROMOTOCO","path":"data/ema-scanner/warm/HEROMOTOCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDALCO","path":"data/ema-scanner/warm/HINDALCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDPETRO","path":"data/ema-scanner/warm/HINDPETRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDUNILVR","path":"data/ema-scanner/warm/HINDUNILVR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDZINC","path":"data/ema-scanner/warm/HINDZINC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HYUNDAI","path":"data/ema-scanner/warm/HYUNDAI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIBANK","path":"data/ema-scanner/warm/ICICIBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIGI","path":"data/ema-scanner/warm/ICICIGI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICILIFE","path":"data/ema-scanner/warm/ICICILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDEA","path":"data/ema-scanner/warm/IDEA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDFCFIRSTB","path":"data/ema-scanner/warm/IDFCFIRSTB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IEX","path":"data/ema-scanner/warm/IEX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDHOTEL","path":"data/ema-scanner/warm/INDHOTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIANB","path":"data/ema-scanner/warm/INDIANB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIGO","path":"data/ema-scanner/warm/INDIGO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSINDBK","path":"data/ema-scanner/warm/INDUSINDBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSTOWER","path":"data/ema-scanner/warm/INDUSTOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INFY","path":"data/ema-scanner/warm/INFY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INOXWIND","path":"data/ema-scanner/warm/INOXWIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IOC","path":"data/ema-scanner/warm/IOC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IREDA","path":"data/ema-scanner/warm/IREDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IRFC","path":"data/ema-scanner/warm/IRFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ITC","path":"data/ema-scanner/warm/ITC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JINDALSTEL","path":"data/ema-scanner/warm/JINDALSTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JIOFIN","path":"data/ema-scanner/warm/JIOFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWENERGY","path":"data/ema-scanner/warm/JSWENERGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWSTEEL","path":"data/ema-scanner/warm/JSWSTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JUBLFOOD","path":"data/ema-scanner/warm/JUBLFOOD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KALYANKJIL","path":"data/ema-scanner/warm/KALYANKJIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KARURVYSYA","path":"data/ema-scanner/warm/KARURVYSYA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KAYNES","path":"data/ema-scanner/warm/KAYNES.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KEI","path":"data/ema-scanner/warm/KEI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KFINTECH","path":"data/ema-scanner/warm/KFINTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KOTAKBANK","path":"data/ema-scanner/warm/KOTAKBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KPITTECH","path":"data/ema-scanner/warm/KPITTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LAURUSLABS","path":"data/ema-scanner/warm/LAURUSLABS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICHSGFIN","path":"data/ema-scanner/warm/LICHSGFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICI","path":"data/ema-scanner/warm/LICI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LODHA","path":"data/ema-scanner/warm/LODHA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LT","path":"data/ema-scanner/warm/LT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTF","path":"data/ema-scanner/warm/LTF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTM","path":"data/ema-scanner/warm/LTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LUPIN","path":"data/ema-scanner/warm/LUPIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"M&M","path":"data/ema-scanner/warm/M_M.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAHABANK","path":"data/ema-scanner/warm/MAHABANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANAPPURAM","path":"data/ema-scanner/warm/MANAPPURAM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANKIND","path":"data/ema-scanner/warm/MANKIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARICO","path":"data/ema-scanner/warm/MARICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARUTI","path":"data/ema-scanner/warm/MARUTI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAXHEALTH","path":"data/ema-scanner/warm/MAXHEALTH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAZDOCK","path":"data/ema-scanner/warm/MAZDOCK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MCX","path":"data/ema-scanner/warm/MCX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MFSL","path":"data/ema-scanner/warm/MFSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTHERSON","path":"data/ema-scanner/warm/MOTHERSON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTILALOFS","path":"data/ema-scanner/warm/MOTILALOFS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MPHASIS","path":"data/ema-scanner/warm/MPHASIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MUTHOOTFIN","path":"data/ema-scanner/warm/MUTHOOTFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAM-INDIA","path":"data/ema-scanner/warm/NAM-INDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NATIONALUM","path":"data/ema-scanner/warm/NATIONALUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAUKRI","path":"data/ema-scanner/warm/NAUKRI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAVINFLUOR","path":"data/ema-scanner/warm/NAVINFLUOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NBCC","path":"data/ema-scanner/warm/NBCC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NESTLEIND","path":"data/ema-scanner/warm/NESTLEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NHPC","path":"data/ema-scanner/warm/NHPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NMDC","path":"data/ema-scanner/warm/NMDC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NTPC","path":"data/ema-scanner/warm/NTPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NYKAA","path":"data/ema-scanner/warm/NYKAA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OBEROIRLTY","path":"data/ema-scanner/warm/OBEROIRLTY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OFSS","path":"data/ema-scanner/warm/OFSS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OIL","path":"data/ema-scanner/warm/OIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ONGC","path":"data/ema-scanner/warm/ONGC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAGEIND","path":"data/ema-scanner/warm/PAGEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PATANJALI","path":"data/ema-scanner/warm/PATANJALI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAYTM","path":"data/ema-scanner/warm/PAYTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PERSISTENT","path":"data/ema-scanner/warm/PERSISTENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PETRONET","path":"data/ema-scanner/warm/PETRONET.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PFC","path":"data/ema-scanner/warm/PFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PGEL","path":"data/ema-scanner/warm/PGEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PHOENIXLTD","path":"data/ema-scanner/warm/PHOENIXLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIDILITIND","path":"data/ema-scanner/warm/PIDILITIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIIND","path":"data/ema-scanner/warm/PIIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNB","path":"data/ema-scanner/warm/PNB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNBHOUSING","path":"data/ema-scanner/warm/PNBHOUSING.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLICYBZR","path":"data/ema-scanner/warm/POLICYBZR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLYCAB","path":"data/ema-scanner/warm/POLYCAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERGRID","path":"data/ema-scanner/warm/POWERGRID.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERINDIA","path":"data/ema-scanner/warm/POWERINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PREMIERENE","path":"data/ema-scanner/warm/PREMIERENE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PRESTIGE","path":"data/ema-scanner/warm/PRESTIGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RADICO","path":"data/ema-scanner/warm/RADICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RBLBANK","path":"data/ema-scanner/warm/RBLBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RECLTD","path":"data/ema-scanner/warm/RECLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RELIANCE","path":"data/ema-scanner/warm/RELIANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RVNL","path":"data/ema-scanner/warm/RVNL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAGILITY","path":"data/ema-scanner/warm/SAGILITY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAIL","path":"data/ema-scanner/warm/SAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBICARD","path":"data/ema-scanner/warm/SBICARD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBILIFE","path":"data/ema-scanner/warm/SBILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBIN","path":"data/ema-scanner/warm/SBIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHREECEM","path":"data/ema-scanner/warm/SHREECEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHRIRAMFIN","path":"data/ema-scanner/warm/SHRIRAMFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SIEMENS","path":"data/ema-scanner/warm/SIEMENS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SOLARINDS","path":"data/ema-scanner/warm/SOLARINDS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SONACOMS","path":"data/ema-scanner/warm/SONACOMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SRF","path":"data/ema-scanner/warm/SRF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUNPHARMA","path":"data/ema-scanner/warm/SUNPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUPREMEIND","path":"data/ema-scanner/warm/SUPREMEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUZLON","path":"data/ema-scanner/warm/SUZLON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SWIGGY","path":"data/ema-scanner/warm/SWIGGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SYRMA","path":"data/ema-scanner/warm/SYRMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATACONSUM","path":"data/ema-scanner/warm/TATACONSUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAELXSI","path":"data/ema-scanner/warm/TATAELXSI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAPOWER","path":"data/ema-scanner/warm/TATAPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATASTEEL","path":"data/ema-scanner/warm/TATASTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TCS","path":"data/ema-scanner/warm/TCS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TECHM","path":"data/ema-scanner/warm/TECHM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TIINDIA","path":"data/ema-scanner/warm/TIINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TITAN","path":"data/ema-scanner/warm/TITAN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TMPV","path":"data/ema-scanner/warm/TMPV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TORNTPHARM","path":"data/ema-scanner/warm/TORNTPHARM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TRENT","path":"data/ema-scanner/warm/TRENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TVSMOTOR","path":"data/ema-scanner/warm/TVSMOTOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UJJIVANSFB","path":"data/ema-scanner/warm/UJJIVANSFB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ULTRACEMCO","path":"data/ema-scanner/warm/ULTRACEMCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNIONBANK","path":"data/ema-scanner/warm/UNIONBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNITDSPR","path":"data/ema-scanner/warm/UNITDSPR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNOMINDA","path":"data/ema-scanner/warm/UNOMINDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UPL","path":"data/ema-scanner/warm/UPL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VBL","path":"data/ema-scanner/warm/VBL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VEDL","path":"data/ema-scanner/warm/VEDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VMM","path":"data/ema-scanner/warm/VMM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VOLTAS","path":"data/ema-scanner/warm/VOLTAS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WAAREEENER","path":"data/ema-scanner/warm/WAAREEENER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WIPRO","path":"data/ema-scanner/warm/WIPRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"YESBANK","path":"data/ema-scanner/warm/YESBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ZYDUSLIFE","path":"data/ema-scanner/warm/ZYDUSLIFE.1m.json","status":"VALID","rows":3655,"errors":[]}],"warnings":["Historical caches do not prove live availability; coverage and signal validation belong to replay.","OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification."]}

Bot health checks: 3; બધા સફળ: હા. Source hash અને runtime boot અલગ પુરાવા છે.
Evidence ID: 60fcbd5a095b96ea84fad870eebf7bd6eccb80394ca420038b2dd6b9eb089d24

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
- data/fo-eligibility/2026-11-16.json — SHA256 0a21b8efaf3c6340e4c594e938908981dadd686816ae279e9ede9123a33d24f8
- data/fo-eligibility/2026-11-17.json — SHA256 144c81238c2d5e11ee0277caa06b32f9a40dc76d5cd2d47e79c3f476cebf67dc
- data/fo-eligibility/2026-11-18.json — SHA256 MISSING
- data/fo-eligibility/2026-11-19.json — SHA256 72b1a10384b073f959cbae7ebd48b3d4a0d5319a38b0c108637efd720fdc4ac3
- data/fo-eligibility/2026-11-20.json — SHA256 ab04fb9f0874e270c377314ded101e78f935a8aa4c03dea50b090d73046d1c79
- data/ema-scanner/warm/360ONE.1m.json — SHA256 60c9889d7b26ea095a3276af9d2f58025678dd91c79d36a4882920f9343c840d
- data/ema-scanner/warm/ABB.1m.json — SHA256 50638d023c91eb16eecc4d72097ca22344d90970dfd32f451fdd10313b0b67d5
- data/ema-scanner/warm/ABCAPITAL.1m.json — SHA256 c28b652dfe8478d722fdb199b396021b806f4c24603c0a29f226181e415068ed
- data/ema-scanner/warm/ADANIENSOL.1m.json — SHA256 7c212acceb00184e1f5c9657018bc520f83ebf63bb1a49c3c9a9f5ae03d45591
- data/ema-scanner/warm/ADANIENT.1m.json — SHA256 687dc404ce1fb68bdae118f752b989dd26df4616a92099f92ed76837aa29a36b
- data/ema-scanner/warm/ADANIGREEN.1m.json — SHA256 cc0071c4d9f5c9b8c4fe54f3081aa2da00006f931c54c18949e021841d7d4804
- data/ema-scanner/warm/ADANIPORTS.1m.json — SHA256 85e0dbb6d1b604d094b6ac05ff6c7d4a3acad14847581bdc653309bf66eb03b9
- data/ema-scanner/warm/ADANIPOWER.1m.json — SHA256 97fcc3152fd80e331d2b7fa256f13fb2d0ef61ac6d82eba50d0d52d324a69516
- data/ema-scanner/warm/ALKEM.1m.json — SHA256 a30d0fa20124305b92d066ee4152d897db8fc1e7866eca8b5527e9cb775dd0aa
- data/ema-scanner/warm/AMBER.1m.json — SHA256 81b2e676f8190f3d81a4e359e19ff8bd45de13d1723c9d6ef3fc678abfcd4ba7
- data/ema-scanner/warm/AMBUJACEM.1m.json — SHA256 9fa31557890f1b9e759c7549a6d6f35b85ca98379e9f5ec7354a4baa4dc195b0
- data/ema-scanner/warm/ANANDRATHI.1m.json — SHA256 aac0d1d0efff765b5f23b073be54e6b71b73bb62d2c70457cc206f80247ca273
- data/ema-scanner/warm/ANGELONE.1m.json — SHA256 9f5fec90cf3c9e69d5ee458e0b0c202bd3191226253f3dbc16efd1eade789e31
- data/ema-scanner/warm/APLAPOLLO.1m.json — SHA256 fdea3b5635307064de7319bf15059628248936f46e4c4a3e3442784a8bb1223c
- data/ema-scanner/warm/APOLLOHOSP.1m.json — SHA256 e8699347bdf327ae9223762cb6b833ab1173258c29938c1b77434a4aba2348a9
- data/ema-scanner/warm/ASHOKLEY.1m.json — SHA256 7b11a94a987aea2d6d57111907ed267de9f0b99d82b5d14c45b94abb89181950
- data/ema-scanner/warm/ASIANPAINT.1m.json — SHA256 c18547945ea0f35399b519f69b220ba2b186385c605dbc20b71b73e86b0b2c35
- data/ema-scanner/warm/ASTRAL.1m.json — SHA256 201790f68d32bacf39a43fa7287c494b841b6551003934b761704d0111be26a9
- data/ema-scanner/warm/ATHERENERG.1m.json — SHA256 38003504793778cfa50468202d98382d1ba128d59d3eab9a8b13462133433724
- data/ema-scanner/warm/AUBANK.1m.json — SHA256 de3bc2322fe73feaadeac03c872b5305f34b5f6937814937ecc17821efbad34b
- data/ema-scanner/warm/AUROPHARMA.1m.json — SHA256 ee268e67bad6770ccb0164846219d790e8c2c70a23ef7f13c59d971ccc153907
- data/ema-scanner/warm/AXISBANK.1m.json — SHA256 727ba9b04c5e5e7d01a2cf33ee30bd1978b8ee24b409fceb75e5cff374ba2be0
- data/ema-scanner/warm/BAJAJ-AUTO.1m.json — SHA256 dfed17d36776499c89c83081840ac7ef7c5f5afeaa59629ee9062688a0466174
- data/ema-scanner/warm/BAJAJFINSV.1m.json — SHA256 03e92564a817fd0efdb37b9402e610dd63e0d814cdf865e3f69d3af51aef90f0
- data/ema-scanner/warm/BAJFINANCE.1m.json — SHA256 4e27770a68cdada124418bbe282c198379e23e01eca4360e02f469deba76c283
- data/ema-scanner/warm/BANDHANBNK.1m.json — SHA256 1c3bbbe6b99fc04fbda3eeba6b76aad7ef78368c6d68a6a703de81a21acb086b
- data/ema-scanner/warm/BANKBARODA.1m.json — SHA256 93fd31c161762ebb93d92ccc0278df4ecbf48540bba38d68c5a228f71036b95b
- data/ema-scanner/warm/BANKINDIA.1m.json — SHA256 57372965feb4f1391363613434f369f067f3f6c1fa24e69512faf9cb81a76f97
- data/ema-scanner/warm/BDL.1m.json — SHA256 9a520bb94590249c4a8b3a8c0e39cef2471ef2508f42bfbaf3358942824b05e5
- data/ema-scanner/warm/BEL.1m.json — SHA256 af0066db671a819ec3b657342dce20247c4275862ad73d57d96e7ab5a836abfb
- data/ema-scanner/warm/BHARATFORG.1m.json — SHA256 11b0056229e25e475e66d3b5979ba7886931bd4f3fedb30609c8cfe78be5e4e6
- data/ema-scanner/warm/BHARTIARTL.1m.json — SHA256 f8e862f68d62af7c4998b86b8b487e41849aa2cbf3633d88131f762cfb612edf
- data/ema-scanner/warm/BHEL.1m.json — SHA256 e0b57cdc468ba75cca22207891a249fdad9feca2f6db4d3cb101a75f96885b19
- data/ema-scanner/warm/BIOCON.1m.json — SHA256 f6fb49141f53eef89bc0f9459f1812e4538ba455b8b8341e13fd2ced0d671e3d
- data/ema-scanner/warm/BLUESTARCO.1m.json — SHA256 078e46b5797c2d1019213a7764a7c45c1a33826f22c544aa5b75451ce98353a4
- data/ema-scanner/warm/BOSCHLTD.1m.json — SHA256 145e2a74ba8e28af31c0a1eb1550b79a3683eecd0dc3da08e8090f60cd8ba2a0
- data/ema-scanner/warm/BPCL.1m.json — SHA256 8787c72956d07e1e0ff08ee2480de7de2b456bab22dccbbba44606b5004994c9
- data/ema-scanner/warm/BRITANNIA.1m.json — SHA256 4495f35748df03132af9611851637d4c67f04eca3364abdfc6a0f949bcf22fbb
- data/ema-scanner/warm/BSE.1m.json — SHA256 29c1a5163ad94f5f7e53b2ff6b69acc25727611307f63befe850e95518185e4b
- data/ema-scanner/warm/CAMS.1m.json — SHA256 0f64df559ca858137e2b3fca5a937e5e1fee663ed224a9ac51caa2c985b1cf04
- data/ema-scanner/warm/CANBK.1m.json — SHA256 e955209c55fef216961475bd3bb0135c5c52e251df5d87de3277efde16f753a8
- data/ema-scanner/warm/CDSL.1m.json — SHA256 27e080df7cf005d278ccee1ca3ac0fa2c3569ba4303b8986589ac70d1b5eabd0
- data/ema-scanner/warm/CGPOWER.1m.json — SHA256 b02684c00fed5469cc5117d2ecfe2b472463571fb3f4d73e78a222c16d82eef6
- data/ema-scanner/warm/CHOLAFIN.1m.json — SHA256 e11fc35c8728b7f52429b633f00e4d3042b06dd31251e5f6f8902cf10ad27ff0
- data/ema-scanner/warm/CIPLA.1m.json — SHA256 29a8572b52d44dab818a513114ea4b09e2b0a058e5ce89045a1dfe0fc928f0d3
- data/ema-scanner/warm/COALINDIA.1m.json — SHA256 b97c2548c85395df7b1c736e56b76598d3444dfe35a8f58b1e5f9a4daf29bd12
- data/ema-scanner/warm/COCHINSHIP.1m.json — SHA256 fdeb19c055ac0371f39934dbcd9c20b296be11b66270f512d9598a0efa18b981
- data/ema-scanner/warm/COFORGE.1m.json — SHA256 b06cfb9a07afac5992a1c6a445667d9d555784cbad4dd501a42191037035d80c
- data/ema-scanner/warm/COLPAL.1m.json — SHA256 b781705270a9855f00586160b704f1e289baeed4af4fea7f923803ccdb49408d
- data/ema-scanner/warm/CONCOR.1m.json — SHA256 0274c558b9a9ed83e747e148e7c65c062645dc351f8c74fd19ff153dc4175ea4
- data/ema-scanner/warm/COROMANDEL.1m.json — SHA256 aade6c811323fb1ab588319aad73fbbfe3e9085cdd537b7b633463ee67e21c7f
- data/ema-scanner/warm/CROMPTON.1m.json — SHA256 fd12ff96e21bf3d2d172ebdfbe57f912a1640c3ed5f6c4b925ba7bb6778ed63b
- data/ema-scanner/warm/CUB.1m.json — SHA256 51edd9fe47fb52659751191ae1d79062bf390fbb525ee6e4053d0be3300c301a
- data/ema-scanner/warm/CUMMINSIND.1m.json — SHA256 e7b429f906818ecdbc558fa2c65d4be523493d19fa58746c44cb6b9f70d4a8a6
- data/ema-scanner/warm/DABUR.1m.json — SHA256 e7fe291456d2c0a0906b980a186afa92fbfd4804f67b33d49db0e5255dc490b8
- data/ema-scanner/warm/DATAPATTNS.1m.json — SHA256 750c27c6c4085384a5876c8ad6a09cfb8574d42e43c8345f8f70cb1f3cbf3a1b
- data/ema-scanner/warm/DELHIVERY.1m.json — SHA256 48f56fdf578f551b63d5ec1a02db43b5216c6f9ff8b9d3f3d2f0df6f3dec7dbd
- data/ema-scanner/warm/DIVISLAB.1m.json — SHA256 6e89909850c12ce18cc3f440d01a536ee876852f6380a13eed46ef0024dd4aad
- data/ema-scanner/warm/DIXON.1m.json — SHA256 5c7f9a6ec657859bbca6d8d88e32d0376ff27029af70f3076939f11f4ec9eea5
- data/ema-scanner/warm/DLF.1m.json — SHA256 aed859c7a48c5a68a5d0a6241686ffa4c800aadb81e54a04aaa7380eaa5830a9
- data/ema-scanner/warm/DMART.1m.json — SHA256 943fbeb718ac6c7ef04ffe7e386964b51417282e0f4da4f7ac1f580be17be83b
- data/ema-scanner/warm/DRREDDY.1m.json — SHA256 e9e6ce0b9334c10c9d36857f39b073e5bf4a6d5d9ee5c48ca29254fe2bbf9551
- data/ema-scanner/warm/EICHERMOT.1m.json — SHA256 3beed6820550f54dd854156b78895a93d13fd6ffbfc1961b40538aef05f9e23c
- data/ema-scanner/warm/ENRIN.1m.json — SHA256 040ae5d914da2043862d8c4ed69263d020bead3ff7c252cd217c7027dd34420e
- data/ema-scanner/warm/ETERNAL.1m.json — SHA256 428d442f628048196f087f3bb3def853cc56a8ad4c1d9216e1e7698772391b0e
- data/ema-scanner/warm/FEDERALBNK.1m.json — SHA256 4bd96040383da672feefd96f37ec7b94b8eb383cf0c3208ed987d1d389a3bd92
- data/ema-scanner/warm/FORCEMOT.1m.json — SHA256 120e871951a99bb19f14d513388b72679645b6ca63c15c76a9369d8bed06d63c
- data/ema-scanner/warm/FORTIS.1m.json — SHA256 e82cbb2a638dac17a25ef5ce85d2dca82e33b0384f26252d5d5650c7348116d9
- data/ema-scanner/warm/GAIL.1m.json — SHA256 ef43cecf1fab774980a1d5375944bc9edf58ecf771dab4b23e000b0c5441dd66
- data/ema-scanner/warm/GLENMARK.1m.json — SHA256 338ee475e05aa2478ccc53e7b01fcc85d17d02b3dd20d5222e44be27b4d774da
- data/ema-scanner/warm/GMRAIRPORT.1m.json — SHA256 50a112215b5f2a2e25e91d86b3620a69beffb83e0e4c12ee450829007fc60f9d
- data/ema-scanner/warm/GODFRYPHLP.1m.json — SHA256 9e866d3ccbbeda4fcaad082a46e74f8ea10f824b4f92345a6c4cf78b5c575b1f
- data/ema-scanner/warm/GODREJCP.1m.json — SHA256 45e47a7be4719e6dbc2e506964e53c834de9c64db81830f9a58eda52301247e1
- data/ema-scanner/warm/GODREJPROP.1m.json — SHA256 16b9fe0add2cb668f5abd66b6fb52b1385046c863243fbcb6249974bac1d104b
- data/ema-scanner/warm/GRASIM.1m.json — SHA256 6bd24be6fe7bedee9625a2d4ff7b59333d5aac73c0b93f311666ba8595497bf3
- data/ema-scanner/warm/GVT_D.1m.json — SHA256 d446be11f30056c02a49ed7b6e034af44d2a2bce6257582472fe48bab13a8f52
- data/ema-scanner/warm/HAL.1m.json — SHA256 520a491018821f21f606a8ee7a7d0b1cc946e1fc22fe586c3181e3ee770aafa8
- data/ema-scanner/warm/HAVELLS.1m.json — SHA256 8a8c421c70bca674a746e65f359cb553056e969a7913dbd9604d0f35b9cf1ab9
- data/ema-scanner/warm/HCLTECH.1m.json — SHA256 9077f7a6ffd616fc656ff5161d2c78c57152c8ad4a59be9215844d6f8ef97a12
- data/ema-scanner/warm/HDFCAMC.1m.json — SHA256 3ac98f07833a5059de9599abe13656cdd8649bd5a31e6c1f93029ceb43aedf58
- data/ema-scanner/warm/HDFCBANK.1m.json — SHA256 676386ab478208238cf277b249704e26f050ddc7ebfed08c43d3e7220e065d72
- data/ema-scanner/warm/HDFCLIFE.1m.json — SHA256 a3fc65d301057d7a81101cc5162ca3adb746ffb7ff76c351ea1c642f4d194a51
- data/ema-scanner/warm/HEROMOTOCO.1m.json — SHA256 2473c1f585d1d8b5fe7ebbbc23370fd616fa61eb775ee4492676c7c0727e6345
- data/ema-scanner/warm/HINDALCO.1m.json — SHA256 e974d04ba2c2a6d135a94ec1b78f41733e432fb3d633a42953f25218ae482838
- data/ema-scanner/warm/HINDPETRO.1m.json — SHA256 bbf31aa8198634995d4eccec3102839027319147d83f70a6a976ab1b02e0fceb
- data/ema-scanner/warm/HINDUNILVR.1m.json — SHA256 4485c74f055a7da8a3c749e3665f8514dc60928eeb759a8b1b09c0b5edafd654
- data/ema-scanner/warm/HINDZINC.1m.json — SHA256 d02d7f29acbbbd2b63e0fee438d7eade665a939b450b1cb3d8d60f553f6d8817
- data/ema-scanner/warm/HYUNDAI.1m.json — SHA256 5ece2a13745ebd4391dff96b5f4cf406b562a33024075260a4c2d8997e8f1c54
- data/ema-scanner/warm/ICICIBANK.1m.json — SHA256 590830cbcbd034d840e33d1abbfc42b2a6b05445ed6a51e417d9113d739cb825
- data/ema-scanner/warm/ICICIGI.1m.json — SHA256 4d362831813f2faa4cbc8fcb848d788bb1796463050528c462f98393051591ae
- data/ema-scanner/warm/ICICILIFE.1m.json — SHA256 1089960b0e4641f87d230012412244c875810e2c07f6d8bd48535cd16e2f8779
- data/ema-scanner/warm/IDEA.1m.json — SHA256 be2b85149aecba22a5746affce39b5e95ba07871a060842090f7a6a494945040
- data/ema-scanner/warm/IDFCFIRSTB.1m.json — SHA256 63b0113c639f3b837f8d0d8c03b1b4d952f89a8d14c29177bf5a53c395d208de
- data/ema-scanner/warm/IEX.1m.json — SHA256 48d4d1744da5cd04a90c604b9d011482e39b58b0ec68b2ec5b55ac9abfd35a45
- data/ema-scanner/warm/INDHOTEL.1m.json — SHA256 867e04acf056bf8f5fe13823fcc6364726653ab7db2006204120d6e0d6691bac
- data/ema-scanner/warm/INDIANB.1m.json — SHA256 06cc6282dfcd1354d4f1be95f1a5b4c75ffb38dca76dfa8f10a2101a2de82ecb
- data/ema-scanner/warm/INDIGO.1m.json — SHA256 b51b9e088a5e8fc44ca06505639ae62d9cde6c5c7a26cff687dbd74764dd078b
- data/ema-scanner/warm/INDUSINDBK.1m.json — SHA256 e07b5088ea59c0fbd6609b998a329ba7b0b0e59c79eea835688e4be56d36581a
- data/ema-scanner/warm/INDUSTOWER.1m.json — SHA256 df996786b8a7498f27569494f86acfeb1b501882681d7cebb460930ded7bb28d
- data/ema-scanner/warm/INFY.1m.json — SHA256 c6c4aaffae6e188af5b84697bc5f5b37fc4a6c6192f9c859593bba8f76bfd815
- data/ema-scanner/warm/INOXWIND.1m.json — SHA256 cf9b3ad678cdec2855d5afbfb0e3f70ac2b4b74e815e146a726a3f771e936b1b
- data/ema-scanner/warm/IOC.1m.json — SHA256 fdf3fd7511407c6f5a79bbb6760b2ed854e56d8a3f0d974cf71cedb676ef81dd
- data/ema-scanner/warm/IREDA.1m.json — SHA256 479342baa1af163cf1bda7681f62feec7be5c0f00b702a15a7e95eaccb5fdad5
- data/ema-scanner/warm/IRFC.1m.json — SHA256 aaf462e01d2db051700c7463fba13680dfab94c5204264116823c14b0767a5d6
- data/ema-scanner/warm/ITC.1m.json — SHA256 d31cc30c46e4a6181e3715c181f5cd5dffade2af1a67e5bb7eda0a181b1693a9
- data/ema-scanner/warm/JINDALSTEL.1m.json — SHA256 f7d67123ca620cd24828255150b304f022470a44d4aed8137b48ba688d50b1cd
- data/ema-scanner/warm/JIOFIN.1m.json — SHA256 e398fff4bbf5447ee63d5b74dce75b6fdf755a7a557921fbd4ec484ca1f15318
- data/ema-scanner/warm/JSWENERGY.1m.json — SHA256 293618f9336194dd4239e38b014e0354cfdace74a72239d3125edc454fb24800
- data/ema-scanner/warm/JSWSTEEL.1m.json — SHA256 d6dc547f6393838464af809e37498b4bd4c13385b30dc129d76e5a53ecc74270
- data/ema-scanner/warm/JUBLFOOD.1m.json — SHA256 cbe5a7b07b70ca04af8349b90a4f48780de0a2567f7a5b3a230af0315bcafe40
- data/ema-scanner/warm/KALYANKJIL.1m.json — SHA256 a27f6dbc9b39435641fad018f847a1db2bae2c8d3e329a5bdb08a26ccca02284
- data/ema-scanner/warm/KARURVYSYA.1m.json — SHA256 3bcd7ce6e5e3a53a730020a852c9e275913ea92ebb09ff63429afc1fed904cc4
- data/ema-scanner/warm/KAYNES.1m.json — SHA256 03014ee9a985a69422ea19fa5de6369bdabbe0d8fcce73d2eba7e9d67394edde
- data/ema-scanner/warm/KEI.1m.json — SHA256 2f409f8e87a595814eb2a30ab6e581f76d78f4dd4a3faa1e064fd20044d85d06
- data/ema-scanner/warm/KFINTECH.1m.json — SHA256 b9ac7991403b1dfd7ddd1d22f87a7e25d251806d122123377a177850dff2bbfe
- data/ema-scanner/warm/KOTAKBANK.1m.json — SHA256 344d9b486cdbc97478acf2e7afc78b400b0452a8306cf153106cf58be5fb3ba7
- data/ema-scanner/warm/KPITTECH.1m.json — SHA256 beb2cc9c27aca6f01499eb5535431fa91023c69041abb67f30b2118d83dbbbc0
- data/ema-scanner/warm/LAURUSLABS.1m.json — SHA256 85691f346b02db8d603623787553bc4022af449e0cdaea693b50bfa17ccd1809
- data/ema-scanner/warm/LICHSGFIN.1m.json — SHA256 7dfe6ac7ad97008b7ff52b54b3a3ba534eb5c1d19fa90799218ce7dcb17e906b
- data/ema-scanner/warm/LICI.1m.json — SHA256 9cecd4023f9159c68de0b3450d45175e0e7ab2a5e804e3de823a5618453c37fb
- data/ema-scanner/warm/LODHA.1m.json — SHA256 95f74cfb2417831145a2c3c584870b2ffefa017c3cd0cceefa330b0d42e3ceff
- data/ema-scanner/warm/LT.1m.json — SHA256 d56d18a901a307e1a26aa2eaf596c8830a2c8df5ed114b05312369b42bb05b56
- data/ema-scanner/warm/LTF.1m.json — SHA256 b1be974626868c46694a883c5055dbe530c2a22228bb90c382874f3c3998a8d5
- data/ema-scanner/warm/LTM.1m.json — SHA256 1d6db36531645920dfce91de5e8ee0f05dc9101b3f6f75112d6026770329a179
- data/ema-scanner/warm/LUPIN.1m.json — SHA256 19e74100c68ec7625c350afd67202df8286489c62987e90f5f7ead10921a1299
- data/ema-scanner/warm/M_M.1m.json — SHA256 a187e705a3d21e916cab49d793c80664e58091fbe68ed5753a5ff5fe5f2c219f
- data/ema-scanner/warm/MAHABANK.1m.json — SHA256 532f34c430db1db968071d723a97a9201396b446f995bd32d7cb085b9ae2f108
- data/ema-scanner/warm/MANAPPURAM.1m.json — SHA256 568bfb193b2e7399bbe0143d8096db041dd57a87a1450cc0670784987ad31de1
- data/ema-scanner/warm/MANKIND.1m.json — SHA256 1eaa19320e2bc2f348290b2f827f24338334dde7128bb00aef4b3b3947fcf046
- data/ema-scanner/warm/MARICO.1m.json — SHA256 c7bf8eeb36d6ace138e9ad0e74d747d770923b0fa8d4293a89c70bf3cedeb9f3
- data/ema-scanner/warm/MARUTI.1m.json — SHA256 6c950098d5c67847eb9a253a23015e0f0f42958071c05cd968277982b8daccb3
- data/ema-scanner/warm/MAXHEALTH.1m.json — SHA256 5041e227e2cc673a35183a0b8bdbac529664cfb3e76029c1ba5515c14378c0b2
- data/ema-scanner/warm/MAZDOCK.1m.json — SHA256 c994eeb247c7a3822aa3177582d962b1eed5a379d60b1e42021787d424a80772
- data/ema-scanner/warm/MCX.1m.json — SHA256 50f390a35e159dc69cded25c5359d5e82b71876406c658856e05ae7d4edde22c
- data/ema-scanner/warm/MFSL.1m.json — SHA256 d8317eb95d1ee24ea5b9fe64807199971ebfbb7959b47135bcca306eb6bc0ceb
- data/ema-scanner/warm/MOTHERSON.1m.json — SHA256 22ab8bea0ea6008d9ee258134f989a43abe2c9808743890a69dacb79ef10a2e0
- data/ema-scanner/warm/MOTILALOFS.1m.json — SHA256 8f432f90a416d31e286c85600164196ca12acf8238624927b738fda010824a13
- data/ema-scanner/warm/MPHASIS.1m.json — SHA256 cc42f4c4bf08b0cc8d53daa9d4d00bd7434748e251884e6d278a18a499f091dc
- data/ema-scanner/warm/MUTHOOTFIN.1m.json — SHA256 e9c9ac76413ecbeb815ddf235529398a2e8c33cedfdd5d9834ae7985aec4343e
- data/ema-scanner/warm/NAM-INDIA.1m.json — SHA256 1226aedfa008fee396fdf4be3a9b7396400eb797fb3847472de49ff97da0b79c
- data/ema-scanner/warm/NATIONALUM.1m.json — SHA256 65dd968d7f1e81a26dc508415941cf5d20e1957f6c75ad8059763360f08ac3cc
- data/ema-scanner/warm/NAUKRI.1m.json — SHA256 6132eafc6beb547e2dfad038bfc967c3383964771c736953f05e80d4be4e7a3f
- data/ema-scanner/warm/NAVINFLUOR.1m.json — SHA256 1f7a152a4d567f38ea9cf0fd3c2a258a4558346e61f669083430c2a8639c6c9e
- data/ema-scanner/warm/NBCC.1m.json — SHA256 ca906dc030f05c1488443a71163b7ccde00a30b3f8ff4b416084f1a073acfda1
- data/ema-scanner/warm/NESTLEIND.1m.json — SHA256 dd838246ba69e21a55150a7ff0a0582dd073cba9b74d34cdf33789b7124ea3bf
- data/ema-scanner/warm/NHPC.1m.json — SHA256 ce16a6a8234ace4e688b403c0d965f683f0418e27e35bcf04fd691856243a0f0
- data/ema-scanner/warm/NMDC.1m.json — SHA256 2492951e409512921d331c76580ee44775d954d943a81795bf40d65e9d1482cc
- data/ema-scanner/warm/NTPC.1m.json — SHA256 807c95a06dc70479a259bcfd6b8c39d17f55adb6527106ae51ebb5261a9ce7b9
- data/ema-scanner/warm/NYKAA.1m.json — SHA256 dfd7d669401d4004190a093805a981e376d381aca55007bdc5b87690e144f60f
- data/ema-scanner/warm/OBEROIRLTY.1m.json — SHA256 9a31bab628dabeedd39c45e1d6c44adf15ffb638ccc963d71c671cf21da6d473
- data/ema-scanner/warm/OFSS.1m.json — SHA256 92cf9e79ad014bbbe9e2a2e480f0631d2f28410f8d7a021da148a93c29df60f3
- data/ema-scanner/warm/OIL.1m.json — SHA256 4f6d03d3d9d7e23c1a961429c37e1a8fa1609415652028d9d9d4e9bf10746db1
- data/ema-scanner/warm/ONGC.1m.json — SHA256 bcb55c2e499b0129316af34287072fb6bdcdc5be74cc52bbd74eb756e84dfc59
- data/ema-scanner/warm/PAGEIND.1m.json — SHA256 17d3a7e183dfd14ac3db5a790dff668ce964ff591624ac18efa4f10447fc0b46
- data/ema-scanner/warm/PATANJALI.1m.json — SHA256 2567725136b93d135820f272a2bc3331b7b7d20cad006dbb635e9f31ff91dff5
- data/ema-scanner/warm/PAYTM.1m.json — SHA256 ee426e6979555c4bf11ea474f5f9e93dd02630854b61cf7f5095b5ae9f200b4a
- data/ema-scanner/warm/PERSISTENT.1m.json — SHA256 8437530affea8b52ce77b807593a9225ffb1d88bbc53b1c9da846577daa96b78
- data/ema-scanner/warm/PETRONET.1m.json — SHA256 a789bf1e18d49442be18d4e7f974d4c3cc04ba34519030be3813e509817bdbd9
- data/ema-scanner/warm/PFC.1m.json — SHA256 494ee6e3b98624c404a438d72700fea060a36a34911d82d9ff337d49c31133e2
- data/ema-scanner/warm/PGEL.1m.json — SHA256 3725ad93f182b2e3d48c9945741fef201a13ad05d184bac80936e4acb17b3af0
- data/ema-scanner/warm/PHOENIXLTD.1m.json — SHA256 6797758fc3f2341a7c9a07b26fe90938ed67315a397b9942873634dc10dd7e23
- data/ema-scanner/warm/PIDILITIND.1m.json — SHA256 74bb4a350fcd54e906a0e4f9b62d650842e5f17d40441cf141c97e7fddb093e7
- data/ema-scanner/warm/PIIND.1m.json — SHA256 884b9cd7202ea8b6eb04ccc228651fb925db131469e5f6e616ccaef6f1ca2ad8
- data/ema-scanner/warm/PNB.1m.json — SHA256 fde56e592f0d654557c9e639bc9014bb190c33089f97202b394a45967ba5e385
- data/ema-scanner/warm/PNBHOUSING.1m.json — SHA256 4c511bd2fab4b02fbd07ee7e7f499dabb84155e858f786047321e00f5a0ac3f2
- data/ema-scanner/warm/POLICYBZR.1m.json — SHA256 3d64298e900f2a17bcd81a716f0388694b614642fa1a24096240645f40ccdaee
- data/ema-scanner/warm/POLYCAB.1m.json — SHA256 171f5c6328538fcafa59ad8d631ee0c49edbd913cdccfad9dccc38e87ff885c8
- data/ema-scanner/warm/POWERGRID.1m.json — SHA256 f67a8099939d4b0e8fd0ecb727541948f62f835167af285cd0c407d48e5d2b36
- data/ema-scanner/warm/POWERINDIA.1m.json — SHA256 1fa124c9f67e83a5817b9afe33d1d90eea38c8e9d0b429d3ba22b4ec93055897
- data/ema-scanner/warm/PREMIERENE.1m.json — SHA256 8495144e5f9e64b1a95233643b75376420fbddeb06f308dfa2535ce2883342ac
- data/ema-scanner/warm/PRESTIGE.1m.json — SHA256 6381b63f279bc2d493a22dc9fa29034a49922ed01d0860520a513e7c25936626
- data/ema-scanner/warm/RADICO.1m.json — SHA256 32c81e6f671d53d4e144f375b00720f22813e9775e2d2274659c32bafd7c4fda
- data/ema-scanner/warm/RBLBANK.1m.json — SHA256 6c4b6f136ca44867e2e728487e09bffbd3095b363a4c41c1b26cb9abbfa7ddbf
- data/ema-scanner/warm/RECLTD.1m.json — SHA256 1462480f2d41b3978eefffcfc568d32892caf13f34177a23c7bbe64a16f7e7e7
- data/ema-scanner/warm/RELIANCE.1m.json — SHA256 f30678a998ac3a83e5443a514f9afcb4fa0df81e6741a5a3d9744994bf887361
- data/ema-scanner/warm/RVNL.1m.json — SHA256 4d04d48d75122800e13c33eba78b2b4265932df2d0620ccefd9bd4b59c4bc350
- data/ema-scanner/warm/SAGILITY.1m.json — SHA256 639b3bd78f82ff1899bde9f4d1e46a00db6f1a3dd3c9adb7f116aea2ee67e853
- data/ema-scanner/warm/SAIL.1m.json — SHA256 d1c77384356d689b62ddcdd2f9c1a913aa40d6ea377d73aadcd4f33024520f53
- data/ema-scanner/warm/SBICARD.1m.json — SHA256 da89ff87f9dc865c4657577912ba13be4966794f4424755dab669e1acffa98f4
- data/ema-scanner/warm/SBILIFE.1m.json — SHA256 a30bb0ff45181504082f3a517c24e10bc85aa88328d145bbbf721509989d146b
- data/ema-scanner/warm/SBIN.1m.json — SHA256 ed97e58070a881817b3cc0037abcb91c60b62cef5f77fb08956585b424a7b775
- data/ema-scanner/warm/SHREECEM.1m.json — SHA256 dbc32327cb6372ab835b9578b828698614805ec085a2d69e6fea54cf86441113
- data/ema-scanner/warm/SHRIRAMFIN.1m.json — SHA256 4440e38e69a1423650cac54ec006a3f54847f50c02cb1ef587e1758351e8aac3
- data/ema-scanner/warm/SIEMENS.1m.json — SHA256 7b27d8126566958353ad5e2ed0cd06a306595f040c43540c6801122a6257aa33
- data/ema-scanner/warm/SOLARINDS.1m.json — SHA256 ea4ad589d916a2fea5ff281e9b10d6165dd451d50708aa135678c5069652c921
- data/ema-scanner/warm/SONACOMS.1m.json — SHA256 61feae620a5c6635d84996e4342dede85abdf34492e98354be6b96c967e52904
- data/ema-scanner/warm/SRF.1m.json — SHA256 794872ecac9fded722f01ee97754ff91e1fd377639b2e60e4db9632102ec450e
- data/ema-scanner/warm/SUNPHARMA.1m.json — SHA256 c47fcfe21fb461fc62210861676dc278d55493439ee1abbbb6039645f75cde51
- data/ema-scanner/warm/SUPREMEIND.1m.json — SHA256 f63f6422c2c9d8141f74754148efea5026ddf8e5175f4a2ba11a1d3135f80e2b
- data/ema-scanner/warm/SUZLON.1m.json — SHA256 086d0d822ba17c0f30a347ce9e9937b830a8807d9a882fd976f94a191935f62f
- data/ema-scanner/warm/SWIGGY.1m.json — SHA256 24393f3abc103755ca4b769eb7be1f7615a8e2ab89ab94609820440552d2bdbd
- data/ema-scanner/warm/SYRMA.1m.json — SHA256 161dc5fc06ae58de58e27b9d064057d24ce54471a29c856604490041c0082343
- data/ema-scanner/warm/TATACONSUM.1m.json — SHA256 a15a5e7ecd909397f5afa7b95eeea9740686db66603acb91d6bff7f08a8016c0
- data/ema-scanner/warm/TATAELXSI.1m.json — SHA256 bb89d7d523705dbcc3055072540594c7678ceaa9d71d93997aa1d7d0685716d0
- data/ema-scanner/warm/TATAPOWER.1m.json — SHA256 20bce6801c56c8ee700fb206b78933add951b2741389449d93becc8c812b2101
- data/ema-scanner/warm/TATASTEEL.1m.json — SHA256 89f558f19d4478de8369bc54df2a584a85ce6871795f0b99b667e25f9be421ce
- data/ema-scanner/warm/TCS.1m.json — SHA256 71af1efa507b6342583f10d3360374ab4312f6099e295f9c943539a32b4e008a
- data/ema-scanner/warm/TECHM.1m.json — SHA256 6cadc54adf705992be042ab95a56756fea2c834357540c0e4019594ce41f5235
- data/ema-scanner/warm/TIINDIA.1m.json — SHA256 f8dd2ebcfed0b0cd74bfe1a11d1fb22da483e1e011418129b683108df30ef69f
- data/ema-scanner/warm/TITAN.1m.json — SHA256 57b1a7e1e73c8ffc0275e193dc5c8f37bbf0a93721345d9ca683ecff4c864035
- data/ema-scanner/warm/TMPV.1m.json — SHA256 8c7b9a8d3afb255b19157fec174209fe09ffeeb24942c75582befc433fb58722
- data/ema-scanner/warm/TORNTPHARM.1m.json — SHA256 4a997feab7da81b611446cff425f5b0d61f91d467c25e08666163653f1217b7a
- data/ema-scanner/warm/TRENT.1m.json — SHA256 2a9b4743b23e40e3a730b46b6e95cecf81c7e75db6b3fb46e12de6836da378e3
- data/ema-scanner/warm/TVSMOTOR.1m.json — SHA256 00594b1127daa016210010f2f8b77f71ac22539a00e829b648f5343ff7ad9ff0
- data/ema-scanner/warm/UJJIVANSFB.1m.json — SHA256 b0e4194ba76ba742eee8ad77c3bddbda2783beaab114ef75ffcc79756376e883
- data/ema-scanner/warm/ULTRACEMCO.1m.json — SHA256 045b8645a9fa5295bf639e3a4cb0b6bae52b160d5febd2a488c94006d7b1c97f
- data/ema-scanner/warm/UNIONBANK.1m.json — SHA256 82439fe1d963f12b53fd81150d76b88a2b134c97b5e957c9892bb1ea22cd2bf5
- data/ema-scanner/warm/UNITDSPR.1m.json — SHA256 432a24dc6da3d6b258f2c371c079e91b647159811b58bba424bed2cf522a6b20
- data/ema-scanner/warm/UNOMINDA.1m.json — SHA256 ee1ed03ae7cb8068c15864464f4ec95389b897fb98e175d28cf949a85332b3a9
- data/ema-scanner/warm/UPL.1m.json — SHA256 be232a021bf19ca1788260b66cb6d240bcff9db23d623c59ad7f7f63d8eec7ae
- data/ema-scanner/warm/VBL.1m.json — SHA256 b9c9b2f50cfd8182db819c87b6fbc08b50f687cf46520db898be6fba29b3ff85
- data/ema-scanner/warm/VEDL.1m.json — SHA256 ac50d8b23c84b2164fbbe6aff09a6b29ca921af2e43fcea4c78d9aba5cf47c23
- data/ema-scanner/warm/VMM.1m.json — SHA256 42fe67c0b814a3a75c2de9ab844be129c5325d66c198a4d8c8a373839868ec73
- data/ema-scanner/warm/VOLTAS.1m.json — SHA256 84bd432259baa57f945f6ada67f8b8b063d0c79cc07458d7b21bf3fc0eb34e82
- data/ema-scanner/warm/WAAREEENER.1m.json — SHA256 254add45fa89eba747b70fa45469ea71028d073dd56d264bb1682ecfa14a229b
- data/ema-scanner/warm/WIPRO.1m.json — SHA256 b4ae4d49b888c82d36934e50e80ec559e705a9fa521f0ca68d73d3a998c68803
- data/ema-scanner/warm/YESBANK.1m.json — SHA256 96afbb61b96304e5f414210cd385f7c8d472e9048c3837c283a8b3fc05b342f3
- data/ema-scanner/warm/ZYDUSLIFE.1m.json — SHA256 223249cdd5ba11f1318d05b00e0f66f3c816fbe22b2db37e1b023725223e884b
