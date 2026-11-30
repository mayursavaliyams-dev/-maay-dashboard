# Chart Kit plan — TradingView Ultimate features on our own chart (owner approved #1, 29-11-2026)

Decision (owner, 29-11): **Lightweight Charts v5.3 (Apache 2.0) + our own chart kit.** Every Ultimate feature that is useful for an NSE F&O stock-option trader gets added.
This is the plan only; nothing is built yet. Research: [CHART-ENGINE-RESEARCH-2026-11-29.md](CHART-ENGINE-RESEARCH-2026-11-29.md), [TRADINGVIEW-PREMIUM-ULTIMATE-RESEARCH-2026-11-29.md](TRADINGVIEW-PREMIUM-ULTIMATE-RESEARCH-2026-11-29.md).

## Ground rules
- **Paper only, read only.** No order button anywhere. The replay "trading" uses paper books.
- **Never call Dhan per chart load.** Charts read the server cache: today's WebSocket bars, the 1m store, and the tick archive in `data/ticks/` (22 days held, ~770 MB/day). Dhan REST is used only to fill a missing range, once, through the existing rate lanes.
- **A new page, `/pro-chart.html`.** Existing chart pages stay until the new one is equal or better (phase 12).
- **Every phase ships with tests and a headless check.** Indicators must match the bot's own EMA/SuperTrend values (the no-repaint rule).
- **Missing data shows as `ડેટા મળ્યો નથી`**, never as an invented candle.

## Speed targets
| Measure | Target | Today |
|---|---|---|
| First chart paint, data cached | < 300 ms | 0.07 s data + page |
| First paint, data not cached | < 1.2 s | ~1.05 s (Dhan call) |
| 16 charts open, live | smooth (60 fps), hidden charts throttled | — (one chart) |
| Payload, first paint | ≤ 2,000 bars per chart, compact arrays + gzip | 91 KB JSON for 2 days of 1m |

## Phases

| Phase | What gets built | Ultimate features covered | Size |
|---|---|---|---|
| **0 Foundation** | Lightweight Charts v5.3 vendored and pinned. Server `chart-kit/` module: `GET /api/bars?sym&tf&from&to` (memory LRU + disk, compact arrays, gzip, scroll paging), WebSocket `/ws/bars` (forming bar only). Client core `public/js/chart-kit/` and page `/pro-chart.html` with a speed meter | fast loading, historical bars (40K target) | M |
| **1 Chart basics** | Symbol search (218 stocks + indices + option contracts by name). Timeframes 1/2/3/5/10/15/25/30/60 min, D/W/M, custom. Chart types: candle, hollow, bar, line, area, baseline, Heikin Ashi, step, volume candles. Log/percent scale, legend, crosshair, compare symbol, session breaks, chart data export (CSV/PNG), save/restore state | custom intervals, chart types, data export, compare, volume candles | M |
| **2 Indicator engine** | Web Worker engine, panes, settings, templates, indicator-on-indicator. **50 indicators** — trend: SMA, EMA, WMA, HMA, VWMA, DEMA, TEMA, SuperTrend, PSAR, Ichimoku, Bollinger, Keltner, Donchian, VWAP+bands, anchored VWAP. Momentum: RSI, Stoch, StochRSI, MACD, CCI, ROC, Momentum, Williams %R, ADX/DMI, Aroon, TRIX, Ultimate Osc, Awesome Osc. Volume: OBV, MFI, CMF, A/D, Volume MA, relative volume. Volatility: ATR, historical vol, BB width. F&O: OI, OI change, PCR, IV, Greeks, max-pain line, plus the bot's own signals as overlays | 50 indicators per chart, indicators on indicators, templates | L |
| **3 Drawing tools** | Trend line, ray, horizontal/vertical line, rectangle, parallel channel, Fib retracement/extension, auto fib, text/note, arrow, price/date range measure, long/short position tool. Magnet, lock, hide, groups; saved per symbol | unlimited drawings, nested drawing groups | M |
| **4 Layouts** | Grids of 1/2/4/6/8/16 charts. Sync symbol / interval / crosshair / time, linked colour groups, saved layouts, ready templates (stock + CE + PE + NIFTY). Phone: 1–2 charts with a swipe | 16 charts per tab, saved layouts | M |
| **5 Bars from ticks** | Server builds from the tick archive and live WS: second bars (1/5/15/30 s), tick bars (N ticks), range bars, Renko, Kagi, Line break, Point & Figure. Only for days that are in the archive | second intervals, tick intervals, range bars, price-based charts | M |
| **6 Bar Replay** | Day, minute, second and **tick** replay; play/pause/speed/step, jump to date/time. No look-ahead: indicators see only the past. Paper buy/sell inside replay with a P&L summary | Bar Replay (all levels, tick = Ultimate), trading in replay | M |
| **7 Orderflow** | Volume profile (visible range, session, fixed range), TPO, volume footprint, delta. Dhan ticks carry no buy/sell side, so footprint and delta use the tick rule and are labelled **approximate** | volume profile, TPO, footprint | M |
| **8 Alerts** | Price alerts (drag a line), indicator and drawing alerts, a **multi-condition** builder ("A AND B, within N bars"), **watchlist alerts** (one rule over a list), second-based alerts, no expiry, up to 1,000 active. Evaluated on the server on live bars, so alerts work with the page closed. Delivered to the bot inbox + browser notification; any other channel needs the owner's choice | 1,000 price + 1,000 technical, multi-condition, watchlist, second-based alerts | L |
| **9 Options tools** | **Expected move** band (ATM straddle) for today / expiry / results. Options volume profile (OI and volume by strike drawn on the price axis). CE/PE strike overlay. IV/OI panes. **Spread charts** (A−B, A/B, e.g. CE−PE, stock ÷ NIFTY). Saved option strategies with payoff | options volume profile, expected move, spread charts, saved option strategies | M |
| **10 Screener + patterns** | Formula screener over the 218 stocks (Pine-Screener style) running the same engine on the server, chart view + heatmap view. Auto chart patterns (double top/bottom, head & shoulders, triangles, flags) and candlestick patterns, each scored by the bot's own outcome history | Pine Screener, auto chart patterns, candlestick patterns, heatmap | L |
| **11 AI** | Plain Gujarati/English → screener formula and → alert rule (Claude through the existing gateway, with a daily cap). "Explain this chart" Copilot that cites the data it used | AI Screener, AI alert generation, AI Copilot | M |
| **12 Move-over** | Switch the 7 Lightweight Charts pages and the 2 Highcharts pages (charts4, strike-history) to the kit. This removes the Highcharts licence risk. Old pages are archived, not deleted | — | M |

