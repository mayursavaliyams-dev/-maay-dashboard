# રોજનો Stock Backtest Report

સમય: 12/11/2026, 18:34:21 IST | સમયગાળો: 2026-11-05 થી 2026-11-12

સ્થિતિ: **PARTIAL** · હાલના નિયમોથી જૂના dataનો અભ્યાસ · કોઈ trade નથી.

| દિવસ | Stocks | મળેલા 1m candles | અધૂરા minutes | EMA + ST matches | One-side ફેરફાર |
|---|---:|---:|---:|---:|---:|
| 2026-11-05 | 218/218 | 78480 | 0 | 2283 | 372 |
| 2026-11-06 | 218/218 | 78480 | 0 | 2048 | 421 |
| 2026-11-09 | 218/218 | 78480 | 0 | 2408 | 436 |
| 2026-11-11 | 218/218 | 78480 | 0 | 2306 | 555 |
| 2026-11-12 | 0/218 | 0 | 78480 | 0 | 0 |

માપેલો સમય: 09:15–15:15 IST (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી; આખા 15:30 સુધીના sessionનો દાવો નથી.
Stocks = આ અભ્યાસના સમયગાળામાં સંપૂર્ણ ભાવ/volume coverageવાળા / અભ્યાસના સભ્યો. Membership અથવા warm-upની ખામી diagnosticsમાં અલગ છે.

| અભ્યાસ | પછીનો સમય | માપેલા / કુલ | દિશા પ્રમાણે સરેરાશ stock ફેરફાર |
|---|---:|---:|---:|
| EMA9/21 + ST10/2 | 9 મિનિટ | 8749/9045 | +0.008% |
| EMA9/21 + ST10/2 | 18 મિનિટ | 8485/9045 | +0.017% |
| One-side ફેરફાર | 9 મિનિટ | 1695/1784 | +0.011% |
| One-side ફેરફાર | 18 મિનિટ | 1639/1784 | +0.010% |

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
| ADANIPORTS | 11/11/2026, 15:12:05 IST | PUT | 10 |
| BANDHANBNK | 11/11/2026, 15:12:05 IST | PUT | 10 |
| BPCL | 11/11/2026, 15:12:05 IST | PUT | 10 |
| BSE | 11/11/2026, 15:12:05 IST | PUT | 10 |
| COALINDIA | 11/11/2026, 15:12:05 IST | CALL | 10 |
| DATAPATTNS | 11/11/2026, 15:12:05 IST | PUT | 10 |
| DRREDDY | 11/11/2026, 15:12:05 IST | CALL | 10 |
| EICHERMOT | 11/11/2026, 15:12:05 IST | PUT | 10 |
| FEDERALBNK | 11/11/2026, 15:12:05 IST | PUT | 10 |
| GODREJCP | 11/11/2026, 15:12:05 IST | PUT | 10 |
| HAL | 11/11/2026, 15:12:05 IST | PUT | 10 |
| KEI | 11/11/2026, 15:12:05 IST | PUT | 10 |
| LT | 11/11/2026, 15:12:05 IST | PUT | 10 |
| LUPIN | 11/11/2026, 15:12:05 IST | PUT | 10 |
| PNBHOUSING | 11/11/2026, 15:12:05 IST | PUT | 10 |
| POLYCAB | 11/11/2026, 15:12:05 IST | CALL | 10 |
| RELIANCE | 11/11/2026, 15:12:05 IST | PUT | 10 |
| SHREECEM | 11/11/2026, 15:12:05 IST | PUT | 10 |
| SYRMA | 11/11/2026, 15:12:05 IST | PUT | 10 |
| TVSMOTOR | 11/11/2026, 15:12:05 IST | PUT | 10 |

| WAITનું કારણ | નિર્ણયોની સંખ્યા |
|---|---:|
| Fewer than five of six closes move in the direction | 79828 |
| Fewer than four of six candles have directional highs and lows | 74491 |
| Movement efficiency is below 0.65 | 74120 |
| Last three closes are not on the directional side of VWAP | 40839 |
| EMA9/21 alignment and slopes do not confirm the direction | 36388 |
| Pullback exceeds 35% of the seven-candle range | 32236 |
| Six-step net movement is smaller than 0.5 ATR | 28322 |
| MISSING_COMPLETED_CANDLE | 24955 |
| F&O eligibility timestamp is stale or invalid | 5668 |
| Seven completed session candles are required | 3900 |
| NO_CHASE: price has moved more than 4% from the session open | 3473 |
| NO_CHASE: price is more than 2 ATR from EMA9 | 1991 |
| No net directional movement | 1449 |
| Stock is in the current F&O ban list | 688 |

WAITના કારણો overlap થઈ શકે; આ અલગ-અલગ tradesની ગણતરી નથી.
મર્યાદા: downloaded REST candles પાછળથી સુધરેલા હોઈ શકે. મૂળ live alert પહોંચ્યો હતો તેનો આ પુરાવો નથી. Eligibility મળવાના સમય પહેલાં WAIT. હાલના entry/risk gatesની સંપૂર્ણ trade simulation નથી.

Excluded sessions: 2026-11-10 NON_TRADING_DAY; 2026-11-08 SPECIAL_SESSION_EXCLUDED; 2026-11-07 NON_TRADING_DAY
Input diagnostics: {"status":"COMPLETE_INPUTS","membership":[{"day":"2026-11-05","path":"data/fo-eligibility/2026-11-05.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-05T03:23:48.360Z"},{"day":"2026-11-06","path":"data/fo-eligibility/2026-11-06.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-06T04:52:46.065Z"},{"day":"2026-11-09","path":"data/fo-eligibility/2026-11-09.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-09T03:29:16.767Z"},{"day":"2026-11-11","path":"data/fo-eligibility/2026-11-11.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-11T03:14:52.941Z"},{"day":"2026-11-12","path":"data/fo-eligibility/2026-11-12.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-12T03:57:20.377Z"}],"caches":[{"symbol":"360ONE","path":"data/ema-scanner/warm/360ONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABB","path":"data/ema-scanner/warm/ABB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABCAPITAL","path":"data/ema-scanner/warm/ABCAPITAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENSOL","path":"data/ema-scanner/warm/ADANIENSOL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENT","path":"data/ema-scanner/warm/ADANIENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIGREEN","path":"data/ema-scanner/warm/ADANIGREEN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPORTS","path":"data/ema-scanner/warm/ADANIPORTS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPOWER","path":"data/ema-scanner/warm/ADANIPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ALKEM","path":"data/ema-scanner/warm/ALKEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBER","path":"data/ema-scanner/warm/AMBER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBUJACEM","path":"data/ema-scanner/warm/AMBUJACEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANANDRATHI","path":"data/ema-scanner/warm/ANANDRATHI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANGELONE","path":"data/ema-scanner/warm/ANGELONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APLAPOLLO","path":"data/ema-scanner/warm/APLAPOLLO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APOLLOHOSP","path":"data/ema-scanner/warm/APOLLOHOSP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASHOKLEY","path":"data/ema-scanner/warm/ASHOKLEY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASIANPAINT","path":"data/ema-scanner/warm/ASIANPAINT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASTRAL","path":"data/ema-scanner/warm/ASTRAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ATHERENERG","path":"data/ema-scanner/warm/ATHERENERG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUBANK","path":"data/ema-scanner/warm/AUBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUROPHARMA","path":"data/ema-scanner/warm/AUROPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AXISBANK","path":"data/ema-scanner/warm/AXISBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJ-AUTO","path":"data/ema-scanner/warm/BAJAJ-AUTO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJFINSV","path":"data/ema-scanner/warm/BAJAJFINSV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJFINANCE","path":"data/ema-scanner/warm/BAJFINANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANDHANBNK","path":"data/ema-scanner/warm/BANDHANBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKBARODA","path":"data/ema-scanner/warm/BANKBARODA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKINDIA","path":"data/ema-scanner/warm/BANKINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BDL","path":"data/ema-scanner/warm/BDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BEL","path":"data/ema-scanner/warm/BEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARATFORG","path":"data/ema-scanner/warm/BHARATFORG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARTIARTL","path":"data/ema-scanner/warm/BHARTIARTL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHEL","path":"data/ema-scanner/warm/BHEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BIOCON","path":"data/ema-scanner/warm/BIOCON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BLUESTARCO","path":"data/ema-scanner/warm/BLUESTARCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BOSCHLTD","path":"data/ema-scanner/warm/BOSCHLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BPCL","path":"data/ema-scanner/warm/BPCL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BRITANNIA","path":"data/ema-scanner/warm/BRITANNIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BSE","path":"data/ema-scanner/warm/BSE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CAMS","path":"data/ema-scanner/warm/CAMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CANBK","path":"data/ema-scanner/warm/CANBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CDSL","path":"data/ema-scanner/warm/CDSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CGPOWER","path":"data/ema-scanner/warm/CGPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CHOLAFIN","path":"data/ema-scanner/warm/CHOLAFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CIPLA","path":"data/ema-scanner/warm/CIPLA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COALINDIA","path":"data/ema-scanner/warm/COALINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COCHINSHIP","path":"data/ema-scanner/warm/COCHINSHIP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COFORGE","path":"data/ema-scanner/warm/COFORGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COLPAL","path":"data/ema-scanner/warm/COLPAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CONCOR","path":"data/ema-scanner/warm/CONCOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COROMANDEL","path":"data/ema-scanner/warm/COROMANDEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CROMPTON","path":"data/ema-scanner/warm/CROMPTON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUB","path":"data/ema-scanner/warm/CUB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUMMINSIND","path":"data/ema-scanner/warm/CUMMINSIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DABUR","path":"data/ema-scanner/warm/DABUR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DATAPATTNS","path":"data/ema-scanner/warm/DATAPATTNS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DELHIVERY","path":"data/ema-scanner/warm/DELHIVERY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIVISLAB","path":"data/ema-scanner/warm/DIVISLAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIXON","path":"data/ema-scanner/warm/DIXON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DLF","path":"data/ema-scanner/warm/DLF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DMART","path":"data/ema-scanner/warm/DMART.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DRREDDY","path":"data/ema-scanner/warm/DRREDDY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"EICHERMOT","path":"data/ema-scanner/warm/EICHERMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ENRIN","path":"data/ema-scanner/warm/ENRIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ETERNAL","path":"data/ema-scanner/warm/ETERNAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FEDERALBNK","path":"data/ema-scanner/warm/FEDERALBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORCEMOT","path":"data/ema-scanner/warm/FORCEMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORTIS","path":"data/ema-scanner/warm/FORTIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GAIL","path":"data/ema-scanner/warm/GAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GLENMARK","path":"data/ema-scanner/warm/GLENMARK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GMRAIRPORT","path":"data/ema-scanner/warm/GMRAIRPORT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODFRYPHLP","path":"data/ema-scanner/warm/GODFRYPHLP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJCP","path":"data/ema-scanner/warm/GODREJCP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJPROP","path":"data/ema-scanner/warm/GODREJPROP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GRASIM","path":"data/ema-scanner/warm/GRASIM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GVT&D","path":"data/ema-scanner/warm/GVT_D.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAL","path":"data/ema-scanner/warm/HAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAVELLS","path":"data/ema-scanner/warm/HAVELLS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HCLTECH","path":"data/ema-scanner/warm/HCLTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCAMC","path":"data/ema-scanner/warm/HDFCAMC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCBANK","path":"data/ema-scanner/warm/HDFCBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCLIFE","path":"data/ema-scanner/warm/HDFCLIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HEROMOTOCO","path":"data/ema-scanner/warm/HEROMOTOCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDALCO","path":"data/ema-scanner/warm/HINDALCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDPETRO","path":"data/ema-scanner/warm/HINDPETRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDUNILVR","path":"data/ema-scanner/warm/HINDUNILVR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDZINC","path":"data/ema-scanner/warm/HINDZINC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HYUNDAI","path":"data/ema-scanner/warm/HYUNDAI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIBANK","path":"data/ema-scanner/warm/ICICIBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIGI","path":"data/ema-scanner/warm/ICICIGI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICILIFE","path":"data/ema-scanner/warm/ICICILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDEA","path":"data/ema-scanner/warm/IDEA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDFCFIRSTB","path":"data/ema-scanner/warm/IDFCFIRSTB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IEX","path":"data/ema-scanner/warm/IEX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDHOTEL","path":"data/ema-scanner/warm/INDHOTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIANB","path":"data/ema-scanner/warm/INDIANB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIGO","path":"data/ema-scanner/warm/INDIGO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSINDBK","path":"data/ema-scanner/warm/INDUSINDBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSTOWER","path":"data/ema-scanner/warm/INDUSTOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INFY","path":"data/ema-scanner/warm/INFY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INOXWIND","path":"data/ema-scanner/warm/INOXWIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IOC","path":"data/ema-scanner/warm/IOC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IREDA","path":"data/ema-scanner/warm/IREDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IRFC","path":"data/ema-scanner/warm/IRFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ITC","path":"data/ema-scanner/warm/ITC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JINDALSTEL","path":"data/ema-scanner/warm/JINDALSTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JIOFIN","path":"data/ema-scanner/warm/JIOFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWENERGY","path":"data/ema-scanner/warm/JSWENERGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWSTEEL","path":"data/ema-scanner/warm/JSWSTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JUBLFOOD","path":"data/ema-scanner/warm/JUBLFOOD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KALYANKJIL","path":"data/ema-scanner/warm/KALYANKJIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KARURVYSYA","path":"data/ema-scanner/warm/KARURVYSYA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KAYNES","path":"data/ema-scanner/warm/KAYNES.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KEI","path":"data/ema-scanner/warm/KEI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KFINTECH","path":"data/ema-scanner/warm/KFINTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KOTAKBANK","path":"data/ema-scanner/warm/KOTAKBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KPITTECH","path":"data/ema-scanner/warm/KPITTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LAURUSLABS","path":"data/ema-scanner/warm/LAURUSLABS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICHSGFIN","path":"data/ema-scanner/warm/LICHSGFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICI","path":"data/ema-scanner/warm/LICI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LODHA","path":"data/ema-scanner/warm/LODHA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LT","path":"data/ema-scanner/warm/LT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTF","path":"data/ema-scanner/warm/LTF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTM","path":"data/ema-scanner/warm/LTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LUPIN","path":"data/ema-scanner/warm/LUPIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"M&M","path":"data/ema-scanner/warm/M_M.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAHABANK","path":"data/ema-scanner/warm/MAHABANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANAPPURAM","path":"data/ema-scanner/warm/MANAPPURAM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANKIND","path":"data/ema-scanner/warm/MANKIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARICO","path":"data/ema-scanner/warm/MARICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARUTI","path":"data/ema-scanner/warm/MARUTI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAXHEALTH","path":"data/ema-scanner/warm/MAXHEALTH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAZDOCK","path":"data/ema-scanner/warm/MAZDOCK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MCX","path":"data/ema-scanner/warm/MCX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MFSL","path":"data/ema-scanner/warm/MFSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTHERSON","path":"data/ema-scanner/warm/MOTHERSON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTILALOFS","path":"data/ema-scanner/warm/MOTILALOFS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MPHASIS","path":"data/ema-scanner/warm/MPHASIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MUTHOOTFIN","path":"data/ema-scanner/warm/MUTHOOTFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAM-INDIA","path":"data/ema-scanner/warm/NAM-INDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NATIONALUM","path":"data/ema-scanner/warm/NATIONALUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAUKRI","path":"data/ema-scanner/warm/NAUKRI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAVINFLUOR","path":"data/ema-scanner/warm/NAVINFLUOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NBCC","path":"data/ema-scanner/warm/NBCC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NESTLEIND","path":"data/ema-scanner/warm/NESTLEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NHPC","path":"data/ema-scanner/warm/NHPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NMDC","path":"data/ema-scanner/warm/NMDC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NTPC","path":"data/ema-scanner/warm/NTPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NYKAA","path":"data/ema-scanner/warm/NYKAA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OBEROIRLTY","path":"data/ema-scanner/warm/OBEROIRLTY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OFSS","path":"data/ema-scanner/warm/OFSS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OIL","path":"data/ema-scanner/warm/OIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ONGC","path":"data/ema-scanner/warm/ONGC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAGEIND","path":"data/ema-scanner/warm/PAGEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PATANJALI","path":"data/ema-scanner/warm/PATANJALI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAYTM","path":"data/ema-scanner/warm/PAYTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PERSISTENT","path":"data/ema-scanner/warm/PERSISTENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PETRONET","path":"data/ema-scanner/warm/PETRONET.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PFC","path":"data/ema-scanner/warm/PFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PGEL","path":"data/ema-scanner/warm/PGEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PHOENIXLTD","path":"data/ema-scanner/warm/PHOENIXLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIDILITIND","path":"data/ema-scanner/warm/PIDILITIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIIND","path":"data/ema-scanner/warm/PIIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNB","path":"data/ema-scanner/warm/PNB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNBHOUSING","path":"data/ema-scanner/warm/PNBHOUSING.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLICYBZR","path":"data/ema-scanner/warm/POLICYBZR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLYCAB","path":"data/ema-scanner/warm/POLYCAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERGRID","path":"data/ema-scanner/warm/POWERGRID.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERINDIA","path":"data/ema-scanner/warm/POWERINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PREMIERENE","path":"data/ema-scanner/warm/PREMIERENE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PRESTIGE","path":"data/ema-scanner/warm/PRESTIGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RADICO","path":"data/ema-scanner/warm/RADICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RBLBANK","path":"data/ema-scanner/warm/RBLBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RECLTD","path":"data/ema-scanner/warm/RECLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RELIANCE","path":"data/ema-scanner/warm/RELIANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RVNL","path":"data/ema-scanner/warm/RVNL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAGILITY","path":"data/ema-scanner/warm/SAGILITY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAIL","path":"data/ema-scanner/warm/SAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBICARD","path":"data/ema-scanner/warm/SBICARD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBILIFE","path":"data/ema-scanner/warm/SBILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBIN","path":"data/ema-scanner/warm/SBIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHREECEM","path":"data/ema-scanner/warm/SHREECEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHRIRAMFIN","path":"data/ema-scanner/warm/SHRIRAMFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SIEMENS","path":"data/ema-scanner/warm/SIEMENS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SOLARINDS","path":"data/ema-scanner/warm/SOLARINDS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SONACOMS","path":"data/ema-scanner/warm/SONACOMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SRF","path":"data/ema-scanner/warm/SRF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUNPHARMA","path":"data/ema-scanner/warm/SUNPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUPREMEIND","path":"data/ema-scanner/warm/SUPREMEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUZLON","path":"data/ema-scanner/warm/SUZLON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SWIGGY","path":"data/ema-scanner/warm/SWIGGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SYRMA","path":"data/ema-scanner/warm/SYRMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATACONSUM","path":"data/ema-scanner/warm/TATACONSUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAELXSI","path":"data/ema-scanner/warm/TATAELXSI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAPOWER","path":"data/ema-scanner/warm/TATAPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATASTEEL","path":"data/ema-scanner/warm/TATASTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TCS","path":"data/ema-scanner/warm/TCS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TECHM","path":"data/ema-scanner/warm/TECHM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TIINDIA","path":"data/ema-scanner/warm/TIINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TITAN","path":"data/ema-scanner/warm/TITAN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TMPV","path":"data/ema-scanner/warm/TMPV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TORNTPHARM","path":"data/ema-scanner/warm/TORNTPHARM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TRENT","path":"data/ema-scanner/warm/TRENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TVSMOTOR","path":"data/ema-scanner/warm/TVSMOTOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UJJIVANSFB","path":"data/ema-scanner/warm/UJJIVANSFB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ULTRACEMCO","path":"data/ema-scanner/warm/ULTRACEMCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNIONBANK","path":"data/ema-scanner/warm/UNIONBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNITDSPR","path":"data/ema-scanner/warm/UNITDSPR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNOMINDA","path":"data/ema-scanner/warm/UNOMINDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UPL","path":"data/ema-scanner/warm/UPL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VBL","path":"data/ema-scanner/warm/VBL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VEDL","path":"data/ema-scanner/warm/VEDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VMM","path":"data/ema-scanner/warm/VMM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VOLTAS","path":"data/ema-scanner/warm/VOLTAS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WAAREEENER","path":"data/ema-scanner/warm/WAAREEENER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WIPRO","path":"data/ema-scanner/warm/WIPRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"YESBANK","path":"data/ema-scanner/warm/YESBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ZYDUSLIFE","path":"data/ema-scanner/warm/ZYDUSLIFE.1m.json","status":"VALID","rows":3655,"errors":[]}],"warnings":["Historical caches do not prove live availability; coverage and signal validation belong to replay.","OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification."]}

Bot health checks: 5; બધા સફળ: હા. Source hash અને runtime boot અલગ પુરાવા છે.
Evidence ID: e6e51ce32fb2a37379580e33514a6afc6f2653ce27b949fa1aa612a2ee6d7817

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
- data/fo-eligibility/2026-11-05.json — SHA256 59f085166ad9340072b5513b004fa355fc63c24bcd9ba6ff9258899814c06db3
- data/fo-eligibility/2026-11-06.json — SHA256 c778864da2d978eb2a1839a072014d068eb3803dfceef2416c8029a518c4d535
- data/fo-eligibility/2026-11-09.json — SHA256 8f731ec80b7b21f9877ddc5bf06ba5da068ce882f72efab82d96b97268a48548
- data/fo-eligibility/2026-11-11.json — SHA256 412b8ddc57c82935aa7c59c5bf17fc417959f29acb998ff4be2bf84472208651
- data/fo-eligibility/2026-11-12.json — SHA256 1a1dfb92d40d8058fa93c60ea0b6b908ce6860766dceb1970442fcef86ba8313
- data/ema-scanner/warm/360ONE.1m.json — SHA256 755b642f2b9768550fd9a71bc2834e834afb02acb8b5b1dffae36207d08ad5ea
- data/ema-scanner/warm/ABB.1m.json — SHA256 67cfcfd0aabcd195cbbd3083251352008eb11b9d1d1e0f93e8394ab83d98f3cc
- data/ema-scanner/warm/ABCAPITAL.1m.json — SHA256 e1cd9fd194822c87b687450aa2e2fbd71a44190c0ef3a95e632bbdd9cd02f926
- data/ema-scanner/warm/ADANIENSOL.1m.json — SHA256 926b7fb9b01950f700b344be6d965d3f88ea03be76154ad2135dac5b9ff7a20f
- data/ema-scanner/warm/ADANIENT.1m.json — SHA256 e3ff15b854eaf5aa59bc493be71ca9364a79446ba9f8b113a8486c1f78cf6824
- data/ema-scanner/warm/ADANIGREEN.1m.json — SHA256 6c93cd45f1bad34f791318ab0ff01f1578b5515490a02ddd40287bdac8ecf7a2
- data/ema-scanner/warm/ADANIPORTS.1m.json — SHA256 7c45d229b31374bd5dcf0c93311b3731731170ab27d3f2841b86a58356ee31d2
- data/ema-scanner/warm/ADANIPOWER.1m.json — SHA256 90ba2e13ea7ad8ee5d48bf62e000c11c21fd197d91cc90022e9360337effd070
- data/ema-scanner/warm/ALKEM.1m.json — SHA256 49e2d4133f239b4be342d21a1657426f6bca8fe6f1da821a6811058191ad54b8
- data/ema-scanner/warm/AMBER.1m.json — SHA256 445e90f2703395b2aed09477172d68165d3a2b8655487f33e1b3a20fdae5c5a1
- data/ema-scanner/warm/AMBUJACEM.1m.json — SHA256 31542cfff9e067e44aa2ae4aebbec073cf76f3a61ba50453c49f5274ce38e5b1
- data/ema-scanner/warm/ANANDRATHI.1m.json — SHA256 755fb421c603a976864fcccd7e0590e8dac3aa32e49dce683e89200d996a2999
- data/ema-scanner/warm/ANGELONE.1m.json — SHA256 65705c0d1eea17f0274aa769fe10247a229cb42debc1740fcca1c0cefe35d10f
- data/ema-scanner/warm/APLAPOLLO.1m.json — SHA256 5af490b58b14b90f5e66713a509359f24d080433088c065de3065178881ca426
- data/ema-scanner/warm/APOLLOHOSP.1m.json — SHA256 0fe5d79af89041a690d65203b93b94d802024a985c654d753f2cf3f47a2a3865
- data/ema-scanner/warm/ASHOKLEY.1m.json — SHA256 91bdc1d73a12038b62ad8450de34183830095424e8b198569c4199a4f6791367
- data/ema-scanner/warm/ASIANPAINT.1m.json — SHA256 67d1673d1ea91b70792349deece3575ddd692da37364e89bcdddcff80a6aa119
- data/ema-scanner/warm/ASTRAL.1m.json — SHA256 1bb52a326d9a2a3c5a1ab29f4099631058902b4689d01a23d30fa3a9bccd50a5
- data/ema-scanner/warm/ATHERENERG.1m.json — SHA256 5cd7d481b5c4e94022c56418a3409ccbc83ccf2b6316c8fc4be8389d2089bcfe
- data/ema-scanner/warm/AUBANK.1m.json — SHA256 01bd57fd8df4d8d8f64a6ea131cde1c7e56dbfc18076763c2ad0b99ed1f462a3
- data/ema-scanner/warm/AUROPHARMA.1m.json — SHA256 de8941321225bac1da24add4efbfd3670f6e4b7e2407a70e74bd18b21f968bb6
- data/ema-scanner/warm/AXISBANK.1m.json — SHA256 24ad8f750e5eebb25651fde4b07c3597d0e821c6df3bb86b32e7bb1d6b3fce48
- data/ema-scanner/warm/BAJAJ-AUTO.1m.json — SHA256 a01505faafd1bd170b1ee913a1d8ec476911c1999ee89eac7aaddc72c929c5f3
- data/ema-scanner/warm/BAJAJFINSV.1m.json — SHA256 73352ed37fe09266df62f53a1c70e1cbaf693a1384b9ede3e89b902d6c5f7bdb
- data/ema-scanner/warm/BAJFINANCE.1m.json — SHA256 ceb5feaedf5055ea945ba079b579ad38cf5c0a877333898471a9e6ad1915b4da
- data/ema-scanner/warm/BANDHANBNK.1m.json — SHA256 a2fb53e68369ece834260851e03b1546f013470286e3538f0afd04ac88050eb4
- data/ema-scanner/warm/BANKBARODA.1m.json — SHA256 ef265b1206ce82845effd8cbf7d90ede40e2df7a3fa64e9f157b74a77b1f2d56
- data/ema-scanner/warm/BANKINDIA.1m.json — SHA256 02ba9ac86781d307fe60e4cf954aee332c9fb30eae72d2f77cc3f2d1250bc482
- data/ema-scanner/warm/BDL.1m.json — SHA256 15fb0d1551c355810e374786fc5d78d10b4e173f58b079572083de661ae9c1e1
- data/ema-scanner/warm/BEL.1m.json — SHA256 789372e637c29ba0a53ca5ab4ef3864191c4ccae8465a9d8e2f809dab43f22ce
- data/ema-scanner/warm/BHARATFORG.1m.json — SHA256 325270ee3cea23ccee9e4ad1197a6c2a9f465cf62615cbdcdaaa87a14238cd21
- data/ema-scanner/warm/BHARTIARTL.1m.json — SHA256 ee8f68750df7940d63237fd4f6d3e05dcb470dbfa6c56cbb171a2864a2e5be4a
- data/ema-scanner/warm/BHEL.1m.json — SHA256 567a30c7afbbddeea6058aeaf8bbf59d0fcc0fe3f620517cb9b49681c177b182
- data/ema-scanner/warm/BIOCON.1m.json — SHA256 754a6c1640c911295b6a1f24a5c6ccd60a85bd15b5d20bdb021f4376b8669d55
- data/ema-scanner/warm/BLUESTARCO.1m.json — SHA256 2c560cc98e456746143c26808e0bf2d4fb0dbc7116d28bf48661bc17efcbb625
- data/ema-scanner/warm/BOSCHLTD.1m.json — SHA256 58dd70b25b7754cdae9bb96d39e29acbf788818431c7e0c1d4b9c57de6398869
- data/ema-scanner/warm/BPCL.1m.json — SHA256 97db94a4044313f82be01c397703ad82499254f444ac46f38fa00b798185e937
- data/ema-scanner/warm/BRITANNIA.1m.json — SHA256 2c1f8e4ffd217de89842af6a24c21c2a0854067c060d2277a75faf22d1910758
- data/ema-scanner/warm/BSE.1m.json — SHA256 b7ebc75081c22b13f966a1991224a9d7a2bad4b8ca845b4eaafd69cd1469e6c9
- data/ema-scanner/warm/CAMS.1m.json — SHA256 8b1a0f2a573c3f23daf7012b96a58899167a461ae8663404137a6c2babe642b9
- data/ema-scanner/warm/CANBK.1m.json — SHA256 94c9e55910201d72f7ac3ae0634e6eb8ba5700665dcadc40c6338e619ad7ed50
- data/ema-scanner/warm/CDSL.1m.json — SHA256 0d572a31bf43450c1c3aa294c8745b34bdb500739f8ddccc525688a86f9b0382
- data/ema-scanner/warm/CGPOWER.1m.json — SHA256 d6bee6d4219158fc478a4414024fd3badd8665ad0b4bb32d54e6528ab0fc0f66
- data/ema-scanner/warm/CHOLAFIN.1m.json — SHA256 bf1b5a96da24b83872c20d457625298bebdcbf27a30b43fca64b0c4afc9489f5
- data/ema-scanner/warm/CIPLA.1m.json — SHA256 53d11ea568252d79b98127f99443806cad2ec9e1a1ef947b014ec231235e74d2
- data/ema-scanner/warm/COALINDIA.1m.json — SHA256 db016da9f33f2222e84381a0eaaf4496a76b43aef63a6c7dfa83fe9bf42a8fa8
- data/ema-scanner/warm/COCHINSHIP.1m.json — SHA256 ba72081e6c1ff22facef4bf2abc6eda2bedb61d33db2c9d44295b31080026211
- data/ema-scanner/warm/COFORGE.1m.json — SHA256 a3c04069665b8ba2f999bf1f5757b313cbf4dc1d63559d5c3f25260763a6bf98
- data/ema-scanner/warm/COLPAL.1m.json — SHA256 9b2f0ee48ae53d95d29a18c3e0ec894f83dfbd4287003d7fbda6167925b3e912
- data/ema-scanner/warm/CONCOR.1m.json — SHA256 09b74b7ec3abbabfa781623ac8a66da63649b04cb599e03b6e1a2741fe15b7ce
- data/ema-scanner/warm/COROMANDEL.1m.json — SHA256 4b92c270b1562c3317e0ec0aaae6a25ba98ec7465428d68e9ae836aac20dde22
- data/ema-scanner/warm/CROMPTON.1m.json — SHA256 9eb95ceee8d2c0b03f58a93721bd7413fa94181c85833e93c978944fc697f9f9
- data/ema-scanner/warm/CUB.1m.json — SHA256 3931b127dbf2847f5c30f0bad10df9e41b14d4f310896753ad32ed7baad58b8d
- data/ema-scanner/warm/CUMMINSIND.1m.json — SHA256 0f0a184c57fa7892433f58cbcef20882718741651150110fe0f6e7786a5ba3cd
- data/ema-scanner/warm/DABUR.1m.json — SHA256 268a55ecf6145c1e401d50ea9fd7d807a7a80b511507ed3b2e580499173d5fea
- data/ema-scanner/warm/DATAPATTNS.1m.json — SHA256 2828db1880a2cd89bb99e69850f955b902f9fd74f05eaf601b1f7b1003a54935
- data/ema-scanner/warm/DELHIVERY.1m.json — SHA256 98a4702e1675e42206ee15ee574e0e5a7b5a2cd0f1fd563385480e39cc543e17
- data/ema-scanner/warm/DIVISLAB.1m.json — SHA256 9489459858103a483484adf783b2ed4ce2636b4d88705c4717da613a4ffc145b
- data/ema-scanner/warm/DIXON.1m.json — SHA256 828d0c8a1d56f1af58479cb441b9963e38ce8fecfce3c981778d66b0217f1f0c
- data/ema-scanner/warm/DLF.1m.json — SHA256 24635a7a26168da906fba74848e026489df2d244be7d80bffb8faf825ff9c32d
- data/ema-scanner/warm/DMART.1m.json — SHA256 a93946f2aae87a1a5b9dbb3edfafe890982ab011819de972f42cdf5b9889047c
- data/ema-scanner/warm/DRREDDY.1m.json — SHA256 70dc415f98b02786b08d8337fc1a40df5ebf0f1aa64afe591d079a26e532afa4
- data/ema-scanner/warm/EICHERMOT.1m.json — SHA256 5e55a9f57d813c2e942f59d71c38cb2e4d71124be203b8c4300f7a7abf602525
- data/ema-scanner/warm/ENRIN.1m.json — SHA256 46c801552c96f3fa848eb6db1d2c5bb499e51856920bf672d6ff64a9123ba2ee
- data/ema-scanner/warm/ETERNAL.1m.json — SHA256 f5ab2c351ae062c871efab462e4b3ea28001b4708e363cee0a40cdb0f97bc845
- data/ema-scanner/warm/FEDERALBNK.1m.json — SHA256 cd13e4c5794f41bf4518475c5595fbbf4e913fb8835d837b70012cc81667e781
- data/ema-scanner/warm/FORCEMOT.1m.json — SHA256 63e15bde7e2ec4d46bc56112610e9713c129c1ee8fb1ae8217b2f2205f8e1a08
- data/ema-scanner/warm/FORTIS.1m.json — SHA256 bdbb52b8597bf48a21bee5ddcaca0e97a98482f4c0709ed8c42200e3c45e23af
- data/ema-scanner/warm/GAIL.1m.json — SHA256 41cf12ac1368d804db70d24b11458ebe5f28f5c7fcbd0f35bcd77e95361b1cf1
- data/ema-scanner/warm/GLENMARK.1m.json — SHA256 161ebf398e469281e25e5a8a992c1044818fb338e816e30addb0902fc9a8c757
- data/ema-scanner/warm/GMRAIRPORT.1m.json — SHA256 f7557be240ad7b261bde142a8fa2ba94d6e53a5304c78f05358afca7b97ad813
- data/ema-scanner/warm/GODFRYPHLP.1m.json — SHA256 d4e12f1e58de409435ab410caee13921d11bb3439090d49d4fa001ca331e1e20
- data/ema-scanner/warm/GODREJCP.1m.json — SHA256 94b6b3877ae6fedb50d1a408e02e7f1c73777fe769fa860ce1a84db11f2f809f
- data/ema-scanner/warm/GODREJPROP.1m.json — SHA256 17661fb637778abfc1b3cce1454eff2d06ef28a418bf4a42992c2e15096e47cb
- data/ema-scanner/warm/GRASIM.1m.json — SHA256 aa5c69f21ea7d1cc91710abe9a2b1321185b6e13491de11552da77f85131b573
- data/ema-scanner/warm/GVT_D.1m.json — SHA256 cd54e6f8404d1aba8704200f3a367fbe16d25e6aaa39a7750d938c1a1612aca5
- data/ema-scanner/warm/HAL.1m.json — SHA256 1a4e480f066b47ae648e72f8989e0ce3168819aec5dc229e3e18592d48522a5d
- data/ema-scanner/warm/HAVELLS.1m.json — SHA256 61b2bce334c6eef7a5bde6f0f026993c9f7c20d9ede88b68f216f03d0815bd54
- data/ema-scanner/warm/HCLTECH.1m.json — SHA256 654cbbe6ade5cdcbf95c3484ec5bf803ea147812b046d7bc27bebe53cddf2715
- data/ema-scanner/warm/HDFCAMC.1m.json — SHA256 9cf9e91ff79011540629a85e69aa5c5c57bbb01fba05e327bb4f360915a0fe93
- data/ema-scanner/warm/HDFCBANK.1m.json — SHA256 7cd81a5e14e565d371b4b3b679b23c5fc951c27d868a5a808991cf58024872d1
- data/ema-scanner/warm/HDFCLIFE.1m.json — SHA256 cf31d3a6d57785ae440576c6fc522d20ddfdf6f8c93ab7e4d80c26bfe58e56a9
- data/ema-scanner/warm/HEROMOTOCO.1m.json — SHA256 74babaae8e327cee6a062b2b5d4c20846840db00e9f862059ea61ce9535b6fa4
- data/ema-scanner/warm/HINDALCO.1m.json — SHA256 6130e0b8109e646262c5dfedbf3f8396030587e01ad9509479cf594e6fcd82da
- data/ema-scanner/warm/HINDPETRO.1m.json — SHA256 4352e761e02cdea9e30d3a1806684ef120e3afa558cb1709114d5a9778e16ce7
- data/ema-scanner/warm/HINDUNILVR.1m.json — SHA256 60b52764c07df5154bdbac7bcb4e85a84b3137fc8c4429c5469913829aa2ba25
- data/ema-scanner/warm/HINDZINC.1m.json — SHA256 9da7302bffb0c83589b5e791b8d60e0cd2bd3209304b848bef92d6834a1336d5
- data/ema-scanner/warm/HYUNDAI.1m.json — SHA256 3d8834a6ca6d7b34bc80792d0d9ba30258316921060dddea920c50c721f0c7ba
- data/ema-scanner/warm/ICICIBANK.1m.json — SHA256 76390742d607a6036c6c7e98ea460031691738f6820da21e16f185f5358de0b4
- data/ema-scanner/warm/ICICIGI.1m.json — SHA256 bd6fd543d602c9fe43fdbd136292c47524cafe25ea633ff6a8ee16ed5e167f2a
- data/ema-scanner/warm/ICICILIFE.1m.json — SHA256 9ab836fd2e4a2f7de6c92db0ef3462afe8fab46b8b25f38b049067eadfbcb3f7
- data/ema-scanner/warm/IDEA.1m.json — SHA256 a787d51fb4ca7e5954a0e41ba1fd879c6b2ab8024f8776727e5427510388eafb
- data/ema-scanner/warm/IDFCFIRSTB.1m.json — SHA256 6f42e5078350b712ad5dc59df19cf25bd9f255ae5771245b4c006abe1c4593c5
- data/ema-scanner/warm/IEX.1m.json — SHA256 422cd450b9566409b329f64f4eac1810f119518c0ff19f63536046d366ab8d7f
- data/ema-scanner/warm/INDHOTEL.1m.json — SHA256 b17613d20c13e88f078176c6c37bb6fe9dd921022700d0a4edad69ae85a106ca
- data/ema-scanner/warm/INDIANB.1m.json — SHA256 66061108e8a0b0b1f372f45bdbfb0b7b3e8ef580ca6935cbd082277657be584f
- data/ema-scanner/warm/INDIGO.1m.json — SHA256 603493b428e1d493a90d2321c44b6ea954d338ed0dcdb962f50d9e74c6dfb30b
- data/ema-scanner/warm/INDUSINDBK.1m.json — SHA256 ec39a9f59b06d6f8ee852b8c9a6837f7d437a277e76bbb4a868a21a1c8aeffad
- data/ema-scanner/warm/INDUSTOWER.1m.json — SHA256 faca8f7c9a0f9479c4572c46de2a2ca99155a96af038e3d9b224cd74538cd3e6
- data/ema-scanner/warm/INFY.1m.json — SHA256 982e63e0b9431c26208869a0c94062af6145c37d821fee7eca2e6108aa76693c
- data/ema-scanner/warm/INOXWIND.1m.json — SHA256 fac042b42692a4a16d616866667795db0bcfe39f33b8ebd76fa36043aef05321
- data/ema-scanner/warm/IOC.1m.json — SHA256 70fdfddb0a5cde4b6756f2ae8c5b9a5804a0f0c2cc9be3592a29050a2993e792
- data/ema-scanner/warm/IREDA.1m.json — SHA256 61464e937a97df6ff588b3915c8668efc78852ed8d3fdbfcb00970074489f5f5
- data/ema-scanner/warm/IRFC.1m.json — SHA256 59f127293b7ce495ce885e49ad9306ba6bc3afa20512bdfca0567299ae879be0
- data/ema-scanner/warm/ITC.1m.json — SHA256 56b82a6456dece97f2ef4aae59bb29040167b453be43d0504b37408ef7dc38f6
- data/ema-scanner/warm/JINDALSTEL.1m.json — SHA256 3331ca9be7b42b061b1e24a14a34451e8d8494ec4984e8247882f2c15b0f034f
- data/ema-scanner/warm/JIOFIN.1m.json — SHA256 e688b0668ad9afe7aed7e88f7259097c2fda0cb28317d230f4d0f5f3e77273dc
- data/ema-scanner/warm/JSWENERGY.1m.json — SHA256 2a867a2b9500aa5a9d8beffee0ca12a2bed57375a702ac75ed9f19517acaaed3
- data/ema-scanner/warm/JSWSTEEL.1m.json — SHA256 3b5f15ed3d8ab1a3a7dcc83a3c42a4613d12c4b4f467ca1223c0568b388d9ea8
- data/ema-scanner/warm/JUBLFOOD.1m.json — SHA256 b5ac98a00b286d460fd4fa9d6b513d5ae0706b7e2f5cb9afdf353e8ed39db16e
- data/ema-scanner/warm/KALYANKJIL.1m.json — SHA256 d4db6b29b638f466b32476c0312a9edcfb240fbe7f7ad044e2039c80d0a197de
- data/ema-scanner/warm/KARURVYSYA.1m.json — SHA256 834c093b4226d8e18431af3144130d9ec033728ffd8486503abf941838d75487
- data/ema-scanner/warm/KAYNES.1m.json — SHA256 4a2bdade864ee77185cf64a4da70a4d25e33748e99f55216ca5db1c8649d26ab
- data/ema-scanner/warm/KEI.1m.json — SHA256 9bebe637a973efe061ed83a7074b41d67a579ea5a4c68b8145ef0bef5fc70828
- data/ema-scanner/warm/KFINTECH.1m.json — SHA256 51a3a7b5d9f6b4399fbe6399a9aa54b4f19ffec55207edb12c7b42fc54d5303b
- data/ema-scanner/warm/KOTAKBANK.1m.json — SHA256 2e51c1e3c7e3f3de465336e348912366cb8b15ed5fe6e98446e190f19b063f05
- data/ema-scanner/warm/KPITTECH.1m.json — SHA256 b0f3de84db383e15612646aaf3cbf230f76fac2f387feb3676646bf3277a7bbc
- data/ema-scanner/warm/LAURUSLABS.1m.json — SHA256 b8d10ab8e5706c136387ef5b2a093f686d8f7065842e23e1039e6fac8806838d
- data/ema-scanner/warm/LICHSGFIN.1m.json — SHA256 a13fcd9ef1a2b3ec4fab1a4be054738669cb1b7827dc2d2c39e99bf48dfb9932
- data/ema-scanner/warm/LICI.1m.json — SHA256 1e07c3bf4976ba60e9d480e71d1cbf5f481a78b5349601e567cd5013241c1288
- data/ema-scanner/warm/LODHA.1m.json — SHA256 dbcb21adeafbe120378d3c4e6cce662d1decb9f3b5952bb23ea4253406986e84
- data/ema-scanner/warm/LT.1m.json — SHA256 1fc06b5f0feb6a5dda6fba31f6c5d73c0bfdea2f260c15c6817cb4501bd21861
- data/ema-scanner/warm/LTF.1m.json — SHA256 4a23115b9d75037aaf544278fa38b260ab4c23bbaebfc6233c1d02cdbbb3ee6c
- data/ema-scanner/warm/LTM.1m.json — SHA256 dcd23cc22636c983ff91a2de2fd359a6f825d1e03953d07bef4ec480e693b324
- data/ema-scanner/warm/LUPIN.1m.json — SHA256 74db3e7d9d8814151d74adda5466153a72312dcf75ef60e7a1360e460941615a
- data/ema-scanner/warm/M_M.1m.json — SHA256 52296bacac8c6b7ce153d72d2cd392fb162dd1eb2e421e6556c5583ad08700ed
- data/ema-scanner/warm/MAHABANK.1m.json — SHA256 ce05d0e503fe6ac372d4791ec76c8fd8dbff5ed4decd8b2d7baaef0ddb60f765
- data/ema-scanner/warm/MANAPPURAM.1m.json — SHA256 f367ede8d144c3acf74cf56c3054ba92c50f0b7885f322b80fa4cebe8bcfcee9
- data/ema-scanner/warm/MANKIND.1m.json — SHA256 7bacc21ce51cf1d17e700fd8daac531c291b39b1c0db10623b0872408e741c42
- data/ema-scanner/warm/MARICO.1m.json — SHA256 22f624c6881bffcfc8660a99316ddd8554ce8736443607a58157e9ffc4d2e6b5
- data/ema-scanner/warm/MARUTI.1m.json — SHA256 107c6f03a3a5c5227f6a0e003ac40a65f82cc2c339fabdd2a44efcb831756899
- data/ema-scanner/warm/MAXHEALTH.1m.json — SHA256 5cf3ddbf8c552ca30a1712a85de0693e5d4c2265ce14f49a25d9a90dbada2f3c
- data/ema-scanner/warm/MAZDOCK.1m.json — SHA256 fc1f2c3af454aa1df88543fef2912fa0fd5ddf7e8e043647d6f203a10e4006fe
- data/ema-scanner/warm/MCX.1m.json — SHA256 b20e9b09576cc6bae06e7e0493adda3d3981cd3fc20996db3551aa884bf99600
- data/ema-scanner/warm/MFSL.1m.json — SHA256 0841b0fd67d2f86ad3d13f10944390a08f23b5d802f8e1f1726b8e249bc0fdda
- data/ema-scanner/warm/MOTHERSON.1m.json — SHA256 df0df010b0c2f0c1e940121bdc377355d21ac9d3da794d86d2a42ab2bcfb7f85
- data/ema-scanner/warm/MOTILALOFS.1m.json — SHA256 29de9ad934490ef56604e6f99607fe8e393ab2e1375cb39fb2f5264630b2fe19
- data/ema-scanner/warm/MPHASIS.1m.json — SHA256 c9fdff87e0ba326efa8ad25a482668c5069b20de5cb0f8bb951f5c26fe5600ea
- data/ema-scanner/warm/MUTHOOTFIN.1m.json — SHA256 88652ca74a05120a9003542ac8c00354add7fc5902dc63e35056ba7f54f52602
- data/ema-scanner/warm/NAM-INDIA.1m.json — SHA256 7d441241424a957aa6b18e8e1dc0ec01bbf48840e30e8adf514161cde3fab6c9
- data/ema-scanner/warm/NATIONALUM.1m.json — SHA256 70da168167e93c6bee60b8f5725c43b0a3f60130ac1d8cd0e79a76c02ea332c0
- data/ema-scanner/warm/NAUKRI.1m.json — SHA256 1658ae3970fa63bf89a871c93c27436ed96806363a78131e3f5f8ea5198caf63
- data/ema-scanner/warm/NAVINFLUOR.1m.json — SHA256 69ecc8f70373f81d09652e7123e344868348faa93e678ac7acd2a4231e35c104
- data/ema-scanner/warm/NBCC.1m.json — SHA256 52560fca4e1a63c5aca72f2f93f9790015875fbb05db35c5ae2fe1cdb6d3721e
- data/ema-scanner/warm/NESTLEIND.1m.json — SHA256 42e49b59d2da91ac84ffb286e13f186ddf2477e2f6c9990fd999cbee6fb8647d
- data/ema-scanner/warm/NHPC.1m.json — SHA256 32fbc6e83eaa4c11673a8d90ecca93141f552b4b1f9ab5220c1e545f1e763b4b
- data/ema-scanner/warm/NMDC.1m.json — SHA256 34f896506ce0bf94cfb157a6a93f5a0aa5e1bd76d945643b03a6d7cc9a08f6d0
- data/ema-scanner/warm/NTPC.1m.json — SHA256 ce7d467883672c7709e6105c761b7349f081407fbc21092d588d47a34f1635b1
- data/ema-scanner/warm/NYKAA.1m.json — SHA256 62e2abcb2c72c58a086398a090e7ff1d1698ac0078e55d67eb245b0e3dbeef3c
- data/ema-scanner/warm/OBEROIRLTY.1m.json — SHA256 800e96c921c5e7311ce7f7e74fee38904531eef080ac35d5e1d372ad951224ee
- data/ema-scanner/warm/OFSS.1m.json — SHA256 dd46acc65185fc4819792404195418a4bbe43cb0fa48f69aa2ad9d63f21f6be9
- data/ema-scanner/warm/OIL.1m.json — SHA256 abbb2b4b3b5ff77b8c808e57f0ea647caa72317a74bf5dc403c39d24f1fd5685
- data/ema-scanner/warm/ONGC.1m.json — SHA256 8ed95738ea0c5b9f38c52225eba09f8de7120b45bc1a4e75a1ab35da34e1c508
- data/ema-scanner/warm/PAGEIND.1m.json — SHA256 9be01db982c8594bb531b3b3e6e5a9d6e95ae6e3e136a2d7fd004c22c0340c13
- data/ema-scanner/warm/PATANJALI.1m.json — SHA256 a4f37b20b71da9642a08c156d4cfe434fcd7d6892469ad7062b67643ea8926b8
- data/ema-scanner/warm/PAYTM.1m.json — SHA256 e51032a7fbcd248bb9b593b08da65e7f8a6a41986207c6bb8a135bf5694752a7
- data/ema-scanner/warm/PERSISTENT.1m.json — SHA256 223aa064d8501a1573c9364e0a200ae1972bd2f8c608dd306966e5939f15fc34
- data/ema-scanner/warm/PETRONET.1m.json — SHA256 233e24de1cb2ae19e4e9767637923f58227922681737596833deeca0dc6ea3af
- data/ema-scanner/warm/PFC.1m.json — SHA256 526458eace7545a83bf2b1c6403ad6840d204cd77926517e4940fd3ef6d4f922
- data/ema-scanner/warm/PGEL.1m.json — SHA256 7076314a41df1c4712375708af11a53897d1f01ac161c7386b7b808537e95255
- data/ema-scanner/warm/PHOENIXLTD.1m.json — SHA256 0b1b126fcedc99046ff49451b343ad8c65fe354136bae8c370930098dfc46dfa
- data/ema-scanner/warm/PIDILITIND.1m.json — SHA256 5534dd7090540d5195845356255bcfc68b8109227ff5594b210ffd413449fa52
- data/ema-scanner/warm/PIIND.1m.json — SHA256 19f21e7f654a1694af59b019b20c89764a3c6504097fa15bdf64a1e9d049171d
- data/ema-scanner/warm/PNB.1m.json — SHA256 ef4a79b38278e5e5f471f0b2c51d43314d99b8a6968cc9824b35151c131321f8
- data/ema-scanner/warm/PNBHOUSING.1m.json — SHA256 55d25ca9b4e7e89e59020eac211970d5f720f53a635b3474a93433e11302652b
- data/ema-scanner/warm/POLICYBZR.1m.json — SHA256 7dae00d4a60b93946de45cc100b8c7c417d8dddbabc348a196cd1f0486a77d5a
- data/ema-scanner/warm/POLYCAB.1m.json — SHA256 f71b7bbef10ba5101d65df92c24e1270ad0188f30eb562e04aa4a8e32973c881
- data/ema-scanner/warm/POWERGRID.1m.json — SHA256 7807f03939c956ba5c21e84bc4b77cb4c6733189b978b528070c0d04b451aa31
- data/ema-scanner/warm/POWERINDIA.1m.json — SHA256 271048219671952272392ead29ba5c19a9a313bcd8168853cd20c216999c6248
- data/ema-scanner/warm/PREMIERENE.1m.json — SHA256 98f9294a2bee0c025fb8c8b7f6b2f70d3298b3ae689d1c6d0debe06c69601126
- data/ema-scanner/warm/PRESTIGE.1m.json — SHA256 6700d7a46a841debc81e35ebd9c74f3c2910379d0e44ac6b41a139669af0c915
- data/ema-scanner/warm/RADICO.1m.json — SHA256 d73a92be5c19e809d68b70cdac0aea36aae2caff4bd1cfdde2584cca3f9cf19a
- data/ema-scanner/warm/RBLBANK.1m.json — SHA256 b9f60bf58e090c49014ff56db45467694ad23c14d1a00e92c8a8f323146d8d6d
- data/ema-scanner/warm/RECLTD.1m.json — SHA256 bbd21900cc63092f1b99407abda3e24f71761274c512e86e6f0baaa60caf9309
- data/ema-scanner/warm/RELIANCE.1m.json — SHA256 14df8d9c468fd0b701f48e9f11dace5f7c000d81ab343db33a1f483a061a8461
- data/ema-scanner/warm/RVNL.1m.json — SHA256 039e7b988e70d1097b19b2f1c48ab9d6ac238bae527881c2dcd5b9b29568d055
- data/ema-scanner/warm/SAGILITY.1m.json — SHA256 2efa06fb0d7ed64010197c41b41f7fe90cd6d70a033f7309bc52fe2a42535053
- data/ema-scanner/warm/SAIL.1m.json — SHA256 25f1c4d66b1827d716da2811a11189dfe3348b1f5ce44fa00fd2b7859a7d1dab
- data/ema-scanner/warm/SBICARD.1m.json — SHA256 9da54fff6e283f0428402a162249d1b814ed025534cd37ba7aa457cf34da49f1
- data/ema-scanner/warm/SBILIFE.1m.json — SHA256 809a31e83110a2711271fbfc2d9cf7ddb946c8d07166885f815ad95769e0d9b0
- data/ema-scanner/warm/SBIN.1m.json — SHA256 2264dae5da54d302beda47263b873966146b62a80d7b887598bdd416ba463c1f
- data/ema-scanner/warm/SHREECEM.1m.json — SHA256 cdb2fea76c8730d3402b829f4aa2ffa1af53c54a54bb5aee7a6029f43d8b6a38
- data/ema-scanner/warm/SHRIRAMFIN.1m.json — SHA256 c643bffa2e23bc89b5b0aa470b1ef087d58afd2e1f0efb4e42266e9112bded6d
- data/ema-scanner/warm/SIEMENS.1m.json — SHA256 8504389b2816a9a70f4c2f82c38300325cde85bb029719beb56b63f71e34208f
- data/ema-scanner/warm/SOLARINDS.1m.json — SHA256 993d11db7be4797b3dd7e4f7e6b4678c415a6ac99dcc5e09c895aba1536e862f
- data/ema-scanner/warm/SONACOMS.1m.json — SHA256 427c3bcde2d47f4bf0fdd57065f2be6d0b5b21dd7d2c3ec85fe0462fc263f317
- data/ema-scanner/warm/SRF.1m.json — SHA256 73e2187c128993478cce94e1a15cf9f984c7ab45945e03735d0bd9b8da9d9dff
- data/ema-scanner/warm/SUNPHARMA.1m.json — SHA256 e2a57a564cfce97802260720d036e39cefdebdbb1a76a4b33fa714fc14eb02b4
- data/ema-scanner/warm/SUPREMEIND.1m.json — SHA256 76b524885087b0a4fea19f853fc19bd38acf19ff0bdfd6d83ed6c5b23fcb0b7c
- data/ema-scanner/warm/SUZLON.1m.json — SHA256 705b711f07423cc8c1f3e3b0ace670506f6f5e2ae0658beafe8a4e2281bfa710
- data/ema-scanner/warm/SWIGGY.1m.json — SHA256 b7158d7a000c1af6d016b59be731da42028448018b1d4665e9ec4a95940c5f26
- data/ema-scanner/warm/SYRMA.1m.json — SHA256 cc88cf8d6a065533ca4f45dcdf6f3ef2195f8322a2d681295b38832cc3856ccd
- data/ema-scanner/warm/TATACONSUM.1m.json — SHA256 60adadcc31a4a291bfa486e684dc110797834c0ac2a2dc76e23b9b324504424b
- data/ema-scanner/warm/TATAELXSI.1m.json — SHA256 1fa9851bd9972633c2a8bced333fb6a2da0d77f3063ad3e2a5a09ecd97e254b8
- data/ema-scanner/warm/TATAPOWER.1m.json — SHA256 77d1e1f89f91ac3f58fca02de15a3f8d9713efba66de26c28e81293655163718
- data/ema-scanner/warm/TATASTEEL.1m.json — SHA256 1315e16d349a84f11899c65e56d5cee7142fa5f3ead1af2946a295face2faec8
- data/ema-scanner/warm/TCS.1m.json — SHA256 be38c2c25cb5755efd9e4cf04e3b7e0403ea2628625dc47e25fea76e5724481d
- data/ema-scanner/warm/TECHM.1m.json — SHA256 9432c7582af817330ce032878eb68d5750bbb2872912133857988783681775b1
- data/ema-scanner/warm/TIINDIA.1m.json — SHA256 e1c6224a34fc4a549b288199eb2e39fc8b4f42747f3f8a1c0368cd5599039cba
- data/ema-scanner/warm/TITAN.1m.json — SHA256 c56434f7ec87971bf0822a8538ac129e775f1d24a51362d49ef4b5a763c99670
- data/ema-scanner/warm/TMPV.1m.json — SHA256 b500f3ee84f82d3b1376ea3dc539c01eb52bb7097a4d518dfa26bdf08ee210d7
- data/ema-scanner/warm/TORNTPHARM.1m.json — SHA256 6ad37b3e35fc7f6bdf56a4389679f100645720521054be56df8a4b759c3912c8
- data/ema-scanner/warm/TRENT.1m.json — SHA256 8a43aaca641424d8afc216c15f525a0e87d1ceb00199e6a9ebe1dace03b88879
- data/ema-scanner/warm/TVSMOTOR.1m.json — SHA256 cdd07dc576ad3986b1f11bd6004fb5b1110401438c3af13b0dbb5e550c815c2c
- data/ema-scanner/warm/UJJIVANSFB.1m.json — SHA256 1be532d22600d0c1497a6ff27da2e23d7edf5f07aa8ff8b2de16fd926dfec6a5
- data/ema-scanner/warm/ULTRACEMCO.1m.json — SHA256 58c00055372f846848198f2df10648557b30d8fd7c9eb8b05b652806a624a40c
- data/ema-scanner/warm/UNIONBANK.1m.json — SHA256 526ab34fbbc651116c27383dc98579981b091de322181f22e3dcb2cdb8db9955
- data/ema-scanner/warm/UNITDSPR.1m.json — SHA256 cea740086a2ccfd3a82bb6b979fadab234b63df202afd217a29fdf3cab85c75b
- data/ema-scanner/warm/UNOMINDA.1m.json — SHA256 4bc81d5f2ce1bb6dfec850e7072158810ec35f5a4b94d8b23ac4c13dd8cf6eb6
- data/ema-scanner/warm/UPL.1m.json — SHA256 8399179a555b9e0ebd8ba437cbfde4d1838facacaf74775e63de0a3b5198d4a0
- data/ema-scanner/warm/VBL.1m.json — SHA256 2cb95e7e45c2dfb52d9e9ebfc6c4e859d211e7fe8f48aa5445182c64fc025b83
- data/ema-scanner/warm/VEDL.1m.json — SHA256 f205ad674a1d2352e5e3548df9fcf5ce41580fbfb0b78e9efef5abc92373c5b5
- data/ema-scanner/warm/VMM.1m.json — SHA256 45c8b8b1678f6fea8124a5b0fe99b9c3c9f402575884b30aaaa636267d9ffd71
- data/ema-scanner/warm/VOLTAS.1m.json — SHA256 d61e8d0da3f0d9006854e8ed98257bce56d5e32c901878d71d0a1c1afec9997e
- data/ema-scanner/warm/WAAREEENER.1m.json — SHA256 639d72450bc4bfcf654fe68456068d89abf1474449e5b554bde6f53452c7a576
- data/ema-scanner/warm/WIPRO.1m.json — SHA256 00354c9f4bc745eff170835e9ca592568a80a169687ec1e5ef2ace3740c53c8c
- data/ema-scanner/warm/YESBANK.1m.json — SHA256 75cb1a404d64ed72929974d7ceb15925c13534d08e6f41b92a56d3c4c52f9a25
- data/ema-scanner/warm/ZYDUSLIFE.1m.json — SHA256 2628c88d6e4451bf34b517e706b7475c284e98d7a670c84ab4760b0cbaf54867
