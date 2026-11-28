# NSE session calendar correction - 8 November 2026

Scope: `market-calendar.js`, `config/market-holidays.json` and offline session tests.
This calendar describes exchange continuous trading. It does **not** extend the
bot's strategy entry, exit, risk or candle-aggregation windows, and it does not
cover BSE. Activation evidence belongs in `PROGRESS-CODEX.md`.

## Verified official evidence

Checked on 8 November 2026 IST. The Muhurat and Budget PDF timing tables were
downloaded from NSE, rendered with Poppler and visually inspected. The current
regular-session rules were also read from the PDFs inside NSE's original ZIPs;
the ZIP URLs below are intentional, since standalone PDF URLs returned errors.

| Purpose | Official source | Applied fact |
|---|---|---|
| Cash annual holidays | [CMTR71775, 12-Dec-2025](https://nsearchives.nseindia.com/content/circulars/CMTR71775.pdf) | 2026 annual holiday set |
| F&O annual holidays | [FAOP71777, 12-Dec-2025](https://nsearchives.nseindia.com/content/circulars/FAOP71777.pdf) | Separately checked F&O holiday set |
| Election amendment, cash | [CMTR72260, 12-Jan-2026](https://nsearchives.nseindia.com/content/circulars/CMTR72260.pdf) | 15-Jan-2026 trading holiday |
| Election amendment, F&O | [FAOP72262, 12-Jan-2026](https://nsearchives.nseindia.com/content/circulars/FAOP72262.pdf) | Separately checked F&O amendment |
| Budget Sunday, cash | [CMTR72349, 16-Jan-2026](https://nsearchives.nseindia.com/content/circulars/CMTR72349.pdf) | 1-Feb-2026 normal session 09:15-15:30 IST |
| Budget Sunday, F&O | [FAOP72352, 16-Jan-2026](https://nsearchives.nseindia.com/content/circulars/FAOP72352.pdf) | 1-Feb-2026 normal session 09:15-15:30 IST |
| Cash CAS rules | [CMTR74466 ZIP, 29-May-2026](https://nsearchives.nseindia.com/content/circulars/CMTR74466.zip) | From 3-Aug-2026 CAS securities end continuous trading at 15:15; later CAS phases are separate |
| F&O regular hours | [FAOP74467 ZIP, 29-May-2026](https://nsearchives.nseindia.com/content/circulars/FAOP74467.zip) | From 3-Aug-2026 continuous session 09:15-15:40 |
| F&O implementation confirmation | [FAOP75472, 30-Jul-2026](https://nsearchives.nseindia.com/content/circulars/FAOP75472.pdf) | Changes live from 3-Aug; its mock-session times are not used as live hours |
| Muhurat cash | [CMTR76941, 19-Oct-2026](https://nsearchives.nseindia.com/content/circulars/CMTR76941.pdf) | 8-Nov opens 14:20; CAS continuous close 15:15; non-CAS continuous close 15:30 |
| Muhurat F&O | [FAOP76940, 19-Oct-2026](https://nsearchives.nseindia.com/content/circulars/FAOP76940.pdf) | 8-Nov continuous session 14:20-15:40; preopen begins 14:05 |

The 2026 annual coverage flag means a complete annual holiday list was checked;
it does not guarantee that the exchange cannot publish further amendments. The
single retained 2027 holiday is partial information and does not mark 2027 covered.
Legacy date helpers preserve their prior weekday/holiday behavior, including
their weekday fallback outside covered years. Strict intraday decisions must use
`sessionAt`, which rejects uncovered years. No claim of complete historical
exchange-calendar coverage is made.

## Shared resolver contract

```js
const cal = require('./market-calendar');
const derivatives = cal.sessionAt(now, {segment: 'NSE_FNO'});
const stock = cal.sessionAt(now, {segment: 'NSE_CASH', cashClass: 'UNKNOWN'});
```

`sessionAt` returns `status`, `open`, `inMarketHours`, `tradingDay`, `phase`,
`calendarKnown`, `timingsKnown`, `yearCovered`, `special`, `weekend`, `holiday`,
`source`, IST time fields, opening/closing minutes and ISO timestamps.

- Open boundary is inclusive and close boundary is exclusive. `inMarketHours`
  refers only to continuous trading, never preopen, CAS or postclose.
- Missing/invalid/unverified special hours return `MARKET_SESSION_UNKNOWN` and
  `inMarketHours:false`; the announced day can still be a trading date.
- Cash classification must come from an appropriate current source. This module
  does not infer CAS membership from a ticker or automatically treat all stocks
  as non-CAS. Between 15:15 and 15:30, unknown class returns `CASH_CLASS_REQUIRED`.
  `closeMin:915` is conservative and `closeTimeExact:false`; both class-specific
  close minutes are included. Before the earliest close the current open state
  is known; after the latest close continuous trading is known closed.
- `BSE_FNO` and other unverified segments return `SEGMENT_CALENDAR_UNVERIFIED`.
- Calendar source selection is date-versioned. Pre-3-Aug-2026 F&O retains its
  historical 15:30 close; today's later close is not applied retrospectively.
- Known Sunday sessions participate in the explicitly named
  `isExchangeTradingDay`, `nextExchangeTradingDay` and `prevExchangeTradingDay`.
  These return `null` when the requested date/next boundary lacks calendar
  coverage. Legacy `isTradingDay`, `nextTradingDay` and `prevTradingDay` retain
  ordinary weekday/holiday semantics so unported scanners are not enabled.
- `create(fixtureConfig)` permits offline deterministic tests without touching
  the live config or making network requests.
- `/api/market-calendar` adds the full `session` object and explicit `coverage`.
  `today.tradingDay` remains the legacy conservative flag;
  `today.exchangeTradingDay` and `today.session.tradingDay` describe the exchange.
  Existing date/holiday/year fields remain available. Optional GET `segment` and
  `cashClass` parameters choose the view without modifying configuration.
- The concurrent 01:33 first-cycle `exchangeSessionAt` API and
  `today.exchangeSession` are preserved. Its `open`/`close` remain `HH:MM` strings,
  and `circular`, `hoursVerified`, `hoursBasis`, `strategySupported` and
  `strategyNote` remain present. The wrapper derives from this resolver instead
  of a second schedule. Its original unverified regular15:30 assumption is
  replaced by separately verified exchange15:40 hours from3-Aug; strategy15:30
  cutoff is tested separately and is not extended.

## Integration boundary

The main bot should display the exchange session and its strategy session
separately. Existing strategy rules must not start on a nonstandard special
session merely because `sessionAt().tradingDay` is true. Existing 09:15 candle anchors,
entry cutoffs and square-off rules require separate support and validation.
Until supported, those scanners/paper entries should return an explicit WAIT.
Likewise an exchange F&O close of 15:40 does not itself extend a bot's 15:30 cutoff.

Other legacy modules (including buzz-lane, move-watch, iv-oi-ema and news-diagram)
still use their own weekday/time gates and retain the conservative date helper. This scoped
calendar change does not claim that every collector, backtest and engine has
already migrated to the new resolver. Root integration/coverage reports identify
the callers actually migrated.

## Verification

- `node test/market-calendar-sessions.test.js`: 48 assertions PASS.
- `node test/market-calendar.test.js`: 10 assertions PASS at time of this change.
- `node test/first-cycle-regression.test.js`: 61 assertions PASS, including
  preserved legacy weekday gates, exchange-wrapper compatibility and explicit
  strategy15:30/special-session boundaries; the board tests remain intact.
- `node --check market-calendar.js`: PASS.
- Scoped `git diff --check`: PASS.

Tests cover ordinary weekends/holidays, both Sunday sessions, segment differences,
opening/closing boundaries, CAS ambiguity, date-versioned regular hours, partial
2027 coverage, missing sources/timings, malformed config and invalid timestamps.
They do not start the server, call a broker, place orders or modify live data.

## Concurrent collection changes reconciled

A separate main-checkout change at 01:57:56 IST added special-session collection
to `ema-scanner/session.js`, `candles.js`, `ws-bars.js` and `index.js`, with a new
integration test. Those exact six source/test inputs were SHA-256 recorded and
snapshotted before copying into this worktree. Manifest:
`tmp/calendar-merge-20261108/main-snapshot-manifest.json`. Previous worktree
index/test copies are preserved beside it. Main was not edited during this merge.

The merge preserves actual14:20 candle anchoring, incomplete-tail rejection,
Sunday REST/WS collection, option-minute storage and reconciliation. Collection
is separate from strategy permission: scanner `collectionOpen` and `exchangeOpen`
can be true while `open` is false and `strategySessionSupported` is false.
Replay, warmup, direct decisions and option-cross publication cannot promote
special-session bars into regular strategy signals. Movement and match alerts
may make explicitly INFO_ONLY observations through their separately reconciled
read-only paths; this is not permission to open paper positions.

The shared collection helper now resolves NSE cash and F&O separately and
requires explicit calendar/timing verification and source provenance. Unknown
cash classification uses15:15. Unverified BSE sessions are blocked even when a
SENSEX underlying arrives under the shared `IDX_I` feed segment. Existing regular
collection/strategy limits are not extended to the exchange's15:40 close.
Existing-position square-off retains15:15, needs an actually open F&O session,
and cannot fabricate a weekend/holiday exit from held prices.

For uncovered historical years, aggregation alone preserves configured regular
anchors with `historicalBoundsOnly:true`; it does not grant live collection,
finality or strategy permission. This preserves2021-2025 research compatibility
without asserting a verified historical calendar. Known holiday data is excluded.
The ten-session synthetic fixture now uses11-Sep instead of the actual14-Sep
holiday; the position-management test counts its exact contract quote separately
from concurrent read-only collection quotes.

Post-merge offline checks: EMA core79, special-session integration138 (including
2025 historical bounds, missing verification, BSE identity and holiday rejection),
first-cycle61, EMA signals89, WS switch12, WS archive9, stock-learning context25
and historical price-basis7 assertions PASS. Full EMA simulated live-day suite:
182 assertions PASS, including ordinary-session replay/restart, special warmup
suppression, executable-session square-off and installer rollback. Log:
`tmp/calendar-merge-20261108/final-ema-live.log`. Syntax and scoped diff checks
pass. These are synthetic tests, not a live provider/freshness or activation claim.