Size: S ≈ 1 session, M ≈ 2–3 sessions, L ≈ 4–6 sessions (sessions of focused work, each ending with tests + a restart only if the server changes).

## Ultimate features not in the plan, and why
- 200 parallel connections, unlimited data subscriptions, professional data: we have one Dhan feed and one user.
- Community contests, social posting, invite-only scripts, crypto/bond/ETF screeners: not relevant to NSE F&O.
- Financials per chart: the event DB already holds results and corporate actions; it can come later as an overlay if wanted.

## Order and why
0 → 1 → 2 first: everything else stands on fast bars and the indicator engine. Then 4 (layouts) and 8 (alerts), the biggest daily value. Then 9 (options tools), 6 (replay), 5 + 7 (tick-based work), 3 (drawings), 10–11, and 12 last.

## Owner decisions needed before or during the work
1. **Alert delivery:** bot inbox + browser notification only, or another channel too (Telegram was removed — A16)?
2. **Tick archive retention:** keep ticks longer for second/tick charts and tick replay? About 770 MB/day; C: has ~316 GB free, so about 1 year fits.
3. **Footprint / delta:** OK to show them as approximate, since Dhan ticks carry no buy/sell side?
4. **AI phase:** daily cap on Claude calls for AI screener / alerts / Copilot.
5. **Old chart pages:** replace them in phase 12, or keep both side by side?

## Owner decisions (29-11-2026)
1. Alerts: bot inbox + browser notification.
2. Tick archive: keep about one expiry cycle (30 days); older days are deleted automatically. This will be done in phase 5. Today `tools/data-retention.ps1` keeps 20 day-folders on C: and MOVES older ones to `E:\Expiry-Friday-5x-archive\ticks`. The E: copies will be deleted only after one more confirmation with their size.
3. Footprint/delta shown as "approximate": OK.
4. AI: Claude sets the daily cap from measured use. A table of AI APIs with what each one is like (mapping) is part of phase 11.
5. Old chart pages: replace them with the kit (phase 12).

## Phase 0 — DONE (29-11-2026)
- `public/vendor/lightweight-charts-5.3.0.js`: official npm package; shasum f4a90dca971cf0727f9bbaceb1e5090cb3b5b4c9 matches the registry. Apache 2.0, LICENSE kept next to it.
- `chart-kit/store.js`: finished days of 1-minute bars are fetched from Dhan once and then kept on disk in `data/chart-kit/1m/` (gitignored). Today's bars are kept for 15 s; a request already in flight is shared; non-trading days are never asked. Bars are aggregated from 09:15 IST to 1/2/3/5/10/15/25/30/45/60/75/125 min and sent as compact arrays.
- `chart-kit/live.js`: WS `/ws/chart-kit` sends the forming 1-minute bar, built from the bot's existing Dhan WebSocket ticks. It never subscribes new ids. Volume comes from the difference in cumulative volume; a late tick never repaints.
- `chart-kit/mount.js`: `GET /api/bars` (gzip, paging with `to`), `GET /api/chart-kit/status`, and a pre-market prewarm (08:40–09:00 IST on trading days, 25 days, indices + F&O stocks).
- `public/js/chart-kit/core.js` + `/pro-chart.html` (rail: Charts → Pro Chart): candles + volume pane, IST axis, older history on scroll, live WS updates with a 15 s REST fallback, speed meter.
- Measured on 29-11 with data on disk:
  - RELIANCE 5m, 1,451 bars: server 6–16 ms, 19 KB gzip.
  - NIFTY 15m, 3,000 bars: 0.1–0.2 s.
  - First paint: 13 ms.
  - Cold (nothing on disk): about 6 s for 21 days of 1m from Dhan; NIFTY 15m with 120 days took 38 s once. The prewarm avoids this for the default views.
