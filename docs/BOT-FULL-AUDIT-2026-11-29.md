# આખા bot ની ચકાસણી — 29-11-2026 (રવિવાર, બજાર બંધ)

Claude Code · owner નો હુકમ: "આખો bot ચેક કરો, બધા પ્રોબ્લેમ સોલ્વ કરો, deep research કરો, મોટો રિપોર્ટ આપો".
Mode: PAPER · કોઈ order નહીં · Dhan API call 0 (ફક્ત local) · `.env` ખોલી નથી.

## 1. ટૂંકો સાર

| માપ | પહેલાં | પછી |
|---|---|---|
| Test suites | 529/551 pass (22 fail) | **544/552 pass (8 fail)** — બાકીના 8 machine/data/બીજા session ના |
| Pages (103) | JS error 0 | JS error 0 (headless, GET only) |
| Bot ની heap મર્યાદા | **4,192 MB** (8 GB setting લાગુ જ ન હતી) | **8,288 MB** |
| Auto-start task (07:30 + logon) | દર વખતે **fail (exit 1)** | **0x0 OK** |
| Process watcher | 28-11 17:30 એ મરી ગયો હતો | ફરી ચાલુ + દર 10 મિનિટે પોતે ફરી ઊભો થાય |
| server.log spam | ~1,500 Yahoo લીટી + 120 redis લીટી / 3,000 | બંધ (redis: 30 મિનિટે 1 લીટી) |

Restart: 3 વાર (00:22, 00:24, 00:5x), દરેક વખતે paper mode અને health OK ચકાસ્યા પછી, બજાર બંધ.

## 2. મળેલા અને સુધારેલા પ્રોબ્લેમ

| # | પ્રોબ્લેમ (માપેલો) | અસર | સુધારો |
|---|---|---|---|
| 1 | `start-bot.ps1` 8 GB heap `$env:NODE_OPTIONS` માં મૂકતું હતું, પણ bot WMI થી ચાલુ થાય છે અને WMI env આપતું નથી → heap limit 4,192 MB | 27-11 એ bot 4.3 GB સુધી ગયો અને 16:33 એ મરી ગયો; 26-11 નું OOM આ જ કારણ | `NODE_OPTIONS` હવે server ની cmd line પર (`set "NODE_OPTIONS=..." && node server.js`). માપ: heapLimit 8,288 MB |
| 2 | `Antigravity-Bot-0850` અને `-AtLogon` tasks: `cmd /c "...bat" "reason"` માં cmd પહેલો-છેલ્લો quote કાઢી નાખે છે → exit 1, bot ચાલુ જ ન થાય | સોમવારે 07:30 auto-start કામ ન કરત; ફક્ત watchdog બચાવતો હતો | Argument ને બહાર વધુ quotes માં મૂક્યો. Test run: 0x0 |
| 3 | Process watcher 28-11 ~17:30 એ બંધ (result 0xC000013A), પછીના 22:29 / 22:39 ના bot death પકડાયા નહીં | Crash નું કારણ ન મળે | Task માં 10-મિનિટ repeat trigger (mutex ને લીધે એક જ copy). કલાકે "alive" + memory લીટી. ચકાસ્યું: 00:22 નો stop `0xFFFFFFFF` તરીકે નોંધાયો |
| 4 | Memory ક્યાં વધે છે (JS heap કે Buffer) તેની કોઈ નોંધ ન હતી | Leak શોધી ન શકાય | નવું `process-memory.js`: `GET /api/process/memory` + દર 15 મિનિટે `data/logs/server-heap-YYYYMM.log`. Test 9 pass |
| 5 | yahoo-finance2 v3: `new YF()` પછી `suppressNotices` method નથી → દરેક call પર survey message | log નો 50% કચરો | `server.js` (2 જગ્યા), `event-engine.js` (2): option constructor માં |
| 6 | Redis ચાલુ નથી, client દર સેકન્ડે ફરી પ્રયત્ન કરી log કરે | log spam | `redis-store.js`: પહેલી લીટી, પછી 30 મિનિટે એક |
| 7 | Dhan Data Map એ "scrip master 21 દિવસ જૂનું" કહેતું — ખોટું; ખરેખર bot `data/dhan/api-scrip-master-detailed.csv` (28-11) વાપરે છે, 21 દિવસ જૂનું તો બંધ dhan-pool catalog છે | ખોટી ચેતવણી | Page હવે `/api/contract-name/status` નો master time માપે; pool catalog ફક્ત ℹ️ નોંધ |
| 8 | `bt-data/phase4/a8/liquid25.json` (frozen A8 list) નવા PC પર ખૂટતી | collector list hash-check વગર ચાલતો | E: backup માંથી copy (hash config સાથે 100% match); test 77 pass |
| 9 | Ami/slow-trend removal (26-11) પછી git માં રહેલી પણ disk પર ન હોય તેવી files વાંચતાં perf-budget / repo-integrity crash | 2 suite crash | `test/perf-scan.js` અને `test/repo-integrity.test.js`: disk પર ન હોય તે skip |
| 10 | આ PC પર `core.autocrlf=true` → files CRLF; 4 tests `'\n'` શોધતા હતા | ખોટા fail | writing-flow, bt-lookahead-sweep, iv-snapshot: CRLF-safe |
| 11 | `test/ai-keys.test.js` parse ન થાય (async block નું શરૂઆત ખોવાઈ ગઈ) + helper ખોટી scope માં | અઠવાડિયાઓથી red | Block ફરી જોડ્યો: 67 checks pass |
| 12 | જૂના PC નો path `C:/Users/Admin/Downloads` | `tools/daily-oi-archive.js` અને stock-gap test નવા PC પર તૂટે | `path.join(__dirname,'..')` |
| 13 | NSE હવે `nseindia.in` (16-11 docs); stock-gap test નું fixture હજી `.com` | fail | fixture loader સાથે |
| 14 | `tools/claude-fetch-direct-ema-st-12m.js` જૂનો `DHAN_ACCESS_TOKEN` env વાંચતું | token-sources rule તૂટે | હવે ફક્ત `dhan-auth.ensureValid()` |
| 15 | NSE participant-OI file માં TOTAL અને સરવાળામાં 1 contract નો ફરક (NSE નું પોતાનું rounding) → parser સાચી file પણ નકારતું | event-db participant OI કામ ન કરે | ±2 contract સુધી rounding સ્વીકારે અને `roundingDiffs` માં નોંધે; મોટો ફરક હજી નકારે |
| 16 | `bot-guide.html` માં `[hidden]` guard નહીં | hidden ઘટક દેખાઈ શકે | guard ઉમેર્યો (fo-analyst 109 pass) |
| 17 | catch-triage: 3 નવા silent catch વર્ગ વગરના, 2 જૂની keys drift | ratchet red | 3 ને `optionalDiagnosticRead` માં, 2 ને `retired` (કાઢી નહીં) |
| 18 | testing-rule: 37 suite category વગર (મર્યાદા 35) | red | 12 Claude-owned suite ને `@test:unit @test:regression`; મર્યાદા 35 → 25 |
| 19 | first-cycle test harness `./safe-write` ન આપતો | red | fake reader ઉમેર્યો (61 pass) |
| 20 | ema-scanner ratchet: dhan-data page + 2 count | red | SITES માં નોંધ |

