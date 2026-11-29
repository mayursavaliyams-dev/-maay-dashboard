# TradingView Premium vs Ultimate — feature research (29-11-2026)

Owner request: "TradingView Premium અને Ultimate માં કયા feature છે તે શોધો અને table બનાવો. પહેલાં research, પછી હું કહીશ શું બનાવવું છે."
This file is research only. Nothing was built.

## Sources (read 29-11-2026)
- Official pricing pages: https://www.tradingview.com/pricing/ and https://in.tradingview.com/pricing/. A "Cyber Monday" offer was showing when they were read.
- Secondary comparisons, used only for rows the official page did not show as text:
  - https://friendofthetrend.com/tradingview/plan-comparison/
  - https://dev.to/xqliu/tradingview-essential-vs-plus-vs-premium-which-plan-should-you-buy-in-2026-2mam
  - https://www.quantvps.com/blog/tradingview-pricing
- Limitation: the ✓ marks on the official page did not come through as text, so yes/no rows were taken from each plan's "key features" list. Where the official page and the secondary sources disagree, both are shown.

## 1. Price (official, INR, annual billing, offer price)
| | Essential | Plus | Premium | Ultimate |
|---|---|---|---|---|
| per month (annual billing) | ₹995 | ₹2,095 | ₹4,195 | ₹17,333 |
| NSE real-time data | ✓ | ✓ | ✓ | ✓ |

## 2. Feature table + what our bot has today

`બોટ માં` column: ✅ = present, 🟡 = partial, ❌ = missing.

| # | Feature | Premium | Ultimate | બોટ માં |
|---|---|---|---|---|
| 1 | Charts per tab (multi-chart layout) | 8 | 16 | ❌ one chart at a time (chart-any.html) |
| 2 | Indicators per chart | 25 | 50 | 🟡 fixed EMA / SuperTrend / writing overlays |
| 3 | Indicator on indicator | 24 | 49 | ❌ |
| 4 | Historical bars | 20K | 40K | 🟡 1m lake + warm-up; daily bhav since 2014 |
| 5 | Parallel chart connections | 50 | 200 | — not needed (single user) |
| 6 | Second-based intervals | ✓ (secondary sources: Premium and above; official list shows all paid plans) | ✓ | ❌ (tick archive exists, no chart) |
| 7 | Tick-based intervals | ✓ / Ultimate (sources disagree) | ✓ | ❌ |
| 8 | Custom range / Renko / Kagi / P&F / Line break | ✓ | ✓ | ❌ |
| 9 | Chart types | 21 | 21 | 🟡 candle + line |
| 10 | Bar Replay, 1-minute data | full history | full history | ❌ (backtest replay exists, but not as a chart) |
| 11 | Bar Replay, second data | full history | full history | ❌ |
| 12 | Bar Replay, tick data | ❌ | 7 days | ❌ |
| 13 | Deep Backtesting (strategy tester on full history) | ✓ (secondary) | ✓ | 🟡 S3 backtests + daily report; no interactive tester |
| 14 | Calculation time limit | 40 sec | 100 sec | — |
| 15 | Price alerts | 400 | 1,000 | 🟡 fixed alerts; no "alert at this price" from the user |
| 16 | Technical alerts (indicator / drawing / strategy) | 400 | 1,000 | 🟡 EMA / SuperTrend / one-side, fixed rules |
| 17 | Watchlist alerts (one alert across a whole list) | 2 | 15 | 🟡 watchlist-fo live, no alert builder |
| 18 | Multi-condition alerts | ✓ | ✓ | ❌ (user cannot build an "A AND B" alert) |
| 19 | Alerts without expiry | ✓ | ✓ | ✅ (inbox; cap 500 unread) |
| 20 | Webhook notifications | ✓ (from Essential) | ✓ | ❌ (Telegram removed by owner) |
| 21 | Second-based alerts | ✓ (secondary) | ✓ | ❌ |
| 22 | Volume profile / TPO / Volume footprint | ✓ | ✓ | 🟡 writing-flow profile only |
| 23 | Volume candles | ✓ | ✓ | ❌ |
| 24 | Auto chart patterns | ✓ | ✓ | ❌ |
| 25 | Options volume profile / Expected move | ✓ | ✓ | 🟡 chains + OI; no expected-move tile |
| 26 | Saved options strategies | 25 | (not shown) | 🟡 paper books, payoff on 5 pages |
| 27 | Pine Screener (custom-formula screener) | unlimited | unlimited | 🟡 fixed scanners (EMA, one-side, movers) |
| 28 | Stock screener, auto-refresh | 10 sec / 1 min | same | ✅ 218-stock table, live |
| 29 | Spread charts (A−B, A/B) | ✓ | ✓ | ❌ |
| 30 | Chart data export | ✓ | ✓ | 🟡 table export-kit; not chart data |
| 31 | Financials per chart | 10 | 25 | ❌ (event DB has results/corporate actions) |
| 32 | AI Screener scans/day | 250 | 500 | ❌ (Claude: news / Bot Guide only) |
| 33 | AI alert generations | 200 | 500 | ❌ |
| 34 | AI Copilot | paid add-on (bullet list says included) | included | 🟡 ai-agent, bot-guide ask |
| 35 | MCP server requests/day | 50 | 500 | ✅ local mcp-server (bot_health, chain …) |
| 36 | Real-time data subscriptions | 6 | unlimited | — (Dhan) |
| 37 | Portfolios × holdings | 5 × 100 | 7 × 150 | 🟡 paper books |
| 38 | Professional market data | ❌ | Ultimate only | — |
| 39 | Support | priority | first priority | — |

