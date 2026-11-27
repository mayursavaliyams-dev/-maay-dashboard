# Bot Guide (built from the live system)

Built 2026-11-27T15:26:17.658Z by tools/bot-guide-build.js. LIVE = checked on the running bot / Windows tasks at build time.

## ડેટા ક્યાંથી આવે છે

- Broker connector: dhan; Dhan token valid true, expiry 2026-11-28 14:40:09 IST. — *route:/api/health* · LIVE
- Live feed pool: 5 connection, ક્ષમતા 22500 instrument, state OK. — *route:/api/subscriptions/status* · LIVE
- One-side tracking: 218 F&O stocks, data gap 2. — *route:/api/continuous/status* · LIVE
- Dhan F&O News: દર 60 સેકન્ડ (07:30–16:00), Market Movers દર મિનિટ, pre-open gap 09:05–09:16. — *task:Claude-Dhan-News · task:Claude-Market-Movers · task:Claude-Preopen-Gap* · LIVE

## Engine શું કરે છે

- ONE-SIDE: આજે 266 alert, phone પર 15. — *route:/api/continuous/status* · LIVE
- EARLY 9:15: alertsEnabled false, final 2026-11-27 09:31. — *route:/api/early915/status* · LIVE
- ONE-SIDE: label COLD — 20d live n 57, PF 1.2, random pct 0; S3: NO EDGE (WORKING needs ≥ 20 live days [3], n ≥ 30, PF ≥ 1.3, random ≥ 95 and S3 PROMISING) — *route:/api/edge/strategies* · LIVE
- LATE ONE-SIDE: label COLD — 20d live n 17, PF 0.7, random pct 8; S3: NO EDGE (WORKING needs ≥ 20 live days [3], n ≥ 30, PF ≥ 1.3, random ≥ 95 and S3 PROMISING) — *route:/api/edge/strategies* · LIVE
- LATE3: label COLD — 20d live n 17, PF 0.7, random pct 4.5; S3: NOT TESTED (WORKING needs ≥ 20 live days [3], n ≥ 30, PF ≥ 1.3, random ≥ 95 and S3 PROMISING) — *route:/api/edge/strategies* · LIVE
- LATE11: label HOT-UNPROVEN — 20d live n 2, PF 1.43, random pct 1.3; S3: NOT TESTED (WORKING needs ≥ 20 live days [3], n ≥ 30, PF ≥ 1.3, random ≥ 95 and S3 PROMISING) — *route:/api/edge/strategies* · LIVE

## બોટ શું આપે છે

- Morning Brief PDF 09:14 અને Day Report PDF 15:50 → reports/daily-pdf. — *task:Claude-Morning-Brief-PDF · task:Claude-Day-Report-PDF* · LIVE
- Stock High Low માં bot alert નો સમય, Buy @ alert, Alert→High (દર 3 મિનિટ). — *task:Claude-Alert-Capture* · LIVE
- Scanner Scorecard: દરેક scanner / news 15:15 સુધી સાચા / ખોટા / break-even. — *config/scanner-scorecard.json:8*
- બધું INFO_ONLY / paper — એક પણ broker order નહીં. — *route:/api/execution/status* · LIVE

## ક્યાં જોવું

- Morning Brief — 09:15 પહેલાં · દુનિયા · gap · news (/morning-brief.html) — *public/js/rail.js:76* · LIVE
- World Clock & Markets — Live world · news · ⟳ update (/market-clock.html) — *public/js/rail.js:78* · LIVE
- Dhan F&O News — Dhan · sentiment · paste + verify (/dhan-news.html) — *public/js/rail.js:90* · LIVE
- News Map — Sources → engines → panels · missed? (/news-map.html) — *public/js/rail.js:91* · LIVE
- Stock High Low — Stock options · day low→high (/stock-hl.html) — *public/js/rail.js:109* · LIVE
- Market Movers — Dhan Pro · top volume / OI / price · first seen (/market-movers.html) — *public/js/rail.js:110* · LIVE
- Pre-open Gap — 09:05–09:16 · gap · buy/sell imbalance (/preopen-gap.html) — *public/js/rail.js:88* · LIVE
- Day Report — સાંજે · scorecard · alert→high · movers (/day-report.html) — *public/js/rail.js:77* · LIVE
- Scanner Scorecard — પહેલી વાર · ✅ / ❌ / ➖ % (/scorecard.html) — *public/js/rail.js:132* · LIVE

## A day of the bot

