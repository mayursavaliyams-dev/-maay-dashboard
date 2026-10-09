# Paper engines નું audit — 2026-10-09

(માત્ર વાંચીને તપાસ કરી છે. કોઈ engine, ledger, config કે server.js બદલ્યું નથી. Commit કર્યું નથી. Live bot ચાલુ જ છે.
પૂરી વિગત English માં: `docs/216-PAPER-ENGINES-AUDIT.md`)

## 1. ટૂંકો જવાબ

- આજે risk module એ બતાવેલું નુકસાન (−₹13,765, 33 open, 184 trades, સતત 22 નુકસાન) **મોટે ભાગે એક જ engine નું છે: Bounce**.
- Bounce એ આજે **138 trades** બંધ કર્યા અને **31 positions ખુલ્લી** રાખી. એટલે 184 માંથી **169 trades (92%)** તેના છે.
- Bounce નું આજનું નુકસાન **−₹15,028** છે. તે charges ગણતું નથી. Charges ગણીએ તો નુકસાન આશરે **−₹23,400** થાય.
- આજનો pop-seller નો +₹1,950 નફો **સાચો trade નથી**. એ row એક **test** (`test/ledger-safety.test.js`) એ સાચી book માં લખી દીધી છે.
- ફક્ત **એક જ** engine paper માં નફો બતાવે છે: **signal-paper** (premium વેચવાના condor / credit spreads).
- **Option ખરીદવાવાળા બધા engines** paper માં નુકસાન કરે છે. Backtest પણ આ જ કહેતું હતું.

## 2. Engines ની ranking (સૌથી સારા પુરાવાથી શરૂ કરીને)

"છેલ્લા 30 દિવસ" એટલે 2026-08-27 થી 2026-10-09 સુધીના 30 trading દિવસ.

| # | Engine | શું કરે છે | ચાલુ? | આખો હિસાબ (trades · win% · ચોખ્ખું ₹) | છેલ્લા 30 દિવસ | Backtest શું કહે છે | સૂચન |
|---|---|---|---|---|---|---|---|
| 1 | signal-paper | index option **વેચે** | ON, પણ 30-09 પછી એક પણ trade નથી | 72 · 78% · **+₹40,201** (charges વગર); charges ઉમેરીએ તો આશરે +₹27,079 | 45 · +₹37,247 | આ engine નું પોતાનું backtest નથી | **KEEP (paper)**, પણ સુધારા જરૂરી |
| 2 | strangle | index **condor વેચે**, 1 lot | ON | 49 · 16% · **−₹5,911** (charges ₹9,772 ગયા, charges પહેલાં +₹3,861) | 33 · −₹1,508 | Condor નું backtest નુકસાન બતાવે છે (docs/115). પાસ થયેલું માળખું બીજું છે (docs/182) | **KEEP (paper)** + માળખું બદલવાનો નિર્ણય owner નો |
| 3 | ai-agents | મોટે ભાગે option **ખરીદે** | ON | 39 નકલી rows કાઢીએ તો 131 · 34% · **−₹20,000** | 43 · +₹2,511 (નસીબ જેવું) | backtest નથી | **NEEDS FIX**. ખરીદીવાળો ભાગ બંધ કરો |
| 4 | gamma-blast v1 | expiry ના દિવસે **ખરીદે** | ON | 15 · 40% · −₹1,845 | 10 · −₹654 | backtest શક્ય નથી. Expiry ના દિવસે ખરીદવાનું backtest: PF 0.79 | **KEEP (paper)**, ફક્ત research માટે. 30 expiry પછી ફરી તપાસો |
| 5 | gamma-blast v2 | expiry ના દિવસે **ખરીદે**, 2 lots | ON | 24 · 12.5% · **−₹15,294** | એ જ | તેની સાથે ચાલતો **random** (આડેધડ) trade વાળો ભાગ **+₹5,934** કમાયો | **PAUSE**. Score આડેધડ trade કરતાં પણ ખરાબ નીકળ્યો |
| 6 | trend-ride | option **ખરીદે** | ON | 132 · 21% · −₹8,299 | 98 · −₹7,376 | Index ની ચાલ પર PF 0.84 | **PAUSE**. મોટું નુકસાન charges નું છે (₹6,342) |
| 7 | NIFTY morning engine | option **ખરીદે** | auto ON | 18 · 11% · −₹2,101 | 1 trade | 1,200 trades નું backtest: PF 0.94, નુકસાન | **PAUSE** |
| 8 | SENSEX morning engine | option **ખરીદે** | auto ON | 38 · 5% · −₹12,543 | 0 | PF 0.89, નુકસાન | **PAUSE** |
| 9 | Afternoon engines (NIFTY/SENSEX) | option **ખરીદે** | auto ON | **trades ક્યાંય save થતા નથી** | ખબર નથી | backtest નથી | **NEEDS FIX** → ત્યાં સુધી PAUSE |
| 10 | buylow | 30 મિનિટના low પર **ખરીદે** | ON | 44 · 20% · **−₹63,783** | એ જ | backtest પણ નુકસાન બતાવે છે (PF 0.92) | **PAUSE**. Live નુકસાન backtest કરતાં 40 ગણું છે |
| 11 | **bounce** | low થી 5% ઉછાળે **ખરીદે** | ON | ફક્ત આજનો હિસાબ રહે છે: 138 · 32% · **−₹15,028** | ખબર નથી (રોજ હિસાબ ભૂંસાઈ જાય છે) | ફક્ત **1 દિવસ** પર ચકાસેલું | **તરત PAUSE** |
| 12 | pop-seller | option **વેચે** | auto paper | 3 નફાવાળા trades, પણ **ત્રણેય test ની નકલી rows છે** | — | backtest નુકસાન બતાવે છે (0/26) | **NEEDS FIX** |
| 13 | low-signal | index નું signal | ON | ₹ માં હિસાબ નથી, ફક્ત % માં | — | પરિણામ significant નથી | risk ના હિસાબમાંથી બહાર રાખો |
| — | ema-scanner paper, gb2-stocks | stock option ખરીદે | **OFF** | — | — | PF 0.74 | OFF જ રાખો |

