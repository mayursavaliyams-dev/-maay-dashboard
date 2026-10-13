# 217 — Stock High Low: the stock twin of "Buy Low → Sell High"

Date: 2026-10-09 · Page: `/stock-hl.html` · API: `/api/stock-hl`, `/api/stock-hl/days` · Status: built, tested, **paper / research only**

## 1. What the owner asked for

"Add a STOCK HIGH LOW panel below the two Buy-Low entries in the rail." The index page
`capture.html` ("Buy Low → Sell High — all strikes") shows, for NIFTY / SENSEX / BANKNIFTY strikes, the
day low, the day high, their times, the LTP and the low→high multiple. This page does the same for the
**213 F&O stocks** Blast Watch records, every contract on their ladder (ATM ±3, CE and PE).

## 2. What the page shows

Two views, one table at a time (the page fits one screen; only the table scrolls).

**Per stock** (default) — one row per stock:

| Column | Meaning |
|---|---|
| Spot | the stock's last traded price, change from the day's open |
| Stock low / Stock high | the stock's own day low / high and their times |
| Best contract | the contract with the best low-then-high capture, among the selected side and strikes |
| Buy low / Sell high | that capture's buy print and sell print, with times |
| Capture × | sell ÷ buy, in time order |
| Low→High | minutes from buy to sell |
| ≥2× contracts | contracts whose high ÷ low reached 2×, and how many of them made the low FIRST |
| Max high÷low | the biggest high ÷ low on the stock in either order ("high first" marked) |
| Near low | contracts whose LTP is within the near-low % of their day low |
| Expiry | `EXPIRY` / `EXPIRY-1` flag |

**All contracts** — one row per contract: Day low (time), Day high (time), High ÷ low, Low first? (YES /
NO · high first), Low→High minutes, Best capture (in time order, buy→sell times), LTP (minutes old),
From low % (LTP above the day low), Prints (snapshots at which it traded), the stock's price and day
range, Expiry flag.

Filters: day (any recorded day), stock search, CE / PE, ATM / ±1 / ±2 / ±3 / all recorded, min ×
(high ÷ low), min low ₹, "near low now" (LTP within X% of the day low — the same idea as
`option-atl` / `/api/opt-at-low`). Every column sorts (click again to reverse; a missing value sinks in
both directions, never sorts as 0). Missing values render as "—", never 0.

Click a row → `chart-any.html` for that option (`?q=SYM&type=CE|PE&expiry=&strike=&tf=1&at=<epoch s of
the minute's candle>`) at the low; clicking a high / sell cell opens it at the high / sell minute. The
stock name opens Stock View (`links.js` `agLinks.stock`).

Refresh: in place, every 30 s in market hours, every 5 min otherwise, only for today (a past day's file
never changes) and only while the tab is visible. The chip shows the time of the last update and the
time of the recording's last snapshot.

## 3. Data and the print rule

Source: `data/blast-watch/min/<day>.jsonl.gz`, written by `blast-watch.js record()` once a minute. Each
gzip member holds either a header `{keys, o, at}` (`S:<SYM>` = stock spot, `<SYM>|CE|<strike>|<expiry>` =
contract) or a row `{m, t, p, v, oi}` aligned to the latest header (`v` = cumulative day volume).

- **A price is a trade only when that contract's day volume rose since its previous snapshot.** The first
  snapshot of the day counts when its day volume is above zero (a trade today). A carried LTP with no new
  volume can set neither a low nor a high. A snapshot without a volume field is not counted (strict; the
  number is reported as `reader.noVolumeSnapshots`). Same rule as `tools/opening-drive-forward.js`
  `isPrint()`, without its price-change fallback.
- **Restarts.** A restart writes a new header; 2026-10-09 has six, two of them stock-only (213 keys). Rows
  are always read against the header above them, and a contract's state carries across headers, so a
  restart neither resets a low nor creates a fake print.
- **LTP** = the last snapshot at which the volume rose (so low ≤ LTP ≤ high always); its age is measured to
  the latest snapshot in the file, not to the wall clock.
- **Low first**: the first time the low printed is before the first time the high printed. Null when the
  low and high are the same print.
- **Best capture**: the maximum of (print ÷ lowest earlier print) over the day — the best buy-low-then-
  sell-high that existed in time order. It equals high ÷ low exactly when the low came first.
