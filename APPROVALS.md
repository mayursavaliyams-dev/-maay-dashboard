# APPROVALS — owner answers હા / ના (TEAM-PROTOCOL.md §2, §7)

Default if no answer in 24 h is always the SAFE option.

| A-id | From | Question (Gujarati, one line) | Options | Default if no answer in 24 h | Owner answer |
|---|---|---|---|---|---|
| A1 | S1 | Phase 5 paper: પાસ થયેલી family માટે શરૂ કરું? | — | WAIT | બંધ: 0 family પાસ (T3, 10-11 16:10), પૂછવાની જરૂર નથી |
| A2 | S1 | 11-10 ના 11:47 એ OpenAI Codex ને આ bot ના કોઈ page પર કામ આપ્યું હતું? (5→7 strikes Save, કોણે કર્યું તે અજાણ) | હા / ના / ખબર નથી | "ખબર નથી" ગણીશ; Save guard + audit log ચાલુ રહેશે | |
| A3 | S1 | AI agents નો condor: regime ખબર ન હોય (null) અથવા event-risk ન મળે ત્યારે પણ trade થવા દે છે (તેના test માં જાણી જોઈને આમ રાખ્યું છે). તેને પણ fail-closed (trade નહીં) કરું? | હા / ના | હા, કારણ કે સલામત બાજુ ગણાય: trade નહીં | |
| A4 | S1 | Git remote `origin` = github.com/mayursavaliyams-dev/-maay-dashboard છે, પણ TEAM-PROTOCOL માં github.com/ajaysavaliya8 લખ્યું છે. આ remote પર push કરું? (repo private છે કે નહીં તે push પહેલાં ચકાસીશ) | હા, આ remote / ના, ajaysavaliya8 નો repo આપો | ના: push નહીં (સલામત) | |
| A5 | S1 | `.env.example` માં 3 ઉદાહરણ-મૂલ્યો છે (AMIBROKER_API_KEY, AUTH_ADMIN_USER, AUTH_USERS). મારા settings `.env.*` ખોલવાની મનાઈ કરે છે, એટલે તમે ખાલી કરશો? (પછી જ પહેલો push) | હું ખાલી કરીશ / S1 ને ફક્ત `.env.example` edit કરવાની છૂટ આપું | push બંધ રહેશે | |
| A6 | S1 | Repo public che: github.com/mayursavaliyams-dev/-maay-dashboard ને GitHub API (login વગર) `private:false, visibility:public` બતાવે છે (11-10 19:50). Push બંધ. Repo ને GitHub Settings માંથી Private કરશો? | Private કરીશ / બીજો private repo આપીશ | push બંધ જ રહેશે (સલામત) | |
| A7 | S1 | `.env.example` નો AMIBROKER_API_KEY repo નો જાહેર default key હતો (fingerprint મેળ ખાય છે), અને repo public છે. જો live `.env` માં પણ આ જ key હોય તો AmiBroker bridge ખુલ્લો ગણાય. `.env` માં નવો key મૂકશો? (હું `.env` ખોલતો નથી) | હા, નવો key મૂકીશ / ના | bridge નો key બદલાય ત્યાં સુધી તેને open ગણીશ | |
| A8 | S1 | PLAN-B રસ્તો B: ફક્ત 25 સૌથી પ્રવાહી stock પર Phase 4 ફરી ગણું? (યાદી train ના ડેટાથી પહેલાં નક્કી, 0 Dhan call, પાસ થવાની શક્યતા ~10%) — T61 | હા / ના | ના | હા — backtest પહેલાં, gate પાસ ન થાય ત્યાં સુધી INFO_ONLY (11-10 21:45) |
| A9 | S1 | Chart માં supply/demand zone માટે નવો નિયમ બનાવું અને પહેલાં backtest કરું? (કોઈ spec માં નિયમ નથી; S2 એ માંગ્યું) — T62 | હા / ના | ના | ના (હમણાં નહીં) |
| A10 | S1 | Outlook માં GIFT Nifty ઉમેરું? (login વગરનું મફત page મળે તો જ; હાલ Outlook ની ધાર નથી) — T63 | હા / ના | ના | હા, ફક્ત મફત જાહેર GIFT Nifty સ્રોત (login/paid વગર) મળે તો; નહીંતર ના |
| A11 | S1 | Reddit મફત રસ્તો બંધ (403) રહે તો તમારા નામે મફત Reddit app/key બનાવશો? (નવું credential = તમારો નિર્ણય) — T64 | હા, key હું મૂકીશ / ના | ના | ના (હમણાં નહીં) |
| A12 | S1 | PLAN-B રસ્તો C: 15 મિનિટ/1 કલાક signal, 1-3 દિવસ hold — નવો simulator + 5,000-15,000 Dhan call (શક્યતા 5% થી ઓછી) — T65 | હા / ના | ના | હા — backtest પહેલાં, gate પાસ ન થાય ત્યાં સુધી INFO_ONLY |
| A13 | S1 | Alert cap પછી પણ heavyWriting લગભગ બધા score 10 આપે છે (09-10: 317 માંથી 285), એટલે cap લગભગ કામ નથી કરતું. heavyWriting ની strength ની ગણતરી કડક કરું (પહેલાં backtest)? | હા / ના | ના: હાલનું રહેશે | |
| A14 | S1 | Alert "milestone" નસીબ કરતાં થોડો સારો છે (99th pct) પણ પૈસા ગુમાવે છે (PF 0.32). તેને INFO_ONLY કરું? | હા / ના | ના: હાલ જેવો રહે | |
| A15 | S1 | A12: 1–3 દિવસ રાખવાનો backtest કરવા નવો simulator + 0–60 Dhan calls. કરું? | હા / ના | ના | |
| A16 | S1 | S2 લખે છે કે તમે News Speed માં સમાચાર સંસ્થાની સત્તાવાર જાહેર Telegram ચેનલ (login વગર) રાખવા કહ્યું. પણ 14-09 એ તમે Telegram આખા program માંથી કાઢી નાખ્યું હતું. તો official public news channel ઉમેરું? | હા / ના | ના: Telegram બંધ જ રહે | ના — owner 10-12: Telegram removed 14-09, keep it removed everywhere |
| A17 | S1 | Paper માં જોખમના નિયમો લાગુ કરું? (12-10 એ paper માં 37 trade એકસાથે ખુલ્લા હતા, નિયમ 3; દિવસના 39 trade, નિયમ 6) — નિયમ તૂટે તો નવો paper trade નહીં; ફક્ત paper, કોઈ order નહીં — T130 | હા / ના | ના: હમણાં ફક્ત જોવાનું (read-only, T129) | હા — owner 13-10 00:30: બધા નિયમ (એકસાથે 3, દિવસમાં 6); જૂના paper આંકડા અલગ, નવા નિયમ સાથે ફરી ગણો |
| A18 | S3 | ORB+EMA backtest માટે 12 વર્ષનો 1-minute ડેટા મફત નથી: Dhan માં 2017 થી (9 વર્ષ) અને options 2020 થી (6 વર્ષ) જ છે. 2014-2017 માટે paid ડેટા (GDFL / TrueData) ખરીદવો છે? | હા, ભાવ પૂછો / ના | ના: 2017 થી ચલાવીશ, report માં સ્પષ્ટ લખીશ | |
| A19 | S1 | Dhan નું રોજનું બજેટ 40,000 છે, પણ ફક્ત bot જ 44,000–60,000 call વાપરે છે (08-10 / 09-10 / 12-10). Bot ને હાલ ફક્ત ગણાય છે, અટકાવાતો નથી. શું કરું: (ક) બજેટ વધારવું (Dhan ની ખરી મર્યાદા ચકાસીને), (ખ) bot ના polling ઘટાડીને 40,000 માં લાવવું, પછી bot પર પણ મર્યાદા લાગુ કરવી? | ક / ખ | ખ: polling ઘટાડવાનું કામ (T159) કરું, મર્યાદા bot પર હાલ લાગુ નહીં | |
| A20 | S1 | આજે બજાર બંધ થયા પછી 10 સુધારા તૈયાર છે (test 371/371 પાસ), પણ bot ફરી શરૂ (restart) થાય ત્યારે જ ચાલુ થાય. Scheduled run ને server ચાલુ કરવાની મનાઈ છે, એટલે restart થતો નથી. શું કરું? | (ક) તમે જાતે restart કરશો / (ખ) S1 run ને બજાર બંધ હોય ત્યારે restart ની છૂટ | restart નહીં: bot જૂના code પર ચાલે (03:08 નો), સુધારા live નહીં | |
