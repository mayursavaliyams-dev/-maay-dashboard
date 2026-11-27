# Bot Guide — 20 questions

Built 2026-11-27T15:26:17.658Z. Each answer is checked at build time; the source is a task, a route or file:line.

## 1. બોટ ક્યારે ચાલુ થાય છે?

સોમ–શુક્ર 08:50, 07:30 વાગ્યે Antigravity-Bot-0850 (bot બંધ હોય તો ચાલુ કરે). આગલી વાર: 2026-11-30 07:30.

Sources: task:Antigravity-Bot-0850

## 2. PC મોડું ચાલુ થાય તો શું થાય?

Windows login વખતે Antigravity-Bot-AtLogon bot ચાલુ કરે છે, અને Watchdog દર 1m તપાસે છે.

Sources: task:Antigravity-Bot-AtLogon · task:Antigravity-Bot-Watchdog

## 3. બજાર ક્યારે ખૂલે છે?

NSE સામાન્ય સત્ર 09:15 IST થી (pre-open 09:00–09:08).

Sources: config/ema-scanner.json:11

## 4. સામાન્ય સત્ર ક્યારે પૂરું થાય છે?

15:30 IST; bot ના intraday signal / square-off 15:15 સુધી.

Sources: config/scanner-scorecard.json:9 · config/option-system.json:24

## 5. સાચા ઓર્ડર જાય છે?

ના. execution enabled false, liveOrdersPossible false: The dhan connector's placeOrder throws — no order can reach a broker regardless of TRADE_MODE.

Sources: route:/api/execution/status

## 6. PAPER એટલે શું?

કાગળ પર trade: bot સોદો નોંધે છે પણ broker ને order મોકલતો નથી. હાલ tradeMode = paper.

Sources: route:/api/health · route:/api/execution/status

## 7. ભાવનો આંકડો ન મળે તો શું દેખાય?

શૂન્ય નહીં — "—" અથવા "ડેટા મળ્યો નથી" લખાય છે.

Sources: public/market-clock.html:187

## 8. પાછલા ભાવ જોઈને ગણેલો મહત્તમ નફો સાચો નફો ગણાય?

ના. Stock High Low નો low→high "HINDSIGHT" છે; ખરેખર શક્ય આંકડો "Buy @ alert → High" છે, અને તે પણ શ્રેષ્ઠ કેસ.

Sources: stock-hl.js:291 · task:Claude-Alert-Capture

## 9. તપાસ ન થઈ હોય તો બોટ શું બતાવે?

ચકાસણી ન થઈ હોય ત્યાં UNVERIFIED / COLD / "ડેટા મળ્યો નથી" જેવું નિશાન — પરિણામ છુપાવાતું નથી.

Sources: news-paste.js:12 · route:/api/edge/strategies

## 10. બોટ ખાતરીથી ભાવની આગાહી કરે છે?

ના. Edge strategies નાં live label: ONE-SIDE COLD, LATE ONE-SIDE COLD, LATE3 COLD, LATE11 HOT-UNPROVEN. Scorecard માં scanners ~સાચા ≈ ખોટા.

Sources: route:/api/edge/strategies · route:/api/scorecard

## 11. Option chain ક્યાં જોવી?

Option Chains 210 — /option-chains.html (Live)

Sources: public/js/rail.js:113

## 12. પેપર નફો અને નુકસાન ક્યાં જોવું?

All Trades — /all-trades.html (Paper · every engine)

Sources: public/js/rail.js:142

## 13. એન્જિનની હાલત ક્યાં જોવી?

System Map — /system-map.html (Pages · engines · data) · Bot Progress Report — /bot-readiness.html (સ્થિતિ · ડેટા · બાકી કામ)

Sources: public/js/rail.js:69 · public/js/rail.js:66

## 14. Quant Center શું બતાવે છે?

Quant Center — /quant.html

Sources: public/js/rail.js:146

## 15. Trade પાનું શું બતાવે છે?

Trade — /trade.html (Paper)

Sources: public/js/rail.js:80

## 16. હોમ પાનું કયું છે?

Home — /home.html (Overview)

Sources: public/js/rail.js:63

## 17. Alerts ક્યાં જોવી?

Alerts — /alerts.html (2X · 5X first)

Sources: public/js/rail.js:70

## 18. Stock Paper ક્યાં છે?

Stock Paper — /stock-paper.html (Paper · News + OI)

Sources: public/js/rail.js:85

## 19. સ્ટોકનો બેકટેસ્ટ રિપોર્ટ ક્યાં છે?

Stock Backtest Report — /stock-weekly-backtest.html (Daily 18:30 · છેલ્લાં 5 sessions); રોજ 18:30 Codex-Stock-Weekly-Backtest.

Sources: public/js/rail.js:99 · task:Codex-Stock-Weekly-Backtest

## 20. AmiBroker ચાલુ છે?

AmiBroker: બંધ / કાઢી નાખ્યું — config/ami-integration.json નથી અને side bar માં AmiBroker page 0 છે.

Sources: config/ami-integration.json (absent) + public/js/rail.js
