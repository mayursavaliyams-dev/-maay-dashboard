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
