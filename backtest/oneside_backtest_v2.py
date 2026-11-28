"""
ONE-SIDE Intraday Backtest — NSE F&O Stocks v2
================================================
Fixes from v1:
  - Dhan: account closed (Sep 2026) — yfinance only
  - Entry TF: 2m resampled to 3m (yfinance max 2m)
  - Confirm/Trend: 5m / 15m (yfinance 60d)
  - Position sizing: risk 1% of capital, qty = risk / (entry - SL)
  - P&L in rupees + R-multiples
  - Exit reason tracking
  - CALL/PUT split
  - Walk-forward: first 40 days train, last 20 test
  - Comparison: (a) EMA-only (b) ST-only (c) combined (d) combined no-early-exit
"""

import os, sys, math, time, datetime, warnings
warnings.filterwarnings("ignore")

# ── CONFIG ────────────────────────────────────────────────────────────────────
CONFIG = {
    "symbols": [
        "RELIANCE", "HDFCBANK", "ICICIBANK", "SBIN", "INFY", "TCS",
        "AXISBANK", "BAJFINANCE", "LT",
        "KOTAKBANK", "BHARTIARTL", "ITC", "HINDUNILVR", "MARUTI",
        "SUNPHARMA", "WIPRO", "NTPC", "POWERGRID", "TATASTEEL",
        "TATACONSUM",
    ],
    "intervals": {
        "entry_raw": "2m",   # fetch 2m, resample to 3m
        "confirm": "5m",
        "trend": "15m",
    },

    # Indicators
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

    # Position sizing
    "capital": 100000,
    "risk_per_trade_pct": 0.01,  # 1% per trade
    "tick_size": 0.05,

    # Costs
    "commission_pct": 0.0003,
    "slippage_ticks": 1,

    # Option estimate
    "option_delta": 0.5,
    "option_lot_size": {"RELIANCE": 505, "HDFCBANK": 550, "ICICIBANK": 1375, "SBIN": 3000,
                        "INFY": 1200, "TCS": 125, "AXISBANK": 1200, "BAJFINANCE": 250,
                        "LT": 575, "KOTAKBANK": 800, "BHARTIARTL": 2400, "ITC": 5350,
                        "HINDUNILVR": 500, "MARUTI": 100, "SUNPHARMA": 1200, "WIPRO": 3597,
                        "NTPC": 4716, "POWERGRID": 4310, "TATASTEEL": 2125, "TATACONSUM": 2715,
                        "default": 1},
    "estimate_option_pnl": False,

    # Data
    "lookback_days": 60,  # yfinance ~60d for 5m/15m
    "use_dhan": False,

    # Walk-forward
    "wf_train_days": 40,
    "wf_test_days": 20,

    "output_dir": "backtest_output",
}

# ── IMPORTS ───────────────────────────────────────────────────────────────────
import yfinance as yf
import pandas as pd
import numpy as np
import requests

try:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    HAS_PLT = True
except ImportError:
    HAS_PLT = False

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

def round_tick(price):
    return round(price / CONFIG["tick_size"]) * CONFIG["tick_size"]

# ── DATA ──────────────────────────────────────────────────────────────────────
def resample_to_3m(df_2m):
    o = df_2m["open"].resample("3min").first()
    h = df_2m["high"].resample("3min").max()
    l = df_2m["low"].resample("3min").min()
    c = df_2m["close"].resample("3min").last()
    v = df_2m["volume"].resample("3min").sum()
    return pd.DataFrame({"open": o, "high": h, "low": l, "close": c, "volume": v}).dropna()

def resample(df, interval):
    o = df["open"].resample(interval).first()
    h = df["high"].resample(interval).max()
    l = df["low"].resample(interval).min()
    c = df["close"].resample(interval).last()
    v = df["volume"].resample(interval).sum()
    return pd.DataFrame({"open": o, "high": h, "low": l, "close": c, "volume": v}).dropna()

