# 254 — S1 after-close fixes, 2026-10-13 (T168, T156, T170 step 1, T139 wiring, T178, T175)

Self-contained summary of six small backend fixes S1 made right after the 15:30 close on Tue 2026-10-13.
Every one had a characterization test written FIRST during market hours on the unchanged code (its §2 pinned the bug);
the fix flips that §2 on purpose. Code was edited only after 15:30. **None is live until the bot restarts** (the
16:0x S1 loop restarts after a full `npm test`). Paper only; no broker order path is touched; 0 Dhan calls.

| Task | Prio | Problem (measured) | Fix | Test |
|---|---|---|---|---|
| T168 | P1 | `/api/fo-monitor/filings` p95 ≈ 3.0 s at 09:16, 10:20, 11:04 (every slow call waited the route's 3 s deadline). Two causes in `nse-announcements.js`: (1) a page call that arrives while an NSE fetch is in flight is handed the same promise and waits, although a last good read exists; (2) a failed fetch never sets `_lastAt` and has no back-off, so every later call starts a new NSE fetch (10:08: 9 calls, 4 failed). | `fetch({ wait:false })` (used by the page route only) answers `IN_FLIGHT` at once when a last good read exists → the route shows it as `LAST_GOOD` with its age. With NO last good read it still waits (route says `SLOW_SOURCE`, as before). A failure starts a back-off (`failGapMs`, default 60 s, env `NSE_ANN_FAIL_GAP_MS`): inside it the answer is `ok:false, reason:'BACKOFF', retryInMs` (never an empty day) and no NSE fetch starts; `force` bypasses it; a success ends it. `status()` adds `inFlight`, `backoffUntil`, `stats.backedOff`. The lanes' scan path keeps the default (waits on the fresh read, single-flight). | `test/fo-filings-inflight-t168.test.js` (§1 survive, §2 flipped, §3 edges); `test/route-snapshot.test.js` pins `wait: false` in the route |
| T156 | P1 | squeezeBreakout: 5 of 14 live alerts were decided on a 5-min bar fetched 20–50 s after its close (not final), and the 10-12 09:15 SENSEX alert fired on 10-09's 15:25 bar (previous session). | `collect()` stamps `fetchedAt` on the 5-min index candles. `evSqueeze` uses a bar only when the candles were fetched ≥ 90 s after its close (`SQUEEZE_FINAL_GRACE_MS`), and only when the deciding bar's IST day is today. A candle set marked `final:true` (official history — `bt-squeeze-60d.js`) is decided at the close as before, so the 60-day backtest is unchanged. Cost: on the live 5-min fetch cadence an alert can arrive one fetch later (correct bar, later). | `test/squeeze-final-bar-t156.test.js`; `test/alerts-engine.test.js` rule-11 fixture now reads at 10:02 (90 s rule); `test/bt-squeeze-60d.test.js` 14/14 live alerts still reproduced |
| T170 step 1 | P1 | 10-13: 4 + 5 short Dhan WebSocket closes (10:33, 13:53–14:01) pushed ema-cross bars to the REST door (over30s 4 → 26). `dhan-tick-feed.js` ignored the close code and reason, so nothing named the cause. | Every socket close is kept as `{at, code, reason, openForMs, intended}` in `stats.lastClose` + `stats.closesLog` (newest 50; a token in the reason is masked). Exposed where the feed status already goes (`/api/data-panel` feeds). Step 2 (bridge a ≤ 10 s hole, docs/250) comes after a few days of codes. | `test/ws-close-code-t170.test.js` |
| T139 | P2 | Per-index outage list wanted by S2 (shape posted 11:14); module `index-outages.js` was built + tested but not wired. | `server.js`: one `IndexOutages` instance, `_idxOut.note(k, at)` right after `feedHealth.noteChainArrival` in `_onIndexChainArrival`; `GET /api/feed/index-chains` adds `outagesToday: { ...view, since, sinceNote }` — `since` = process start (S2 11:38 ask): earlier today is NOT measured, which is not 0. | `test/index-outages-t139.test.js` (module), `test/index-outages-wiring-t139.test.js` (wiring) |
| T178 | P2 | `GET /api/signal` ignores `?inst=` and always answers SENSEX. It is the AmiBroker AFL `PollSignalDetail()` feed (fields read IN ORDER entry, sl, t2, t3, reason) — SENSEX by design. | Body adds `inst:'SENSEX'` at the END (AFL order unchanged). `?inst=<anything but SENSEX>` → `400 {ok:false, error:'SENSEX_ONLY', use:'/api/signal/nifty'}`. No `?inst` (the AFL) and `?inst=SENSEX` answer as before. | `test/signal-sensex-only-t178.test.js` |
| T175 | P3 | iv-oi-ema said "IV history short (93/20 days)" for FINNIFTY / MIDCPNIFTY although 93 ≥ 20; the real cause is no live IV (no chain captured, T137). | When the percentile is null, the days are enough and there is no IV now: `iv.history` = "no live IV now (no chain captured; history N/M days is enough)", flag "no live IV now", the ivFromLow check's why = "no live IV now". A really short history still says "IV history short". | `test/iv-pct-why-t175.test.js` |

Evidence grade: the problems are **Measured** (live-check reports `reports/live-check-2026-10-13-*.md`, T155 report) or
**Verified** by code reading; the fixes are **Verified** by the tests above; the live effect is **Unknown** until the
restart and the next market day's live check (T127 runs 10:20 on 10-14..10-16).

## §T179 — brokerChart config section (S1 loop 18:0x, 2026-10-13)

Owner order "↗ Broker" (S2 T176): the chart link a contract's button opens now lives in config/option-system.json,
checked by the same validator as every other key, saved only through POST /api/config/change (who + reason + confirm).

| Key | Kind | Rule |
|---|---|---|
| brokerChart.broker | text | at most 40 characters, no control characters; '' = not set |
| brokerChart.baseUrl | url | '' or https only; no user:pass@; no query or #fragment key matching login/session/auth/token/jwt/key/password/secret/sig (any case); no placeholder |
| brokerChart.symbolUrlTemplate | url (template) | same rules, and it MUST hold {TOKEN} (Dhan security id) or {SYMBOL} (contract name); no other {...} |

- A refusal names the key and the rule, never the value (a pasted link may hold a secret).
- The file ships '' for all three (schema migration, 3 rows in data/option-system/changes.jsonl, same as T183 running.*).
  The owner's value (MAILBOX 15:44: Dhan / https://tv.dhan.co / '') is NOT set by this commit: it is a config change,
  done through /api/config/change after the restart that loads this code. The Angel One values (14:3x) also validate.
- GET /api/option-system lists the keys with type 'text' / 'url' and their values. The Save form needs a parse branch
  for these two types (send the string as typed) — S2 T176.
- Running bot (booted 17:05) still has the old schema in memory: until the next restart its config Save refuses
  any change with "brokerChart: unknown key" (the same is already true for running.* since 17:25).
- Tests: test/broker-chart-config-t179.test.js 30/30 (was a 5-check characterization), option-config 118, phase0 79,
  config-guard 43, route-snapshot 19, every suite that reads option-config + the ratchets green.

## §T177 step 1 — expiry on four chain routes (S1 loop 18:0x, 2026-10-13)

Measured first (GET /api/contract-name/status at 18:0x, after the 17:05 restart): 2,044 answers, 416,740 contract rows,
29,030 without an expiry. Top of routesWithoutExpiry: /api/option-chain-full 8,885 rows (100 %), /api/ema-scanner 7,984
(97.9 %), /api/oi-change 1,944, /api/watchlist 1,640, /api/oi-signals 958, /api/opt-at-low/outcomes 750, /api/agents/trades 742.

Fix (server.js, additive): option-chain-full, oi-change, oi-signals and watchlist each build their rows from ONE Dhan chain
(meta.chainGetter), whose answer carries `expiry` (ISO date the chain was fetched for — measured: NIFTY 2026-10-13,
SENSEX 2026-10-15, BANKNIFTY 2026-10-27). Each body now has `expiry: chain.expiry || null` at the top; the contract-name
hook inherits it into every CE/PE row and still accepts it only when the Dhan master or a Dhan expiry list has it.
Test: test/contract-expiry-t177.test.js 18/18 (source + enrich on each answer shape; an unlisted expiry and a null expiry
still print "—"). Live at the next restart. Next (step 2): ema-scanner rows, opt-at-low (+ outcomes), agents trades,
pattern-signals, option-strike-history — each from the expiry its own data was built from, never a computed weekday.
- Step 2 (18:1x): /api/ema-scanner cards[].ivoi.oi.ce/pe carried the Dhan security id only as `id` (index.js observeOi
  passes L[side].securityId). ema-scanner/ivoi.js now also sends `securityId` (same value), which contract-name resolves
  in the Dhan master — e.g. 85090 → "COFORGE 27 OCT 2026 CE 1860.00" (was "COFORGE — CE 1860.00"). 26 scanner/ivoi suites
  green; the scanner guard lists the T177 test as a read-only site. Live at the next restart.
- Step 3 (18:1x): /api/pattern-signals reco.buy/sell (388 rows, 100 % no expiry). The reco strikes come from
  _psFetchAnalytics: NIFTY/BANKNIFTY = /api/<idx>/options/analytics (one Dhan chain; both routes now send
  `expiry: chain.expiry || null`), SENSEX = the held Dhan chain (sensex-dhan-chain patternAnalytics now returns its
  `expiry`). Each signal carries `expiry` of that chain; the hook names both legs. T177 test 28/28; pattern / analytics /
  sensex suites green. Left for T177: opt-at-low (+ outcomes) and agents trades — their records were built from a chain
  whose expiry was never stored, so an expiry can only be added for NEW records (engine change, next loop), never
  back-filled by guessing; option-strike-history answered `error` without ?symbol= (to read next loop).
- Step 4 (18:2x): /api/option-strike-history (360 rows) sends `expiry: chain.expiry || null` the same way (it needs
  ?strike=, which is why the 18:1x probe without it answered an error). T177 test 30/30.
- Step 5 (18:2x): /api/orb-signals today[] rows carry `expiry` of their analytics chain (the same _psFetchAnalytics as
  pattern-signals); the optional back-test days carry none on purpose (old days, never guessed). T177 test 31/31.

## T200 — 10-13 evening commits live (2026-10-14 08:2x, read-only GETs, 0 Dhan calls)

The PC rebooted at 00:30; Task Scheduler `AntigravityBot-Server` started the bot (+ 4 warehouse workers) at
08:19:57 IST, so the bot runs the HEAD code (last code commit 0bd76aa6). Checked live at 08:26:

| check | answer |
|---|---|
| /api/phase2/verify?day=2026-10-13 | 200; file = reports/phase2-verify-2026-10-13-ws-bars.json, source = the ws-bars jsonl, kind ws-bars, verdict FAIL |
| /api/buzz/status reddit | on:false, N/A, 65 blocked runs, "stopped asking (reddit.giveUpRuns 12)" |
| /api/move-watch | session 2026-10-14, prev 2026-10-13, horizon 2026-10-26 (Tue 10-20 holiday skipped: 7 sessions) |
| /api/stock-hl (day 10-13) | 213/213 stocks carry lowFrom/highFrom; low from open 17, high from open 12 |
| /api/contract-name/status | 10,722 rows, 83.9 % with expiry (76 % at 10-13 17:05), 0 truncated |
| /api/signal?inst=NIFTY | 400, byDesign true, "Signal: SENSEX only (by design)" |
| /api/option-system brokerChart | Angel One, tradeone/chart, openMode hash-ef5x, tabName angelone-chart |
| /api/reaction-ladder/status | ICICIGI 27-OCT active; auto rule from 2026-10-16 |
| /api/running-strikes | n 0 with asOf + why (pre-market) |
| /api/health token | dhan, valid, expires 15:45:57 IST; _dhanTokenCheck renews below 3 h left (every 30 min) |

Full suite 08:27–08:31 (2 shards): 388 passed, 0 failed, 2 UNEVALUABLE under load (capture-wiring,
greek-provenance — both pass alone; the bot had booted 7 min earlier).

## T223 — retired Dhan OAuth routes said "runs on Upstox only" (2026-10-14 08:3x)

GET /api/dhan/token-status (and /api/dhan/login, /oauth-callback) answered 410 with "The Dhan account was closed on
2026-09-18. This bot runs on Upstox only." — false since the Dhan move (health: connector dhan, TOTP token valid).
Now: still 410 / ok:false, text "The Dhan OAuth consent flow is retired: the token is minted by TOTP into
data/dhan-token.json and renewed automatically.", same tokenStatus / connectorStats pointers. Test
test/dhan-oauth-410-t223 10/10 (failed first on the old text). Live at the next restart (evening; none in market hours).

## T168 §4 (2026-10-15 00:0x) — the call that STARTS a refresh

Measured 10-14 13:18 (live-check): filings p95 3,013 ms again, 1 call of 10; the others <= 1 ms. That call was
not in flight and not in a back-off: the min gap since the last success had passed, so it STARTED the NSE
refresh and waited the route's whole 3 s deadline with a last good read in hand (the fix of 10-13 covered
only calls that arrive while a fetch is already in flight).

