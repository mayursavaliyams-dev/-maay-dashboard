# Scanner Scorecard — research and definitions (2026-11-26)

The owner asked, for every scanner and watchlist alert, when it first appeared (🟢 first time vs 🔴 repeat, with the first time shown) and how many of them were right, shown as counts and %, for example "25 સાચા · 10 ખોટા · 2 break-even".

Build: `signal-ledger/` (sources, ledger, mount), `config/scanner-scorecard.json`, `tools/scorecard.js`, `public/scorecard.html` (Evidence hub), `test/signal-ledger.test.js`.

It is **non-invasive**: no scanner was edited. Each adapter reads the file that scanner already writes. There are 0 broker calls, and all output is INFO_ONLY.

## Sources found

| Scorecard source | Persisted file | Direction | Signal time | Held days |
|---|---|---|---|---|
| ONE-SIDE | `data/continuous/<day>-alerts.jsonl` | `dir` ±1 (STARTING/RUNNING, phone lane or screen) | `seenAt` (else bar close) | 2 (25-11, 26-11) |
| EARLY 9:15 WATCH | `data/early915/<day>.jsonl` result rows | WATCH CALL / PUT | 09:30 | 3 days (no WATCH result yet) |
| EARLY 9:15 candidate | same, rows with candidate + side that ended WAIT | side UP/DOWN | first-candidate minute + 1 min | 3 days |
| ALERT &lt;rule&gt; (2940 contracts) | `data/alerts-engine/alerts-<day>.jsonl`, DELIVERED rows only | `fields.side` CALL=+1 / PUT=−1; others = INFO | alert `at` | since 24-10 |
| SUPERTREND+EMA (Stock Paper) | `data/alerts-inbox.json` (500-row cap) | id …:UP / DOWN | inbox `at` | inbox only, ≈ today |
| EMA 9/21 3m / 5m / 15m | `data/ema-scanner/cards-<day>.jsonl` | cross UP / DOWN | the bar end of the first observation of that cross | 21 days since 26-10 |

Considered but not scored:
- **btst**: picks are next-day trades, outside the intraday horizons.
- **writing-flow**: already writes its own `outcomes-*`.
- **orb-scanner, blast-watch, ema-x, iv-oi-ema**: none keeps a dated, directional signal log in an adapter-friendly form today.
- **AmiBroker**: removed.

These can be added as adapters later.

Existing verification pieces:
- `vendor/oneside-kit` verifier and `oneside/tracker.js` are a paper-trade simulator (stop, exit, cost) for strategy rows.
- The alerts scorecard measures milestone frequency.

The scorecard is a different question ("was the call's direction right"), so it uses a small separate verifier on the same held bars.

## Definitions (config/scanner-scorecard.json, read on every build)

- **Prices:** `data/oneside-store/bars1m/<SYM>/<day>.json`, the held 1-min bars for 218 stocks and NIFTY. Other indices have none, so they show "ડેટા મળ્યો નથી".
- **Entry (no look-ahead):** the open of the first bar that **starts at or after** the signal time.
- **Exit:** the close of the last bar that ends at or before entry + 15, 30 or 60 min; for the "15:15" horizon, the close of the 15:14 bar.
- **Move:** dir × (exit / entry − 1) × 100 %.
- **Outcomes:**
  - move ≥ **band** → ✅ સાચું (CORRECT); move ≤ −band → ❌ ખોટું (WRONG); otherwise ➖ break-even.
  - band = **0.30 %** for stocks and **0.15 %** for NIFTY. That is about 5× the 0.06 % round-trip cost; anything inside it is noise rather than a call.
- **Excluded from %:**
  - "ડેટા મળ્યો નથી" (NO_DATA): no bars, or the day ends early.
  - "ગણાય નહીં" (NA): entry after 15:15, or a horizon past 15:30.
  - "માહિતી" (INFO): non-directional rules such as oiPriceMismatch, posPremium or trailExit.
  - % = share of the scored signals only.
- **Option alerts:** checked on the **underlying** (CALL = up). Option 1-min premium bars are held for few contracts, so premium outcome is not claimed.
- **First seen:** per scanner + key (symbol, or the contract for alerts) per day.
  - `isFirst` is true only for the earliest signal.
  - Later ones carry `n` and the first time.
  - `firstAnySource` names the scanner that saw the symbol first that day, across all scanners.

## First numbers (built 26-11 from all held days; INFO_ONLY, small samples, not an edge claim)

Two horizons, 15:15 and 30 min, as ✅ / ❌ / ➖ % of scored signals.

| Scanner | All held days, 15:15 | Last 5 sessions, 15:15 | Last 5 sessions, 30 min |
|---|---|---|---|
| EMA 9/21 3m (n 23,283 / 5,717) | 32.3 / 31.4 / 36.3 | 32.1 / 31.5 / 36.4 | 19.2 / 19.3 / 61.5 |
| EMA 9/21 5m | 33.3 / 31.6 / 35.1 | 32.7 / 31.8 / 35.5 | 19.9 / 19.7 / 60.4 |
| EMA 9/21 15m | 34.8 / 33.5 / 31.7 | 34.3 / 34.5 / 31.2 | 20.8 / 20.6 / 58.6 |
| ALERT milestone | 34.7 / 33.6 / 31.7 | 34.8 / 41.8 / 23.4 | 19.4 / 23.1 / 57.5 |
| ALERT cand5x | 40.6 / 35.2 / 24.2 | 38.4 / 35.6 / 26.1 | 18.8 / 15.1 / 66.1 |
| ALERT cand2x | 37.7 / 39.3 / 23.0 | 37.2 / 39.7 / 23.0 | 17.0 / 18.4 / 64.5 |
| ONE-SIDE (n 632, 2 days) | 34.0 / 36.1 / 29.9 | same | 26.5 / 24.3 / 49.2 |
| SUPERTREND+EMA (n 403, inbox only) | 17.2 / 19.9 / 62.9 | same | 20.5 / 20.1 / 59.5 |

Reading:
- No scanner is clearly better than a coin flip on direction once break-even is set aside. ✅ and ❌ are roughly equal everywhere.
- **cand5x is the only one with a visible gap: 40.6 vs 35.2 %.** It is small, untested and before costs.
- Matches the existing research: the EMA 9/21 12-year backtest found no edge, and the ONE-SIDE replay put 49 % right at 18 min.

The page shows these live and per horizon, so the owner can see which scanner earns trust.

## Limits

- Held data is short: ONE-SIDE 2 days; SuperTrend only what is still in the 500-row inbox.
- The underlying proxy for option alerts is not option P&L.
- Repeats count in the totals; the UI can filter to 🟢 first-time only.
