#!/usr/bin/env python
"""12-year OI-signal backtest (frozen protocol: docs/DR-OI-BACKTEST-12Y-PROTOCOL.md).

READ-ONLY over local data. 0 Dhan, 0 network, 0 bot.
  data-s3/lake/parquet/opt_daily  (NSE F&O bhavcopy parsed, stock options, 2012..2026-10-08)
  data/events/events.db           (NSE official EOD closes + REGULAR trading days, 2014-09..)
Output: outputs/dr-oi-backtest-12y/result.json + printed tables.

Layers (frozen in protocol):
  UNDERLYING (FULL sample): fwd5 = close[D+5 trading days]/close[D]-1, NSE official EOD.
    HIT CALL = fwd5 > +1%; HIT PUT = fwd5 < -1%; |fwd5|<=1% = AMBIG; missing = NO_FWD.
  OPTION (SAMPLED <=600/th-side, seed 42): ATM strike = strike nearest underlying close on D
    (within ±8%); expiry = ACTIVE monthly = largest total OI on D.
    Entry = D+1 option close (conservative, post-open); exit = D+5 option close same contract.
    Pnl% = (exit-entry)/entry. NO_ENTRY / NO_EXIT counted, never imputed.
    Premium move net of theta/drift; NO costs — upper bound on executable P&L.
  OI signal (all layers): day OI = SUM over ALL listed expiries that day (labeled rule).
"""
import json, os, random, sqlite3, time
import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAKE = os.path.join(ROOT, "data-s3/lake/parquet/opt_daily")
DB = os.path.join(ROOT, "data/events/events.db")
OUT = os.path.join(ROOT, "outputs/dr-oi-backtest-12y")
WIN = ("2015-01-01", "2026-10-08")      # main ~12y window (fully covered years)
EXT = ("2012-01-01", "2014-12-31")       # extended partial years, reported separately
THRESH = [5, 10, 25]
FWD = 5
MTH = 1.0
MIN_OI = 1000
SEED = 42
OPT_SAMPLE = 600

t0 = time.time()

# ---- trading days + official EOD closes ----
sq = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
tdays = [r[0] for r in sq.execute("SELECT trade_date FROM trading_day WHERE session_type='REGULAR' ORDER BY trade_date")]
closes_rows = sq.execute("SELECT s.nse_symbol, p.trade_date, p.close FROM price_daily p JOIN symbol s ON s.symbol_id=p.symbol_id WHERE p.quality='OFFICIAL_EOD'").fetchall()
sq.close()
rank = {d: i for i, d in enumerate(tdays)}
def dplus(day, n):
    r = rank.get(day)
    return tdays[r + n] if (r is not None and r + n < len(tdays)) else None

con = duckdb.connect()
# memory discipline: cap RAM, spill to a local temp dir (project tmp/, gitignored)
_TDIR = os.path.join(ROOT, "tmp-duckdb")
os.makedirs(_TDIR, exist_ok=True)
con.execute("SET temp_directory=?", [_TDIR])
con.execute("SET memory_limit='8GB'")
con.execute("CREATE TABLE tday(day VARCHAR, rnk INTEGER)")
con.executemany("INSERT INTO tday VALUES (?,?)", [(d, i) for i, d in enumerate(tdays)])
con.execute("CREATE TABLE uc(sym VARCHAR, day VARCHAR, close DOUBLE)")
con.executemany("INSERT INTO uc VALUES (?,?,?)", closes_rows)
con.execute("CREATE INDEX uc_i ON uc(sym, day)")
print(f"NSE official EOD closes: {len(closes_rows)} rows / {len({r[0] for r in closes_rows})} symbols ({time.time()-t0:.0f}s)")