- Parity: the last 200 RELIANCE 5m bars are identical (OHLC and volume) to the existing `/api/chart/candles`.
- `test/chart-kit.test.js`: 39 checks pass (aggregation, disk cache across restart, trading days, today TTL, shared reads, failure not cached, paging, live bar, gzip route, 404/400, WebSocket, prewarm).

## Owner order 29-11 (evening): backtest data + F&O table → Stock + CALL + PUT — DONE
- `chart-kit/local.js`: reads bars the backtests already hold before anything asks Dhan.
  - Stock 1-min comes from `bt-data/stock-paper-1m-20261020/cache` (14-day EQ windows) and from `bt-data/one-side-1m`.
  - Rolling nearest-month ATM±3 CALL/PUT 1-min also comes from the backfill cache.
  - The index is built in the background (a synchronous build took 3.7 s; the async build no longer blocks the server). Files that do not say DATA are ignored.
  - Measured: for HDFCBANK 15m × 2,000 bars, 62 days came from the backtest store and only 19 from Dhan.
- Store order is now: memory → chart-kit disk → backtest store → Dhan (once).
- New routes:
  - `GET /api/bars?symbol=X&rolling=CE|PE&offset=0`: the rolling ATM history. It makes 0 Dhan calls and each bar carries its strike.
  - `GET /api/chart-kit/options?symbol=X`: expiries, strikes, spot, ATM, and what the backtest store holds.
- `/pro-chart.html?layout=3`: one panel with 3 charts (stock + CALL + PUT) sharing one time window.
  - "Contract" mode shows the live contract, with expiry, ◀ strike ▶ and ATM.
  - "ATM ઇતિહાસ" mode shows the rolling ATM history from the backtests.
- `fno-table.html`: clicking a stock opens the 3-chart panel above the table. It sits in a hub frame, so it shows no rail, and the 60 s table refresh does not reload it. "↗ મોટો chart" opens the full page.
- Measured:
  - Warm (data already held): clicking a row in the F&O table → all 3 charts in **306 ms**.
  - A cold option contract: ~2.1 s (the option charts open with ~5 sessions, older on scroll).
  - A cold stock: up to ~6.6 s until the 08:40 prewarm has run.
- `test/chart-kit.test.js`: 47 checks.

## Phase 1: DONE (29-11-2026 evening)

### Timeframes
- 1/2/3/5/10/15/25/30/45/60/75/125 minutes, plus D/W/M.
- D/W/M come from `chart-kit/daily.js`, using end-of-day files already on disk:
  - NSE bhavcopy for stocks from 2001; the NSE index archive for indices, with Yahoo daily before 2014 for NIFTY and SENSEX.
  - Renamed stocks keep their old history. Example: INFOSYSTCH is joined to INFY.
  - Split and bonus gaps are back-adjusted only when the ratio is plain. Every adjustment, and every gap left unadjusted, is shown on the page.
  - Measured: INFY shows 6,192 daily bars from 2001-11 with 5 bonuses adjusted. RELIANCE's 2006 demerger gap is listed, not adjusted.

### Search
- `/api/chart-kit/search` covers indices, every F&O stock with its name, and option contracts typed as "RELIANCE 1380 CE".
- An unlisted strike is reported; the nearest strike is never substituted.
- Picking an option opens the stock + CALL + PUT panel at that strike.

### Chart types and scales
- Chart types: candles, hollow candles, Heikin Ashi, OHLC bars, line, step, area, baseline.
- Scale: normal, log or %.

### Other tools
- **Legend:** OHLC, % change and volume for the bar under the crosshair.
- **Compare:** up to 4 symbols, in % mode.
- **Day separators:** a series primitive that marks the start of each day.
- **Export:** CSV and PNG.
- **Saved settings:** chart type, scale and separators are remembered.

### Cache and tests
- **Daily cache:** warmed for all 220 symbols; a cold D chart now loads in about 0.13 s. The morning prewarm also extends the daily cache.
- **Fixed during testing:** switching the chart type used to slide the volume pane under the price (pane 0 was removed first). The new series is now added before the old one is removed.
- **Tests:**
  - `test/chart-kit-phase1.test.js`: 16 checks.
  - `test/chart-kit.test.js`: 47 checks.
  - Headless check: 0 errors.

## Phase 2: DONE (29-11-2026 night)

### Indicator engine
- `public/js/chart-kit/indicators.js` holds **60 indicators**. The same file runs in a Web Worker, falls back to the page, and runs in node for tests.

