# Stock Paper: one-direction movement detection

## 20 October: owner-requested match alerts

The owner clarified “SuperTrend સાથે EMAનો signal match થાય ત્યારે alert”. The observer above/below is now connected to `stock-paper-alerts.js`: every 15 seconds during the eligible session, it checks the current F&O universe plus enabled indices using held FINAL data. It yields between symbols, never creates a scanner/subscription or fetches bars. A successful observation is evaluated once per current candle; unavailable inputs can recover on a subsequent poll. All five existing confirmation/no-chase checks still apply; neither a fresh EMA crossover nor both indicators flipping on the identical candle is required.

Only nested `supertrendEma.status === SIGNAL` sends; legacy one-side WAIT does not suppress it. ALIGNED/WAIT, missing/old/future timestamps, incorrect identity, or incomplete confirmation do not send. Exact current candle identity is checked again before delivery. Index titles describe direction only. Every alert is INFO_ONLY, includes the closed-candle time, evidence score and underlying cancel level, and states that option premium/IV require separate checks.

Delivery uses the existing bot inbox (`kind: stock-paper-supertrend-ema`), also visible in Notifications → System / F&O Monitor inbox. Stock Paper now has “SuperTrend + EMA — નવા match Alerts” with the latest 25 matching inbox rows and a toast for newly received alerts while the page is open. First load does not replay old toasts. This does not add sound or OS notification permissions. The server runs independently of an open page. Saved rows are historical notices, never current entry instructions; current directional validity remains in the movement panel.

`GET /api/stock-paper/movement/alerts` returns read-only status/coverage/history. GETs never scan or send. The mount starts/stops the worker with the paper engine. One in-flight scan and one timer are allowed. A daily per-symbol last-event ledger at `data/stock-paper-supertrend-alerts.json` (`STOCK_PAPER_ALERTS_FILE` override) plus inbox reconciliation prevents repeat delivery after restart, including recovery between delivery and ledger write. Delivery failure does not consume an event; malformed persistence fails closed. No historical backfill alerts are generated. Coverage is limited to held valid data, and this is not a promise that every universe symbol has live candles.

The older “no timer / notification pipeline” statements below describe the original 19-October observer; this section supersedes them for the separate alert worker. The observer and all order/risk settings remain unchanged.

## 19 October: SuperTrend (10, 2) + EMA 9/21

Owner screenshot fixes ATR length 10 and factor 2. `supertrendEma` is an additional INFO_ONLY observer in the existing GET movement response, shown beneath the one-side panel. Existing one-side rules and global SuperTrend(10,3) strategy settings are unchanged. Reuses the audited Wilder-ATR/hl2 ratcheted SuperTrend implementation in `ema-scanner/indicators.js` and configured EMA seed.

All existing universe, index-enable, calendar/session, stock eligibility/ban, 3-minute FINAL provenance, contiguous full-bar history, stock volume, >=200 warm bars, seven session candles and five-second close grace gates apply before the additional observer is calculated. Failed data gates return `supertrendEma:null`. It uses no additional feed/request, timer or order path.

Five checks, each worth two evidence points (minimum displayed score 1, maximum 10): (1) close above/below SuperTrend in its UP/DOWN direction; (2) EMA9 above/below EMA21; (3) close beyond EMA9 in that direction; (4) both EMAs slope in that direction over three bars; (5) distance from EMA9 <=2 ATR(10) and absolute change from current session open <=4%. Score is rule agreement, never measured probability or a profitability result.

All five true = aligned. `SIGNAL` occurs only when the preceding completed candle in the same session was not aligned in that direction. `signalId` is stable per symbol/candle/direction. Re-reading it is not a new event. Persistent alignment is `ALIGNED`, with studySide WAIT; failure is WAIT. On a fresh stock signal the study side is CALL/PUT; index labels remain price observations only. No order, notification pipeline or automatic entry is connected. A break then recovery of full alignment can produce a new signal; no fresh EMA cross is required.

The displayed cancel level is max(SuperTrend, EMA9) for bullish and min for bearish; a completed close at/across it cancels the directional price confirmation. EMA order/slope reversal also removes alignment. Levels trail with each completed observation; this is not an executable option stop. Premium, IV and depth still need separate checks. Client clears active signals after 75 seconds without a fresh response, after close, for invalid/missing timestamps, and on symbol changes. UI includes compact score/side/level cells and Gujarati bullish/bearish/WAIT flow cards. Old servers explicitly show update/data pending.

Owner requests: 16 October 2026, “one side moevment detaction use karo”, then “INDEX PAN ADD KARO”. This adds a selected-stock/index, three-minute observation panel to Stock Paper. It uses current NSE F&O stocks and enabled NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY and SENSEX indices. No OpenAI key, broker data request, new subscription, background strategy or order is needed for detection. Index observation does not broaden the stock paper-order or news-report universe.