# ---- option contract-day data ----
print("loading opt_daily parquet (OPTSTK, 2012..2026-10-08) ...")
tq = time.time()
con.execute("""
CREATE TABLE opt AS
SELECT date, sym, type, expiry, strike, oi, close AS prem
FROM read_parquet(?)
WHERE instrument='OPTSTK' AND date BETWEEN ? AND '2026-10-08'
""", [os.path.join(LAKE, "year=*/part.parquet"), EXT[0]])
n_opt = con.execute("SELECT COUNT(*) FROM opt").fetchone()[0]
print(f"  opt contract-days: {n_opt} in {time.time()-tq:.0f}s")
assert n_opt > 1_000_000, "OPTSTK load failed — check the parquet path"

# day-level OI per symbol (sum ALL listed expiries that day)
con.execute("""
CREATE TABLE day AS
WITH p AS (SELECT date, sym, type, SUM(oi) AS oi FROM opt WHERE oi IS NOT NULL AND oi>0 GROUP BY 1,2,3)
SELECT c.date, c.sym, c.oi AS ce, p.oi AS pe
FROM (SELECT * FROM p WHERE type='CE') c
FULL JOIN (SELECT * FROM p WHERE type='PE') p USING(date, sym)
""")
con.execute("""
CREATE TABLE sig AS
SELECT d.date, d.sym, d.ce, d.pe,
       CASE WHEN v.cep>0 THEN (d.ce-v.cep)/v.cep*100 END AS ce_chg,
       CASE WHEN v.pep>0 THEN (d.pe-v.pep)/v.pep*100 END AS pe_chg
FROM day d
JOIN (SELECT date, sym, LAG(ce) OVER w AS cep, LAG(pe) OVER w AS pep
      FROM day WINDOW w AS (PARTITION BY sym ORDER BY date)) v USING(date, sym)
WHERE d.ce IS NOT NULL AND d.pe IS NOT NULL AND v.cep>0 AND v.pep>0
""")
con.execute("CREATE TABLE elig AS SELECT * FROM sig WHERE ce>=? AND pe>=?", [MIN_OI, MIN_OI])
n_elig = con.execute("SELECT COUNT(*) FROM elig").fetchone()[0]
print(f"  eligible stock-days (prev-day OI, >= {MIN_OI} both sides): {n_elig}")

def wilson(k, n, z=1.96):
    if not n:
        return None
    p = k/n; den = 1+z*z/n
    s = (p*(1-p)/n + z*z/(4*n*n))**0.5
    return [round(100*(p+z*z/(2*n)-z*s)/den), round(100*(p+z*z/(2*n)+z*s)/den)]

cl = {}
for (s, d, c) in con.execute("SELECT sym, day, close FROM uc").fetchall():
    if c is not None:
        cl.setdefault(s, {})[d] = c

def fwd5(sym, day):
    dd = dplus(day, FWD)
    if dd is None:
        return None
    a = cl.get(sym, {}).get(day)
    b = cl.get(sym, {}).get(dd)
    if a is None or b is None:
        return None
    return (b - a) / a * 100

result = {"generated": "2026-11-16", "protocol": "docs/DR-OI-BACKTEST-12Y-PROTOCOL.md",
          "main_window": list(WIN), "extended": list(EXT), "thresholds": THRESH,
          "forward_days": FWD, "move_threshold_pct": MTH, "min_oi_per_side": MIN_OI,
          "seed": SEED, "eligible_stock_days": n_elig,
          "note": "underlying layer = FULL sample; option layer = sampled <=%d/th-side, premium move no costs (upper bound); OI signal sums all listed expiries of the day" % OPT_SAMPLE}

conds = {"CALL": "ce_chg>=:t AND pe_chg<=-:t", "PUT": "pe_chg>=:t AND ce_chg<=-:t"}
def cell(vals, side):
    up = sum(1 for v in vals if v is not None and v > MTH)
    dn = sum(1 for v in vals if v is not None and v < -MTH)
    am = sum(1 for v in vals if v is not None and abs(v) <= MTH)
    nf = sum(1 for v in vals if v is None)
    hit = up if side == "CALL" else dn
    scored = up + dn + am
    return {"n_signals": len(vals), "hit": hit, "ambiguous": am, "no_fwd_data": nf,
            "hit_rate": round(100*hit/max(1, scored), 1) if scored else None,
            "wilson95": wilson(hit, scored)}

