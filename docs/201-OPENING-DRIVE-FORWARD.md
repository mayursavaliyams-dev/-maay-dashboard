# 201 — Forward test of route B3 ("opening drive" option buy) on REAL option prices

Written 2026-10-09. Tool: `tools/opening-drive-forward.js`. Test: `test/opening-drive-forward.test.js`.
Pre-registration: docs/195 (route B). Backtest result: docs/196 (`bt-opening-drive.js`). Paper / research only —
no order code exists in the tool.

## 1. Why this exists

In the 12-month 1-minute backtest, route B3 was the closest of all routes to passing, and it still failed: **+1.67% per
trade after a 4% cost on the test half, with a confidence interval that includes 0 (CI [−1.5%, +4.8%], DSR 0.03)**.
But the option in that backtest was **not a real price**. It was a Black-Scholes value built from the stock's path,
with the previous evening's ATM implied volatility held constant all day. That model is probably optimistic: after a
stock moves ≥1.5% on 2× volume, IV at 09:45 is usually higher than the evening before, so the real premium costs
more. This tool runs the same trade on prices that actually printed, and records next to every trade the price the
backtest would have given it, so the backtest's error (bias) is measured trade by trade.

## 2. The rule (unchanged from the backtest)

For each stock and session:

- m = close(09:44 bar) / open(09:15 bar) − 1. Signal if |m| ≥ 1.5% **and** volume 09:15–09:44 ≥ 2× the median of
  that same window over the prior 20 sessions (at least 15 must exist; reset after a suspected corporate action,
  i.e. an overnight open/previous close outside [0.80, 1.25]).
- Buy the ATM option in the direction of the move (CE if up, PE if down), near expiry (the first expiry on or after
  the day), strike nearest the 09:45 price. Sell at the 15:14 close.
- Variant B3s: exit when the stock touches the other end of the 09:15–09:44 range (a bar that opens through it →
  that minute; a touch inside the bar → the next minute).
- **Expiry day and the session before it are excluded.** Route D measured 8–22% ATM spreads on those days. They are
  logged as "excluded", never traded.
- Cost: gross minus 1%, 2% and 4% of the entry premium (4% is the pre-registered base; route D found ~1–2% on liquid
  names away from expiry).

## 3. The real prices — what the recording actually contains (checked 2026-10-09)

`data/blast-watch/min/<day>.jsonl.gz` is written by `blast-watch.js record()`. It is one gzip member per minute.
Each line is one of two kinds:

- a **header** `{keys, o, at}`. `keys` has 213 `S:<SYM>` (stock) entries and 2,982 `<SYM>|<CE|PE>|<strike>|<expiry>`
  entries. `o` is the day's open for stocks and null for contracts. There is one header per day so far. A new header
  would appear if the watched list changed; the tool handles that.
- a **row** `{m, t, p, v, oi}` whose arrays line up with the latest header. `m` = IST minute of the day (556 =
  09:16). `t` = epoch ms; the second within the minute varies from 0 to 59. `p` = last traded price. `v` = the day's
  **cumulative** volume. `oi` = open interest. A row is a **snapshot of the last trade, not a bar**. 373–375 rows a
  day; minutes missing: 2 (10-05), 1 (10-06), 0 (10-08).

**What counts as a print.** A row counts only when that contract's day volume rose since the previous row, and that
row is at most 2 minutes older. That way the price is a trade from that window, not an old last-traded price carried
forward. If volume is missing, a change in price counts instead, flagged `how: 'price'`. On 10-08 about half of the
2,982 contracts printed in the 09:45 minute.

- **Entry** = the first print in the 09:45 minute. If there is none, the first print up to 09:48. If there is still
  none, the trade is **dropped and counted** (`noEntryPrint`).
- **Exit** = the last-traded price in the 15:14-minute snapshot (else the last one from 15:10 to 15:14). Its staleness
  is recorded (minutes since the contract last printed).
- **Stop exit** = the first print within 3 minutes of the stop minute. Otherwise the last-traded price there, flagged
  `stale`.

