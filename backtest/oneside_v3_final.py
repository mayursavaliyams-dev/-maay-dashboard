"""
ONE-SIDE intraday strategy — FINAL backtest (v3)
=================================================
Data: LOCAL Dhan OFFICIAL 1-min bars, 12 months (bt-data/ema-st-12m/, 20 stocks,
      2025-11-14 -> 2026-11-13, ~91,600 min each). 3m/5m/15m built by resampling.
      (yfinance's 2m/60-day depth — the v1/v2 flaw — is NOT used.)

No look-ahead:
  - a 3-min bar is decided at its CLOSE (the bar's end time).
  - the 5m/15m filter sees only HIGHER-TF bars whose END is <= the 3m bar end.
  - exits read only just-closed 3-min bars; a trade first checked on the bar
    AFTER its entry bar.

Strategy (user spec):
  EMA 9/21 + Supertrend(ATR10 x 3.0) on 3m/5m/15m.
  CALL: ST green + EMA9>EMA21 on all 3 TFs, pull-back to EMA9, green close
        above EMA9, volume > 1.2x 20-bar avg.
  PUT : exact opposite.
  No trade when ST and EMAs disagree (combined mode only).
  SL: Supertrend line or 3-bar low/high, tighter of the two (fallback to the
      3-bar extreme if the ST line sits at/through the entry price).
  Target: 2R. Modes a-c also exit on ST flip or opposite EMA cross.
  Entries 09:30-14:30 IST (3m bar end 09:18..14:30 window), force close on the
  3m bar ending 15:12 (first 3m close at/after 15:10), max 3 entries/stock/day.
  Skip a CALL if price is within 0.3% of prev day high, PUT if within 0.3% of
  prev day low (against the trade).

Modes (same metrics, both periods):
  a) ema_only         b) st_only         c) combined
  d) combined_no_flip = combined, exits ONLY at SL / 2R target / 15:10

Position sizing: risk 1% of 100,000 per trade, qty = risk / (entry - SL).
Costs: 0.03% per side + 1 tick (0.05) slippage per side.
Option estimate: INR P&L x 0.5 (delta-0.5 ATM); theta/IV NOT modeled.

Walk-forward: TRAIN 2025-11-14..2026-07-13 (8 months) / TEST 2026-07-14..11-13
(4 months). No weekday/per-stock filters anywhere — tables are reported only,
and buckets with n < 50 are flagged, not used.

Outputs -> backtest/backtest_output/: trades.csv, comparison.csv,
exit_reasons.csv, summary.csv, tod_weekday.csv, equity_curve.png
"""

import os, time, gzip, json, math, warnings, datetime
warnings.filterwarnings("ignore")

CFG = {
    "root":       r"C:\Users\Admin\Downloads\Expiry-Friday-5x",
    "data_dir":   "bt-data/ema-st-12m",
    "out_dir":    "backtest/backtest_output",
    "symbols": ["RELIANCE","HDFCBANK","ICICIBANK","SBIN","INFY","TCS",
                "AXISBANK","BAJFINANCE","LT","KOTAKBANK","BHARTIARTL","ITC",
                "HINDUNILVR","MARUTI","SUNPHARMA","WIPRO","NTPC","POWERGRID",
                "TATASTEEL","TATACONSUM"],
    "ema_fast": 9, "ema_slow": 21,
    "st_atr": 10, "st_mult": 3.0,
    "vol_avg": 20, "vol_mult": 1.2,
    "sl_lookback": 3,
    "target_r": 2.0,
    "prev_day_pct": 0.003,
    "max_trades_day": 3,
    "entry_start": "09:30", "entry_end": "14:30", "force_close": "15:12",
    "capital": 100000, "risk_pct": 0.01,
    "commission_pct": 0.0003, "slippage_tick": 0.05,
    "option_delta": 0.5,
    "train_until": "2026-07-13",
}
MODES = ["ema_only", "st_only", "combined", "combined_no_flip"]
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))

import pandas as pd
import numpy as np

# ── data + indicators ─────────────────────────────────────────────────────────
def load_1m(sym):
    p = os.path.join(CFG["root"], CFG["data_dir"], f"{sym}.json.gz")
    raw = json.load(gzip.open(p, "rt"))
    df = pd.DataFrame(raw, columns=["ts","open","high","low","close","volume"])
    df["ts"] = pd.to_datetime(df["ts"], unit="ms", utc=True).dt.tz_convert(IST)
    df = df.set_index("ts").astype(float)
    return df

def hhmm(s):
    h, m = map(int, s.split(":")); return h*60 + m

