# 194 — Plan: capturing big moves (after docs/193)

Date: 2026-10-08 · Owner: "BIG MOVEMENT CAPTURE KARVANI CHE ENA MATE PLAN READY KARO"
Starting point: docs/193 — big stock moves ARE visible the evening before (4.4×), but buying options at the
close loses because implied vol already prices the move, and stock-option spreads (~4% round trip) eat the rest.

## 1. Why the last test lost, in one line each

| loss source | measured | what could beat it |
|---|---|---|
| option already expensive when the signal fires (IV high) | IV-only ranks as well as everything | buy only where the signal is strong **and IV is still cheap** (route A) |
| direction unknown, so a straddle pays both legs | E1 up/down ≈ 63/37, coin-flip-ish | wait for the move to **start**, then ride it (route B) |
| the biggest part of a results move is the overnight gap | next-session lift 11.5× | trade what happens **after** the gap (route C) |
| spread ~4% on stock options | gross effects of 1-3% | trade only names/strikes with a tight spread, or the **future** (route D) |

## 2. Five routes, each a separate pre-registered test

| route | idea | data | ready? |
|---|---|---|---|
| A — cheap option + strong signal | flag = OI/volume surge, range expansion, results calendar; keep only IV rank in the bottom half; buy the ATM option/straddle at the t+1 open, hold 1, 2, 5 days | bt-data 12 years (daily) | yes |
| B — catch the move once it starts | stock moves ≥1.5% in the first 15-30 min with volume ≥2× normal → buy the FUTURE (and, separately, the ATM option) in that direction; stop at the opening-range opposite end; exit at close | Dhan stock 1-minute bars (~9 years; fetch after 15:30 only, rate shared with the bot) + live `data/blast-watch/min` for real option prices | needs fetch |
| C — after results | session after a results meeting: does the opening gap continue or reverse by the close? both directions tested, future and ATM option | bt-data 12 years (daily open/high/low/close) + board-meetings.json | yes |
| D — cost filter | measure live bid/ask spread per stock option; only names with spread ≤ 1% are tradable; re-run A-C on them | `data/stock-options/` bid/ask (15+ sessions) | yes |
| E — index big moves | index options are far cheaper to trade; the gamma-blast expiry-day engine already paper-trades this — read its forward record | `data/gamma-blast-*` ledgers | yes |

## 3. Ten steps

| # | step | output | gate / condition |
|---|---|---|---|
| 1 | Pre-register routes A-E (events, entries, exits, costs, splits) before any result | docs/195 | written first |
| 2 | Route C on 12 years (fast, data ready) | bt-results-gap.js | after 4% (options) / 0.1% (futures) cost, CI > 0, majority of years |
| 3 | Route A on 12 years | bt-cheap-signal.js | same |
| 4 | Route D: spread map from the live archive | list of tradable names | spread ≤ 1% on ≥ 80% of sessions |
| 5 | Fetch stock 1-minute bars for the 100 most liquid F&O stocks, 2 years, after market hours only | bt-data/stock-1min/ | no fetch 09:00-15:35; Dhan limit respected |
| 6 | Route B on those bars (future; option priced by IV from the daily file) | bt-opening-drive.js | same gate as 2 |
| 7 | Route E: read gamma-blast's paper ledger honestly (n, win, net) | short note | ≥ 30 expiries before any verdict |
| 8 | Independent reviewers break every pass (look-ahead, data, statistics) | fixes | as docs/193 |
| 9 | Only for what survives: paper engine + evening/intraday panel | one engine, paper only | no live orders |
| 10 | 30 sessions forward test, then the owner decides | scorecard | owner's decision |

## 4. Honest expectations

- Futures (route B, C) avoid the IV and spread problem but need direction; a modest positive edge is possible,
  a "5x-10x" is not what futures do.
- Options (route A) can give 2x-5x on single trades, but docs/187-193 measured that on average they lose;
  route A only asks whether a narrow slice (cheap IV + strong surge) is different.
- Any route that fails its gate is reported as failed and not built.