## 3. બાકી રહેલા (મારા હાથમાં નથી / તમારો નિર્ણય)

| # | વાત | કોણ |
|---|---|---|
| A | `.env` માં જૂનો `DHAN_ACCESS_TOKEN` (વપરાતો નથી) | **તમે** લીટી કાઢો |
| B | `.env` માં કોઈ `CHARGE_*` key છે → paper P&L ના charges code default થી અલગ (charges test) | **તમે** ચકાસો / કાઢો |
| C | git working tree માં 237 files deleted દેખાય છે (Ami removal + T316 repo repair) | S1 નું T316 ચાલુ છે — મેં index ને અડ્યો નથી |
| D | perf-budget: raw `writeFileSync` 59 > baseline 54 (T316 ફરી track થતી files) | S1 (T316) |
| E | route-guard: running bot માં `/api/fno-news/feeder` open, source list માં નહીં (A29 webhook) | S1 / તમારો A29 જવાબ |
| F | estate-boundary: 6 standalone process (rss-feeds engine નવું) test 5 માને છે | S1 |
| G | `data/dhan/instrument-map.json` (29-10) માં 39 stock ના lot ફરક | S1: map rebuild (218 extras સાચવીને) |
| H | daily-candles: NIFTY daily data 2026-06-19 પછી નથી | data refresh |
| I | capture-wiring, docker-context: machine/weekend આધારિત | — |
| J | Bot death 28-11 16:45, 22:29, 22:39 નું કારણ હજી અજાણ — હવે watcher + heap log ચાલુ, આગલી વખતે exit code મળશે | સોમવારે જોવું |
| K | Memory: 28-11 રાત્રે 1,059 → 1,914 MB 100 મિનિટમાં (બજાર બંધ!) — leak શંકા. હવે `/api/process/memory` માં growth/hour દેખાશે | 24 કલાક માપ પછી કારણ શોધવું |
| L | Stock option table / All Stock News મધરાતથી ~08:00 સુધી 503 (F&O membership snapshot "આજનો" જોઈએ, 08:00 પછી NSE fetch) | design (fail-closed); last-session view સોમવારથી ભરાશે |
| M | Dhan token દર રવિવારે ~12:43 પૂરો; token-check task ફક્ત Mon–Fri | Weekend S3 Dhan backtest બપોર પછી અટકે — weekend trigger ઉમેરવો કે નહીં તમારો નિર્ણય (બીજી apps token file વાપરે છે) |

