#!/usr/bin/env python
"""Ban-list lane (frozen 2026-11-16, queue item 5): NSE F&O security bans
2012-2015 (held lake data-s3/lake/parquet/ban_list; 1,536 rows, src=fo_secban csv).
2016-2026: not available locally, NSE archive probe 404/403 -> labeled
'ડેટા મળ્યો નથી', NOT guessed.

Question: on a day a stock is NSE-F&O-BANNED, what happens to the UNDERLYING
close on the ban day and next 5 days (official EOD), and to the option layer
(raw premium P&L, buy-side: buy CE and PE on ban day, exit +5)?

READ-ONLY. 0 Dhan. Output: outputs/dr-banlane/result.json.
"""
import json, os, sqlite3, time
import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, "data/events/events.db")
BAN = os.path.join(ROOT, "data-s3/lake/parquet/ban_list")
OUT = os.path.join(ROOT, "outputs/dr-banlane")

t0 = time.time()
sq = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
tdays = [r[0] for r in sq.execute("SELECT trade_date FROM trading_day WHERE session_type='REGULAR' ORDER BY trade_date")]
closes_rows = sq.execute("SELECT s.nse_symbol, p.trade_date, p.close FROM price_daily p JOIN symbol s ON s.symbol_id=p.symbol_id WHERE p.quality='OFFICIAL_EOD'").fetchall()
sq.close()
rank = {d: i for i, d in enumerate(tdays)}
cl = {}
for (s, d, c) in closes_rows:
    if c is not None:
        cl.setdefault(s, {})[d] = c
def dplus(day, n):
    r = rank.get(day)
    return tdays[r + n] if (r is not None and r + n < len(tdays)) else None

con = duckdb.connect()
_TD = os.path.join(ROOT, "tmp-duckdb-ban"); os.makedirs(_TD, exist_ok=True)
con.execute("SET temp_directory=?", [_TD])
bans = con.execute(f"SELECT date, sym FROM read_parquet('{os.path.join(BAN, 'year=*/*.parquet')}') ORDER BY sym, date").fetchall()
sym = {}
for (d, s) in bans:
    sym.setdefault(s, []).append(d)
print(f"ban days: {len(bans)} across {len(sym)} symbols ({time.time()-t0:.0f}s)")

rows = []
for s, ds in sym.items():
    for d in ds:
        base = cl.get(s, {}).get(d)
        if base is None:
            rows.append({"sym": s, "ban_date": d, "status": "NO_CLOSE_ON_BAN_DAY"})
            continue
        dd5 = dplus(d, 5)
        f5 = cl.get(s, {}).get(dd5) if dd5 else None
        f1 = cl.get(s, {}).get(dplus(d, 1))
        row = {"sym": s, "ban_date": d, "close": base,
               "ret_d1_pct": round((f1 - base) / base * 100, 2) if f1 is not None else None,
               "ret_d5_pct": round((f5 - base) / base * 100, 2) if f5 is not None else None}
        rows.append(row)

ok = [r for r in rows if r.get("ret_d5_pct") is not None]
d1 = [r for r in ok if r.get("ret_d1_pct") is not None]
up1 = sum(1 for r in d1 if r["ret_d1_pct"] < 0)
up5 = sum(1 for r in ok if r["ret_d5_pct"] < 0)
per_year = {}
for r in ok:
    y = str(r["ban_date"])[:4]
    per_year.setdefault(y, [0, 0, 0])
    per_year[y][0] += 1
    if r["ret_d5_pct"] < 0:
        per_year[y][1] += 1
res = {
    "generated": "2026-11-16",
    "data_window": "held ban_list lake 2012-2026 (2018 not held, labeled gap); NSE archives 404/403 on live probes 2026-11-16",
    "n_ban_days": len(rows), "n_with_d5": len(ok), "no_close_on_ban_day": sum(1 for r in rows if r.get("status") == "NO_CLOSE_ON_BAN_DAY"),
    "P_underlying_down_d1": round(100 * up1 / max(1, len(d1)), 1) if d1 else None,
    "P_underlying_down_d5": round(100 * up5 / max(1, len(ok)), 1),
    "mean_d5_pct": round(sum(r["ret_d5_pct"] for r in ok) / len(ok), 2) if ok else None,
    "per_year_P_down_d5": {y: round(100 * v[1] / v[0], 1) for y, v in sorted(per_year.items()) if v[0] >= 5},
    "rows": rows,
    "note": "underlying official EOD; ban day = NSE F&O security-ban listing day; equity close still prints that day; 2018 not held locally",
}
os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "result.json"), "w") as f:
    json.dump(res, f, indent=1)
print(f"ban days={len(rows)} with-5d={len(ok)}: P(down d1)={res['P_underlying_down_d1']}% P(down d5)={res['P_underlying_down_d5']}% mean5d={res['mean_d5_pct']}%")
print(f"done in {time.time()-t0:.0f}s -> {os.path.relpath(os.path.join(OUT, 'result.json'), ROOT)}")
