# રોજનો Stock Backtest Report

સમય: 08/11/2026, 21:54:41 IST | સમયગાળો: 2026-11-02 થી 2026-11-06

સ્થિતિ: **PRICE_REPLAY_COMPLETE_OPTION_PNL_UNAVAILABLE** · હાલના નિયમોથી જૂના dataનો અભ્યાસ · કોઈ trade નથી.

| દિવસ | Stocks | મળેલા 1m candles | અધૂરા minutes | EMA + ST matches | One-side ફેરફાર |
|---|---:|---:|---:|---:|---:|
| 2026-11-02 | 218/218 | 78480 | 0 | 2212 | 436 |
| 2026-11-03 | 218/218 | 78480 | 0 | 1930 | 328 |
| 2026-11-04 | 218/218 | 78480 | 0 | 2156 | 476 |
| 2026-11-05 | 218/218 | 78480 | 0 | 2283 | 372 |
| 2026-11-06 | 218/218 | 78480 | 0 | 2048 | 421 |

માપેલો સમય: 09:15–15:15 IST (1m candles 09:15–15:14). 15:15 પછીનો sampled tail વાપર્યો નથી; આખા 15:30 સુધીના sessionનો દાવો નથી.
Stocks = આ અભ્યાસના સમયગાળામાં સંપૂર્ણ ભાવ/volume coverageવાળા / અભ્યાસના સભ્યો. Membership અથવા warm-upની ખામી diagnosticsમાં અલગ છે.

| અભ્યાસ | પછીનો સમય | માપેલા / કુલ | દિશા પ્રમાણે સરેરાશ stock ફેરફાર |
|---|---:|---:|---:|
| EMA9/21 + ST10/2 | 9 મિનિટ | 10269/10629 | +0.005% |
| EMA9/21 + ST10/2 | 18 મિનિટ | 9946/10629 | +0.008% |
| One-side ફેરફાર | 9 મિનિટ | 1968/2033 | +0.001% |
| One-side ફેરફાર | 18 મિનિટ | 1922/2033 | +0.007% |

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
| Fewer than five of six closes move in the direction | 95200 |
| Fewer than four of six candles have directional highs and lows | 89902 |
| Movement efficiency is below 0.65 | 88096 |
| Last three closes are not on the directional side of VWAP | 48509 |
| EMA9/21 alignment and slopes do not confirm the direction | 42765 |
| Pullback exceeds 35% of the seven-candle range | 38774 |
| Six-step net movement is smaller than 0.5 ATR | 33780 |
| F&O eligibility timestamp is stale or invalid | 13952 |
| NO_CHASE: price has moved more than 4% from the session open | 5444 |
| Seven completed session candles are required | 2592 |
| NO_CHASE: price is more than 2 ATR from EMA9 | 2249 |
| No net directional movement | 1854 |
| Stock is in the current F&O ban list | 965 |

WAITના કારણો overlap થઈ શકે; આ અલગ-અલગ tradesની ગણતરી નથી.
મર્યાદા: downloaded REST candles પાછળથી સુધરેલા હોઈ શકે. મૂળ live alert પહોંચ્યો હતો તેનો આ પુરાવો નથી. Eligibility મળવાના સમય પહેલાં WAIT. હાલના entry/risk gatesની સંપૂર્ણ trade simulation નથી.