def fetch_data(symbol, interval, days):
    suffix = ".NS"
    try:
        ticker = yf.Ticker(f"{symbol}{suffix}")
        if interval == "2m":
            period = "60d"  # yfinance max for 2m
        else:
            period = f"{min(days, 60)}d"
        df = ticker.history(period=period, interval=interval, auto_adjust=True)
        if df is None or df.empty:
            return None
        if df.index.tzinfo is None:
            df.index = pd.to_datetime(df.index).tz_localize("UTC").tz_convert("Asia/Kolkata")
        else:
            df.index = df.index.tz_convert("Asia/Kolkata")
        df.index.name = "timestamp"
        return df[["Open", "High", "Low", "Close", "Volume"]].rename(columns={
            "Open": "open", "High": "high", "Low": "low", "Close": "close", "Volume": "volume"
        })
    except Exception as e:
        print(f"  [yf] {symbol} {interval}: {e}")
        return None

def prev_day_hl(df_3m):
    dates = sorted(set(to_ist(idx).date() for idx in df_3m.index))
    out = {}
    for i in range(1, len(dates)):
        d = dates[i]
        prev = dates[i - 1]
        day_data = df_3m[df_3m.index.date == prev]
        if not day_data.empty:
            out[d] = (day_data["high"].max(), day_data["low"].min())
    return out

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
    hl2 = (df["high"] + df["low"]) / 2.0
    atr_v = atr(df["high"], df["low"], df["close"], atr_period)
    up = hl2 - mult * atr_v
    dn = hl2 + mult * atr_v
    st_up = up.copy()
    st_dn = dn.copy()
    st_dir = pd.Series(1, index=df.index)

    st_up.iloc[0] = up.iloc[0]
    st_dn.iloc[0] = dn.iloc[0]
    st_dir.iloc[0] = 1

    for i in range(1, len(df)):
        prev_close = df["close"].iloc[i - 1]
        prev_st_up = st_up.iloc[i - 1]
        prev_st_dn = st_dn.iloc[i - 1]
        prev_dir = st_dir.iloc[i - 1]

        if df["close"].iloc[i] > prev_st_up:
            st_up.iloc[i] = max(up.iloc[i], prev_st_up)
        else:
            st_up.iloc[i] = up.iloc[i]

        if df["close"].iloc[i] < prev_st_dn:
            st_dn.iloc[i] = min(dn.iloc[i], prev_st_dn)
        else:
            st_dn.iloc[i] = dn.iloc[i]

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

