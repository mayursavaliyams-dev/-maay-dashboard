"""
recalc_from_csv.py — rebuild the result tables from the saved trades.csv.
Why: the first v2 run had a buggy MaxDD calc (R-based, could show 12439%).
This re-reads the trades as-is (no data re-download, no re-backtest) and
rewrites comparison.csv / exit_reasons.csv / summary.csv with a proper
INR-equity max-drawdown, plus prints the diagnosis tables.
"""
import os, sys, io, csv

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "backtest_output")
TRADES = os.path.join(OUT, "trades.csv")
CAPITAL = 100000

def max_dd_pct(pnls):
    eq, peak, dd = CAPITAL, CAPITAL, 0.0
    for p in pnls:
        eq += p
        peak = max(peak, eq)
        dd = max(dd, (peak - eq) / peak * 100 if peak > 0 else 0.0)
    return round(dd, 2)

def main():
    with open(TRADES, newline="", encoding="utf-8", errors="replace") as f:
        rows = list(csv.DictReader(f))
    print(f"Loaded {len(rows)} trades from {TRADES}")

    modes = ["combined", "ema_only", "st_only", "combined_no_flip"]
    periods = ["train", "test"]

    def stat_block(sub):
        n = len(sub)
        if n == 0:
            return None
        wins = [t for t in sub if float(t["pnl"]) > 0]
        losses = [t for t in sub if float(t["pnl"]) <= 0]
        gp = sum(float(t["pnl"]) for t in wins)
        gl = abs(sum(float(t["pnl"]) for t in losses))
        pnls = [float(t["pnl"]) for t in sub]
        rs = [float(t["pnl_r"]) for t in sub]
        return {
            "trades": n,
            "win_rate_pct": round(100 * len(wins) / n, 1),
            "avg_win_r": round(sum(float(t["pnl_r"]) for t in wins) / len(wins), 3) if wins else 0,
            "avg_loss_r": round(sum(float(t["pnl_r"]) for t in losses) / len(losses), 3) if losses else 0,
            "profit_factor": round(gp / gl, 2) if gl > 0 else "inf",
            "net_r": round(sum(rs), 2),
            "net_pnl_inr": round(sum(pnls), 2),
            "max_dd_pct": max_dd_pct(pnls),
        }

    print("\n=== CORRECTED COMPARISON (INR equity max-DD) ===")
    hdr = f"{'period':8} {'mode':18} {'trades':>6} {'WR%':>6} {'avgWinR':>8} {'avgLossR':>8} {'PF':>6} {'netR':>8} {'netRs':>10} {'MaxDD%':>7}"
    print(hdr); print("-" * len(hdr))
    comp_rows = []
    for p in periods:
        for m in modes:
            sub = [t for t in rows if t["period"] == p and t["mode"] == m]
            s = stat_block(sub)
            if not s: continue
            print(f"{p:8} {m:18} {s['trades']:>6} {s['win_rate_pct']:>6} {s['avg_win_r']:>8} "
                  f"{s['avg_loss_r']:>8} {str(s['profit_factor']):>6} {s['net_r']:>8} "
                  f"{s['net_pnl_inr']:>10} {s['max_dd_pct']:>7}")
            comp_rows.append({"period": p, "mode": m, **s})

    # exit reasons
    print("\n=== EXIT REASONS (test period, all modes) ===")
    er_hdr = f"{'mode':18} {'reason':16} {'count':>5} {'totalR':>9} {'avgR':>8} {'totalRs':>10}"
    print(er_hdr); print("-" * len(er_hdr))
    er_rows = []
    for m in modes:
        sub = [t for t in rows if t["period"] == "test" and t["mode"] == m]
        reasons = {}
        for t in sub:
            r = t["exit_reason"]
            reasons.setdefault(r, []).append(t)
        for r, ts in sorted(reasons.items(), key=lambda kv: -abs(sum(float(x["pnl_r"]) for x in kv[1]))):
            tot_r = round(sum(float(t["pnl_r"]) for t in ts), 2)
            tot_rs = round(sum(float(t["pnl"]) for t in ts), 2)
            avg_r = round(tot_r / len(ts), 3)
            print(f"{m:18} {r:16} {len(ts):>5} {tot_r:>+9} {avg_r:>+8} {tot_rs:>+10}")
            er_rows.append({"period": "test", "mode": m, "exit_reason": r,
                           "count": len(ts), "total_r": tot_r, "avg_r": avg_r, "total_inr": tot_rs})

    # per-stock (test period, combined + combined_no_flip)
    print("\n=== PER STOCK (test period, combined vs combined_no_flip) ===")
    syms = sorted(set(t["symbol"] for t in rows if t["period"] == "test"))
    ps_hdr = f"{'symbol':12} {'comb_tr':>6} {'comb_P&L':>9} {'noflip_tr':>8} {'noflip_P&L':>10} {'noflip_WR%':>10}"
    print(ps_hdr); print("-" * len(ps_hdr))
    sum_rows = []
    for sym in syms:
        c = [t for t in rows if t["period"] == "test" and t["mode"] == "combined" and t["symbol"] == sym]
        nf = [t for t in rows if t["period"] == "test" and t["mode"] == "combined_no_flip" and t["symbol"] == sym]
        cw = sum(1 for t in c if float(t["pnl"]) > 0)
        nw = sum(1 for t in nf if float(t["pnl"]) > 0)
        c_pnl = round(sum(float(t["pnl"]) for t in c), 2)
        nf_pnl = round(sum(float(t["pnl"]) for t in nf), 2)
        nf_wr = round(100 * nw / len(nf), 1) if nf else 0
        print(f"{sym:12} {len(c):>6} {c_pnl:>+9} {len(nf):>8} {nf_pnl:>+10} {nf_wr:>10}")
        sum_rows.append({"symbol": sym, "period": "test", "mode": "combined", "trades": len(c), "net_pnl": c_pnl})
        sum_rows.append({"symbol": sym, "period": "test", "mode": "combined_no_flip", "trades": len(nf),
                         "net_pnl": nf_pnl, "win_rate_pct": nf_wr})

    # write corrected CSVs (keep original column layout)
    def write_csv(name, rows_, fields):
        path = os.path.join(OUT, name)
        with open(path, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
            w.writeheader()
            for r in rows_:
                w.writerow(r)
        print(f"Saved: {path}")

    write_csv("comparison.csv", comp_rows,
              ["period", "mode", "trades", "win_rate_pct", "avg_win_r", "avg_loss_r", "profit_factor", "net_r", "net_pnl_inr", "max_dd_pct"])
    write_csv("exit_reasons.csv", er_rows,
              ["period", "mode", "exit_reason", "count", "total_r", "avg_r", "total_inr"])
    write_csv("summary.csv", sum_rows,
              ["symbol", "period", "mode", "trades", "net_pnl", "win_rate_pct"])

if __name__ == "__main__":
    main()
