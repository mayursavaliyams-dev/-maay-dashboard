# 216 — Paper engines audit: who makes the churn, and does any of them earn its keep

Date: 2026-10-09 (after close). Read-only audit. No engine, ledger, config or server.js was changed;
the live bot on :3000 was only read through GET status APIs. Nothing committed.

Evidence grades: **Verified** = counted from the ledger / observed on the live API here;
**Measured** = a documented backtest number (doc cited); **Estimated** = derived with a stated assumption;
**Unknown** = cannot be established from what is on disk. Grades are never merged.

Window definitions: **lifetime** = everything in the ledger; **last 30 sessions** = the 30 NSE trading days
2026-08-27 … 2026-10-09 (weekdays minus `config/market-holidays.json`). Max drawdown = peak-to-trough of the
cumulative closed ₹ P&L in close-time order. "Net" = net of charges **only where the ledger records charges**.

Script: a scratchpad copy only (reads `data/*.json`, imports `splitPlausible` from `bt-paper-audit.js`
and `roundTripCharges` from `charges.js`; writes nothing into the repo).

---

## 1. The answer in one paragraph

Today's account-scope numbers in docs/213 (−₹13,765 realised, 33 open, 184 trades, streak 22) are almost
entirely **one engine: the bounce engine** — 138 closed + 31 open = **169 of 184 trades (92%)**, **−₹15,028**
gross (≈ −₹23,400 after charges it does not record), all 31 open positions, and a 26-loss run inside the day.
The next contributor is a **test fixture**: the only "profitable" pop-seller rows (+₹1,950 today, +₹5,850
lifetime) are written by `test/ledger-safety.test.js` when it runs without `POP_BOOK_FILE`. Of the 13 paper
ledgers, **one engine shows a positive paper result** (signal-paper, short-premium spreads/condors:
+₹40,201 gross, about +₹27,000 after a brokerage floor). It has no backtest of its own, and it has caveats.
The strangle engine is the selling family the product rests on, but it trades a **forced condor**, which
has a negative backtest (docs/115). The structure that passed the 1,329-expiry test (docs/182) is a
different one. At 1 lot, its charges (₹9,772) are bigger than its gross (+₹3,861). Every option-**buying**
engine loses money on paper, which is what the backtests already said.

---

## 2. Ranked table (best evidence first)

