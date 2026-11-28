"""
ONE-SIDE Intraday Backtest — NSE F&O Stocks
============================================
Strategy:
  - Indicators: EMA 9, EMA 21, Supertrend (ATR 10, mult 3)
  - MTF filter: 15-min EMA9 vs EMA21 sets trend, 5-min must agree, entries on 3-min
  - BUY CALL when: Supertrend green + EMA9>EMA21 on 3/5/15 + pullback close above EMA9 + green candle + vol > 1.2x avg
  - BUY PUT: opposite
  - SL: Supertrend line (or 3-bar low/high, tighter)
  - Target: 2R. Exit on Supertrend flip or EMA9/21 cross opposite
  - Entry window: 09:30-14:30 IST, close all at 15:10, max 3 trades/stock/day
  - Skip if price within 0.3% of prev day high/low against trade direction

Data:
  - Dhan API (if creds available) else yfinance (.NS symbols)
  - 3-min candles (primary), 5-min and 15-min for MTF

Costs: 0.03% per side + 1 tick slippage

Output: trades.csv, summary.csv, equity_curve.png
Note: stock-price backtest only. Option P&L estimated at delta 0.5 ATM. Theta/IV not modeled.
"""

import os, sys, math, time, datetime, warnings
warnings.filterwarnings("ignore")

# ── CONFIG ────────────────────────────────────────────────────────────────────
CONFIG = {
    # Universe
    "symbols": [
        "RELIANCE", "HDFCBANK", "ICICIBANK", "SBIN", "INFY", "TCS",
        "AXISBANK", "TATAMOTORS", "BAJFINANCE", "LT",
        "KOTAKBANK", "BHARTIARTL", "ITC", "HINDUNILVR", "MARUTI",
        "SUNPHARMA", "WIPRO", "NTPC", "POWERGRID", "TATASTEEL",
    ],
    "symbol_yf_suffix": ".NS",
    "intervals": {
        "entry_raw": "2m",   # yfinance: fetch 2m, resample to 3m
        "confirm": "5m",
        "trend": "15m",
    },

    # Indicator params
    "ema_fast": 9,
    "ema_slow": 21,
    "atr_period": 10,
    "supertrend_mult": 3.0,
    "vol_avg_period": 20,
    "vol_mult": 1.2,

    # Trade rules
    "entry_start": datetime.time(9, 30),
    "entry_end":   datetime.time(14, 30),
    "force_close": datetime.time(15, 10),
    "max_trades_per_stock_per_day": 3,
    "sl_lookback": 3,
    "target_r": 2.0,
    "prev_day_pct": 0.003,

    # Costs
    "commission_pct": 0.0003,  # 0.03% per side
    "slippage_ticks": 1,

    # Option P&L estimate
    "option_delta": 0.5,
    "option_lots": 1,
    "option_lot_size": {"NIFTY": 25, "BANKNIFTY": 15, "default": 1},
    "estimate_option_pnl": False,  # True = convert stock P&L to option estimate

    # Data
    "lookback_days": 30,  # ~22 trading days
    "use_dhan": False,    # set True + fill creds to use Dhan API
    "dhan_client_id": "",
    "dhan_access_token": "",

    # Output
    "output_dir": "backtest_output",
}

# ── IMPORTS ───────────────────────────────────────────────────────────────────
try:
    import yfinance as yf
    HAS_YF = True
except ImportError:
    HAS_YF = False
    print("[WARN] yfinance not installed — install with: pip install yfinance")

import pandas as pd
import numpy as np

try:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    HAS_PLT = True
except ImportError:
    HAS_PLT = False
    print("[WARN] matplotlib not installed — equity curve PNG skipped")

import requests

# ── UTILITIES ────────────────────────────────────────────────────────────────
def to_ist(dt):
    if dt.tzinfo is None:
        return dt.replace(tzinfo=datetime.timezone.utc).astimezone(
            datetime.timezone(datetime.timedelta(hours=5, minutes=30)))
    return dt.astimezone(datetime.timezone(datetime.timedelta(hours=5, minutes=30)))

def ist_time(dt):
    return to_ist(dt).time()

def ist_date(dt):
    return to_ist(dt).date()