- **ATM** = the recorded strike nearest the stock's last traded price. The ladder (7 strikes) is fixed
  when Blast Watch starts, so a stock that moved far can have its ATM at the edge — "ATM ±3" then
  excludes some recorded strikes ("All recorded" shows them).
- **Expiry flag**: `EXPIRY` on the expiry date, `EXPIRY-1` on the session before it (weekends and
  `config/market-holidays.json` skipped). Spreads there are 8-22% (docs/196).

Reading: today's file is read **incrementally by byte offset** (only the new gzip members; a member still
being appended does not decompress, so the offset is not advanced and it is re-read next time). A past
day is read once and kept (today + the two most recently opened past days). A full day reads in ~0.2 s;
an incremental refresh ~10 ms. The API caches each answer 30 s.

## 4. What it cannot see (stated in the payload's `notes`)

1. Minute **snapshots**, not ticks and not 1-minute bars: a low or high made and reversed between two
   snapshots is missed, so the true range is wider than shown.
2. LTP is the last trade, not a bid/ask.
3. High ÷ low ignores order; only "Low first" / "Best capture" describe a pair someone could have
   taken, and nobody times both ends — this is hindsight, a ceiling, never a P&L.
4. Buying stock-option lows was measured on 12 years (docs/189, 996,944 ATM buys): no buy rule survived
   out of sample. The page says so in its first line.

## 5. Today's numbers (2026-10-09, recorded 09:15 → 15:30, 341 snapshot rows, 6 headers)

All recorded strikes (213 stocks, 2,982 contracts):

| | count |
|---|---|
| traded at least once | 2,737 |
| never traded (no rising-volume snapshot) | 245 |
| high ÷ low ≥ 2× | 235 |
| … of which the low came first | 92 |
| … of which the high came first | 143 |
| best in-order capture ≥ 2× | 96 |
| high ÷ low ≥ 5× | 0 |
| LTP within 5% of the day low at the close | 676 |

At the default filter (ATM ±3 around the last price: 2,210 contracts): 168 reached 2×, 76 with the low
first, 77 with a best capture ≥ 2×. Best single in-order capture: GMRAIRPORT 95 CE, ₹0.62 at 15:04 →
₹1.95 at 15:25 (3.15×) on a late-session stock rally (stock day volume jumped ~50 M at 15:08). Earlier
days for comparison (all strikes, ≥2× / low-first): 10-05 104 / 43, 10-06 214 / 67, 10-08 427 / 226.

Of today's 1,083,525 stock + contract snapshots that carried a volume, 657,076 (61%) showed no new
volume since the previous one — the share the print rule keeps out of the lows and highs.

## 6. Files

| File | Role |
|---|---|
| `stock-hl.js` | reader + builder (`StockHL`, `DayBook`, `feed`, `build`, `expiryFlag`) — read only |
| `stock-hl.mount.js` | `GET /api/stock-hl`, `GET /api/stock-hl/days`, 30 s cache |
| `public/stock-hl.html` | the page (tokens.css, rail.js, links.js, market-day.js, fit.js, one `data-fit` region) |
| `public/js/rail.js` | one line, right after "Buy Low — measured" |
| `test/stock-hl.test.js` | fixtures: stale price ignored, low/high/time, low-before-high, two key headers, missing → null, filters, incremental read, mount |
| `server.js` | one guarded mount block (§8) |

Backups of the edited files: `backups/stock-hl_2026-10-09/`.

## 7. API

`GET /api/stock-hl?day=YYYY-MM-DD&sym=&side=CE|PE&atm=0..3|all&minX=&near=&minLow=&view=stocks|contracts`

- `day` defaults to the newest recorded day; `atm` empty/`all` = every recorded strike; `near` = keep
  contracts whose LTP is within that % of the day low (also sets the per-row `nearLow` flag; default 5).
- `view=stocks` omits the contract rows, `view=contracts` the stock rows (default both).
- Answer: `{ ok, day, today, recordedFrom, recordedTo, recordedToHm, recorderAgeMin, nearPct, filters,
  counts: { all, shown }, reader, stocks[], contracts[], notes[], source, label, days[], servedAt }`.
  Unknown values are `null` (the page renders "—").

`GET /api/stock-hl/days` → `{ ok, days: [newest … oldest] }`.

## 8. server.js — the mount (written here before it was added)

One guarded block, immediately after the `iv-oi-ema mount` block:

