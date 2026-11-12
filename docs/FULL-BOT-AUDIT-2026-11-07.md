# Full F&O Bot Audit — 2026-11-07 (read-only)

Portable report so any chat can review/approve without the original session. All checks were
READ-ONLY: no code/config change, no restart, no broker calls (GET to 127.0.0.1:3000 only),
no secrets printed (env-var NAMES and lengths only). Check window: 2026-11-07 21:31–23:00 IST
(Saturday, market closed; last real session Fri 2026-11-06 09:15–15:30).

## 0. Access & live state (verified at 21:31–22:55 IST)

| Item | State | Evidence |
|---|---|---|
| Main bot `node server.js` (PID 21340) | RUNNING, port 3000, started 2026-11-07 19:34:52 IST by logon task `AntigravityBot-Server` | /api/health `status:OK`, uptime; boot-reasons.jsonl |
| Trade mode | PAPER (`autoTrading {sensex:true, nifty:false}`) | /api/health |
| Dhan token | VALID, expires 2026-11-08 13:30 IST, fingerprint 035f1158 | /api/health |
| 4 warehouse helpers | RUNNING (option-warehouse 300s, warehouse-derive 600s, warehouse-capture 300s, warehouse-api :3100) | process table, launcher.log 19:34:51 |
| Watchdog | `Expiry-Friday-5x watchdog` ticking every 5 min, `watchdog-state.json {"misses":0}` | task LastRun, state file mtime |
| Ops health | OVERALL = ATTENTION: signal-health DEGRADED, forward-test FAIL (73 trades), feed OUTAGE ("market closed; not actionable") | GET /api/ops/health |
| stock/ sub-bot (:3100 intent) | NOT RUNNING — port 3100 is held by warehouse-api.js; stock bot disarmed (no STOCK tokens/env) | process scan; live-supervisor |
| Live engines ON | signal-paper (netPnl −17,654.75, 0 open), strangle (₹700k, 34 trades, 26.5% win), gamma-blast (12 trades, PF 0.68), ai-agents | /api/ops/health + engine GETs |

### Market-day / weekend premise (correction)
2026-11-07 is a SATURDAY, not a Friday. Verified: `Date.getUTCDay()=6`, `config/market-holidays.json`
logic, `bt-data/bhav-daily-status.json {day:2026-11-07, status:HOLIDAY, why:weekend}`,
live `GET /api/market-calendar → tradingDay:false, weekend:true, next:2026-11-09, yearCovered:true`.
Consequently all "no 11-07 market data" findings are BY DESIGN, not faults.

## A. Bot & schedule

### A1. Task-by-task (root-level "Expiry-Friday-5x *" names + Antigravity* + backfill)
Times IST; 0=ok, 1=exited non-zero/still-running, 2147946720=never triggered since last, 4294967295=failed/never.

| Task | Action | Cadence | LastRun | Result | Last-success evidence |
|---|---|---|---|---|---|
| Antigravity-Bot-Auto-Start | start-bot.bat (guarded launcher) | Mon–Fri 08:50, NO catch-up, battery-forbidden | 11/06 09:27 | 2147946720 | launcher.log banners; 08:50 slot recently missed (PC off) |
| AntigravityBot-Server | start-bot.bat | AT LOGON | 11/07 19:34 | 0 | LAUNCH 19:34:51, all 5 components `[start] (detached)` |
| AntigravityBot-Tunnel | start-tunnel.bat | logon, **DISABLED** (05/23) | — | — | stale orphan |
| Codex-StockPaper-Backfill-1m | run-stock-paper-backfill.ps1 → `node tools\stock-paper-backfill.js run --yes-call-dhan` | daily 16:00 + logon; Dhan window-gated 16:00–08:00 | 11/07 19:34 | 1 | checkpoint @ 20:13 IST: cursor 1436/428,370, 4,807,636 bars, failed 0, pid 21728 — **worker not alive now** (window gate + weekend) |
| Expiry-Friday-5x EVENTS-EOD | results-watch.bat eod | Mon–Fri 15:50/18:30/21:30 | 11/07 13:30 (catch-up burst) | 0 | results-watch.log `SKIPPED 2026-11-07: weekend` |
| Expiry-Friday-5x EVENTS-PREOPEN | results-watch.bat preopen | Mon–Fri 08:45 | 11/06 09:27 | 0 | log entries through 11-06 |
| Expiry-Friday-5x opening-drive-forward | opening-drive-forward.bat | Mon–Fri 15:45 | 11/06 15:45 | 0 | bt-data/opening-drive-forward.jsonl (193 rows, last TITAN 11-06); log "GATE: NOT REACHED — 10/30 sessions" |
| Expiry-Friday-5x OUTLOOK-EARLY/MORNING | outlook.bat early / morning | 06:30 / 08:45 | 11/06 09:27 | 0 | data/outlook/runs.jsonl |
| Expiry-Friday-5x OUTLOOK-EVENING | outlook.bat evening → chains bhav-daily.js | Sun+Mon–Fri 20:00 | 11/07 13:30 (catch-up) | 0 | bhav-daily-evening.log: nifty→11-06, gaps 11-07 HOLIDAY, `{"ok":false,"missing":3}` |
| Expiry-Friday-5x OUTLOOK-MEASURE | outlook.bat measure | SATURDAY 10:00 | 11/07 13:30 (catch-up of missed 10:00) | 0 | measurement.json 3169 rows, ok=true |
| Expiry-Friday-5x RESULTS-WATCH | results-watch.bat watch | Mon–Fri 08:40 | 11/06 09:27 | 0 | data/results-watch/2026-11-06-* files |
| Expiry-Friday-5x results-watch-enable | one-shot enabler | 2026-10-12 07:55 (consumed) | 10/12 | 0 | inert now |
| Expiry-Friday-5x watchdog | wscript → bot-watchdog.ps1 | every 5 min 24×7 | ticking NOW (result 0) | 0 | state.json mtime current; healthy ticks silent by design |
| Expiry5x-AutoStart | cmd → D:\BACKUP\...\START.bat | logon, **DISABLED** | 07/05 | 4294967295 | orphan pointing at old backup copy |

### A2. What runs on a normal trading day (chronological, IST)
06:30 OUTLOOK-EARLY · 08:40 RESULTS-WATCH · 08:45 EVENTS-PREOPEN + OUTLOOK-MORNING · 08:50 Antigravity-Bot-Auto-Start
(pre-open boot; NO catch-up if PC was off — battery-forbidden) · 09:15–15:30 live session ·
15:45 opening-drive-forward · 15:50/18:30/21:30 EVENTS-EOD ×3 · 16:00 backfill trigger ·
20:00 OUTLOOK-EVENING (+bhav-daily catch-up) · every 5 min watchdog · plus logon/reboot → AntigravityBot-Server + backfill logon trigger.

### A3. Market-hours / holiday / Muhurat handling
- Live gate: `server.js:777-803` `MARKET_OPEN_MIN=555` (09:15) / `MARKET_CLOSE_MIN=930` (15:30);
  `tradingDay = weekday && !holiday`; holiday lookup is FAIL-OPEN (try/catch, logged `holiday-calendar-fails-open`).