Excluded sessions: 2026-11-08 SPECIAL_SESSION_EXCLUDED; 2026-11-07 NON_TRADING_DAY
Input diagnostics: {"status":"COMPLETE_INPUTS","membership":[{"day":"2026-11-02","path":"data/fo-eligibility/2026-11-02.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-02T03:00:17.954Z"},{"day":"2026-11-03","path":"data/fo-eligibility/2026-11-03.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-03T05:15:27.405Z"},{"day":"2026-11-04","path":"data/fo-eligibility/2026-11-04.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-04T04:22:22.845Z"},{"day":"2026-11-05","path":"data/fo-eligibility/2026-11-05.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-05T03:23:48.360Z"},{"day":"2026-11-06","path":"data/fo-eligibility/2026-11-06.json","status":"VALID","errors":[],"symbols":218,"fetchedAt":"2026-11-06T04:52:46.065Z"}],"caches":[{"symbol":"360ONE","path":"data/ema-scanner/warm/360ONE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ABB","path":"data/ema-scanner/warm/ABB.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ABCAPITAL","path":"data/ema-scanner/warm/ABCAPITAL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ADANIENSOL","path":"data/ema-scanner/warm/ADANIENSOL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ADANIENT","path":"data/ema-scanner/warm/ADANIENT.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ADANIGREEN","path":"data/ema-scanner/warm/ADANIGREEN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ADANIPORTS","path":"data/ema-scanner/warm/ADANIPORTS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ADANIPOWER","path":"data/ema-scanner/warm/ADANIPOWER.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ALKEM","path":"data/ema-scanner/warm/ALKEM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"AMBER","path":"data/ema-scanner/warm/AMBER.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"AMBUJACEM","path":"data/ema-scanner/warm/AMBUJACEM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ANANDRATHI","path":"data/ema-scanner/warm/ANANDRATHI.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ANGELONE","path":"data/ema-scanner/warm/ANGELONE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"APLAPOLLO","path":"data/ema-scanner/warm/APLAPOLLO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"APOLLOHOSP","path":"data/ema-scanner/warm/APOLLOHOSP.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ASHOKLEY","path":"data/ema-scanner/warm/ASHOKLEY.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ASIANPAINT","path":"data/ema-scanner/warm/ASIANPAINT.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ASTRAL","path":"data/ema-scanner/warm/ASTRAL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ATHERENERG","path":"data/ema-scanner/warm/ATHERENERG.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"AUBANK","path":"data/ema-scanner/warm/AUBANK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"AUROPHARMA","path":"data/ema-scanner/warm/AUROPHARMA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"AXISBANK","path":"data/ema-scanner/warm/AXISBANK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BAJAJ-AUTO","path":"data/ema-scanner/warm/BAJAJ-AUTO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BAJAJFINSV","path":"data/ema-scanner/warm/BAJAJFINSV.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BAJFINANCE","path":"data/ema-scanner/warm/BAJFINANCE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BANDHANBNK","path":"data/ema-scanner/warm/BANDHANBNK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BANKBARODA","path":"data/ema-scanner/warm/BANKBARODA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BANKINDIA","path":"data/ema-scanner/warm/BANKINDIA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BDL","path":"data/ema-scanner/warm/BDL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BEL","path":"data/ema-scanner/warm/BEL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BHARATFORG","path":"data/ema-scanner/warm/BHARATFORG.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BHARTIARTL","path":"data/ema-scanner/warm/BHARTIARTL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BHEL","path":"data/ema-scanner/warm/BHEL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BIOCON","path":"data/ema-scanner/warm/BIOCON.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BLUESTARCO","path":"data/ema-scanner/warm/BLUESTARCO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BOSCHLTD","path":"data/ema-scanner/warm/BOSCHLTD.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BPCL","path":"data/ema-scanner/warm/BPCL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BRITANNIA","path":"data/ema-scanner/warm/BRITANNIA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"BSE","path":"data/ema-scanner/warm/BSE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"CAMS","path":"data/ema-scanner/warm/CAMS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"CANBK","path":"data/ema-scanner/warm/CANBK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"CDSL","path":"data/ema-scanner/warm/CDSL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"CGPOWER","path":"data/ema-scanner/warm/CGPOWER.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"CHOLAFIN","path":"data/ema-scanner/warm/CHOLAFIN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"CIPLA","path":"data/ema-scanner/warm/CIPLA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"COALINDIA","path":"data/ema-scanner/warm/COALINDIA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"COCHINSHIP","path":"data/ema-scanner/warm/COCHINSHIP.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"COFORGE","path":"data/ema-scanner/warm/COFORGE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"COLPAL","path":"data/ema-scanner/warm/COLPAL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"CONCOR","path":"data/ema-scanner/warm/CONCOR.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"COROMANDEL","path":"data/ema-scanner/warm/COROMANDEL.1m.json","status":"VALID","rows":3630,"errors":[]},{"symbol":"CROMPTON","path":"data/ema-scanner/warm/CROMPTON.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"CUB","path":"data/ema-scanner/warm/CUB.1m.json","status":"VALID","rows":3630,"errors":[]},{"symbol":"CUMMINSIND","path":"data/ema-scanner/warm/CUMMINSIND.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"DABUR","path":"data/ema-scanner/warm/DABUR.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"DATAPATTNS","path":"data/ema-scanner/warm/DATAPATTNS.1m.json","status":"VALID","rows":3630,"errors":[]},{"symbol":"DELHIVERY","path":"data/ema-scanner/warm/DELHIVERY.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"DIVISLAB","path":"data/ema-scanner/warm/DIVISLAB.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"DIXON","path":"data/ema-scanner/warm/DIXON.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"DLF","path":"data/ema-scanner/warm/DLF.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"DMART","path":"data/ema-scanner/warm/DMART.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"DRREDDY","path":"data/ema-scanner/warm/DRREDDY.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"EICHERMOT","path":"data/ema-scanner/warm/EICHERMOT.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ENRIN","path":"data/ema-scanner/warm/ENRIN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ETERNAL","path":"data/ema-scanner/warm/ETERNAL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"FEDERALBNK","path":"data/ema-scanner/warm/FEDERALBNK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"FORCEMOT","path":"data/ema-scanner/warm/FORCEMOT.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"FORTIS","path":"data/ema-scanner/warm/FORTIS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"GAIL","path":"data/ema-scanner/warm/GAIL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"GLENMARK","path":"data/ema-scanner/warm/GLENMARK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"GMRAIRPORT","path":"data/ema-scanner/warm/GMRAIRPORT.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"GODFRYPHLP","path":"data/ema-scanner/warm/GODFRYPHLP.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"GODREJCP","path":"data/ema-scanner/warm/GODREJCP.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"GODREJPROP","path":"data/ema-scanner/warm/GODREJPROP.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"GRASIM","path":"data/ema-scanner/warm/GRASIM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"GVT&D","path":"data/ema-scanner/warm/GVT_D.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HAL","path":"data/ema-scanner/warm/HAL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HAVELLS","path":"data/ema-scanner/warm/HAVELLS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HCLTECH","path":"data/ema-scanner/warm/HCLTECH.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HDFCAMC","path":"data/ema-scanner/warm/HDFCAMC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HDFCBANK","path":"data/ema-scanner/warm/HDFCBANK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HDFCLIFE","path":"data/ema-scanner/warm/HDFCLIFE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HEROMOTOCO","path":"data/ema-scanner/warm/HEROMOTOCO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HINDALCO","path":"data/ema-scanner/warm/HINDALCO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HINDPETRO","path":"data/ema-scanner/warm/HINDPETRO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HINDUNILVR","path":"data/ema-scanner/warm/HINDUNILVR.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HINDZINC","path":"data/ema-scanner/warm/HINDZINC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"HYUNDAI","path":"data/ema-scanner/warm/HYUNDAI.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ICICIBANK","path":"data/ema-scanner/warm/ICICIBANK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ICICIGI","path":"data/ema-scanner/warm/ICICIGI.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ICICILIFE","path":"data/ema-scanner/warm/ICICILIFE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"IDEA","path":"data/ema-scanner/warm/IDEA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"IDFCFIRSTB","path":"data/ema-scanner/warm/IDFCFIRSTB.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"IEX","path":"data/ema-scanner/warm/IEX.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"INDHOTEL","path":"data/ema-scanner/warm/INDHOTEL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"INDIANB","path":"data/ema-scanner/warm/INDIANB.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"INDIGO","path":"data/ema-scanner/warm/INDIGO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"INDUSINDBK","path":"data/ema-scanner/warm/INDUSINDBK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"INDUSTOWER","path":"data/ema-scanner/warm/INDUSTOWER.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"INFY","path":"data/ema-scanner/warm/INFY.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"INOXWIND","path":"data/ema-scanner/warm/INOXWIND.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"IOC","path":"data/ema-scanner/warm/IOC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"IREDA","path":"data/ema-scanner/warm/IREDA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"IRFC","path":"data/ema-scanner/warm/IRFC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ITC","path":"data/ema-scanner/warm/ITC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"JINDALSTEL","path":"data/ema-scanner/warm/JINDALSTEL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"JIOFIN","path":"data/ema-scanner/warm/JIOFIN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"JSWENERGY","path":"data/ema-scanner/warm/JSWENERGY.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"JSWSTEEL","path":"data/ema-scanner/warm/JSWSTEEL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"JUBLFOOD","path":"data/ema-scanner/warm/JUBLFOOD.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"KALYANKJIL","path":"data/ema-scanner/warm/KALYANKJIL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"KARURVYSYA","path":"data/ema-scanner/warm/KARURVYSYA.1m.json","status":"VALID","rows":3630,"errors":[]},{"symbol":"KAYNES","path":"data/ema-scanner/warm/KAYNES.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"KEI","path":"data/ema-scanner/warm/KEI.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"KFINTECH","path":"data/ema-scanner/warm/KFINTECH.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"KOTAKBANK","path":"data/ema-scanner/warm/KOTAKBANK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"KPITTECH","path":"data/ema-scanner/warm/KPITTECH.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"LAURUSLABS","path":"data/ema-scanner/warm/LAURUSLABS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"LICHSGFIN","path":"data/ema-scanner/warm/LICHSGFIN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"LICI","path":"data/ema-scanner/warm/LICI.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"LODHA","path":"data/ema-scanner/warm/LODHA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"LT","path":"data/ema-scanner/warm/LT.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"LTF","path":"data/ema-scanner/warm/LTF.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"LTM","path":"data/ema-scanner/warm/LTM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"LUPIN","path":"data/ema-scanner/warm/LUPIN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"M&M","path":"data/ema-scanner/warm/M_M.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MAHABANK","path":"data/ema-scanner/warm/MAHABANK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MANAPPURAM","path":"data/ema-scanner/warm/MANAPPURAM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MANKIND","path":"data/ema-scanner/warm/MANKIND.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MARICO","path":"data/ema-scanner/warm/MARICO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MARUTI","path":"data/ema-scanner/warm/MARUTI.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MAXHEALTH","path":"data/ema-scanner/warm/MAXHEALTH.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MAZDOCK","path":"data/ema-scanner/warm/MAZDOCK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MCX","path":"data/ema-scanner/warm/MCX.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MFSL","path":"data/ema-scanner/warm/MFSL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MOTHERSON","path":"data/ema-scanner/warm/MOTHERSON.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MOTILALOFS","path":"data/ema-scanner/warm/MOTILALOFS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MPHASIS","path":"data/ema-scanner/warm/MPHASIS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"MUTHOOTFIN","path":"data/ema-scanner/warm/MUTHOOTFIN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"NAM-INDIA","path":"data/ema-scanner/warm/NAM-INDIA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"NATIONALUM","path":"data/ema-scanner/warm/NATIONALUM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"NAUKRI","path":"data/ema-scanner/warm/NAUKRI.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"NAVINFLUOR","path":"data/ema-scanner/warm/NAVINFLUOR.1m.json","status":"VALID","rows":3630,"errors":[]},{"symbol":"NBCC","path":"data/ema-scanner/warm/NBCC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"NESTLEIND","path":"data/ema-scanner/warm/NESTLEIND.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"NHPC","path":"data/ema-scanner/warm/NHPC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"NMDC","path":"data/ema-scanner/warm/NMDC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"NTPC","path":"data/ema-scanner/warm/NTPC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"NYKAA","path":"data/ema-scanner/warm/NYKAA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"OBEROIRLTY","path":"data/ema-scanner/warm/OBEROIRLTY.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"OFSS","path":"data/ema-scanner/warm/OFSS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"OIL","path":"data/ema-scanner/warm/OIL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ONGC","path":"data/ema-scanner/warm/ONGC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PAGEIND","path":"data/ema-scanner/warm/PAGEIND.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PATANJALI","path":"data/ema-scanner/warm/PATANJALI.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PAYTM","path":"data/ema-scanner/warm/PAYTM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PERSISTENT","path":"data/ema-scanner/warm/PERSISTENT.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PETRONET","path":"data/ema-scanner/warm/PETRONET.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PFC","path":"data/ema-scanner/warm/PFC.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PGEL","path":"data/ema-scanner/warm/PGEL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PHOENIXLTD","path":"data/ema-scanner/warm/PHOENIXLTD.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PIDILITIND","path":"data/ema-scanner/warm/PIDILITIND.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PIIND","path":"data/ema-scanner/warm/PIIND.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PNB","path":"data/ema-scanner/warm/PNB.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PNBHOUSING","path":"data/ema-scanner/warm/PNBHOUSING.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"POLICYBZR","path":"data/ema-scanner/warm/POLICYBZR.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"POLYCAB","path":"data/ema-scanner/warm/POLYCAB.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"POWERGRID","path":"data/ema-scanner/warm/POWERGRID.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"POWERINDIA","path":"data/ema-scanner/warm/POWERINDIA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PREMIERENE","path":"data/ema-scanner/warm/PREMIERENE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"PRESTIGE","path":"data/ema-scanner/warm/PRESTIGE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"RADICO","path":"data/ema-scanner/warm/RADICO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"RBLBANK","path":"data/ema-scanner/warm/RBLBANK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"RECLTD","path":"data/ema-scanner/warm/RECLTD.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"RELIANCE","path":"data/ema-scanner/warm/RELIANCE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"RVNL","path":"data/ema-scanner/warm/RVNL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SAGILITY","path":"data/ema-scanner/warm/SAGILITY.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SAIL","path":"data/ema-scanner/warm/SAIL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SBICARD","path":"data/ema-scanner/warm/SBICARD.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SBILIFE","path":"data/ema-scanner/warm/SBILIFE.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SBIN","path":"data/ema-scanner/warm/SBIN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SHREECEM","path":"data/ema-scanner/warm/SHREECEM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SHRIRAMFIN","path":"data/ema-scanner/warm/SHRIRAMFIN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SIEMENS","path":"data/ema-scanner/warm/SIEMENS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SOLARINDS","path":"data/ema-scanner/warm/SOLARINDS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SONACOMS","path":"data/ema-scanner/warm/SONACOMS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SRF","path":"data/ema-scanner/warm/SRF.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SUNPHARMA","path":"data/ema-scanner/warm/SUNPHARMA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SUPREMEIND","path":"data/ema-scanner/warm/SUPREMEIND.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SUZLON","path":"data/ema-scanner/warm/SUZLON.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SWIGGY","path":"data/ema-scanner/warm/SWIGGY.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"SYRMA","path":"data/ema-scanner/warm/SYRMA.1m.json","status":"VALID","rows":3630,"errors":[]},{"symbol":"TATACONSUM","path":"data/ema-scanner/warm/TATACONSUM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TATAELXSI","path":"data/ema-scanner/warm/TATAELXSI.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TATAPOWER","path":"data/ema-scanner/warm/TATAPOWER.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TATASTEEL","path":"data/ema-scanner/warm/TATASTEEL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TCS","path":"data/ema-scanner/warm/TCS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TECHM","path":"data/ema-scanner/warm/TECHM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TIINDIA","path":"data/ema-scanner/warm/TIINDIA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TITAN","path":"data/ema-scanner/warm/TITAN.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TMPV","path":"data/ema-scanner/warm/TMPV.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TORNTPHARM","path":"data/ema-scanner/warm/TORNTPHARM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TRENT","path":"data/ema-scanner/warm/TRENT.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"TVSMOTOR","path":"data/ema-scanner/warm/TVSMOTOR.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"UJJIVANSFB","path":"data/ema-scanner/warm/UJJIVANSFB.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ULTRACEMCO","path":"data/ema-scanner/warm/ULTRACEMCO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"UNIONBANK","path":"data/ema-scanner/warm/UNIONBANK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"UNITDSPR","path":"data/ema-scanner/warm/UNITDSPR.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"UNOMINDA","path":"data/ema-scanner/warm/UNOMINDA.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"UPL","path":"data/ema-scanner/warm/UPL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"VBL","path":"data/ema-scanner/warm/VBL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"VEDL","path":"data/ema-scanner/warm/VEDL.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"VMM","path":"data/ema-scanner/warm/VMM.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"VOLTAS","path":"data/ema-scanner/warm/VOLTAS.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"WAAREEENER","path":"data/ema-scanner/warm/WAAREEENER.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"WIPRO","path":"data/ema-scanner/warm/WIPRO.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"YESBANK","path":"data/ema-scanner/warm/YESBANK.1m.json","status":"VALID","rows":3600,"errors":[]},{"symbol":"ZYDUSLIFE","path":"data/ema-scanner/warm/ZYDUSLIFE.1m.json","status":"VALID","rows":3600,"errors":[]}],"warnings":["Historical caches do not prove live availability; coverage and signal validation belong to replay.","OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification."]}

Bot health checks: 8; બધા સફળ: હા. Source hash અને runtime boot અલગ પુરાવા છે.
Evidence ID: e6f66df7d8b822081c5788fcd6cbd1c1ac2111c86e2ba6f71417a408a067a498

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
- data/fo-eligibility/2026-11-02.json — SHA256 855ec036107023f9992de3e017cbbdc981eb4f5391fe6e761f4457bead40a996
- data/fo-eligibility/2026-11-03.json — SHA256 26d6dee3c8cb8a087aeda060af916d37084c3260787c854a3a61088c1385b69d
- data/fo-eligibility/2026-11-04.json — SHA256 2b173d7ff557e43c39e6c04be01dda22f674a81e2eb62cc4c608077de84a9940
- data/fo-eligibility/2026-11-05.json — SHA256 59f085166ad9340072b5513b004fa355fc63c24bcd9ba6ff9258899814c06db3
- data/fo-eligibility/2026-11-06.json — SHA256 c778864da2d978eb2a1839a072014d068eb3803dfceef2416c8029a518c4d535
- data/ema-scanner/warm/360ONE.1m.json — SHA256 f350b84858376e2860ac93271106ef85e1cc1e5522c47b3147589161b1760d05
- data/ema-scanner/warm/ABB.1m.json — SHA256 5fd866b1dfaf5c26e612322d53a2013f93100ffc26ce2411173595593b3a9d4d
- data/ema-scanner/warm/ABCAPITAL.1m.json — SHA256 802f94642de4cfdd834b5be98a06e72355985ee191a89be6ea7177d0624f4222
- data/ema-scanner/warm/ADANIENSOL.1m.json — SHA256 981d4a051ff9253b3f52df6f2522c0f78129d1311314d673edf00b6728aee1dc
- data/ema-scanner/warm/ADANIENT.1m.json — SHA256 9d37329cab8877e69c44cc1ce13b6941e0884d9ef2ae5d492c30124b52c339e7
- data/ema-scanner/warm/ADANIGREEN.1m.json — SHA256 09bd8bec601dba772b4a397bb2aa72e40bfaf4a1ab47483d24306fe7dcc566c8
- data/ema-scanner/warm/ADANIPORTS.1m.json — SHA256 41eb4d3cf6eb1392b2f5fe0e0ed162c7756f6b2e50ee1868f87ca76107966610
- data/ema-scanner/warm/ADANIPOWER.1m.json — SHA256 ec2173c6e7f0cd9c5372557c2e41b0f3462414c90347d7b59efe740528e384b4
- data/ema-scanner/warm/ALKEM.1m.json — SHA256 6474423cc046df95b7c7c4d2bd048c0a8a4a9810877b037a1eef2893af6c105a
- data/ema-scanner/warm/AMBER.1m.json — SHA256 d76731067fb49f71f1e074b0e2a4c5834ed8a4c01285c09d6ec37f984a793dd5
- data/ema-scanner/warm/AMBUJACEM.1m.json — SHA256 df9463205a90b761297138c937d8cfb44b1e4a29d2d0c5714dfd957d10453a1d
- data/ema-scanner/warm/ANANDRATHI.1m.json — SHA256 d3e062d5bef87f6967adc0b9e75fc1cee4de0c67308cf2ae0fec471db62b32a3
- data/ema-scanner/warm/ANGELONE.1m.json — SHA256 fdd4bf477e9eeb89f57b4e677925d736d5b99e79501cf44f9028586f8e0c2d7a
- data/ema-scanner/warm/APLAPOLLO.1m.json — SHA256 78ba4633401af3e2c6edbf23b8ffda0ce2801d03eb542657d440a58fe5d0ef43
- data/ema-scanner/warm/APOLLOHOSP.1m.json — SHA256 5a744fadf1ecfba945a6df2452f9937a81e200af8888584c49a6060dd7e4b5ff
- data/ema-scanner/warm/ASHOKLEY.1m.json — SHA256 b148b65b07a4b49e3ef9d13cf07921b649828cabf0b59d8d71863597742c9d62
- data/ema-scanner/warm/ASIANPAINT.1m.json — SHA256 caff5aba1f7cba549802d5d154aad85243ec03410bffac1178589f4951ab4be7
- data/ema-scanner/warm/ASTRAL.1m.json — SHA256 3e69ce394408eee60a90feb28de828b67a470ce6eb6a940102d8995944aa6111
- data/ema-scanner/warm/ATHERENERG.1m.json — SHA256 6645da835fb309021fc7a2043df6874af66003f9a313eeaaa1d83049ae05ba1a
- data/ema-scanner/warm/AUBANK.1m.json — SHA256 cedcf931be66fd7b4ce2a80431bbad71b14cdcf336c57f64d96ff10be745efa5
- data/ema-scanner/warm/AUROPHARMA.1m.json — SHA256 5c96123df09c5ef454f945655e34362d8f266d1202b3459e6596a2629b54a8b6
- data/ema-scanner/warm/AXISBANK.1m.json — SHA256 8fb32980c02a18b320d92679dca454309b3a8332fb354ac0f146387c40316226
- data/ema-scanner/warm/BAJAJ-AUTO.1m.json — SHA256 fd412b830103f08cedf7d88462da519485f3afdafebc10c474f1c7eb4b9fae82
- data/ema-scanner/warm/BAJAJFINSV.1m.json — SHA256 29c7b326e79018b9364fb410754ac6e90e7eaaad9e062be6f60a119f8bfdcf28
- data/ema-scanner/warm/BAJFINANCE.1m.json — SHA256 741f6015847d757fd3f45cff5a11e6f1db3cf9b70c20a89a041d5d6c20914fa9
- data/ema-scanner/warm/BANDHANBNK.1m.json — SHA256 bf61fb974bdc30d714f166c76e837a79f474bbc08340002b5315c6ac37a036e2
- data/ema-scanner/warm/BANKBARODA.1m.json — SHA256 15d3edead3595ac5070ab9be2f1407ab6a1a34965341d2969c1d0054f768c2cd
- data/ema-scanner/warm/BANKINDIA.1m.json — SHA256 cacba5727c33b3e892fef4477086e5ec3b23d867b9ad7efd8f390c9267cc19d0
- data/ema-scanner/warm/BDL.1m.json — SHA256 e2ec8b3bef77f4a5eb1fa2e734782fcf7361fc77f52a2dbe6a5bc60433c39e45
- data/ema-scanner/warm/BEL.1m.json — SHA256 2601c9c9e33bfc015c6b90299ae4575c3df66eab1a12dfb30747746c28efc98b
- data/ema-scanner/warm/BHARATFORG.1m.json — SHA256 1d82bee85d8af6f7fb30ad13ff5bc43f38f1b931afc09d9c9219ae920f856d6e
- data/ema-scanner/warm/BHARTIARTL.1m.json — SHA256 000bec4cf35edc6587ef725d288d78bceb6d6dc399b804a10bafdfeaf297c4ae
- data/ema-scanner/warm/BHEL.1m.json — SHA256 882beb3cdb45a469de82b29c1c78f0170dbb6381e4b66b447dc111de338356c3
- data/ema-scanner/warm/BIOCON.1m.json — SHA256 e57399f52ded990a0199375053990fffd6220e16832956f096dfe1c0e250fa39
- data/ema-scanner/warm/BLUESTARCO.1m.json — SHA256 84480b4f37fed6ce2736f5e7c89e3495e5d693ae7052c72d8e8740f6c2cf29e8
- data/ema-scanner/warm/BOSCHLTD.1m.json — SHA256 1bf0377a3d761a8d2ca52b9aea4935f0e0ec519e252c0fdcc94d80f5f715559e
- data/ema-scanner/warm/BPCL.1m.json — SHA256 40dddc6189d8edf5a2d91baff0a41cd60eb92420466c993af025e6d86edc4a01
- data/ema-scanner/warm/BRITANNIA.1m.json — SHA256 441b78fced043b208cbe33683676f48b2056ec9af5fb8796289f8df1597217b8
- data/ema-scanner/warm/BSE.1m.json — SHA256 baea8f285e8d826ad2145c0ee0dbfcc6ee4b6eb22b2a8a17bd3ae266375f16a0
- data/ema-scanner/warm/CAMS.1m.json — SHA256 55c73c38c6751ce3d6df634f58e999e2ed057ce077fa8af1d8c1dacd5d935375
- data/ema-scanner/warm/CANBK.1m.json — SHA256 9d4789c715aad0eaa1430ff8d480ccefb3b29c2a86279f34cefbbdbf52dd609d
- data/ema-scanner/warm/CDSL.1m.json — SHA256 1d93919c2c5d0fe5353171e9f9da86689444ad7d2c00e258449d746578c5ff96
- data/ema-scanner/warm/CGPOWER.1m.json — SHA256 84ecb5387175912881e0e4f13bedf94250d97945088192d6950977d9962e9b58
- data/ema-scanner/warm/CHOLAFIN.1m.json — SHA256 1f2667ad57de1cd4a4987c6313d78305bc1ddb0a549ad97f1fe462a5050d590c
- data/ema-scanner/warm/CIPLA.1m.json — SHA256 0b0aa57e23b28f9aabd50c83cc6ae6605a0b49cc847f040399a959a3a77e9855
- data/ema-scanner/warm/COALINDIA.1m.json — SHA256 da0bdca70010663b83d31d1c7c63f1695241f64bc641462f3887fe6034f4fb9a
- data/ema-scanner/warm/COCHINSHIP.1m.json — SHA256 9802c26fd4294d682b968ae3b8d880174f6da2d7094b71dec5fb96c87e6e5aef
- data/ema-scanner/warm/COFORGE.1m.json — SHA256 13f0d837b068e707b464b1e1d1cf1a25246169d5d22002b6cf4b789478572d13
- data/ema-scanner/warm/COLPAL.1m.json — SHA256 2d97f63db987531e0f8dafec0b76ea56df6c3ceca6206c2b29af6028ba9d75a5
- data/ema-scanner/warm/CONCOR.1m.json — SHA256 e1fdf47e46b4116a427a7c64d232df2a700a9aa20407308c5820b8cf519105aa
- data/ema-scanner/warm/COROMANDEL.1m.json — SHA256 1bd3a6068c58288f9538e444b45f49e6ae35e7e1a55be7524741b646a1609598
- data/ema-scanner/warm/CROMPTON.1m.json — SHA256 971712ac8e0bb6c8b43de3c60732ad607858b0516cf00db5f0a577ff786e2e2b
- data/ema-scanner/warm/CUB.1m.json — SHA256 bc25fc122e3c08eb0b15be7ccde6916824b4e56994c24ee8b8be5a7103cafced
- data/ema-scanner/warm/CUMMINSIND.1m.json — SHA256 82a7781b349c82ca3de9a955cf686f327db556bbbb14f8c3d920eaa864f96025
- data/ema-scanner/warm/DABUR.1m.json — SHA256 e76ae14f3a16b77fea22c0508077855fd5183e02574d79632474a31c9b67ccc7
- data/ema-scanner/warm/DATAPATTNS.1m.json — SHA256 a4461dba3f0c4bc3ce305116f8c4e00c15ccfffb9eeac3aa98e9195d2a061eab
- data/ema-scanner/warm/DELHIVERY.1m.json — SHA256 a1dc893eceb371e519669b52945d092617f99988e6dca542ddc9897f9b6b331e
- data/ema-scanner/warm/DIVISLAB.1m.json — SHA256 36c1eaaf662d7115cbf32d70fff5964a683d690ee0588ed96ebef6753e1e84c9
- data/ema-scanner/warm/DIXON.1m.json — SHA256 c57869b3d492781d9f0d623a616e39bdcbf435b151f50c1c14ace00851a89eeb
- data/ema-scanner/warm/DLF.1m.json — SHA256 4559d0a459c98c5ab8a6cccaed8428153170cb3e5d5577d1e0d4a9886315adc5
- data/ema-scanner/warm/DMART.1m.json — SHA256 2272f53608e0651922dc90137b21a4b3b076202b0964ffe2bb2217197ec6dc07
- data/ema-scanner/warm/DRREDDY.1m.json — SHA256 c7cd820c2a8657c7a1d9c250ca7d661270427abd2a3c4801e0576b08ff0b34b3
- data/ema-scanner/warm/EICHERMOT.1m.json — SHA256 7f17cfc1c1d747401145da895b7bcff21c881a566e2f5ea951adac4c81d5a2e5
- data/ema-scanner/warm/ENRIN.1m.json — SHA256 b095058970db4e8ab9eb7503295379d5f613f30dd391c01d77f5cd544e74e5ea
- data/ema-scanner/warm/ETERNAL.1m.json — SHA256 b55254d80b02f6e30a7f2b95bc9222ade50865c305514df02424ac56520f0bd2
- data/ema-scanner/warm/FEDERALBNK.1m.json — SHA256 ee40d0a6ad9ceddf5fe9e361a937a3b80384a321ebbe5e57c1e6e2bdda21cf77
- data/ema-scanner/warm/FORCEMOT.1m.json — SHA256 9856f3f0ec64b383fb415fcdff9d10200e6c3cc94146906be6cb05f746c519c0
- data/ema-scanner/warm/FORTIS.1m.json — SHA256 bcd8c3655fb254f7c7dfc020c1671f3a357dc971e98bfc553a8cdb0218a02eef
- data/ema-scanner/warm/GAIL.1m.json — SHA256 1bcfeeda55aa4acc73c3c8b5fa9a5a454dc7cef70927bd2b03b0c2cf61eaee7b
- data/ema-scanner/warm/GLENMARK.1m.json — SHA256 d049b833716e79d29bc5dcba7a5335bcca061e1e66cff0eb052c32ea6bbd9e8e
- data/ema-scanner/warm/GMRAIRPORT.1m.json — SHA256 baffc33e03bae4ad04793fa221bf87deb371fac3942863d9405992b230304fd4
- data/ema-scanner/warm/GODFRYPHLP.1m.json — SHA256 055604cc480d0bb134ebf0d51c1ff1b3f52d99ba0f8ce2787cbb51cc727bf60a
- data/ema-scanner/warm/GODREJCP.1m.json — SHA256 1a3afe5e31541e3f41389b05216ddd799ee2fa505fd3c1c8f652720948a55e51
- data/ema-scanner/warm/GODREJPROP.1m.json — SHA256 632137d208a3fb6c07b03f6ae1f8980611f1128f5d4bd42e2d6693ce5e61f1ed
- data/ema-scanner/warm/GRASIM.1m.json — SHA256 b2de102a1a8074d4a9937108272a010e3d12c51f59638beb9f5a9bc72ef69796
- data/ema-scanner/warm/GVT_D.1m.json — SHA256 33a8f5be2c38317f249b53411e6d5b5068b89968773576c299e15737ccbe198d
- data/ema-scanner/warm/HAL.1m.json — SHA256 805f09b9118de4c08f877fac17f73fa4a1cd8d5917233564e48d82d2a652d721
- data/ema-scanner/warm/HAVELLS.1m.json — SHA256 a95b9125f6dc1b696bbaa406560e9614b98a40a9ad0efc897adc00a79ad1a62a
- data/ema-scanner/warm/HCLTECH.1m.json — SHA256 0da61ee4be6d722acb1ea2f41cc81c916a6ec11eb380cc8869911846d153a8fa
- data/ema-scanner/warm/HDFCAMC.1m.json — SHA256 40d5d97aee8efb1fbd996ead9448e0a2bcdfcdc57d9c419c891899da0b3fb93b
- data/ema-scanner/warm/HDFCBANK.1m.json — SHA256 5f1f290e6b924358fa294ea5aff2df193f0fdddd3c97aa6de8cfe1340ebfc88f
- data/ema-scanner/warm/HDFCLIFE.1m.json — SHA256 1f464aeea745de7a46974351fd6f1da1137ecf9189562c50ecb1a34c25b7601a
- data/ema-scanner/warm/HEROMOTOCO.1m.json — SHA256 5efaeeb264ca3d7aff5177802d97054f427c10ac071e2d49bc08a2545130a398
- data/ema-scanner/warm/HINDALCO.1m.json — SHA256 bfa096d4ef25dc0b36b0ecfb2fd35627ad2cc8b740a0a5b1451c5e98c6042c9b
- data/ema-scanner/warm/HINDPETRO.1m.json — SHA256 8ebef80b8f7bb16263f93d096fb06e94ecedbac1b6231b7216536b44ac74c5f8
- data/ema-scanner/warm/HINDUNILVR.1m.json — SHA256 39287ecb44a74a9ff693e5e37e5b7f00b652e426fa27dd71969a1445f98d6928
- data/ema-scanner/warm/HINDZINC.1m.json — SHA256 6ca49349f8f42b25a75b692633a11cc0b6b51c386af4b7977b266bc4973fdfaa
- data/ema-scanner/warm/HYUNDAI.1m.json — SHA256 3df1c30cd2fe71c97b07e6ec19950798c1313ecaddc617d4998b3f4c6804c149
- data/ema-scanner/warm/ICICIBANK.1m.json — SHA256 bc3902cee6cc4c6af216449f4500cdb71f116b290ce32200e20d7ebe93fed30f
- data/ema-scanner/warm/ICICIGI.1m.json — SHA256 98543f67481cb6d29e6aee7b6f7540322d42f6eaa7ef3723deb4a0bf3177b020
- data/ema-scanner/warm/ICICILIFE.1m.json — SHA256 ebdca022f6a217a9887ccdadc700c9b47cc52100ddd0b7f36caef9ac2327e987
- data/ema-scanner/warm/IDEA.1m.json — SHA256 fa05ea774b672ddaf9eca1701bbe93ba467ab89a59cdf2ee8df0f6c0499b8937
- data/ema-scanner/warm/IDFCFIRSTB.1m.json — SHA256 dde321c89beaa11a66fc881160d98f0accdb29d7bad62623b4b15ce5341bb5c9
- data/ema-scanner/warm/IEX.1m.json — SHA256 ebf31fe4bbec9b0df7136386f2234079546820509ae262275029757311d9b604
- data/ema-scanner/warm/INDHOTEL.1m.json — SHA256 276f702be83a20945869d9f445423f6167dc1bb2ae10d54ad315a3768dfd4ec2
- data/ema-scanner/warm/INDIANB.1m.json — SHA256 f37be75c17ee2943489cb5d2b9b06c34333061ae3bbd66427dafd0e96a004287
- data/ema-scanner/warm/INDIGO.1m.json — SHA256 9f5f78424b901125a2711b7822398bb6d38c2baab914023faa8128afad199803
- data/ema-scanner/warm/INDUSINDBK.1m.json — SHA256 7ee58e83e7473f266ad9ce864a0a67b6efea299685787749182e08dd17d282e1
- data/ema-scanner/warm/INDUSTOWER.1m.json — SHA256 a484d3f764e05acfbf488577b57b2c68f046b819b3550c5d42f7060b52846562
- data/ema-scanner/warm/INFY.1m.json — SHA256 03422280c4fd81f0fc75044717b49f7572a5d492d4d14d11a99b1f228712d8a3
- data/ema-scanner/warm/INOXWIND.1m.json — SHA256 14fb09b0475c4efb027a280dac3fe4303b03429227d1802dcdc31b202f932498
- data/ema-scanner/warm/IOC.1m.json — SHA256 bc05aba4b52bd86ec6b878ce828df18aa5c7a7aab250db4af7b74f726e216632
- data/ema-scanner/warm/IREDA.1m.json — SHA256 ca5b09153bf427cc04f4444fc03e55716169e539648cf5b4db895c9a573103c5
- data/ema-scanner/warm/IRFC.1m.json — SHA256 97c3fa5b39a4bf6bc0b5d65e3af2b37e8807845dfbab9be75002f39a3f8fe507
- data/ema-scanner/warm/ITC.1m.json — SHA256 17fa41005d4abf4ef43d6697b13b6c0d36b404e0f0b80231d397f3b1016baa4e
- data/ema-scanner/warm/JINDALSTEL.1m.json — SHA256 e66a7f5f62e43b2b733f46e17fca55dacb6aa8de12650301f25830cf5eea9153
- data/ema-scanner/warm/JIOFIN.1m.json — SHA256 189c3a6c6600d3067a17e3588c8e5567ca822a6fa34c69e869fe85fb85bc7a89
- data/ema-scanner/warm/JSWENERGY.1m.json — SHA256 bfaca625244b7beb273f980cfe26bf44be603c91ec6cfb7fb9bd429f380d77fc
- data/ema-scanner/warm/JSWSTEEL.1m.json — SHA256 032ea4b959611eec5aec75f28e46929e633f6fe0af6722abf712b9279352d0cd
- data/ema-scanner/warm/JUBLFOOD.1m.json — SHA256 fd48cac60629dc11e8316872d876e73cb227bbe13b61ca911893c15042e03893
- data/ema-scanner/warm/KALYANKJIL.1m.json — SHA256 26dc24ee9973faecc143436f08cddb0a3a2f220e09d191daad32f368ff1cc15f
- data/ema-scanner/warm/KARURVYSYA.1m.json — SHA256 49b102ad7e11a51ebe766737607eda7a1afb4838914ed5b52f60aa901fb12f05
- data/ema-scanner/warm/KAYNES.1m.json — SHA256 87dc93d68cc75bedd5896d6fbb541247b32d18c2696c3fa37cd951de6391b8f6
- data/ema-scanner/warm/KEI.1m.json — SHA256 03bd28841aed0fdd1e688193421788c29a3c9148dcf337cbedf55ec4261b19ce
- data/ema-scanner/warm/KFINTECH.1m.json — SHA256 58c955f7c9e8e243b04638c5a296678aede7e5c63fcbaa3723a9efe403899e76
- data/ema-scanner/warm/KOTAKBANK.1m.json — SHA256 d2e5d8b651d37fb9c8caec0054f08efa49cbe9149d4d44e3cfb594c47c7f2a39
- data/ema-scanner/warm/KPITTECH.1m.json — SHA256 d00c9ab3d3e320a5d9b28338147735818cec6bd9d6d99f91728e1ab9dbeb74f9
- data/ema-scanner/warm/LAURUSLABS.1m.json — SHA256 cfbd33b8a5ff18a697fb99f92e9681382142914ad0fe1f73f06cd6d001c532ff
- data/ema-scanner/warm/LICHSGFIN.1m.json — SHA256 7ba87841a9b373d04adbeec29324cd6683d7ab8744a3a524dee8e9c168b0d360
- data/ema-scanner/warm/LICI.1m.json — SHA256 48990274cae0b91b57f552438b767f199a5d8022c0764d5790386fba164f6eca
- data/ema-scanner/warm/LODHA.1m.json — SHA256 726c5a4077ad9896fbd057ce598f8bcfa25047b3165be2a4db5beeb06315f094
- data/ema-scanner/warm/LT.1m.json — SHA256 592fc0d0a9e00c22e0ec3ed5c13fc0a1707b5eee57e2758e662af50ce5034d86
- data/ema-scanner/warm/LTF.1m.json — SHA256 9c9226f89803da0967c5d764e7973882c350e9efc9339d6900e0d84e35193e40
- data/ema-scanner/warm/LTM.1m.json — SHA256 1ad84e0ccc56510e27bad66fcb22589a3697ed68a333038d837a9aa8bc5cb333
- data/ema-scanner/warm/LUPIN.1m.json — SHA256 af8bc1d8cfe4829735906f75cef198f84075e76ea3bfb2e9e226630188d83059
- data/ema-scanner/warm/M_M.1m.json — SHA256 4f667821641e3ba4918a6acad94e2e805a62721b8dc7398d1313ec7159943be0
- data/ema-scanner/warm/MAHABANK.1m.json — SHA256 924eb31faa9726d67f3063d9a8a728808cb85d80b0d0c85b8ebb51c169ff0611
- data/ema-scanner/warm/MANAPPURAM.1m.json — SHA256 dbe36606a07ec661af9307c011d28d6aa8f68940e21f5559735eda72bbc59878
- data/ema-scanner/warm/MANKIND.1m.json — SHA256 ed135c012108bf42bf132edbe76f74e5c4ef4f99db6bc52b874f36bc1b148192
- data/ema-scanner/warm/MARICO.1m.json — SHA256 3542bc86af39d42d323de1a76e7cacb2df345e1f5d3a08dd6a5d9d6346739157
- data/ema-scanner/warm/MARUTI.1m.json — SHA256 e10a8738cbf4cc90e2bab6ee8008e2c0a9d899f6bf63e058639e155b0afad08a
- data/ema-scanner/warm/MAXHEALTH.1m.json — SHA256 18c09f875cd30df59d4a0a0f8eb399c247e019662ae5071bc5174dedd2aaa8ce
- data/ema-scanner/warm/MAZDOCK.1m.json — SHA256 ded9d6c4c684edc9ba0947a945b378d52a3bb74e03902d22afb41e20d0563ec6
- data/ema-scanner/warm/MCX.1m.json — SHA256 03a43c3720ddd1b110aa3972e86c4b8f3cbd7b774119bb77572f9b20471cb3a2
- data/ema-scanner/warm/MFSL.1m.json — SHA256 f8c33098c8c78599a3e7500c0076f3523b5bcea4edbd7d078a84c9a57f038d5a
- data/ema-scanner/warm/MOTHERSON.1m.json — SHA256 281393378a41e88c9552223109f5c13a76402492443f09234884a625f1998677
- data/ema-scanner/warm/MOTILALOFS.1m.json — SHA256 826915415fcd39a00882636a04289beb993a65a83f8f363ec5d55597e9fec7fd
- data/ema-scanner/warm/MPHASIS.1m.json — SHA256 54ea587a1ec848665b70bba8294abaaf4e8c18e3b7d8309c6418031d57bde274
- data/ema-scanner/warm/MUTHOOTFIN.1m.json — SHA256 20d1295df90a353e9738ed1f1d7e07ef4bc00ae6ea40c4ef55ce9fd41df7224a
- data/ema-scanner/warm/NAM-INDIA.1m.json — SHA256 d74d0678e1d5e5c8729b945db9f918ae6306687281423f86cc9ba39e34f4cb08
- data/ema-scanner/warm/NATIONALUM.1m.json — SHA256 d1c2bbeb5292a0bb8427aeff0c4e50fbd0ef9d91f0990519d866a2dc14379d0e
- data/ema-scanner/warm/NAUKRI.1m.json — SHA256 e93e7a67ef2d52170aa0890ede20a700b2e4e7084d5a439377b050b7623c844b
- data/ema-scanner/warm/NAVINFLUOR.1m.json — SHA256 adb78c2c689a5cea44d3a7a18c3187af55829fa58d90d4ef605a4b95b6c6d875
- data/ema-scanner/warm/NBCC.1m.json — SHA256 3cdc843db57372ed9727d9092d14b5cc52e722e3d9419690ffd94921c9986b16
- data/ema-scanner/warm/NESTLEIND.1m.json — SHA256 2d6a45e136017b681cc851eafa57bc6055320607eeecfff21d1060932e5b3c2e
- data/ema-scanner/warm/NHPC.1m.json — SHA256 95eba558286b04296015a69f357ec35b0be5d243ba1a54ccfdd8d5b69b762bb6
- data/ema-scanner/warm/NMDC.1m.json — SHA256 af541909353ad2890927b551d4f8b9c3d36d0373e8e322fc31f7dbb9f9bb9c8f
- data/ema-scanner/warm/NTPC.1m.json — SHA256 a8a85b86c98c503aafe25f5a79db6449f9a4a25ff22759e143c0b64464beb228
- data/ema-scanner/warm/NYKAA.1m.json — SHA256 37bf2f5e7ee15c15d0d098f811d77913d83143652bfa2ea81a8a764312e1f6cc
- data/ema-scanner/warm/OBEROIRLTY.1m.json — SHA256 86bffca1ddecf2d00150cdb112e405b88c3e460f90b8558f49582b4524bc9ebf
- data/ema-scanner/warm/OFSS.1m.json — SHA256 bfae18aee864c1802ff6bf27412c5083f3be7300cd4aefa6f06ea91a6e9be862
- data/ema-scanner/warm/OIL.1m.json — SHA256 3fe57dbc38e6322a0c9792e43feee88b7c48aed8009ef91ede6144445703f5f8
- data/ema-scanner/warm/ONGC.1m.json — SHA256 547cfecd6b63d900c5f88dc8684fa536beba5df6cbc9830c62b0dc696f7d92e1
- data/ema-scanner/warm/PAGEIND.1m.json — SHA256 8a7eef99988a93ae6c61974615d28bc2b566858986e950e024c8895f0b8c0ae4
- data/ema-scanner/warm/PATANJALI.1m.json — SHA256 dbd2429e3893eee7e3518e5c107a3a038d7c87089b24f3af21baf45342a07906
- data/ema-scanner/warm/PAYTM.1m.json — SHA256 673af57dc6d9d613202b15170fbe7211a3ce4018d1b83f2ec878d7fc7c5f32f6
- data/ema-scanner/warm/PERSISTENT.1m.json — SHA256 5000f0c5b40dcea3b8f16235a02303e3cd492f00f4009d925a62df345c4cb199
- data/ema-scanner/warm/PETRONET.1m.json — SHA256 242f85742d572bdab2b39e10bef4d2114ebf5fb8aa2742a9315024fc4d84d940
- data/ema-scanner/warm/PFC.1m.json — SHA256 b83d0b08de053a1a482afdcb136ddead60cb7a6b7e120d5cd25dffd10b601562
- data/ema-scanner/warm/PGEL.1m.json — SHA256 841e478f73525436f72838f48987271013a0b6d542b26c949fee2bf6b28863ef
- data/ema-scanner/warm/PHOENIXLTD.1m.json — SHA256 6fbd67571ff3f03fd1d398e6b7c5feea76ab96ef11337702d83050a0d21e7856
- data/ema-scanner/warm/PIDILITIND.1m.json — SHA256 a199d2121aa915bbaa9e0d4a66ba44843eca3518eedd5c2a9f9495b2451ca536
- data/ema-scanner/warm/PIIND.1m.json — SHA256 87e6e6e8c70461d316726fa8375c1b180d4d6f22c7310df3ec216454948a565d
- data/ema-scanner/warm/PNB.1m.json — SHA256 38011645d0a611211c1b050f4523b9ac8220fb26d0d7e1fe7620d2591e74a0e0
- data/ema-scanner/warm/PNBHOUSING.1m.json — SHA256 67a572a8e4641838ac1fed9325c2cae1884600d6eaf3b0af6fddc92e9375f681
- data/ema-scanner/warm/POLICYBZR.1m.json — SHA256 0dad92b61045dc261d32a7832cca8cde7d512605c71a061354b54393f907e4fc
- data/ema-scanner/warm/POLYCAB.1m.json — SHA256 8c0aa84bc121c9e1232da2e2d70b1eaa57c6ef368d3d8cf74eacbdab97ea0518
- data/ema-scanner/warm/POWERGRID.1m.json — SHA256 7e71eb2c45a4a80550b993bf5ec368c78f3d9875dd6d569052c983fdf43b3a47
- data/ema-scanner/warm/POWERINDIA.1m.json — SHA256 ca09d1615587d09b954a5250b2df8fb714669e68bf5c14cf0f92ed66b1e603dd
- data/ema-scanner/warm/PREMIERENE.1m.json — SHA256 8af4f4a2063e8352dee65b432c9f3db9f2093cfbf72272c79e5cb08e7363c5a9
- data/ema-scanner/warm/PRESTIGE.1m.json — SHA256 fb203ba34a8683f1ebfb0e8f68ce5e33dbd3e23f98fb736746acd59d525d28e5
- data/ema-scanner/warm/RADICO.1m.json — SHA256 edb8c86470d398f3ddb6e5d215c55b0444492fcc620ba3bb20337a69087f3ade
- data/ema-scanner/warm/RBLBANK.1m.json — SHA256 b47b01f1c754724fbc27e30b2ca0b057de40d86557e6fb61a0b6af4e45a334fa
- data/ema-scanner/warm/RECLTD.1m.json — SHA256 17f02330dd368c8232bac92f265ba52a683d57f474945431c1de94b84f739b0f
- data/ema-scanner/warm/RELIANCE.1m.json — SHA256 fa6b5b3058746b7949d639ab98fefe2fc2077c1990de8b9734debad165ee73b3
- data/ema-scanner/warm/RVNL.1m.json — SHA256 0ec8a8674084d34079f2e448201d06f4a95c2337fc336c31952a30065fde50ad
- data/ema-scanner/warm/SAGILITY.1m.json — SHA256 9e549438d9ec66c6079509f738d0de7ea2ec0fc95325ef73ccf51725cf2eaad8
- data/ema-scanner/warm/SAIL.1m.json — SHA256 f38719089491ed36851171fed70a92292b676def457640dc845c4c221d6a67ae
- data/ema-scanner/warm/SBICARD.1m.json — SHA256 f564fe8716c66b5f5b8b448155b22f3b7e3e2d9c4214e6c3b13feb92bfdb877f
- data/ema-scanner/warm/SBILIFE.1m.json — SHA256 ba96e36739d67e79024b2c441c4f5102229409fc3ace190b314f483c411fc66b
- data/ema-scanner/warm/SBIN.1m.json — SHA256 0edbe566e4c75ecb2b5c28d8335ba33ee6301af01eee340b92d60564f6e0b5d9
- data/ema-scanner/warm/SHREECEM.1m.json — SHA256 00d60d71de6f6c7b63f3c00969dd53c915ac2758b9eee3554c51c6033bb0599b
- data/ema-scanner/warm/SHRIRAMFIN.1m.json — SHA256 69d34671ef479156da86e30d7de940535f2d0ab1cd28749bf7cc482576d15949
- data/ema-scanner/warm/SIEMENS.1m.json — SHA256 264fb1137e635f70c2f6ce0f380ed1ef4e05176b0fcbd340db7978f246aed0f5
- data/ema-scanner/warm/SOLARINDS.1m.json — SHA256 967fd3738bfdb693d061e9b803803b9ec50ebf8fc4782574b12b501551e6df69
- data/ema-scanner/warm/SONACOMS.1m.json — SHA256 05e7ef27dba2640b51e8070f4453b776b861e5184235168308199bcf228e8956
- data/ema-scanner/warm/SRF.1m.json — SHA256 5cdefc33d56eaf969d2a3f61179da28c7464639192eb3ec6d392f12003f99dc9
- data/ema-scanner/warm/SUNPHARMA.1m.json — SHA256 275b7d795c6fbe81ab3666e7faee1e187dd0c29f1056a9b60148badd63d4e676
- data/ema-scanner/warm/SUPREMEIND.1m.json — SHA256 fb4434c53df10278a62cca1faf6c8a2343f02ddaaacbe5848a3a87e56bec0c12
- data/ema-scanner/warm/SUZLON.1m.json — SHA256 9072eafb9404ade0a3e24bcfb84fdf232d322f8dca07ce6ca5bdea62c34f67e1
- data/ema-scanner/warm/SWIGGY.1m.json — SHA256 00042cecf600574656504d49f34683f5218c7996f3d58739544e9b5c34e3e12b
- data/ema-scanner/warm/SYRMA.1m.json — SHA256 94d69246f2145ed8a2bb9e26ac24007bcc8a336e9030c0728038d62cc5d3846c
- data/ema-scanner/warm/TATACONSUM.1m.json — SHA256 9269db43db29e43f6a7a3cd2bae2c358cac729b951de3fb303a50eb991ffea62
- data/ema-scanner/warm/TATAELXSI.1m.json — SHA256 2494f5ec331e24585e56c30b9f039355ad0431b2ac613f1bb20dbd32b74fad98
- data/ema-scanner/warm/TATAPOWER.1m.json — SHA256 d552389476037d177f365e0005f832737e04dc911b1f3818e222651f91351ad7
- data/ema-scanner/warm/TATASTEEL.1m.json — SHA256 744eacd4b5f990109c34dd288bce4be39e65c0ac81c6815a6cd2caf881586877
- data/ema-scanner/warm/TCS.1m.json — SHA256 087f6dea29d0bb3e987b78efbcfc6862d6816fcbce453cf03ca1339488e4a378
- data/ema-scanner/warm/TECHM.1m.json — SHA256 e8ce35f953aea3f66eb6ded51e3d3135cd588aeb4fd6de5e618157d40d86bd62
- data/ema-scanner/warm/TIINDIA.1m.json — SHA256 e88d67b8c494df53878817f7a5f2ff3e00760b2e1680555f56f972c341aa3d82
- data/ema-scanner/warm/TITAN.1m.json — SHA256 e4fbed1f6dbec3a3e3a4c5c6947b2a7dfc88180f4f04571f9d84e599fa76c902
- data/ema-scanner/warm/TMPV.1m.json — SHA256 92508cf7ed86801177392e13d19e958bdff8a6ad158db72ce432e627f02adb5f
- data/ema-scanner/warm/TORNTPHARM.1m.json — SHA256 ed9f329560b3b6b735c04d19932bc9ce6c85bd6d661d17997b2753e1efc4dbf9
- data/ema-scanner/warm/TRENT.1m.json — SHA256 a47e1eb958228162281205e50c946cba122d4941ebdc54e6cbf5d51673de922f
- data/ema-scanner/warm/TVSMOTOR.1m.json — SHA256 0fbf720a78854007215198d0734be065abc89c25f4367cf4b4b449d39208dcb9
- data/ema-scanner/warm/UJJIVANSFB.1m.json — SHA256 eeace721f1f546fb5fd14ba88ccbae91038653cce342ea758ab3c9cf2f7396b9
- data/ema-scanner/warm/ULTRACEMCO.1m.json — SHA256 03758b5b4e3f7db43e05c89697668d484c537b02627a136bdda8337d0ed93f5a
- data/ema-scanner/warm/UNIONBANK.1m.json — SHA256 7ecfe7fb9964dfb94d686c9399cfbb034935deaabac6c8e19beb9b9dc11d9eed
- data/ema-scanner/warm/UNITDSPR.1m.json — SHA256 5b7e81399f1f49478b00a0d4b33aff2b85f7f749bcc49e3157e6a1849a9e584e
- data/ema-scanner/warm/UNOMINDA.1m.json — SHA256 61bc0b8c748b3ffef0716c6995a3e5ceafd0fc2d712e7cee48e5d796f3e1343b
- data/ema-scanner/warm/UPL.1m.json — SHA256 6346261a3bc9b56feb4ed1a7c8c51f278637c18c1f5f3ba006a755a6ad3c125d
- data/ema-scanner/warm/VBL.1m.json — SHA256 7010cdc39d2a13edd92d560d802cb377697773a009c1f45e4119202bc0acdea9
- data/ema-scanner/warm/VEDL.1m.json — SHA256 6fad7792aef255c9ff05091c920ceb6d3d6359a262850db9ab80bb294e6971ff
- data/ema-scanner/warm/VMM.1m.json — SHA256 d42c1043be07666d2401fe608277e088939ce6f400b7a27b062382ad72f6292d
- data/ema-scanner/warm/VOLTAS.1m.json — SHA256 9fc0db3dfab92a9bba36f02c2a19aa3ff0be04f35af51231d63c00dd6be737fa
- data/ema-scanner/warm/WAAREEENER.1m.json — SHA256 a2372606da36e3e7e7bf1f5aaa930d3ac978f76f8a66326b512a8470b5cd4b51
- data/ema-scanner/warm/WIPRO.1m.json — SHA256 1cd4180d6ae3e018d66aa9cccaef6fc1096b996d4172f26d85ef395ba7c5ebbd
- data/ema-scanner/warm/YESBANK.1m.json — SHA256 41a2dae9000b1d666aeb347619b1deaf3f6d967795b55cb45d8f42c760b66acb
- data/ema-scanner/warm/ZYDUSLIFE.1m.json — SHA256 52a37e1ed1aafa94b7dc6ddb3212786fc5177cd763264eb5b96dfda42dd7d102
