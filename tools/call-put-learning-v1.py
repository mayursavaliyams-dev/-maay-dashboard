# CALL / PUT F&O stock-option learning study — v1 (paper, read-only)
# Owner request: "start learning call put f&o stocks" (2026-11-11)
# Data: data/stock-options/*.jsonl  (17 session-days, 208-218 symbols, ~11-32 snapshots/symbol/day)
#       fields in `ind`: spot, atmCeLtp, atmPeLtp, atmIv, atmIvCe, atmIvPe, ceOi, peOi, pcrOi,
#       ceOiChgDay, peOiChgDay, atmCeSpreadPct, atmPeSpreadPct, maxPain, expiry
# Method: per (symbol, day) row -> open snapshot (earliest) vs close snapshot (latest):
#         underlying move = spotLast/spotFirst-1 ; premium return CE/PE = lastLtp/firstLtp-1
#         features: openIV, openPCR, openStraddlePct=(atmCe+atmPe)/spot, open spread% (cost), OI chg
# Frozen v1 rule (written BEFORE computing outcomes, no tuning after):
#   SIDE:  CALL if openIV < that stock's 25th-pct of openIV over build days AND spot open>prev close (when known)
#          PUT  if openPCR > that stock's 75th-pct build value AND spot open<prev close (when known)
#          else WAIT
#   Costed premium P&L = premiumReturn - 2*entrySpreadPct (entry + exit round-trip cost proxy, entry only one side)
# Chronological split: build = first 11 days, holdout = last 6 days (no look-ahead; percentiles from build only).
# Honest limits: ~17 days is a small sample; survivorship (only symbols with chains today); 09:15 open snapshot may be delayed.

import json, glob, os, hashlib, datetime, math

ROOT = r"C:/Users/Admin/Downloads/Expiry-Friday-5x"
SODIR = os.path.join(ROOT, "data", "stock-options")
OUTDIR = os.path.join(ROOT, "reports", "call-put-learning-20261111")

def num(x):
    try:
        v = float(x)
        return v
    except (TypeError, ValueError):
        return None

def load_day(path):
    rows = []
    for line in open(path, encoding="utf-8"):
        line = line.strip()
        if not line:
            continue
        try:
            o = json.loads(line)
        except Exception:
            continue
        if not o.get("ok"):
            continue
        ind = o.get("ind") or {}
        def g(k):
            v = ind.get(k)
            return num(v["v"]) if isinstance(v, dict) else num(v)
        s = {
            "day": o.get("day"), "symbol": o.get("symbol"), "at": o.get("at"),
            "spot": g("spot"), "ceLtp": g("atmCeLtp"), "peLtp": g("atmPeLtp"),
            "iv": g("atmIv"), "ivCe": g("atmIvCe"), "ivPe": g("atmIvPe"),
            "ceOi": g("ceOi"), "peOi": g("peOi"), "pcr": g("pcrOi"),
            "ceOiChg": g("ceOiChgDay"), "peOiChg": g("peOiChgDay"),
            "spreadCe": g("atmCeSpreadPct"), "spreadPe": g("atmPeSpreadPct"),
        }
        rows.append(s)
    return rows

