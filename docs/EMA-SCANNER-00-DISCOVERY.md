# EMA-SCANNER-00 — Discovery (Step 1 of 6)

Date: 2026-09-26 (Saturday, market closed) · Author: Claude (Cowork session) · Status: **read-only discovery. No code written, nothing committed, no file other than this one created.**

Scope: map what already exists in `Expiry-Friday-5x` before adding an "EMA 9/21 CE/PE scanner", so that the new module reuses instead of duplicating, and so that the decisions that belong to the owner are named before any code exists.

**Method, stated honestly.** Files were copied from the PC and read. I had **no shell on the PC** in this session, so: the test suite was **not run**, `.env` and `data/dhan-token.json` were **deliberately not opened** (secrets), and every "live" fact below comes from the repository's own docs (180–184), not from a fresh measurement. Line numbers are from the copies taken on 2026-09-26 06:36 UTC.

---

## 0. The rules that win over the task prompt

| source | rule that constrains this scanner |
|---|---|
| `THE-ONE-DOCUMENT.md` §1 | `server.js` and `execution-engine.js` are **protected** — every edit needs an approval package (evidence, root cause, exact diff, risk, rollback, tests). Registering a route in `server.js` is such an edit. |
| `THE-ONE-DOCUMENT.md` §1 (AI Architecture rule) | "engines return only an `EngineVerdict`; **no engine emits BUY/SELL**" (`engine-verdict.js`). A scanner that says "eligible → CE" and then *enters* a paper trade is at the edge of this rule. Precedent: `orb-scanner.js` already emits "ORB BUY" and paper-tracks it. **Owner decision D6.** |
| `THE-ONE-DOCUMENT.md` §1 (Testing rule) | a brand-new module gets **contract tests in 8 categories**, not characterization tests (`test/testing-rule.test.js`). |
| `THE-ONE-DOCUMENT.md` §2, E1 | `charges.js` STT / exchange-txn rates are **Unknown** (`.env.example` vs code disagree). Any "net ₹" the scanner shows inherits that. |
| `THE-ONE-DOCUMENT.md` §2, F4 | option **OI unit is UNVERIFIED** (contracts vs shares). Same doubt applies to option *volume* (task's "< 500 contracts" rule). |
| `MASTER_PROMPT.md` §2 | "Directional option BUYING has NO edge — PF 0.94". This scanner is directional option buying. It can be built as a paper measurement, but it must not be presented as an edge. |
| `REPORT-next-work-deep.md` | lists the open halt defect and data-capture priorities; nothing in it forbids this module. |

---

## 1. Dhan auth / token

| what | where | fact |
|---|---|---|
| token minted | `dhan-auth.js:122` `mint()` | headless, from PIN + TOTP (RFC 6238 in Node crypto, `:68`). Query-string route `auth.dhan.co/app/generateAccessToken` (docs/180 §2). |
| token stored | `dhan-auth.js:84` `FILE()` → `data/dhan-token.json` | owner-only perms, git-ignored. A pasted `DHAN_ACCESS_TOKEN` always wins. |
| token read | `dhan-auth.js:166` `current()` | used by `dhan-connector.js:28`, `dhan-chain.js:41`, `dhan-history.js:64`. |
| token checked / refreshed | `dhan-auth.js:236` `ensureValid()`; `server.js:9432–9457` | at boot (+2.5 s) and every `DHAN_TOKEN_CHECK_MIN` (default 30) min. `valid / refused / unreachable` are never merged; *unreachable mints nothing*. |
| routes | `server.js:9752` `GET /api/dhan/token`, `:9753` `POST /api/dhan/token/refresh` | state only, never the token. |

**Reuse plan:** the scanner calls `require('./dhan-auth').current()` exactly like `dhan-history.js` does. It never mints. **No second token is possible by construction.**

⚠ **Stale header.** `server.js:4–13` still says "THE DHAN ACCOUNT WAS CLOSED, 2026-09-18 … this file loads no Dhan module at all". That is false since docs/180–182 (2026-09-24/25): `server.js:9432` requires `dhan-auth`. Not touched (protected); recorded so nobody trusts that comment.

---

## 2. Live feed — WebSocket

**There is no Dhan WebSocket running in this process today.**

| evidence | where |
|---|---|
| the live connector has no socket at all — REST only (`_post`, `_get`, lanes) | `dhan-connector.js:86–545` (no `ws`, no `WebSocket`) |
| the only Dhan socket client is `DhanWsFeed` | `dhan-ws-feed.js:29` (`wss://api-feed.dhan.co`, `:8`) |
| it is only constructed by the old `live-connector.js` | `live-connector.js:78, :126` — gated by `DHAN_WS_ENABLED !== 'false'` |
| nothing requires `live-connector.js` any more | docs/181 §8; `server.js` has no `require('./live-connector')` |
| `DHAN_WS_ENABLED=false` in the example env | `.env.example:159` |
| docs say the socket is unproven | docs/181 §9 "Websocket ticks. `DHAN_WS_ENABLED=false`; the REST path is proven, the socket is not." |
| **`dhan-ws-feed.js` cannot start as written**: it imports `normalizeDhanAccessToken, normalizeDhanClientId, validateDhanCredentials` from `dhan-auth` (`dhan-ws-feed.js:6`), and `dhan-auth.js:281` exports **none** of them. Even the constructor throws (`normalizeDhanClientId is not a function`, `:32`), and `start()` calls `validateDhanCredentials` at `:50`. Same for `dhan-client.js:2`. | `dhan-ws-feed.js:6`, `dhan-auth.js:281` |

So: **Dhan connections used by this bot = 0 of 5; instruments subscribed = 0.** (My own `fno-dashboard/risk-watch/ema_watch.py` on the same account uses REST only, no socket.) The capacity rule in the task ("never open an extra WS unless discovery proves spare capacity") is *satisfied* — but "reuse the existing WS" is **impossible, because there is none**. Opening one is decision **D1**.

What "the existing feed" actually is today — REST polling:

| path | cadence | lane | where |
|---|---|---|---|
| whole-universe quote (`/v2/marketfeed/quote`, up to 1000 ids/call) | every **10 s** by the ORB scanner | `quote`, 1 call / 1.1 s | `dhan-connector.js:452 quoteBatch()`, `orb-scanner.js:627`, mounted `server.js:14358–14373` |
| index LTP (all 6 in one call) | every 15 s | `quote` | `dhan-connector.js:255 _allIndexPrices()` |
| 1-minute candles (`/v2/charts/intraday`) | on demand | `data`, **1 call / 1.1 s** for charts | `dhan-history.js:77 DATA_GAP_MS`, `:201`, `:269 intraday()` |
| option chain (`/v2/optionchain`) | 210-stock sweep, one per ~4 s | `chain`, 1 / 3.1 s | `dhan-chain.js:98`, `dhan-connector.js:34` |

All Dhan traffic in the process shares **one queue per family** (`dhan-rate.js:52 run()`), so a new module cannot breach the limit by accident — but it **competes** for the same budget (docs/181 §4; `dhan-rate.js:20–26`: another *process* on the account is invisible to the queue).

---

## 3. Instrument / lot registry

| thing | where | covers |
|---|---|---|
| `instrument-registry.js` (`:373` exports `lotSize, step, nextExpiry…`) | broker-verified | **indices only**: NIFTY 65, BANKNIFTY 30, SENSEX 20; FINNIFTY/MIDCPNIFTY/BANKEX `tradingEnabled:false`. |
| `window.instLot()` | `public/js/instrument-meta.js:21` (generated from the registry) | **indices only**. `window.instLot('RELIANCE')` returns `null`. **It cannot give a stock lot.** |
| stock lots, NSE's own file | `nse-sources.js:312 lotOf(sym)`, from `fo_mktlots`; `foSymbols()` `:311` | 210 F&O stocks. Already passed to ORB as `lotOf` (`server.js:14361`). |
| stock lots, Dhan's master | `data/dhan/instrument-map.json` (built by `tools/dhan-map-instruments.js`); read by `dhan-chain.js:61/87` and `dhan-history.js:78` | 210 of 210 mapped by ISIN; **207 lots agree** with the repo master, 3 not comparable (ATHERENERG 375, MAHABANK 6500, SAGILITY 12000 — Dhan supplies them). This is the "207/210" in the task (docs/181 §2). |
| rupee cost of one lot, fail-closed | `stock-option-table.js:127 costOf()` | `lot` missing → `null` + reason, never a default. **Reuse this.** |
| `market-data/india_stock_master.*`, `isin_master.csv` | static masters (2026-08) | reference only; not the live lot source. |

**Reuse plan:** lot = `nse-sources.lotOf(sym)`; if null, Dhan map lot; if both null or they disagree → show "—" with the reason (task rule "lot size only from the registry" needs clarifying: the *index* registry has no stock lots — decision **D4**).

---

## 4. Option data

| thing | where | fact |
|---|---|---|
| `/api/options/chain` | `server.js:3453` → `_buildOptionSnapshot(instrument)` | **index chains only** (NIFTY/BANKNIFTY/SENSEX). It does **not** serve stock options. The task's "reuse /api/options/chain" cannot work for stock options as-is. |
| stock option chains (210) | `dhan-chain.js` `getFull()/get()`; store `stock-options.js` (`StockOptionsStore`, `:371`); routes `server.js:9701–9869` (`/api/stock-options/{status,table,chain,symbol,movers,news-feed}`) | per strike: `ltp, oi, prevOi, volume, bid, ask, bidQty, askQty, iv, delta` (`dhan-chain.js:232–236`; `stock-options.js:63–64`). ATM spread % already computed (`stock-options.js:116–119`). Sweep freshness: a full 210 round ≈ **10.8–14 min** (docs/181 §4) → a stock's chain can be up to ~14 min old. |
| IV source | Dhan's `implied_volatility` per leg (`dhan-chain.js:236`) | broker model; docs/181 §3: median gap vs Upstox 0.98–2.3 IV points. "ivSource=feed" is available; a BSM fallback would have to be written or found (not found in the files read). |
| contracts / expiries | `dhan-history.js:149 resolveOption()`, `:181 expiries()`, `:189 strikes()`; `dhan-contracts.js` | from Dhan's **contract master** — the real listed (holiday-adjusted) expiries. Recommended over computing "last Tuesday" by calendar arithmetic. |
| `opt-candles` | `server.js:1290–1435` (`data/opt-candles/<date>.json`, restore at boot) | **index** option minute bars written by the H/L tracker; auto-deleted after N files. |
| `option-warehouse.js` | `:1–40` | write-once mirror of `opt-candles` + `opthl` into `data/warehouse/`. |
| option minute history from Dhan | docs/184 §4 | full life of a **live** contract; **nothing once expired**. So a scanner's own option bars are the only intraday record after expiry. |

---

## 5. Candles and indicators that already exist — **three EMAs, two seeds**

| function | where | seed | used by |
|---|---|---|---|
| `_emaSeries(closes, n)` | `server.js:6155` | **first close** (`e = closes[0]`), first n−1 hidden | `/api/chart/candles` (`:6331`), `/chart.html`, `/chart-any.html` |
| `emaSeries(values, n)` | `stock-technicals.js:67` (+ `ema` `:81`) | **SMA of first n** | stock technicals |
| `emaSeries(closes, n)` | `orb-scanner.js:75` | **SMA of first n** | ORB EMA9/EMA20 |
| RSI (Wilder) | `stock-technicals.js:90` | Wilder | — |
| ATR | `stock-technicals.js:131` | SMA of first n true ranges, then **Wilder** | — |
| VWAP | `stock-technicals.js:54` | **daily-bar** anchored VWAP over n sessions (its own comment: "NOT the intraday session VWAP") | — |
| MACD | `stock-technicals.js:117` | — | — |
| 1-min → N-min, anchored 09:15 | `candlestick-patterns.js:61 aggregate()` | bar `t` = **first minute present**, not slot start; drops a minute if any OHLC ≤ 0 | chart routes |
| 1-min → 3-min, anchored 09:15 | `orb-scanner.js:58 to3m()` | bar `t` = **slot start** (correct) | ORB |
| volume avg of 20 closed candles, ×1.5 spike | `orb-scanner.js:54` `SPIKE_X=1.5, AVG_N=20` | — | ORB |
| ORB 09:15–09:18 | `orb-scanner.js:54` `ORB_END_MIN` | — | ORB |

**Not found anywhere in the files read:** ADX/DMI, Supertrend, Choppiness, session VWAP (hlc3), EMA50 on daily for stocks. Those are genuinely new.

**Seed decision matters less than it looks.** TradingView's `ta.ema` seeds with the SMA of the first `length` values. With the task's ≥200-bar warm-up the seed's weight on EMA21 is (1−2/22)^200 ≈ 5×10⁻⁹ — invisible. It matters only when history is short (first days of a contract). Recommendation: one shared `emaSeries` with `seed: 'sma'|'first'` from config, default `sma` (TV-matching) — decision **D5**.

**Equity data hole (measured, docs/182 §1, docs/184 §3):** Dhan's intraday series for **equities** stops at **15:14** since Aug 2026 (indices complete). Consequences for this task:
- the "15:35 reconcile vs Dhan 1-min" can only reconcile bars up to 15:10–15:15 for stocks;
- square-off at 15:15 still fits;
- whole-day stats must use `dhan-history.js:334 dayOHLC()`.

---

## 6. Charges, positions, ledgers, halt

| thing | where | note |
|---|---|---|
| `roundTripCharges(entry, exit, qty)` | `charges.js:34` | premium-based; **E1 unknown rates** (§0). Model says "index-options"; stock-option exchange charges use the same premium basis — to confirm with the circular. |
| positions book | `positions-book.js:269 ADAPTERS` | pure normaliser; a new engine needs one adapter (`positions-book.js` is **not** protected). |
| `GET /api/positions` | `server.js:11181` | built from the book. |
| atomic ledger | `safe-write.js:179 writeJsonSync`, `:210 readJsonSync` (recovers from `.bak`, refuses on unrecoverable), `:270 withLock` | Windows EPERM retry added docs/182 §2.2. **Note:** `orb-scanner.js:191/228/706` writes with raw `fs.writeFileSync` — do not copy that pattern. |
| test ledger redirect | `test/run.js` `LEDGER_ENV` | a new ledger must resolve its path via `data-paths.js` and be added here, or `npm test` will write into the real `data/`. |
| ADR-003 halt | `docs/ADR-003-halt-invariant.md` | status **PROPOSED, design only**. Doctrine: a brake whose state is unknown reads ON; the halt must be persisted and re-derived at boot. `kill-switch.js:253` exports `KillSwitch, STATE`. |

---

## 7. News / moment detector

| thing | where |
|---|---|
| `_foLastEvents` — every F&O-attributed event of the last scan, **pre-threshold** | declared `server.js:9341`, filled `:8812` via `foMonitor.scan(..., minScore: 0)` |
| scores 1–10 | `fo-monitor.materiality` (named in `fo-lanes.js:40–45`); lanes defined `fo-lanes.js` (`:361` exports) |
| lane health (LIVE / PARTIAL / NO_SOURCE) | `fo-lanes.js` `laneStatusNow` |
| stock news store | `stock-news-store.js`; ORB already consumes news via `deps.newsItems` (`server.js:14371`) |
| results / board-meeting days | `catalyst-calendar.js:223–226` (kind `RESULTS`), NSE's own endpoint — usable for the "results/event day" gate |
| F&O ban list | `nse-sources.js:89 banList()` — **dated** file `fo_secban_DDMMYYYY.csv` (`:70`); the undated `fo_secban.csv` was 403 from the cloud (`:7`) |

**Reuse plan:** the scanner reads `_foLastEvents` (needs a getter passed at mount time, like ORB's `newsItems`) and shows the stock's best news score **beside** the EMA score, never merged.

---

## 8. Futures OI — **no source exists**

`fo-stockdata.js:22–27, :293–295`: "There is no per-stock futures or options data in this repository … call/put stance requires price-volume-OI alignment … can never return the design's full verdict." `dhan-history.resolve()` maps equity / index / option only; no `FUTSTK` id is resolved anywhere I read. The task's "OI buildup on current future over 15 min" therefore needs **new** code: FUTSTK ids from Dhan's scrip master + their OI in the existing `quoteBatch` (NSE_FNO) — 210 more ids in the same call. Unit question F4 applies (§0).

---

## 9. Tests

- Runner: `package.json` `"test": "node test/run.js"`; each `test/*.test.js` in its own child process; ledgers redirected to a temp dir (`test/run.js` `LEDGER_ENV`).
- **I did not run it** (no shell on the PC this session). The owner's "165/166" is recorded as the baseline, unverified by me. docs/181 §8 lists suites known red before this work: `catch-triage`, `ui-shell`, `connector-select`, `execution-layer`.
- Relevant existing suites: `dhan-feed.test.js` (37), `dhan-auth.test.js`, `stock-technicals.test.js`, `charges.test.js`, `positions-book.test.js`, `safe-write.test.js`, `bt-tv-lookahead.test.js`, `bt-lib-lookahead.test.js`, `route-smoke.test.js`, `testing-rule.test.js`, `module-contract.test.js`, `ui-shell.test.js`, `no-test-writes-production.test.js`.

---

## 10. UI / push

- **No WebSocket server exists.** `server.js:14375` `app.listen(...)` — the return value is still discarded (THE-ONE-DOCUMENT §5.1: "with no `http.Server` object no WebSocket can ever attach"). The task's "WS push for live updates" needs the protected three-line package first — decision **D2**. Alternatives that need no `http.Server`: Server-Sent Events on an Express route, or polling (every existing page polls).
- Existing pages to learn from: `public/orb-scanner.html`, `public/chart-any.html` (Lightweight Charts v4.2.3 vendored, `public/js/lightweight-charts.js`), `public/js/rail.js` (nav), `public/css/`.
- Chart data for any stock / CE / PE already exists: `GET /api/chart/candles?symbol=&strike=&type=&tf=` (`server.js:6331`) with EMA 9/21/50/200 — the scanner's chart can call this instead of a new chart route, or its new route can reuse `_chartHistory()`.

---

## 11. The request budget — the real design constraint

Measured limits from the repo, and what the task asks for:

| need | calls | lane | time at the lane floor |
|---|---|---|---|
| warm-up: 210 stocks × (1-min ≈ 2 windows + daily 1) | ≈ 630 | `data` @ 1.1 s | **≈ 11.5 min** |
| warm-up: 840 option legs (ATM + OTM1, CE + PE) × 1–2 | 840–1680 | `data` @ 1.1 s | **15–31 min** |
| live exact 1-min candles for 210 stocks every minute | 210 / min | `data` allows ≈ 54 / min | **impossible by REST** |
| live quotes: 210 stocks + 840 legs + 210 futures | 2 calls (≤ 1000 ids each) | `quote` @ 1.1 s | fits, *if shared with ORB's 10-s poll* |
| option chain for a fresh bid/ask/IV on an eligible pick | 1 per pick | `chain` @ 3.1 s | fits for a handful; not for 210 |

All of it shares lanes with the live bot (ORB spike re-reads, chart pages, the 210-chain sweep). Two ways to make it fit:

1. **Persist bars daily** (warehouse-style, safe-write) so tomorrow's warm-up is one call per instrument for the last session, not three.
2. **Choose the live candle source** — decision **D1**.

---

## 12. Decisions for the owner (nothing is built until these are answered)

| # | question | options | my recommendation |
|---|---|---|---|
| **D1** | Live candle source | (a) **Dhan WebSocket**: 1 connection, ~1,260 instruments (< 5,000), true ticks; needs `dhan-ws-feed.js`'s broken imports fixed and a live test on the account · (b) **sampled** candles from the existing 10-s `quoteBatch` (ORB's method) — highs/lows between samples are missed, so gate 2 (≥ 99% OHLC) will likely **fail** and must be reported as failed · (c) **hybrid**: sampled for screening + exact Dhan 1-min re-read only for stocks within one bar of a cross (ORB's own pattern, `orb-scanner.js:5–25`) | (c) now — decisions rest on Dhan's own bars, fits the budget, no new socket; (a) as a separate, measured step |
| **D2** | Live push to the page | (a) protected `server.js` package to capture `http.Server` + `ws` server · (b) SSE route (no protected change beyond the mount) · (c) poll every 5 s | (b) |
| **D3** | Mounting | one `require('./ema-scanner')(app, deps)` hunk in `server.js`, like ORB at `:14358` — **protected, needs an approval package** | approve one hunk, written as a package in Step 5 |
| **D4** | Stock lot source ("lot only from the registry") | the index registry has **no stock lots** → use `nse-sources.lotOf` (NSE file) with Dhan's map as cross-check, show "—" on disagreement | as stated |
| **D5** | EMA seed | `sma` (TradingView) / `first` (current `server.js` chart) | `sma`, configurable; record in config |
| **D6** | Architecture rule "no engine emits BUY/SELL" | the scanner returns an `EngineVerdict` (ELIGIBLE_CE / ELIGIBLE_PE / BLOCKED:reason) and a **separate paper book** consumes it, like ORB | confirm this split is acceptable |
| **D7** | "Reuse /api/options/chain" | that route is index-only; stock options live in `dhan-chain` + `StockOptionsStore` | reuse the store for premium/OI/IV, `quoteBatch` for fresh bid/ask |
| **D8** | Futures OI | new: FUTSTK ids from the scrip master into the same quote call; unit (shares vs contracts) to be measured first (F4) | build, but show OI-buildup as "UNVERIFIED unit" until measured |
| **D9** | Option volume "< 500 contracts" | Dhan option volume is very likely in **shares** (docs/181 §3: OI 1900 vs 3800 with lot 1900) — convert by lot; measure before trusting | measure on 5 contracts before Step 4 |
| **D10** | Honest framing | directional option buying has no measured edge here (MASTER_PROMPT §2); the paper book is a measurement, not a strategy claim | state on the page and in the daily report |

---

## 13. Proof that nothing was created (gate 1)

- New files: **this document only**.
- No code, no token minted, no socket opened, no request sent to Dhan in this step.
- `server.js`, `execution-engine.js`, `.env`, `data/` — not modified; `.env` and `data/dhan-token.json` not read.
