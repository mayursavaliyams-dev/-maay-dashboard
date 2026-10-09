# 214 — Phase 4 consolidated: every backtested signal family, and the 2X / 5X candidate hit-rate

Date: 2026-10-09 · Spec: PROMPT-OPTION-SYSTEM.md §4 Phase 4 · Paper / research only, no order code, no broker call.
Tools: `tools/phase4-family-table.js` (the table, recomputed from the stored per-trade files),
`bt-candidate-hitrate.js` (the new replay). Tests: `test/candidate-hitrate.test.js` (28), `test/phase2-compare.test.js` (24).
Outputs: `bt-data/candidate-hitrate-result.json`, `bt-data/candidate-hitrate-events.jsonl.gz`.
Appendix A holds the Phase 2 automated checks run in the same session (`tools/phase2-compare.js`).

Evidence grades: **Measured** = computed here from recorded data; **Quoted** = a number stored by an earlier study;
**Estimated** = an inference stated with its reason.

## 1. The spec rule

> Profit factor after costs < 1.3 for a signal family → stop and propose fixes (no live alerts for it).

## 2. One table — every family already backtested (Measured unless the cell says otherwise)

| Family | Source | Trades | Win % | Avg R | Expectancy % / trade | PF after costs | Max DD | Verdict (PF < 1.3 rule) |
|---|---|---|---|---|---|---|---|---|
| T1 EMA 9/21 scanner — stock (future-equivalent) | docs/209, test half | 906 | 42.3 | — (no stop in the rule → no R unit) | −0.101 | **0.744** | 98.2 % (sum of trade %) | **FAIL** |
| T1 EMA 9/21 scanner — ATM option to 15:14 | docs/209, test half, BS model | 808 | 37.4 | −0.105 | −3.151 | **0.670** | 87.3 R | **FAIL** |
| T2 daily writing flow (CW/PW/CSC/PSC) | docs/209, 2021-2026 test | 57,129 | 49.6 | — | −0.069 | — (Quoted mean net < 0 ⇒ PF < 1) | — (no per-trade list stored) | **FAIL** |
| T3 mismatch type 1 — CALL writing into a rally (fade) | docs/209, test half | 2,331 | 58.8 | — | +0.120 | — (mean > 0 ⇒ PF > 1, size not stored) | — | **FAIL** on its pre-registered gate: z 2.31 < Bonferroni 2.77, DSR ≈ 0.05, train −0.001 % |
| T3 mismatch types 2, 3, 6, 7, 8, 9 | docs/209, test half | 22 – 4,298 each | 31.8 – 54.0 | — | −0.007 … −0.611 | — (mean net < 0 ⇒ PF < 1) | — | **FAIL** |
| T3 mismatch type 4 — long unwinding | docs/209, test half | 2,420 | 50.6 | — | +0.008 | — (PF > 1, size not stored) | — | **FAIL** (z 0.15) |
| T3 mismatch type 5 — silent build-up | docs/209 | — | — | — | — | — | — | size-lift only (×1.11), not a P&L signal |
| Reversal engine SPEC (shown ≥ 7 + confirmation) — ATM option | docs/211, walk-forward OOS | 193 | 37.3 | **−0.121** | (in R) | **0.574** | 26.7 R | **FAIL** |
| B1 opening drive — stock, range stop | docs/196, test half | 660 | 50.0 | — | +0.088 | **1.135** | 37.0 % | **FAIL** |
| B2 opening drive — stock, no stop | docs/196, test half | 660 | 50.2 | — | +0.081 | **1.123** | 31.8 % | **FAIL** |
| B3 opening drive — ATM option (BS model, 4 % cost) | docs/196, test half | 586 | 46.6 | 0.052 | +1.564 | **1.121** | 622 % (sum of trade %) | **FAIL** (and the model is optimistic: −2.01 pp, docs/201) |
| B3 forward test on REAL option prices | docs/201, running daily | 54 of 100 | — | — | — | — | — | **WAITING** (4 of 30 sessions) |
| **2X candidate — spec 1B rule (iv-oi-ema)** | this study | 167 (**21 underlying-days**) | 38.3 | 0.484 | +14.5 | 1.754 | 22.8 R | **Not enough data** — 21 independent underlying-days < 30; PF without the best day 1.46; cluster-bootstrap mean R 95 % [+0.02, +0.93] |
| 5X candidate — spec 1B rule | this study | 0 | — | — | — | — | — | **Not enough data (n=0)** — the rule never produced one |
| 2X candidate — alerts engine (measured table, walk-forward) | this study | 10 (1 underlying-day) | 40 | 0.470 | +14.1 | 1.708 | 4.4 R | **Not enough data (n=10)** |
| 5X candidate — alerts engine | this study | 28 (2 underlying-days) | 10.7 | **−1.245** | −37.3 | **0.06** | 34.9 R | **Not enough data (n=28)** — and every one so far collapsed (median close 0.03×) |

