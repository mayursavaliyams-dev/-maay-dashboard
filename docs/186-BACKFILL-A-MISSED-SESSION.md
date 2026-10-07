# 186 — Backfilling a session the bot missed (2026-10-07)

Owner: *"AJE PC CLOSE HATU BOT NE LIVE DATA MALYO NAI TO AJNO DATA UPDATES KARVO"* — the PC was
off; the bot got no live data; update today's data.

## 1. What happened

| | |
|---|---|
| machine booted | 2026-10-07 **18:57:36** IST |
| bot started | 18:58:18 (launcher, warehouse helpers with it) |
| session | 09:15–15:30 — **missed entirely** |

## 2. What a normal day leaves on disk, and what today had at 19:40

| data | 2026-10-06 | 2026-10-07 before | recoverable? |
|---|---|---|---|
| `opt-candles/` index-option 1-min bars | 5.8 MB, 618 legs | **none** | **yes** — broker 1-min bars for legs that traded |
| `opthl/` session high/low map | 68 KB | 1 KB (2 legs) | **yes** — through the server's own reconcile |
| `btst/oi-<day>.json` closing OI | 2,852 contracts | **none** | **yes** — post-close OI is the day's final |
| `orb-scanner/<day>.json` | 3.4 MB | none | **yes** — the scanner's own replay |
| `stock-options/` 210-stock chain snapshots | 11 MB | none | **no** — see §5 |
| `ema-scanner/cards-*` | 6.2 MB | 6.1 MB | already rebuilt by the scanner's warm-up at boot |
| `gb2-score-log`, `stock-moments`, `blast-watch/min`, `fo-eligibility` | present | none | **no** — computed live, at the moment |
| warehouse raw ticks | — | — | **no** — a tick not captured is gone |

## 3. Index-option candles and the high/low map — `tools/backfill-today.js`

**Two files, two writers, on purpose.**

- `data/opt-candles/<today>.json` is written by the tool. The running server cannot overwrite
  it: `_persistOptCandles` returns early when its in-memory day holds no bars, and a process
  started after the close holds none. A later restart the same day reads it back through
  `_restoreOptCandles`, which also rebuilds the high/low map from it.
- `data/opthl/<today>.json` is **not** written by the tool. The server rewrites that file from
  memory every 60 s — measured at 19:41 it held 2 legs, because someone had opened one strike's
  history page. A file written from outside would be replaced within a minute by the server's
  near-empty copy. So the tool asks the server's own `/api/option-strike-history` for each
  traded strike, which runs `_backfillOptHLFromBroker` — the same code that reconciles every
  live day — and the server persists the result. One writer.

**Which legs:** the post-close option chain from the same connector the bot reads live (so the
expiry is the one the bot would have recorded), keeping a leg only if its volume today was
above zero. Bars are kept 09:15–15:29; Dhan returns option bars to 15:39, which the live
recorder never saw.

**One honest difference:** the live recorder samples the LTP; these are the broker's one-minute
OHLC bars, which contain every trade in the minute. A backfilled day is slightly *richer* than a
live one, not identical to it. The file carries `source` and `backfilledAt` so a reader can tell.

### Result

| | NIFTY | BANKNIFTY | SENSEX | total |
|---|---|---|---|---|
| expiry (nearest, as live) | 2026-10-13 | 2026-10-27 | 2026-10-08 | |
| legs that traded today | 180 | 214 | 218 | **612** |
| legs that did not | 36 | 100 | 158 | 294 |
| one-minute bars | 65,365 | 76,683 | 78,269 | **220,317** |
| window | 09:15–15:29 | 09:15–15:29 | 09:15–15:29 | |

612 requests, **0 failed, 0 legs empty**, 11 minutes; every bar has a consistent OHLC
(`low ≤ open, close ≤ high`, low > 0). For comparison, the live day before held 618 legs.

