# One-side move tracking scoreboard + stock price check (2026-11-12)

Owner request (2026-11-12): track one-side moves on every NSE F&O stock, and prove the stock price the bot uses is right.
This is step 1 of the "218 stock tracking" plan: measure first. INFO_ONLY, research, paper. No order path is touched.

## What was built

| File | Role |
|---|---|
| `tools/one-side-coverage.js` | Builds the snapshot. Run by hand: `node tools/one-side-coverage.js [--no-history]` |
| `public/one-side-coverage.html` | Static page (Gujarati), rail entry "One-Side Tracking" under Stock |
| `public/one-side-coverage.json` | Generated snapshot (gitignored) |
| `data/one-side/<day>.jsonl` | One appended line per newly detected move per FINAL bar (gitignored, never rewritten) |
| `test/one-side-coverage.test.js` | 7 offline tests (fake bot, temp folders) |
| `public/js/rail.js` | One added row |

No change to `server.js`, the detector (`stock-paper-movement.js`), config, or any strategy. No restart: the running bot
serves `public/` already.

## How it works

1. Stock list = today's dated NSE file `data/fo-eligibility/<day>.json`. The count is read from the file (218 today), never
   hardcoded. If today's file is missing the newest older one is used and flagged `stale`; with no file the tool refuses.
2. For each stock the tool asks the running bot, on loopback only, two routes that read memory only (code checked):
   - `GET /api/ema-scanner/symbol/:sym` — is there a candle source, is it warm (404 = not in the scanner).
   - `GET /api/stock-paper/movement?symbol=` — the one-side detector's own answer on FINAL 3-minute bars.
   0 Dhan calls, 0 AI calls. About 8 seconds for 218 stocks.
3. Each stock gets one tracking state: `TRACKED` (the detector evaluated a FINAL bar), `MARKET_CLOSED`,
   `NO_CANDLE_SOURCE`, `WARMING`, `BLOCKED` (reason kept, e.g. ban, gap, non-FINAL bar), `UNKNOWN` (bot did not answer).
4. Price check: the bot's held 1-minute stock candles (`data/ema-scanner/warm/<SYM>.1m.json`, the rows the detector's
   3-minute bars are built from) are compared with the NSE official daily file (`bt-data/bhav-equity/eq-YYYYMMDD.csv.gz`)
   for the newest day both have. Open, high and low must agree within one tick (0.05).
   - `MATCH` all three agree. `PARTIAL` something differs but stays inside the official range (minutes the bot does not
     hold). `MISMATCH` the bot's high is above / low is below the official one — a wrong price. `NO_BOT_CANDLES`, `NO_NSE_ROW`.
   - The official close is a last-30-minute average, so it is shown but not used for the verdict.

## First results (measured 2026-11-12 21:53 IST, market closed)

| Check | Result |
|---|---|
| NSE list vs bot universe vs candle scanner | 218 / 218 / 218, nothing missing |
| Tracking state | 218 `MARKET_CLOSED` — the detector does not run outside the session, so live tracking is NOT yet measured |
| Price check, day 2026-11-11 | 197 MATCH, 21 PARTIAL, 0 MISMATCH |
| Open / high / low agree | 218 / 198 / 217 of 218 |
| Bot's last 1-minute bar | 15:14 for all 218 |
| Bot volume vs NSE volume | median 95.8 % (min 79.6 %) |

Reading: no wrong price was found. Every PARTIAL case is a high or low the bot does not hold; the bot's stock candles stop
at 15:14, so the last 15 minutes of the session (15:15–15:30) are not seen by the detector. That is a coverage gap, not a
price error. Whether all 21 extremes were made after 15:14 was not checked minute by minute.

## Limits

- The price check is for the last completed day, not today's live price. A live cross-check needs a second price source.
- It checks 1-minute candles from the vendor's REST rows, not the WebSocket-built bars.
- One day is one sample; the check should be repeated daily before it is trusted.
- The snapshot is manual. Nothing runs it on a timer; a schedule needs the owner's approval.
- An older one-side scan from another session exists in `data/one-side-*.json` (13:31–13:35 IST, 210-stock list). It was
  not written by this tool and was left untouched.

## Next (not started)

- Run the tool during market hours to get the real TRACKED / BLOCKED split per stock.
- Decide whether to schedule it (for example every 3 minutes in the session) so detected moves accumulate in the day log.
- Decide what to do about the 15:15–15:30 gap.

## Automatic refresh (owner-approved 2026-11-12, "Yes, every 3 min")

- Windows task `Claude-One-Side-Coverage`: Monday-Friday 09:14 IST, Interactive current user, StartWhenAvailable,
  IgnoreNew, 7-hour limit. Installed by `scripts/install-one-side-coverage-task.ps1 -Install` (never overwrites).
- It starts `scripts/run-one-side-coverage.ps1`, which runs `node tools/one-side-coverage.js --loop`: ONE process for
  the session that takes a snapshot 15 seconds after every closed 3-minute candle (first 09:18:15, last 15:33:15 IST)
  and then exits. One process avoids a console window opening every 3 minutes.