for label, w in (("main", WIN), ("extended", EXT)):
    print(f"\nBASE-RATE [{label}] {w[0]}..{w[1]} ...")
    allvals, pyv = {}, {}
    for r in con.execute("SELECT date, sym FROM elig WHERE date BETWEEN ? AND ?", [w[0], w[1]]).fetchall():
        v = fwd5(r[1], r[0])
        allvals.setdefault(r[0], {})[r[1]] = v
        if v is not None:
            pyv.setdefault(str(r[0])[:4], []).append(v)
    flat_all = [v for dd in allvals.values() for v in dd.values()]
    nofwd = sum(1 for v in flat_all if v is None)
    flat = [v for v in flat_all if v is not None]
    up = sum(1 for v in flat if v > MTH); dn = sum(1 for v in flat if v < -MTH)
    amb = len(flat) - up - dn
    pyout = {}
    for y, vv in sorted(pyv.items()):
        u = sum(1 for v in vv if v > MTH); d_ = sum(1 for v in vv if v < -MTH)
        pyout[y] = {"n_days": len(vv), "p_up": round(100*u/len(vv),1), "p_dn": round(100*d_/len(vv),1),
                    "p_amb": round(100*(len(vv)-u-d_)/len(vv),1)}
    print(f"  n={len(flat)} P(>+1%)={100*up/max(1,len(flat)):.1f}% P(<-1%)={100*dn/max(1,len(flat)):.1f}%")
    result[f"base_rate_{label}"] = {"n_scored": len(flat), "no_fwd_data": nofwd,
                                    "p_up": round(100*up/max(1,len(flat)),1),
                                    "p_dn": round(100*dn/max(1,len(flat)),1),
                                    "p_amb": round(100*amb/max(1,len(flat)),1), "per_year": pyout}
    cells = {}
    print(f"SIGNAL [{label}] ...")
    for th in THRESH:
        for side in ("CALL", "PUT"):
            sig = con.execute(f"SELECT date, sym FROM elig WHERE {conds[side].replace(':t', str(th))} AND date BETWEEN ? AND ?", [w[0], w[1]]).fetchall()
            vals, py = [], {}
            for (d, s) in sig:
                v = fwd5(s, d)
                vals.append(v)
                if v is not None:
                    py.setdefault(str(d)[:4], []).append(v)
            c = cell(vals, side)
            pyo = {}
            for y, vv in sorted(py.items()):
                cc = cell(vv, side)
                pyo[y] = {"n": cc["n_signals"], "hit": cc["hit"], "rate": cc["hit_rate"], "ci": cc["wilson95"]}
            c["per_year"] = pyo
            cells[f"{th}%/{side}"] = c
            print(f"  {th}% {side}: n={c['n_signals']} hit={c['hit']} rate={c['hit_rate']}% CI={c['wilson95']}")
    result[f"signal_underlying_{label}"] = cells

