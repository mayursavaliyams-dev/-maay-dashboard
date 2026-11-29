# Chart engine research — which chart can give the TradingView Ultimate features (29-11-2026)

Owner: "Ultimate ના બધા features નાખવાના છે; chart fast load થાય એવો option શોધો — API થી connect કરીએ અથવા Dhan chart આપે તો; પહેલાં research, પછી decision."
Research only. Nothing has been built or changed.

## What the bot has today (measured 29-11)
- Libraries: TradingView Lightweight Charts v4.2.3 (Apache 2.0, used on 13 pages) and Highcharts Stock (`public/vendor/highstock.js`, used on charts4 and strike-history).
- Speed: `/api/chart/candles` answers in 0.07 s when the data is cached (RELIANCE 1m, 91 KB). Uncached requests (5m × 5 days, NIFTY 1m) take about 1.05 s, because the server asks Dhan on that request.

## Options compared
| Option | Licence for our private single-user bot | Out of the box | Missing / we build | Speed |
|---|---|---|---|---|
| TradingView Advanced Charts / Trading Platform | **Not allowed.** The official terms say public websites only, "not for personal use"; contact platforms@tradingview.com | 100+ indicators, 80–110 drawing tools. Multi-chart and Renko/P&F only in Trading Platform | Bar Replay, alerts, range bars, patterns are "not supported in the library" | fast |
| Dhan | There is **no embeddable chart or chart API**. Dhan's charts are TradingView's own (tv.dhan.co / Trading Panel) | — | — | — |
| **Lightweight Charts v5.3** (upgrade of what we use) | Apache 2.0, free; keep the NOTICE text and a link | Panes, plugins, conflation for big data, hover/hit-test. Official plugin examples: trend line, rectangle, volume profile, session highlight, user price alerts | Indicators (none built in), drawing toolbar, layouts, replay, Renko | fastest (~45 KB, canvas) |
| KLineChart | Apache 2.0 | 27 indicators, drawing overlays | replay, footprint, alerts, layouts | fast |
| Highcharts Stock | Free only for "non-commercial, non-professional, personal enjoyment / self-education"; otherwise ~732 USD/year | ~40 indicators, annotations | replay etc. | medium |
| SciChart / amCharts / ChartIQ | paid (1,350 USD/dev/year · per seat · enterprise quote) | many | — | SciChart = WebGL, very fast |

DhanHQ history: 1/5/15/25/60-minute candles (+OI), up to 90 days per request; no second or tick history. Second, tick, Renko and footprint data must come from our own WebSocket tick archive.

## Recommendation (best first)
1. **Lightweight Charts v5.3 + our own "chart kit"** — no licence risk, fastest, already in the bot. We build the indicator engine (~50), drawing tools, 8/16-chart layout, replay from stored bars/ticks, second/tick/Renko/range bars from ticks on the server, alerts in the bot.
2. KLineChart, if a faster start with built-in indicators/drawings matters more than an exact TradingView look.
3. Ask TradingView in writing for an Advanced Charts exception. Even then replay, alerts and range bars are missing.

## Fast-loading design
- **Never call Dhan per chart load.** Bars come from the server's memory/disk cache (1m store + tick archive) via one `/api/bars` route; higher TFs, Renko and range bars are built and memoised on the server.
- **First paint:** only the visible window (500–2,000 bars), compact arrays + gzip; older history loads on scroll.
- **Live:** one shared WebSocket, only the forming bar; `series.update()` instead of `setData()`, batched per animation frame; hidden charts throttled.
- **Heavy work:** indicators in a Web Worker or once on the server (cached); `enableConflation` when zoomed far out.

## Risk noted
Our current `highstock.js` use may not fit Highcharts' free "non-commercial, non-professional" licence (trading analysis can count as professional). It can be replaced by Lightweight Charts in the same work.

## Sources
- TradingView: https://www.tradingview.com/free-charting-libraries/ · https://www.tradingview.com/charting-library-docs/latest/getting_started/Frequently-Asked-Questions/ · https://www.tradingview.com/charting-library-docs/latest/introduction/ · https://www.tradingview.com/charting-library-docs/latest/core_concepts/Resolution/ · https://www.tradingview.com/charting-library-docs/latest/getting_started/product-comparison/
- Lightweight Charts: https://github.com/tradingview/lightweight-charts/releases · https://tradingview.github.io/lightweight-charts/plugin-examples/
- Dhan: https://dhan.co/tradingview/ · https://dhanhq.co/docs/v2/historical-data/ · https://dhan.co/support/platforms/dhanhq-api/what-timeframe-data-is-available-through-dhan-s-historical-data-apis/
- Others: https://github.com/klinecharts/KLineChart · https://shop.highcharts.com/license-eula · https://www.scichart.com/shop/

Not verified: the KLineChart Pro licence, Dhan WebSocket limits, and the "Free*" footnote on the TradingView compare page.
