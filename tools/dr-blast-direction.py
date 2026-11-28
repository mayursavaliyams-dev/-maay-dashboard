#!/usr/bin/env python
"""Pre-blast DIRECTION study (frozen protocol: docs/DR-BLAST-DIRECTION-PROTOCOL.md).
25% OI build days x directional gates (EMA200, 200-day percentile) -> up-blast
vs down-blast over 5 sessions. READ-ONLY, 0 Dhan. Output: outputs/dr-blast-direction.
"""
import json, os, sqlite3, time
import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, "data/events/events.db")
LAKE = os.path.join(ROOT, "data-s3/lake/parquet/opt_daily")
OUT = os.path.join(ROOT, "outputs/dr-blast-direction")
WIN = ("2015-01-01", "2026-10-08")
FWD, MIN_OI, EMA_N, PCTL_WIN = 5, 1000, 200, 200
UPBLAST, DNBLAST = 5.0, -5.0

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

# EMA200 + 200d percentile per symbol-day (only when needed, cached)
import bisect
ema_cache, pctl_cache = {}, {}
def ema200(s, d):
    e = ema_cache.get(s)
    if e is None:
        ds = sorted(cl.get(s, {}))
        out, v, cnt, a = {}, None, 0, 2.0 / (EMA_N + 1)
        for dd in ds:
            v = cl[s][dd] if v is None else a * cl[s][dd] + (1 - a) * v
            cnt += 1
            out[dd] = v if cnt > EMA_N else None
        e = ema_cache[s] = out
    return e.get(d)

def pctl200(s, d):
    p = pctl_cache.get(s)
    if p is None:
        ds = sorted(cl.get(s, {}))
        p = pctl_cache[s] = (ds, [cl[s][x] for x in ds])
    ds, vals = p
    i = bisect.bisect_left(ds, d)
    if i <= 0 or i >= len(ds) or ds[i] != d:
        return None
    window = vals[max(0, i - PCTL_WIN):i + 1]
    c = vals[i]
    k = sum(1 for v in window if v < c) + 0.5 * sum(1 for v in window if v == c)
    return 100.0 * k / len(window)

con = duckdb.connect()
_TD = os.path.join(ROOT, "tmp-duckdb-blast"); os.makedirs(_TD, exist_ok=True)
con.execute("SET temp_directory=?", [_TD]); con.execute("SET memory_limit='8GB'")
print("loading opt_daily ...")
con.execute("""
CREATE TABLE opt AS SELECT date, sym, type, SUM(oi) AS oi
FROM read_parquet(?) WHERE instrument='OPTSTK' AND date BETWEEN ? AND ? GROUP BY 1,2,3
""", [os.path.join(LAKE, "year=*/part.parquet"), WIN[0], WIN[1]])
con.execute("CREATE TABLE tday(day VARCHAR, rnk INTEGER)")
con.executemany("INSERT INTO tday VALUES (?,?)", [(d, i) for i, d in enumerate(tdays)])
con.execute("""
CREATE TABLE sig AS
WITH p AS (SELECT date, sym, type, SUM(oi) AS oi FROM opt WHERE oi>0 GROUP BY 1,2,3)
SELECT c.date, c.sym, c.oi AS ce, p.oi AS pe
FROM (SELECT * FROM p WHERE type='CE') c FULL JOIN (SELECT * FROM p WHERE type='PE') p USING(date, sym)
""")
con.execute("""
CREATE TABLE sig2 AS
SELECT d.date, d.sym,
       (d.ce-v.cep)/v.cep*100 AS ce_chg, (d.pe-v.pep)/v.pep*100 AS pe_chg
FROM sig d
JOIN (SELECT date, sym, LAG(ce) OVER w AS cep, LAG(pe) OVER w AS pep FROM sig WINDOW w AS (PARTITION BY sym ORDER BY date)) v USING(date, sym)
WHERE d.ce IS NOT NULL AND d.pe IS NOT NULL AND v.cep>0 AND v.pep>0 AND d.ce>=? AND d.pe>=?
""", [MIN_OI, MIN_OI])
print(f"eligible sig rows: {con.execute('SELECT COUNT(*) FROM sig2').fetchone()[0]} ({time.time()-t0:.0f}s)")