| # | engine | trades what | ON? | lifetime (n · win% · net ₹ · avg · PF · max DD) | last 30 sessions (n · win% · net ₹ · PF) | trades/day | documented backtest evidence | verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | **signal-paper** (meta-label condors / credit spreads) | index options, **SELL** premium, multi-lot | ON (`enabled:true`), **no trade since 2026-09-30** | 72 · 77.8% · **+40,201 gross** (est. **+27,079** after a ₹47.2/leg brokerage floor) · +558 · 1.63 (est. net 1.40) · 26,830 | 45 · 77.8% · +37,247 gross · 2.00 | 3.0 | **no backtest** of this planner. docs/048 §0.3: 12 IC outcomes, expectancy +₹41.9; docs/126 §4: 43 IC outcomes in signal-health, 69.8% win, **expectancy −₹145**; docs/113 §3.5: applies no charges | **KEEP (paper) + NEEDS FIX** (charges, no after-hours marks, no expiry-close scalps) |
| 2 | **strangle-engine** (forced condor, 1 lot) | index options, **SELL** | ON | 49 priced (+7 legacy unpriced) · 16.3% · **−5,911 net** (gross **+3,861**, charges 9,772) · −121 · 0.65 · 11,018 | 33 · 15.2% · −1,508 · 0.88 | 1.75 | the **condor** it trades: docs/115, 444 NIFTY expiries, −0.4 pts/expiry, deflated Sharpe FAIL. The structure that **passes** is a different one: naked strangle 1.5% OTM, entered 2 sessions before expiry, held to expiry (docs/182, 1,229 expiries, DSR 99.93%, PF 1.70-1.94, brokerage excluded). The 600-day "89% win" was look-ahead and is VOID (REVIEW-selling-edge-invalidated: PF 0.55) | **KEEP (paper) + NEEDS FIX** — paper-trade the structure that passed, not the forced condor |
| 3 | **ai-agents** (5-agent pipeline) | index options, mostly **BUY** (121 DIR) + 10 condors | ON | raw 170 · +389,195 (**untrustworthy**) → plausible 131 · 34.4% · **−20,000** · −153 · 0.80 · 33,459 | 43 · 46.5% · +2,511 · 1.08 | 3.4 | **no backtest** (docs/113 §5.1 UNKNOWN); docs/122 withheld the total (entry = 100 fossil rows, traced in 124/127) | **NEEDS FIX** — 39 impossible rows still on disk; DIR part −24,322 (PF 0.74) → pause DIR; condor part n = 10 (+4,322) too small |
| 4 | **gamma-blast v1** (expiry-day buying) | index options, **BUY** | ON | 15 priced (+1 legacy) · 40% · −1,845 · −123 · 0.81 · 4,883 | 10 · 40% · −654 · 0.92 | 1.2 | declared not backtestable (docs/007, 009, 057). Related: expiry-day buying 4,480 trades PF 0.79, t −3.27 (docs/104); holding to close median −88% (engine header, 2,688 contract-days) | **KEEP (paper, research only)** — low churn; stop after 30 expiries if still < PF 1 |
| 5 | **gamma-blast v2** (scored) | index options, **BUY**, 2 lots | ON | 24 · 12.5% · **−15,294** · −637 · **0.11** · 15,421 | same (started 2026-09-24) | 4.8 per expiry day | **no backtest, no calibration yet** (needs ≥ 2,000 legs over ≥ 3 expiry days). Its own **random-entry control arm: 12 · 33% · +5,934 · PF 1.56** (first time reported — Verified here) | **PAUSE** the scored arm — it did worse than random entries |
| 6 | **trend-ride** | index options, **BUY** | ON | 132 · 21.2% · −8,299 · −63 · 0.31 · 8,466 | 98 · 19.4% · −7,376 · 0.24 | 3.7 | option leg unmeasured; underlying follow-through 1,816 events PF 0.84 (STRATEGY-PREM15-RIDE-POC §9); bracket variant PF 1.14-1.64 gross points, picked from 36 configs, no DSR (§10) | **PAUSE** — gross −1,956, charges 6,342: churn pays the broker |
| 7 | **execution-engine NIFTY** (morning directional) | NIFTY options, **BUY** | **autoEnabled true** | 18 · 11.1% · −2,101 (eod files, gross) · −117 · 0.54 · 3,947 | 1 · +569 | — | docs/126 §1: 1,200 trades PF 0.94 (and that test had look-ahead, no costs — docs/113). Auto was switched off 2026-06-22; it is ON again | **PAUSE** |
| 8 | **execution-engine SENSEX** (morning directional) | SENSEX options, **BUY** | **autoEnabled true** | 38 · 5.3% · −12,543 (3 days, May-Jul, gross) · −330 · 0.26 · 12,543 | 0 | — | docs/126 §1: SENSEX 1,200 trades PF 0.89 | **PAUSE** |
| 9 | **afternoon-engine NIFTY / SENSEX** | index options, **BUY** | **autoEnabled true** | **no trade ledger** (in memory only, not in eod files) | Unknown | Unknown | **no backtest anywhere** (docs/113 §5.1) | **NEEDS FIX** (no ledger → unmeasurable) → PAUSE until it writes one |
| 10 | **buylow** | index options, **BUY** at 30-min low | ON | 44 · 20.5% · **−63,783** · **−1,450** · 0.21 · 63,783 | same (started 2026-09-15) | 2.75 | docs/123: n 5,681, 34.8% win, net −₹206,628, PF 0.92 (spread not modelled); docs/151 stop sweep: every row PF 0.93-0.95 | **PAUSE** — live is 40× worse per trade than a backtest that already lost |
| 11 | **bounce** | NIFTY options, **BUY** on 5% bounce | ON | **book keeps one day only** — today: 138 · 31.9% · **−15,028 gross** (est. **−23,381** after charges) · PF 0.87 · intraday DD 39,627 | Unknown (history erased daily) | **138 today** | **no backtest**; header: "validated on a SINGLE day of data" | **PAUSE now** — 92% of today's trades; 31 positions never squared off |
| 12 | **pop-seller** (PoP book) | index options, **SELL** | auto paper | 3 closed · +5,850 — **all 3 are test-fixture rows** | — | — | docs/113 §5.1 MEASURED NEGATIVE ("IC backtest 0/26 wins", pop-seller.js:610); "a calculator, never backtested" (057/064) | **NEEDS FIX** — book polluted by a test; 0 genuine closed trades |
| 13 | **low-signal** | index level (no option) | ON | index %, not ₹ (book keeps one day) | — | 2 today | docs/095: 43 sessions, NIFTY t 1.99 after ~30 variants → not significant | not a ₹ engine — **exclude** |
| — | ema-scanner paper book | stock options BUY | **OFF** (`scannerOnly:true` since 2026-09-26) | file absent | — | — | docs/209 T1 PF 0.74; EMA-SCANNER-08 option variants PF 0.70-0.92 (12 yrs) | stays OFF |
| — | gb2-stocks | stock options BUY | **OFF** (hard-coded `enabled:false`) | file absent | — | — | none | stays OFF |