## What it measures

`one-side-v1` is a disclosed rule hypothesis, not a validated trading strategy or probability score. It describes movement already visible in completed underlying-stock candles. It does not measure stock-option profitability and does not claim to catch the start of a move retrospectively. CALL/PUT means the side to study; choosing a contract and submitting a paper order remain manual.

`one-side-index-v1` is a separate, unmeasured price-only variant. An index has no directly traded underlying volume here: VWAP and relative volume are explicitly null/not applicable, including when a vendor sends zero or a nonzero volume field. All price, session, finality, warm-up, structure, pullback and no-chase checks remain. The stock-only universe/eligibility/ban check is replaced by membership in the supported five indices intersected with the mounted scanner configuration (`live.enabled` and `live.indices`). No index-option entry or profitability claim is made.

The detector reads the already mounted scanner through its `peek().finalAt()` interface. This uses the existing FINAL WebSocket candles with the official REST fallback; it never mounts another scanner or downloads history. The latest expected three-minute slot is anchored to 09:15 IST with five seconds of close grace. There is no fallback to a previous session or an older candle when the expected candle is missing.

The source must have valid prices, enough indicator warm-up, complete three-minute bars, no quote-sampled minutes or gaps, and continuous current-session coverage from the open. Calendar coverage is checked for both kinds. Stocks additionally require measured volume for session VWAP, today's F&O eligibility and ban status. Missing volume is not zero. Unknown, stale, incomplete, closed-market or banned data produce WAIT with the reason.

The six close-to-close steps cover 18 minutes and require seven completed current-session candles; the earliest observation is 09:36:05 IST when prior-session warm-up is already available. This rule does not detect a move before that window exists. A 30-second same-day universe cache avoids repeated full-master scans; current eligibility and ban status are still checked on every read.

## Initial thresholds

All thresholds are versioned and returned by the endpoint. They have not been fitted to an observed winning trade.

| Check | Rule |
|---|---|
| Timeframe | Completed three-minute stock or index candles |
| Indicator warm-up | At least 200 valid bars, including prior sessions |
| Recent window | Six close-to-close steps, seven same-session candles |
| EMA alignment | EMA 9 above EMA 21 for UP; reverse for DOWN |
| EMA slopes | Both averages move in that direction over three bars |
| VWAP | Stocks: latest three closes stay on that side of session VWAP; indices: not applicable |
| Directional efficiency | Absolute net close movement / sum of absolute close changes ≥ 0.65 |
| Direction consistency | At least five of six close changes agree |
| Structure | At least four of six steps have both higher high/higher low, or the mirrored lower pattern |
| Size | Absolute net movement ≥ 0.5 ATR |
| Pullback | Distance from the window's extreme ≤ 35% of its high-low range |
| Extension guard | WAIT beyond 2 ATR from EMA 9, or beyond 4% from the session open |
| Relative volume | Measured and displayed as context; not a mandatory confirmation |

A new EMA cross is not required: an aligned trend can continue without crossing again. Chop, conflict, excessive extension and missing confirmation remain WAIT. Actual paper execution still requires its separate exact-contract, depth, lot, expiry, risk and session checks.

## Interface and UI

GET `/api/stock-paper/movement?symbol=HDFCBANK` (or `NIFTY`) returns an INFO_ONLY observation with symbol, timeframe, `instrumentKind` STOCK/INDEX, `basis` STOCK_PRICE_VOLUME/INDEX_PRICE_ONLY, `volumeApplicable`, status, direction, study side, evaluation time, last closed candle time, source, metrics, English/Gujarati reasons, missing inputs and thresholds. Invalid, unsupported or disabled symbols are refused. GET `/api/stock-paper/movement/universe` returns `{ok:true,indices:[...]}` for the movement selector only. Both responses are `Cache-Control: no-store`. Neither mutates anything or generates an AI report.

The movement selector defaults to the selected F&O stock and separately offers enabled indices. Selecting an index keeps that selection when the stock order/news symbol changes. It refreshes without changing CE/PE, strike or any order setting. A movement-symbol switch immediately clears the prior result; stale responses and failed refreshes cannot leave an active direction visible. Refresh is limited to visible-page polling and stops when the page leaves. No browser request may fetch upstream history.

## Activation and evidence

Development uses the existing `codex/stock-paper-news` worktree and fixtures. Test results and final deployment status are recorded in `PROGRESS-CODEX.md`. Source changes alone do not establish activation. Market-hours restart restrictions and the maximum-one-restart-per-hour rule remain in force. This implementation does not define, run or approve the separate frozen E5/E6/E7 research tasks.