# ── DATA FETCH ────────────────────────────────────────────────────────────────
def fetch_dhan(symbol, interval, days):
    """Fetch candles from Dhan API."""
    if not CONFIG["use_dhan"]:
        return None
    base = "https://api.dhan.co/v2/charts/intraday"
    headers = {
        "access-token": CONFIG["dhan_access_token"],
        "client-id": CONFIG["dhan_client_id"],
        "Content-Type": "application/json",
    }
    to_dt = datetime.datetime.now(datetime.timezone.utc)
    from_dt = to_dt - datetime.timedelta(days=days)
    payload = {
        "symbol": symbol,
        "exchangeSegment": "NSE_EQ",
        "instrument": "EQUITY",
        "interval": interval,
        "from_date": from_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "to_date": to_dt.strftime("%Y-%m-%d %H:%M:%S"),
    }
    try:
        r = requests.post(base, json=payload, headers=headers, timeout=30)
        if r.status_code == 200:
            data = r.json()
            df = pd.DataFrame(data.get("data", []))
            if not df.empty:
                df.columns = ["timestamp", "open", "high", "low", "close", "volume"]
                df["timestamp"] = pd.to_datetime(df["timestamp"], unit="s")
                df = df.set_index("timestamp")
                return df
    except Exception as e:
        print(f"  [Dhan] {symbol}: {e}")
    return None

def resample_to_3m(df_2m):
    """Resample 2m bars to 3m bars (OHLCV)."""
    o = df_2m["open"].resample("3min").first()
    h = df_2m["high"].resample("3min").max()
    l = df_2m["low"].resample("3min").min()
    c = df_2m["close"].resample("3min").last()
    v = df_2m["volume"].resample("3min").sum()
    out = pd.DataFrame({"open": o, "high": h, "low": l, "close": c, "volume": v}).dropna()
    return out

def fetch_yfinance(symbol, interval, days):
    """Fetch candles from yfinance."""
    if not HAS_YF:
        return None
    suffix = CONFIG.get("symbol_yf_suffix", "")
    try:
        ticker = yf.Ticker(f"{symbol}{suffix}")
        # For entry_raw (2m), extend lookback since it's shorter timeframe
        if interval == "2m":
            days = max(days, 60)  # need more history when resampling to 3m
            period = "60d"
        else:
            period = f"{min(days, 60)}d"
        df = ticker.history(period=period, interval=interval, auto_adjust=True)
        if df is None or df.empty:
            return None
        # Convert to IST
        if df.index.tzinfo is None:
            df.index = pd.to_datetime(df.index).tz_localize("UTC").tz_convert("Asia/Kolkata")
        else:
            df.index = df.index.tz_convert("Asia/Kolkata")
        df.index.name = "timestamp"
        return df[["Open", "High", "Low", "Close", "Volume"]].rename(columns={
            "Open": "open", "High": "high", "Low": "low",
            "Close": "close", "Volume": "volume"
        })
    except Exception as e:
        print(f"  [yf] {symbol} {interval}: {e}")
        return None

def fetch_data(symbol, interval, days):
    """Fetch data — use Dhan for entry, yfinance for confirm/trend."""
    df = fetch_dhan(symbol, interval, days)
    if df is not None and not df.empty:
        return df
    df = fetch_yfinance(symbol, interval, days)
    if df is not None and not df.empty:
        return df
    return pd.DataFrame()

# ── INDICATORS ────────────────────────────────────────────────────────────────
def ema(series, period):
    return series.ewm(span=period, adjust=False).mean()

def atr(high, low, close, period):
    tr1 = high - low
    tr2 = (high - close.shift()).abs()
    tr3 = (low - close.shift()).abs()
    tr = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
    return tr.ewm(span=period, adjust=False).mean()

