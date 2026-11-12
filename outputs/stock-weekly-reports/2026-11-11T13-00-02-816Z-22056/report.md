# રોજનો Stock Backtest Report

સમય: 11/11/2026, 18:37:02 IST | સમયગાળો: 2026-11-04 થી 2026-11-11

સ્થિતિ: **PARTIAL** · હાલના નિયમોથી જૂના dataનો અભ્યાસ · કોઈ trade નથી.

| દિવસ | Stocks | મળેલા 1m candles | અધૂરા minutes | EMA + ST matches | One-side ફેરફાર |
|---|---:|---:|---:|---:|---:|
| 2026-11-04 | 218/218 | 78480 | 0 | 2156 | 476 |
| 2026-11-05 | 218/218 | 78480 | 0 | 2283 | 372 |
| 2026-11-06 | 218/218 | 78480 | 0 | 2048 | 421 |
| 2026-11-09 | 218/218 | 78480 | 0 | 2408 | 436 |
| 2026-11-11 | 0/218 | 0 | 78480 | 0 | 0 |

માપેલો સમય: 09:15–15:15 IST (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી; આખા 15:30 સુધીના sessionનો દાવો નથી.
Stocks = આ અભ્યાસના સમયગાળામાં સંપૂર્ણ ભાવ/volume coverageવાળા / અભ્યાસના સભ્યો. Membership અથવા warm-upની ખામી diagnosticsમાં અલગ છે.

| અભ્યાસ | પછીનો સમય | માપેલા / કુલ | દિશા પ્રમાણે સરેરાશ stock ફેરફાર |
|---|---:|---:|---:|
| EMA9/21 + ST10/2 | 9 મિનિટ | 8599/8895 | +0.005% |
| EMA9/21 + ST10/2 | 18 મિનિટ | 8334/8895 | +0.013% |
| One-side ફેરફાર | 9 મિનિટ | 1647/1705 | +0.001% |
| One-side ફેરફાર | 18 મિનિટ | 1620/1705 | +0.005% |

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
| CROMPTON | 09/11/2026, 15:12:05 IST | PUT | 10 |
| DELHIVERY | 09/11/2026, 15:12:05 IST | CALL | 10 |
| DRREDDY | 09/11/2026, 15:12:05 IST | CALL | 10 |
| GAIL | 09/11/2026, 15:12:05 IST | CALL | 10 |
| GODFRYPHLP | 09/11/2026, 15:12:05 IST | PUT | 10 |
| HAVELLS | 09/11/2026, 15:12:05 IST | CALL | 10 |
| HYUNDAI | 09/11/2026, 15:12:05 IST | PUT | 10 |
| MUTHOOTFIN | 09/11/2026, 15:12:05 IST | CALL | 10 |
| NAUKRI | 09/11/2026, 15:12:05 IST | CALL | 10 |
| NBCC | 09/11/2026, 15:12:05 IST | CALL | 10 |
| NHPC | 09/11/2026, 15:12:05 IST | CALL | 10 |
| OFSS | 09/11/2026, 15:12:05 IST | CALL | 10 |
| PNBHOUSING | 09/11/2026, 15:12:05 IST | CALL | 10 |
| RVNL | 09/11/2026, 15:12:05 IST | CALL | 10 |
| SBICARD | 09/11/2026, 15:12:05 IST | CALL | 10 |
| SUPREMEIND | 09/11/2026, 15:12:05 IST | CALL | 10 |
| TATAPOWER | 09/11/2026, 15:12:05 IST | CALL | 10 |
| UPL | 09/11/2026, 15:12:05 IST | CALL | 10 |
| VOLTAS | 09/11/2026, 15:12:05 IST | CALL | 10 |
| WAAREEENER | 09/11/2026, 15:12:05 IST | CALL | 10 |

| WAITનું કારણ | નિર્ણયોની સંખ્યા |
|---|---:|
| Fewer than five of six closes move in the direction | 78750 |
| Fewer than four of six candles have directional highs and lows | 74000 |
| Movement efficiency is below 0.65 | 73328 |
| Last three closes are not on the directional side of VWAP | 40439 |
| EMA9/21 alignment and slopes do not confirm the direction | 35909 |
| Pullback exceeds 35% of the seven-candle range | 31965 |
| Six-step net movement is smaller than 0.5 ATR | 28055 |
| MISSING_COMPLETED_CANDLE | 25823 |
| F&O eligibility timestamp is stale or invalid | 7412 |
| NO_CHASE: price has moved more than 4% from the session open | 3859 |
| Seven completed session candles are required | 2598 |
| NO_CHASE: price is more than 2 ATR from EMA9 | 1813 |
| No net directional movement | 1454 |
| Stock is in the current F&O ban list | 787 |

WAITના કારણો overlap થઈ શકે; આ અલગ-અલગ tradesની ગણતરી નથી.
મર્યાદા: downloaded REST candles પાછળથી સુધરેલા હોઈ શકે. મૂળ live alert પહોંચ્યો હતો તેનો આ પુરાવો નથી. Eligibility મળવાના સમય પહેલાં WAIT. હાલના entry/risk gatesની સંપૂર્ણ trade simulation નથી.

Excluded sessions: 2026-11-10 NON_TRADING_DAY; 2026-11-08 SPECIAL_SESSION_EXCLUDED; 2026-11-07 NON_TRADING_DAY
Input diagnostics: {"status":"COMPLETE_INPUTS","membership":[{"day":"2026-11-04","path":"data/fo-eligibility/2026-11-04.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-04T04:22:22.845Z"},{"day":"2026-11-05","path":"data/fo-eligibility/2026-11-05.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-05T03:23:48.360Z"},{"day":"2026-11-06","path":"data/fo-eligibility/2026-11-06.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-06T04:52:46.065Z"},{"day":"2026-11-09","path":"data/fo-eligibility/2026-11-09.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-09T03:29:16.767Z"},{"day":"2026-11-11","path":"data/fo-eligibility/2026-11-11.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-11T03:14:52.941Z"}],"caches":[{"symbol":"360ONE","path":"data/ema-scanner/warm/360ONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABB","path":"data/ema-scanner/warm/ABB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ABCAPITAL","path":"data/ema-scanner/warm/ABCAPITAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENSOL","path":"data/ema-scanner/warm/ADANIENSOL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIENT","path":"data/ema-scanner/warm/ADANIENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIGREEN","path":"data/ema-scanner/warm/ADANIGREEN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPORTS","path":"data/ema-scanner/warm/ADANIPORTS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ADANIPOWER","path":"data/ema-scanner/warm/ADANIPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ALKEM","path":"data/ema-scanner/warm/ALKEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBER","path":"data/ema-scanner/warm/AMBER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AMBUJACEM","path":"data/ema-scanner/warm/AMBUJACEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANANDRATHI","path":"data/ema-scanner/warm/ANANDRATHI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ANGELONE","path":"data/ema-scanner/warm/ANGELONE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APLAPOLLO","path":"data/ema-scanner/warm/APLAPOLLO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"APOLLOHOSP","path":"data/ema-scanner/warm/APOLLOHOSP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASHOKLEY","path":"data/ema-scanner/warm/ASHOKLEY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASIANPAINT","path":"data/ema-scanner/warm/ASIANPAINT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ASTRAL","path":"data/ema-scanner/warm/ASTRAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ATHERENERG","path":"data/ema-scanner/warm/ATHERENERG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUBANK","path":"data/ema-scanner/warm/AUBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AUROPHARMA","path":"data/ema-scanner/warm/AUROPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"AXISBANK","path":"data/ema-scanner/warm/AXISBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJ-AUTO","path":"data/ema-scanner/warm/BAJAJ-AUTO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJAJFINSV","path":"data/ema-scanner/warm/BAJAJFINSV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BAJFINANCE","path":"data/ema-scanner/warm/BAJFINANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANDHANBNK","path":"data/ema-scanner/warm/BANDHANBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKBARODA","path":"data/ema-scanner/warm/BANKBARODA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BANKINDIA","path":"data/ema-scanner/warm/BANKINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BDL","path":"data/ema-scanner/warm/BDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BEL","path":"data/ema-scanner/warm/BEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARATFORG","path":"data/ema-scanner/warm/BHARATFORG.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHARTIARTL","path":"data/ema-scanner/warm/BHARTIARTL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BHEL","path":"data/ema-scanner/warm/BHEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BIOCON","path":"data/ema-scanner/warm/BIOCON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BLUESTARCO","path":"data/ema-scanner/warm/BLUESTARCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BOSCHLTD","path":"data/ema-scanner/warm/BOSCHLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BPCL","path":"data/ema-scanner/warm/BPCL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BRITANNIA","path":"data/ema-scanner/warm/BRITANNIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"BSE","path":"data/ema-scanner/warm/BSE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CAMS","path":"data/ema-scanner/warm/CAMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CANBK","path":"data/ema-scanner/warm/CANBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CDSL","path":"data/ema-scanner/warm/CDSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CGPOWER","path":"data/ema-scanner/warm/CGPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CHOLAFIN","path":"data/ema-scanner/warm/CHOLAFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CIPLA","path":"data/ema-scanner/warm/CIPLA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COALINDIA","path":"data/ema-scanner/warm/COALINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COCHINSHIP","path":"data/ema-scanner/warm/COCHINSHIP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COFORGE","path":"data/ema-scanner/warm/COFORGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COLPAL","path":"data/ema-scanner/warm/COLPAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CONCOR","path":"data/ema-scanner/warm/CONCOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"COROMANDEL","path":"data/ema-scanner/warm/COROMANDEL.1m.json","status":"VALID","rows":3670,"errors":[]},{"symbol":"CROMPTON","path":"data/ema-scanner/warm/CROMPTON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"CUB","path":"data/ema-scanner/warm/CUB.1m.json","status":"VALID","rows":3670,"errors":[]},{"symbol":"CUMMINSIND","path":"data/ema-scanner/warm/CUMMINSIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DABUR","path":"data/ema-scanner/warm/DABUR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DATAPATTNS","path":"data/ema-scanner/warm/DATAPATTNS.1m.json","status":"VALID","rows":3670,"errors":[]},{"symbol":"DELHIVERY","path":"data/ema-scanner/warm/DELHIVERY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIVISLAB","path":"data/ema-scanner/warm/DIVISLAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DIXON","path":"data/ema-scanner/warm/DIXON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DLF","path":"data/ema-scanner/warm/DLF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DMART","path":"data/ema-scanner/warm/DMART.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"DRREDDY","path":"data/ema-scanner/warm/DRREDDY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"EICHERMOT","path":"data/ema-scanner/warm/EICHERMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ENRIN","path":"data/ema-scanner/warm/ENRIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ETERNAL","path":"data/ema-scanner/warm/ETERNAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FEDERALBNK","path":"data/ema-scanner/warm/FEDERALBNK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORCEMOT","path":"data/ema-scanner/warm/FORCEMOT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"FORTIS","path":"data/ema-scanner/warm/FORTIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GAIL","path":"data/ema-scanner/warm/GAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GLENMARK","path":"data/ema-scanner/warm/GLENMARK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GMRAIRPORT","path":"data/ema-scanner/warm/GMRAIRPORT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODFRYPHLP","path":"data/ema-scanner/warm/GODFRYPHLP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJCP","path":"data/ema-scanner/warm/GODREJCP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GODREJPROP","path":"data/ema-scanner/warm/GODREJPROP.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GRASIM","path":"data/ema-scanner/warm/GRASIM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"GVT&D","path":"data/ema-scanner/warm/GVT_D.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAL","path":"data/ema-scanner/warm/HAL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HAVELLS","path":"data/ema-scanner/warm/HAVELLS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HCLTECH","path":"data/ema-scanner/warm/HCLTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCAMC","path":"data/ema-scanner/warm/HDFCAMC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCBANK","path":"data/ema-scanner/warm/HDFCBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HDFCLIFE","path":"data/ema-scanner/warm/HDFCLIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HEROMOTOCO","path":"data/ema-scanner/warm/HEROMOTOCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDALCO","path":"data/ema-scanner/warm/HINDALCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDPETRO","path":"data/ema-scanner/warm/HINDPETRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDUNILVR","path":"data/ema-scanner/warm/HINDUNILVR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HINDZINC","path":"data/ema-scanner/warm/HINDZINC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"HYUNDAI","path":"data/ema-scanner/warm/HYUNDAI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIBANK","path":"data/ema-scanner/warm/ICICIBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICIGI","path":"data/ema-scanner/warm/ICICIGI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ICICILIFE","path":"data/ema-scanner/warm/ICICILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDEA","path":"data/ema-scanner/warm/IDEA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IDFCFIRSTB","path":"data/ema-scanner/warm/IDFCFIRSTB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IEX","path":"data/ema-scanner/warm/IEX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDHOTEL","path":"data/ema-scanner/warm/INDHOTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIANB","path":"data/ema-scanner/warm/INDIANB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDIGO","path":"data/ema-scanner/warm/INDIGO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSINDBK","path":"data/ema-scanner/warm/INDUSINDBK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INDUSTOWER","path":"data/ema-scanner/warm/INDUSTOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INFY","path":"data/ema-scanner/warm/INFY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"INOXWIND","path":"data/ema-scanner/warm/INOXWIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IOC","path":"data/ema-scanner/warm/IOC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IREDA","path":"data/ema-scanner/warm/IREDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"IRFC","path":"data/ema-scanner/warm/IRFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ITC","path":"data/ema-scanner/warm/ITC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JINDALSTEL","path":"data/ema-scanner/warm/JINDALSTEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JIOFIN","path":"data/ema-scanner/warm/JIOFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWENERGY","path":"data/ema-scanner/warm/JSWENERGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JSWSTEEL","path":"data/ema-scanner/warm/JSWSTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"JUBLFOOD","path":"data/ema-scanner/warm/JUBLFOOD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KALYANKJIL","path":"data/ema-scanner/warm/KALYANKJIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KARURVYSYA","path":"data/ema-scanner/warm/KARURVYSYA.1m.json","status":"VALID","rows":3670,"errors":[]},{"symbol":"KAYNES","path":"data/ema-scanner/warm/KAYNES.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KEI","path":"data/ema-scanner/warm/KEI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KFINTECH","path":"data/ema-scanner/warm/KFINTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KOTAKBANK","path":"data/ema-scanner/warm/KOTAKBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"KPITTECH","path":"data/ema-scanner/warm/KPITTECH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LAURUSLABS","path":"data/ema-scanner/warm/LAURUSLABS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICHSGFIN","path":"data/ema-scanner/warm/LICHSGFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LICI","path":"data/ema-scanner/warm/LICI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LODHA","path":"data/ema-scanner/warm/LODHA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LT","path":"data/ema-scanner/warm/LT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTF","path":"data/ema-scanner/warm/LTF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LTM","path":"data/ema-scanner/warm/LTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"LUPIN","path":"data/ema-scanner/warm/LUPIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"M&M","path":"data/ema-scanner/warm/M_M.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAHABANK","path":"data/ema-scanner/warm/MAHABANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANAPPURAM","path":"data/ema-scanner/warm/MANAPPURAM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MANKIND","path":"data/ema-scanner/warm/MANKIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARICO","path":"data/ema-scanner/warm/MARICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MARUTI","path":"data/ema-scanner/warm/MARUTI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAXHEALTH","path":"data/ema-scanner/warm/MAXHEALTH.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MAZDOCK","path":"data/ema-scanner/warm/MAZDOCK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MCX","path":"data/ema-scanner/warm/MCX.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MFSL","path":"data/ema-scanner/warm/MFSL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTHERSON","path":"data/ema-scanner/warm/MOTHERSON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MOTILALOFS","path":"data/ema-scanner/warm/MOTILALOFS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MPHASIS","path":"data/ema-scanner/warm/MPHASIS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"MUTHOOTFIN","path":"data/ema-scanner/warm/MUTHOOTFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAM-INDIA","path":"data/ema-scanner/warm/NAM-INDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NATIONALUM","path":"data/ema-scanner/warm/NATIONALUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAUKRI","path":"data/ema-scanner/warm/NAUKRI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NAVINFLUOR","path":"data/ema-scanner/warm/NAVINFLUOR.1m.json","status":"VALID","rows":3670,"errors":[]},{"symbol":"NBCC","path":"data/ema-scanner/warm/NBCC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NESTLEIND","path":"data/ema-scanner/warm/NESTLEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NHPC","path":"data/ema-scanner/warm/NHPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NMDC","path":"data/ema-scanner/warm/NMDC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NTPC","path":"data/ema-scanner/warm/NTPC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"NYKAA","path":"data/ema-scanner/warm/NYKAA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OBEROIRLTY","path":"data/ema-scanner/warm/OBEROIRLTY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OFSS","path":"data/ema-scanner/warm/OFSS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"OIL","path":"data/ema-scanner/warm/OIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ONGC","path":"data/ema-scanner/warm/ONGC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAGEIND","path":"data/ema-scanner/warm/PAGEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PATANJALI","path":"data/ema-scanner/warm/PATANJALI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PAYTM","path":"data/ema-scanner/warm/PAYTM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PERSISTENT","path":"data/ema-scanner/warm/PERSISTENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PETRONET","path":"data/ema-scanner/warm/PETRONET.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PFC","path":"data/ema-scanner/warm/PFC.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PGEL","path":"data/ema-scanner/warm/PGEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PHOENIXLTD","path":"data/ema-scanner/warm/PHOENIXLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIDILITIND","path":"data/ema-scanner/warm/PIDILITIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PIIND","path":"data/ema-scanner/warm/PIIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNB","path":"data/ema-scanner/warm/PNB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PNBHOUSING","path":"data/ema-scanner/warm/PNBHOUSING.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLICYBZR","path":"data/ema-scanner/warm/POLICYBZR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POLYCAB","path":"data/ema-scanner/warm/POLYCAB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERGRID","path":"data/ema-scanner/warm/POWERGRID.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"POWERINDIA","path":"data/ema-scanner/warm/POWERINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PREMIERENE","path":"data/ema-scanner/warm/PREMIERENE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"PRESTIGE","path":"data/ema-scanner/warm/PRESTIGE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RADICO","path":"data/ema-scanner/warm/RADICO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RBLBANK","path":"data/ema-scanner/warm/RBLBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RECLTD","path":"data/ema-scanner/warm/RECLTD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RELIANCE","path":"data/ema-scanner/warm/RELIANCE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"RVNL","path":"data/ema-scanner/warm/RVNL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAGILITY","path":"data/ema-scanner/warm/SAGILITY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SAIL","path":"data/ema-scanner/warm/SAIL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBICARD","path":"data/ema-scanner/warm/SBICARD.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBILIFE","path":"data/ema-scanner/warm/SBILIFE.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SBIN","path":"data/ema-scanner/warm/SBIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHREECEM","path":"data/ema-scanner/warm/SHREECEM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SHRIRAMFIN","path":"data/ema-scanner/warm/SHRIRAMFIN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SIEMENS","path":"data/ema-scanner/warm/SIEMENS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SOLARINDS","path":"data/ema-scanner/warm/SOLARINDS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SONACOMS","path":"data/ema-scanner/warm/SONACOMS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SRF","path":"data/ema-scanner/warm/SRF.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUNPHARMA","path":"data/ema-scanner/warm/SUNPHARMA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUPREMEIND","path":"data/ema-scanner/warm/SUPREMEIND.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SUZLON","path":"data/ema-scanner/warm/SUZLON.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SWIGGY","path":"data/ema-scanner/warm/SWIGGY.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"SYRMA","path":"data/ema-scanner/warm/SYRMA.1m.json","status":"VALID","rows":3670,"errors":[]},{"symbol":"TATACONSUM","path":"data/ema-scanner/warm/TATACONSUM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAELXSI","path":"data/ema-scanner/warm/TATAELXSI.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATAPOWER","path":"data/ema-scanner/warm/TATAPOWER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TATASTEEL","path":"data/ema-scanner/warm/TATASTEEL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TCS","path":"data/ema-scanner/warm/TCS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TECHM","path":"data/ema-scanner/warm/TECHM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TIINDIA","path":"data/ema-scanner/warm/TIINDIA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TITAN","path":"data/ema-scanner/warm/TITAN.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TMPV","path":"data/ema-scanner/warm/TMPV.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TORNTPHARM","path":"data/ema-scanner/warm/TORNTPHARM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TRENT","path":"data/ema-scanner/warm/TRENT.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"TVSMOTOR","path":"data/ema-scanner/warm/TVSMOTOR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UJJIVANSFB","path":"data/ema-scanner/warm/UJJIVANSFB.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ULTRACEMCO","path":"data/ema-scanner/warm/ULTRACEMCO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNIONBANK","path":"data/ema-scanner/warm/UNIONBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNITDSPR","path":"data/ema-scanner/warm/UNITDSPR.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UNOMINDA","path":"data/ema-scanner/warm/UNOMINDA.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"UPL","path":"data/ema-scanner/warm/UPL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VBL","path":"data/ema-scanner/warm/VBL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VEDL","path":"data/ema-scanner/warm/VEDL.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VMM","path":"data/ema-scanner/warm/VMM.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"VOLTAS","path":"data/ema-scanner/warm/VOLTAS.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WAAREEENER","path":"data/ema-scanner/warm/WAAREEENER.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"WIPRO","path":"data/ema-scanner/warm/WIPRO.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"YESBANK","path":"data/ema-scanner/warm/YESBANK.1m.json","status":"VALID","rows":3655,"errors":[]},{"symbol":"ZYDUSLIFE","path":"data/ema-scanner/warm/ZYDUSLIFE.1m.json","status":"VALID","rows":3655,"errors":[]}],"warnings":["Historical caches do not prove live availability; coverage and signal validation belong to replay.","OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification."]}

Bot health checks: 7; બધા સફળ: હા. Source hash અને runtime boot અલગ પુરાવા છે.
Evidence ID: 5d5d3e1a549b5dbdbd359586367b1a43cb6e9d66bce8109ccd37f7c16aee81fc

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
- data/fo-eligibility/2026-11-04.json — SHA256 2b173d7ff557e43c39e6c04be01dda22f674a81e2eb62cc4c608077de84a9940
- data/fo-eligibility/2026-11-05.json — SHA256 59f085166ad9340072b5513b004fa355fc63c24bcd9ba6ff9258899814c06db3
- data/fo-eligibility/2026-11-06.json — SHA256 c778864da2d978eb2a1839a072014d068eb3803dfceef2416c8029a518c4d535
- data/fo-eligibility/2026-11-09.json — SHA256 8f731ec80b7b21f9877ddc5bf06ba5da068ce882f72efab82d96b97268a48548
- data/fo-eligibility/2026-11-11.json — SHA256 412b8ddc57c82935aa7c59c5bf17fc417959f29acb998ff4be2bf84472208651
- data/ema-scanner/warm/360ONE.1m.json — SHA256 cae51f7f92da1c07ff4cc736f9c343cd9f75cb5dc2fb3b04fd192af38d1e41e8
- data/ema-scanner/warm/ABB.1m.json — SHA256 b376d433a1e722a3d3e8213466b48b5cc419280b155e03161555078221b67c7a
- data/ema-scanner/warm/ABCAPITAL.1m.json — SHA256 22d37205d081c2c14ca8fd68e673ba9af783807e546f3ef188273339a5908ef0
- data/ema-scanner/warm/ADANIENSOL.1m.json — SHA256 e8c382eca1c98f2ccf6539e13ab5799a0f8877963b4a34612154f1bf28dc14ce
- data/ema-scanner/warm/ADANIENT.1m.json — SHA256 289fac0c22f0ea8e5d93ee5f1e7235417c8ced1c80f869ff1c55609256f034fe
- data/ema-scanner/warm/ADANIGREEN.1m.json — SHA256 1a140afd887ebf7695ac5218525849742cc3c4dec8246a2f4d47bb55b9952265
- data/ema-scanner/warm/ADANIPORTS.1m.json — SHA256 5bfa85bc108dd272206e6d2650bb93807144fab58d621ed0cd4cb794d32bc3ac
- data/ema-scanner/warm/ADANIPOWER.1m.json — SHA256 2d34e5d3f7ef20f6153b72580a2bd348454c83276d754ce2e639546db9e99b54
- data/ema-scanner/warm/ALKEM.1m.json — SHA256 7a1c21772c95d5c59c98ff8e0642b793b57febe75289825b6c320f96d0748cdd
- data/ema-scanner/warm/AMBER.1m.json — SHA256 960a8eb2e581feeafdf17aeb1e1905d5ce8ca03a8e1d96a2480e2ca0a3dbc72a
- data/ema-scanner/warm/AMBUJACEM.1m.json — SHA256 4d631cc8d6fa9c17a38f96ef75d414d3e592b906497f4dc36428f386e7b8ca11
- data/ema-scanner/warm/ANANDRATHI.1m.json — SHA256 9977032549f26bc6410d4aaf821843eca0318742a33fb81516bc4012e010c843
- data/ema-scanner/warm/ANGELONE.1m.json — SHA256 1d69c92dd10fbc8190a802270094d6d5c3b390eb7208de65369c9af9d71208d7
- data/ema-scanner/warm/APLAPOLLO.1m.json — SHA256 d49f3a0a771e7d125b0785b94d6a8b2ed929e202fe0eeb6fff50a0b7a1265c69
- data/ema-scanner/warm/APOLLOHOSP.1m.json — SHA256 06a135ecb652e31c33132efcda6d010bae81884b2e76b5a8b432e7255dad1ae8
- data/ema-scanner/warm/ASHOKLEY.1m.json — SHA256 d2338a57d2e998d5b6794402232f948ed162c858132f56065b6c0694f991b6e8
- data/ema-scanner/warm/ASIANPAINT.1m.json — SHA256 5fdb5698db08cbcc1ad6d3b367c40db2c2a8091e60bc2eb1985b0fdb8670bb61
- data/ema-scanner/warm/ASTRAL.1m.json — SHA256 2ded70ad6d0be77d0175902b16b65dca67479f93bd72a14ca4c7ab0ca7c1f996
- data/ema-scanner/warm/ATHERENERG.1m.json — SHA256 8201cb31b98a072bca98dddabc41f59c2620406d973b724cd9b096fc6334505d
- data/ema-scanner/warm/AUBANK.1m.json — SHA256 8de850de170decf3aa6c6cb50bfd7336ce502396f0d924b516f46e0f08235427
- data/ema-scanner/warm/AUROPHARMA.1m.json — SHA256 5ff7b0564e461484a6811ac172f0b261355128179288f8321765bb7b4a594cf2
- data/ema-scanner/warm/AXISBANK.1m.json — SHA256 aed90b5bbb18ad2250c314abc6d600f4c966286441a2b237da3d8191d1c49d36
- data/ema-scanner/warm/BAJAJ-AUTO.1m.json — SHA256 9ab286f98e41bf7480192acb89275596b4c890e88a42c0685dba6c8ef3a8975e
- data/ema-scanner/warm/BAJAJFINSV.1m.json — SHA256 91251b438deccdfdd4a364c42851bd2683d553401444bb8882c127e1b57a82cd
- data/ema-scanner/warm/BAJFINANCE.1m.json — SHA256 7f9bbff247f26ab2e82197ff4fc161f6e0e1210f3d39cf471b1e3dc1d49ceae0
- data/ema-scanner/warm/BANDHANBNK.1m.json — SHA256 9f181ac7897f3c26c172038cdd69a8bd5e0d592b2e7c9614435f077bc3416012
- data/ema-scanner/warm/BANKBARODA.1m.json — SHA256 52fca1ce1430150f30381c46f8d1b4c5b7fb8d462eac03c3d386b348ad0df290
- data/ema-scanner/warm/BANKINDIA.1m.json — SHA256 b8fdaef38d5205158f870323e58ff27c6ba10ad481b945b3d4d62a3cac3d7ebc
- data/ema-scanner/warm/BDL.1m.json — SHA256 ced07ac7e0597a78b01e74f7e53a553f69433f0dbbe71f7e8e49d461c367e264
- data/ema-scanner/warm/BEL.1m.json — SHA256 6e3463c80c0a96b4bc0b77bb13e4e4b13d05f6c33e8efc49f8a09ee16203fb60
- data/ema-scanner/warm/BHARATFORG.1m.json — SHA256 49c6810f9d8125d5e604298b5515d325cd0317a1a2eb63c2aa76251ca06cd0a8
- data/ema-scanner/warm/BHARTIARTL.1m.json — SHA256 324783eddc0b7be01e80eab20676a0cc02d57290950cd031bb680727f33a89f8
- data/ema-scanner/warm/BHEL.1m.json — SHA256 46c3a1d40b77b96ddf72ca010cd8b307946d3927712b1bbff85de0e77b9cca7f
- data/ema-scanner/warm/BIOCON.1m.json — SHA256 8df7b27ae41e66ad02875babdcca0cdc23d7f0b91d19f3f6426ca41317613252
- data/ema-scanner/warm/BLUESTARCO.1m.json — SHA256 19a46f78d8461cfe8956977f2d9790a579b0d52455504d0ca11331996c54bd50
- data/ema-scanner/warm/BOSCHLTD.1m.json — SHA256 7e7aa0db288ad943f74cfc93f2c9fdc8ffd967b7185ccdb93a66a49a9120fb46
- data/ema-scanner/warm/BPCL.1m.json — SHA256 0f1d97c51005446ab29c3ba989bc2a7d82c3ad84ed4bd60fc832701a70ab2480
- data/ema-scanner/warm/BRITANNIA.1m.json — SHA256 f345475025244ce86160544a92cfe69f573044d11fe32a65f8b8ac105f84c75e
- data/ema-scanner/warm/BSE.1m.json — SHA256 7f78a8b7cc37f4bd3f248e3017e91735e905b46410f9fe1ac759d93cbb6e8e50
- data/ema-scanner/warm/CAMS.1m.json — SHA256 026c3b217ed043bdd66f4751ac4e06338a3061c468b0b9bacd4cded1b553fadb
- data/ema-scanner/warm/CANBK.1m.json — SHA256 ac35c7dc41af0873994669eab295f51a12ba2a2ad7295878ead8076d8d95cee9
- data/ema-scanner/warm/CDSL.1m.json — SHA256 b4901f5defa57e0a4e0a562611473e4e778eb8ece07f9923404a16417f917c27
- data/ema-scanner/warm/CGPOWER.1m.json — SHA256 1da479b22042fc387a16d88423bf6f38cf24615026640856c16579855133d5d9
- data/ema-scanner/warm/CHOLAFIN.1m.json — SHA256 a0775fa834a3ad13ed08449fd59e68b8265bbab26be3e1970a7ecbc7e93d0053
- data/ema-scanner/warm/CIPLA.1m.json — SHA256 024e1bf6185b15fd8e718b1ba419f5162c82e8413075cb18a5326f15bf76626e
- data/ema-scanner/warm/COALINDIA.1m.json — SHA256 8bcd7e64cc10c7908db621cf977a2e10cff5a6fc7be09eea9d2c9d61b6114b40
- data/ema-scanner/warm/COCHINSHIP.1m.json — SHA256 9c01b2578434e0e86f6f0074676846abf77eceb0e82c2910b38cf73a0e4fb453
- data/ema-scanner/warm/COFORGE.1m.json — SHA256 4ba92c19f118eb07616f3b93bd5e5679a0a040902a82c7ed1cdf69023ede8e7c
- data/ema-scanner/warm/COLPAL.1m.json — SHA256 93f2ca6b78f32d8f5a5bce06bb33fcdea9a7d006687ad3c3a49815f0bb2d1485
- data/ema-scanner/warm/CONCOR.1m.json — SHA256 59c2cbc05c1d81b94ef363395298173f711ec3856a8152e1d75d76c20b4cc543
- data/ema-scanner/warm/COROMANDEL.1m.json — SHA256 b53b04c13382e680b4b99db422b0e5140564e42d2f505f8f32899f4638f3407c
- data/ema-scanner/warm/CROMPTON.1m.json — SHA256 3e714eeb191d7db4b5751acc66b2faeca9782208b82fefc3fbe39a8b6db7997d
- data/ema-scanner/warm/CUB.1m.json — SHA256 2d0d27e34a504f3755e2a4bde48588517ce84aa8d4d553b9e69173bb48d86350
- data/ema-scanner/warm/CUMMINSIND.1m.json — SHA256 0fee2a4abce3ff4fc7f6af4fd6d1e6095af831d875fb48a148778baf9e7e00a6
- data/ema-scanner/warm/DABUR.1m.json — SHA256 afd23d932f32c9d35d69e7d7ad14e17cc121735cb3a41a738399135c156c4b57
- data/ema-scanner/warm/DATAPATTNS.1m.json — SHA256 2e6111249f20aa8c04bdcd1d1a405f03de79be98890f1d3abcef13720067913c
- data/ema-scanner/warm/DELHIVERY.1m.json — SHA256 37473327050336dc996233fa0e60d158044ebf67b629ac9e7f453473ee2024be
- data/ema-scanner/warm/DIVISLAB.1m.json — SHA256 baffe29731b865250b72444945be0aad5347ea586a3258934355d846e24c2c8f
- data/ema-scanner/warm/DIXON.1m.json — SHA256 37047126a00717aeefab1bd538717928f7b1a3263c50560d7f076e79fb18a2b3
- data/ema-scanner/warm/DLF.1m.json — SHA256 e40c1140c2f16c2cc2ce9f613e137918efeb4aa14fa15191e2d6544d1eef7d4b
- data/ema-scanner/warm/DMART.1m.json — SHA256 2478cef01dda1923ccd95992f8b67443645c5d3702ad86ce11f0ed2188bf8165
- data/ema-scanner/warm/DRREDDY.1m.json — SHA256 3d80246ff6d391816bb1f5eab71abbfce9d5842cb49c6e0d6a2e5abd10aab3b7
- data/ema-scanner/warm/EICHERMOT.1m.json — SHA256 ce8286bba923c2e14b6332a4176bed9d0acc893af67045a689c30fc3f9429423
- data/ema-scanner/warm/ENRIN.1m.json — SHA256 5bc7f6b4df2495f6a9f6f89a52c38eb49054714df5bc40bd6ac0933caa5f052d
- data/ema-scanner/warm/ETERNAL.1m.json — SHA256 fa35c4ffa6c66732c198c6502e790af0e8a82c8bf9f18a3824846df6ba09da60
- data/ema-scanner/warm/FEDERALBNK.1m.json — SHA256 efeba99bb1296b4fdc9d379ed80c50fa8306e492f6967eec399dfe2959e3259c
- data/ema-scanner/warm/FORCEMOT.1m.json — SHA256 2266fc896f7e2ab767271b6aaf526e78be8a8af3173f238e7e0ea8d0a650eb72
- data/ema-scanner/warm/FORTIS.1m.json — SHA256 26733ef72feeab389b3b9dac263f9fe957d44466514a46c0a8ebaf90a0f61600
- data/ema-scanner/warm/GAIL.1m.json — SHA256 c288def753a20c2df9cc7cb6d3ebd9da55a6637c2242087c258c0a688b058f8e
- data/ema-scanner/warm/GLENMARK.1m.json — SHA256 82a9fc72817ea1eb892e39c7134cb1bfbf3e3ff5c4da7403cb0851f431a53afa
- data/ema-scanner/warm/GMRAIRPORT.1m.json — SHA256 6324908fdb460c0d738a6a98a28d7615da8f031dc6d6e639b04aaa0de7b47bc3
- data/ema-scanner/warm/GODFRYPHLP.1m.json — SHA256 8dd18516e88d71fca3435ab816952ce0fdac6a281c74128ff66e2ec725555217
- data/ema-scanner/warm/GODREJCP.1m.json — SHA256 39162062d8d7978c041ca6e66e4a87ff492c4f18e4d670a74e1aab3ae559d60d
- data/ema-scanner/warm/GODREJPROP.1m.json — SHA256 ba62de9187ab0615bb4e8b5ff28469be24fd1af81e8317d7d8177a76fb1fbc2b
- data/ema-scanner/warm/GRASIM.1m.json — SHA256 8f65b325d879dcb746b9f3cc6c7d7313a55cd10817356a0e767404666e1ac1ba
- data/ema-scanner/warm/GVT_D.1m.json — SHA256 7e9e1683e464024d4e9b79e77b9c08862a17eb2746eb0e99424e143dcdb68a4d
- data/ema-scanner/warm/HAL.1m.json — SHA256 bf370eeeccd6c41384dc169433dfb77e2e4cccaafa50cfd02ca5049132b7cae6
- data/ema-scanner/warm/HAVELLS.1m.json — SHA256 a067a3ad7cd460d11c8fa0ff99390bc9dea1ece08ebeb24a8f7dde06d3c39ee0
- data/ema-scanner/warm/HCLTECH.1m.json — SHA256 136c372eea0effeac7b9ae4f876125a3a232a1c3d957e5c19d76c95922f131ee
- data/ema-scanner/warm/HDFCAMC.1m.json — SHA256 04ea2b99addffe978a3d6a087211058aca68173cb5dd60b404dd982f83fb72da
- data/ema-scanner/warm/HDFCBANK.1m.json — SHA256 8581679f79a2d36a09d88863a42b86ad0e4f799da2617e0572e233f2a10f46d7
- data/ema-scanner/warm/HDFCLIFE.1m.json — SHA256 5323c07975bc8ea86c2d9a7033bf4f1282dfd36befa9964612b39495ac2bf8d9
- data/ema-scanner/warm/HEROMOTOCO.1m.json — SHA256 13d96c61362af5cdd692ba40f47ce26c0ed226651d30b524fc7ba4e45326b8b7
- data/ema-scanner/warm/HINDALCO.1m.json — SHA256 f6d7d7fc8cbfe6b8586ecc68c2d1bb19561469cffb89cc54f059d5d530cab5cc
- data/ema-scanner/warm/HINDPETRO.1m.json — SHA256 fe2afc5309c0e0f302d53742ed51e886fb6e45439f71b569c4badda09a98d189
- data/ema-scanner/warm/HINDUNILVR.1m.json — SHA256 ae869dcbf93e4adc99700fe15e8eef86527a7931bc83e8cf98bad0b04342494e
- data/ema-scanner/warm/HINDZINC.1m.json — SHA256 ca721bb8c1c60f1bb0648ce6911b3380e1b992376a032dd3e72c417329cd4fb0
- data/ema-scanner/warm/HYUNDAI.1m.json — SHA256 c6316eea4e2f79a5d863daa55a52c7c9e3ed17a003847b8f7818ea7665de1081
- data/ema-scanner/warm/ICICIBANK.1m.json — SHA256 c883227459ea3f94c818a5040e3d028d6f0acfc02dd355d663c3499db208d23d
- data/ema-scanner/warm/ICICIGI.1m.json — SHA256 d48bda1b54a938be8876df1402b554e72855f1db2d839d37eba7bf1e9b27712c
- data/ema-scanner/warm/ICICILIFE.1m.json — SHA256 f5bf0b7607399a6924f3657e5756a86a716c3c2856de3f7c772bb1f26452b2aa
- data/ema-scanner/warm/IDEA.1m.json — SHA256 d0010d736dc88ff9857323543b1a062968c0bdf334066b326f1311b6dd1d9c90
- data/ema-scanner/warm/IDFCFIRSTB.1m.json — SHA256 af31f0218ce4f75163162b839a13422e9b0d725884cb0602312328963e6b95c6
- data/ema-scanner/warm/IEX.1m.json — SHA256 9ad64f5db53f684bdd5cd098653b1a0a4a799a5c4fefabe38108bd351fa27356
- data/ema-scanner/warm/INDHOTEL.1m.json — SHA256 77b7f041ac0311fc655101296d142e3857934c7fe9895f01a0fda4fef0bbab3d
- data/ema-scanner/warm/INDIANB.1m.json — SHA256 bbdc3b7db2140a0980b51617160cbb374a4ff06e08ddc92bec4850df879b0b39
- data/ema-scanner/warm/INDIGO.1m.json — SHA256 078268833f73911e18be0a9bcba6efe6a037f4c5c7e79428708aa9a966be25b8
- data/ema-scanner/warm/INDUSINDBK.1m.json — SHA256 891aac7cb7f8e9c3baf436e155429be030d4bfd6f6bc92b79ebb56e77c915cb4
- data/ema-scanner/warm/INDUSTOWER.1m.json — SHA256 985e5ad8f5a8f6b046fc9254cd7efeb6d2aa56fa02bf6abfbe9813c30ab72655
- data/ema-scanner/warm/INFY.1m.json — SHA256 76f6406f62d6013dc6274628f85d8c47275d158c2d371fe2222af81aa3821636
- data/ema-scanner/warm/INOXWIND.1m.json — SHA256 60cab5d9d08e0bd444b1688e6a8512c853e0204d1b23766ce6b15672e8e7b6ce
- data/ema-scanner/warm/IOC.1m.json — SHA256 8f9a10f72ad7c70c9ecf64eec163ebb109b45fcd543017fc8d9db1d469094f56
- data/ema-scanner/warm/IREDA.1m.json — SHA256 e58795266805604d97e1117ccf15afcb18b24447a8523a523ad7db0331082fa2
- data/ema-scanner/warm/IRFC.1m.json — SHA256 e27d7ab969413e9ffa5ec6c37693a20962a186dc53e1bbd23660541b2781ed35
- data/ema-scanner/warm/ITC.1m.json — SHA256 d01e97d990c69e6c0b7299a1023d5e085ac13758565fc68b8fffa5f8c66c103e
- data/ema-scanner/warm/JINDALSTEL.1m.json — SHA256 701f4e515f5d7d12f5de9eeb737bafff8365ee97731f261e9cbdadb222e3dbbe
- data/ema-scanner/warm/JIOFIN.1m.json — SHA256 08a14d58be03e7bd3aaee0c197af1fe1ff11b234cbcf5fcf0dfe3425885bbb1f
- data/ema-scanner/warm/JSWENERGY.1m.json — SHA256 eb2407b12a2471028e1b73c77f9a945a42ed0ba308f3c73cfcb50cbfd48b1fa7
- data/ema-scanner/warm/JSWSTEEL.1m.json — SHA256 cb9b9aa6389a6eb0445b30bbc3517e040b51edd7aa4244cf7686e1715b90dd84
- data/ema-scanner/warm/JUBLFOOD.1m.json — SHA256 92a24c7317b159660671a1633965c7dab5510dc5b394d25b453cce80f3de3b1c
- data/ema-scanner/warm/KALYANKJIL.1m.json — SHA256 294f2d7c5dc1e5b8fe5a434b6a5e03405dc38c5e3d5dff9bfc34daaeaddc66ef
- data/ema-scanner/warm/KARURVYSYA.1m.json — SHA256 b89e27db7398a551ac86ea31d575ef0240e1ba8cd362fb3c31dfb7ab1caacddd
- data/ema-scanner/warm/KAYNES.1m.json — SHA256 07181467df3841b4c02dc35dd32c29a85140519198ce6fa8c595e84cd9c853bf
- data/ema-scanner/warm/KEI.1m.json — SHA256 45999849c2bef4005026ce63cc37ee43c31508044e9311bdc496fef785c4e8db
- data/ema-scanner/warm/KFINTECH.1m.json — SHA256 723a72d9e3a94733a062c950e01ef18915895e7897e93834892e8d7c223beb70
- data/ema-scanner/warm/KOTAKBANK.1m.json — SHA256 f7b426643d29bf25a6b39cb07a4c2d827e451bf074198b35a9a1fc80f4b96a98
- data/ema-scanner/warm/KPITTECH.1m.json — SHA256 ba8f3c77023c926c67ab7359a040ea170c31f030ec383d5db81c0c27f45719dd
- data/ema-scanner/warm/LAURUSLABS.1m.json — SHA256 283121539c6f13f5c128c0f1a7f05957168ddd7a21ebcc7b9b6fce31ba22a6a3
- data/ema-scanner/warm/LICHSGFIN.1m.json — SHA256 ca34d1993038efe1e5d7ada67b5824c77a0336a0a788452cae6035bc3639548e
- data/ema-scanner/warm/LICI.1m.json — SHA256 89c1efc6cf4ae3cdf1886654b987cf02460809be32262ecfa30789adac3ea9cb
- data/ema-scanner/warm/LODHA.1m.json — SHA256 acfe05f12c4466693c50f85fd9e1b7022cc4811239e1b9c2529ffa9e5cfeaf59
- data/ema-scanner/warm/LT.1m.json — SHA256 951222bbd2ef864fab4bac068cc2c15d6d50f62687e0bc56496f48bfc9ee6a4c
- data/ema-scanner/warm/LTF.1m.json — SHA256 fcba46a690a21bffaefc25d94fc18b17fa51e9f480dd99500b217c3a30b9c51a
- data/ema-scanner/warm/LTM.1m.json — SHA256 3db0048c78f8a44d313d450f78a723669b8b80af8e420ebe75a29924f48ac335
- data/ema-scanner/warm/LUPIN.1m.json — SHA256 cec9de90ae64246682f001a675e51c2f4d02fd73eb59bfc120a5142d6f88c047
- data/ema-scanner/warm/M_M.1m.json — SHA256 3436dbb1c0633ed1d0c5226bc72a48cb925fafbce82de90251a2c2fe03925d60
- data/ema-scanner/warm/MAHABANK.1m.json — SHA256 75dd1a4b85df093b878e02bc99bd2e93a9747b1a78e1f293410f9e331dac1087
- data/ema-scanner/warm/MANAPPURAM.1m.json — SHA256 050f549a47eb3f74a7a8e4eb9b9e0b575d4ebc062e600fc30f643be3828d4ff2
- data/ema-scanner/warm/MANKIND.1m.json — SHA256 5994d06f78de1d52425f052ab9fc399e5030546372bd85d223cb7301877f9228
- data/ema-scanner/warm/MARICO.1m.json — SHA256 c8e06d3561903d14001f83210bbb341061d35742b3902c3be264190c9b4f4952
- data/ema-scanner/warm/MARUTI.1m.json — SHA256 a2bc4b6873a06c3722538c0c7e42ffde4bc0880278426a92d38836752035a9aa
- data/ema-scanner/warm/MAXHEALTH.1m.json — SHA256 d27fb5d589501be7d689ccc9b15cc774bfe505e66cc996df945719be18628962
- data/ema-scanner/warm/MAZDOCK.1m.json — SHA256 816fae645b304f0532094cd2076cb16bc0c9d3226defd15b451401e283913106
- data/ema-scanner/warm/MCX.1m.json — SHA256 4c9e95f489b899553408cb9065819a6b8044aacb664974d27060eb50dcc7c013
- data/ema-scanner/warm/MFSL.1m.json — SHA256 7592f27b29dbb247cd3f914444492bb3335ce194cf9573495081b0de69a0c368
- data/ema-scanner/warm/MOTHERSON.1m.json — SHA256 1236d9aacb7c1de49527e720ccaa455d5cf653691b819ac83d6ceda02695042d
- data/ema-scanner/warm/MOTILALOFS.1m.json — SHA256 81283e266a7421655d412c605193405a6662076411c8b427d0f2cc1dd478d148
- data/ema-scanner/warm/MPHASIS.1m.json — SHA256 55773bc5f2b7cbe07de16c845b42700113d3575495d6ab289c100784a85fa89d
- data/ema-scanner/warm/MUTHOOTFIN.1m.json — SHA256 c1af97c6343a5a5718830dbdcc05c88d1cd7c53b4669ce9b798abc1f3d32b37d
- data/ema-scanner/warm/NAM-INDIA.1m.json — SHA256 64bd535eededb494583d2ae9679b8e9a111d35ab06345eb74f0bf5a04091fb64
- data/ema-scanner/warm/NATIONALUM.1m.json — SHA256 6c13cd0c61c851bee9dd0396e4b6d42413f4483e5a48977829a63fd937005a68
- data/ema-scanner/warm/NAUKRI.1m.json — SHA256 2f830df3799fd2e09cf1568f6e32bbfd87267d7754651f472f1ba32941143f41
- data/ema-scanner/warm/NAVINFLUOR.1m.json — SHA256 6d932b2f3b585d5d3fc557fa2893cc4f0e066cfa84ed76c6849235fb0a2417be
- data/ema-scanner/warm/NBCC.1m.json — SHA256 66e9da2bfe1022118e07440074fb2efc903e198c580f27c6d272f165ca454784
- data/ema-scanner/warm/NESTLEIND.1m.json — SHA256 3f6aee4c19815ef6367df015793c8d3866fe72479d29743bcab41eedf727e3cf
- data/ema-scanner/warm/NHPC.1m.json — SHA256 df72fbe786c8a9208d9cd8ff8aaa4b73b15d219d264f7ccbafad2802c1a916e4
- data/ema-scanner/warm/NMDC.1m.json — SHA256 dd4fd62a8c3767732bc057c54e36d0d1ae18538653dc8e7eaa7c3ed2d79c0686
- data/ema-scanner/warm/NTPC.1m.json — SHA256 7555196330f68d1b9c913daf2ca0bdf6b9d897d51fdcca058750732576799017
- data/ema-scanner/warm/NYKAA.1m.json — SHA256 e775be84fc25a8e70925287e1dd57ce4c08bb644a3ccf071032a57a61712c860
- data/ema-scanner/warm/OBEROIRLTY.1m.json — SHA256 a6c5f47ccd5f95d684bd523e5b1f2ddd1935f391840f8d86905c360c7a3b347c
- data/ema-scanner/warm/OFSS.1m.json — SHA256 2438b2bdfd166ca34f906153f2f805d4404192217b004d2b08167268ff9e8876
- data/ema-scanner/warm/OIL.1m.json — SHA256 7bd23cad543c340d69cf4a78b67d1cf32a5cc0df625dc8249092bd6da65f9947
- data/ema-scanner/warm/ONGC.1m.json — SHA256 079c3c60ecccb282c254d3fc5d2d9dbf6f5ad2ba5bd6365a57e70b26a3decddd
- data/ema-scanner/warm/PAGEIND.1m.json — SHA256 92ad5049f98552ea47fcfb7f5552ad95026ff93bc3885a2b97338ebd183c3398
- data/ema-scanner/warm/PATANJALI.1m.json — SHA256 97babd50bf5c99bd4afc57fe96b5798ad62b32e551b316064b527e78535b85e1
- data/ema-scanner/warm/PAYTM.1m.json — SHA256 eb933fc6c1ee48efda32b20056c3a23b586713bc69249d24ffdc2d63d51bc123
- data/ema-scanner/warm/PERSISTENT.1m.json — SHA256 7bf1229d95bfebf3ed0a38cad1f1868b7aac51794606df7a19ebeeca4f9925a9
- data/ema-scanner/warm/PETRONET.1m.json — SHA256 6a0c323ed052998bf63c0e9db3b435427e27e60e3f1094a8c6cd69e79f8c2a8d
- data/ema-scanner/warm/PFC.1m.json — SHA256 d3712b0bf5b060876e4ff9dbf2d0fc7a0fc434eeb95f32bf3516e3c8cffcc2c6
- data/ema-scanner/warm/PGEL.1m.json — SHA256 630159b13a542809420058c169f9ec43779d9f607fc019ad8c076d11e08a2698
- data/ema-scanner/warm/PHOENIXLTD.1m.json — SHA256 c00b6b896f01a2ab6c91d62dcbdf2bcf0f165e175174e33acb08053723f82be8
- data/ema-scanner/warm/PIDILITIND.1m.json — SHA256 09de2fe32a391a623a7a002589c2462c06d2981b707b03b4bfc0b0552699e45a
- data/ema-scanner/warm/PIIND.1m.json — SHA256 5eb18324374cc4029654350c0516c85e368b72a3e044fe907ec6c65331d0b39d
- data/ema-scanner/warm/PNB.1m.json — SHA256 3f7ad3d22914c60735d3c4aeb7a1609a7e1750ad5d3bbeac96b9882b01575c5b
- data/ema-scanner/warm/PNBHOUSING.1m.json — SHA256 58ba81f75199988fc5591bf7cf5d4b95b86fa0e727163478fd4a4c3c4b7252f1
- data/ema-scanner/warm/POLICYBZR.1m.json — SHA256 065271cf7f64f7f0753f96e6e54a0723b10e40dbca17eae5b900bdcf8b229973
- data/ema-scanner/warm/POLYCAB.1m.json — SHA256 6cb8f1d857143ad3dd8cd8386aa17b52ad2ca86e119e9112789251f1c6e3ae53
- data/ema-scanner/warm/POWERGRID.1m.json — SHA256 c3848dc30a61869aabbc403f50f35c15434c0d5521fc53a18a58d702d7fa8a26
- data/ema-scanner/warm/POWERINDIA.1m.json — SHA256 ecdade4473019641a1cc1469986b9c19f80795b8b82a233163273bd97cd9f032
- data/ema-scanner/warm/PREMIERENE.1m.json — SHA256 7d362a31dc6467cdc1eaef9662a817f26c7cf4cd004c9afbed002ab21e63a386
- data/ema-scanner/warm/PRESTIGE.1m.json — SHA256 277f661d66ce2c22533b65fac173a27287d95b4d96b8ce3b035c5d6982387446
- data/ema-scanner/warm/RADICO.1m.json — SHA256 0bf18bc9e302ebc55531009a8b4b738b4731d4c8548bd248a4ec6f64f875288c
- data/ema-scanner/warm/RBLBANK.1m.json — SHA256 b5978a3ccb4a05389c874592933fdcb045623df74ab31445cfe93837dc7e930d
- data/ema-scanner/warm/RECLTD.1m.json — SHA256 e5d50c6367a0b9be6252b897495402c52e27020b40919987914a091745de5398
- data/ema-scanner/warm/RELIANCE.1m.json — SHA256 dc1966db85469055c3d53ece88e0e42956aab96c8b712e8c47bf53ae2e6424a3
- data/ema-scanner/warm/RVNL.1m.json — SHA256 cea673864f0cf2e1c2f1b93b1d17e9122cf126d8258a5e8f843c478ebd66bdc0
- data/ema-scanner/warm/SAGILITY.1m.json — SHA256 509bcde5b2f429050ceab3b8e17b155075ad896948b47ffad95e5bc6248cb08c
- data/ema-scanner/warm/SAIL.1m.json — SHA256 a5be9c154af39a8682b3ad81853e21d9a5977267e1f90d133d754623f223a7ce
- data/ema-scanner/warm/SBICARD.1m.json — SHA256 3f2cad013e38b1aeb3136ea9763fa1f7e2767a35e84074bb585377dc1372de6f
- data/ema-scanner/warm/SBILIFE.1m.json — SHA256 e148b1b9ddca0d18d19b6e904ad340fee6ed625fece94779e1fc8f2a8d9dc86f
- data/ema-scanner/warm/SBIN.1m.json — SHA256 35daa938141b3d256320c7431d36a29e8df098cfdffc63d602c2ffacbc83c39c
- data/ema-scanner/warm/SHREECEM.1m.json — SHA256 fbd892538886169fc29da74221d11e872a27302bb107ee1d6fe9e69721d86e00
- data/ema-scanner/warm/SHRIRAMFIN.1m.json — SHA256 0d20c0c17862c7b8751a77f7d2f478bb125ac7e54088168a704d62a18d1de70d
- data/ema-scanner/warm/SIEMENS.1m.json — SHA256 2980329e47fa9533004939a79f6571f7b1d55f9406e436b5e2acee2fe2727b8b
- data/ema-scanner/warm/SOLARINDS.1m.json — SHA256 a40fa53489f53023fc488f5c5e66bd77b1744693485cf8242705f991184b23ca
- data/ema-scanner/warm/SONACOMS.1m.json — SHA256 508d4c7fb5f604d569fb2c176cc7b7d9cff151f37527e97c50f04f36c7c8864e
- data/ema-scanner/warm/SRF.1m.json — SHA256 85b80150787e9e30d89659a7b36b24b44f451dd167ce1629b0a5c017dee77076
- data/ema-scanner/warm/SUNPHARMA.1m.json — SHA256 c17b1d7f2b4b890a526061aa25108c64b8dbe2d90391abd172af14bc81fa9667
- data/ema-scanner/warm/SUPREMEIND.1m.json — SHA256 88eeffcb9e07fdba7ef2819177ab287931129ef4a6d3b15c35c49db83e4ebfbb
- data/ema-scanner/warm/SUZLON.1m.json — SHA256 3ac8beba9e2a8c0e97470581a5325c9f2304d78ac4743dab71c39712739c013b
- data/ema-scanner/warm/SWIGGY.1m.json — SHA256 e68332c00a87289affc3a0141123f8be84ad7fb05173c24043f1825f8d53c963
- data/ema-scanner/warm/SYRMA.1m.json — SHA256 f01d6c35d4d6e8fa3212df0fcf3342c806bb073026fa4b88ee4f3429dc01492e
- data/ema-scanner/warm/TATACONSUM.1m.json — SHA256 944252c6b9097627638b862f1a9307045a9f79e5c8bf707f64c7afb5a44194fc
- data/ema-scanner/warm/TATAELXSI.1m.json — SHA256 d8503a6d1ed780cc375585c1aa42983f8747250910e3c5ff0c8ca58219b5fb10
- data/ema-scanner/warm/TATAPOWER.1m.json — SHA256 95dd12f7cee97088663efe57e52b48ef83c876361e34c3b628697e752a3ca81c
- data/ema-scanner/warm/TATASTEEL.1m.json — SHA256 0c6a43c9d854c196d802b8254b66f81bc3fe765f2a52aa1be4feaf19c8e7151b
- data/ema-scanner/warm/TCS.1m.json — SHA256 d08a722257c944d138ff0f900e6baf657efb35b87f8e3fa03d31682f530dca87
- data/ema-scanner/warm/TECHM.1m.json — SHA256 98429a60270d91e7223d8648bf586f09dbab3ab140c11fa79b10bd6a03c3f718
- data/ema-scanner/warm/TIINDIA.1m.json — SHA256 798418353faf2d8b7d128c96b3dd6c3ccedca2381815bd529e39c7581d069427
- data/ema-scanner/warm/TITAN.1m.json — SHA256 2daeeea5fa536b713334687bfe86526ec0f45c58d1f5c330196b4a3c0bf4bf67
- data/ema-scanner/warm/TMPV.1m.json — SHA256 6d788e4dc3a579e9e2473178f11f353c4a75414e85de224f0d0cbcd92b4df172
- data/ema-scanner/warm/TORNTPHARM.1m.json — SHA256 fc9af5d93ac45d2a2e3a5696a0a18b65853c18f6e23b9f3e17ac37335a5cecf0
- data/ema-scanner/warm/TRENT.1m.json — SHA256 0cfe0ad503d4c01c7a6552aa643554a28dd517530ce613f65dd3c43cebaebf1d
- data/ema-scanner/warm/TVSMOTOR.1m.json — SHA256 b4ee7b9cb7324a09d090d5785e10a9f623520fde083b5058bafec02ee7059c0a
- data/ema-scanner/warm/UJJIVANSFB.1m.json — SHA256 46740866534e9fe5f2952293b68fa722a2c52a04b973a3f92a3f22e869fa8f17
- data/ema-scanner/warm/ULTRACEMCO.1m.json — SHA256 057c900b6c632b3a1eb609f08ecbb2f0a868b034f6a17519c7e68de2bfe0b39e
- data/ema-scanner/warm/UNIONBANK.1m.json — SHA256 73bb1ee0d47af8eaba44822138dbe9e2d622e4e1870eaa639548fc8fee7f4417
- data/ema-scanner/warm/UNITDSPR.1m.json — SHA256 2802b6847bddca30ce3e989ae6b641396a8065bb5adcc7d44fb32d0672818366
- data/ema-scanner/warm/UNOMINDA.1m.json — SHA256 e8fbc470b3905900eac47cdde5c4a1b23f67fa7e93453b820719bc82de75f1c1
- data/ema-scanner/warm/UPL.1m.json — SHA256 5d7a3d0558432059feb02ce3893b73cf95882a90e8ba35f3646fc284552081fc
- data/ema-scanner/warm/VBL.1m.json — SHA256 21d75c616ab8abf208e30469d78a8a22ed83785c01f9f6aac13482c1e55d2e1b
- data/ema-scanner/warm/VEDL.1m.json — SHA256 b2dc7b0fb412b8615683f86ee3ef96728374441ee27bc4c3bb01d0bc2a2ec9ed
- data/ema-scanner/warm/VMM.1m.json — SHA256 186180e50a69283ae1006f7ff65f2e6e35ba10a7f6c54d92c4fff17f4810ea8d
- data/ema-scanner/warm/VOLTAS.1m.json — SHA256 485a8ef821b69aeefe0982cab51b79df91d7b66fcf08465e1d689f57b7296c28
- data/ema-scanner/warm/WAAREEENER.1m.json — SHA256 be20f87519e33c8cc973d275de45ade3d614089f357008143de98e13722ef908
- data/ema-scanner/warm/WIPRO.1m.json — SHA256 d5e866bff3bc358a0cb79c558e9c1a88a1f92cd96c634631861ba5620e9d5fac
- data/ema-scanner/warm/YESBANK.1m.json — SHA256 9f3f866441dc475ee9e8d092a296a1ab607a9369bd8d6f46725d703d15b7d8d4
- data/ema-scanner/warm/ZYDUSLIFE.1m.json — SHA256 447155dfbc25bea814155ce2fa8ee9431c4f5470364d695642964e809378b2bd