def main():
    days = sorted(glob.glob(os.path.join(SODIR, "*.jsonl")))
    print("session days found:", len(days))
    per_day = []
    for d in days:
        rows = load_day(d)
        bysym = {}
        for r in rows:
            bysym.setdefault(r["symbol"], []).append(r)
        obs = []
        for sym, rs in bysym.items():
            rs.sort(key=lambda r: r["at"])
            if len(rs) < 4:  # need enough span open->close
                continue
            o, c = rs[0], rs[-1]
            if not (o["spot"] and c["spot"] and o["ceLtp"] and c["ceLtp"] and o["peLtp"] and c["peLtp"]):
                continue
            straddle_o = (o["ceLtp"] + o["peLtp"]) / o["spot"] * 100 if o["spot"] else None
            obs.append({
                "day": o["day"], "symbol": sym, "n": len(rs),
                "spot_o": o["spot"], "spot_c": c["spot"],
                "spot_ret": c["spot"] / o["spot"] - 1,
                "ce_ret": c["ceLtp"] / o["ceLtp"] - 1,
                "pe_ret": c["peLtp"] / o["peLtp"] - 1,
                "iv_o": o["iv"], "iv_c": c["iv"],
                "iv_chg": (c["iv"] / o["iv"] - 1) if (o["iv"] and c["iv"]) else None,
                "pcr_o": o["pcr"], "straddle_o": straddle_o,
                "spreadCe_o": o["spreadCe"], "spreadPe_o": o["spreadPe"],
                "ceOiChg": o["ceOiChg"], "peOiChg": o["peOiChg"],
                "cost_ce": 2 * (o["spreadCe"] or 0) / 100,
                "cost_pe": 2 * (o["spreadPe"] or 0) / 100,
                "ts_o": o["at"], "ts_c": c["at"],
            })
        per_day.append(obs)
        print(f"{os.path.basename(d):16s} usable rows: {len(obs)}")

    # chronological split: build = first 11 days, holdout = last 6
    build, hold = per_day[:11], per_day[11:]
    bday = [r for rows in build for r in rows]
    hday = [r for rows in hold for r in rows]
    print(f"build rows {len(bday)} over {len(build)} days; holdout rows {len(hday)} over {len(hold)} days")

    # per-symbol openIV & openPCR percentiles from BUILD only
    def pct(vals, p):
        if not vals:
            return None
        vs = sorted(vals)
        k = (len(vs) - 1) * p
        f, c2 = math.floor(k), math.ceil(k)
        return vs[f] + (vs[c2] - vs[f]) * (k - f)

    iv_all = [r["iv_o"] for r in bday if r["iv_o"]]
    pcr_all = [r["pcr_o"] for r in bday if r["pcr_o"] is not None]
    IV_P25, PCR_P75 = pct(iv_all, 0.25), pct(pcr_all, 0.75)
    # prior-day close for gap: build map of symbol->last known close on day just before
    lastclose = {}
    prev_gap_avail = 0
    for obs in per_day:  # sequential
        for r in obs:
            r["gap"] = (r["spot_o"] / lastclose[r["symbol"]] - 1) if r["symbol"] in lastclose else None
            if r["gap"] is not None:
                prev_gap_avail += 1
            lastclose[r["symbol"]] = r["spot_c"]
    allr = bday + hday
    print(f"prior-close gap known for {prev_gap_avail}/{len(allr)} rows (adjacent-session only)")

    def side(r):
        if r["iv_o"] is not None and r["iv_o"] <= (IV_P25 or 1e18) and (r["gap"] is None or r["gap"] > 0):
            return "CALL"
        if r["pcr_o"] is not None and r["pcr_o"] >= (PCR_P75 if PCR_P75 is not None else -1e18) and (r["gap"] is None or r["gap"] < 0):
            return "PUT"
        return "WAIT"

    stats = {}
    for tag, rows in (("BUILD", bday), ("HOLDOUT", hday)):
        for s in ("CALL", "PUT", "WAIT"):
            rr = [r for r in rows if side(r) == s]
            if not rr:
                continue
            ce_costed = [r["ce_ret"] - r["cost_ce"] for r in rr if r["ce_ret"] is not None]
            pe_costed = [r["pe_ret"] - r["cost_pe"] for r in rr if r["pe_ret"] is not None]
            def rep(lst):
                if not lst:
                    return None
                lst = sorted(lst)
                n = len(lst)
                m = lambda p: lst[int((n - 1) * p)]
                return {"n": n, "mean": sum(lst) / n, "med": m(0.5), "p25": m(0.25), "p75": m(0.75),
                        "win": sum(1 for x in lst if x > 0) / n, "ge_2x": sum(1 for x in lst if x >= 1.0) / n,
                        "best": max(lst), "worst": min(lst)}
            stats.setdefault(tag, {})[s] = {
                "n": len(rr),
                "call_costed": rep(ce_costed) if s == "CALL" else rep([r["ce_ret"] - r["cost_ce"] for r in rr if r["ce_ret"] is not None]),
                "put_costed": rep(pe_costed) if s == "PUT" else rep([r["pe_ret"] - r["cost_pe"] for r in rr if r["pe_ret"] is not None]),
                "underlying_ge4": sum(1 for r in rr if abs(r["spot_ret"]) >= 0.04) / len(rr),
            }

    # per-day CALL-hit board (big underlying moves captured)
    daily = []
    for i, obs in enumerate(per_day):
        tag = "BUILD" if i < 11 else "HOLDOUT"
        big = [r for r in obs if abs(r["spot_ret"]) >= 0.04]
        for r in big:
            s = side(r)
            daily.append({
                "day": r["day"], "symbol": r["symbol"], "tag": tag,
                "spot_ret": round(r["spot_ret"] * 100, 2),
                "side_called": s,
                "ce_ret": round(r["ce_ret"] * 100, 1) if r["ce_ret"] is not None else None,
                "pe_ret": round(r["pe_ret"] * 100, 1) if r["pe_ret"] is not None else None,
                "captured": (s == "CALL" and r["spot_ret"] > 0) or (s == "PUT" and r["spot_ret"] < 0),
            })

    res = {
        "meta": {
            "created": datetime.datetime.now().astimezone().isoformat(),
            "build_days": len(build), "holdout_days": len(hold),
            "IV_P25_build": IV_P25, "PCR_P75_build": PCR_P75,
            "rule": "CALL if openIV<=build P25 and gap>0 (or gap unknown); PUT if openPCR>=build P75 and gap<0 (or unknown); else WAIT. Costed = premiumRet - 2*entrySpreadPct/100. Chronological split, percentiles from build only.",
            "limits": [
                "~17 session-days total; 11 build / 6 holdout — tiny independent-day sample, rates unstable",
                "symbols = those with option chains in bot universe today (survivor/selection bias for later days)",
                "open snapshot is earliest recorded sweep (~09:15-09:46), not exact open",
                "premium return uses ATM LTP open->close; no fills/slippage modeled beyond spread proxy",
                "no F&O-eligibility/ban gate this run (paper study, not trade list)",
            ],
        },
        "stats": stats,
        "big_moves": daily,
        "rows": allr,
    }
    os.makedirs(OUTDIR, exist_ok=True)
    jpath = os.path.join(OUTDIR, "call-put-learning-v1.json")
    with open(jpath, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False)
    blob = json.dumps({"rule": res["meta"]["rule"], "iv_p25": IV_P25, "pcr_p75": PCR_P75}).encode()
    print("rule+params sha1:", hashlib.sha1(blob).hexdigest())
    print("saved:", jpath)

    # console summary
    print("\n=== SUMMARY (costed premium, round-trip spread proxy) ===")
    for tag in ("BUILD", "HOLDOUT"):
        print(f"--- {tag} ---")
        for s in ("CALL", "PUT", "WAIT"):
            d = stats.get(tag, {}).get(s)
            if not d:
                continue
            for side_ in ("call_costed", "put_costed"):
                r = d[side_]
                if r:
                    print(f"{s:4s} n={d['n']:3d} {side_}: mean {r['mean']*100:7.1f}% med {r['med']*100:7.1f}% "
                          f"p25 {r['p25']*100:7.1f}% p75 {r['p75']*100:7.1f}% win {r['win']*100:5.1f}% "
                          f">=2x {r['ge_2x']*100:5.1f}% best {r['best']*100:7.1f}% worst {r['worst']*100:7.1f}% "
                          f"| underlying>=4% on {d['underlying_ge4']*100:4.1f}% of days")
    print("\n=== big-move capture (|spot|>=4%) ===")
    cap = [d for d in daily if d["captured"]]
    print(f"total big-move rows: {len(daily)} | side-called captured: {len(cap)}")
    for d in daily[:40]:
        print(f"{d['day']} {d['symbol']:<14s} {d['tag']:<7s} spot {d['spot_ret']:+6.2f}% -> {d['side_called']:4s} "
              f"CE {('%.1f%%' % d['ce_ret']) if d['ce_ret'] is not None else '—':>8s} "
              f"PE {('%.1f%%' % d['pe_ret']) if d['pe_ret'] is not None else '—':>8s} {'CAP' if d['captured'] else ''}")

if __name__ == "__main__":
    main()