## 3. ડેટામાં મળેલી ગડબડ

- **Bounce**: 31 positions સાંજ પછી પણ ખુલ્લી છે. તેમના ભાવ સવારના જ છે (stale). Engine દિવસના અંતે positions બંધ કરતું નથી, અને બીજા દિવસે આખી book ભૂંસી નાખે છે. Charges પણ ગણતું નથી.
- **pop-book**: 3 બંધ trades (09-10, 09-15, આજે 13:01) ત્રણેય એકસરખી છે: NIFTY 24500 CE, ભાવ 40 → 10, થોડા જ milliseconds માં બંધ, +₹1,950. આ test ની row છે. Row 903 માં SENSEX ના strike 23600 સાથે NIFTY નો lot (65) લખાયો છે. એ ખોટી row છે.
- **ai-agents**: 39 rows માં entry બરાબર 100 છે. એ સાચા ભાવ નથી, અને તેમનો +₹4 લાખ નફો નકલી છે.
- **signal-paper**:
  - Charges ગણતું નથી.
  - 7 trades market બંધ થયા પછી બંધ થયા (રાત્રે 20:52, 00:37 વગેરે). તેમાં +₹6,699 નો નફો ગણાયો છે.
  - 18 trades expiry ના દિવસે 15:20 પછી ખોલ્યા.
  - આ બધા trades કાઢી નાખીએ તો પણ નફો રહે છે: 50 trades, +₹31,729 (charges પહેલાં).
- **NIFTY equity file**: Phase 0 સુધી એક test આ file પર લખી નાખતો હતો. તેથી જૂનો સાચો હિસાબ ખોવાઈ ગયો છે.
- **strangle**: 7 જૂની rows માં ₹ નહીં, ફક્ત points લખેલા છે. તેથી તેમને હિસાબમાં ગણી નથી.

## 4. Risk ના હિસાબમાં કોને ગણવા

| ગણો (account scope) | બહાર રાખો (research / paper) |
|---|---|
| risk-module own (Phase 5) | bounce, buylow, trend-ride, gamma-blast v1/v2, ai-agents |
| signal-paper | NIFTY/SENSEX morning અને afternoon engines |
| strangle | pop-seller (book ગંદી છે), low-signal (₹ નથી), OFF engines |

આ રીતે ગણીએ તો આજે ફક્ત strangle ના 3 trades રહે, હિસાબ **+₹1,699** થાય, અને કોઈ નિયમ trade રોકે નહીં.

## મારું સૂચન

1. **Bounce આજે જ બંધ કરો** (PAUSE). આજના 92% trades અને મોટું નુકસાન તેનું જ છે. તેનો કોઈ જૂનો હિસાબ પણ બચતો નથી.
2. buylow, trend-ride, gamma-blast v2, અને ચારેય directional autos (NIFTY/SENSEX morning અને afternoon) **PAUSE** કરો. આ બધા option ખરીદે છે, અને ખરીદીમાં કોઈ edge ક્યારેય સાબિત થઈ નથી.
3. **KEEP (paper)**: signal-paper, strangle, અને gamma-blast v1 (ઓછા trades, ફક્ત research માટે).
4. **NEEDS FIX**:
   - pop-book: test ની rows અલગ કરો, અને test ને સાચી file માં લખતો બંધ કરો.
   - ai-agents: 39 નકલી rows અલગ કરો.
   - afternoon engines: trades નો ledger બનાવો.
   - signal-paper: charges ગણો, રાત્રે ભાવ ન લગાવો, expiry ના છેલ્લા 10 મિનિટમાં trade ન ખોલો.
5. Risk module ને **own scope** પર લાગુ કરો. ઈચ્છા હોય તો signal-paper અને strangle ઉમેરો. આખા bot ના બધા paper engines પર ક્યારેય નહીં.
6. **Live ક્યારેય નહીં**. આમાંથી કોઈ engine live માટે તૈયાર નથી.