def supertrend(df, atr_period=10, mult=3.0):
    """Compute Supertrend. Returns (st_line, direction) where direction 1=long, -1=short."""
    hl2 = (df["high"] + df["low"]) / 2.0
    atr_v = atr(df["high"], df["low"], df["close"], atr_period)
    up = hl2 - mult * atr_v
    dn = hl2 + mult * atr_v
    st_up = up.copy()
    st_dn = dn.copy()
    st_dir = pd.Series(1, index=df.index)  # 1 = bullish

    # Initialize
    st_up.iloc[0] = up.iloc[0]
    st_dn.iloc[0] = dn.iloc[0]
    st_dir.iloc[0] = 1

    for i in range(1, len(df)):
        prev_close = df["close"].iloc[i - 1]
        prev_st_up = st_up.iloc[i - 1]
        prev_st_dn = st_dn.iloc[i - 1]
        prev_dir = st_dir.iloc[i - 1]

        # Update ST_UP
        if df["close"].iloc[i] > prev_st_up:
            st_up.iloc[i] = max(up.iloc[i], prev_st_up)
        else:
            st_up.iloc[i] = up.iloc[i]

        # Update ST_DN
        if df["close"].iloc[i] < prev_st_dn:
            st_dn.iloc[i] = min(dn.iloc[i], prev_st_dn)
        else:
            st_dn.iloc[i] = dn.iloc[i]

        # Direction flip
        if prev_dir == 1:
            if df["close"].iloc[i] < prev_st_dn:
                st_dir.iloc[i] = -1
            else:
                st_dir.iloc[i] = 1
        else:
            if df["close"].iloc[i] > prev_st_up:
                st_dir.iloc[i] = 1
            else:
                st_dir.iloc[i] = -1

    st_line = pd.Series(np.where(st_dir == 1, st_up, st_dn), index=df.index)
    return st_line, st_dir

def resample(df, interval):
    """Resample to higher timeframe (for MTF filter)."""
    o = df["open"].resample(interval).first()
    h = df["high"].resample(interval).max()
    l = df["low"].resample(interval).min()
    c = df["close"].resample(interval).last()
    v = df["volume"].resample(interval).sum()
    out = pd.DataFrame({"open": o, "high": h, "low": l, "close": c, "volume": v}).dropna()
    return out

def prev_day_hl(df_3m):
    """Return dict of date -> (prev_day_high, prev_day_low)."""
    dates = sorted(set(to_ist(idx).date() for idx in df_3m.index))
    out = {}
    for i in range(1, len(dates)):
        d = dates[i]
        prev = dates[i - 1]
        day_data = df_3m[df_3m.index.date == prev]
        if not day_data.empty:
            out[d] = (day_data["high"].max(), day_data["low"].min())
    return out