```js
/* >>> stock-hl mount (docs/217-STOCK-HIGH-LOW.md) — read only, no order code >>> */
try { require('./stock-hl.mount.js').mount(app); console.log('[stock-hl] mounted — /stock-hl.html, /api/stock-hl, /api/stock-hl/days'); }
catch (e) { console.error('[stock-hl] mount failed:', e.message); }
/* <<< stock-hl mount <<< */
```

Rollback: delete that block, the rail line, and the four new files. Nothing else references them.

## 9a. Time of day LOW strip (added 2026-10-09, owner: "TIME LOW WALI BAR ADD KARO")

A bar strip above the table: for the selected day and the current filters (stock search, side,
strikes, min ×, min low ₹, near low), **how many contracts made their day LOW in each 15-minute slot**
(25 slots, 09:15 … 15:15; the 15:15 slot also takes the 15:30 closing snapshot).

- **LOW** bar (solid) per slot; its green bottom segment = those lows whose day high came LATER and
  reached ≥ 2× the low (low first and high ÷ low ≥ 2). The % above a slot is that share of the slot's
  lows (shown only where it is above zero).
- **HIGH** bar (lighter, beside it) = contracts whose day high printed in that slot.
- One linear scale for both bars. Hover / keyboard focus shows the counts; clicking a slot lists only
  the contracts whose low was in it (the per-stock view switches to "All contracts", since the slot is
  a contract filter); clicking it again, or the chip, clears it.
- A contract with no low (never traded: no snapshot with rising volume) has no low time — it is left
  out and counted ("n without a low"), never put in 09:15. A time outside 09:15–15:30 would be counted
  as "outside" (none on 2026-10-09).
- **No API change, no restart.** It is counted in the page from the contract rows `/api/stock-hl`
  already returns (`lowHm`/`lowAt`, `highHm`/`highAt`, `lowFirst`, `x`). The page now always asks
  `view=both` (per-stock view used to ask `view=stocks`): ~1.3 MB at ATM ±3 instead of ~0.13 MB, served
  from the API's 30 s cache in ~20 ms on localhost. SVG built once and updated in place (bars glide).

2026-10-09, default filter (ATM ±3, 2,210 contracts; 2,103 lows placed, 107 without a low):

| slot | lows | then ≥2× (low first) | highs |
|---|---|---|---|
| 09:15 | 685 (33%) | 57 (8%) | 855 |
| 09:30 | 60 | 7 (12%) | 135 |
| 09:45 | 53 | 6 (11%) | 75 |
| 14:00 / 14:15 | 135 / 217 | 0 / 0 | 91 / 170 |
| 15:00 | 87 | 3 (3%) | 34 |
| every other slot | ≤ 119 | 3 in all (10:30, 10:45) | |

Reading: 70 of the 76 low-first ≥2× contracts made their low in the first 45 minutes. The afternoon
cluster of lows (14:00–14:30, 352 lows) produced none. The 09:15 slot is partly mechanical — the
day's first traded snapshot is a candidate low for every contract — and 13:00 is empty (no snapshot
rows in that slot on this day's recording). Hindsight, one day: a description, not a rule.

## 9. Not done / next

- The routes exist only after the owner's session restarts the bot (this work did not restart it).
- No ₹-per-lot column: the stock lot sizes are in the contract master, not the six-instrument registry;
  a per-lot figure on a guessed lot would be a fabricated number.
- The capture numbers are hindsight. Whether any rule could have taken them is a backtest question,
  and docs/189 already answered it for ATM buys: no.


## T18 (2026-10-13 21:2x, S1): open outside the shown low–high

Reported 46 of 213 stocks on 2026-10-09 with the open outside the low–high. Measured (tmp/s1-t18-open-2120.js, read
only, vs the official NSE bhav-equity): 10-09 46 and 10-12 17 cases — in **63 of 63** the recorded open equals the
official open and lies inside the official range; the one-snapshot-a-minute low/high was simply too narrow (e.g.
KOTAKBANK open 438, sampled low 438.25, official low 437.85). Since the open is a traded price, the stock spot's
low/high now include it: low = open when open < sampled low (lowFrom 'open', lowHm 09:15, lowAt = 09:15 IST of that
day), same for the high; otherwise lowFrom/highFrom 'snapshots'. Widening by the open stayed inside the official
range in 63 of 63. Option contract rows are unchanged (they have no recorded open). Test
test/stock-hl-open-t18.test.js 6/6 (failed first on the old code); stock-hl 77. Backup
backups/s1-t18-2120_2026-10-13/stock-hl.js. Live after the next restart.
