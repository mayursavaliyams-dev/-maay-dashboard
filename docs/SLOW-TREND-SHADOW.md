# Slow Trend Scanner · shadow

ફક્ત NSE F&O શેરની cash કેન્ડલ પરથી અવલોકન બને છે. નવી ચાલ માટે સમાચાર આવવા જરૂરી નથી. આ આવૃત્તિમાં broker order અથવા live notification મોકલતો કોઈ કોડ નથી.

## બોટમાં ભાવનો રસ્તો

`હાલનું Dhan feed → એ જ EMA scannerની NSE_EQ minute cache → પૂર્ણ 5m OHLCV → SlowTrendEngine → સ્થાનિક shadow નોંધ`

અલગ WebSocket, subscription, REST quote અથવા history request થતી નથી. `slow-trend/mount.js` હાલના feed પર સાંભળે છે. તે માત્ર તારીખવાળી F&O યાદી, ban સ્થિતિ અને NSE equityની ઓળખ મળતા શેર લે છે. બોટનો મુખ્ય scanner પોતાની રીતે ચાલે છે. દરેક શેર માટે shadowમાં બે તાજેતરના tick સમય, બે EMA, સત્રનું VWAP, પાંચ pivot કેન્ડલ, બે ટોચ અને બે તળિયાં તથા ચાલુ setup રહે છે. પહેલેથી તૈયાર RVOL curveમાં દિવસો પ્રમાણે 72 અથવા 75 સમયખંડ ઉપયોગી હોય છે. મુખ્ય scannerની પોતાની cacheનું RAM અલગ છે.

મૂળ શેર માટે પાંચેય મિનિટનું coverage જોઈએ છે. બારની grace અને ભાવની freshness મર્યાદા હાલની scanner configમાંથી આવે છે. સતત જોડાયેલા feedમાં કોઈ મિનિટે સોદો થયો ન હોય તો તે અલગ ગણાય છે. બારના ભાવ માટે માત્ર વાસ્તવિક trades વપરાય છે. Coverage ખૂટે તો GAP અને feed તૂટે તો STALE થાય છે. મધ્યસત્રે શરૂઆત કે gap પછી મળેલી, સ્થિર અને પૂરી official 1m કેન્ડલથી જ અગાઉનું ગણતર પુનઃસ્થાપિત થાય છે. ફ્રોઝન REST ડેટામાં વિવાદાસ્પદ સુધારો મળ્યો હોય તો તે સત્રમાં શેર ફરી CONFIRMED થતો નથી. અગાઉનો બંધ ભાવ ફક્ત તરત પહેલાંના NSE cash સત્રની એ જ તારીખવાળી bhavcopyના `close`માંથી આવે છે.

## કઈ શરતે સંકેત મળે છે

- 09:15થી 09:30 ISTની ત્રણ કેન્ડલની ઊંચી અને નીચી કિંમત opening range છે. EMA 9/21 માટે close, સત્રના VWAP માટે volume-weighted HLC3 વપરાય છે. જૂના ચકાસેલા સળંગ સત્રમાંથી EMA આગળ ચાલે છે. ખૂટતી history હોય તો EMA ફરી તૈયાર થાય છે.
- UP માટે close VWAP ઉપર, EMA9 > EMA21, બંને EMA વધતી અને છેલ્લી બે માન્ય ટોચ તથા તળિયાં ઊંચાં જોઈએ. DOWN માટે બધી શરતો ઊલટી છે. બે ડાબી અને બે જમણી પૂરી કેન્ડલ પછી જ pivot ઓળખાય છે. WATCHનો સમય ઓળખ થાય તે કેન્ડલના closeનો છે.
- WATCH પછીની કેન્ડલ છેલ્લી ચકાસેલી ટોચ ઉપર અથવા તળિયા નીચે બંધ થાય અને તે ખંડનો cumulative RVOL ઓછામાં ઓછો 1.5× હોય ત્યારે CONFIRMED થાય છે. પાયામાં તરત પહેલાંનાં 20 પૂર્ણ સામાન્ય સત્રો છે. 1.5× સંશોધનની કસોટી છે. સત્રનું વોલ્યુમ ખૂટે તો તેમાંથી VWAP/RVOLની કલ્પના થતી નથી.
- UPમાં close VWAP કે માન્ય higher low નીચે જાય, DOWNમાં close VWAP કે lower high ઉપર જાય તો setup રદ થાય છે. `LATE` વિલંબથી જાણવા મળેલા setupની નોંધ છે. ભાવ કેટલા ટકા વધી/ઘટી ગયા પછી પીછો ન કરવો તેની મર્યાદા નક્કી કરી નથી.
- એક setup માટે પહેલી સ્થાનિક WATCH એક વાર બને છે. CONFIRMED, CANCELLED, સમાચાર અને option bookમાં પછીનો ફેરફાર એ જ `setupId` સાથે મળે છે. બદલાયેલો book માત્ર અવલોકન છે. કોઈ fillનો પુરાવો નથી.