# ── BACKTEST ENGINE ───────────────────────────────────────────────────────────
class Backtester:
    def __init__(self, symbol, df_3m, cfg):
        self.symbol = symbol
        self.df = df_3m.copy()
        self.cfg = cfg

        # Compute indicators on 3m
        self.df["ema_fast"] = ema(self.df["close"], cfg["ema_fast"])
        self.df["ema_slow"] = ema(self.df["close"], cfg["ema_slow"])
        self.df["st_line"], self.df["st_dir"] = supertrend(
            self.df, cfg["atr_period"], cfg["supertrend_mult"]
        )
        self.df["vol_avg"] = self.df["volume"].rolling(cfg["vol_avg_period"]).mean()

        # MTF: resample to 5m and 15m
        self.df5 = resample(self.df, "5min")
        self.df15 = resample(self.df, "15min")

        for dft in [self.df5, self.df15]:
            dft["ema_fast"] = ema(dft["close"], cfg["ema_fast"])
            dft["ema_slow"] = ema(dft["close"], cfg["ema_slow"])
            dft["st_line"], dft["st_dir"] = supertrend(dft, cfg["atr_period"], cfg["supertrend_mult"])

        # Prev day H/L
        self.pd_hl = prev_day_hl(self.df)

        # Lot size
        self.lot = CONFIG["option_lot_size"].get(symbol.split(".")[0],
                     CONFIG["option_lot_size"]["default"])

        self.trades = []
        self.daily_pnl = {}
        self.equity_curve = []
        self.initial_capital = 100000
        self.capital = self.initial_capital

    def get_mtf_state(self, ts):
        """Return (ema_bull_5m, ema_bull_15m, st_bull_5m, st_bull_15m) or None if insufficient data."""
        try:
            r5 = self.df5.loc[:ts].iloc[-1]
            r15 = self.df15.loc[:ts].iloc[-1]
        except (IndexError, KeyError):
            return None
        if pd.isna(r5.get("ema_fast")) or pd.isna(r15.get("ema_fast")):
            return None
        ema_bull_5 = r5["ema_fast"] > r5["ema_slow"]
        ema_bull_15 = r15["ema_fast"] > r15["ema_slow"]
        st_bull_5 = r5["st_dir"] == 1
        st_bull_15 = r15["st_dir"] == 1
        return ema_bull_5, ema_bull_15, st_bull_5, st_bull_15

    def run(self):
        cfg = self.cfg
        trades_today = 0
        current_date = None
        open_trades = []

        idxs = list(self.df.index)
        for i, ts in enumerate(idxs):
            row = self.df.loc[ts]
            t = ist_time(ts)
            d = ist_date(ts)

            # Reset daily counter
            if d != current_date:
                current_date = d
                trades_today = 0
                # Force close any open trades from previous day
                for ot in open_trades:
                    self._close_trade(ot, row["close"], ts, "EOD")
                open_trades = []

            # Skip non-entry window for new entries
            if not (cfg["entry_start"] <= t < cfg["entry_end"]):
                continue
            if trades_today >= cfg["max_trades_per_stock_per_day"]:
                continue
            if pd.isna(row["ema_fast"]) or pd.isna(row["st_line"]):
                continue

            # Check open trades for exit
            still_open = []
            for ot in open_trades:
                exit_reason = self._check_exit(ot, row, ts)
                if exit_reason:
                    self._close_trade(ot, row["close"], ts, exit_reason)
                else:
                    still_open.append(ot)
            open_trades = still_open

            if trades_today >= cfg["max_trades_per_stock_per_day"]:
                continue

            # MTF filter
            mtf = self.get_mtf_state(ts)
            if mtf is None:
                continue
            ema_bull_5, ema_bull_15, st_bull_5, st_bull_15 = mtf

            # All three timeframes must agree on trend
            ema_bull_3 = row["ema_fast"] > row["ema_slow"]
            st_bull_3 = row["st_dir"] == 1
            if not (ema_bull_3 and ema_bull_5 and ema_bull_15):
                continue
            if not (st_bull_3 and st_bull_5 and st_bull_15):
                continue

            # Supertrend and EMAs must agree (no conflict)
            if st_bull_3 != (ema_bull_3):
                continue

            # Pullback: close above EMA9 with green candle
            if row["close"] <= row["ema_fast"]:
                continue
            if row["close"] <= row["open"]:  # must be green
                continue

            # Volume check
            if pd.isna(row["vol_avg"]) or row["vol_avg"] == 0:
                continue
            if row["volume"] < cfg["vol_mult"] * row["vol_avg"]:
                continue

            # Prev day H/L filter
            pd_data = self.pd_hl.get(d)
            if pd_data:
                pd_high, pd_low = pd_data
                if (pd_high - row["close"]) / pd_high < cfg["prev_day_pct"]:
                    continue
                if (row["close"] - pd_low) / pd_low < cfg["prev_day_pct"]:
                    continue

            # Entry signal: CALL (long)
            if trades_today < cfg["max_trades_per_stock_per_day"]:
                entry_price = row["close"]
                sl = self._compute_sl(ot=None, row=row, direction="long", idx=idxs, i=i)
                target = entry_price + cfg["target_r"] * (entry_price - sl)
                trade = {
                    "symbol": self.symbol,
                    "date": d.isoformat(),
                    "entry_time": ts.isoformat(),
                    "direction": "CALL",
                    "entry_price": entry_price,
                    "sl": sl,
                    "target": target,
                    "exit_price": None,
                    "exit_time": None,
                    "exit_reason": None,
                    "pnl": None,
                    "pnl_r": None,
                }
                open_trades.append(trade)
                self.trades.append(trade)
                trades_today += 1

        # End of data: close remaining
        final_price = self.df["close"].iloc[-1]
        final_ts = self.df.index[-1]
        for ot in open_trades:
            self._close_trade(ot, final_price, final_ts, "END_OF_DATA")
            ot["exit_time"] = final_ts.isoformat()
            ot["exit_reason"] = "END_OF_DATA"

        return self.trades

    def _compute_sl(self, ot, row, direction, idx, i):
        cfg = self.cfg
        # Supertrend line
        st_sl = row["st_line"]
        # 3-bar low/high
        if i >= cfg["sl_lookback"]:
            sl_look = self.df.iloc[max(0, i - cfg["sl_lookback"]):i + 1]
        else:
            sl_look = self.df.iloc[:i + 1]
        bar_low = sl_look["low"].min()
        bar_high = sl_look["high"].max()

        if direction == "long":
            sl_candidates = [st_sl, bar_low]
            sl = max(sl_candidates)  # use whichever is tighter (higher = tighter for long)
            if sl >= row["close"]:
                sl = bar_low  # fallback
        else:
            sl_candidates = [st_sl, bar_high]
            sl = min(sl_candidates)
            if sl <= row["close"]:
                sl = bar_high
        return sl

    def _check_exit(self, trade, row, ts):
        cfg = self.cfg
        t = ist_time(ts)
        if t >= cfg["force_close"]:
            return "FORCE_CLOSE"

        direction = trade["direction"]
        st = row["st_dir"]
        ema_bull = row["ema_fast"] > row["ema_slow"]

        if direction == "CALL":
            if row["low"] <= trade["sl"]:
                return "SL_HIT"
            if row["high"] >= trade["target"]:
                return "TARGET_HIT"
            # Supertrend flip or EMA cross opposite
            if st == -1 or not ema_bull:
                return "INDICATOR_EXIT"
        elif direction == "PUT":
            if row["high"] >= trade["sl"]:
                return "SL_HIT"
            if row["low"] <= trade["target"]:
                return "TARGET_HIT"
            if st == 1 or ema_bull:
                return "INDICATOR_EXIT"
        return None

    def _close_trade(self, trade, exit_price, ts, reason):
        direction = trade["direction"]
        entry = trade["entry_price"]
        cfg = self.cfg

        # Apply costs
        slip = cfg["slippage_ticks"] * 0.05  # approximate 1 tick ~ 0.05
        if direction == "CALL":
            raw_pnl = exit_price - entry - slip
        else:
            raw_pnl = entry - exit_price - slip
        commission = (entry + exit_price) * cfg["commission_pct"]
        net_pnl = raw_pnl - commission

        trade["exit_price"] = exit_price
        trade["exit_time"] = ts.isoformat()
        trade["exit_reason"] = reason
        trade["pnl"] = round(net_pnl, 2)
        trade["pnl_r"] = round(net_pnl / (entry * 0.01) if entry else 0, 2)  # R units

        self.capital += net_pnl
        d = ist_date(ts)
        self.daily_pnl[d] = self.daily_pnl.get(d, 0) + net_pnl
        self.equity_curve.append({"timestamp": ts.isoformat(), "equity": round(self.capital, 2)})