ON/OFF source: `data/config-overrides.json` + each engine's live status API (GET, 2026-10-09 evening).

---

## 3. Per-engine notes and data-quality caveats

**bounce (bounce-engine.js).** Verified: today 138 closed (94 SL, 44 TARGET), all NIFTY, 28 distinct
strike keys, up to 9 re-entries on one key; no `charges` field (`roundTripCharges` estimate ₹8,353 → net
≈ −₹23,381, Estimated). 31 positions are still "open" after the close with `ltpAt` as old as 09:2x; the engine
has **no square-off** and `_resetIfNewDay` clears the book at the next session, so open positions are never
closed and the day's history is overwritten — a lifetime result cannot exist (Unknown). Its unrealised
+₹12,724 is marked on stale prices. The file header itself says "validated on a SINGLE day of data … off by
default". It is ON through `BOUNCE_ENGINE_ENABLED: true`.

**pop-seller (pop-book.json).** Verified: the three CLOSED rows (ids 902, 904, 905; 2026-09-10, 09-15,
**10-09 13:01 IST**) are identical NIFTY 24500 CE, premium 40 → 10, held 4-9 ms, +₹1,950 each — exactly the
row `test/ledger-safety.test.js` §P2 opens and closes (`sellPoP({strike:24500, premium:40})`,
`closePoP(id, 10)`). Run standalone without `POP_BOOK_FILE`, that test writes into the real book. Today's
+₹1,950 in the account risk total is therefore a test artefact. Open row 903 is a SENSEX CE at strike 23,600
with a NIFTY lot (65, "caller-supplied") — not a real SENSEX contract. Open row 901 (since 2026-09-02) is
never marked.

**signal-paper.** Verified flags: **no charges recorded** (4-leg condors); 18 trades opened at/after 15:20 on
expiry (credits as low as ₹0.05; −₹2,865 together); 7 trades **closed outside market hours** (17:02, 20:52,
00:37 …) because the tick "manages open positions any time" — +₹6,699 marked on after-hours quotes; multi-lot
sizing (5% risk of ₹7 L). Clean subset (drop both groups): 50 trades, 78% win, +₹31,729 gross, PF 1.75.
Charges floor used here (Estimated): brokerage only, ₹20 × 2 orders × 1.18 GST = ₹47.2 per leg; STT and
exchange fees would lower it further. Fills are at LTP: no slippage across four legs. **No trade since
2026-09-30** (7 sessions) — cause not traced (Unknown).

**strangle-engine.** 7 legacy rows (pre-C1) store per-unit points in `pnlAbs` → excluded from ₹. Per
instrument (v2): SENSEX 22 · −3,888 (gross +381), NIFTY 19 · −8,022 (PF 0.03), BANKNIFTY 8 · +5,998
(PF 2.71). Fixed 1 lot while the sizer recommends 8 condor lots → charges (₹9,772) dominate a gross of
+₹3,861. Open positions are not persisted (risk module: open = unknown).

**ai-agents.** `splitPlausible` removes 39 rows with entry exactly 100 (+₹409k fictitious). The 131 plausible
rows: DIR 121 · −₹24,322 · PF 0.74; CONDOR 10 · +₹4,322 · PF 1.70. Last 30 sessions +₹2,511 (PF 1.08) is
n = 43 and within noise. 20 rows have no calcVersion (legacy lot).

**gamma-blast v1.** 1 legacy row (hard-coded lot 75) excluded from ₹. 16 trades in 13 expiry days since July.

**gamma-blast v2.** 24 scored trades in 5 expiry days, 13-loss run; the built-in **random-entry control**
(same days, window, exits) made +₹5,934 on 12 trades. n is small on both sides, but the direction is the wrong
one for a score that is supposed to add information.

**trend-ride.** Gross −₹1,956; charges ₹6,342 (76% of the loss). 17-loss run.

