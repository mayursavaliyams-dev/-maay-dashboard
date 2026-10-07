# 147 — Ten tasks: primary feeds into the lanes, and three corrections

Built 2026-09-14 (evening). New: `primary-feeds.js`, `feed-seen.js`,
`test/primary-feeds.test.js` (36 assertions), `test/invented-chain-ratchet.test.js`
(2). Wired in `server.js`. Nothing committed; nothing on disk rewritten; the bot
was not restarted, so none of this runs yet.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed in code, data or a live
call · **[UNKNOWN]** not established.

---

## Three corrections first

1. **The F&O scan has a timer.** `docs/137` task 2 and `docs/146` point 47 said
   it ran only on request. Wrong: it runs hourly on the 60-second reconcile tick
   (`FO_SCAN_EVERY_TICKS`, server.js). My search looked for `setInterval` beside
   the monitor's name and missed a counter. Both documents are corrected; the
   cadence is now printed on `/api/fo-monitor`.
2. **Task 8 was already done.** `test/run.js` already redirects
   `ALERTS_INBOX_FILE`, with a note dated today. Task 8 became the sources route.
3. **`data/alerts-inbox.json` is empty.** The 20 test rows measured on
   2026-09-11 are gone. Who cleared it is not recorded.

---

## The ten

| # | task | state |
|---|---|---|
| 1 | Seen-id store for rolling-window feeds | built, tested |
| 2 | SEBI RSS connector | built, live: 30 rows |
| 3 | RBI RSS connector (press + notifications) | built, live: 20 rows |
| 4 | NSE bulk/block/short deals connector | built, live: 354 rows |
| 5 | openFDA India recalls connector | built, live: 50 rows |
| 6 | Feed rows → tier A1 lane events, unioned in the scan | built |
| 7 | Scan cadence on the status route | built (corrected, see above) |
| 8 | `/api/fo-monitor/sources` | built |
| 9 | Exchange-candle reconcile: counted, first success logged | built |
| 10 | Invented-chain ratchet on the candle archive | built; 15 events ≤ baseline, 0 after |

### What the feeds do and refuse to do

- Same contract as `nse-announcements.js`: `ok:false` is "could not look",
  `ok:true` with no rows is "looked, nothing there". A date that cannot be
  parsed stays `null`.
- **Attribution is whole-name only.** A SEBI order or FDA recall becomes an
  event only when a company name from the instrument master appears whole in
  the text, and only for names with at least two meaningful words. "Reliance
  Power" does not match Reliance Industries. Unattributed rows are counted.
- **RBI never becomes a symbol event.** Lane 6's own note says the design has
  not said what should replace the symbol gate for macro items. RBI rows are
  counted and shown on the sources route.
- **Short deals make no event.** They carry quantity only.
- NSE deals drop the session cookie on any failure, the lesson from the
  announcements feed hang.

### Live probe, 14-day window [MEASURED]

| feed | rows | events | unattributed |
|---|---|---|---|
| SEBI | 30 | 0 | 30 (all recovery proceedings) |
| RBI | 20 | 0 by design | counted as 20 |
| NSE deals | 354 | 257 | short rows skipped |
| openFDA | 50 | 0 | 0 F&O firms in the last 50 India recalls |

Most of the 257 deal events are small-cap bulk deals. The scan's F&O gate will
reject those as `NOT_FO`; that is the gate's job, and the rejections are counted.

### Reconcile visibility

`_backfillOptHLFromDhan` now keeps a per-day counter (ok / failed / first success
time) and prints one line on the first exchange-candle reconcile of each day.
After 10,220 silent attempts, tomorrow's log will either show that line or the
counter will show `ok: 0` on `/api/fo-monitor/sources`.

---

## Still unknown

- **[UNKNOWN]** Whether Upstox serves today's option candles during market hours.
  Past days are verified; the intraday endpoint was empty after the close.
- **[UNKNOWN]** Rate limits on SEBI, RBI, NSE and openFDA under an hourly poll.
- **[UNKNOWN]** How many F&O names appear in SEBI orders over a month. The one
  evening sampled had none.

## Operator

1. Restart the bot; then `/api/fo-monitor/sources` shows every feed's state.
2. The decisions in `docs/146` §J still stand: repair write, 08:50 task,
   `CLAUDE_AI_ENABLED=false`, estate fixture, page readers, BSE scope, commit.
