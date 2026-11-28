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