Fix (nse-announcements.js fetch): with `wait:false`, no `force`, and a last good read, the call starts the
refresh and answers at once `ok:false, reason:'REFRESHING', inFlight:true` (never an empty day); the route
shows the last good read as `LAST_GOOD` with its age; the refresh runs on and the next call gets it.
`status().stats.background` counts these. Unchanged: no last good read → the starting call still waits
(route says `SLOW_SOURCE`); `force=1` still waits; the scan path (default `wait:true`) still waits; a
background refresh that fails starts the 60 s back-off as before.

Test: `test/fo-filings-inflight-t168.test.js` §4 — characterization first on unchanged code (16/16, the
starting call waited 157 ms of a 150 ms deadline), then flipped: 23/23. nse-announcements 29,
filing-events 30, route-snapshot 19, ratchets green. Backup backups/s1-t168-0015_2026-10-15/.
NOT live until the next restart. Acceptance left: live-check filings p95 < 2 s on two reads of a market day.

## T226 diagnosis (2026-10-15 00:0x, read only, 0 Dhan calls)

Measured (data/orb-scanner/ema-cross-latency-2026-10-14.jsonl, 220 stock alerts): by candle-close hour
09 ws n 41 p90 1.75 s · 13 rest n 14 p50 697 s · 13 ws n 80 p90 1,245 s (27 over 30 s) · 14 ws n 78 p90
1.95 s · 15 ws n 7 p90 1.77 s. All 41 alerts over 30 s are candles 13:05-13:50; the last late alert was
13:52:21 (UJJIVANSFB 13:10-13:15, 2,242 s). From 13:50 on, every alert is <= 2 s. The bot booted 13:06:26
after the PC woke (sleep 09:56-13:06, A22). The 13:12 read (5 late alerts) saw only the start of this.