def resample(df1, minutes):
    agg = {"open":"first","high":"max","low":"min","close":"last","volume":"sum"}
    r = df1.resample(f"{minutes}min").agg(agg)
    r = r.dropna(subset=["close"])
    r["bar_end"] = r.index + pd.Timedelta(minutes=minutes)
    return r

def ema(s, n):
    return s.ewm(span=n, adjust=False).mean()

def atr(h, l, c, n):
    pc = c.shift(1)
    tr = pd.concat([h - l, (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1)
    return tr.ewm(span=n, adjust=False).mean()

def supertrend(df, n, mult):
    h, l, c = df["high"], df["low"], df["close"]
    a = atr(h, l, c, n)
    hl2 = (h + l) / 2
    ub, lb = hl2 - mult*a, hl2 + mult*a
    fub, flb = ub.copy(), lb.copy()
    direction = np.ones(len(df), dtype=np.int8)
    for i in range(1, len(df)):
        cv1, cu, cl = c.iloc[i-1], fub.iloc[i-1], flb.iloc[i-1]
        fub.iloc[i] = min(ub.iloc[i], cu) if cv1 > cu else ub.iloc[i]
        flb.iloc[i] = max(lb.iloc[i], cl) if cv1 < cl else lb.iloc[i]
        if direction[i-1] == 1:
            direction[i] = -1 if c.iloc[i] < flb.iloc[i] else 1
        else:
            direction[i] = 1 if c.iloc[i] > fub.iloc[i] else -1
    line = np.where(direction == 1, fub.values, flb.values)
    return pd.Series(line, index=df.index), pd.Series(direction, index=df.index)

def prep_symbol(sym):
    """All heavy per-symbol work ONCE; the 4 modes only re-run the trade loop."""
    df1 = load_1m(sym)
    d3, d5, d15 = resample(df1, 3), resample(df1, 5), resample(df1, 15)
    for d in (d3, d5, d15):
        d["ef"] = ema(d["close"], CFG["ema_fast"])
        d["es"] = ema(d["close"], CFG["ema_slow"])
        d["stl"], d["std"] = supertrend(d, CFG["st_atr"], CFG["st_mult"])
    d3["vma"] = d3["volume"].rolling(CFG["vol_avg"], min_periods=CFG["vol_avg"]).mean()

    # HTF state visible at each 3m bar END: only bars with bar_end <= 3m end
    ends = (d3.index + pd.Timedelta(minutes=3)).values
    def asof(series, bars):
        right = pd.DataFrame({"t": bars["bar_end"].values, "s": series.values})
        j = pd.merge_asof(pd.DataFrame({"t": ends}), right, direction="backward")
        return j["s"].fillna(0.0).values

    st5b  = asof(d5["std"].astype(float), d5);  e5b = asof((d5["ef"] > d5["es"]).astype(float), d5)
    st15b = asof(d15["std"].astype(float), d15); e15b = asof((d15["ef"] > d15["es"]).astype(float), d15)

    day_hl = df1.groupby(df1.index.date).agg({"high":"max","low":"min"})
    uniq = sorted(day_hl.index)
    prev_hl = {uniq[i]: (day_hl.loc[uniq[i-1], "high"], day_hl.loc[uniq[i-1], "low"])
               for i in range(1, len(uniq))}

    return {
        "sym": sym, "d3": d3,
        "o": d3["open"].values, "c": d3["close"].values,
        "h": d3["high"].values, "l": d3["low"].values,
        "ef": d3["ef"].values, "es": d3["es"].values,
        "stl": d3["stl"].values, "std": d3["std"].values,
        "vma": d3["vma"].values, "vol": d3["volume"].values,
        "st5": st5b, "e5": e5b, "st15": st15b, "e15": e15b,
        "idx": d3.index, "prev_hl": prev_hl,
    }

def run_mode(P, mode):
    g = CFG
    o, c, h, l = P["o"], P["c"], P["h"], P["l"]
    ef, es, stl, std, vma, vol = P["ef"], P["es"], P["stl"], P["std"], P["vma"], P["vol"]
    st5, e5, st15, e15 = P["st5"], P["e5"], P["st15"], P["e15"]
    idx, prev_hl = P["idx"], P["prev_hl"]
    n = len(idx)
    day_of = idx.date
    min_of = idx.hour.to_numpy()*60 + idx.minute.to_numpy() + 3   # bar END minute

    ent0, ent1, fc = hhmm(g["entry_start"]), hhmm(g["entry_end"]), hhmm(g["force_close"])
    allow_early = mode != "combined_no_flip"
    risk = g["capital"] * g["risk_pct"]
    tick, comm = g["slippage_tick"], g["commission_pct"]
    lb = g["sl_lookback"]

    trades = []
    open_t = []
    day_cnt = {}

    for i in range(lb, n):
        # ── manage open trades on this just-closed bar (not on the entry bar) ──
        for t in list(open_t):
            if t["i"] == i:
                continue
            side, e_, sl, tgt, qty = t["side"], t["entry"], t["sl"], t["tgt"], t["qty"]
            px, reason = None, None
            if side == "CALL":
                if l[i] <= sl:
                    px, reason = sl, "SL_HIT"
                elif h[i] >= tgt:
                    px, reason = tgt, "TARGET_2R"
                elif allow_early and std[i] == -1:
                    px, reason = c[i], "SUPERTREND_FLIP"
                elif allow_early and ef[i] < es[i]:
                    px, reason = c[i], "EMA_CROSS"
            else:
                if h[i] >= sl:
                    px, reason = sl, "SL_HIT"
                elif l[i] <= tgt:
                    px, reason = tgt, "TARGET_2R"
                elif allow_early and std[i] == 1:
                    px, reason = c[i], "SUPERTREND_FLIP"
                elif allow_early and ef[i] > es[i]:
                    px, reason = c[i], "EMA_CROSS"
            if px is None and min_of[i] >= fc:
                px, reason = c[i], "FORCE_CLOSE_1510"
            if px is not None:
                px -= tick
                raw = (px - e_)*qty if side == "CALL" else (e_ - px)*qty
                pnl = raw - (e_ + px + tick)*qty*comm
                trades.append({
                    "symbol": P["sym"], "mode": mode, "date": str(day_of[i]),
                    "entry_time": idx[t["i"]].isoformat(), "exit_time": idx[i].isoformat(),
                    "side": side, "entry": round(e_,2), "sl": round(sl,2), "target": round(tgt,2),
                    "exit": round(px,2), "qty": qty, "exit_reason": reason,
                    "pnl_inr": round(pnl,2), "pnl_r": round(pnl/risk,3),
                    "day_of_week": idx[t["i"]].strftime("%A"), "hour": int(idx[t["i"]].hour),
                })
                open_t.remove(t)

        if min_of[i] >= fc:
            day_cnt = {}
            continue
        if not (ent0 <= min_of[i] <= ent1):
            continue
        d = day_of[i]
        if day_cnt.get(d, 0) >= g["max_trades_day"]:
            continue
        if not (np.isfinite(ef[i]) and np.isfinite(std[i]) and np.isfinite(vma[i]) and vma[i] > 0):
            continue

        bull = ef[i] > es[i] and e5[i] == 1 and e15[i] == 1
        bear = ef[i] < es[i] and e5[i] == 0 and e15[i] == 0
        stb  = std[i] == 1 and st5[i] == 1 and st15[i] == 1
        sts  = std[i] == -1 and st5[i] == 0 and st15[i] == 0

        # entry side, per mode:
        #   ema_only -> EMA agreement  3/5/15m;  st_only -> ST agreement 3/5/15m
        #   combined AND combined_no_flip -> BOTH (d differs only in its exits)
        if mode == "combined_no_flip":
            want_call = bull and stb
            want_put  = bear and sts
        elif mode == "combined":
            want_call = bull and stb
            want_put  = bear and sts
        elif mode == "ema_only":
            want_call = bull
            want_put  = bear
        else:  # st_only
            want_call = stb
            want_put  = sts

        pv = prev_hl.get(d)
        vol_ok = vol[i] > g["vol_mult"] * vma[i]
        lo3, hi3 = l[i-lb+1:i+1].min(), h[i-lb+1:i+1].max()

        if want_call and vol_ok and c[i] > o[i] and l[i] <= ef[i] and c[i] > ef[i]:
            near_high = pv is not None and pv[0] > 0 and (pv[0] - c[i]) / c[i] < g["prev_day_pct"]
            sl_c = max(stl[i], lo3)
            if sl_c >= c[i]: sl_c = lo3
            if not near_high and sl_c < c[i]:
                qty = int(risk / (c[i] - sl_c))
                if qty > 0:
                    open_t.append({"side":"CALL","i":i,"entry":c[i],"sl":sl_c,
                                   "tgt":c[i] + g["target_r"]*(c[i]-sl_c), "qty":qty})
                    day_cnt[d] = day_cnt.get(d, 0) + 1

        if want_put and vol_ok and c[i] < o[i] and h[i] >= ef[i] and c[i] < ef[i]:
            near_low = pv is not None and pv[1] > 0 and (c[i] - pv[1]) / c[i] < g["prev_day_pct"]
            sl_p = min(stl[i], hi3)
            if sl_p <= c[i]: sl_p = hi3
            if not near_low and sl_p > c[i]:
                qty = int(risk / (sl_p - c[i]))
                if qty > 0:
                    open_t.append({"side":"PUT","i":i,"entry":c[i],"sl":sl_p,
                                   "tgt":c[i] - g["target_r"]*(sl_p-c[i]), "qty":qty})
                    day_cnt[d] = day_cnt.get(d, 0) + 1

    # end of data: close leftovers at the last close (flagged END_OF_DATA)
    if open_t:
        i = n - 1
        for t in open_t:
            px = c[i] - tick
            raw = (px - t["entry"])*t["qty"] if t["side"]=="CALL" else (t["entry"] - px)*t["qty"]
            pnl = raw - (t["entry"] + px + tick)*t["qty"]*comm
            trades.append({
                "symbol": P["sym"], "mode": mode, "date": str(day_of[i]),
                "entry_time": idx[t["i"]].isoformat(), "exit_time": idx[i].isoformat(),
                "side": t["side"], "entry": round(t["entry"],2), "sl": round(t["sl"],2),
                "target": round(t["tgt"],2), "exit": round(px,2), "qty": t["qty"],
                "exit_reason": "END_OF_DATA", "pnl_inr": round(pnl,2),
                "pnl_r": round(pnl/risk,3),
                "day_of_week": idx[t["i"]].strftime("%A"), "hour": int(idx[t["i"]].hour),
            })
    return trades

# ── metrics ────────────────────────────────────────────────────────────────────
def stats(trs, capital=None):
    if not trs: return None
    df = pd.DataFrame(trs)
    w = df[df.pnl_inr > 0]; lo = df[df.pnl_inr <= 0]
    gp, gl = w.pnl_inr.sum(), abs(lo.pnl_inr.sum())
    eq, peak, mdd = [capital or CFG["capital"]], None, 0.0
    for p in df.sort_values("exit_time")["pnl_inr"]:
        eq.append(eq[-1] + p)
    for v in eq:
        peak = v if peak is None or v > peak else peak
        mdd = max(mdd, min(100.0, (peak - v)/peak*100) if peak > 0 else 0.0)
    daily = df.groupby("date")["pnl_inr"].sum()
    s = {
        "trades": len(df),
        "win_rate_pct": round(100*len(w)/len(df), 1),
        "avg_win_inr": round(w.pnl_inr.mean(), 2) if len(w) else 0.0,
        "avg_loss_inr": round(lo.pnl_inr.mean(), 2) if len(lo) else 0.0,
        "avg_win_r": round(w.pnl_r.mean(), 3) if len(w) else 0.0,
        "avg_loss_r": round(lo.pnl_r.mean(), 3) if len(lo) else 0.0,
        "profit_factor": round(gp/gl, 2) if gl > 0 else float("inf"),
        "net_pnl_inr": round(df.pnl_inr.sum(), 2),
        "net_r": round(df.pnl_r.sum(), 2),
        "max_dd_pct": round(mdd, 2),
        "best_day": str(daily.idxmax()) if len(daily) else None,
        "worst_day": str(daily.idxmin()) if len(daily) else None,
    }
    s["opt_est_inr"] = round(s["net_pnl_inr"] * CFG["option_delta"], 2)   # delta 0.5, theta/IV not modeled
    return s

def main():
    t0 = time.time()
    out = os.path.join(CFG["root"], CFG["out_dir"])
    os.makedirs(out, exist_ok=True)

    all_tr = []
    for sym in CFG["symbols"]:
        P = prep_symbol(sym)
        k = len(P["idx"])
        for m in MODES:
            tr = run_mode(P, m)
            for t in tr:
                t["period"] = "train" if t["date"] <= CFG["train_until"] else "test"
            all_tr.extend(tr)
        print(f"  {sym:12} ~{k//3//120:3d}d   {len(all_tr):5d} trades total   ({time.time()-t0:5.0f}s)")

    df = pd.DataFrame(all_tr)
    df.to_csv(os.path.join(out, "trades.csv"), index=False)

    comp_rows = []
    for p in ("train","test"):
        for m in MODES:
            s = stats(df[(df["period"]==p)&(df["mode"]==m)].to_dict("records"))
            if s: comp_rows.append({"period":p,"mode":m,**s})
            else: comp_rows.append({"period":p,"mode":m,"trades":0})
    comp = pd.DataFrame(comp_rows)
    comp.to_csv(os.path.join(out, "comparison.csv"), index=False)

    er = df.groupby(["period","mode","exit_reason"]).agg(
        n=("pnl_inr","size"), total_r=("pnl_r","sum"), total_inr=("pnl_inr","sum")).reset_index()
    er["avg_r"] = (er.total_r/er.n).round(3)
    er.round(3).to_csv(os.path.join(out, "exit_reasons.csv"), index=False)

    sr = []
    for m in MODES:
        for sym in CFG["symbols"]:
            s = stats(df[(df["period"]=="test")&(df["mode"]==m)&(df["symbol"]==sym)].to_dict("records"))
            if s: sr.append({"symbol":sym,"mode":m,**{k:v for k,v in s.items()}})
    pd.DataFrame(sr).to_csv(os.path.join(out, "summary.csv"), index=False)

    cc = df[(df["period"]=="test")&(df["mode"]=="combined")]
    def wr(sub):
        if sub.empty: return {"n":0,"win_rate_pct":None,"avg_r":None}
        w = sub[sub.pnl_inr>0]
        return {"n":len(sub),"win_rate_pct":round(100*len(w)/len(sub),1),"avg_r":round(sub.pnl_r.mean(),3)}
    tod = pd.DataFrame([dict(bucket=f"{h:02d}:00",**wr(cc[cc.hour==h]),
                             note=("LOW-N (<50, informational only)" if 0 < wr(cc[cc.hour==h])["n"] < 50 else ""))
                        for h in range(9,15)])
    wd = pd.DataFrame([dict(weekday=d, **wr(cc[cc.day_of_week==d]),
                            note=("LOW-N (<50, informational only)" if 0 < wr(cc[cc.day_of_week==d])["n"] < 50 else ""))
                       for d in ["Monday","Tuesday","Wednesday","Thursday","Friday"]])
    pd.concat([tod, wd], ignore_index=True).to_csv(os.path.join(out, "tod_weekday.csv"), index=False)

    # equity curve PNG — 2 (periods) x 4 (modes)
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, axes = plt.subplots(2, 4, figsize=(18, 6.5))
    for j, p in enumerate(("train","test")):
        for k_, m in enumerate(MODES):
            ax = axes[j][k_]
            s = df[(df["period"]==p)&(df["mode"]==m)].sort_values("exit_time")
            eq = np.concatenate([[CFG["capital"]], CFG["capital"] + s.pnl_inr.cumsum().values]) if len(s) else np.array([CFG["capital"]])
            ax.plot(eq, lw=1.1)
            ax.axhline(CFG["capital"], color="grey", lw=0.6, ls="--")
            ax.fill_between(range(len(eq)), eq, CFG["capital"], where=eq>=CFG["capital"], alpha=0.08, color="green")
            ax.fill_between(range(len(eq)), eq, CFG["capital"], where=eq<CFG["capital"], alpha=0.12, color="red")
            ax.set_title(f"{p} / {m}   net {s.pnl_inr.sum():+,.0f}", fontsize=9)
            ax.set_xlabel("trade #", fontsize=8); ax.set_ylabel("equity", fontsize=8)
            ax.grid(alpha=0.25)
    fig.suptitle("ONE-SIDE v3 — equity curves (1% risk of 100,000 / trade, Dhan 1-min x 12 months, 20 NSE F&O stocks)", fontsize=11)
    fig.tight_layout()
    fig.savefig(os.path.join(out, "equity_curve.png"), dpi=130)
    plt.close(fig)

    # ── report ──
    pd.set_option("display.width", 250)
    cols = ["period","mode","trades","win_rate_pct","avg_win_r","avg_loss_r",
            "profit_factor","net_r","net_pnl_inr","opt_est_inr","max_dd_pct","best_day","worst_day"]
    print("\n=== COMPARISON (a EMA-only / b ST-only / c combined / d combined no-early-exit) ===")
    print(comp[cols].to_string(index=False))
    print("\n=== EXIT REASONS (all periods, by mode) ===")
    er2 = df.groupby(["mode","exit_reason"]).agg(
        n=("pnl_inr","size"), total_r=("pnl_r","sum"), total_inr=("pnl_inr","sum")).round(2)
    er2["avg_r"] = (er2.total_r/er2.n).round(3)
    print(er2.to_string())
    print("\n=== TIME-OF-DAY + WEEKDAY (test period, combined) ===")
    print(tod.to_string(index=False)); print(); print(wd.to_string(index=False))
    print(f"\nDone in {time.time()-t0:.0f}s. Output: {out}")

if __name__ == "__main__":
    main()