# ── BACKTESTER ───────────────────────────────────────────────────────────────
class Backtester:
    def __init__(self, symbol, df_3m, df5, df15, pd_hl, cfg, mode="combined"):
        self.symbol = symbol
        self.df = df_3m.copy()
        self.df5 = df5.copy()
        self.df15 = df15.copy()
        self.pd_hl = pd_hl
        self.cfg = cfg
        self.mode = mode  # "combined", "ema_only", "st_only", "combined_no_flip"

        self._compute_indicators()
        self.trades = []
        self.daily_pnl = {}
        self.capital = cfg["capital"]

    def _compute_indicators(self):
        d = self.df
        d["ema_fast"] = ema(d["close"], self.cfg["ema_fast"])
        d["ema_slow"] = ema(d["close"], self.cfg["ema_slow"])
        d["st_line"], d["st_dir"] = supertrend(d, self.cfg["atr_period"], self.cfg["supertrend_mult"])
        d["vol_avg"] = d["volume"].rolling(self.cfg["vol_avg_period"]).mean()

        for dft in [self.df5, self.df15]:
            dft["ema_fast"] = ema(dft["close"], self.cfg["ema_fast"])
            dft["ema_slow"] = ema(dft["close"], self.cfg["ema_slow"])
            dft["st_line"], dft["st_dir"] = supertrend(dft, self.cfg["atr_period"], self.cfg["supertrend_mult"])

    def get_mtf(self, ts):
        try:
            r5 = self.df5.loc[:ts].iloc[-1]
            r15 = self.df15.loc[:ts].iloc[-1]
        except (IndexError, KeyError):
            return None
        if pd.isna(r5.get("ema_fast")) or pd.isna(r15.get("ema_fast")):
            return None
        return {
            "ema_bull_5": r5["ema_fast"] > r5["ema_slow"],
            "st_bull_5": r5["st_dir"] == 1,
            "ema_bull_15": r15["ema_fast"] > r15["ema_slow"],
            "st_bull_15": r15["st_dir"] == 1,
        }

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

            if d != current_date:
                current_date = d
                trades_today = 0
                for ot in open_trades:
                    self._close(ot, row["close"], ts, "EOD")
                open_trades = []

            # Check exits for open trades
            still_open = []
            for ot in open_trades:
                reason = self._check_exit(ot, row, ts, i, idxs)
                if reason:
                    self._close(ot, row["close"], ts, reason)
                else:
                    still_open.append(ot)
            open_trades = still_open

            # Skip non-entry window or max trades
            if not (cfg["entry_start"] <= t < cfg["entry_end"]):
                continue
            if trades_today >= cfg["max_trades_per_stock_per_day"]:
                continue
            if pd.isna(row["ema_fast"]) or pd.isna(row["st_line"]):
                continue

            # MTF filter
            mtf = self.get_mtf(ts)
            if mtf is None:
                continue

            ema_bull_3 = row["ema_fast"] > row["ema_slow"]
            st_bull_3 = row["st_dir"] == 1

            # Mode-specific trend filter
            if self.mode == "combined" or self.mode == "combined_no_flip":
                if not (ema_bull_3 and mtf["ema_bull_5"] and mtf["ema_bull_15"]):
                    continue
                if not (st_bull_3 and mtf["st_bull_5"] and mtf["st_bull_15"]):
                    continue
                if st_bull_3 != ema_bull_3:
                    continue
            elif self.mode == "ema_only":
                if not (ema_bull_3 and mtf["ema_bull_5"] and mtf["ema_bull_15"]):
                    continue
            elif self.mode == "st_only":
                if not (st_bull_3 and mtf["st_bull_5"] and mtf["st_bull_15"]):
                    continue

            # Entry signal: CALL only (long side) — ONE-SIDE
            direction = "CALL"

            # Pullback: close > EMA9, green candle
            if row["close"] <= row["ema_fast"]:
                continue
            if row["close"] <= row["open"]:
                continue

            # Volume
            if pd.isna(row["vol_avg"]) or row["vol_avg"] == 0:
                continue
            if row["volume"] < cfg["vol_mult"] * row["vol_avg"]:
                continue

            # Prev day H/L
            pd_data = self.pd_hl.get(d)
            if pd_data:
                pd_high, pd_low = pd_data
                if pd_high > 0 and (pd_high - row["close"]) / pd_high < cfg["prev_day_pct"]:
                    continue
                if pd_low > 0 and (row["close"] - pd_low) / pd_low < cfg["prev_day_pct"]:
                    continue

            # Position sizing
            sl = self._compute_sl(row, direction, i, idxs)
            if sl >= row["close"]:
                continue
            risk_per_share = row["close"] - sl
            if risk_per_share <= 0:
                continue
            risk_capital = cfg["capital"] * cfg["risk_per_trade_pct"]
            qty = int(risk_capital / risk_per_share)
            if qty <= 0:
                continue

            target = row["close"] + cfg["target_r"] * risk_per_share

            trade = {
                "symbol": self.symbol, "mode": self.mode,
                "date": d.isoformat(),
                "entry_time": ts.isoformat(),
                "direction": direction,
                "entry_price": round_tick(row["close"]),
                "sl": round_tick(sl),
                "target": round_tick(target),
                "qty": qty,
                "risk_per_share": round(risk_per_share, 2),
                "risk_capital": round(risk_capital, 2),
                "exit_price": None,
                "exit_time": None,
                "exit_reason": None,
                "pnl": None,
                "pnl_r": None,
                "lot_size": cfg["option_lot_size"].get(self.symbol, cfg["option_lot_size"]["default"]),
            }
            open_trades.append(trade)
            self.trades.append(trade)
            trades_today += 1

        # Close remaining
        final_price = self.df["close"].iloc[-1]
        final_ts = self.df.index[-1]
        for ot in open_trades:
            self._close(ot, final_price, final_ts, "END_OF_DATA")

        return self.trades

    def _compute_sl(self, row, direction, i, idxs):
        cfg = self.cfg
        st_sl = row["st_line"]
        look = self.df.iloc[max(0, i - cfg["sl_lookback"]):i + 1]
        bar_low = look["low"].min()
        bar_high = look["high"].max()
        if direction == "CALL":
            sl = max(st_sl, bar_low)
            if sl >= row["close"]:
                sl = bar_low
        else:
            sl = min(st_sl, bar_high)
            if sl <= row["close"]:
                sl = bar_high
        return sl

    def _check_exit(self, trade, row, ts, i, idxs):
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
                return "TARGET_2R"
            if self.mode != "combined_no_flip":
                if st == -1 or not ema_bull:
                    return "INDICATOR_EXIT"
        return None

    def _close(self, trade, exit_price, ts, reason):
        direction = trade["direction"]
        entry = trade["entry_price"]
        cfg = self.cfg
        slip = cfg["slippage_ticks"] * cfg["tick_size"]
        if direction == "CALL":
            raw_pnl = (exit_price - entry - slip) * trade["qty"]
        else:
            raw_pnl = (entry - exit_price - slip) * trade["qty"]
        commission = (entry + exit_price) * trade["qty"] * cfg["commission_pct"]
        net_pnl = raw_pnl - commission

        trade["exit_price"] = round_tick(exit_price)
        trade["exit_time"] = ts.isoformat()
        trade["exit_reason"] = reason
        trade["pnl"] = round(net_pnl, 2)
        trade["pnl_r"] = round(net_pnl / trade["risk_capital"], 3) if trade["risk_capital"] > 0 else 0

        self.capital += net_pnl
        d = ist_date(ts)
        self.daily_pnl[d] = self.daily_pnl.get(d, 0) + net_pnl