| Group | Count | Indicators |
|---|---|---|
| Trend | 20 | SMA, EMA, WMA, Hull, VWMA, DEMA, TEMA, RMA, ALMA, KAMA, EMA 9/21 (bot), SuperTrend 10/2 (bot), Parabolic SAR, Ichimoku, Bollinger, Keltner, Donchian, Envelopes, Linear regression, Pivot points |
| Momentum | 18 | RSI, Stochastic, Stoch RSI, MACD, CCI, ROC, Momentum, Williams %R, ADX/DMI (bot), Aroon, TRIX, Ultimate, Awesome, CMO, DPO, TSI, PPO, Coppock |
| Volume | 12 | VWAP ±σ (bot), Anchored VWAP, OBV, MFI, CMF, A/D, Volume+MA, Relative volume (bot), Force, Ease of Movement, PVT, Volume oscillator |
| Volatility | 8 | ATR, HV, BB width, %B, StdDev, Choppiness (bot), Chaikin volatility, ATR % |
| F&O | 2 | OI and OI change, from option/rolling bars. Stock bars say "no open interest" and draw no fake zero line |

- **Parity with the bot:** `test/chart-kit-indicators.test.js` (22 checks) proves these equal `ema-scanner/indicators.js` on the same bars: EMA (SMA seed), RSI, ATR, ADX/DMI, SuperTrend 10/2 and session VWAP ±σ. The chart shows the bot's own numbers.

### On the chart
- Overlays draw on the price; oscillators draw in their own pane, with level lines.
- **Indicator-on-indicator:** the "Source" setting can be any earlier indicator's output (for example EMA 5 of RSI 14), and it draws in its source's pane.
- **Settings:** each indicator has a ⚙ form. Values are clamped to their range.
- **Templates:** 6 built in (Bot EMA/ST/VWAP, Momentum, Trend, Volatility, Volume, Options) plus user templates.
- The active set is remembered. In the stock + CALL + PUT layout the same set applies to all three charts.

### Measured (29-11)
- 5 indicators on 1,451 bars compute in 7 ms.
- All 60 were added in a headless run: 0 page errors. The only flags were the 2 OI indicators on stock bars, which is correct.

### Fixed during testing
- Indicator-on-indicator now draws in the source pane. It had been squashing the price pane.
- Pane bookkeeping now changes only when a pane is really removed.

## Phase 3 — DONE (29-11-2026 night)

### Tools
`public/js/chart-kit/drawings.js` is a primitive on the main series. It is re-attached when the chart type changes.

**13 tools:**
- Trend line, Ray
- Horizontal line, Vertical line
- Rectangle, Parallel channel
- Fib retracement, Fib extension, Auto Fib
- Arrow, Text note
- Price/date range measure (Δ, %, bars)
- Long and Short position (entry / target / stop, %, R:R)

**Controls:**
- Magnet snaps a point to O/H/L/C within 12 px.
- Lock, Hide, Delete (button or Delete key), Clear.
- Esc cancels a drawing in progress.

### Storage and layout
- Points are stored as (bar time, price) in localStorage per symbol. In the stock + CALL + PUT layout each chart keeps its own set, keyed by contract.
- Tools act on the active chart.

### Bug found and fixed during testing
- **Problem:** the chart swallowed a 2nd click that came within ~0.4 s, so a quickly drawn trend line lost its 2nd point.
- **Fix:** clicks are now read from DOM pointer events. A press that moves more than 5 px is treated as a pan, not a click.

### Tests
- `test/chart-kit-drawings.test.js`: 15 checks on a fake chart.
- Headless run: all 13 tools drawn with fast clicks, persisted, reloaded and deleted, with 0 errors.

### Not built
- Nested drawing groups.
- Dragging a drawing's points to edit it. For now, delete it and redraw.

## Phase 4 — DONE 29-11 (commit 52f2b652a)
1 / 2 / 4 / 6 / 8 / 16 chart grids, Stock + CALL + PUT, Stock + CALL + PUT + NIFTY; per-cell symbol (Enter), time and crosshair sync (checkboxes).

## Phase 5 — DONE 29-11: bars that are not clock minutes
**Where the data comes from:** the bot's own tick archive `data/ticks/<day>/<SEG>-<HH>.jsonl.gz` (Dhan feed packets it already records). No Dhan call.
- One instrument's ticks are cut out of a day once (fast `"id":N,` pre-test) → cache `data/chart-kit/ticks/<day>/<SEG>_<ID>.json.gz`. A stock day: ~1 s first time, ~5 ms after. An option day (NSE_FNO, ~530 MB/day) is slower the first time (~15 s).
- Packets with a broken exchange time (outside that IST day) are dropped. Weekend folders with stray packets are skipped (trading days only).