**execution / afternoon engines.** Morning engines persist only an equity brake file; trades appear in
`data/eod-*.json` (morning engines only). Afternoon engines' closed trades are in memory only
(`afternoonClosedPositions`), not in any file → unmeasurable. Phase 0 (docs/210 §7) found that
`test/engine-stale-price.test.js` overwrote `equity-nifty.json` and `equity-nifty-afternoon.json` on every
`npm test`; the July NIFTY history (e.g. 15 losses) was lost to it; current values 99,811 / 39,811 were
restored, true values Unknown. `equity-sensex.json` (₹88,011, last written 2026-07-09) disagrees with the live
`/api/engine/status` (capital ₹1,00,000). All four autos are `true` in `config-overrides.json`, against the
2026-06-22 decision that directional intraday buying has no edge.

**buylow.** The engine's own status compares live with backtest: −₹1,449.6/trade vs −₹36.4/trade
("DISAGREES"). One trade can lose ₹7,031 (1 lot × ₹370 premium × 25% stop), so the ₹3,000 daily-loss cap only
blocks the *next* entry (it blocked 505 checks).

---

## 4. Account-risk scope: counted vs excluded

The owner's limits (₹10,000 loss / 3 open / 6 trades / 2 losses) describe **one trading account**. Paper
research engines are measurements, not the account. Recommendation for `risk-module.js` (owner decision —
no change made):

| counted in `account` scope | why |
|---|---|
| risk-module own (Phase 5 executor) | the option system's own trades |
| signal-paper | the only engine with a positive paper result. It is the selling family, so it is the candidate for promotion |
| strangle-engine | the selling family the product rests on. If its structure is aligned with docs/182, it would be the first real-money candidate |

| excluded (report separately as "research / paper") | why |
|---|---|
| bounce, buylow, trend-ride, gamma-blast v1, gamma-blast v2 (+control), execution NIFTY/SENSEX, afternoon NIFTY/SENSEX, ai-agents | option-buying research; no edge; their churn is noise for an account limit |
| pop-seller | book polluted by a test fixture |
| low-signal | no ₹ P&L (index %) |
| ema-scanner paper, gb2-stocks | OFF |

With that scope, today would read: 3 closed strangle trades, +₹1,699, signal-paper 0 → no rule blocks
(strangle's open count is not persisted — Unknown). Verified from the same ledgers.

---

## 5. Recommendations (none of them is "enable live")

1. **PAUSE bounce today** (`POST /api/bounce/enable {enabled:false}` — owner action). It is 92% of the churn,
   has no history, no square-off and no charges.
2. **PAUSE** buylow, trend-ride, gamma-blast v2 (keep its score log), and the four directional autos
   (NIFTY/SENSEX morning + afternoon). All are option buying; every buy search in this repo failed OOS.
3. **NEEDS FIX** before their numbers are used anywhere: pop-seller (stop `ledger-safety` writing to the real
   book; quarantine rows 902/904/905 and 903), ai-agents (quarantine the 39 rows on disk, not only in the
   headline), afternoon engines (write a ledger), signal-paper (charges, no off-hours marks, no expiry-close
   scalps).
4. **KEEP (paper)**: signal-paper, strangle-engine, and gamma-blast v1. Gamma-blast v1 is low churn and
   research only, and it should have an end date, such as 30 expiries. For strangle, the owner should decide
   whether the paper engine should trade the structure that passed (docs/182: naked 1.5% OTM, entered 2
   sessions before expiry) instead of the forced condor (docs/115: negative). That is a trading-logic change
   (STOP #6), so it was not made here.
6. Other documented caveats (Measured, from earlier docs): restarts lost open strangle and bounce positions
   (REVIEW-BOARD-001 V7). Strangle and trend-ride still do not persist open positions (docs/213). C1b: the old
   hard-coded lot sizes (75/35) overstated agents, gamma-blast and pop-seller P&L by +15-17% on pre-fix rows.
   Execution and afternoon engines compound **gross** P&L into equity (docs/113 §3.5).
5. Set the risk module's enforced scope to `own` (+ optionally signal-paper and strangle as a shadow
   account), never to the whole estate.

Files read: `data/{strangle,gamma-blast,gamma-blast-v2,buylow,trend-ride,ai-agents}-trades.json`,
`gamma-blast-v2-control.json`, `signal-paper-positions.json`, `pop-book.json`, `bounce-book.json`,
`low-signal-book.json`, `equity-*.json`, `eod-*.json`, `config-overrides.json`, `config/market-holidays.json`;
live GET `/api/{bounce,strangle,buylow,gamma-blast,trend-ride,afternoon,pop,signal-paper,nifty/engine,engine,execution}/status`,
`/api/agents`, `/api/low-signal`, `/api/gamma-blast/v2`.
