# STRATEGY-S3-SQUEEZE v1 — the live squeeze-breakout rule + H2 open-drive, on index history

**Status: FROZEN v1 (2026-10-13 17:30 IST), written before any event or outcome was computed.**
Owner order 2026-10-13 17:xx. The SHA-1 of this file and the SHA-1 of the live rule's parameters go into every result.
A change = v2 + a new run. Paper research only: no order, no alert, no live config change, 0 Dhan calls for the
underlying part (data on disk).

Related, not repeated: S1 T155 measured the same live rule on 60 sessions (`reports/squeeze-breakout-60d-2026-10-13.md`:
INFO_ONLY, ATM PF 0.57, direction 43 %). This study is the long-history version with event-level outcomes.

## A. Squeeze breakout (the live rule, not re-implemented)

| Item | Definition |
|---|---|
| Rule | `alerts-engine.js` `AlertsEngine.prototype.evSqueeze` **called**, with `rules.squeezeBreakout` built exactly as the live engine builds it — `bt-squeeze-60d.js` `frozenRule()` (config/alerts.json → validateConfig → applyOptionSystem(option-system) → validateConfig), imported read-only. Parameters printed + hashed. |
| Candles | Dhan official index 1-min (`data-s3/min1/<IDX>` 2017→2025-08 + `bt-data/<idx>-1min.json` 2025-09→) → `bt-squeeze-60d.js` `routeCandles(rows, tf)` (the `/api/chart/candles` grid). **tf 5 = the live rule; tf 3 = variant** (same function, 3-min bars). |
| Evaluation | at every bar close; the rule receives only bars closed at that time, from the 15-calendar-day window, cut to the last 300 bars (the rule reads ≤ history + bbLen = 140 closes; a parity test against `bt-squeeze-60d.js replay()` proves identical alerts). Decision time = bar close. |
| Instruments | NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX (data from NIFTY 2017-04, BANKNIFTY/FINNIFTY/SENSEX 2021-06, MIDCPNIFTY 2021-12). The live engine runs the rule on NIFTY/BANKNIFTY/SENSEX: that subset is shown as its own row. |
| Event | `bt-squeeze-60d.js` `toEvents()`: per index + session, alerts chain while the gap to the previous one is < 60 min; event time / direction = its FIRST alert. |
| Tradeable | first alert time in 09:30–14:45 (option-system entry window). Whole-session events shown as a sensitivity, never decisive. |

## B. H2 open drive on the index

| Item | Definition |
|---|---|
| Source | `hypotheses.js` `PREREG.H2` (imported read-only): cut-off 09:21:00, minimum move 0.5 %, class window 09:21–10:20. |
| Move s | close of the 09:20 1-min bar (the last price before 09:21:00) ÷ open of the 09:15 bar − 1. s ≥ +0.5 % → UP (CE), s ≤ −0.5 % → DOWN (PE). |
| Dropped | H2's option-volume condition (≥ 25 % of the prior day's contract volume): the index has no volume, and expired-option volume before 2020 does not exist. Said in the report. |
| Sensitivity | 0.25 % threshold, shown, never decisive. |
| Event / time | one per index per session; decision time 09:21:00. |

## C. Outcomes (both studies, per EVENT)