Notes on the table (all Measured from the stored files unless said):
- PF from a mean alone: PF = Σwins ÷ Σ|losses|, so a negative mean net is exactly PF < 1. No other inference is made.
- T1 recomputed n 906 / 808 and PF 0.744 / 0.670 equal docs/209's stored values (0.744, 0.67) — same trades.
- Reversal recomputed n 193 (ATM-labelled of the 201 OOS signals), avg R −0.121, PF 0.574, max DD 26.7 R = docs/211 §0.
- B1/B2 recomputed on the pre-registered signal (|09:15→09:44| ≥ 1.5 % on ≥ 2× volume): n 660 (docs/196: 658;
  the 2-trade gap is the result file's own fallback rows), mean +0.088 % = docs/196's +0.09 %.
- R for a rule with no stop is undefined; it is shown as "—", not invented. Option rows use R = return ÷ 30 % (the spec SL).

**Every family that has enough data fails the PF ≥ 1.3 rule. None gets a live TRADE alert.**

## 3. Proposed fixes per failed family (honest)

| Family | Proposed fix | Why |
|---|---|---|
| T1 EMA 9/21 | **No fix proposed.** Keep the scanner and its cards as information (ema-scanner page, iv-oi-ema STOCKS tab). Alert rule 6 switched off in config (docs/215). | 906 out-of-sample stock trades PF 0.744, 808 option trades PF 0.67; ELIGIBLE is no better than BLOCKED (PF 0.76 vs 0.80) and higher scores do not help (docs/209). Same answer as the 12-year EMA study. Re-tuning gates on this data would be fitting the test period (spec §10: "do not tune any value on the backtest test period"). |
| T2 daily writing | **No fix proposed** as a direction signal. Keep the Writing Board descriptive. | 57,129 trades, 0 of 6 years positive, all 24 variants fail. What it does measure is SIZE (×1.06–1.12 bigger next-day move, 6/6 years) — useful for an option SELLER's risk, not for a buy. |
| T3 mismatch | **No fix as a trade.** Type 1 only: keep its forward outcome log (docs/204) running unchanged and judge it at n ≥ 30 live outcomes — no re-tuning. | The one directional near-miss (type 1, +0.12 % net, CIs above 0, 5/6 years) did not exist in the train half and fails the multiple-testing bar (z 2.31 < 2.77). |
| Reversal | **No fix proposed.** REVERSAL tab stays NO SIDE; spec alerts #6, #8, #19 stay unwired. | OOS PF 0.574 (n 193); the stock-side 31 % equals a random walk's 1/3 for "+1 ATR before −0.5 ATR"; the only train-selected set (TRAINSEL) has n 23. |
| B1–B3 opening drive | **No rule change.** Let the real-price forward test (docs/201) finish: 30 sessions / 100 trades. | B3 is the closest (PF 1.12 in the model, CI includes 0, DSR 0.03) and its model is ~2 pp optimistic. |
| 2X candidate (spec 1B) | **Pre-register and measure forward; no tuning.** Freeze the rule exactly as coded (iv-oi-ema `potentialBucket`, decision every 5 min 09:30–14:45, entry next minute, exit 2X / −30 % / 15:15, charges.js + 2 ticks) and re-run `bt-candidate-hitrate.js` weekly until ≥ 30 independent underlying-days. Stays a P1 INFORMATION alert, never an automatic CALL/PUT. | The point estimate looks good (PF 1.75) but rests on 21 underlying-days; one day (SENSEX expiry 2026-10-08, +36.8 R) is 45 % of the total; the bootstrap interval almost touches 0 (index-only interval [−0.04, +0.96] does). The 12-year index option-buy search (4,608 trials, bt-data/greek-buy-12y-result.json) found no buy that survived out of sample — the prior is that this regresses. |
| 5X candidate (both rules) | **No fix.** Keep 5X as information; the alert engine already refuses an unmeasured bucket. | Spec rule: 0 events. Engine rule: 28 trades on 2 underlying-days, 24 hit −30 % first, median close 0.03× — the "5X" bucket so far marks contracts that die. |

## 4. The 2X / 5X candidate hit-rate (the missing piece) — Measured

**Question (spec Phase 4):** of the contracts the bot flags as a 2X / 5X candidate, what % actually reached 2X / 5X by
the close, how fast, and how many hit −30 % first?

**Data** (`bt-data/candidate-hitrate-result.json`): stock = every `data/blast-watch/min` day (2026-10-05, 10-06, 10-08,
10-09; ATM ±3 ladder, ~2,980 contracts a day, per-minute last price); index = `data/opt-candles` 2026-09-15 … 10-09,
18 trading days (NIFTY, BANKNIFTY, SENSEX 1-min closes). Index days before 2026-09-15 are excluded: the archive could
contain the simulated chain before then (alerts-prob.js header).

**Two rules replayed point in time, with the live modules' own functions:**
- **A — spec 1B** (`iv-oi-ema.js`): every 5 min 09:30–14:45: expected move = `expectedMove(ATR14 of closed 15-min
  bars, daily ATR14 of earlier days, barsLeft)`; IV implied from the recorded premium with `iv-oi-ema.bs` (r = 0);
  prob = |delta|; `potentialX` → `potentialBucket` (2X: potential ≥ 2 and prob ≥ 0.30; 5X: ≥ 5 and ≥ 0.10).
- **B — alerts engine rules 1/2** (`alerts-prob.lookup`): walk-forward — the probability table for day D is built only
  from days before D (`alerts-prob.build({ until })`); every minute 09:15–15:00; thresholds from config/alerts.json.
- One event per contract, bucket and day (the engine's onceKey). Outcome on closes only; entry = the next recorded
  price; unknown if the contract is not recorded to 15:20.

| Rule · bucket · source | Events | Outcome known | Underlying-days | Reached 2X | Reached 5X | −30 % first | Median min to 2X | Median close / max multiple |
|---|---|---|---|---|---|---|---|---|
| A · 2X · all | 196 | 167 | 21 | **31 % (n=167, 25–39 %)** | 2 % (n=167, 1–5 %) | **55 % (n=167, 48–62 %)** | 163 | 0.81× / 1.44× |
| A · 2X · index | 190 | 161 | 16 | 31 % (n=161, 24–39 %) | 2 % (1–5 %) | 57 % (49–64 %) | 159 | 0.78× / 1.44× |
| A · 2X · stock | 6 | 6 | 5 | Not enough data (n=6) | Not enough data (n=6) | Not enough data (n=6) | 253 | 0.96× / 1.07× |
| A · 5X | 0 | 0 | 0 | Not enough data (n=0) | — | — | — | — |
| A · LOTTERY (25X) | 0 | — | — | Not enough data (n=0) | — | — | — | — |
| B · 2X · all (index only) | 36 | 10 | 1 | Not enough data (n=10) | Not enough data (n=10) | Not enough data (n=10) | 180 | 0.09× / 1.10× |
| B · 5X · all (index only) | 106 | 28 | 2 | Not enough data (n=28) | Not enough data (n=28) | Not enough data (n=28) | 41 | 0.03× / 1.21× |

Effective-sample view (the first event of each underlying-day only): rule A 2X n = 21 → **Not enough data (n=21)**.
Time of day, rule A 2X: 09:30–11:00 **31 % (n=146, 24–39 %)**; 11:00–13:00 Not enough data (n=20); 13:00–14:45 n=1.

**What it says.**
1. The spec's own probability for a 2X candidate is 0.30; the measured share that reached 2X is 31 % (25–39 %).
   On this small sample the |delta| "approx" label is **not misleading** — Measured, n = 167, 21 underlying-days.
2. More than half (55 %) fell 30 % before ever doubling; the median candidate ended the day at 0.81× its entry.
3. As a trade (2X target, −30 % SL, 15:15) the point estimate is positive (PF 1.75, avg +0.48 R) but it is carried by
   a few expiry days: SENSEX 2026-10-08 alone is +36.8 R of +80.8 R; without it PF is 1.46. 16 index underlying-days
   is too few for a verdict — **Not enough data**, which the spec treats as "not proven", not as "pass".
4. Rule B (the live alert engine) has almost no measured buckets yet: 1–2 underlying-days. 104 of its 142 events
   have an unknown outcome because the cheap far strikes it flags stop being recorded when the polled window moves —
   a measurement gap of the index recorder, listed here, not hidden.
5. Rule A almost never fires on stocks (6 events in 4 days) once contracts that had not traded yet that day are
   excluded (their "price" is the previous session's).

**Robustness (Measured):** cluster bootstrap over underlying-days (seeded, 2,000 resamples): mean R 95 % [+0.02, +0.93]
(all), [−0.04, +0.96] (index); PF without the best underlying-day 1.46 (all), 1.42 (index).

**Approximations (stated in the result file):** stock IV/delta implied from the LAST price (the live page uses the chain
IV); index spot is put-call parity of 1-min closes and its 15-min ATR uses minute closes as high/low (understates a
true ATR → expected move and Potential X slightly low); no bid/ask — the spread is the 2-tick slippage; one deviation
from live code: a stock leg with day volume 0 at the decision minute is skipped (found: BANDHANBNK 167.5 PE printed
2.62 all day without a trade).

## 5. Reproduce

```
node bt-candidate-hitrate.js            # ~90 s, writes bt-data/candidate-hitrate-result.json + events
node tools/phase4-family-table.js --md  # the table in §2
node test/candidate-hitrate.test.js
```

## Appendix A — Phase 2 automated checks (same session, `tools/phase2-compare.js`)

**A1. Built 1-min candles vs Dhan official 1-min, 20 symbols per day** (bot = `data/ema-scanner/warm/*.1m.json`, the
scanner's own stored history; official = `bt-data/od-forward-1min` re-downloaded after 15:45, else `bt-data/stock-1min`).
Spec: OHLC ≥ 99 % within 1 tick, volume within 2 %.

| Day | Minutes | OHLC within 1 tick | Volume within 2 % | Spec |
|---|---|---|---|---|
| 2026-09-29 | 7,200 | 96.36 % | 99.85 % | FAIL (OHLC) |
| 2026-10-01 | 7,200 | 37.38 % | 88.21 % | FAIL |
| 2026-10-05 | 7,200 | 43.28 % | 87.61 % | FAIL |
| 2026-10-06 | 7,200 | 46.88 % | 91.19 % | FAIL |
| 2026-10-07 | 7,200 | 100 % | 100 % | PASS |
| 2026-10-08 | 7,200 | 100 % | 100 % | PASS |

On the failing days the difference is mostly the OPEN of a minute (60-symbol scratch check on 2026-10-06: 8,165 open,
2,762 high, 3,049 low, 2,168 close mismatches of 21,600 minutes), median 0.022 % of price, p95 0.06 %. **Cause:
Estimated** — the warm cache holds past days fetched from TWO vendors (`ema-scanner/upstox-history.js` serves past
days from Upstox; the scanner reports show Upstox warm-up reads — `upstoxWarm` 169–440 — on 09-29, 10-01 and 10-05 alike, so this does not explain why 09-29 is nearly clean) and the file does not record which
vendor each row came from, so the attribution is **Unknown** per row. The module's own claim "past exchange candles
do not change, so the vendor does not matter" is **measured false at the 1-tick level** (it holds within ~0.06 %).
Effect on the scanner: EMA9/21 use closes (the least affected field); an exact-tick tv.dhan.co comparison on those
days will show it. **Proposed fix (not applied — engine change):** record the vendor per stored row, or warm past
days from Dhan only.

**A2. The live tick path** (`data/blast-watch/min` per-minute last price of 20 stocks vs the official bar of that
minute or the one before, ±1 tick): 99.90 % (10-05), 100 % (10-06), 99.97 % (10-08), 99.91 % (10-09) inside —
**PASS**. Volume: the recorded value is the day's cumulative volume, which includes the pre-open auction (no minute
bar holds it — measured offset e.g. 545–230,289 shares on 10-08); compared as 15-minute increments only 61–78 % of
windows are within 2 %, because the record does not carry the exchange time of the quote (the write time can be
0–50 s into the minute). Not a candle error — the scanner's candles come from REST, not from this stream.

**A3. 15:15–15:29.** Dhan serves no equity 1-min bar after 15:14, so the bot's stock EMAs have no 15:15–15:29 bars
while tv.dhan.co has them. Measured from the scanner's saved quote tail (2026-10-08 → 2026-10-09 morning): the EMA
difference reaches 0.05–0.12 % of price on the first 1–10 bars of the next morning (LT 0.117 %, TCS 0.115 %,
AXISBANK 0.103 %; last affected bar 5m 09:25 / 15m 10:00), then stays within tolerance. The CSV carries
`ema9_if_tail` / `ema21_if_tail` so the owner can tell this cause from a bug. Not verifiable against Dhan at all.

**A4. Writing-board units.** Dhan OI (recorded 15:30) ÷ NSE bhav OPEN_INT on 2026-10-06 for 5 contracts of 5 stocks
(IDEA, YESBANK, SUZLON, HDFCBANK, TATASTEEL): 0.994–1.009 → **Dhan OI is in shares (units)**; Dhan day volume ÷ lot
≈ bhav contracts (−1.2 % … −3 %) → **Dhan option volume is in shares**: the 500-contract gate must divide by the lot.
Five writing-board rows of 2026-10-09 (HDFCBANK, ICICIBANK, SBIN, KOTAKBANK, AXISBANK) re-derived from the raw
minute OI: ΔOI units ÷ lot = the stored contracts exactly → **the board is in contracts** (PASS). The same-day NSE OI
change check for 2026-10-09 waits for that day's bhav (`node tools/phase2-compare.js units --bhav-day 2026-10-09`).

**A5. tv.dhan.co comparison — WAITING (owner).** `reports/phase2-compare-2026-10-09.csv` (10 stocks × 3m/5m/15m,
2,160 bars, 107 crosses) + `reports/phase2-checklist-2026-10-09.md`; `reports/phase2-compare-2026-10-08.csv` (with
NIFTY and BANKNIFTY — the bot has no index 1-min for 10-09) + its checklist. EMA seed recorded: **'sma'**
(TradingView ta.ema). Past dates can be checked on tv.dhan.co after the close too.