- Single combined NSE holiday list: `config/market-holidays.json` (17 weekday holidays 2026 + 2027-01-26,
  "checked 02-10-2026 against Upstox/Kotak copies of the NSE list"). **No separate cash-vs-F&O circular handling**
  — one list, hand-maintained; `market-calendar.js:41 yearCovered()` refuses to guess missing years.
- **Muhurat 2026-11-08 (Diwali Laxmi Pujan, Sunday evening): CALENDAR-AWARE but SESSION-BLIND.**
  `special[]` entry exists ("timings by NSE circular"); data/report layers honor it (`candle-day-cache.js:34-36`,
  `oi-mismatch.js:329`, `stock-report-data.js:288`, `writing-flow.js:83`, `results-watch.js` MUHURAT set),
  but the live trading state machine treats 11-08 as weekend → MARKET_CLOSED_WEEKEND. The Muhurat even-window
  (~18:15–19:15, per NSE circular) is **not encoded anywhere in the live engine**. Gap: if the owner expects the
  bot to trade the Muhurat evening, it will not — it will report "closed".
- Pre-open awareness: `dhan-connector.js:52-58` (stale rules pre-09:00), `fo-spec.js:110-111` (PRE_OPEN 09:00–09:15),
  `option-orb.js:342` (warm-start from 09:14).