CELLS = [
    ("CALL-build", "ce_chg>=25 AND pe_chg<=-25", "CALL"),
    ("PUT-build", "pe_chg>=25 AND ce_chg<=-25", "PUT"),
]
result = {"generated": "2026-11-16", "protocol": "docs/DR-BLAST-DIRECTION-PROTOCOL.md",
          "blast_rule": f"UP if close[R+{FWD}] >= close[R]*1.0{UPBLAST:.0f}; DN if <= *0.9{abs(DNBLAST):.0f}; verdict floor n>=30, |up-dn|>=4pp, majority>=65%",
          "cells": {}}
for (label, cond, side) in CELLS:
    rows = con.execute(f"SELECT date, sym FROM sig2 WHERE {cond} AND date BETWEEN ? AND ?", [WIN[0], WIN[1]]).fetchall()
    gates = {"G0": [], "G1a": [], "G1b": [], "G2L": [], "G2M": [], "G2H": [], "EMA_WARMUP": []}
    for (d, s) in rows:
        c0 = cl.get(s, {}).get(d)
        dd = dplus(d, FWD)
        c5 = cl.get(s, {}).get(dd) if dd else None
        if c0 is None or c5 is None:
            continue
        mv = (c5 - c0) / c0 * 100
        up = mv >= UPBLAST
        dn = mv <= DNBLAST
        e = ema200(s, d)
        p = pctl200(s, d)
        rec = {"sym": s, "date": d, "mv5": round(mv, 2), "up": up, "dn": dn,
               "year": str(d)[:4]}
        gates["G0"].append(rec)
        if e is None or p is None:
            gates["EMA_WARMUP"].append(rec)
        else:
            (gates["G1a"] if c0 >= e else gates["G1b"]).append(rec)
            (gates["G2L"] if p <= 20 else gates["G2H"] if p > 80 else gates["G2M"]).append(rec)
    out = {}
    for gname, recs in gates.items():
        n = len(recs)
        nu = sum(1 for r in recs if r["up"])
        nd = sum(1 for r in recs if r["dn"])
        pb = nu + nd
        verdict = None
        if n >= 30 and pb:
            diff = abs(100 * (nu - nd) / pb)
            maj = max(nu, nd) / pb * 100
            verdict = "GATE_WORKS" if (diff >= 4 and maj >= 65) else "NO_DIRECTIONS_RECOVERED"
        elif n < 30:
            verdict = "INSUFFICIENT_N"
        py = {}
        for r in recs:
            py.setdefault(r["year"], [0, 0, 0])
            py[r["year"]][0] += 1
            if r["up"]: py[r["year"]][1] += 1
            if r["dn"]: py[r["year"]][2] += 1
        out[gname] = {
            "n_days": n, "n_scored": pb,
            "P_up_blast": round(100 * nu / pb, 1) if pb else None,
            "P_dn_blast": round(100 * nd / pb, 1) if pb else None,
            "mean5d": round(sum(r["mv5"] for r in recs) / n, 2) if n else None,
            "verdict": verdict,
            "per_year_n": {y: v[0] for y, v in sorted(py.items())},
            "per_year_up": {y: v[1] for y, v in sorted(py.items())},
            "per_year_dn": {y: v[2] for y, v in sorted(py.items())},
        }
        print(f"  {label} {gname:10s} n={n} P(up-blast)={out[gname]['P_up_blast']} P(dn-blast)={out[gname]['P_dn_blast']} mean5d={out[gname]['mean5d']}% verdict={verdict}")
    result["cells"][label] = out
    print(f"  {label}: total signal days={len(rows)}")

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "result.json"), "w") as f:
    json.dump(result, f, indent=1)
print(f"\ndone in {time.time()-t0:.0f}s -> {os.path.relpath(os.path.join(OUT, 'result.json'), ROOT)}")