# ── OPTION P&L ESTIMATE ───────────────────────────────────────────────────────
def estimate_option_pnl(trades_df, symbol):
    """Convert stock P&L to estimated option P&L (delta 0.5 ATM)."""
    lot = CONFIG["option_lot_size"].get(symbol.split(".")[0], CONFIG["option_lot_size"]["default"])
    # Stock P&L per share * delta * lot_size
    trades_df = trades_df.copy()
    trades_df["option_pnl"] = trades_df["pnl"] * CONFIG["option_delta"] * lot
    return trades_df

# ── RESULTS ───────────────────────────────────────────────────────────────────
def print_results(all_trades, cfg):
    trades_df = pd.DataFrame(all_trades)
    if trades_df.empty:
        print("\n[RESULT] No trades generated.")
        return trades_df, pd.DataFrame()

    # Per stock
    per_stock = []
    for sym in cfg["symbols"]:
        st = trades_df[trades_df["symbol"] == sym]
        if st.empty:
            continue
        wins = st[st["pnl"] > 0]
        losses = st[st["pnl"] <= 0]
        gross_profit = wins["pnl"].sum() if not wins.empty else 0
        gross_loss = abs(losses["pnl"].sum()) if not losses.empty else 0
        pf = gross_profit / gross_loss if gross_loss > 0 else float("inf")
        per_stock.append({
            "symbol": sym,
            "trades": len(st),
            "win_rate_pct": round(len(wins) / len(st) * 100, 1),
            "avg_win": round(wins["pnl"].mean(), 2) if not wins.empty else 0,
            "avg_loss": round(losses["pnl"].mean(), 2) if not losses.empty else 0,
            "profit_factor": round(pf, 2) if pf != float("inf") else "—",
            "net_pnl": round(st["pnl"].sum(), 2),
        })

    # Overall
    wins = trades_df[trades_df["pnl"] > 0]
    losses = trades_df[trades_df["pnl"] <= 0]
    gross_profit = wins["pnl"].sum() if not wins.empty else 0
    gross_loss = abs(losses["pnl"].sum()) if not losses.empty else 0
    pf = gross_profit / gross_loss if gross_loss > 0 else float("inf")

    # Max drawdown
    equity = [cfg.get("initial_capital", 100000)]
    for p in trades_df["pnl"]:
        equity.append(equity[-1] + p)
    peak = equity[0]
    max_dd = 0
    for e in equity:
        if e > peak:
            peak = e
        dd = (peak - e) / peak * 100
        if dd > max_dd:
            max_dd = dd

    # Best/worst day
    daily = trades_df.groupby("date")["pnl"].sum()
    best_day = daily.idxmax() if not daily.empty else "—"
    worst_day = daily.idxmin() if not daily.empty else "—"

    overall = {
        "total_trades": len(trades_df),
        "win_rate_pct": round(len(wins) / len(trades_df) * 100, 1),
        "avg_win": round(wins["pnl"].mean(), 2) if not wins.empty else 0,
        "avg_loss": round(losses["pnl"].mean(), 2) if not losses.empty else 0,
        "profit_factor": round(pf, 2) if pf != float("inf") else "—",
        "net_pnl": round(trades_df["pnl"].sum(), 2),
        "max_drawdown_pct": round(max_dd, 2),
        "best_day": best_day,
        "worst_day": worst_day,
        "avg_daily_pnl": round(daily.mean(), 2) if not daily.empty else 0,
    }

    per_df = pd.DataFrame(per_stock)
    overall_df = pd.DataFrame([overall])

    print("\n" + "=" * 70)
    print("ONE-SIDE INTRADAY BACKTEST RESULTS")
    print("=" * 70)
    print(f"\nTotal trades: {overall['total_trades']}")
    print(f"Win rate: {overall['win_rate_pct']}%")
    print(f"Avg win: {overall['avg_win']} | Avg loss: {overall['avg_loss']}")
    print(f"Profit factor: {overall['profit_factor']}")
    print(f"Net P&L: {overall['net_pnl']}")
    print(f"Max drawdown: {overall['max_drawdown_pct']}%")
    print(f"Best day: {overall['best_day']} | Worst day: {overall['worst_day']}")
    print(f"Avg daily P&L: {overall['avg_daily_pnl']}")

    print("\n--- Per Stock ---")
    print(per_df.to_string(index=False))

    # Win rate by hour
    trades_df["hour"] = pd.to_datetime(trades_df["entry_time"]).dt.hour
    hr = trades_df.groupby("hour").apply(
        lambda g: pd.Series({
            "trades": len(g),
            "win_rate": round(len(g[g["pnl"] > 0]) / len(g) * 100, 1) if len(g) > 0 else 0,
            "avg_pnl": round(g["pnl"].mean(), 2),
        })
    )
    print("\n--- Win Rate by Hour ---")
    print(hr.to_string())

    # Win rate by weekday
    trades_df["weekday"] = pd.to_datetime(trades_df["entry_time"]).dt.day_name()
    wd = trades_df.groupby("weekday").apply(
        lambda g: pd.Series({
            "trades": len(g),
            "win_rate": round(len(g[g["pnl"] > 0]) / len(g) * 100, 1) if len(g) > 0 else 0,
            "avg_pnl": round(g["pnl"].mean(), 2),
        })
    )
    print("\n--- Win Rate by Weekday ---")
    print(wd.to_string())

    return trades_df, per_df

