# BUG FIX PROMPT — Antigravity F&O Bot (prepared 05-10-2026)

Paste this whole file into a new Claude session (Cowork or Claude Code) that can reach the PC.
It is one job: fix the bugs found in the 04-10-2026 audit, test each fix, deploy it, then report.

---

## 0. Who / where / rules (read first, follow always)

- **Owner:** Ajay. NSE F&O trader in Surat. **Main focus: F&O STOCK options only (213 stocks from 01-10-2026).** Index options are context only.
- **Goal of the bot:** catch +400% (5x) and +2500% (26x) moves in stock CALL/PUT options, and run a reliable BTST plan. **Alert only — never any order code.**
- **Live bot:** `C:\Users\Admin\Downloads\Expiry-Friday-5x` on `localhost:3000`, with pages in `public\`.
- **Copy:** `D:\Expiry-Friday-5x-v2`. Backend files go in `backend\`, pages in `frontend\`.
- **Never run the old and the new bot at the same time.**

**Hard rules:**
1. Never handle broker credentials, tokens, OTP, TOTP or PIN.
   - Never read, print, stage or copy `.env` or `.env.*.bak`. The owner edits `.env` himself.
2. `server.js` is protected: do not edit it. Ask before any other change on C: that touches `server.js`.
3. No permanent deletes. To remove something, move it to `_to_delete\`.
4. Do not change the owner's scheduled tasks.
   - Do not touch Upstox "Watchlist 1" or "F&O JZ".
5. Never invent a number. Any rule not measured is labelled **"a rule, not a backtest"**.
6. Every stock list has a 1–10 score, a +/− sign and CALL / PUT / WAIT, shown as a table.
   - Every panel table has ▲▼ sort.
   - On-screen labels are in English.
7. **Deploy procedure:**
   1. Before writing, read the PC copy of each file and diff it against your version, so a newer PC edit is never overwritten.
   2. Write to C: and D:.
   3. Read the files back and compare them.
   4. Restart with `POST /api/ops/restart` from the browser and wait about 140 s.
   - Restart **without asking** after a deploy, then report.
8. **Replies to the owner:**
   - Gujarati script, simple words. English only for numbers, stock names and code.
   - End every reply with **"મારું સૂચન"**: the single best next step, plus at most 2 alternatives.

---

## 1. Bug list (priority order) — evidence, fix, test, done-check

### BUG 1 — BTST almost never gives CALL/PUT (rule 7 "event"), and the measured filters are missing — `btst.js`

**Evidence (04-10 audit):**
- 01-10: 25 of 26 picks were WAIT.
- `judge()` sets `k.event = x.event ? … : false`. With no scheduled event that night, rule 7 is FALSE. CALL/PUT needs 7/7, so on a normal night nothing can ever be CALL/PUT.

**Measured research (554 days of NSE bhavcopy, buy at close, sell at next open, STT 0.15% + fees):**

| Rules passed (range, volume, OI, market) | Trades | Avg at next open | Win | After costs |
|---|---|---|---|---|
| 0/4 | 53,247 | −0.65% | 44% | −1.40% |
| 2/4 | 50,222 | +1.13% | 50% | +0.44% |
| 3/4 | 29,152 | +1.79% | 52% | +1.13% |
| **4/4** | **10,252** | **+3.51%** | **56%** | **+2.86%** |
| 4/4 + 1,000+ trades in the contract | 5,717 | +4.04% | 59% | +3.39% |

- **Exit:** sell at the next open, +3.1%. Held to the close, +1.9%. With a +20% target, −1.9%. With ±30%, −4.2%.
- **Avoid:**
  - The last 4 sessions before expiry: 15–32% of trades lost 30%+ at the open.
  - Strikes 3%+ ITM or 6%+ OTM.
- Profit after costs in 6 of 9 quarters. CALL is steadier (median +1.4%, 59% win).

**Fix — a ready version exists in `/mnt/user-data/outputs/cc-btst/` (btst.js + test/btst.test.js, 34 assertions pass). If you cannot use it, implement exactly this:**
1. **Rule 7:**
   - No event tonight → `true`, since nothing is against the trade.
   - An event passes unless its `lean` is against the side.
2. **Measured filters in `judge()`:**
   - `minDte 5`: trading sessions to expiry, holidays skipped.
   - `otmMin 0`, `otmMax 3`: signed strike distance in % of the stock price, + = OTM, − = ITM.
   - A 7/7 contract outside dte or strike stays **WAIT**, and `fitWhy` says why.
   - Unknown dte or strike distance → WAIT (never a guess).
   - `minTrades 1000`: shown when the feed gives a trade count. It **never blocks on its own**, because live feeds have no trade count.
3. **Each row gets:** `otmPct`, `trades`, `fit {dte, strike, trades}`, `fitWhy`.
4. **Counts:** add `sevenButFilter`.
5. **Sell-at-open line:** add the constant `SELL_AT = "Sell at the next session's open (09:15–09:20) — measured best; do not hold for a target."`. Put it in:
   - `notes[0]`;
   - the saved `picks-<day>.json` (`sellAt`);
   - the 15:05 Telegram text, together with sessions left and % OTM.
6. **`orb-scanner.html` BTST table:** add columns `Days left`, `% OTM`, `Fit`, and show the sell-at-open line above the table.

**Tests (`test/btst.test.js`):**
- No event → rule 7 true → CALL.
- 7/7 with 4 sessions left → WAIT.
- 7/7 at 4.2% OTM → WAIT.
- 7/7 PUT at 3.5% ITM → WAIT.
- ATM with exactly 5 sessions left and 400 trades → CALL, with trades shown.
- dte unknown → WAIT.
- The saved pick carries `sellAt`.
- The alert text has sessions left and the sell-at-open line.
- 2,940+ contracts scan in under 3 s.
- No order code.

**Done-check after deploy:** `GET /api/btst/state` shows the sell line in `notes[0]`, the filters in `notes[1]`, and `cfg.minDte = 5`. At 15:05 the picks include CALL/PUT rows whenever 7/7 and fit.

### BUG 2 — AI Agents shows a fake profit — `agents-engine.js`, `positions-book.js`, `public/agents.html`

**Evidence:**
- The page shows **+₹3,85,591**.
- 39 rows are not plausible (NIFTY CE, entry exactly `100` repeated, few distinct entry prices). They add up to **+₹4,09,195**.
- The 122 real trades add up to **−₹23,604**.
- `bt-paper-audit.js` already has the plausibility logic: a repeated identical entry premium means not a market trade.

**Fix:**
1. Reuse the same check as `bt-paper-audit.js` (import it, do not copy it):
   - mark each closed row `plausible: true/false` with a reason;
   - repeated identical entry, entry = 100, or entry outside the day's high–low of that contract when known → `false`.
2. The AI Agents page and API show three totals:
   - **Real P&L** (plausible rows only) — the headline;
   - **Left out** (count + sum + reason);
   - **Raw total** (small, grey).
3. Fix the source of the fake rows: find where an entry of `100` or a stale price is written when no live premium is available. When the price is unknown, the agent must **not open the trade**: log "no price — skipped" instead of writing a default.
4. Do not delete the old rows. Keep them, flagged.

**Tests:**
- A ledger with 3 normal rows and 2 rows with entry = 100 → real total = the 3 rows only; left out = 2 with reason.
- Missing price → no trade opened.

**Done-check:** the headline AI Agents P&L equals −₹23,604 on the current ledger (or the new real value), and the 39 rows are listed as left out.

### BUG 3 — EMA Cross alert flood, no direction — `ema-cross.js`, `public/ema-scanner.html`

**Evidence:**
- 1,373 alerts in one day across 2,940 contracts plus the stocks.
- BUY only; nothing separates a rising stock from a falling one.
- The owner cannot act on 1,373 alerts.
- The 2-day study showed no useful direction signal yet.

**Fix (a rule, not a backtest — say so on the page):**
1. **Alert = the stock's own 5-min alignment.** Contracts are shown under their stock, not as separate alerts.
   - Stock EMA9 > 21 > 50 → **CALL side**: list that stock's CE contracts.
   - Stock EMA9 < 21 < 50 → **PUT side**: list its PE contracts.
   - Add the bearish mirror rule: EMA9 < EMA21 < EMA50 and close < EMA50, newly aligned.
2. **Cool-down:** one alert per stock per side per 60 minutes (config `cooldownMin`).
   - No alerts before 09:30 (first 3 candles), none after 15:00.
3. **Telegram:** only stocks whose alignment comes with volume ≥ 1.5× the stock's average 5-min volume. At most 10 per hour; the rest stay on the page only.
4. Every alert row: 1–10 score, +/−, CALL/PUT/WAIT, and the reason.
5. **Keep measuring:** save each alert's move at +15 / +30 / +60 minutes, and add a small scorecard on the page (hit % by side). After 10 sessions, report whether it has an edge.

**Tests:**
- 3 stocks aligned in the same 5 minutes + 40 of their contracts → 3 alerts, not 43.
- Same stock re-aligns after 20 minutes → no new alert.
- After 60 minutes → alert.
- Bearish alignment → PUT side.
- Restore from disk does not double-count.

**Done-check:** on a normal day, the alert count is in the tens, not 1,000+, with CALL and PUT both present.

### BUG 4 — Index contracts mixed into the stock lists — `orb-scanner.js` (Option ORB), `ema-cross.js`, `config/ema-cross-watchlist.json` users

**Evidence:** the main focus is F&O stocks only.
- Option ORB and EMA Cross carry NIFTY / BANKNIFTY / index contracts (`segment === 'IDX_I'`, `instrument: 'INDEX'`).
- The index paper engines are all in loss:

| Engine | P&L |
|---|---|
| Buy-Low | −₹48,230 |
| Gamma Blast | −₹12,220 |
| Strangle | −₹11,063 |
| Trend Ride | −₹6,924 |

**Fix:**
1. Add a config switch `stocksOnly: true` (default `true`) to Option ORB and EMA Cross. When on, index underlyings and their contracts are skipped and are not alerted.
2. Keep index **data** (Nifty breadth, VIX, the Index Option Chain page) as context only.
3. Leave the index paper engines' code untouched, but take them off the main alert path. Their page shows "context only — not the focus".

**Tests:** with `stocksOnly` on, a watchlist containing NIFTY + 2 stocks → only the 2 stocks scanned and alerted. Off → all three.

**Done-check:** Option ORB and EMA Cross pages show 213 stocks, 0 index rows.

### BUG 5 — Option ORB: outcomes missing — `orb-scanner.js`

**Evidence:** 01-10: 400 of 1,222 signals have no outcome.

**Fix:**
1. Find why the outcome pass skips them: likely no later candle or price for the contract, or a restart between signal and evaluation.
2. Every signal must end with one of:
   - `TARGET`, `SL` or `15:15 CLOSE`, with prices; or
   - `NO DATA` with the reason.
   - Never blank.
3. Re-evaluate the missing ones from saved candles on startup.

**Tests:**
- A signal with candles → outcome.
- A signal without later candles → `NO DATA` + reason.
- A restart between signal and 15:15 → still evaluated.

**Done-check:** for the next session, outcomes + NO DATA = signals.

### BUG 6 — ORB and EMA alerts arrive late (owner, 05-10: "ORB ne EMA na alert ma time delay na ave") — `orb-scanner.js`, `ema-cross.js`, `ema-x.js`, `public/orb-scanner.html`, `public/ema-scanner.html`

**Part of the wait is by design and must stay:** a signal is decided only on a CLOSED candle (ORB 3-min, EMA 5-min). A cross the owner sees mid-candle on a chart becomes an alert at that candle's close. That is the no-repaint rule. Explain this on the page in one line. Everything AFTER the candle close is delay to remove.

**Delays found in the code (05-10 reading, line numbers approximate):**

**ORB (`orb-scanner.js`):**
1. `dueCandles()` waits **20 s** after every 3-min close before evaluating (`t + 180e3 + 20e3`).
2. `runJob()` allows **one job at a time**. If the `orb exact` queue, `retryOptions()` or a late-start `backfill` (which reads every stock serially) is running, the due candle waits for it.
3. Inside `evaluate()`:
   - `await exact(x, day)` re-reads Upstox 1-min candles **one stock after another** for every candidate with ratio > 1.3;
   - then `await optionFor(sig)` runs per signal;
   - then `await findNews(...)` runs **per spiking stock, serially**.
   - A busy candle can take tens of seconds to minutes before `S.signals` / `S.spikes` and the alert text are complete.
4. The page reloads the ORB list every **20 s** (`setInterval(load, 20000)`).

**EMA (`ema-cross.js` → `ema-x.js`):**
5. Evaluation runs at close + 1.5 s, inside a 3 s tick, which is fine. But any alert built from a REST fallback (feed not live) or from `replayToday()` after a restart / re-read is stamped `fromHistory`, and it reaches the page late without being labelled as late.
6. `ema-scanner.html` uses SSE with an 800 ms debounce, which is fine. But if the SSE drops it falls back to a **15 s** poll without telling the owner.
7. **Telegram is OFF**, so today every alert depends on the owner having the page open.

**Fix:**
1. **Measure first.** Every ORB / EMA / EMA-X alert stores:
   - `candleCloseAt`;
   - `decidedAt` (server);
   - `sentAt` (Telegram, if on);
   - `lagSec = decidedAt − candleCloseAt`.
   - Show a **Lag** column (seconds, ▲▼ sort) on both pages, plus a small "lag today: median / worst" line.
   - Save it per day so it can be checked later.
2. **ORB order of work — signal first, extras after:**
   - Wait 20 s → **5 s** (configurable `evalDelaySec`). Keep the exact Upstox re-read, but run the candidates' `exact()` calls **in parallel**, in batches of 5, within Upstox's rate limit.
   - Push the signal (side, spot, ORB levels, SL, target) and notify **immediately**. Fill `option`, `news` and `strength` afterwards and update the same row ("news: checking…"). News and the option chain must never hold an alert back.
   - A due candle has **priority** over the `orb exact` queue, `retryOptions()` and `backfill`: these yield, or run in a separate slot.
   - If Upstox's 1-min candle for the last minute is not there yet, decide on the sampled candle, mark it `provisional`, and confirm or cancel within 60 s. Never hold the alert.
3. **Push, not poll:** the ORB page gets the same SSE stream as `ema-scanner` (`/api/orb/stream`), with signal / spike / outcome events. The 20 s poll stays only as a fallback, and the page shows a red "LIVE OFF — polling 20 s" badge when SSE is down (the EMA page too).
4. **Feed health in the alert:** if the price feed for that instrument was REST or stale in the candle, the alert says so (`feed: REST / stale`). History or replayed alerts are labelled **LATE (history)**, do not beep, and are not sent to Telegram as new.
5. **Optional, ask the owner first:** an "early warning" on the forming candle at 80% of the candle time, clearly labelled **NOT CONFIRMED**. It never replaces the closed-candle alert.

**Tests:**
- An ORB candle with 30 candidates and slow news → the signal is pushed in < 6 s (fake clock); news fills in later on the same row.
- A due candle while `orb exact` is running → the candle goes first.
- The SSE event reaches the page handler.
- Lag fields are stored.
- A replayed alert → `LATE`, no beep, no Telegram.
- A REST / stale feed → the alert carries the feed note.

**Done-check (next live session):**
- Median lag ≤ **10 s** after the candle close for EMA / EMA-X, and ≤ **15 s** for ORB.
- Worst lag ≤ 60 s, with the reason shown for any row over 30 s.
- Report these numbers to the owner.

### FAST ALERT — pre-armed trigger prices (owner chose this on 05-10; build after BUG 6)

**Goal:** alert at the tick the condition is met, 1–4 minutes before the candle closes. Then confirm or cancel at the close.
- This is **a rule, not a backtest**, so measure it (step 5).
- Universe: the 213 F&O stocks (stock-level signals, see BUG 3 / BUG 4).

**1. EMA trigger price (closed form, no guessing).** With k = 2/(n+1) and the EMAs of the last CLOSED candle (e9, e21, e50), the forming candle's EMAs at price c are:
- `E9(c) = 0.2·c + 0.8·e9`
- `E21(c) = k21·c + (1−k21)·e21`
- the same form for E50.

Crossing prices:
- `c*(9×21) = ((1−k21)·e21 − (1−k9)·e9) / (k9 − k21)`
- `c*(21×50) = ((1−k50)·e50 − (1−k21)·e21) / (k21 − k50)`
- `close > EMA50` ⇔ `c > e50`

All three are "c above a threshold", so:
- **BUY alignment trigger = max of the three**;
- **SELL (bearish mirror) trigger = min**.

Recompute once per candle at its start. Show `Trigger ↑ / Trigger ↓` and the distance in % on the EMA page.

**2. ORB trigger.**
- The ORB high/low is known at 09:18.
- Fire the early alert when the live price > ORB high (CE) or < ORB low (PE), **and** EMA9 > EMA20 (or <) holds at the live price (same closed form), **and** the running candle volume is already ≥ 1.5 × avg20.
- Volume is actual so far, never projected.
- Time window 09:18–14:30, first signal of the day per side, as now.

**3. Anti-flicker.**
- The price must stay beyond the trigger by ≥ `bufferPct` (default 0.05%) for 2 consecutive ticks.
- At most one early alert per stock per side per candle.

**4. Delivery.**
- **Early alert:** page (SSE + Windows Notification with sound) and Telegram:
  `⚡ <SYM> CALL/PUT — NOT CONFIRMED · trigger ₹x · now ₹y · candle closes hh:mm`
- **At the candle close:** `✅ CONFIRMED` or `❌ CANCELLED (closed at ₹z)`, sent as a reply to the same Telegram message.
- The closed-candle alert stays exactly as it is. The early alert never replaces it.

**5. Measure (always on).** For every early alert, store:
- `triggerAt`, `confirmAt`;
- `secondsGained = candleClose − triggerAt`;
- `confirmed true/false`;
- the premium at the trigger vs at the close.

Show a scorecard on the page: confirmed %, median seconds gained, premium difference.
- After 10 sessions, report to the owner.
- If confirmed % < 50, suggest switching early alerts off. The owner decides (config `earlyAlert: true/false`).

**Tests:**
- The EMA trigger formula matches a brute-force search over c (to 0.01).
- e9 = e21 → c* = e21.
- The price crosses the trigger for 1 tick only → no alert.
- 2 ticks → one alert.
- A second cross in the same candle → no second alert.
- The close below the trigger → CANCELLED message.
- ORB with running volume below 1.5× → no early alert.
- A replay after a restart → no early alerts for past candles.

**Done-check:** on the next session, early alerts arrive with `secondsGained` > 60 s median, and every one ends as CONFIRMED or CANCELLED (none left open).

---

## 2. Owner-only items (do NOT do them — just remind)

- **Telegram is OFF:** `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are not set in `.env`, and 0 alerts have ever been sent. The owner adds them himself, then asks for a restart.
- AmiBroker: put LIVE_DASHBOARD.afl v4 on a chart during market hours.
- After 27-10: move the Kite / Upstox lists to November and add the 3 new stocks: ANANDRATHI, ENRIN, UJJIVANSFB.

## 3. Also pending deploy (from 04-10, not on the PC yet)

All in `/mnt/user-data/outputs/cc-213/`:
- `config/ema-cross-watchlist.json`: 213 stocks, 2,982 contracts.
- `expiry-roll.js`: `NEW_LIST = '17 NEW F&O'`, adds new F&O stocks on the roll. Its test has 18 passing.
- `MASTER_RESEARCH_PROMPT.md`

Diff each one against the PC copy first.

## 4. Order of work and final report

1. Do the bugs in this order: BUG 1 → **6 (alert delay)** → **FAST ALERT** → 2 → 3 → 4 → 5.
   - For each: change → run its test → run the whole test suite (`npm test`, or every `test/*.test.js`) → nothing else may break.
2. Deploy everything in one go (rule 7 in section 0), then restart.
3. **Report to the owner in Gujarati:**
   - a table: Bug | What was wrong | What changed | Test (passed count) | Live check;
   - then **"મારું સૂચન"**.
4. If any step cannot be finished (PC offline, a test fails), stop at that step and say exactly what is left. **Never report a fix as done without a passing test and a live check.**
