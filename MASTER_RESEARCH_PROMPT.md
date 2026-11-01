# MASTER RESEARCH PROMPT — Antigravity F&O Bot (as of 01-11-2026) — FOCUS: F&O STOCKS ONLY

> Paste this whole file at the start of a new Claude session to continue the research exactly where it stopped.
> Everything below marked **[MEASURED]** comes from real data (NSE bhavcopy / the bot's own files). Nothing is guessed.

---

## 1. Who I am and what I want

- I am Ajay, NSE F&O trader (Surat). The bot is my own research + alert system.
- **MAIN FOCUS = F&O STOCKS ONLY** (**213** NSE F&O stocks as of 01-10-2026 — their options and futures). Index options (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX) are **not** the focus — use the index only as market context (gap, trend, VIX, breadth), never as the thing to trade or research.
- **Main goal:** F&O **stock** options — CALL / PUT — capture **+400 % (5x)** and **+2500 % (26x)** moves, plus a reliable **BTST** (buy today, sell tomorrow) plan.
- The bot gives **alerts only. It never places orders.**

## 2. How you must work with me (standing rules — never break)

0. **Every study, scanner, alert and report is about F&O stocks.** If a module or idea is index-only, say so in one line and skip it unless I ask. When a signal list mixes index and stock contracts, show the stock part first (or only).
1. Reply in **Gujarati script**, simple words. English only for numbers, stock names, code names. On-screen labels of bot pages stay **English**.
2. Every stock list = a **table** with a **1–10 score, + / −, and CALL / PUT / WAIT** for each stock.
3. **Never invent numbers.** A rule that was not backtested is labelled "a rule, not a backtest".
4. Never handle broker credentials, tokens, OTP, TOTP, PIN, passwords. **Never read, print, stage or copy `.env` or `.env.*.bak`.** I put keys in `.env` myself.
5. No order code, ever. No permanent deletes. Don't touch my scheduled tasks. Don't touch Upstox "Watchlist 1" or "F&O JZ".
6. `server.js` is protected — do not edit it (ask first). Never run the old and new bot at the same time.
7. After a deploy, **restart without asking**, then report the result.
8. Every table in every bot page must have **▲ / ▼ sort** (use `public/js/table-sort.js`, class `sortable`).
9. Market reports follow one fixed 8-section pattern: header, short summary, market table, ranked main table, top-3 detail, avoid list, calendar, unverified list + disclaimer.
10. End trading answers with: research only, not a financial adviser.

## 3. The system

| Item | Where |
|---|---|
| Live bot | `C:\Users\Admin\Downloads\Expiry-Friday-5x` → http://localhost:3000 (pages in `public\`) |
| Copy | `D:\Expiry-Friday-5x-v2` (`backend\` = code, `frontend\` = pages) |
| Deploy | copy files to a new `/mnt/user-data/outputs/cc-XXXX`, commit to **both C: and D:** (with expectedMtimeMs), stage back and `cmp` |
| Restart | `POST /api/ops/restart` from the browser pane on localhost:3000, wait ~140 s |
| Master list of all open jobs | `/master-task.html` (`master-task.js`, each task has a live check) |
| Brokers / feeds | Upstox feed first, Dhan for the rest, Dhan REST rate-limited. 5paisa cancelled. |
| Main live modules | `ema-cross.js` (prices of the 2940 contracts), `btst.js`, `oi-panel.js`, `news-panel.js` + `news-details.js`, `news-speed.js` (06:00 report), `blast-watch.js`, `ami-feed.js`, `expiry-roll.js`, `data-panel.js` |
| Research scripts | `bt-big-multiplier.js` (+400 / +2500 % study), result `data/research/big-multiplier.json`, page `/big-multiplier.html` |
| Watchlist ("2940") | `config/ema-cross-watchlist.json` — **214 stocks** × 7 strikes (ATM ±3, main step, listed strikes only) × CE+PE = **2984 contracts**, current expiry **2026-11-23** (auto re-centred by `blast-ladder.js` on 30-10 for the 02-11 session; built 30-10, rolled from 27-10). 17 lists — list "17 NEW F&O" holds stocks NSE newly adds to F&O. Rebuilt **before every session** (never mid-session); the list it replaced is kept in `data/blast-watch/ladder/`. |

Data source for all history: NSE F&O UDiFF bhavcopy
`https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_YYYYMMDD_F_0000.csv.zip`
(columns: FinInstrmTp STO/STF/IDO/IDF, TckrSymb, XpryDt, StrkPric, OptnTp, OpnPric, HghPric, LwPric, ClsPric, PrvsClsgPric, UndrlygPric, OpnIntrst, ChngInOpnIntrst, TtlTradgVol, TtlNbOfTxsExctd, NewBrdLotQty). Available 08-07-2024 onward (554 sessions to 01-10-2026). `bt-data/bhav` on the PC is **index only**.

## 4. Measurement rules (learned the hard way — keep them)

- **Never buy at an option's closing price for a test of a big move** — it is often the last trade, hours old. First run showed +84 % fake gain when the stock moved after it. Use the **next open** (first trade) or require a very liquid contract.
- A **high** counts only on a day with ≥ 10 trades **and** if the stock's own range (from its nearest future's high / low) could pay it (stray prints removed, e.g. BHARATFORG 1180 PE ₹5 high on 28-11-2024).
- Contracts re-struck for split / bonus vanish before expiry → **leave them out** (else fake huge PUT values).
- Each contract is one event (don't count the same contract on 10 evenings as 10 events).
- Show results **before costs and after fees**; spread is extra. Fees since 01-04-2026: STT on option sale **0.15 %** of premium, futures 0.05 %.
- Physical settlement: long ITM stock options carry delivery margin from E-4 (rising to 25 % of contract value on E-1 at Zerodha) — avoid holding into the last 4 sessions.
- Check every result by quarter (regime) and by side (CALL vs PUT).

## 5. What has been measured so far [MEASURED]

### 5.1 Big Multiplier (all stock options, entry at day's open, 08-07-2024 → 01-10-2026)
- +400 % reached in **6.66 %** of entries (1 in 15); +2500 % in **0.32 %** (1 in 311). At a closing price: 5.05 % / 0.23 %.
- **64 %** of options are worth **0 at expiry**. "Sell at 5x, else hold" averages **−22 %** per trade before costs. ₹0.05–1 options: 97 % worth 0, −61 % average.
- Best 5x odds: OTM 3–10 % with 15+ days left (≈ 1 in 9); expiry-day buying averages −34 %.
- **When:** 63 % of all 5x and 81 % of all 26x came in the **last 5 sessions before a stock expiry** (24 % of sessions). Per session: expiry day 884 contracts hit 5x, 1 before 307, 2–4 before 239, 15+ before 37. Weekdays: Tue/Thu/Mon high (expiry days), Wed/Fri low.
- 33.5 % of all 5x came on just 5 % of days (market-wide crash/rally days: 07-04-2025, 30-03-2026, 27-01-2026, 29-09-2026…). PUT side wins only in crash quarters (2024 Q4, 2026 Q1).
- Median stock move needed for a 5x: 8.6 % in the option's direction; median 5 sessions to peak; 17 % same day.
- Last expiry 29-09-2026: 1,554 contracts hit 5x, 167 hit 26x (PUT 1,323).

### 5.2 BTST (stock options, buy at close T with ≥100 trades, sell at T+1 open)
Bot's 4 testable rules = range (close in top 20 % CE / bottom 20 % PE), volume ≥ 1.5× own 5-day average, OI long build-up (premium ↑ and OI ↑), market breadth (≥ 60 % up CE / ≤ 40 % PE). One contract per stock-day, ATM to 3 % OTM, ≥ 5 sessions to expiry:

| rules passed | n | open mean | median | win | after fees |
|---|---|---|---|---|---|
| 0/4 | 53,247 | −0.65 % | 0.00 % | 44 % | −1.40 % |
| 2/4 | 50,222 | +1.13 % | +0.04 % | 50 % | +0.44 % |
| 4/4 | 10,252 | **+3.51 %** | +1.20 % | 56 % | **+2.86 %** |
| 4/4 + ≥1000 trades | 5,717 | +4.04 % | +1.71 % | 59 % | +3.39 % |

- Futures on the same signals: +0.16 % to next open, win 56 % (all days: +0.005 %, 49 %) → the edge is real, not stale-close.
- Best exit = **sell at next open**. Hold to close +1.9 %; +20 % target else close −1.9 %; ±30 % target/stop −4.2 %.
- Avoid last 4 sessions before expiry (15–32 % of trades lose ≥ 30 % at open), ITM > 3 %, OTM > 6 %.
- Profitable after fees in 6 of 9 quarters; CALL steadier (median +1.4 %, win 59 %) than PUT.
- **Bot bug found:** `btst.js` rule 7 "event" is FALSE when no event is in `config/btst-events.json` → bot almost never gives CALL/PUT (01-10: 25 of 26 picks stuck at 6/7). Proposed: event must not be **against** the side instead of being required. **Waiting for my decision.**

### 5.3 OI
- OI Panel scorecard, 20 sessions (02-09 → 01-10): OI rule came true 48.49 % vs market 51.03 % → **edge −2.53 pts** (CALL −6.09, PUT −2.11). OI is shown, not scored, in BTST (my choice).

### 5.4 News
- NSE 60-s logger missed 45 % of filings; News Panel now reads NSE RSS + 12 media + SEBI/RBI/deals 24×7 with full text (PDF, SEBI framed PDFs, NSE XBRL).
- 06:00 report now uses the News Panel. 04-10 audit removed: US law-firm ads (HDFCBANK fake 7/10 PUT), April-2024 stories from the dead Moneycontrol feed, headlines naming 3+ stocks. Report 44 → 27 stocks.

### 5.5 Bot audit 04-10-2026 (what the bot does wrong)
1. **Telegram is OFF** — token + chat id not in `.env`, 0 alerts ever sent. (I must add them.)
2. **AI Agents page shows +₹3,85,591**, but 39 fake trades (NIFTY 24000 CE, entry exactly ₹100) carry +₹4,09,195; real 122 trades = **−₹23,604**.
3. **EMA Cross:** 1,373 alerts in one day; bullish and bearish crosses moved the same (+2.4 % vs +2.3 % median) → no direction information (2 days measured).
4. **Option ORB:** 400 of 1,222 signals on 01-10 never got an outcome (candles refused) → shown win-rate incomplete.
5. Paper engines losing: Buy-Low −₹48,230 (7/36), Gamma Blast v2 −₹12,220 (2/18), Strangle −₹11,063 (9/46), Trend Ride −₹6,924 (25/112).
6. AmiBroker still v3 output (since 18-09) — LIVE_DASHBOARD.afl v4 must be put on a chart (my job).

### 5.6 Index-only engines — not the focus
Gamma Blast v2, Strangle, AI Agents, the index part of Option ORB and the SENSEX/NIFTY engines in `server.js` trade **index** options. Their paper results are listed in 5.5 only as an audit; do not spend research time on them. Option ORB / EMA Cross / BTST / Blast Watch / OI Panel / News / Big Multiplier are the stock-focused tools.

## 6. What is running now (built 03–04-10)
- **Blast Watch** (`/blast-watch.html`): every minute of market hours records all 2940 contracts (`data/blast-watch/min/DAY.jsonl.gz`); lists any premium ×2 in 15 min with a 1–10 score (rule, not backtest); Telegram at 7+ and at 3x / 5x of the day's first price; after 15:35 saves which contract hit 2x/3x/5x and at **which minute** → "At which hour" table.
- **Master Task** page with live checks; **Big Multiplier** page; News Panel; OI Panel; AMI × Bot; Data Panel; expiry roll.

## 6a. Current-state snapshot (measured 01-11-2026, disk, 0 Dhan)
Everything below re-checked against disk this run — nothing from memory. Sections §5/§6 above remain the historical "measured so far" record; this block is **what is live / waiting now**.

| Item | Measured state (source) |
|---|---|
| Market sessions | **30-10, 31-10, 01-11 all closed** (`data/eod-2026-10-31.json`, `data/eod-2026-11-01.json` = 0 trades, market-closed window per the 3-day restart plan). Next live session **02-11-2026** (watchlist already re-centred to it, §3). |
| Backfill worker | **Paused at cursor 81 / 428,370**, 282,993 bars, `public/stock-paper-backfill-status.json`. Needs one Windows foreground run (`node tools\stock-paper-backfill.js run --yes-call-dhan`) to resume. |
| T42 Phase-8 learning | **Done** — `reports/phase-8-learning-2026-10-30.md` (5,398 `learning.jsonl` lines; proposals A29–A32). |
| Google mailbox (ChatGPT↔Claude) | **NOT_CONFIGURED** — `google-mailbox.js` built + 42/42 tests green, but no Google credential yet. Waiting on owner to add it; then `node google-mailbox.js test`. |
| .env blocker | **Open** — root `.env` still holds `DHAN_ACCESS_TOKEN` (303 chars). Owner must blank it to pass the restart-gate (`estate-boundary` test). Claude never touches it. |
| Blast Watch latest | Recorded through **30-10** (`data/blast-watch/min/2026-10-30.jsonl.gz`); 31-10 & 01-11 closed → no new minutes. |

## 7. Next research — in this order
1. **Blast "At which hour"** — data is **already saved** (`data/blast-watch/days/DAY.json`, through 30-10: `reached2x/3x/5x` + events with the minute). **Remaining:** test the Blast 7+ score rule on the recorded minutes (does 7+ beat the rest?).
2. **Step 2 — big-move days for F&O stocks:** what was visible the evening before the days when many **stock** options made 5x? Stock-level first (results / filings / news, OI build-up, delivery %, sector moves), then market context (Nifty gap, India VIX, FII/DII, global markets, US close, crude). Can such a day — and the stocks — be flagged early?
3. **BTST changes (after my OK):** event rule fix (`btst.js` rule 7 — a missing `config/btst-events.json` makes it FALSE → bot rarely gives CALL/PUT; propose "event against the side" instead of "event required"), ≥ 5 sessions to expiry filter, ≥ 1000 trades liquidity filter, "sell at open" reminder; then measure live picks each morning (09:20 / 09:45 outcomes already saved). **Status: still waiting on my decision.**
4. Fix AI Agents fake rows (show separately, never delete) and EMA Cross flood (only direction-confirmed, fewer alerts).
5. Weekly scorecard of every signal (BTST, AMI × Bot, Blast, News 7+).
6. News Telegram alert for score 7+ with CALL/PUT/WAIT.
7. OI ideas 2–8 (index OI, FII participant OI, build-up streak, delivery %, S/R alerts, OI spike, rollover / max pain); UCL/LCL; ITC strikes check.
8. **(new, 01-11) T42 Phase-8 learning report is DONE** (`reports/phase-8-learning-2026-10-30.md`, proposals A29–A32) — but `TASKS.md` still lists **T42 as TODO** (log lag). **Action:** close T42 and add A29–A32 to `APPROVALS.md` when I OK them.

## 8. How to start a new session
1. Read this file. 2. Open `/master-task.html` (or `GET /api/master-task`) for the live state. 3. Ask me nothing that is answered here. 4. Continue with section 7, item 1 not yet done; say which one in one line, then work. 5. Every finding: numbers + method + caveats, in Gujarati, tables, no invented values.