# ── RUNNER ────────────────────────────────────────────────────────────────────
def run_backtest(symbol, df_3m, df5, df15, pd_hl, cfg, mode="combined"):
    bt = Backtester(symbol, df_3m, df5, df15, pd_hl, cfg, mode)
    trades = bt.run()
    return trades, bt

# ── RESULTS ───────────────────────────────────────────────────────────────────
def _max_dd_pct(pnl_series, capital=None):
    """Max drawdown % on the INR equity curve (capital + running P&L)."""
    if capital is None:
        capital = CONFIG.get("capital", 100000)
    equity = [capital]
    for p in pnl_series:
        equity.append(equity[-1] + p)
    peak = equity[0]
    max_dd = 0.0
    for e in equity:
        if e > peak:
            peak = e
        if peak > 0:
            max_dd = max(max_dd, (peak - e) / peak * 100)
    return round(max_dd, 2)

def analyze(trades, label=""):
    if not trades:
        return {"label": label, "trades": 0}
    df = pd.DataFrame(trades)
    wins = df[df["pnl"] > 0]
    losses = df[df["pnl"] <= 0]
    gross_profit = wins["pnl"].sum() if not wins.empty else 0
    gross_loss = abs(losses["pnl"].sum()) if not losses.empty else 0
    pf = gross_profit / gross_loss if gross_loss > 0 else float("inf")

    # Max drawdown (INR equity from CONFIG capital; a drawdown can never exceed 100% of the peak)
    dd = _max_dd_pct(df["pnl"].astype(float).tolist())

    # Best/worst trade R
    best_r = df["pnl_r"].max()
    worst_r = df["pnl_r"].min()

    # Exit reasons
    reasons = df.groupby("exit_reason").agg(
        count=("pnl", "size"), total_r=("pnl_r", "sum"), avg_r=("pnl_r", "mean")
    ).round(3).to_dict("index")

    # Separate CALL/PUT
    calls = df[df["direction"] == "CALL"]
    puts = df[df["direction"] == "PUT"]

    def _stats(sub):
        if sub.empty:
            return {"trades": 0}
        w = sub[sub["pnl"] > 0]
        l = sub[sub["pnl"] <= 0]
        gp = w["pnl"].sum() if not w.empty else 0
        gl = abs(l["pnl"].sum()) if not l.empty else 0
        return {
            "trades": len(sub),
            "win_rate": round(len(w) / len(sub) * 100, 1),
            "avg_win_r": round(w["pnl_r"].mean(), 3) if not w.empty else 0,
            "avg_loss_r": round(l["pnl_r"].mean(), 3) if not l.empty else 0,
            "profit_factor": round(gp / gl, 2) if gl > 0 else "inf",
            "net_r": round(sub["pnl_r"].sum(), 3),
            "net_pnl": round(sub["pnl"].sum(), 2),
            "max_dd_pct": _max_dd_pct(sub["pnl"].astype(float).tolist()),
        }

    return {
        "label": label,
        "trades": len(df),
        "win_rate": round(len(wins) / len(df) * 100, 1),
        "avg_win_r": round(wins["pnl_r"].mean(), 3) if not wins.empty else 0,
        "avg_loss_r": round(losses["pnl_r"].mean(), 3) if not losses.empty else 0,
        "profit_factor": round(pf, 2) if pf != float("inf") else "inf",
        "net_r": round(df["pnl_r"].sum(), 3),
        "net_pnl": round(df["pnl"].sum(), 2),
        "max_dd_pct": round(dd, 2),
        "best_r": round(best_r, 3),
        "worst_r": round(worst_r, 3),
        "call_stats": _stats(calls),
        "put_stats": _stats(puts),
        "exit_reasons": reasons,
    }