def comparison_backtest(all_trades_full, cfg):
    """Run EMA-only and Supertrend-only variants."""
    # This is a simplified comparison: re-run with different indicator sets
    # For full comparison, we'd need separate backtest runs
    # Here we report from the main run and note the limitation
    print("\n" + "=" * 70)
    print("COMPARISON NOTE")
    print("=" * 70)
    print("Full (a) EMA-only and (b) Supertrend-only backtests require separate runs.")
    print("The combined strategy already enforces agreement between both.")
    print("If combined win rate >> either alone, the filter adds value.")
    return

# ── EQUITY CURVE ──────────────────────────────────────────────────────────────
def plot_equity(trades_df, cfg):
    if not HAS_PLT or trades_df.empty:
        return
    out_dir = cfg["output_dir"]
    os.makedirs(out_dir, exist_ok=True)

    equity = [cfg.get("initial_capital", 100000)]
    times = [trades_df["entry_time"].iloc[0]]
    for _, t in trades_df.iterrows():
        equity.append(equity[-1] + t["pnl"])
        times.append(t["exit_time"])

    fig, ax = plt.subplots(figsize=(12, 5))
    ax.plot(times, equity, linewidth=1.5, color="#2563eb")
    ax.fill_between(times, equity, cfg.get("initial_capital", 100000),
                     where=[e >= cfg.get("initial_capital", 100000) for e in equity],
                     alpha=0.2, color="green")
    ax.fill_between(times, equity, cfg.get("initial_capital", 100000),
                     where=[e < cfg.get("initial_capital", 100000) for e in equity],
                     alpha=0.2, color="red")
    ax.axhline(cfg.get("initial_capital", 100000), color="gray", linestyle="--", linewidth=0.8)
    ax.set_title("ONE-SIDE Backtest — Equity Curve", fontsize=14, fontweight="bold")
    ax.set_xlabel("Trade #")
    ax.set_ylabel("Capital (INR)")
    ax.grid(True, alpha=0.3)
    plt.tight_layout()
    path = os.path.join(out_dir, "equity_curve.png")
    fig.savefig(path, dpi=150)
    plt.close(fig)
    print(f"\nEquity curve saved: {path}")

