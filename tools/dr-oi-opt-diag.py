#!/usr/bin/env python
"""Diagnosis for the option layer of dr-oi-backtest-12y.py: outlier trades and
trimmed means. Reuses the same frozen construction (ATM active-expiry, D+1 ->
D+5 premium, seed 42). Print-only; no new output file.
"""
import os, random, sqlite3, time
import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAKE = os.path.join(ROOT, "data-s3/lake/parquet/opt_daily")
DB = os.path.join(ROOT, "data/events/events.db")
WIN = ("2015-01-01", "2026-10-08")
THRESH, FWD, SEED, OPT_SAMPLE = [5, 10, 25], 5, 42, 600

sq = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
tdays = [r[0] for r in sq.execute("SELECT trade_date FROM trading_day WHERE session_type='REGULAR' ORDER BY trade_date")]
closes_rows = sq.execute("SELECT s.nse_symbol, p.trade_date, p.close FROM price_daily p JOIN symbol s ON s.symbol_id=p.symbol_id WHERE p.quality='OFFICIAL_EOD'").fetchall()
sq.close()
rank = {d: i for i, d in enumerate(tdays)}
def dplus(day, n):
    r = rank.get(day)
    return tdays[r + n] if (r is not None and r + n < len(tdays)) else None

con = duckdb.connect()
_TDIR = os.path.join(ROOT, "tmp-duckdb"); os.makedirs(_TDIR, exist_ok=True)
con.execute("SET temp_directory=?", [_TDIR]); con.execute("SET memory_limit='8GB'")
con.execute("CREATE TABLE tday(day VARCHAR, rnk INTEGER)")
con.executemany("INSERT INTO tday VALUES (?,?)", [(d, i) for i, d in enumerate(tdays)])
con.execute("CREATE TABLE uc(sym VARCHAR, day VARCHAR, close DOUBLE)")
con.executemany("INSERT INTO uc VALUES (?,?,?)", closes_rows)
con.execute("CREATE TABLE opt AS SELECT date, sym, type, expiry, strike, oi, close AS prem "
            "FROM read_parquet(?) WHERE instrument='OPTSTK' AND date BETWEEN ? AND '2026-10-08'",
            [os.path.join(LAKE, "year=*/part.parquet"), "2012-01-01"])
con.execute("CREATE TABLE sig AS "
            "WITH p AS (SELECT date, sym, type, SUM(oi) AS oi FROM opt WHERE oi>0 GROUP BY 1,2,3), "
            "day AS (SELECT c.date, c.sym, c.oi AS ce, p.oi AS pe "
            "       FROM (SELECT * FROM p WHERE type='CE') c FULL JOIN (SELECT * FROM p WHERE type='PE') p USING(date, sym)) "
            "SELECT d.date, d.sym, CASE WHEN v.cep>0 THEN (d.ce-v.cep)/v.cep*100 END AS ce_chg, "
            "       CASE WHEN v.pep>0 THEN (d.pe-v.pep)/v.pep*100 END AS pe_chg "
            "FROM day d JOIN (SELECT date, sym, LAG(ce) OVER w AS cep, LAG(pe) OVER w AS pep "
            "                 FROM day WINDOW w AS (PARTITION BY sym ORDER BY date)) v USING(date, sym) "
            "WHERE d.ce IS NOT NULL AND d.pe IS NOT NULL AND v.cep>0 AND v.pep>0 AND d.ce>=1000 AND d.pe>=1000")