**Stock bars (signal, 2× volume, range, stop).** The tool uses 1-minute bars rather than the snapshots, so the signal
is defined exactly as in the backtest and its 20-session baseline compares like with like. Sources, in order:
`bt-data/stock-1min/<SYM>.json.gz` (the backtest's own file, when its from..to covers the day), then this tool's
cache `bt-data/od-forward-1min/<SYM>.json.gz`, filled by `--fetch` from Dhan through `dhan-history.intraday`. The
fetch refuses to run 08:55–15:35 IST, waits 1500 ms between calls, sets `DHAN_TOKEN_REFRESH_BEFORE_H=0.4` so it never
mints a token, and has no Upstox/5paisa fallback. The recording's own stock volume is **not** used for the 2× rule,
but it is reported per signal (`volRatioBlast`). Measured on 100 names on 10-05 and 10-06, the cumulative volume at
09:44 is **1.02–1.04×** the 09:15–09:44 bar sum (q10–q90 0.985–1.114), because it includes pre-open volume plus part of
the 09:44–09:45 minute. `--fallback` builds bars from the snapshots for a stock that has no bars at all. Those are
flagged `blast-snapshots`; none were used here.

**Strike grid.** The previous evening's `data/stock-options/<prev>.jsonl` (last ok record), else the previous
bhav-stocks file, else the recorded ladder. If the nearest exchange strike is **not in the recorded ladder**, the trade
is dropped and counted (`strikeNotRecorded`).

**Model price (the backtest's view of the same trade).** Black-Scholes, R 6.5%, calendar time to 15:30 on expiry day.
It uses the previous session's evening ATM IV, from `data/stock-options/<prev>.jsonl` `ind.atmIv` if present, else the
backtest's own bhav-close ATM IV (`ivSrc: 'bhav'`). Both are stored when both exist. The model is priced on the stock
price **of the same snapshot as each real option print**. `bias = model gross − real gross` (positive = the backtest
was too kind). `entryBias = model entry premium / real entry premium − 1`.

## 4. Data used per day

| Day | Stock bars (2× rule, range, stop) | 20-session baseline | Previous-evening IV |
|---|---|---|---|
| 2026-10-05 | stock-1min: 100 names; Dhan fetch (2026-10-09 ~03:40 IST): the other 113 | same files | data/stock-options/2026-10-01 (10-02 holiday) |
| 2026-10-06 | stock-1min: 100; Dhan fetch: 113 | same | data/stock-options/2026-10-05 |
| 2026-10-08 | stock-1min: 36 (their file runs to 10-08); Dhan fetch: 177 (113 as above + 64 for 10-08 only) | stock-1min for the 100, Dhan cache for 113 | **no stock-options file for 10-07** (bot missed that session) → bhav-stocks stk-20261007 |

## 5. Results so far (3 sessions)

Run 2026-10-09 ~03:40–04:40 IST with `--fetch`. Dhan: 177 symbols, 0 failures, 1,000,170 bars. A second run appended
0 lines (idempotent).

| | n | real gross | net 1% | net 2% | net 4% | hit (gross>0) | B3s (stop) net 4% | model gross | model − real |
|---|---|---|---|---|---|---|---|---|---|
| **all** | 37 | **+5.16%** | +4.16% | +3.16% | **+1.16%** | 51% | +0.49% | +7.17% | **+2.01 pp** |
| backtest universe (100 names) | 18 | +3.51% | +2.51% | +1.51% | −0.49% | 56% | −1.82% | +6.00% | +2.49 pp |
| up / CE | 16 | −8.22% | | | −12.22% | 25% | −12.55% | −5.60% | +2.62 pp |
| down / PE | 21 | +15.36% | | | +11.36% | 71% | +10.42% | +16.90% | +1.54 pp |
| 2026-10-05 | 16 | **−11.28%** | | | −15.28% | 25% | −15.39% | −7.41% | +3.88 pp |
| 2026-10-06 | 6 | +4.23% | | | +0.23% | 50% | +0.23% | +6.92% | +2.69 pp |
| 2026-10-08 | 15 | **+23.08%** | | | +19.08% | 80% | +17.52% | +22.82% | −0.26 pp |

Signals 46. Traded 37. Dropped 9, **all `strikeNotRecorded`** (§6.1). Excluded for expiry 0 (expiry is 10-27). Entry
print found at 09:45 for 33 trades, at +1 minute for 2, at +2 minutes for 2; every entry print was confirmed by
volume. Exit last-traded price more than 3 minutes stale: 3 trades. Stop hit: 5 of 37. Median real gross +2.33%; range
−45.7% to +79.0%. The stock itself moved +0.25% on average from 09:45 to 15:14 in the signal direction.

**Model vs real, per trade:**
- On average the model was **2.0 points too optimistic**: median +2.6 points, model above real in 24 of 37 trades.
- The real entry premium was dearer than the model's. The model's entry premium was a median **4.5% below** the real
  one, which is the direction docs/196 expected (IV higher at 09:45 than the evening before).
- Using the evening IV from the live chain (stock-options), the bias was +3.6 points (n 22). Using the backtest's own
  bhav IV on those same 22 trades, it was +3.4 points. 10-08 (bhav IV only, n 15) shows −0.3 points.
- Read naively: the backtest's +1.67% after 4% would shrink by roughly 2–3.5 points, to about −0.5% to −2%, at 4% cost.
  At 1–2% cost (route D, liquid names away from expiry) it might stay positive. **This is an estimate from 37 trades
  and 3 sessions, not a measurement to act on.**

**Why these numbers are not evidence.** The three days decide everything. 10-05 was −11% (16 trades); 10-08 was +23%
(15 trades, mostly PE on a falling day). Trades on the same day are not independent, so the effective sample is ~3,
not 37. The CE/PE split shows the same thing: it is one up-day and one down-day, not two edges.

**Gate: NOT REACHED — 3/30 sessions, 37/100 trades.**

## 6. Known limits of this forward test

1. **The recorded ladder is fixed.** `config/ema-cross-watchlist.json` = 7 strikes (ATM ±3) set on the **10-01
   close** for the October expiry. A stock that has drifted, or that gaps at the open, has its 09:45 ATM outside the
   ladder, and that trade is dropped. This drop **biases against the biggest movers**, which are exactly the ones the
   strategy wants. It will get worse later in the month. Fix (not made here — ema-cross/ema-scanner belong to other
   sessions): re-centre the ladder daily, or record ATM ±3 around each day's 09:15 price.
2. **After 2026-10-27 the ladder holds only expired contracts** until the watchlist is rebuilt for November. Every
   signal would then be `noRecordedContracts`. 10-26 and 10-27 are excluded anyway (day before / expiry day).
3. **Snapshot timing.** The stock signal uses bars (close of the 09:44 bar). The option entry is the first print in the
   09:45 minute, at a random second. The backtest entered at the 09:45 bar open. The difference is seconds, but it is
   not zero.
4. **No bid/ask.** A print is the last trade, and either side may have been hit. The 1/2/4% costs stand in for the
   spread; the ask is not observed.
5. **The universe is wider than the backtest's** (213 recorded names vs the backtest's 100). Each trade carries
   `inBtUniverse`, and the summary prints both.
6. **10-08's IV came from the bhav close**, not the live chain, because the 10-07 stock-options file does not exist.

## 7. Gate (pre-registered, docs/195)

**No verdict before ≥ 30 complete sessions AND ≥ 100 trades.** At that point the tool applies the docs/195 pass rule to
B3 and B3s net of 4%: mean > 0; circular block bootstrap (blocks 5 and 20, 2,000 resamples, seeded) with **both**
lower CI bounds above 0; positive in a majority of months; deflated Sharpe ≥ 0.95 (nTrials = 2). Anything else is
FAIL. A PASS goes to independent review (docs/195 step 8), not to live trading. With one monthly stock expiry
excluding 2 of roughly 21 sessions, 30 sessions is about 7 weeks of recordings. At ~4 trades a session, 100 trades
takes about 25–30 sessions.

## 8. Proposal — run it every day after 15:40 (NOT installed)

The repository already uses Windows Task Scheduler through `install-autostart.bat` (`schtasks /Create … /SC MINUTE` for
`tools\bot-watchdog.vbs`, `/SC ONLOGON` for `start-bot.bat`). The same pattern would work here:

1. A launcher `tools\opening-drive-forward.bat`:
   ```bat
   @echo off
   cd /d "%~dp0.."
   if not exist "bt-data\logs" mkdir "bt-data\logs"
   node tools\opening-drive-forward.js --fetch >> "bt-data\logs\opening-drive-forward.log" 2>&1
   ```
2. One task, weekdays at 15:45 IST. That is after the recording closes (15:30), after blast-watch's own summary
   (15:35), and after the Dhan lane opens to offline tools (15:35):
   ```bat
   schtasks /Create /TN "Expiry-Friday-5x opening-drive-forward" /TR "\"C:\Users\Admin\Downloads\Expiry-Friday-5x\tools\opening-drive-forward.bat\"" /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST 15:45 /F
   ```
   Remove with `schtasks /Delete /TN "Expiry-Friday-5x opening-drive-forward" /F`.
3. Why it is safe to run unattended:
   - It is idempotent. A complete day is never processed again, and a trade id (`day_sym_side`) is never written twice.
   - A day that could not get all its bars stays INCOMPLETE and is retried the next evening.
   - A missed evening is caught up the next time it runs, because it processes every recorded day not yet complete.
   - It refuses the Dhan lane during market hours, even if started by hand.
   - It writes only `bt-data/opening-drive-forward.jsonl`, `bt-data/opening-drive-forward-days.json` and
     `bt-data/od-forward-1min/`.
4. A holiday needs no special case: there is no recording, so there is nothing to process. Prerequisites the task does
   not control: the bot must record the session (blast-watch), and the previous evening's `data/stock-options` file
   should exist (otherwise it falls back to bhav IV, and that is logged).
5. Daily fetch cost after the first run is small: ~213 calls (one day per stock) × ~1.5–3 s ≈ 6–10 minutes.

## 9. Commands

```
node tools/opening-drive-forward.js              # process new recorded days (no broker calls)
node tools/opening-drive-forward.js --fetch      # + fetch missing 1-minute stock bars from Dhan (after 15:35 only)
node tools/opening-drive-forward.js --summary    # running summary from the ledger
node test/opening-drive-forward.test.js          # 18 assertions on a synthetic fixture
```
