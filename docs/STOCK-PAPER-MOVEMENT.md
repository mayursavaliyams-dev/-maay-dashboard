# Stock Paper: one-direction movement detection

Owner request: 16 October 2026, “one side moevment detaction use karo”. This adds a selected-stock, three-minute observation panel to Stock Paper. It uses current NSE F&O stocks only. No OpenAI key, broker data request, new subscription, background strategy or order is needed for detection.

## What it measures

`one-side-v1` is a disclosed rule hypothesis, not a validated trading strategy or probability score. It describes movement already visible in completed underlying-stock candles. It does not measure stock-option profitability and does not claim to catch the start of a move retrospectively. CALL/PUT means the side to study; choosing a contract and submitting a paper order remain manual.

The detector reads the already mounted scanner through its `peek().finalAt()` interface. This uses the existing FINAL WebSocket candles with the official REST fallback; it never mounts another scanner or downloads history. The latest expected three-minute slot is anchored to 09:15 IST with five seconds of close grace. There is no fallback to a previous session or an older candle when the expected candle is missing.

The source must have valid prices, enough indicator warm-up, complete three-minute bars, no quote-sampled minutes or gaps, and continuous current-session coverage from the open for session VWAP. Missing volume is not zero. Calendar coverage, today's F&O eligibility and ban status are checked. Unknown, stale, incomplete, closed-market or banned data produce WAIT with the reason.

The six close-to-close steps cover 18 minutes and require seven completed current-session candles; the earliest observation is 09:36:05 IST when prior-session warm-up is already available. This rule does not detect a move before that window exists. A 30-second same-day universe cache avoids repeated full-master scans; current eligibility and ban status are still checked on every read.

## Initial thresholds

All thresholds are versioned and returned by the endpoint. They have not been fitted to an observed winning trade.

| Check | Rule |
|---|---|
| Timeframe | Completed three-minute stock candles |
| Indicator warm-up | At least 200 valid bars, including prior sessions |
| Recent window | Six close-to-close steps, seven same-session candles |
| EMA alignment | EMA 9 above EMA 21 for UP; reverse for DOWN |
| EMA slopes | Both averages move in that direction over three bars |
| VWAP | Latest three closes stay on that side of session VWAP |
| Directional efficiency | Absolute net close movement / sum of absolute close changes ≥ 0.65 |
| Direction consistency | At least five of six close changes agree |
| Structure | At least four of six steps have both higher high/higher low, or the mirrored lower pattern |
| Size | Absolute net movement ≥ 0.5 ATR |
| Pullback | Distance from the window's extreme ≤ 35% of its high-low range |
| Extension guard | WAIT beyond 2 ATR from EMA 9, or beyond 4% from the session open |
| Relative volume | Measured and displayed as context; not a mandatory confirmation |

A new EMA cross is not required: an aligned trend can continue without crossing again. Chop, conflict, excessive extension and missing confirmation remain WAIT. Actual paper execution still requires its separate exact-contract, depth, lot, expiry, risk and session checks.

## Interface and UI

GET `/api/stock-paper/movement?symbol=HDFCBANK` returns an INFO_ONLY observation with symbol, timeframe, status, direction, study side, evaluation time, last closed candle time, source, metrics, English/Gujarati reasons, missing inputs and thresholds. Invalid or non-stock symbols are refused. The response is `Cache-Control: no-store`. It performs no mutation and does not generate an AI report.

The selected-stock panel refreshes without changing CE/PE, strike or any order setting. A symbol switch immediately clears the prior stock's result; stale responses and failed refreshes cannot leave an active direction visible. Refresh is limited to visible-page polling and stops when the page leaves. No browser request may fetch upstream history.

## Activation and evidence

Development uses the existing `codex/stock-paper-news` worktree and fixtures. Test results and final deployment status are recorded in `PROGRESS-CODEX.md`. Source changes alone do not establish activation. Market-hours restart restrictions and the maximum-one-restart-per-hour rule remain in force. This implementation does not define, run or approve the separate frozen E5/E6/E7 research tasks.