def print_results(results):
    r = results
    print(f"\n{'='*70}")
    print(f"  {r['label']}")
    print(f"{'='*70}")
    print(f"  Total trades : {r['trades']}")
    print(f"  Win rate     : {r['win_rate']}%")
    print(f"  Avg win R    : {r['avg_win_r']}  |  Avg loss R: {r['avg_loss_r']}")
    print(f"  Profit factor: {r['profit_factor']}")
    print(f"  Net R        : {r['net_r']}  |  Net P&L: Rs {r['net_pnl']}")
    print(f"  Max DD %     : {r['max_dd_pct']}%")
    print(f"  Best trade R : {r['best_r']}  |  Worst: {r['worst_r']}")
    print(f"\n  --- CALL (long) ---")
    cs = r["call_stats"]
    if cs.get("trades", 0) > 0:
        print(f"  Trades: {cs['trades']} | WR: {cs['win_rate']}% | PF: {cs['profit_factor']} | Net R: {cs['net_r']} | Net P&L: Rs {cs['net_pnl']}")
    else:
        print("  No CALL trades")
    print(f"\n  --- PUT (short) ---")
    ps = r["put_stats"]
    if ps.get("trades", 0) > 0:
        print(f"  Trades: {ps['trades']} | WR: {ps['win_rate']}% | PF: {ps['profit_factor']} | Net R: {ps['net_r']} | Net P&L: Rs {ps['net_pnl']}")
    else:
        print("  No PUT trades (expected — ONE-SIDE = longs only)")

    print(f"\n  --- Exit Reasons ---")
    for reason, stats in r["exit_reasons"].items():
        print(f"  {reason:20s}: {stats['count']:4d} trades | total R: {stats['total_r']:+.2f} | avg R: {stats['avg_r']:+.3f}")