## 3. Only in Ultimate (vs Premium)
- 16 charts per tab, 50 indicators per chart, 40K historical bars.
- 1,000 alerts and 15 watchlist alerts.
- Tick-data Bar Replay (7 days).
- 100-second calculation limit.
- AI Copilot included; 500 AI scans and alert generations.
- Unlimited real-time data subscriptions.
- Professional-user plan.

## 4. Premium and above only (not in Essential or Plus)
- Second-data Bar Replay; full 1-minute Replay history.
- Unlimited Pine Screener scans.
- Watchlist alerts.
- 400 alerts.
- Deep Backtesting and second-based alerts (secondary sources).

## 5. Biggest gaps for our bot (my reading, for the owner's choice)
| Gap | Why it matters for an F&O stock-option trader | Size |
|---|---|---|
| User-made alerts (price / indicator / multi-condition / watchlist) | Today only fixed rules fire alerts | M |
| Bar Replay on our own 1m / tick data | Practice and post-mortems on any day | M |
| Multi-chart layout (4/8 charts: stock + CE + PE + NIFTY) | Option buyers watch several charts at once | M |
| Custom-formula screener (Pine Screener style) over 218 stocks | Ask "EMA cross AND OI up AND gap > 1%" | L |
| Expected move + options volume profile per stock | Straddle-implied range before results / expiry | S |
| Volume profile / footprint on stock charts | Support and resistance from traded volume | M |
| Second / tick charts from the tick archive | Entry timing | M |
| Auto chart patterns | Can be noisy; low priority | L |

## 6. Ultimate plan — every feature TradingView names (owner asked again, 29-11)
Sources: the Ultimate card's "key features" list and the comparison table on in.tradingview.com/pricing and www.tradingview.com/pricing (both identical).

| Section | Ultimate (TradingView's words) | Premium |
|---|---|---|
| Charts | 16 charts per tab · 200 parallel connections · 21 chart types | 8 · 50 · 21 |
| | Unlimited drawings · custom intervals (min/hr/day/wk/mo) · predefined + custom second intervals · tick-based intervals · custom range bars · intraday price-based charts · spread charts · chart data export | same list, without tick intervals per secondary sources |
| Bar Replay | day+: All · minute: All · second: All · **tick: 7 days** | All · All · All · ✗ |
| Indicators | 50 per chart · 49 indicator-on-indicator · 100-second calculation limit · 25 financials per chart | 25 · 24 · 40 sec · 10 |
| Technical analysis | Volume candles · auto chart patterns · options volume profile · expected move | same |
| Orderflow | Volume profile · Time price opportunity (TPO) · Volume footprint | same |
| Alerts | 1,000 price · 1,000 technical · 15 watchlist alerts · multi-condition · alerts that don't expire | 400 · 400 · 2 |
| AI | 500 MCP requests/day · 500 AI Screener scans · 500 AI alert generations · **AI Copilot included** | 50 · 250 · 200 · paid add-on |
| Screeners | Stock/ETF/crypto · unlimited Pine Screener scans · Bond Screener · 10 sec / 1 min auto-refresh | same (Pine Screener unlimited) |
| Data | 40K historical bars · **unlimited real-time data subscriptions** · NSE real-time · 20 years annual / 8 years quarterly financials | 20K · 6 |
| Portfolios | 7 portfolios × 150 holdings × 5,000 transactions · 3 Plaid broker links | 5 × 100 |
| Watchlists | 1,000 symbols per list · 7 flag colours | same |
| Social / other | 25 hosted contests · invite-only scripts · no ads · web/desktop/mobile | 10 contests |
| Support | First priority | Priority (table) |
| Professional users | Only Ultimate is allowed | ✗ |
| Price (offer, annual billing) | ₹17,333/month (save ₹41,541/year) | ₹4,195 |

**Ultimate only (vs Premium):**
- tick Bar Replay (7 days)
- AI Copilot included
- unlimited data subscriptions
- professional-user eligibility
- every other line is a higher number of the same feature (16 charts, 50 indicators, 1,000 alerts, 15 watchlist alerts, 40K bars, 100 sec, 500 AI).

**Not readable from the page** (check-mark rows, no text): Deep Backtesting, "each history tick execution", webhook, second-based alerts, alerts on financial metrics, paper trading/DOM, the Ultimate saved-option-strategies count, the USD price and the monthly-billing price.