## 4. Deep research — bot માં શું ખૂટે છે

Bot ના code સાથે સરખામણી (Sensibull, Opstra, Quantsapp, StockMock, Dhan ScanX, NiftyTrader). Score = F&O stock-option trader માટે મહત્વ.

| ક્રમ | ખૂટતું feature | bot માં હાલ | મહત્વ | મહેનત |
|---|---|---|---|---|
| 1 | **SEBI 7-12-2026 નો નિયમ: expiry settlement = છેલ્લા 30 મિનિટનો VWAP, stock derivatives 15:45 સુધી** (search excerpt; primary PDF ખૂલી નહીં) | 15:14 candle-end, 14:45 cutoff hardcoded | 10 — **આવતા અઠવાડિયે** | M |
| 2 | Paper fill bid/ask + slippage + STT/charges | LTP fill (2 page માં slippage) | 9 | M |
| 3 | IV Rank / IV Percentile per stock | `data/iv-history` માં રોજનો ATM IV છે (4,085 row), UI માં IVR નથી | 9 | S–M |
| 4 | દરેક alert type નું સ્થાયી scorecard (hit-rate, MFE/MAE) | અલગ studies જ (one-side 49.3%) | 9 | M |
| 5 | MWPL % trend + pre-ban ચેતવણી + banned stock માં paper entry block | ban list છે, MWPL % trend નથી | 8 | S |
| 6 | OI buildup વર્ગ (long buildup / short covering…) દરેક stock | 10 page માં આંશિક | 7 | S |
| 7 | Results calendar + implied move vs ભૂતકાળનો move (IV crush) | earnings calendar છે, implied move નથી | 7 | M |
| 8 | Strike liquidity filter (bid-ask %, OI floor) alert પહેલાં | નથી | 7 | S |
| 9 | Risk per trade / position size / daily loss cap | 2 page માં આંશિક | 6 | S |
| 10 | એકસરખો freshness badge (feature #8) | 24 page માં અલગ અલગ | 6 | S |
| 11 | Expiry-day mode: physical settlement ચેતવણી ITM stock option માટે | નથી | 6 | S |
| 12 | Multi-leg payoff + net Greeks | 5 page માં payoff | 5 | L |
| 13 | Corporate action (split/bonus) adjustment | event DB માં 337 SUSPECT_RAW_GAP | 5 | M |
| 14 | F&O universe ઉમેરો/બાદબાકી tracker | fo-eligibility diff છે, UI નથી | 4 | S |

ભલામણ ક્રમ: **(1) SEBI 7-12 નિયમ ચકાસવો** → (3) IV Rank → (5) MWPL/ban → (4) alert scorecard → (2) paper fill.

SEBI/NSE તારીખો (subagent search; primary source ખોલી શકાયા નહીં ત્યાં "અચકાસેલું"):
- 01-09-2025: NSE expiry મંગળવારે (CIR/2025/76).
- 01-07 → 06-12-2025: delta-based (FutEq) OI, MWPL ફેરફાર (CIR/2025/79).
- 08-12-2025: F&O pre-open 09:00–09:15 (NSE FAOP71640).
- 03-08-2026: F&O stocks માટે closing auction, continuous trading 15:15 સુધી.
- 04/05-05-2026: expiry દિવસે stock calendar-spread margin benefit બંધ.
- **07-12-2026 (અચકાસેલું, search excerpt):** 30-min VWAP settlement, auction 15:30–15:40, stock derivatives 15:45 સુધી.

## 5. ફેરફારવાળી files

`start-bot.ps1`, `server.js` (+3/−2), `redis-store.js`, `event-engine.js`, `process-memory.js` (નવું), `public/dhan-data.html`, `public/bot-guide.html`, `catch-triage.json`, `event-db/participant-oi.js`, `tools/daily-oi-archive.js`, `tools/claude-fetch-direct-ema-st-12m.js`, tests (process-memory નવો, ai-keys, perf-scan, repo-integrity, writing-flow, bt-lookahead-sweep, iv-snapshot, first-cycle, stock-gap-ema, testing-rule, ema-scanner, event-db-participant-oi, 11 marker-only). Scheduled tasks: Antigravity-Bot-0850, Antigravity-Bot-AtLogon (quote fix), Claude-Process-Watcher (10-min trigger). Data: `bt-data/phase4/a8/liquid25.json` (E: backup માંથી copy). કોઈ file delete નથી.

## 6. SEBI 7-12-2026 નિયમ — primary source માંથી ચકાસ્યો (29-11, "START" પછી)

Source: SEBI circular **HO/47/11/11(3)2025-MRD-POD2/I/23843/2026, 15-10-2026** (PDF આખી વાંચી, 7 પાના):
https://www.sebi.gov.in/sebi_data/attachdocs/oct-2026/1792079571420.pdf

| વાત | 06-12 સુધી (હાલ) | **07-12-2026 થી** | Para |
|---|---|---|---|
| Cash continuous trading (CAS stocks) | 15:15 સુધી | **15:30 સુધી** | 4.2.1 |
| Closing auction (CAS) | 15:15–15:35 | **15:30–15:40** (order entry 15:31, random close 15:38–15:40) | 4.2.1–4.2.2 |
| CAS reference price | — | છેલ્લા 15 મિનિટ (15:15–15:30) નો VWAP | 4.3.1 |
| Index derivatives | 15:40 | **15:45**; expiry દિવસે expiring index **15:30** એ બંધ | 4.2.4 |
| Stock derivatives | 15:40 | **15:45**, expiry દિવસે પણ | 4.2.5 |
| Post-close (cash) | 15:50–16:00 | 15:50–16:00 | 4.2.6 |
| Expiry settlement price | CAS closing price | **છેલ્લા 30 મિનિટ (15:00–15:30) નો VWAP**: index માટે constituents નો, stock માટે બધા exchange નો | 4.9.1 |
| Iceberg order carry-forward | — | 08-02-2027 થી | 6.2 |

NSE ના implementing circulars 06-11-2026 ના છે, પણ તેમના નંબર મળ્યા નથી. CAS matching 15:40–15:45 ફક્ત Kotak Neo ના 09-11 ના લેખમાં છે (secondary).

**કરેલો ફેરફાર:** `config/market-holidays.json` માં NSE_CASH અને NSE_FNO નો નવો regime `from: 2026-12-07` ઉમેર્યો. જૂના regime ને `to: 2026-12-06` આપ્યું; backup `backups/market-holidays.json.pre-sebi-20261207*`. Calendar 30 સેકન્ડમાં પોતે reload થાય છે, restart જરૂરી નથી.
- ચકાસણી: 04-12 15:20 → CAS ચાલુ; 07-12 15:20 → MARKET_OPEN; 07-12 15:42 F&O → OPEN.
- 23 calendar/session/scanner suites pass. ema-scanner નો fail બીજા session ના estate-boundary edit થી છે.

**તમારો નિર્ણય બાકી (strategy policy, મેં બદલ્યું નથી):**
1. Stock scanner / EMA candle 15:15 એ અટકે છે (`config/ema-scanner.json` `equityIntradayEndHHMM: 15:15`, scorecard `closeHHMM`). 7-12 થી stocks 15:30 સુધી continuous ચાલશે, તો 15:15–15:30 ના 5 candle લેવા?
2. Paper cutoffs (14:45 entry, 15:15 square-off) એમ જ રાખવા?
3. Expiry-day strategies: settlement હવે 15:00–15:30 VWAP, closing auction નહીં.
4. BSE (SENSEX expiry) નો આવો circular ચકાસ્યો નથી.

**Owner નો જવાબ (29-11):** "હા, 15:30 સુધી લંબાવો, cutoff એમ જ રાખો".
- `config/ema-scanner.json` માં `session.equityIntradayEndFrom: [{from: 2026-12-07, hhmm: 15:30}]` ઉમેર્યું. `ema-scanner/config.js` માં નવો `equityEndMinFor(cfg, day)`, અને `ema-scanner/index.js` ની 7 જગ્યાએ એ દિવસનો સમય વપરાય છે.
- Cutoffs બદલ્યા નથી: છેલ્લો signal 14:45, square-off 15:15.
- 06-12 સુધી કંઈ બદલાતું નથી. Test `test/ema-scanner-equity-end.test.js` 12 pass; scanner ના બીજા suites pass. Commit `fb499e8b2`.
- **07-12 એ ચકાસવું:** Dhan intraday API stock ના 15:15–15:29 minutes આપે છે કે નહીં. હાલ 15:14 પર અટકે છે, કારણ કે continuous trading ત્યાં પૂરું થાય છે.