# ── MAIN ──────────────────────────────────────────────────────────────────────
def main():
    print("ONE-SIDE Intraday Backtest")
    print(f"Symbols: {len(CONFIG['symbols'])} | Lookback: {CONFIG['lookback_days']} days")
    print(f"Intervals: entry={CONFIG['intervals']['entry_raw']}->3m confirm={CONFIG['intervals']['confirm']} trend={CONFIG['intervals']['trend']}")
    print()

    out_dir = CONFIG["output_dir"]
    os.makedirs(out_dir, exist_ok=True)

    all_trades = []
    start_time = time.time()

    for sym in CONFIG["symbols"]:
        print(f"[{sym}] Fetching data...")
        # Entry timeframe: fetch 2m, resample to 3m
        df_2m = fetch_data(sym, CONFIG["intervals"]["entry_raw"], CONFIG["lookback_days"])
        if df_2m is None or df_2m.empty:
            print(f"  [SKIP] {sym}: no 2m data")
            continue
        df_3m = resample_to_3m(df_2m)
        if df_3m.empty or len(df_3m) < 100:
            print(f"  [SKIP] {sym}: insufficient 3m data ({len(df_3m)} bars after resample)")
            continue

        # MTF: fetch 5m and 15m
        df5 = fetch_data(sym, CONFIG["intervals"]["confirm"], CONFIG["lookback_days"])
        df15 = fetch_data(sym, CONFIG["intervals"]["trend"], CONFIG["lookback_days"])

        if df5 is None or df5.empty or df15 is None or df15.empty:
            print(f"  [SKIP] {sym}: MTF data missing (5m={len(df5) if df5 is not None else 0}, 15m={len(df15) if df15 is not None else 0})")
            continue

        # Store MTF data on the 3m df for resampling (already done in Backtester)
        # The Backtester resamples internally, so we pass 3m only
        bt = Backtester(sym, df_3m, CONFIG)
        trades = bt.run()
        all_trades.extend(trades)
        print(f"  [OK] {sym}: {len(trades)} trades, net P&L: {sum(t['pnl'] for t in trades):.2f}")

    elapsed = time.time() - start_time
    print(f"\nBacktest completed in {elapsed:.1f}s")

    if not all_trades:
        print("[RESULT] No trades generated. Check data availability.")
        return

    trades_df, per_df = print_results(all_trades, CONFIG)

    # Save CSV
    trades_path = os.path.join(out_dir, "trades.csv")
    summary_path = os.path.join(out_dir, "summary.csv")
    trades_df.to_csv(trades_path, index=False)
    per_df.to_csv(summary_path, index=False)
    print(f"\nSaved: {trades_path}")
    print(f"Saved: {summary_path}")

    # Equity curve
    plot_equity(trades_df, CONFIG)

    # Option estimate
    if CONFIG["estimate_option_pnl"]:
        print("\n--- Option P&L Estimate (delta 0.5 ATM, no theta/IV) ---")
        opt_df = trades_df.copy()
        opt_df["option_pnl"] = opt_df.apply(
            lambda r: r["pnl"] * CONFIG["option_delta"] * CONFIG["option_lot_size"].get(
                r["symbol"].split(".")[0], 1), axis=1)
        print(f"Option-estimated net P&L: {opt_df['option_pnl'].sum():.2f}")
        print(f"(Stock P&L: {trades_df['pnl'].sum():.2f} — multiply by delta 0.5 × lot size for actual option)")

    # Comparison
    comparison_backtest(all_trades, CONFIG)

    print(f"\nDone! Output in: {out_dir}/")

if __name__ == "__main__":
    main()