**SENSEX is the visible difference:** the live recorder kept 15,625 SENSEX bars on 10-06, the
backfill has 78,269. The live poller samples SENSEX less often than NIFTY/BANKNIFTY, so a live
SENSEX day has gaps; broker bars do not. A study that compares a backfilled day with a live one
must know this — the `source` field on the file is there for that.

**High/low map:** 409 strikes asked of the server, 409 answered. The server's own file then held
**612 legs** — and every one has **exactly** the high and low of the candle file (612 of 612
identical, 0 impossible `high < low`). Two independent paths over the same broker data, agreeing
to the paisa.

One leg needed a second ask: NIFTY 20950 PE (₹1.60–₹2.90, traded all 375 minutes) — the server's
first reconcile got an empty reply ("No intraday candles yet"), a transient answer from the
broker; asked again, it filled. The cross-check is what found it.

## 4. BTST closing OI — `tools/backfill-btst-oi.js`

Why it matters more than it looks: `btst.js` measures OI change against "the previous session's
15:25 snapshot", and `oi-panel.js` takes the **latest** `oi-<day>.json` dated before today. With
no file for 10-07, tomorrow's "one-day OI change" would silently be measured against 10-06 — a
two-day change under a one-day label. Nothing would fail.

Rebuilt from the contract list of the previous snapshot (2,852 contracts, all still listed) and
post-close quotes — after the close the exchange's OI is the day's final figure, which the
15:25–15:30 snapshot approximates. `at` is the real time of the quote, not a pretended 15:25.

| | |
|---|---|
| contracts | 2,852 of 2,852 |
| requests | 4 |
| OI changed vs 10-06 | 2,638 (1,631 up, 1,007 down) — it is today's OI, not a copy |
| e.g. HDFCBANK 700 CE | 61,27,550 → 80,58,050 |

## 4b. ORB scanner — its own replay

`POST /api/orb-scanner/replay?day=2026-10-07` (loopback only; refused while the market is open).
The scanner rebuilds the day from exact one-minute candles and writes
`data/orb-scanner/2026-10-07.replay.json`, which `GET /api/orb-scanner?day=2026-10-07` serves.

| | 2026-10-06 (live) | 2026-10-07 (replay) |
|---|---|---|
| stocks | 213 | 213 of 213, 0 failed |
| signals | 216 | 235 |
| volume spikes | 4,018 | 5,003 |

A replayed day is built from exact candles for every bar; a live day mixes sampled bars with
exact ones, so the two are close but not the same measurement — the file name says `.replay`.
Dhan's equity intraday ends at 15:15 (docs/184 §3), which is the scanner's own square-off, so
the replay loses nothing to it.

## 5. What cannot be rebuilt, and why

- **210-stock option-chain snapshots** (`stock-options/`): IV, greeks, bid/ask and OI *by the
  hour* exist only at the moment they are read; the chain endpoint serves the present. A single
  post-close snapshot was considered and **rejected**: the archive's readers (the stock-option
  high/low tracker, `daySeries`) treat each line as an intraday sample, so one closing snapshot
  would become that day's "high" and "low" for every strike — a wrong number that looks right.
- **Live scores and ledgers** (gamma-blast v2 score logs, stock moments, blast-watch minutes,
  F&O eligibility): computed from the live state at the time; there is no history to compute
  them from afterwards.
- **Raw ticks** (warehouse L0): a tick that was not captured is not stored anywhere.

## 6. Doing this again

After any missed session, the same day, after 15:35:

```
node tools/backfill-today.js            # dry run: what traded, how many requests
node tools/backfill-today.js --write
node tools/backfill-btst-oi.js --write
curl -X POST "http://127.0.0.1:3000/api/orb-scanner/replay?day=YYYY-MM-DD"
```

**It must be the same day.** `backfill-today.js` reads the post-close chain to find which legs
traded and at which expiry; the next morning that chain is a different day. Both tools refuse
to overwrite a day that was recorded live.
