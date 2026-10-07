# 169 — All 210 F&O Option Chains, Live, and a Restart That No Longer Redefines "Open"

Date: 2026-09-17 · Mode: paper only · No broker call added · No commit.

## 1. The request

"Add all 210 stocks with their option chain, updating regularly."

## 2. What already existed — Verified

`stock-options.js` already swept every F&O stock's nearest-expiry option chain: 15 stocks per 60-second tick inside market hours, all 210 in ~14 minutes, each record archived to `data/stock-options/<date>.jsonl` (3.3 MB by 10:26 IST). Live at 10:27 IST: 183 chain calls, 0 failed.

What was missing: **no page and no route showed the 210** — only the top five "movers" on `/fo-monitor`.

## 3. Two defects found before building — Measured

**A restart emptied the data and redefined "open."** `latest` and `dayFirst` lived only in memory. After each of the day's restarts the table would have been empty for ~14 minutes, and the day's "first record" became the first one after the restart. POWERGRID's ATM call read **since open −3.95%** — identical to "since the last sweep". Restored from the archive, the same contract read **+5.80%** since its 09:25 record. The sign was wrong.

**83 of 210 stocks showed no "since open" at all.** By 10:37 IST their ATM strike had rolled (e.g. 360ONE 1040 → 1060 as spot moved 1040.7 → 1050), and a different contract correctly has no percentage. But the first record holds every strike, so today's ATM strike can be compared with **its own** first price — the same contract. 360ONE: strike 1060 CE +10.0%, PE −23.7%.

## 4. What was built

| Piece | What it does |
|---|---|
| `StockOptionsStore.restoreToday()` | At boot, rebuilds `latest` and `dayFirst` from today's archive. Live: 1,192 lines, 210 symbols, 0 unreadable, ~45 ms. Restored strikes carry bid/ask/delta as **null** (never archived) and the record is marked `restored`. |
| `stock-option-table.js` (pure) | One row per stock: spot, ATM strike, ATM CE/PE, straddle and straddle % of spot, ATM IV, since-open for CE/PE/IV (same contract, with its basis), PCR, OI change, volume, max-pain distance, spread, DTE, age, sector, lot, ban, board meeting. A stock not swept is a `NOT_SWEPT` row; a failed read keeps the last good numbers; past 30 minutes a row is `STALE`. |
| `GET /api/stock-options/table` | All 210 rows from memory — **no broker call on page load**. States the sweep cadence, and `meetingsKnown`: before the calendar has been read in the process, a blank meeting column is UNKNOWN, not "no meeting" (measured: after a restart POWERGRID, VEDL and FEDERALBNK all read `meeting: null`). |
| `GET /api/stock-options/chain?s=` | One stock's full chain, strike by strike, from the held record. |
| `public/option-chains.html` | Search, sector and state filters, sort on any column, auto-refresh every 60 s while visible, click a row for the full strike chain. Listed in the rail as **Option Chains 210**. |

**Update cadence is unchanged, deliberately:** each stock is re-read once per sweep (~14 min). Raising the per-tick count would raise broker calls; broker call governance (the 2026-07-27 rate-limit) has not been re-measured for it.

## 5. Live verification, 10:40 IST

`total 210 · FRESH 210 · median age 12 min · meetingsKnown true · since-open blank 0 (85 via the strike's own first price) · restored 210`. Headless-Edge screenshot: all 210 rows, BAN tag on BANDHANBNK, board-meeting tags, chips for fresh/stale/not-swept/failed.

## 6. Tests

`test/stock-option-table.test.js` (new) 26/26 · `ui-shell` 89/89 · full suite **180/180**. A silent `catch` written in the new route was caught by `catch-triage` and replaced with a stated `meetingsError`.