| Measure | Definition |
|---|---|
| Entry | open of the 1-min bar starting at the decision time (A: bar close; B: 09:21). |
| Move hit | M = 0.5 % of the entry price. HIT = the index reaches entry + M in the signal direction (1-min high/low) before it reaches entry − M against it, and before 15:15. Same minute both → MISS (worst case). Sensitivity M = 0.25 % and 1.0 %. |
| Lead time | minutes from the decision time to the hit (hits only): median, p25, p75. |
| Direction | 15:15 close vs entry in the signal direction (S1's metric, for comparison). |
| Underlying trade | target +M, stop −M, square-off at the 15:15 open; slippage 1 index point per side; result in R (R = M). |
| Options (2020+) | ATM CE (UP) / PE (DOWN) at the entry minute from `data-s3/ro1` (Dhan rollingoption 1-min); exits SL −30 %, half at +40 %, rest +60 %, square-off 15:15; ₹25,000 premium per trade; `charges.js` + 1 % slippage per side (`backtest-s3/options.js optionTrade`, same as STRATEGY-S3 v1 §7–§8). Unmeasured cases counted with the reason. |
| H2 class metric | (B only, options 2020+) the ATM option of the side reaches 2× its entry price between 09:21 and 10:20. |

## D. Test method

- Trials: A = 2 (tf 3, tf 5), B = 1 (0.5 %). Every evaluation counted.
- Walk-forward (A): for test year Y ≥ 2020 the timeframe with the best underlying PF on Y−3…Y−1 (n ≥ 30 events) is used
  in Y; out-of-sample only. Each timeframe is also shown per year (nothing is fitted).
- Random baseline: 1,000 sims; each event moved to a random trading day of the same year with data, same index,
  same side, same minute; all outcomes recomputed. pct = percentile of the real value; beats random = > p95.
- Per-year and regime tables (regimes exactly STRATEGY-S3 v1 §9: NIFTY vs daily EMA 200, instrument ADX 14,
  India VIX, bhavcopy expiry era, special days), previous-day values only.
- Deflated Sharpe on per-event R; PBO from the walk-forward ranks.
- **Decision** (per study, index group): PROMISING = underlying PF after costs ≥ 1.3 AND n ≥ 100 events AND PF > random
  p95 AND positive in ≥ 70 % of test years. The option version must pass the same on its own years to be called
  tradeable. Hit rate is reported against its random p95, not as a gate. Otherwise NO EDGE / "—" when n < 30.

## E. Addendum (T205) — H2 open drive on STOCK underlyings

**Frozen 2026-10-13 23:2x IST, before any stock H2 event or outcome was computed.** §A–§D are unchanged; this section
only names what differs for stocks. Results carry the SHA-1 of this file (it changes with this addendum).

| Item | Definition |
|---|---|
| Instruments | the 110 stocks of `data-s3/universe-stocks.json`; a stock-day counts only in a year the stock is in that year's universe (STRATEGY-S3 v1 §2, no look-ahead). Group name `stocks`. |
| Data | Dhan stock 1-min (`data-s3/min1/<SYM>`), as fetched. The move s and every outcome are ratios inside one session, so the mixed price basis (T195) does not change them; the regime ADX uses bhav daily rows rebased to the 1-min basis (`data.js rebaseDaily`). |
| Signal | exactly §B: s = close of the 09:20 bar ÷ open of the 09:15 bar − 1; \|s\| ≥ 0.5 % (PREREG.H2.minStockMove); decision 09:21:00. The option-volume condition is dropped (no intraday stock-option volume history); said in the report. 0.25 % shown as sensitivity only. |
| Outcomes | exactly §C (M 0.5 %, sens 0.25 % / 1.0 %, lead time, direction at 15:15, bracket trade in R). Costs: slippage **2 ticks per side** (tick from the Dhan scrip master, STRATEGY-S3 v1 §8), no charges (underlying only). Days with the 15:15 equity cut (Aug 2026 →): exit at the last bar's close, counted (`why = lastbar`). |
| Options | **Unknown** — no stock-option 1-min history is fetched (Dhan rollingoption for stocks not in S3's data). Not estimated. |
| Mock days | run with `S3_DROP_MOCK=1` (weekend mock sessions removed) — primary for this addendum, since the T193 audit found them. |
| Random | §D: 1,000 sims, same stock, same year (universe days only), same side, same minute (09:21). |
| Regimes | STRATEGY-S3 v1 §9 with the stock expiry calendar (bhav-stocks) and result-day tag (`results-move-history.json`). |
| Decision | §D rule applied to the `stocks` group: PF after costs ≥ 1.3 AND n ≥ 100 AND PF > random p95 AND positive in ≥ 70 % of years → PROMISING; else NO EDGE. One trial (H2-0.5). No re-tuning after the result. |