# ── MAIN ──────────────────────────────────────────────────────────────────────
def main():
    print("ONE-SIDE Intraday Backtest v2")
    print(f"Symbols: {len(CONFIG['symbols'])} | Lookback: {CONFIG['lookback_days']}d")
    print(f"Walk-forward: {CONFIG['wf_train_days']}d train / {CONFIG['wf_test_days']}d test")
    print(f"Capital: Rs {CONFIG['capital']:,} | Risk/trade: {CONFIG['risk_per_trade_pct']*100:.1f}%")
    print()

    out_dir = CONFIG["output_dir"]
    os.makedirs(out_dir, exist_ok=True)

    # Fetch data for all symbols
    stock_data = {}
    for sym in CONFIG["symbols"]:
        print(f"[{sym}] Fetching 2m/5m/15m...")
        df_2m = fetch_data(sym, CONFIG["intervals"]["entry_raw"], CONFIG["lookback_days"])
        if df_2m is None or df_2m.empty:
            print(f"  [SKIP] no 2m data"); continue
        df_3m = resample_to_3m(df_2m)
        if df_3m.empty or len(df_3m) < 100:
            print(f"  [SKIP] insufficient 3m ({len(df_3m)})"); continue

        df5 = fetch_data(sym, CONFIG["intervals"]["confirm"], CONFIG["lookback_days"])
        df15 = fetch_data(sym, CONFIG["intervals"]["trend"], CONFIG["lookback_days"])
        if df5 is None or df5.empty or df15 is None or df15.empty:
            print(f"  [SKIP] MTF missing (5m={len(df5) if df5 is not None else 0}, 15m={len(df15) if df15 is not None else 0})"); continue

        pd_hl = prev_day_hl(df_3m)
        stock_data[sym] = {"df_3m": df_3m, "df5": df5, "df15": df15, "pd_hl": pd_hl}
        print(f"  [OK] 3m={len(df_3m)} bars, 5m={len(df5)}, 15m={len(df15)}")

    if not stock_data:
        print("[FATAL] No data fetched. Exiting."); return

    # Split into train/test by date
    all_dates = sorted(set(d for s in stock_data.values() for d in
                           [to_ist(idx).date() for idx in s["df_3m"].index]))
    if len(all_dates) < CONFIG["wf_train_days"] + CONFIG["wf_test_days"]:
        print(f"[WARN] Only {len(all_dates)} days available, using all for train+test")
        split_idx = max(1, len(all_dates) - CONFIG["wf_test_days"])
    else:
        split_idx = CONFIG["wf_train_days"]

    train_dates = set(all_dates[:split_idx])
    test_dates = set(all_dates[split_idx:])

    modes = ["combined", "ema_only", "st_only", "combined_no_flip"]
    periods = {"train": train_dates, "test": test_dates}
    all_results = {}
    all_trades = []

    for period_name, valid_dates in periods.items():
        print(f"\n{'='*70}")
        print(f"  PERIOD: {period_name.upper()} ({len(valid_dates)} days)")
        print(f"{'='*70}")
        period_results = {}

        for mode in modes:
            print(f"\n  --- Mode: {mode} ---")
            mode_trades = []

            for sym, data in stock_data.items():
                df_3m = data["df_3m"]
                df5 = data["df5"]
                df15 = data["df15"]
                pd_hl = data["pd_hl"]

                # Filter to period
                mask = df_3m.index.map(lambda idx: to_ist(idx).date() in valid_dates)
                df_3m_p = df_3m[mask]
                if df_3m_p.empty:
                    continue

                # Filter MTF to period + buffer
                buf_start = min(valid_dates) - datetime.timedelta(days=5)
                buf_end = max(valid_dates) + datetime.timedelta(days=5)
                mask5 = df5.index.map(lambda idx: buf_start <= to_ist(idx).date() <= buf_end)
                mask15 = df15.index.map(lambda idx: buf_start <= to_ist(idx).date() <= buf_end)
                df5_p = df5[mask5]
                df15_p = df15[mask15]
                if df5_p.empty or df15_p.empty:
                    continue

                trades, bt = run_backtest(sym, df_3m_p, df5_p, df15_p, pd_hl, CONFIG, mode)
                mode_trades.extend(trades)

            res = analyze(mode_trades, f"{period_name}/{mode}")
            print_results(res)
            period_results[mode] = res
            all_trades.extend([{**t, "period": period_name} for t in mode_trades])

        all_results[period_name] = period_results

    # ── SAVE CSV ──────────────────────────────────────────────────────────────
    if all_trades:
        trades_df = pd.DataFrame(all_trades)
        trades_path = os.path.join(out_dir, "trades.csv")
        trades_df.to_csv(trades_path, index=False)
        print(f"\nSaved: {trades_path} ({len(trades_df)} rows)")

        # Exit reasons summary
        exit_rows = []
        for period in ["train", "test"]:
            for mode in modes:
                pt = trades_df[(trades_df["period"] == period) & (trades_df["mode"] == mode)]
                if pt.empty: continue
                for reason, grp in pt.groupby("exit_reason"):
                    exit_rows.append({
                        "period": period, "mode": mode, "exit_reason": reason,
                        "count": len(grp),
                        "total_pnl": round(grp["pnl"].sum(), 2),
                        "total_r": round(grp["pnl_r"].sum(), 3),
                        "avg_r": round(grp["pnl_r"].mean(), 3),
                    })
        exit_df = pd.DataFrame(exit_rows)
        exit_path = os.path.join(out_dir, "exit_reasons.csv")
        exit_df.to_csv(exit_path, index=False)
        print(f"Saved: {exit_path}")

        # Comparison table
        comp_rows = []
        for period in ["train", "test"]:
            for mode in modes:
                r = all_results.get(period, {}).get(mode, {})
                if not r: continue
                comp_rows.append({
                    "period": period, "mode": mode,
                    "trades": r.get("trades", 0),
                    "win_rate_pct": r.get("win_rate", 0),
                    "avg_win_r": r.get("avg_win_r", 0),
                    "avg_loss_r": r.get("avg_loss_r", 0),
                    "profit_factor": r.get("profit_factor", "—"),
                    "net_r": r.get("net_r", 0),
                    "net_pnl_inr": r.get("net_pnl", 0),
                    "max_dd_pct": r.get("max_dd_pct", 0),
                })
        comp_df = pd.DataFrame(comp_rows)
        comp_path = os.path.join(out_dir, "comparison.csv")
        comp_df.to_csv(comp_path, index=False)
        print(f"Saved: {comp_path}")

        # Summary per stock
        summary_rows = []
        for sym in CONFIG["symbols"]:
            st = trades_df[trades_df["symbol"] == sym]
            if st.empty: continue
            for period in ["train", "test"]:
                for mode in modes:
                    sp = st[(st["period"] == period) & (st["mode"] == mode)]
                    if sp.empty: continue
                    w = sp[sp["pnl"] > 0]
                    l = sp[sp["pnl"] <= 0]
                    summary_rows.append({
                        "symbol": sym, "period": period, "mode": mode,
                        "trades": len(sp),
                        "win_rate": round(len(w)/len(sp)*100, 1) if len(sp) > 0 else 0,
                        "net_pnl": round(sp["pnl"].sum(), 2),
                        "net_r": round(sp["pnl_r"].sum(), 3),
                    })
        sum_df = pd.DataFrame(summary_rows)
        sum_path = os.path.join(out_dir, "summary.csv")
        sum_df.to_csv(sum_path, index=False)
        print(f"Saved: {sum_path}")

    # ── EQUITY CURVE ──────────────────────────────────────────────────────────
    if HAS_PLT and all_trades:
        plot_equity(all_trades, out_dir)

    # ── FINAL COMPARISON TABLE ────────────────────────────────────────────────
    print(f"\n{'='*70}")
    print("FINAL COMPARISON TABLE")
    print(f"{'='*70}")
    header = f"{'Period':<8} {'Mode':<22} {'Trades':>6} {'WR%':>7} {'AvgWinR':>9} {'AvgLossR':>9} {'PF':>7} {'NetR':>8} {'NetRs':>10} {'MaxDD%':>8}"
    print(header)
    print("-" * 95)
    for period in ["train", "test"]:
        for mode in modes:
            r = all_results.get(period, {}).get(mode, {})
            if not r: continue
            pf_str = str(r.get("profit_factor", "—"))
            print(f"{period:<8} {mode:<22} {r.get('trades',0):>6} {r.get('win_rate',0):>7.1f} "
                  f"{r.get('avg_win_r',0):>9.3f} {r.get('avg_loss_r',0):>9.3f} {pf_str:>7} "
                  f"{r.get('net_r',0):>8.3f} {r.get('net_pnl',0):>10.2f} {r.get('max_dd_pct',0):>8.2f}")

    print(f"\nAll output in: {out_dir}/")