## અનુગામી કામ અને સમય

`GET /api/slow-trend/shadow`નું પરિણામ તૈયાર સ્થિતિમાંથી બને છે. Dashboard માટે જૂના refreshની queue નથી. ભડકો કે ધીમા I/O માટે journalની મર્યાદા 1,024 અને option/newsની 512 કામ છે. દરેક queue પોતાની નિષ્ફળતા, છેલ્લો સફળ સમય, બાકી કામ અને capacity refusal બતાવે છે. ભાવનો રસ્તો આ queuesની રાહ જોતો નથી. Missing volume, અસંગત candles અથવા feed gapથી ગણતરી નિશાન લગાવે છે. Shadowમાં ભરાયેલી journal queueનું refusal પણ દેખાય છે. નોંધનો ઓળખચિહ્ન setup અને stage પરથી બને છે.

Underlying WATCH પર જ નજીકની listed expiryમાં દિશા મુજબના ત્રણ tracked strikes તપાસાય છે. દરેકનો trade time, અલગ price/depth receipt, bid અને ask, midpoint પર spread, cumulative volume અને OI મળે તેટલાં નોંધાય છે. એ જ દિવસે ચકાસાયેલ contract master, તાજું price/book અને મર્યાદામાં spread હોય તો `QUOTED` થાય છે. અન્યથા `OPTION WAIT`. નવા ઉપલબ્ધ book અને પહેલો પછીનો બદલાયેલો book અલગ નોંધાય છે. ફક્ત તે સમયે સ્થાનિક રીતે ઉપલબ્ધ સત્તાવાર NSE/BSE filingને પ્રકાશન અને મળ્યાના સમય સાથે જોડાય છે.

`marketAt` exchange trade time, `receivedAt` feed receipt, `candleCloseAt` બારનો અંત, `calculatedAt` ગણતરી પૂરી, `signalAt` transition અને `shadowSentAt` સ્થાનિક queueએ સ્વીકાર્યાનો સમય છે. `alertSentAt` અને `alertDeliveredAt` આ shadowમાં ખાલી રહે છે. કોઈ serviceનું source timestamp અજાણ હોય તો data age પણ ખાલી છે.

## માપ ફરી ચલાવવા

પ્રોજેક્ટની કામની નકલમાંથી નીચેના Windows commands ચલાવી શકાય છે. `C:\Expiry-Friday-5x` આ અભ્યાસમાં ચાલુ બોટનો read-only data root હતો. Outputs કામની નકલના `outputs/slow-trend/`માં છે. Bench માટેની બે worker processes આપમેળે બંધ થાય છે.

```powershell
node --test test/slow-trend-*.test.js
python test/slow-trend-coverage.test.py
python tools/slow-trend-coverage.py --root C:\Expiry-Friday-5x --day 2026-11-26
node tools/slow-trend-replay.js C:\Expiry-Friday-5x 2026-11-26
node tools/slow-trend-option-replay.js C:\Expiry-Friday-5x
node tools/slow-trend-option-replay.js --all C:\Expiry-Friday-5x
node tools/slow-trend-bench.js
node tools/slow-trend-report.js C:\Expiry-Friday-5x
```

`tools/slow-trend-forward.js` બજાર ખુલ્લું હોય ત્યારે આગળની એક પૂર્ણ કેન્ડલનું અવલોકન કરે છે. તે disk mirror પ્રકાશિત થાય ત્યાર પછી shadow WATCHના સમયમાં કેટલો વિલંબ આવે છે તે માપે છે. Microbenchmark પહેલેથી validate થયેલી સરખી કેન્ડલ પર જૂના indicator kernel અને નવા scannerની ગણતરી માપે છે. બે માપનો clock અને scope જુદા છે.

કાર્ય નકલના `server.js`માં `SLOW_TREND_SHADOW=1` માટેનો વાંચન-માત્ર mount છે. Mount જે bot rootમાં ચાલે ત્યાં `outputs/slow-trend/replay-profiles.json`માં સત્રની curve અને એ જ 20 ચકાસેલી તારીખો હોવી જોઈએ. Curve ખૂટે તો RVOL ખાલી રહે છે. ચાલુ બોટ પર માપ માટે એક સત્રનું in-process shadow, ખુલતાં બજારમાં ભીડ અને મૂળ feedથી સ્થાનિક નોંધ સુધીનો સમય હજી ચકાસવાના છે. Live alerts શરૂ કરવા માલિકની મંજૂરી જરૂરી છે.