# ---- option layer: sampled, main window ----
print(f"\nOPTION layer (sampled <= {OPT_SAMPLE}/th-side, seed {SEED}) ...")
tq = time.time()
con.execute("CREATE TABLE agg AS SELECT date, sym, expiry, SUM(oi) AS tot FROM opt WHERE oi>0 GROUP BY 1,2,3")
con.execute("""
CREATE TABLE atm AS
SELECT a.date, a.sym, a.expiry, o.strike
FROM (SELECT date, sym, expiry FROM agg QUALIFY tot = MAX(tot) OVER (PARTITION BY date, sym)) a
JOIN opt o ON o.date=a.date AND o.sym=a.sym AND o.expiry=a.expiry AND o.oi>0
JOIN uc u ON u.sym=a.sym AND u.day=a.date
WHERE o.strike BETWEEN u.close*0.92 AND u.close*1.08
QUALIFY ROW_NUMBER() OVER (PARTITION BY a.date, a.sym ORDER BY ABS(o.strike-u.close)) = 1
""")
con.execute("DROP TABLE agg")
print(f"  active-expiry/ATM table built in {time.time()-tq:.0f}s (no index; hash-join + temp-dir spill)")
recs = []
con.execute("CREATE TABLE pk(date VARCHAR, sym VARCHAR, th INTEGER, side VARCHAR)")
for th in THRESH:
    for side in ("CALL", "PUT"):
        sig = con.execute(f"SELECT date, sym FROM elig WHERE {conds[side].replace(':t', str(th))} AND date BETWEEN ? AND ? AND sym IN (SELECT DISTINCT sym FROM uc)", [WIN[0], WIN[1]]).fetchall()
        random.Random(SEED + th).shuffle(sig)
        picked = sig[:OPT_SAMPLE]
        con.execute("DELETE FROM pk")
        con.executemany("INSERT INTO pk VALUES (?,?,?,?)", [(d, s, th, side) for (d, s) in picked])
        rows = con.execute(f"""
        SELECT p.date, p.sym, m.expiry, m.strike, e1.prem, e5.prem
        FROM pk p
        LEFT JOIN atm m ON m.date=p.date AND m.sym=p.sym
        LEFT JOIN tday t1 ON t1.rnk = (SELECT rnk FROM tday WHERE day=p.date)+1
        LEFT JOIN tday t5 ON t5.rnk = (SELECT rnk FROM tday WHERE day=p.date)+{FWD}
        LEFT JOIN opt e1 ON e1.sym=p.sym AND e1.expiry=m.expiry AND e1.strike=m.strike
                      AND e1.type=(CASE WHEN p.side='CALL' THEN 'CE' ELSE 'PE' END) AND e1.date=t1.day
        LEFT JOIN opt e5 ON e5.sym=p.sym AND e5.expiry=m.expiry AND e5.strike=m.strike
                      AND e5.type=(CASE WHEN p.side='CALL' THEN 'CE' ELSE 'PE' END) AND e5.date=t5.day
        WHERE p.th=? AND p.side=?
        """, [th, side]).fetchall()
        for (d, s, exp, stk, p1, p5) in rows:
            if exp is None:
                recs.append([d, s, th, side, None, None, "NO_ATM"]); continue
            if dplus(d, 1) is None or dplus(d, FWD) is None:
                recs.append([d, s, th, side, exp, stk, "NO_FWD_DAYS"]); continue
            if p1 is None or p1 <= 0:
                recs.append([d, s, th, side, exp, stk, "NO_ENTRY"]); continue
            if p5 is None:
                recs.append([d, s, th, side, exp, stk, "NO_EXIT"]); continue
            recs.append([d, s, th, side, exp, stk, "OK", round((p5-p1)/p1*100, 2)])
opt_stats = {}
for th in THRESH:
    for side in ("CALL", "PUT"):
        rs = [r for r in recs if r[2] == th and r[3] == side]
        ok = [r[7] for r in rs if len(r) == 8 and r[6] == "OK"]
        pos = sum(1 for v in ok if v > 0)
        opt_stats[f"{th}%/{side}"] = {"n_sampled": len(rs), "n_traded": len(ok),
                                      "pct_positive": round(100*pos/max(1, len(ok)), 1) if ok else None,
                                      "mean_pct": round(sum(ok)/len(ok), 2) if ok else None,
                                      "no_atm": sum(1 for r in rs if r[6] == "NO_ATM"),
                                      "no_entry": sum(1 for r in rs if r[6] == "NO_ENTRY"),
                                      "no_exit": sum(1 for r in rs if r[6] == "NO_EXIT"),
                                      "no_fwd_days": sum(1 for r in rs if r[6] == "NO_FWD_DAYS")}
        print(f"  {th}% {side}: sampled={len(rs)} traded={len(ok)} pos%={opt_stats[f'{th}%/{side}']['pct_positive']} mean%={opt_stats[f'{th}%/{side}']['mean_pct']}")
result["option_layer"] = opt_stats

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "result.json"), "w") as f:
    json.dump(result, f, indent=1, default=str)
print(f"\ndone in {time.time()-t0:.0f}s -> {os.path.relpath(os.path.join(OUT, 'result.json'), ROOT)}")