### A4. Schedules-area anomalies (ranked)
1. **EF5X auto-start kit (12 tasks, `\EF5X\` S1/S2/S3 coding-lane runners) is 100% FAILING since 2026-11-05 13:03**:
   every run exits 1 with `"C:\Program Files\nodejs\claude.cmd" is not recognized` — that file does not exist
   (no claude* under nodejs dir, no npm global claude, `where claude` empty). 22/22 session logs failed on 11-07.
   Consequence: no daily DAILY-REPORT, no 21:00 push gate, no nightly plans since 11-05. Wrapper level hides the
   failure (Task Scheduler shows mixed 0/1). Owner decision needed: install `claude` CLI (docs/PC-CLAUDE-CLI-INSTALL-ONCE.md
   exists) or re-point the kit.
2. **Recurring EADDRINUSE 3000 crashes** (data/crash.log: 10-24, 11-04 15:00 IST, 11-05 13:08 IST): a second,
   un-guarded `node server.js` (manual START.bat / raw launch) colliding with the running server. The
   `start-bot.ps1:47-56` whole-word guard catches the normal path only.
3. **Today's 19:34 restart root cause**: PC rebooted 17:26 IST (Kernel-Power 42/1 + service stop/start 6006/6005);
   logon at 19:34:06 fired `AntigravityBot-Server` → all 5 components DETACHED via WMI at 19:34:51
   (boot-reasons.jsonl grandparent = WmiPrvSE.exe, confirming the 2026-10-08 detached design). Not a crash.
4. **11-04 stuck-server day**: watchdog saw "port 3000 not answering for hours" (15:09–19:49, ~40 log lines) but by
   design NEVER kills a hung process (`tools/bot-watchdog.ps1:44-52`) — it only starts what is missing.
5. **Scheduler catch-up burst**: all EVENTS-EOD/OUTLOOK tasks show LastRun 11/07 13:30:19 (Saturday) — one
   StartWhenAvailable catch-up of missed runs after the PC woke; programs self-skipped the weekend correctly.
   (Also explains "OUTLOOK-MEASURE, a Saturday-10:00 task, ran at 13:30" — it was a catch-up of the missed 10:00.)
6. **Port 3100 double-default**: `stock/server.js:33` and root `warehouse-api.js:25` both default to 3100; currently
   warehouse-api holds it. Starting the stock bot with defaults would EADDRINUSE the second.
7. **Drift/orphans**: `EF5X-S3-LOOP-WEEKEND` registered trigger (00:18+23h) differs from scripts/schedule.psd1 (09:18, 6h);
   `Expiry5x-AutoStart` → D:\BACKUP copy; `data/watchdog.ps1` (old 60s loop) is vestigial, its "AntigravityWatchdog"
   task does not exist; `bot.log` at repo root is stale since 10-26 (live output goes to `data/logs/server.log`).
8. **Antigravity-Bot-Auto-Start 08:50 has no catch-up** (DisallowStartIfOnBatteries=true, no StartWhenAvailable) —
   if the PC is off at 08:50 the pre-open boot is lost; only a later logon recovers it (11-06: launched 09:27, AFTER the 09:15 open).

## B. Data & stock/option coverage

### B1. Dhan connection & freshness
- Two layers: **WS push** (`dhan-tick-feed.js`, v2 wss, F&O FULL 5-level+OI, stocks/indices QUOTE) + **REST fallback**
  (single-flight, 220 ms floor, `dhan-connector.js:48,705`). A "connected" socket proves NOTHING about quote
  freshness: values served only while the socket spoke within `DHAN_WS_STALE_MS` (20 s); reconnects gate prices by
  `connectionId` until Dhan re-sends.
- Measured 22:00–22:40 IST: Dhan feed `live:true, cov 99.8%, age 7.7–8.2 s, mpm 0` (no trades = market closed);
  selftest 10 pass / 5 warn / 0 fail (SENSEX chain 369 s old post-close = expected; WARN wording only).
- **Receipt vs exchange timestamps are persisted** — `tick-archive.js` (T85) writes `data/ticks/<day>/<SEG>-<HH>.jsonl.gz`
  rows `{t: exchangeTradeTime, r: receiptTime, ...}`; sample NSE_FNO-09: t=1793937155000, r=1793937176242 (~21 s gap
  incl. buffering). Today: 879 instruments hooked, 1,758 rows, **0 drops** (all 5 drop reasons), 27 GB free.

### B2. Per-module coverage (planned / subscribed / received; record times IST)
| Module | Planned | Subscribed | Received | Verdict |
|---|---|---|---|---|
| Index chains | 5 indices (NIFTY/BANKNIFTY/SENSEX/FINNIFTY/MIDCPNIFTY) | 3 index ids WS | NIFTY 147 strikes ×CE/PE live; chains in memory | AVAILABLE (frozen post-close) |
| Subscription manager | 5 idx ×10 strikes/side + F&O stocks ×3/side ×CE+PE | **dryRun=true** (plan-only since 10-14) | data/subscriptions/ 7 day-plans (last 11-06, 939 rows; 534 legs in biggest add-row, expiry 2026-11-23) | AVAILABLE, by design plan-only |
| OI panel | 2,940 near-month contracts | WS FULL | data/oi-panel/eod-*.json **28 days**, 11-06 = 218 stocks ×1 expiry, pcr/ceAdded/peAdded/buildUp | AVAILABLE |
| opt-candles (option 1m) | ATM±3 index + covered stocks | WS | **40 live day-files** (09-26→11-06); 11-06 = 731 series (319 CE / 412 PE), `[ts,o,h,l,c]` **no volume** | AVAILABLE; see E (archiving) |
| EMA scanner / option-atl | 214 F&O stocks, ATM±3, expiry 2026-11-23 | WS | data/ema-scanner/ 5,019 files; cards-2026-11-06.jsonl = 1,927 event cards (998×3m/619×5m/310×15m) | AVAILABLE (11-07 stale = weekend) |
| All-stock-news | 210 NSE F&O stocks | RSS/portals | data/stock-news/2026-11-07.jsonl = 227 rows (media still flows Saturday) | AVAILABLE |
| Gamma-blast | A8 liquid-25 (5 idx + 25 stocks, sha-pinned) | WS FULL | data/gamma-blast-trades.json: 12 trades, 0 open, PF 0.68 | AVAILABLE |
| Strangle | 6 instruments, condor-forced, ₹700k | chain polls | data/strangle-trades.json: 34 all-time, last closed 2026-09-22, netPnl −4,687.96 | AVAILABLE (idle) |
| Pattern-signals | 1m candles + chain fuse | n/a | selftest WARN "0 (no candles / closed)" = correct post-close | UNVERIFIED today (by design) |
| Warehouse L0–L2 | index + stock chains | WS tap | L0_raw/chain 883 MB; close-sweep 11-06: 107 files / 731 contracts / 0 errors; L0_mirror with sha256 sidecars | AVAILABLE |
| Backfill job | 218 F&O stocks × 2021-10-20..2026-10-19 × monthly rolling CE/PE ATM±3 = **428,370 task windows** | own task, 16:00–08:00 window, Dhan 1-day/request | cache/ 20,298 files; cursor **1436/428,370 (0.34 %)**, 4,807,636 bars, failed 0, last write 20:13 IST | IN PROGRESS, on track |
| Stock bot (stock/) | own Dhan connector | — | NOT RUNNING; port 3100 held by warehouse-api; fully disarmed (no STOCK tokens) | STANDBY |

CALL/PUT cross-check: opt-candles 11-06 = 319 CE / 412 PE = 731 total; warehouse 11-06 close-sweep = 731 contracts — consistent.

### B3. Expiry / strike / lot / duplicates
- Active cycle: Nov 2026 F&O monthlies. NIFTY weeklies 11-09/11-17, monthlies 11-23…; BANKNIFTY 11-23; FINNIFTY 12-29;
  MIDCPNIFTY 2027-01-25; SENSEX weeklies Thu 11-12/11-19/11-26, monthly 12-03 (Dhan master fetched 11-06,
  `data/dhan/api-scrip-master-detailed.csv`).
- **REGISTRY EXPIRY-DRIFT (highest-impact data finding):** `instrument-registry.js` hardcodes NSE expiries on
  TUESDAY (lines 232-248; provenance "Upstox contract master 2026-07-09" — a RETIRED source). In the Diwali holiday
  week the exchange shifted weeklys to MONDAY (Balipratipada 2026-11-10 is an NSE holiday): registry computes
  NIFTY nextExpiry=2026-11-10 but the live Dhan master lists 2026-11-09; BANKNIFTY 11-24 vs 11-23. **~15 consumers**
  (afternoon-engine.js:68, alerts-prob.js:87, execution-engine.js:56, pop-seller.js:74 BSM timeToExpiryYears,
  results-watch.js:582, bt-phase4-data.js:277, subscription-manager roll logic, server.js:577/3119/13236/14368)
  all get a wrong T this week; the CHAIN side is unaffected (it fetches Dhan's live expirylist, contract-name.js
  noteExpiryList). Preflight CANNOT catch it: `registry-drift.js:63` checks only [lotSize, tickRaw, strikeInterval,
  expiryType] — expiry DATES are outside the check, so `npm run preflight:registry` would PASS with a wrong calendar.
  Also SENSEX: fresh master shows lot "20.0, 25.0" → registry (lot 20) would flag lot drift on next verify.
- Duplicates: `data/dhan/instrument-map.json` = 220 symbols (210 universe + 10 additive-merged 10-29); per symbol it
  stores equity securityId, option lotSizes[], expiries[] and contract COUNT only (no per-contract securityId list)
  → contract-level duplicate checking is not possible by design; symbol-level: 0 duplicates.
- Lot splits: 39/220 stocks disagree with the frozen source (34 carry old+new, e.g. HDFCBANK 650→750,
  INFY 400→500, TCS 225→250, ITC 1725→1975; ratios cluster ≈2.0 / 1.67 / 2.49 = SEBI post-expiry-week lot
  revisions, e.g. ABCAPITAL 3100 vs 1550, CROMPTON 2150 vs 2325, BOSCHLTD 25 vs 15). `dhan-chain.js:88` takes the
  LAST lot (correct for live); historical pre-split bars must be lot-rebased or old P&L silently mis-sizes.
  **UNVERIFIED both ways: `market-data/india_stock_master.json` (our lot source) is 14 days old** — which side is
  current cannot be told without refreshing it and re-running tools/dhan-map-instruments.js.
- Duplicates check (contract level): instrument-map stores counts only, so 0 contract-level duplicates by
  construction; symbol level = 1 expected duplicate equity securityId (18652 = ICICIPRULI & ICICILIFE, same
  group, distinct map keys) + 1 duplicate ISIN; 2 symbols have no option data; 26 stale `worker.lock.stale-*`
  files archived, never deleted.

### B4. Data-type matrix (AVAILABLE / MISSING / STALE / UNVERIFIED; record times IST 2026-11-07 ~22:40)
| Type | Producer / store | Last record | Verdict |
|---|---|---|---|
| Live price | Dhan WS → data-panel/2026-11-07.jsonl (84 rows) | 22:30, age ~8 s | AVAILABLE (frozen closes) |
| Option 1m candles | data/opt-candles/2026-11-06.json (40 files kept) | 11-06 17:00 | AVAILABLE |
| Option 1m VOLUME | — (opt-candles bars are [ts,o,h,l,c] only) | — | **MISSING (known, documented in census)** |
| Live/1m volume | WS packets 4/8 + ticks | ticks lastAt 19:35 11-07 | AVAILABLE |
| OI / ΔOI | ws-bars OI/IV 1m (.gz ×40 since ~10-29) + oi-panel eod | 11-06 @13:30 on 11-07 | AVAILABLE |
| IV | BSM on last trade/minute, r=6.5% (labeled model; lowVega/staleSpot failures counted, never invented); iv-context.jsonl 341 rows | 11-06 | AVAILABLE (model-derived, labeled) |
| Greeks | Black-Scholes in-memory (option-analyzer.js, T from registry) | — | ESTIMATED (model) **and T is corrupted by the registry expiry drift (B3)** |
| Bid/ask | WS FULL 5-level, depthOk-checked | data/ticks/depth-* (13 & 19 IST today) | AVAILABLE |
| PCR | oi-panel (PUT÷CALL near-month) + /api/oi-change | 11-06 @13:30 | AVAILABLE |
| Hist. 1m index | Dhan REST → bt-data | depth ≈9 yrs (mid-2017, memory-measured) | AVAILABLE |
| Hist. 1m expired options | Dhan rollingoption, 1-day/request since 10-28 | backfill cache, last 20:13 | IN PROGRESS / PARTIAL (since ~2020-Q3 only) |
| Hist. daily NIFTY bhav | bt-bhav-* → bt-data/bhav/ | 3,004 files (2014-09→2026-11-06), 876 MB | AVAILABLE |
| Hist. daily F&O-stock / multi-index bhav | bt-data/bhav-equity, bhav-stocks, bhav-multi | **all 3 stores EMPTY** (`missing:3, ok:false` since last evening run) | **MISSING (unseeded)** — blocks the 5-yr stock daily-history lane |

Units: tick/chain OI & volume = **contract counts** (e.g. oi 5,460,650); bhav rows `NewBrdLotQty` = **lots**
(bt-lib.js:13) — never mix without rebase. **ONE UNVERIFIED UNIT:** Dhan option-volume packets are *believed* to be
SHARES, not contracts — `config/ema-scanner.json:161-169 volumeUnit:"shares", volumeUnitVerified:false`
(docs/181 §3 unmeasured); the 20-day volume-avg gates (stock-moments, relVol) inherit this uncertainty; futures OI
build-up is explicitly "info only until unit measured". Index volume is deliberately `null`, never 0 (`dhan-tick-feed.js:361`);
a zero-session-volume LTP is treated as stale settlement print (liquidity-gate.js:23, stock-options.js:236-239,
dropped in bt-bhav-stocks.js:165 / bt-btst-12y.js:135). Unknown fields are omitted, never written 0 (tick-archive.js:26).

### B5. Warehouse + backfill health
- Warehouse: last log 11-06 76 lines; close-sweep 15:32 = 107 files / 731 contracts / 0 errors; **no 11-07 log = correct
  (Saturday)**. The memory-flagged "opt-candles auto-delete after 40 files" is NEUTRALIZED since Phase 0 (2026-10-09):
  `opt-candles-archive.js` moves day-files via SHA-1-verified gzip to `market-data/opt-candles-archive/<YYYY-MM>/`
  (18 archived gz + manifest; today's file never a candidate). Backfill importer reads live dir OR archive (`readDay()`);
  `--restore` can gunzip history. Residual: `retention.js` delete path guarded by unset `ARCHIVE_ALLOW_DELETE`.
- **capture-census STALLED:** `data/capture-census/` last file 2026-10-30 — the hero-zero base-rate sampling
  (20-clean-session gate, per project memory) has produced no census on 11-02..11-06; the gate input is stale.
- Backfill: cursor 1436/428,370 (0.34 %) in ~3 weeks of gated windows, 4.8 M bars, **0 failures**; today 1,554 Dhan
  calls of the 90,000 global cap (bySource=bot). **MEASURED PACE (new finding):** cursor went 81 → 1436 over
  10-30..11-07 = ~275 task-windows/day → at that rate 428,370 windows ≈ 1,548 days; the AGENTS.md estimate
  (~96 nonstop days at the tools 20k/day share) is off by ~16× — the job is **budget-starved, not data-starved**.
  **Today's run additionally exited 1** (error path, tools/stock-paper-backfill.js:273) after the 20:13 checkpoint
  write — worker died, lock left stale (archived, not deleted). Binding constraint: the task's own 16:00–17:00 daily
  window (~39 day-pieces) + shared 20k tools share, NOT the 90k global cap (0 refused). Anomaly: `progress.log`
  stops at 10-30 (gated writing) — state lives only in status.json; one stale cache `.tmp` from an 11-06 write.

## C. Signals & alerts

### C1. Exact parameters (live-verified 21:45–22:20 IST)
| Module | Parameters | TF | Source | Live state |
|---|---|---|---|---|
| Index/stock EMA-scanner (signal path) | EMA 9/21/50 (SMA-seed, TradingView-consistent); RSI 14; ATR 14; ADX 14; **SuperTrend(ATR10, factor 3)**; VWAP hlc3 session-reset; relVol avg 20; crossGap ≥0.1×ATR14; whipsaw 6; cooldown 3; dayCap 4; maxBarsSinceCross 2; slowSlope 3; warmup ≥200; score ≥60/100, coverage ≥70% | 3/5/15 m built from Dhan 1-min, session 09:15–15:30 | config/ema-scanner.json:41-56,78-114; ema-scanner/signals.js:54-110,202-237 | **ON**: /api/ema-scanner running, warmup 223/223, WS 881/881 subscribed, lastMsgAge 2.1 s; cards-2026-11-06 = 1,927 event cards (BLOCKED 1887 / ELIGIBLE 39 / WATCH 1) |
| Stock-paper SuperTrend+EMA match alert ("supertrend-ema-v1") | **SuperTrend(10, factor 2)** + EMA 9/21, ATR period 10; 6 checks (ST side, EMA order, close beyond EMA9, slopes, no-chase ≤2 ATR & ≤4% from open); score = max(1, #checks×2) → 1..10, labeled UNMEASURED_V1 | finalized 3m candle CLOSE only (1m→3m, 5 s close grace) | stock-paper-movement.js:14-20,26-53,117-148; stock-paper-alerts.js | **ON** INFO_ONLY: /api/stock-paper/movement/alerts running, marketOpen:false, rows:25; 260 alerts last session 11-06 |
| EMA chart overlay (ema-x) | PERIODS **[9,21,50,100,200]** | 5-min sampled | ema-x-engine.js:20 | chart panel; see C5 EMA-80 note |
| alerts-engine trail-exit Supertrend | SuperTrend(10, factor 3) on 5-min option premium | 5m | alerts-engine.js:503-581 | ON (rule 14) |

Note: two distinct SuperTrend configs coexist — index scanner **factor 3** (15-pt score component) vs stock-paper
match alert **factor 2** (the alert's core). Both correct, both labeled; do not conflate.

### C2. Gates (fail-closed on unknown)
warm · fresh(≤2 bars) · time(09:30–14:45) · crossGap · slowSlope · trend15 · whipsaw · cooldown · dayCap ·
adxFloor(≥15) · chopCeiling(≤61.8) · **foBan** (unknown blocks) · **eventDay** (results/board day, unknown blocks) ·
**oi** · **iv** · coverage ≥70%.
- OI gate (`ema-scanner/ivoi.js:110-167`): 15-min OI tilt on ATM CE+PE (strike = nearest to PREVIOUS close, fixed all
  day): an UP cross is BLOCKED when call-OI builds faster (tilt > +4%); DOWN blocked when tilt < −4%. **OI is a
  counter-trend BLOCK, never a direction vote.** Measured on 26,168 pairs (2026-09-17..25): blocks only the ~5% most
  contradicting windows per side. IV gate: block when ATM IV ≥80, or ≥+10 pts/30 min, or percentile ≥80 (≥20 days, else WAIT "DATA MISSING").
- **OI-alone-as-direction check (owner question): RESPECTED in every live engine.** move-watch.js:15/45 explicitly
  "direction not predicted"; ivoi.js OI is block-only; oi-panel.js quadrant uses BOTH price sign and OI sign.
- News: shown BESIDE the score, never inside it; separately measured to NOT predict moves (3 of 187, move-watch.js:13).
- **Bugs found in the delivered Big-Move board (data-explorer-mount.js):**
  - `oiQuadrant` (line 333) branches on PRICE sign only → 2-value approximation; OI-down+price-up (true SHORT COVER) is
    mislabeled LONG_BUILD; the UI (public/js/big-move-watch.js:24) still renders 4 quadrants, 2 of which the producer
    can never emit. The correct 4-way rule exists in oi-panel.js:33-35 and is not reused. Severity: label-risk,
    INFO_ONLY (no order path consumes it).
  - `volRatio` field (line 331) actually carries **oiChgPct** (option OI change %) — UI shows "vol 126×" meaning OI +126%.
    The real volume-ratio logic is offline (D1 F1 bucket) or stock-moments (1.5× 10-day, stock-moments.js:26).
  - F28 expiry_week (frozen spec: "nearest monthly expiry in the session's ISO week"): live code fires only when
    `expiry === session` (data-explorer-mount.js:297-298); the `inThisWeek` helper is dead-broken
    (`exp>=iso && exp<iso`, always false, unused). No "last-2-sessions different rules" logic exists in the signal layer.
  - `gates.otm_block_expiry_week:true` (option-system.json) has **no consumer** — schema-only, inert.

### C3. Alert dedup + delivery chain (COMPUTED vs DELIVERED, with evidence)
- Inbox-level (`alerts.js:31-41,104-131`): `data/alerts-inbox.json`, stable ids, 14 h dedupe (same id updates in place,
  seenCount++), cap 500 rows (oldest READ dropped first; unread protected), stale 48 h. Current: **500 rows = at cap,
  ALL unread; 260× stock-paper-supertrend-ema + 239× alerts-engine + 1× source-silent; 0 duplicate ids.**
  "read" flags are NOT persisted server-side.
- Per-symbol match-alert ledger (`stock-paper-alerts.js:8,41-74`): `data/stock-paper-supertrend-alerts.json` =
  {day: 2026-11-06, 214 symbols}; id = KIND:symbol:day:slot−3m:direction; also cross-checked against live inbox
  rows; malformed file → fail-closed.
- alerts-engine: 15-min dedupe per family, rebuilt from today's jsonl on restart; daily P2 trade cap 30.
- Delivery: signal → `data/alerts-inbox.json` (generated-evidence: 260+239 rows physically there, 11-06→11-07) →
  `GET /api/alerts/inbox` → **global notifier public/js/notify.js:124 (polls ?limit=25, toasts) + public/fo-monitor.html:579**.
  **dashboard.html does NOT consume /api/alerts/inbox** (only /api/hl-alerts) — the owner's main dashboard does not
  surface these alerts. Google Docs mailbox: bot-side runtime NOT_CONFIGURED (creds.json.enc missing; last poll 10-31);
  the MCP-side mailbox in this workspace is a separate configured bridge — not the bot's channel.
- "User actually saw it": no read-receipt mechanism exists; strongest proof = rows physically in inbox + wiring above.

### C4. Recent activity (last session 2026-11-06; no 11-07 market data = correct)
- Latest supertrend match alerts: 11-06, 260 distinct ids (e.g. FINNIFTY UP 10/10 15:18 IST; POLICYBZR CALL 09:45 IST).
- Latest alerts-engine rows in inbox: 11-07 19:34–19:35 IST — P5 "Dhan token sources disagree: MISMATCH + LEGACY_ENV_SET"
  + ONGC/TATASTEEL news P1/P2 rows (filing-driven, post-close).
- data/alerts-engine/alerts-2026-11-07.jsonl: 14 lines (last 13:30 IST). 11-06: 3,353 lines.
- stock-moments: 53 verdicts on 11-06 (SIEMENS vol 3.7× +2.63%, NBCC 2.29× −2.80% WATCH); no 11-07 file (weekend).

### C5. No-repaint protocol status NOW (re-checked, not 10-13)
- Fix round-1/2 code is live: alerts fire only on FINAL candles (sampled bars are provisional, ema-cross.js:28-53;
  late/duplicate ticks → LATE_TICK log, fixture X9; signals.js fresh/STALE gate; point-in-time OI/IV; candle
  identity re-checked before delivery; restart-safe: SignalEngine persisted, alerts-engine rebuilds dedupe/cap).
- **Last formal verdict = `docs/199-no-repaint-evidence-fix2.json` (run 2026-10-09): "PHASE 2 — FAIL"** — 0 current-code
  failures, but 5 requirements NOT TESTABLE OFFLINE (late/dup/out-of-order ticks, WS reconnect, real Dhan REST
  publication latency, click-to-chart browser behavior, live=replay on live days). Each is a §44 blocker.
- T83/T84 WS bars went live 10-12; 10-13 measurement: WS 1-min OHLC 31 % vs official → **L1 stock replay OFF**
  (71.7/86.8 % decision match, needs 100). So the candle engine's live parity that no-repaint depends on is itself
  not passing; no post-10-09 verifier run exists. The public/best-of-best.html "no-repaint scorecard" is a DIFFERENT
  metric (recall × PF) and must not be read as the docs/198 protocol passing (latest: recallEarly 0.018, beatsRandom false, 2026-10-21).
- **EMA-80 note (docs-vs-code contradiction, owner re-decision needed):** commit 338cc193b's message claims
  "EMA-80 restore (PERIODS→[9,21,50,80,200])" and docs/GATE1-UNBLOCK-MISSION-BRIEF says "EMA 80 restore (DONE this
  session)" — but `git show 338cc193b:ema-x-engine.js` line 20 and the working tree both read **[9,21,50,100,200]**
  ("was 80 until 01-10"); the parent commit has the same. The EMA-scanner signal path uses 9/21/50 only.
  `data/config-overrides.json` has NO EMA keys. So EMA-80 is NOT in the running system; 80 was superseded by 100 on the
  same branch. Treat both docs as wrong.

## D. News, subscriptions & AI

### D1. News sources
| Lane | Source / interval | pub vs collected | Dedup / stale | Last item |
|---|---|---|---|---|
| Media RSS | 5 feeds (ET Markets, Moneycontrol, Business Std, Livemint, ET Economy), 10 min (.env NEWS_REFRESH_SEC=600) | `at` only (RSS time), no seen-time field | 48 h, first-8-words title; kept & counted | live 21:44 IST: 210 items, aiEnabled:false |
| News panel | 12 media + NSE announcements/results/insider/deals + SEBI + RBI, per-source clocks, 15 s tick | `newestAt` per source | per-source stores | 17 sources OK 11-07; **nse-results STALE since 11-03, nse-deals DEGRADED since 11-05** |
| Global origins | SEC EDGAR 60 s, PR/GlobeNewswire 60 s, PIB 120 s | **both stored** (publishedAt, seenAt, lagSec) | uid per source+link | last file data/origin-news/2026-11-05.jsonl (2 rows); **no 11-06/07 files** — match-gated writer, rare matches; pipeline liveness UNVERIFIED |
| Buzz | S4 Google News + portals; S5/S2 Reddit; S1 X; S3 YouTube | both stored (at + seen, clamp 60 s) | seen-set per day + 7-day baseline | **LIVE**: gnews 22:05 IST, 435 rows today; Reddit give-up (403 ×12), X/YouTube NO KEYS (n/a self-reported) |
| Results watch | NSE IF_API/FR_API + scheduled EOD snapshots | `at` from NSE sortTime | per-day windows | 11-06 FILED 31 / OUTCOME_FILED 2; 11-07 answered with 11-06 (correct, weekend) |
| All-stock-news | tick-driven save-on-tick; retention keeps everything, gzip >90 days | per-day JSONL | per-day rows | data/stock-news/2026-11-07.jsonl = 227 rows |
| Filing dedup | data/feed-seen.json (SeenStore) | per id | rolling map | mtime 11-07 14:30 |

### D2. Integrations — docs-claimed vs configured-here vs observed-used
| Integration | Documented | Configured here (names only) | Observed-used |
|---|---|---|---|
| Dhan (broker) | live data lane | DHAN_CLIENT_ID / DHAN_ACCESS_TOKEN / DHAN_PIN / DHAN_TOTP_SECRET all set; token file data/dhan-token.json | **LIVE**: /api/health connector dhan, token valid to 11-08 13:30 IST, fingerprint 035f1158 |
| InvestingPro | "verified export" coverage | INVESTING_COM_EMAIL set (no password by design) | static data/investing-propicks.json: **13 stocks, 2026-08-25, 2.5 months stale; NO auto-refresh; /api/propicks/rows returns covered:0 without symbols param** |
| OpenAI | Gujarati news/OI reports (gpt-6.1-sol, openai-stock-report.js:5) | **NO OPENAI_API_KEY in .env or ai-keys store**; BUT the running server process HAS one — injected by the launcher (`start-bot.ps1:79-86` copies User-scope OPENAI_API_KEY into server.js's child environment, in-memory only) | Last 2 generated reports (11-01): **PARTIAL, AI UNAVAILABLE HTTP 401 — no content fabricated**; /api/stock-paper/state claims available:true (the injected key); /api/stock-paper/reports/latest = null. **Zero successful OpenAI calls anywhere in this install** |
| ChatGPT↔Claude Google-mailbox | append-only AGP markers, 5-min dedupe | GOOGLE_MAILBOX_DOC_URL/SIDE/MAILBOX_DEDUPE_MS set in .env | bot-side runtime NOT_CONFIGURED (data/google-mailbox/creds.json.enc missing; last poll 10-31, sent/seen empty). The MCP-side mailbox used by THIS workspace is a separate credential path |
| Claude/Anthropic | claude-ai.js narration; ai-agent provider table | ANTHROPIC_API_KEY set (43 ch, sk- prefix); CLAUDE_AI_ENABLED="TRUE" (UPPERCASE) | /api/claude-status: enabled:false (code gate is `=== 'true'`, case-sensitive → module OFF); last daily-research calls (11-03, 5×) all **HTTP 401 invalid key**. Memory "no Anthropic key" is stale; the key exists but is invalid, and the module is off on the case bug anyway |

### D3. AI agents + daily research
- Pipeline ON by config-override only (`.env AI_AGENTS_ENABLED=false`, `data/config-overrides.json "AI_AGENTS_ENABLED":true`,
  server.js:15595 applies override) — 45 s tick confirmed in code (server.js:12198) and observed live (lastRun advancing
  16:46:39Z → 16:49:55Z → 16:51:25Z). Trades: **all PAPER**, last closed 2026-10-30 14:00 IST (SENSEX CE 74600 STOP,
  −₹2,470.69 incl. charges), no open positions. High bar (minProb 65, 2/day, TP +40/SL −22): no trades in 8 days = normal.
- Daily 16:15 research: tools/daily-ai-research.js + .bat + install.ps1 EXIST, but **the scheduled task is NOT registered**
  (Get-ScheduledTask: no DAILY-AI-RESEARCH). Last evidence 11-03: one bat run, 5/5 calls 401, cost ₹0. **Dead on arrival until a valid key.**

### D4. Risks / features unused
- **AI spend is capless by owner decision (2026-11-03, AGENTS.md):** `api-spend.js` `FIXED_PLAN = env.API_SPEND_FIXED_PLAN !== '0'`,
  .env has no such var → capEnabled=false; guard()/reserve() never block. Spend STILL recorded to data/api-spend/<YYYY-MM>.jsonl
  — but **no monthly ledger file exists** (only reservations.json {} + usdinr-last.json from 11-01): ₹0 AI spend ever recorded
  in this install (consistent with every call 401-ing). Brakes that remain: per-request dailyCapUsd, provider rate limits.
- InvestingPro coverage "current-by-claim, 2.5 months stale in fact".
- Buzz lane delivers Google News + portals only (S1/S2/S3 n/a, honestly self-reported in config).
- Key-state drift: OpenAI key exists only in the live process (launcher-injected). A reboot-from-.env-only loses it
  silently → reports degrade to PARTIAL/401 (honestly labeled, 11-01 precedent).
- CLAUDE_AI_ENABLED "TRUE" vs "true" case trap: one character decides the whole Claude module.

## E. Tests, risk & live-safety

### E1. Test estate (verified 21:35–22:00 IST; branch gate1-openai-audit, HEAD ae809e02f)
- **445 test files** under test/ (the "6 suites" in memory is stale). Runner `node test/run.js`:
  each suite in a child process, 300 s timeout, three outcomes **PASS / FAIL / UNEVALUABLE (exit 3)**
  (unevaluable counted separately, never merged into "passed").
- **Ledger protection:** every run redirects ~30 env overrides (POP_BOOK_FILE, ALERTS_INBOX_FILE,
  MARGIN_RECONCILIATION_FILE, API_CALLS_DIR, TICK_ARCHIVE_DIR, …) to a fresh tmpdir — added after two real
  incidents (2026-09-02 pop-book loss, 2026-09-08 confirmed-signals unlink). A ratchet pins the 45
  unprotected hardcoded data/ paths (admits "an override does not make deletion safe").
- **5 suites touch the running bot (GET-only):** route-smoke (all /api GET routes, warns "several reach the
  broker"), route-guard-install, greek-provenance (1 NIFTY chain read → Dhan), capture-wiring (/healthz),
  alerts-engine (posts to its own ephemeral port-0 server). **No suite restarts the bot or starts a second
  server.js** (verified none require('../server.js') as an app).
- **Last-known results (stale, not evidence now):** 10-23 = 438/438 marked, ui-shell red (full-scroll change) +
  repo-integrity red; 10-22 = 434/438, 4 pre-existing reds; 11-05 (PROGRESS-S2.md:356) = 445 suites,
  **ui-qa + perf-budget red (75 > ratchet 73)**. **No full run recorded against the current uncommitted tree.**
- **Safe-to-run verdict (stated, not executed):** `npm test` is safe read-only in practice — the declared
  uncertainties are (a) ~4 Dhan read-type calls from the live-GET suites against the shared counter (market-closed,
  no orders), (b) the 45 unprotected data/ paths (no known suite writes there; "unlikely, not proven"),
  (c) slow bt-* archives may hit the 300 s per-suite cap. Any single synthetic suite: `node test/<suite>.test.js`.

### E2. Live-risk surface (MEASURED 21:37 IST)
- **Live gate: overall NOT_READY, realTrade BLOCKED, 9 blockers:** broker-place-order "refuses", tradeMode paper,
  3× *_ALLOW_LIVE=false, **reconciliation MISMATCH (open right now, 1 difference between our book and the
  broker's)**, calibration UNEVALUABLE (136 outcomes < 200 gate), model-credential NOT_PROBED,
  fo-source-coverage partial, compliance blocked (SEBI). Ready: heartbeat, forecast-calibration.
  Successor of the "0/6" live-gate (docs/000:585-600, "unchanged across 32 audits").
- **Order paths: 7, ratchet-pinned** (live-supervisor.js:55-183): (1) execution-engine.js:617,804 options ORB,
  (2) afternoon-engine.js:604,799, (3) limit-order-engine.js:410, (4) stock/stock-engine.js:440,561 (only path
  whose connector can answer a real Dhan order), (5) amibroker-bridge.js:634, (6) server.js MANUAL route,
  (7) TradingView webhook (UNAUTHENTICATED external — neutralised by ALLOW_LIVE today; needs an auth decision
  before any live armament). Place-guard: the "one key" 3-path hole was fixed by the central second key in
  `place-guarded.js` (6 of 7 pass through it; reducing-exits skip key 2 by design so a tripped kill can't strand
  an exit).
- **risk-guard.js chokepoint:** refuses placeOrder without a single-use, TTL-bound, instrument/strike/side/qty
  approval; re-checks kill switch + data gate AT SEND TIME (risk-guard.js:244-274).
- **Stop-loss "price with no timestamp" defect: FIXED and tested** (execution-engine.js:800-840 stamps priceAt,
  stop-loss.freshness(); unobservable positions go PRICE_STALE, never HOLD on a frozen price;
  test/engine-stale-price.test.js proves it). Residual: the BROKER stop-order type is still unimplemented
  (stop-loss.js:40, docs/130 §F4) — the software stop is a backup for a broker stop that doesn't exist; in live
  mode a stale feed means the position isn't exited by the bot.
- **Uncommitted D-8 marker diff (risk-guard.js +1, dhan-connector.js +11):** declares
  `positionsDistinguishEmptyFromError` — Dhan getPositions() throws typed errors, so [] means genuinely flat;
  without the diff, broker-positions.js reads Dhan as untrustworthy-empty. Its test expectation is committed
  (test/broker-positions-d8.test.js:63) but UNMET until these two files land. **Highest-leverage open item
  (pairs with the live reconciliation MISMATCH).**
- **Backtest gate cannot say "no" to live automatically:** bt-validate.js (DSR/PSR machinery) had 0 callers at
  audit time — "no validated edge" is a documentation checklist item, not a mechanical veto. The kill-switch
  side works the other way (live-supervisor.js:614-629).
- **`lotSize: 65` hardcoded ×3 in server.js** vs the fail-closed registry (docs/001-F B-4): sizing is right
  "only by coincidence, and only today". Auth is OFF on the control surface (authEnabled:false).

### E3. Evidence-of-edge table (claim / doc / data / OOS / still-valid)
| # | Claim | Doc / data / n | OOS | Still valid? |
|---|---|---|---|---|
| 1 | 1,329-expiry SELLING PASSES DSR @95 % (per-expiry Sharpe 0.1633, DSR 99.93 %, walk-forward 0.163); cost 0.07–0.15 % of index/expiry; deepest DD = 15 % of everything ever made | docs/182:223-267 · bt-expiry-1200.js · 1,229 tradeable expiries, 4 indices, 2014–2026 bhavcopy; MIDCPNIFTY edge fell 97 % when both legs required traded volume | walk-forward + purged 5-fold + DSR charged for 16 variants | Script+data present, unchanged; self-disclosed limits: closes-only prices, bid-ask unmodelled, brokerage = 9.85 % of result where measurable |
| 2 | NIFTY expiry-day BUYING PF 0.94 / 1,200 trades / 197 d = **NO edge** (first-100 PF 1.31 was sample noise) | docs/001-D · REVIEW-bt-real-lookahead.md · bt-real.js | no OOS needed for a no-edge verdict | Stable, independently corroborated |
| 3 | Weekly expiry-day SELLING t=2.50 n=303 **FAILS** DSR bar (0.7918 @10 trials); monthly n=145 no edge | docs/104 addendum 2026-09-08 · bt-expiry-buy-vs-sell.js · NIFTY-only, 448 expiries | DSR charged for 10 declared trials | Different experiment from #1 (close-to-close vs 2-sessions-before) — do NOT merge; "selling PASSES" memory = doc 182 only |
| 4 | Greek buy search: **NO buy survives OOS** — 5,168 trials (14 d stock options) AND 4,608 trials (12 y index options), DSR-FAIL 0/25 | docs/187,188,189 · bt-greek-buy*.js · train 2014–2021 / test 2021–2026 | overlapping holds make the search lenient (self-disclosed); the one "winner" collapses under per-expiry dedup | Reproducible from current source |
| 5 | High-Low confirmed-signal family PF 0.58 ≈ luck (B0 0.57) → INFO ONLY, no auto trades | docs/222 · bt-highlow.js · 12-mo real premium; OOS rule PF ≥1.3 AND n ≥30; gated n=0 | stated | Valid; gate documented, not mechanically enforced (paper only anyway) |
| 6 | "Strangle SHORT 89 % win on 120 d" (memory claim) | docs/002 + docs/042:150 + REVIEW-selling-edge-invalidated.md | — | **REFUTED: look-ahead; net PF 0.55; DSR 76.89 % FAIL; residual 59.4 % win fails deflation at honest trial count. Memory entry is stale — the only surviving selling evidence is #1 (weak).** |
| 7 | Calibration: Brier 0.2969 vs coin-flip 0.25, n=120 → **worse than chance**; gate now at 136/200 outcomes (measured 11-07) | docs/095,104-106 + readiness endpoint | rolling resolved outcomes | No |

**No-test-backing flag:** docs 182/188/222 have no `test/bt-*` regression pinning the numbers; bt-validate.js's
0-caller state means none of these results is mechanically re-checkable from `npm test` — the C numbers are only
as fresh as the doc's date.

### E4. Uncommitted tree (git diff --stat: 13 tracked files, +154/−28) + top-priority fixes
Uncommitted, by risk: (1) api-spend.js cap-removal (owner-documented 2026-11-03 decision, reversible via
API_SPEND_FIXED_PLAN=0; governance, not a defect); (2) D-8 marker pair risk-guard.js + dhan-connector.js
(safety improvement, closes position-truth; **should be committed first**); (3) server.js mounts untracked
ami-export-panel.mount.js (read-only); (4) UI spend/home pages + 2 test files (UI-only, consistent);
(5) config/ema-cross-watchlist.json ±1,118 lines = auto-rebuild artifact (blast-ladder.js re-centred 11-06
for the 11-09 session, not a hand edit); (6) bt-data/opening-drive-forward.jsonl +119 appended rows (by design);
(7) docs (AGENTS.md, PROGRESS-S2.md, TEAM-PROTOCOL.md, docs/241). **Nothing in the diff touches order paths,
place-guarded.js, the kill switch, or the live-gate keys.**

Prioritized fixes (one evidence level each):
1. **Clear the reconciliation MISMATCH + commit the D-8 marker diff** — Measured (readiness endpoint, 11-07):
   paper book ≠ broker book (1 diff) while empty-vs-error is unverified. Highest leverage before anything else.
2. **ui-qa + perf-budget red since 11-05** — Measured; blocks the "all tests pass before push" gate.
3. **Run the safe full `npm test` against the uncommitted tree and record it** — Unknown (last full run 10-23).
4. **Wire bt-validate.js into the research chain (0 callers)** — Verified; all edge numbers are quoted, not re-checkable.
5. **Fix the stale memory "89 % strangle validated"** — Verified-refuted; replace with doc-182's weak PASSES-with-caveats.
6. **Auth decision for the unauthenticated TradingView webhook (order path 7)** — Verified; re-exposed on any live armament.
7. **Replace `lotSize:65` ×3 in server.js with the registry** — Verified; sizing right only by coincidence today.
8. **Registry expiry-date drift check** (from B3) + backfill window/budget decision (from B5: 16× budget-starved,
   today exit-1) + Big-Move oiQuadrant/volRatio labels + F28 expiry-week spec + dashboard inbox wiring (from C).

**Bottom line:** the paper/live perimeter is sound and improving (7 paths ratchet-pinned, place-guard central,
stop-loss defect fixed+tested, live gate NOT_READY on purpose). The test estate is 445 files with a 3-outcome
runner and ledger redirection; safe to run read-only with three declared uncertainties. Edge: **no buy signal
survives anywhere; one real but weak selling edge (doc 182); the 89 % headline is dead; calibration is below
coin-flip Brier and under its gate; reconciliation is MISMATCH now and should clear before anything else is trusted.**

## F. Sources (key claims → evidence; check times IST)
- Bot live state: GET 127.0.0.1:3000 /api/health, /api/ops/health, /api/market-calendar, /api/selftest, /api/ticks/status,
  /api/data-panel, /api/feed/index-chains, /api/strangle/status, /api/gamma-blast/status, /api/claude-status,
  /api/stock-paper/movement/alerts, /api/propicks/rows (all 21:31–22:55 IST 11-07).
- Schedules: schtasks/Get-ScheduledTask + task XMLs exported to data/_probe/; launcher.log:289; boot-reasons.jsonl;
  restart-notes.jsonl; crash.log; watchdog-state.json; results-watch.log; bhav-daily-evening.log; opening-drive-forward.jsonl; data/outlook/runs.jsonl + measurement.json.
- Market clock: server.js:777-803; market-calendar.js:14-41; config/market-holidays.json:24 (special 2026-11-08).
- Data: data/ticks/ (T85), data/opt-candles/, data/oi-panel/, data/ema-scanner/, data/subscriptions/, bt-data/stock-paper-1m-20261020/status.json + public mirror, bt-data/bhav*/status, data/dhan/instrument-map.json, data/dhan/api-scrip-master-detailed.csv, logs/warehouse-2026-11-06.log, opt-candles-archive.js + market-data/opt-candles-archive/.
- Signals: stock-paper-movement.js:14-20,26-53,117-148; ema-scanner/signals.js:54-110,202-237,400+; ema-scanner/ivoi.js:110-167; ema-scanner/candles.js:112-156; data-explorer-mount.js:257-333; stock-paper-alerts.js:8-74; alerts.js:31-41,104-131; data/alerts-inbox.json; data/stock-paper-supertrend-alerts.json; docs/198,199-fix2.
- News/AI: news-engine.js:26,30-32,370,506,568; news-panel.js:38-49,263,344; origin-feeds.js:37-42,131; buzz-lane.js:240,500-533 + config/buzz-sources.json; openai-stock-report.js:5,9,75; ai-keys.js + data/ai-keys/keys.json; api-spend.js:31,37,176-181; claude-ai.js:20; start-bot.ps1:79-86; data/daily-research-log.jsonl.
- No secrets were printed anywhere in this audit.

## G. Reusable re-audit prompt (short)
```
Read-only audit of the F&O bot in C:/Users/Admin/Downloads/Expiry-Friday-5x (Node; main bot :3000, warehouse :3100; Dhan connector; PAPER mode; alert inbox data/alerts-inbox.json; no secrets in output; IST timestamps on every check).
1) LIVE: which bot/warehouse/node processes run; /api/health + /api/ops/health verdicts; Dhan token expiry; logon/watchdog task results; what restarted the bot last and why.
2) SCHEDULE: for each Expiry-Friday-5x/Antigravity*/EF5X* task — action, cadence, lastRun, lastResult, evidence of last success; NSE holiday & Muhurat (config/market-holidays.json special[]) handling in live vs data layers.
3) DATA: per-module planned/subscribed/received counts (CALL/PUT split where measurable); Price/Volume/OI/ΔOI/IV/Greeks/bid-ask/PCR/1m/dailybhav each AVAILABLE|MISSING|STALE|UNVERIFIED with record time; instrument-registry expiry/lot drift vs live Dhan master; opt-candles archive (40-cap neutralized?); backfill cursor/failed/pace (bt-data/stock-paper-1m-20261020/status.json).
4) SIGNALS: EMA-scanner + SuperTrend(10,2/3) params & gates; OI-gate is counter-trend-block only (never direction); Big-Move board oiQuadrant/volRatio labeling; F28 expiry-week vs frozen spec; alert dedup + delivery (inbox rows vs notify.js/fo-monitor wiring); no-repaint verdict (docs/199-fix2 + best-of-best recall metric, keep them separate).
5) NEWS/AI: per-source last item + STALE/DEAD; Dhan/InvestingPro/OpenAI/Google-mailbox/Claude each documented vs configured vs observed-used (no fabricated account claims); api-spend cap state (2026-11-03 capless) + ledger; AI-agents ledger + daily-research task.
6) TESTS/RISK: suite inventory & side-effects (which are read-only safe); risk-guard/order paths; live-gate 0/6 items; uncommitted-tree risk (git status/diff --stat).
Output: simple Gujarati, compact tables, if-this-then-that flow, +/−/± per item, CALL/PUT/WAIT where applicable, data-missing labeled ડેટા મળ્યો નથી, end with આગળનું પગલું; English portable copy under docs/.
```