- Lock `data/one-side/loop.lock` (a stale lock is archived, not deleted). Log `data/logs/one-side-coverage-YYYYMM.log`.
- A failed snapshot (bot down) is logged and the loop continues. Weekends: exits at once. Exchange holidays are not
  known to the loop; every stock then reads MARKET_CLOSED.
- Needs the PC awake and the user logged in. The first real session run had not happened when this was written.
- Remove (owner only): `Unregister-ScheduledTask -TaskName 'Claude-One-Side-Coverage'`.

## "Strong start" tag (added 2026-11-13, owner: "Yes, add the tag")

- Rule (fixed by the one-month study, docs/ONE-SIDE-BACKTEST-2026-10-13_2026-11-12.md): a DETECTED one-side move is tagged
  when price is more than 1.82 % from the 09:15 open in the move's direction AND the six-candle move is above 0.76 % AND
  it is within 69 minutes of the open. In the study 28.6 % of tagged signals sat on a 4-20 % day against 4.2 % of all;
  about 7 in 10 tagged signals did not. INFO_ONLY, a hypothesis under live watch.
- Tool: `strongStart()` in `tools/one-side-coverage.js`; row fields `openPx`, `lastPx`, `fromOpenPct`, `minutesFromOpen`,
  `strongStart` (true / false / null). Unknown open gives null, never false. The same fields go into the day log
  `data/one-side/<day>.jsonl`, so the tag can be scored against the day's final move later.
- Page: tile "મજબૂત શરૂઆત", a pill on the move, column "Open થી %", filter "ફક્ત મજબૂત શરૂઆત", one explanation card.
- Source of the open: the bot's own held 3-minute bars. `ema-scanner/index.js` route `GET /api/ema-scanner/symbol/:sym`
  now also returns `sessionBars { day, firstT, open, lastT, lastClose }` (read-only, held bars only, nothing fetched).
  Tested and rejected on 2026-11-13: tick archive (first price at 09:15: 25-31 of 218 equal to the NSE open; pre-open
  print: 208, 181 and 39 of 218 on three days) and the NSE pre-open file IEP (47-97 of 218).
- ACTIVE since the owner-ordered restart 2026-11-13 10:32:55 IST (boot 1794546176491; loop restarted on new code). Earlier note: the running bot (boot 1794452223413) and the running loop (started 09:14) hold the old code. Until the
  bot is restarted after market close the tag shows "—" / "open: ડેટા મળ્યો નથી". The loop picks up the new tool code at
  its next daily start.
- Tests: `test/one-side-coverage.test.js` 10 pass; `test/ema-scanner-live.test.js` passes. `test/ema-scanner.test.js`
  fails on its "only named registration sites reference ema-scanner" ratchet, which already listed eight Codex files;
  the new one-side tools are now in that list too. Not changed here.

## Live finding 2026-11-13: tracking drops when candles are not FINAL in time

- 10:24:29 snapshot: 210 of 218 stocks BLOCKED with "CANDLE NOT FINAL" (and 09:51-09:57 earlier: 6 / 82 / 159 tracked).
  In normal snapshots the source is "FINAL WebSocket 3-minute bars"; in these the bar was not final 15 seconds after
  the candle closed. The server log shows option-chain 429s and feed OUTAGE lines in the same period. Cause not proven.
- Meaning: live one-side tracking is complete most of the time, but there are windows of several minutes where almost
  no stock can be evaluated at the candle close. The snapshot samples once per candle; it does not re-check later.

## Live check 2026-11-13 11:37 IST (owner: "track barabar kare che e check karo")

- Snapshot 11:36:22: TRACKED 151, WARMING 65 (alphabetical, P..Z, "candle history still loading"), BLOCKED 2
  (KAYNES in F&O ban; COROMANDEL "future/malformed/incomplete/sampled bars"). All 151 tracked rows on the fresh
  11:33-11:36 FINAL bar. Warm-up after the 10:32 restart adds about 6-8 stocks per 3-minute candle.
- Price sanity (no second live source, 0 Dhan): today's open from the bot's own bars vs 12-Nov NSE close, 151 stocks:
  median gap -0.21 %, range -2.78 % .. +1.27 %, no odd value.
- Day so far: 14 stocks timed out / not FINAL windows already listed above (09:48, 09:51-09:57, 10:24-10:30) plus the
  restart gap 10:30-10:36 and warm-up.
- Capture miss found: AMBER +12.6 % from open (6056 -> 6820) and never written to the day log - the detector says
  WAIT with "NO_CHASE: more than 2 ATR from EMA9" and "more than 4 % from the session open". MANAPPURAM -4.7 % never
  detected (efficiency 0.15, choppy). ENRIN +5.2 % (first 10:00 UP) and GVT&D +5.0 % (first 09:42 UP) were caught.
  The day log records detections only, so when AMBER's move started is not known from these files.
- No code or config changed by this check.