| tf | what | built from |
|---|---|---|
| 1S 5S 15S 30S | N-second bars | ticks (1 day default, `days` up to 5; options 2) |
| T100 T500 T1000 | N-tick bars | ticks |
| R0.1 … | range bars, % of first price | ticks, else 1-minute closes |
| RENKO0.1 … | renko, fixed box % of first price | ticks, else 1-minute closes |
| LB3 | 3-line break | 1-minute closes |
| KAGI0.5 / KAGI1 | kagi (line) | ticks, else 1-minute closes |
| PNF0.5X3 | point & figure (X = up candle, O = down candle) | ticks, else 1-minute closes |

- `/api/bars?symbol=&tf=5S[&days=][&to=]` — the answer lists the source per day (`sources`) and the page shows "N દિવસ (ticks / 1m)".
- Seconds / tick bars page back by whole held days. Price-built bars are ONE series of `days` (no paging: a box stays one size, no Dhan walk).
- Price-built bar times only rise: several bricks in one second are 1 s apart (order, not clock).
- Today: the page re-asks every 15 s (no WS fold for these bars).
- ATM-history (rolling) charts have minute bars only; the page says so.
- **Retention:** `tools/data-retention.ps1` now keeps **30** tick day-folders on C: (was 20). Older ones still MOVE to `E:\Expiry-Friday-5x-archive\ticks` — deleting the E: copies waits for the owner's yes (sizes shown in the report).
- Fixed on the way: a destroyed chart's late fetch could paint on a removed chart ("Object is disposed") — destroy now bumps the load generation.
- Tests: `test/chart-kit-xbars.test.js` 21 checks. Headless: 5S/T100/RENKO/KAGI/P&F/LB3 → 0 page errors, Dhan 0.

## Phase 6 — DONE 29-11: Bar Replay
- **⏮ Replay** button (2nd row). Start by clicking a bar on the chart, or typing a date-time and pressing "ત્યાંથી શરૂ". A date older than the loaded bars loads older pages first (at most 15).
- Step back / Play-Pause / Step forward, speed 1–25 steps per second; Shift+→ / Shift+← step.
- **એકમ:** `1 bar`, or `1 minute (bar અંદર)` — a 15m/1h bar forms minute by minute from 1-minute bars (up to 5,000 minutes after the start). Seconds/ticks replay = choose a 5S / T100 timeframe (phase 5) and replay its bars.
- **No look-ahead:** the chart's data holds only bars up to the replay point, so indicators, the legend, the drawing magnet and Auto Fib see the past only. Live ticks, the 15 s refresh and older-history loading pause; compare lines are hidden during replay.
- **Paper in the page only:** Buy / Sell / Flat at the replay close, one position at a time; summary shows trades, wins, points, % and ₹ only when the contract lot is known (no invented rupees). Nothing goes to the bot or a broker.
- Changing symbol / timeframe / layout ends the replay cleanly.
- Files: `public/js/chart-kit/replay.js` (new), `core.js` (hold flag, repaint, fetchRaw), `pro-chart.html`.
- Tests: `test/chart-kit-replay.test.js` 16 checks; headless: date start, steps, paper trade (+3 pts), play 10/s, 1-minute unit (1,755 frames), click-to-start, tf change → 0 page errors.