def plot_equity(all_trades, out_dir):
    combined = [t for t in all_trades if t["mode"] == "combined"]
    if not combined:
        return
    df = pd.DataFrame(combined)
    eq = [CONFIG["capital"]]
    for _, t in df.iterrows():
        eq.append(eq[-1] + t["pnl"])

    fig, ax = plt.subplots(figsize=(12, 5))
    ax.plot(eq, linewidth=1.5, color="#2563eb")
    ax.axhline(CONFIG["capital"], color="gray", linestyle="--", linewidth=0.8)
    ax.fill_between(range(len(eq)), eq, CONFIG["capital"],
                     where=[e >= CONFIG["capital"] for e in eq], alpha=0.15, color="green")
    ax.fill_between(range(len(eq)), eq, CONFIG["capital"],
                     where=[e < CONFIG["capital"] for e in eq], alpha=0.15, color="red")
    ax.set_title("ONE-SIDE Backtest v2 — Equity Curve (combined mode)", fontsize=13, fontweight="bold")
    ax.set_xlabel("Trade #")
    ax.set_ylabel("Capital (INR)")
    ax.grid(True, alpha=0.3)
    plt.tight_layout()
    path = os.path.join(out_dir, "equity_curve.png")
    fig.savefig(path, dpi=150)
    plt.close(fig)
    print(f"Equity curve: {path}")

if __name__ == "__main__":
    main()
