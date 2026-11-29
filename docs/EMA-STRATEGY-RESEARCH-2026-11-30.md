# EMA strategy research → pullback rules + indicator filters (2026-11-30, Claude Code)

The owner asked for research first: how an EMA strategy works, whether to enter on the pullback, and which indicator to add to it. After that, implementation.

## 1. What the internet says (summary)

### Cross entry
- Many guides say the cross is **late**: by the time EMA9 crosses EMA21, much of the move is over.
- On intraday charts, a plain cross often gets whipsawed when the market is sideways.
- Guides suggest trading only in the higher-timeframe trend, with a VWAP or volume filter.

Sources: [TradeZero 8/21 pullbacks](https://tradezero.com/blog/trading-pullbacks-with-the-8-and-21-emas), [Sahi 9/21 Nifty scalping](https://www.sahi.com/blogs/ema-scalping-strategy-the-9-21-crossover-setup-for-nifty-and-bank-nifty), [TradingView 9/21 setup](https://www.tradingview.com/chart/NIFTY/lsCcu7Zh-Master-This-9-21-EMA-Setup-Ride-Every-Intraday-Trend-Like-Pro).

### Pullback entry
This is the setup most guides recommend.
1. The trend is on: EMA9 is above EMA21.
2. Price comes back to the EMA9 / EMA20 zone.
3. Entry is the **break of the pullback candle's high**, not the dip itself.

The stop is tighter, and some moves are missed.

Sources: [Kotak Neo EMA pullback scalping](https://www.kotakneo.com/stockshaala/scalping-trading-strategies/ema-pullback-scalping/), [Kotak Neo EMA pullback swing](https://www.kotakneo.com/stockshaala/swing-trading-strategies/ema-pullback-swing-strategy/), [TradingView EMA pullback](https://cn.tradingview.com/chart/NIFTY/KOTQWi4j-EMA-Pullback-Entry-The-Cleanest-Setup-for-Trend-Followers).

### Indicators that are usually added

| Indicator | Common use |
|---|---|
| VWAP | CALL above VWAP, PUT below it. |
| EMA50 / EMA200 | Trend direction. |
| ADX | ADX ≥ 20–25 = trend, not chop. |
| RSI | Avoid entries above 70 / below 30. |
| Volume | RVOL ≥ 1.5. |

Sources: [VWAP + EMA guide](https://www.gate.com/learn/articles/ema-vwap-strategy-pullback-entries), [ADX on Barchart](https://www.barchart.com/story/news/34902159/use-adx-to-find-stronger-trade-setups-and-avoid-getting-whipsawed-by-weak-stock-trends), [ADX on Capital.com](https://capital.com/en-ae/learn/technical-analysis/average-directional-index).

### Quality of the evidence
The evidence is weak. Almost all of it is blogs, vendor pages and TradingView scripts, with no out-of-sample test.
- The one script with numbers showed: unfiltered crosses ~31 % positive; separation and volume filters gave +1–2 points while keeping only 36–45 % of signals ([TradingView whipsaw guard](https://www.tradingview.com/script/QUD0WnBa/)).
- Academic Indian work is on daily or hourly data, and profits there are sensitive to costs ([IMFI 2025 Bhama](https://businessperspectives.org/images/pdf/applications/publishing/templates/article/assets/23350/IMFI_2025_04_Bhama.pdf), [Indian equity technical study](https://businessperspectives.org/journals/investment-management-and-financial-innovations/issue-430/the-effectiveness-of-technical-trading-strategies-evidence-from-indian-equity-markets)).

So nothing was taken on trust: every claim was tested on our own data.

## 2. What was built (research only — no live alert, no order)

### New rules in `tools/alert-backtest.js`
- `ema3-pb`, `ema5-pb` — **every pullback**:
  - Trend: EMA9 − EMA21 ≥ 0.1 × ATR14.
  - Pullback candle: its low touches EMA9 and it closes above EMA21.
  - Signal: a candle closes above the pullback candle's high within 6 candles (mirror for PUT).
  - Window 09:30–15:00, cooldown 3, max 4 per stock per side per day.
- `ema3-pb1` — the same, but only the **first pullback of each trend leg** (one leg = from one EMA cross to the next).

### New context on every signal
- VWAP side (session VWAP from 09:15).
- ADX(14).
- RSI(14).
- RVOL (candle volume ÷ average of the previous 20 candles).

### New filters
`vwap`, `adx20`, `adx25`, `rvol`, `rsi`, `vwap+adx20`, `breadth+vwap`, plus the earlier `breadth`, `ema50`, `day`, `trend`.

### Where it shows
- The filter study (`tools/alert-filter-study.js`) runs all 7 rules × 16 filters on LEARN (before 2026-10-01) and TEST (from 2026-10-01).
- The Alert Report Backtest tab has both new select groups.

## 3. Result on our data

Held 1-minute data, 2026-07-14 → 11-27, 219 F&O stocks. Close edge = right − wrong as % of scored alerts. TEST period only.

| Rule | No filter | + VWAP | + ADX ≥ 20 | + RSI | + RVOL ≥ 1.5 | + Breadth | + Breadth + VWAP | Alerts (B+V) |
|---|---|---|---|---|---|---|---|---|
| EMA 3m cross (live) | −1.7 | +0.8 | −1.4 | −1.7 | **−4.5** | +7.0 | **+8.0** | 1,893 |
| EMA 3m pullback (every) | +2.5 | +4.4 | +2.3 | +2.3 | +1.2 | +8.7 | **+10.3** | 22,492 |
| EMA 3m FIRST pullback | +0.6 | +2.8 | −0.8 | +0.5 | −0.6 | +7.3 | **+8.8** | 8,897 |
| EMA 5m pullback | +2.8 | +4.0 | +2.5 | +2.5 | +1.0 | +7.7 | **+9.1** | 18,561 |
| SuperTrend+EMA (live) | +1.7 | +3.4 | +1.9 | +1.5 | −0.8 | +7.9 | **+8.6** | 39,360 |

### What this shows
1. **Pullback beats the cross:**
   - Without a filter: EMA 3m +2.5 vs −1.7.
   - With breadth + VWAP: +10.3 vs +8.0.
   - But pullback gives **about 12× more alerts**, which is too many for live use. A cap is needed (best 1–2 per stock per day).
2. **The best addition is market breadth + VWAP.** It helps every rule in both periods, LEARN and TEST.
3. **ADX and RSI barely help.**
4. **A volume spike (RVOL ≥ 1.5) makes results WORSE for every rule.** This is the opposite of what the blogs say.
5. **First pullback only does not beat every pullback** on our data (+0.6 vs +2.5 without a filter).

## Limits
- Data covers 2026-07-14 → 11-27 only, and one market phase can dominate.
- These are underlying moves; option P&L, costs and fills are not counted.
- Breadth is our own stocks' measure, not NIFTY.
- The pullback rules are research only: no live alert yet.