## Phase 7 — DONE 29-11: Volume Profile, TPO, Footprint / Delta (approximate)
- **VP** (2nd row): બંધ / દેખાતો ભાગ / છેલ્લું session / Fixed range (2 clicks on the chart). Built in the page from the chart's bars: a bar's volume is spread evenly over its high–low (**અંદાજ**, labelled). POC (gold line) and 70 % value area (darker) shown; the info row prints POC and VA.
- **TPO**: 30-minute letters (A, B, C…) per session for up to the last 5 visible sessions, timeframe ≤ 30 minutes; POC row gold, value area bright.
- **Footprint**: `GET /api/chart-kit/orderflow?symbol=&tf=5&days=2` from the tick archive (0 Dhan). Each packet's traded volume (cumulative difference) gets a side by the **quote rule** (price ≥ ask BUY, ≤ bid SELL) when the packet carries bid/ask, else the **tick rule**, else UNKNOWN (counted, not guessed). Per bar: rows of `sell × buy` at a readable step (~0.05 % of price) when bars are wide (≥ 60 px), delta under each bar (≥ 30 px), CVD in the info row with "% classed by bid/ask". RELIANCE 26–27 Nov: 92 % of volume classed by bid/ask.
- Tick cut-out cache now keeps bid/ask (file name `.v2.json.gz`; old 4-column cut files are left in place, not reused).
- Fixed-range clicks are read from DOM pointer events (the chart's own click event drops a 2nd click within ~0.4 s).
- Files: `chart-kit/orderflow.js`, `public/js/chart-kit/orderflow.js`, route in `chart-kit/mount.js`, `pro-chart.html`. `window.ProChart` gives read-only handles for headless checks.
- Tests: `test/chart-kit-orderflow.test.js` 13 checks. Headless: VP visible/session/fixed, TPO, footprint → 0 page errors.
- Not built: a separate delta / CVD pane; footprint for "ATM ઇતિહાસ" (no contract key).

## Phase 8 — DONE 29-11: chart alerts (server-evaluated → bot inbox + browser notification)
- **Engine** `chart-kit/alerts.js`, rules in `data/chart-kit/alerts.json` (atomic writes). Up to **1,000** alerts, **no expiry**. Delete is soft (kept in the file's `deleted` list).
- **Conditions** (AND, up to 5): ભાવ (live), આંકડો, % ફેરફાર (vs prev close), દિવસ high / low, Close (bar), Indicator (any of the 60, same code as the chart), a drawn trend / ray line (its price at that moment). Operators: ઉપર ક્રોસ, નીચે ક્રોસ, ક્રોસ, ઉપર છે, નીચે છે. A "cross" needs the other side seen first (the first look only sets the side).
- **Kinds:** quick price alert (`🔔+ ભાવ`, one click on the chart; the line shows dashed gold and can be **dragged** to a new level) · indicator alerts · drawing alerts (select a trend / ray / H-line → "પસંદ કરેલી line પરથી") · multi-condition builder · **watchlist** alerts (many stocks, price / % / high-low only; "એક વાર" = once per stock per day) · second-level: price conditions run on every live tick.
- **Cost / caps:** price conditions use the bot's one Dhan feed (0 extra calls). An instrument with no tick for 2 min is polled every 60 s (≤ 20 instruments). Bar / indicator conditions run once per closed bar from the chart-kit store (≤ 25 instruments). Only NSE trading days 09:15–15:30 IST. Over a cap → the alert's status says so.
- **Delivery:** bot inbox (`alerts.send`, kind `chart-alert`, INFO_ONLY) → the 🔔 drawer on every page; `notify.js` raises a browser notification for `chart-alert` like `impact-chain`. Pro Chart itself checks every 15 s and shows a toast + notification at once.
- **Routes:** `GET /api/chart-alerts`, `POST /api/chart-alerts`, `POST /api/chart-alerts/:id`, `POST /api/chart-alerts/:id/delete` — mounted after route-guard, so the POSTs are gated (loopback / token) like every mutating route.
- Tests: `test/chart-kit-alerts.test.js` 22 checks. Headless: quick price alert, EMA builder, watchlist, line drag (1395.45 → 1387.2 saved), toggle, delete → 0 page errors.
- **Monday first live check:** a real price alert firing during market hours (built and tested offline on a Sunday).

## Phase 9 — DONE 29-11: options tools
- **Chain:** stocks → new `GET /api/chart-kit/chain?symbol=&expiry=` (Dhan option chain through the shared chain lane, 1 call / 3 s for the whole process, 60 s cache); indices → the bot's own `/api/option-chain-full`. Info row: expiry, spot, ATM straddle, expected move %, max pain, PCR, lot.
- **Expected move:** band spot ± ATM straddle (CE + PE at the strike nearest spot) to that expiry. RELIANCE 29-12: straddle 78.30 = ±5.66 %.
- **OI profile on the price axis:** OI / OI change / volume per strike (CE red, PE green) + max-pain mark.
- **CE / PE overlay:** ATM call and put prices as two lines on the left axis of the stock chart.
- **IV:** on the option charts of the Stock + CALL + PUT layout, a model IV line (Black-Scholes, r 6.5 %, spot = the stock chart's close at the same bar time) on the left axis. Labelled model, not the exchange's IV.
- **Spread charts:** type `HDFCBANK/ICICIBANK` (ratio) or `NIFTY - BANKNIFTY` (difference; the minus needs spaces so BAJAJ-AUTO stays one symbol). Built on matching bar times from opens and closes (a spread's true high/low is not knowable from two candles).
- **📐 Strategy:** legs (Buy/Sell, CE/PE/FUT, strike from the chain, lots, premium + IV filled from the chain, editable), templates (long straddle, short strangle, bull call, bear put, iron condor), payoff at expiry + today's model curve, max profit / loss (unlimited shown as such), breakevens, net credit/debit in ₹ × lot, saved in the browser (`pc.strats`, up to 100). A sketch only — no order.
- Tests: `test/chart-kit-options.test.js` 15 checks (straddle, max pain, PCR, BSM + IV round trip, parity, payoffs, spread parser). Headless: EM + OI + overlay on RELIANCE, iron condor (+₹7,450 / −₹2,550, BE 1345.1 / 1414.9), ratio + difference spreads, IV on CE/PE → 0 page errors.

## Phase 10 — DONE 30-11 (00:10 IST): formula screener + patterns
- **🔎 Screener** over the F&O universe (218) on Day / Week bars: end-of-day files (0 Dhan) + today's bar from the live feed **only on an NSE trading day after 09:15** (a weekend feed still holds Friday's quote — found and blocked).
  - `GET /api/chart-kit/screen?f=&sort=&tf=D|W`. Formula language `public/js/chart-kit/formula.js` — a small parser, **no eval**: fields, chg, gap, `x[k]`, + − * /, comparisons, and/or/not, `sma ema rsi atr highest lowest avg roc stdev supertrend crossup crossdown abs max min`, and candle-pattern names. EMA/RSI match the chart's indicator engine exactly (tested). Errors say where in Gujarati.
  - Views: table (click → opens the stock), heatmap (all 218 by % change, matches outlined), "16 chart માં" (top 16 matches into the 16-chart grid). 8 presets; own screens saved in the browser (`pc.screens`).
  - Speed: history is warmed in the background 2 min after start and once a day after 08:45 (cold inside the bot ≈ 2 min; warm ≈ 15–25 ms per screen).
- **Candles** checkbox: 13 candle patterns marked on bars (▲ bull / ▼ bear / ◆ doji). **Patterns** checkbox: zig-zag (3 %) chart patterns — double top/bottom, head & shoulders (+ inverse), ascending / descending / symmetrical triangle — lines through the pivots, neckline dashed, ✓ when the neckline broke. A shape, not a forecast: nothing here is backtested.
- Tests: `test/chart-kit-screener.test.js` 23 checks. Headless: RELIANCE D patterns (Double bottom ✓), screener 69/218 in 15 ms, engulfing preset 6, bad formula message, heatmap 218 tiles, 16-chart grid → 0 page errors.

## Phase 11 — DONE 30-11: Chart AI (rule maker, explain, API table)
- **🤖 AI** panel, 3 tabs:
  1. **શબ્દો → rule:** Gujarati / English → a screener formula or an alert rule. The model's answer is used only if the screener's own parser / the alert engine's own validator accept it; one retry carries the validator's error; then a plain refusal. "▶ Screener માં ચલાવો" / "💾 આ alert બનાવો".
  2. **Chart સમજાવો:** the active chart's last 80 bars, the indicators on it (last values), patterns found and the option context go to Claude as data; the answer comes in the owner's format (score 1–10 table, + / − / ±, CALL / PUT / WAIT, if-then flow with trigger / confirmation / invalidation / no-chase, `ડેટા મળ્યો નથી`, આગળનું પગલું). INFO_ONLY.
  3. **API table:** phrase → formula / alert examples (all compile) and chart feature → new API → similar older bot APIs → data source.
- **Daily cap (set by Claude, as the owner asked):** `CHART_AI_DAILY_CAP` = **60 calls per IST day** for chart AI, counted in `data/chart-kit/ai-usage.json`, on top of the bot-wide api-spend guard in `claude-ai.js`. Reason: the gateway allows 60 requests/minute in a 5-hour window; 60/day for charts leaves almost all of it to the bot's other AI jobs. Over the cap → no call.
- Routes: `GET /api/chart-kit/ai/map`, `POST /api/chart-kit/ai/rule`, `POST /api/chart-kit/ai/explain` (POSTs behind route-guard).
- **Live result 30-11 00:20:** the Anthropic gateway key **expired on 21-11-2026** — the gateway answers "Your API key expired…" as normal text. That is now detected as a key problem (no retry, clear Gujarati message). **The owner must renew the key in `.env` himself**; the AI features then work with no code change. Real answers could not be checked tonight.
- Tests: `test/chart-kit-ai.test.js` 15 checks with a fake model (validator gate, retry, refusal, key-expired text, cap, explain format, maps).

## Phase 12 — DONE 30-11 (what moved, what did not)
- **Highcharts is gone from every live page.** `strike-history.html` (the only page still running Highcharts) now draws its live premium candles + EMA 9/21 with Lightweight Charts v5.3 (Apache 2.0, the Pro Chart engine): same `/api/strike-chart` data, IST axis, 5 s refresh. The old page is **archived, not deleted**: `public/archive/charts-20261130/strike-history.highcharts.html`. `charts4.html` was already retired (its Highcharts script is `type="text/plain"`, never fetched). `public/vendor/highstock.js` is now unused and left in place (no delete).
- **chart-any.html** (Any Chart) gets a **📈 Pro Chart** button that opens the same symbol / timeframe (CALL/PUT → the Stock + CALL + PUT layout). Rail: Pro Chart subtitle "Indicators · replay · alerts · screener".
- **Not rewritten (on purpose):** the small embedded charts inside `stock.html`, `option-chains.html`, `iv-oi-ema.html`, `dhan-live-options.html`, `index-diagram.html` and `chart-any.html` itself still use the older Lightweight Charts v4.2.3 (`public/js/lightweight-charts.js`, Apache 2.0 — no licence risk). Moving them means rewriting each page's own chart code (several are other sessions' pages, with tests that click them); they keep working as they are. `chart.html` / `charts4.html` stay retired pages (tests read them).
- Owner-name rule: the Pro Chart alert list now prints full contract names (agContract), and the alert inbox title carries symbol + expiry + type + strike.

### Phase 11 update — 30-11 00:50: chart AI now runs on Gemini (owner's Google key)
- Owner: "ગૂગલની API કી આપી દીધી છે, એની પાસે કામ કરાવો". The key is read from the bot's encrypted key store (`ai-keys.js`, default provider gemini; env `GEMINI_API_KEY` fallback) inside the server only — never printed or sent to the page. Claude stays the fallback when Gemini is not the default (`CHART_AI_PROVIDER` can force either).
- **Model measured with this key (00:40 IST):** `gemini-3.8-flash` and `gemini-flash-latest` hung > 45 s even on "Say OK"; `gemini-2.5-flash` = 404 (retired for new keys); `gemini-3.5-flash-lite` ≈ 1 s, `gemini-flash-lite-latest` ≈ 0.6 s. Chart AI uses `gemini-3.5-flash-lite`, falls back to `gemini-flash-lite-latest` (`CHART_AI_GEMINI_MODEL` to change). Rule answers ask for JSON (`responseMimeType`).
- **Real results:** "EMA 20 ઉપર બંધ અને volume બમણું" → `close > ema(close, 20) and volume > 2 * avg(volume, 20)`; "RSI 30 નીચે અને hammer" → `rsi(close, 14) < 30 and hammer`; "RELIANCE 1400 ઉપર જાય ત્યારે કહેજો" → price crosses above 1400 alert; "15 મિનિટમાં RSI 60 ઉપર ક્રોસ" → RSI(14) crosses above 60 (15m). "આ chart સમજાવો" answers in Gujarati in the owner's format (prompt tightened after the first answer came mostly in English).
- Note for the AI-agent owner: `ai-agent.js` defaults to `gemini-3.8-flash`, which hung tonight with this key.

### Tick retention — owner 30-11: "એક્સપાયરી ટુ એક્સપાયરી ડેટા ડિલીટ કરવાનો રાખો, અત્યારે ડિલીટ ના કરો"
- Rule is now **expiry to expiry** (replaces "30 days"): `tools/expiry-cycle.js` finds the NSE monthly expiry (last Tuesday, earlier trading day on a holiday: Nov 2026 → 23-11). C: keeps every day after the expiry before the last one (last full cycle + running cycle); older day-folders move to E:.
- Deleting E: copies of expired cycles needs `tools/data-retention.ps1 -Apply -DeleteExpiredTicks` — **OFF**; nothing was deleted. Dry run 30-11: cutoff 27-10 → E: 26-10 and 27-10 (0.52 GB) would be the first to go when the owner switches it on. No scheduled task runs the retention script on this PC.


## Phase 13 — 30-11: TradingView Pine Script on Pro Chart (owner: "પાઇન સ્ક્રિપ્ટ પેસ્ટ કરી શકવા જોઈએ")
- **📜 Pine** button: paste a v5 / v6 script → "▶ chart પર ઉમેરો". Our own engine (no TradingView or AGPL code): `pine-parse.js` (Pine layout rules), `pine-run.js` (bar-by-bar runtime), `pine-view.js` (drawing). Static files: no server change, no restart.
- **Language:** indicator / strategy, var / varip, typed declarations, `:=` / `+=` …, x[n] history, if / switch / for / for-in / while (also as values), user functions (each call site keeps its own history), tuples, ternary, na / nz / fixnan, strings, colours, arrays.
- **Library:** input.* (auto settings form), ta.* (sma ema rma wma vwma hma alma swma rsi atr tr stdev variance dev highest lowest highestbars lowestbars crossover crossunder cross change mom roc barssince valuewhen cum supertrend dmi macd bb bbw kc vwap obv pivothigh pivotlow linreg cci mfi stoch wpr percentrank median rising falling correlation cmo tsi sar), math.*, str.*, color.*, time / timestamp / session filters, syminfo / timeframe / barstate.
- **request.security:** higher time frame of the same symbol (script re-runs on the bigger bars; value appears only when that bar is complete = no repaint; lookahead_on supported) and other symbols (fetched once). Lower time frames refused with a message.
- **Output:** plot (all styles, per-bar colours, offset), plotshape / plotchar / plotarrow, hline, fill, bgcolor, barcolor, label / line / box, table, alertcondition / alert (recorded).
- **Strategy tester:** entry / order / exit (stop, limit, profit, loss) / close / close_all / cancel, pyramiding, fixed / cash / % equity, commission; market orders at next open, stops / limits on TradingView's intrabar path. Report + trade markers. Paper only.
- **Not yet:** library import, user-defined types / methods / enums, lower-TF security, request.financial, bar magnifier, Pine alerts to the bot inbox — each refused with its line number.
- **Owner's 6 .pine files:** all parse and run. Notes: `liquidity-sweep-reversal-pro-max.pine` uses `dayofyear()` and `ema_9_21_trade_hunter.pine` has a `/* … */` block — TradingView itself rejects both; the bot runs them and says so.
- Tests: `test/chart-kit-pine.test.js` 50 checks incl. parity of ta.ema / sma / rsi / atr / macd / bb / wma / hma / cci / supertrend with the chart engine.