conds = {"CALL": "ce_chg>=:t AND pe_chg<=-:t", "PUT": "pe_chg>=:t AND ce_chg<=-:t"}
trades = []  # (th, side, d, sym, expiry, strike, pnl)
for th in THRESH:
    for side in ("CALL", "PUT"):
        ttype = "CE" if side == "CALL" else "PE"
        sig = con.execute(f"SELECT date, sym FROM sig WHERE {conds[side].replace(':t', str(th))} "
                          f"AND date BETWEEN ? AND ? AND sym IN (SELECT DISTINCT sym FROM uc)", [WIN[0], WIN[1]]).fetchall()
        random.Random(SEED + th).shuffle(sig)
        picked = sig[:OPT_SAMPLE]
        # ATM active expiry for picked pairs only (memory-cheap: filter opt to picked dates+syms first)
        if not picked:
            continue
        con.execute("CREATE OR REPLACE TABLE pk(date VARCHAR, sym VARCHAR, th INTEGER, side VARCHAR)")
        con.executemany("INSERT INTO pk VALUES (?,?,?,?)", [(d, s, th, side) for (d, s) in picked])
        rows = con.execute(f"""
        WITH sel AS (SELECT DISTINCT date, sym FROM pk),
        agg AS (SELECT o.date, o.sym, o.expiry, SUM(o.oi) AS tot FROM opt o JOIN sel s ON s.date=o.date AND s.sym=o.sym WHERE o.oi>0 GROUP BY 1,2,3),
        atm AS (
          SELECT a.date, a.sym, a.expiry, o.strike
          FROM (SELECT date, sym, expiry FROM agg QUALIFY tot = MAX(tot) OVER (PARTITION BY date, sym)) a
          JOIN opt o ON o.date=a.date AND o.sym=a.sym AND o.expiry=a.expiry AND o.oi>0
          JOIN uc u ON u.sym=a.sym AND u.day=a.date
          WHERE o.strike BETWEEN u.close*0.92 AND u.close*1.08
          QUALIFY ROW_NUMBER() OVER (PARTITION BY a.date, a.sym ORDER BY ABS(o.strike-u.close)) = 1
        ),
        e AS (
          SELECT p.date, p.sym, p.th, p.side, m.expiry, m.strike, e1.prem AS p1, e5.prem AS p5
          FROM pk p
          LEFT JOIN atm m ON m.date=p.date AND m.sym=p.sym
          LEFT JOIN tday t1 ON t1.rnk = (SELECT rnk FROM tday WHERE day=p.date)+1
          LEFT JOIN tday t5 ON t5.rnk = (SELECT rnk FROM tday WHERE day=p.date)+{FWD}
          LEFT JOIN opt e1 ON e1.sym=p.sym AND e1.expiry=m.expiry AND e1.strike=m.strike AND e1.type='{ttype}' AND e1.date=t1.day
          LEFT JOIN opt e5 ON e5.sym=p.sym AND e5.expiry=m.expiry AND e5.strike=m.strike AND e5.type='{ttype}' AND e5.date=t5.day
        )
        SELECT e.date, e.sym, e.expiry, e.strike, e.p1, e.p5
        FROM e WHERE e.p1 IS NOT NULL AND e.p1>0 AND e.p5 IS NOT NULL
        """).fetchall()
        for (d, s, exp, stk, p1, p5) in rows:
            trades.append((th, side, d, s, exp, stk, round((p5 - p1) / p1 * 100, 2)))

print("traded option days:", len(trades))
for th in THRESH:
    for side in ("CALL", "PUT"):
        rs = sorted([t for t in trades if t[0] == th and t[1] == side], key=lambda x: -abs(x[6]))
        pnls = [t[6] for t in rs]
        if not pnls:
            continue
        trimmed = sorted(pnls)[len(pnls)//10:(len(pnls)*9)//10] or pnls
        print(f"\n== {th}% {side}: n={len(rs)}  pos%={round(100*sum(1 for v in pnls if v>0)/len(pnls),1)} "
              f"mean={sum(pnls)/len(pnls):.2f}  trimmed10%={sum(trimmed)/len(trimmed):.2f}")
        print("  top-5 by |pnl%|:")
        for t in rs[:5]:
            print(f"   {t[2]} {t[3]} exp={t[4]} K={t[5]} pnl={t[6]}%")
import json, os as _os
out = _os.path.join(ROOT, "outputs/dr-oi-backtest-12y/option-trades.json")
_os.makedirs(_os.path.dirname(out), exist_ok=True)
with open(out, "w") as f:
    json.dump([{"th": t[0], "side": t[1], "date": t[2], "sym": t[3], "expiry": t[4], "strike": t[5], "pnl_pct": t[6]} for t in trades], f)
print(f"\nsaved {_os.path.relpath(out, ROOT)}")