- **logon** Antigravity-Bot-AtLogon — Start the bot (guarded launcher, starts only what is missing) 1 min after logon. Owner decision 2026-11-23. (next —, છેલ્લું: error 1) — *task:Antigravity-Bot-AtLogon* · LIVE
- **logon** Codex-StockPaper-Backfill-1m — Owner requested 20-Oct-2026: resume fixed five-year F&O stock and rolling CALL/PUT 1-minute backfill. No order (next 2026-11-28 16:00, છેલ્લું: error 2147946720) — *task:Codex-StockPaper-Backfill-1m* · LIVE
- **logon** EF5X-RUNNER-WATCH — EF5X non-stop runners: start S1/S2/S3 runner if dead (logon, 08:50, every 10 min). DISABLED until owner says t (next 2026-11-27 21:05, છેલ્લું: error 3) — *task:EF5X-RUNNER-WATCH* · LIVE
- **logon** EF5X-CATCHUP — AUTO-START KIT: after logon, one loop per session whose slot was due in the last 60 min (in sequence) (next —, છેલ્લું: OK) — *task:EF5X-CATCHUP* · LIVE
- **દર 1m** Antigravity-Bot-Watchdog — Every minute: /api/health; 2 failures in 60 s -> restart via start-bot.ps1 with the reason (max 1 per 10 min). (next 2026-11-27 20:57, છેલ્લું: OK) — *task:Antigravity-Bot-Watchdog* · LIVE
- **દર 10m** EF5X-RUNNER-WATCH — EF5X non-stop runners: start S1/S2/S3 runner if dead (logon, 08:50, every 10 min). DISABLED until owner says t (next 2026-11-27 21:05, છેલ્લું: error 3) — *task:EF5X-RUNNER-WATCH* · LIVE
- **આખો દિવસ** EF5X-S1-LOOP — 48 વખત/દિવસ, પહેલું 00:00 — AUTO-START KIT: S1 loop every 30 min (:00/:30), market guard 09:00-15:40 trading days (next 2026-11-27 21:00, છેલ્લું: OK) — *task:EF5X-S1-LOOP* · LIVE
- **આખો દિવસ** EF5X-S2-LOOP — 48 વખત/દિવસ, પહેલું 00:10 — AUTO-START KIT: S2 loop every 30 min (:10/:40), market guard 09:00-15:40 trading days (next 2026-11-27 21:10, છેલ્લું: OK) — *task:EF5X-S2-LOOP* · LIVE
- **આખો દિવસ** EF5X-S3-LOOP — 48 વખત/દિવસ, પહેલું 00:20 — AUTO-START KIT: S3 loop every 30 min (:20/:50), market guard 09:00-15:40 trading days (next 2026-11-27 21:20, છેલ્લું: OK) — *task:EF5X-S3-LOOP* · LIVE
- **3-min** EMA scanner: 3 / 5 / 15-min bars across the F&O list — *config/ema-scanner.json:16*
- **06:30** Expiry-Friday-5x_OUTLOOK-EARLY — Next Session Outlook, 06:30 edition: US closes + Nikkei/KOSPI opens (docs/227). INFO ONLY. (next 2026-11-30 06:30, છેલ્લું: OK) — *task:Expiry-Friday-5x_OUTLOOK-EARLY* · LIVE
- **07:30** Antigravity-Bot-0850 — Start the bot before the 09:15 open on weekdays (guarded launcher). Owner decision 2026-11-23. (next 2026-11-30 07:30, છેલ્લું: error 1) — *task:Antigravity-Bot-0850* · LIVE
- **07:30** Claude-Dhan-News — Dhan News Headlines collector (INFO_ONLY), owner 27-11-2026 (next 2026-11-30 07:30, છેલ્લું: હજી ચાલ્યું નથી) — *task:Claude-Dhan-News* · LIVE
- **07:30** Claude-Indirect-News — World move -> F&O stock indirect news (bot-made, measured links), owner 27-11-2026 (next 2026-11-30 07:30, છેલ્લું: હજી ચાલ્યું નથી) — *task:Claude-Indirect-News* · LIVE
- **07:30** EF5X-S1-NOTE — AUTO-START KIT: S1 morning note / pre-market plan (next 2026-11-28 07:30, છેલ્લું: OK) — *task:EF5X-S1-NOTE* · LIVE
- **08:15** EF5X-S1-TOKEN — AUTO-START KIT: S1 read-only token check Mon-Fri (never skipped) (next 2026-11-30 08:15, છેલ્લું: OK) — *task:EF5X-S1-TOKEN* · LIVE
- **08:30** Antigravity-Token-Check — Mon-Fri 08:30 + 16:00: ask the bot for the Dhan token state and refresh (mints only when < 3 h left). One shar (next 2026-11-30 08:30, છેલ્લું: OK) — *task:Antigravity-Token-Check* · LIVE
- **08:40** Expiry-Friday-5x_RESULTS-WATCH — F&O results board meetings in the next 5 sessions + docs/193 lifts (context, not a signal). docs/224. (next 2026-11-30 08:40, છેલ્લું: OK) — *task:Expiry-Friday-5x_RESULTS-WATCH* · LIVE
- **08:40** EF5X-OVERNIGHT-REPORT — Daily 08:40: reports/overnight-<date>.md (local, no AI, no broker). Owner 2026-11-24. (next 2026-11-28 08:40, છેલ્લું: OK) — *task:EF5X-OVERNIGHT-REPORT* · LIVE
- **08:45** Expiry-Friday-5x_EVENTS-PREOPEN — Pre-open digest: results/board meetings/ex-dates/ban list/expiry -> data/results-watch/<day>-preopen.json + Gu (next 2026-11-30 08:45, છેલ્લું: OK) — *task:Expiry-Friday-5x_EVENTS-PREOPEN* · LIVE
- **08:45** Expiry-Friday-5x_OUTLOOK-MORNING — Next Session Outlook, 08:45 edition: US closes + all Asian opens (docs/227). INFO ONLY. (next 2026-11-30 08:45, છેલ્લું: OK) — *task:Expiry-Friday-5x_OUTLOOK-MORNING* · LIVE
- **08:50** Antigravity-Bot-0850 — Start the bot before the 09:15 open on weekdays (guarded launcher). Owner decision 2026-11-23. (next 2026-11-30 07:30, છેલ્લું: error 1) — *task:Antigravity-Bot-0850* · LIVE
- **08:50** EF5X-RUNNER-WATCH — EF5X non-stop runners: start S1/S2/S3 runner if dead (logon, 08:50, every 10 min). DISABLED until owner says t (next 2026-11-27 21:05, છેલ્લું: error 3) — *task:EF5X-RUNNER-WATCH* · LIVE
- **09:00** Claude-Preopen-Gap — Pre-open gap + imbalance for 218 F&O stocks 09:05-09:16 (INFO_ONLY), owner 27-11-2026 (next 2026-11-30 09:00, છેલ્લું: હજી ચાલ્યું નથી) — *task:Claude-Preopen-Gap* · LIVE
- **09:14** Claude-Market-Movers — Dhan Market Movers every minute 09:15-15:30 (INFO_ONLY), owner 27-11-2026 (next 2026-11-30 09:14, છેલ્લું: હજી ચાલ્યું નથી) — *task:Claude-Market-Movers* · LIVE
- **09:14** Claude-Morning-Brief-PDF — Save morning page as PDF to reports\daily-pdf (owner 27-11-2026) (next 2026-11-30 09:14, છેલ્લું: હજી ચાલ્યું નથી) — *task:Claude-Morning-Brief-PDF* · LIVE
- **09:14** Claude-One-Side-Coverage — One-side tracking scoreboard v1: weekdays 09:14 IST, one process, one snapshot after every closed 3-minute can (next 2026-11-30 09:14, છેલ્લું: OK) — *task:Claude-One-Side-Coverage* · LIVE
- **09:15** Claude-Alert-Capture — Bot alert -> high for Stock High Low (INFO_ONLY), owner 27-11-2026 (next 2026-11-30 09:15, છેલ્લું: હજી ચાલ્યું નથી) — *task:Claude-Alert-Capture* · LIVE
- **09:15** EARLY 9:15 — 09:15–09:30 momentum watch (INFO_ONLY) — *early915/mount.js:3* · LIVE
- **09:30** ONE-SIDE lane 09:30–10:00, LATE ONE-SIDE 10:00–15:00 (phone alert cap per lane) — *oneside/mount.js:116* · LIVE
- **10:00** Expiry-Friday-5x_OUTLOOK-MEASURE — Next Session Outlook: weekly walk-forward re-measurement on refreshed history (docs/227). (next 2026-11-28 10:00, છેલ્લું: હજી ચાલ્યું નથી) — *task:Expiry-Friday-5x_OUTLOOK-MEASURE* · LIVE
- **15:15** Intraday square-off / signal cutoff — *config/option-system.json:24*
- **15:30** Session end (scorecard) — *config/scanner-scorecard.json:9*
- **15:35** EMA-cross reconcile vs official exchange minutes; Blast Watch day file — *ema-cross.js:918*
- **15:50** Claude-Day-Report-PDF — Save evening page as PDF to reports\daily-pdf (owner 27-11-2026) (next 2026-11-30 15:50, છેલ્લું: હજી ચાલ્યું નથી) — *task:Claude-Day-Report-PDF* · LIVE
- **15:50** Expiry-Friday-5x_EVENTS-EOD — Verify each results meeting against NSE/BSE filings (filed/postponed/not yet/missing) + next-session reaction  (next 2026-11-27 21:30, છેલ્લું: OK) — *task:Expiry-Friday-5x_EVENTS-EOD* · LIVE
- **16:00** Antigravity-Token-Check — Mon-Fri 08:30 + 16:00: ask the bot for the Dhan token state and refresh (mints only when < 3 h left). One shar (next 2026-11-30 08:30, છેલ્લું: OK) — *task:Antigravity-Token-Check* · LIVE
- **16:00** Codex-StockPaper-Backfill-1m — Owner requested 20-Oct-2026: resume fixed five-year F&O stock and rolling CALL/PUT 1-minute backfill. No order (next 2026-11-28 16:00, છેલ્લું: error 2147946720) — *task:Codex-StockPaper-Backfill-1m* · LIVE
- **16:50** EF5X-S2-PART — AUTO-START KIT: S2 daily report part to MAILBOX (next 2026-11-28 16:50, છેલ્લું: OK) — *task:EF5X-S2-PART* · LIVE
- **16:50** EF5X-S3-PART — AUTO-START KIT: S3 daily report part to MAILBOX (next 2026-11-28 16:50, છેલ્લું: OK) — *task:EF5X-S3-PART* · LIVE
- **17:00** EF5X-S1-REPORT — AUTO-START KIT: S1 DAILY-REPORT.md (Gujarati, 8 sections; never skipped) (next 2026-11-28 17:00, છેલ્લું: OK) — *task:EF5X-S1-REPORT* · LIVE
- **18:30** Codex-Stock-Weekly-Backtest — Codex stock weekly report v1; offline latest five completed regular NSE sessions; 18:30 IST; no orders or bot  (next 2026-11-28 18:30, છેલ્લું: OK) — *task:Codex-Stock-Weekly-Backtest* · LIVE
- **18:30** Expiry-Friday-5x_EVENTS-EOD — Verify each results meeting against NSE/BSE filings (filed/postponed/not yet/missing) + next-session reaction  (next 2026-11-27 21:30, છેલ્લું: OK) — *task:Expiry-Friday-5x_EVENTS-EOD* · LIVE
- **19:30** Claude-Event-DB-Daily — F&O event database daily refresh v1: NSE public bhavcopy, local import, 3/5-day study, page snapshot, backup;  (next 2026-11-28 19:30, છેલ્લું: OK) — *task:Claude-Event-DB-Daily* · LIVE
- **20:00** Expiry-Friday-5x_OUTLOOK-EVENING — Next Session Outlook, evening edition for the next NIFTY session (docs/227). INFO ONLY. (next 2026-11-29 20:00, છેલ્લું: OK) — *task:Expiry-Friday-5x_OUTLOOK-EVENING* · LIVE
- **20:30** Claude-Data-Retention — Daily 20:30: keep C:\Expiry-Friday-5x light (ticks/ws-bars 20 days on C:, older to E: archive; iv-history/raw- (next 2026-11-28 20:30, છેલ્લું: OK) — *task:Claude-Data-Retention* · LIVE
- **21:00** EF5X-S1-PUSH — AUTO-START KIT: S1 push gate (TEAM-PROTOCOL 5) - the only run allowed to push (next 2026-11-27 21:00, છેલ્લું: OK) — *task:EF5X-S1-PUSH* · LIVE
- **21:30** Expiry-Friday-5x_EVENTS-EOD — Verify each results meeting against NSE/BSE filings (filed/postponed/not yet/missing) + next-session reaction  (next 2026-11-27 21:30, છેલ્લું: OK) — *task:Expiry-Friday-5x_EVENTS-EOD* · LIVE
- **22:30** EF5X-S1-PLAN — AUTO-START KIT: S1 nightly plan (TASKS + ROADMAP; never skipped) (next 2026-11-27 22:30, છેલ્લું: error 1) — *task:EF5X-S1-PLAN* · LIVE

## OFF

- AmiBroker: બંધ / કાઢી નાખ્યું — config/ami-integration.json નથી અને side bar માં AmiBroker page 0 છે. — *config/ami-integration.json (absent) + public/js/rail.js* · LIVE
- Claude AI: /api/claude-status = enabled true, key હાજર true; પણ છેલ્લો સફળ AI જવાબ 2026-11-26 12:30 IST, છેલ્લા 7 દિવસમાં 161 / 3547 call સફળ — એટલે AI હકીકતમાં ચાલતું નથી. — *route:/api/claude-status + data/api-spend ledger* · LIVE
- Claude key ની expiry તારીખ 2026-11-21 19:03 નોંધાયેલી છે. source: old doc, not re-checked. — *docs/ANTHROPIC-GATEWAY-BASE-URL-2026-11-08.md*
- Live orders: બંધ — execution enabled false, liveOrdersPossible false, tradeMode paper. — *route:/api/execution/status* · LIVE