Mechanism (Estimated — code read; the boot process kept no warm-up times):
- ema-scanner decides a symbol only once it is warm (`needsRead` needs `x.warm`); its warm-up is SERIAL
  (`for … await warmOne`) at ORDINARY priority on the shared Dhan data lane (decision 2026-09-29: at high
  priority a mid-day warm-up starved the ORB scanner for ~15 min). Past days come from the disk cache, so a
  same-day boot is ~1 intraday call per symbol, 218 symbols.
- ema-cross warms its own queue on the same lane at the same time: 3,196 instruments (213 stocks first,
  then 2,983 option contracts), one call each when started after the open.
- 218 symbols in the ~46 min from 13:06 to 13:52 = ~12.7 s per symbol, vs 3.5 s per symbol for the quiet
  20:14-20:26 warm-up of the same process (/api/ema-scanner warmup 218/218 in 12.6 min).
- A WebSocket bar of a symbol that is not warm yet waits too, so "src ws" alerts were late as well.

Not a bug in the alert door: a mid-day boot costs the scanner's warm-up. The cause of the boot was the PC
sleep (A22). Candidate fix (T244, needs a measured choice first, outside market hours): put the scanner's
same-day warm-up (1 call per symbol, ~218 calls) ahead of ema-cross's OPTION warm pass, e.g. ema-cross
starts its OPT pass only when the scanner's warm-up has finished; and record each boot's warm-up
start/finish so the next mid-day boot is Measured, not Estimated. Bar: a mid-day boot is warm < 10 min.

### T244 step 1 (2026-10-15 00:1x) — a late stock alert names its wait

ema-cross.js: the STOCK_ALERT row of ema-cross-latency-<day>.jsonl now carries `lastWait {reason, candle, forMs}` = the
WAIT that held this stock's decisions until the pass that emitted the alert (buckets decide in order, so its candle can
be earlier), or null. After a mid-day boot it reads `WARMUP INCOMPLETE` — the T226 mechanism becomes Measured at the
next such boot instead of Estimated. Additive field in the log only; the alert object, decisions and timing are
unchanged. test/ema-cross-wait-reason-t244 5/5 (characterization first: 3/4, "lastWait undefined"); ema-cross 52,
ema-cross-final 26, stock-alerts 13, feed-order 6, reconcile-restart 9; FULL 401/401. Backup
backups/s1-t244-0020_2026-10-15/. Live at the next restart. Steps 2-3 (warm order) still open.
