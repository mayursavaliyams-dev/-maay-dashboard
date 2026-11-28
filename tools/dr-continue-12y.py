#!/usr/bin/env python
"""Continuation studies 1-2 (frozen in docs/DR-3STUDY-12Y-PROTOCOL.md addendum,
2026-11-16; owner: "ONLY WORK BUY SIDE").
  S1: results-day reaction lift DEEP-DIVE — gap-bucket stability across 12 years,
      combos (gap >= 3 / >= 5, EMA200-above), option-BUY P&L per bucket.
  S2: RANDOM BUY CONTROL — same buy procedure on random eligible days (no OI
      signal): single-side (random CE or PE, seed-balanced) and straddle;
      the control against which Study-A signal cells must beat.
READ-ONLY. 0 Dhan, 0 network. Output: outputs/dr-continue-12y/result.json.
"""
import json, os, random, sqlite3, time, csv, bisect
import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAKE = os.path.join(ROOT, "data-s3/lake/parquet/opt_daily")
DB = os.path.join(ROOT, "data/events/events.db")
FILING = os.path.join(ROOT, "outputs/filing-archive-12y/board-meetings.json")
SYMCHG = os.path.join(ROOT, "bt-data/nse-symbolchange.csv")
OUT = os.path.join(ROOT, "outputs/dr-continue-12y")
WIN = ("2015-01-01", "2026-10-08")
FWD, MTH, MIN_OI, SEED, SAMPLE = 5, 1.0, 1000, 42, 1000
EMA_N = 200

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

ema = {}
for s, dm in cl.items():
    ds = sorted(dm)
    out, e, cnt = {}, None, 0.0
    a = 2.0 / (EMA_N + 1)
    for d in ds:
        e = dm[d] if e is None else a * dm[d] + (1 - a) * e
        cnt += 1
        out[d] = e if cnt > EMA_N else None
    ema[s] = out
print(f"closes+ema: {len(cl)} symbols ({time.time()-t0:.0f}s)")

con = duckdb.connect()
TD = os.path.join(ROOT, "tmp-duckdb"); os.makedirs(TD, exist_ok=True)
con.execute("SET temp_directory=?", [TD]); con.execute("SET memory_limit='8GB'")
con.execute("CREATE TABLE tday(day VARCHAR, rnk INTEGER)")
con.executemany("INSERT INTO tday VALUES (?,?)", [(d, i) for i, d in enumerate(tdays)])
print("loading opt_daily ...")
con.execute("""
CREATE TABLE opt AS SELECT date, sym, type, expiry, strike, oi, close AS prem
FROM read_parquet(?) WHERE instrument='OPTSTK' AND date BETWEEN ? AND ?
""", [os.path.join(LAKE, "year=*/part.parquet"), WIN[0], WIN[1]])
print(f"  opt rows: {con.execute('SELECT COUNT(*) FROM opt').fetchone()[0]} ({time.time()-t0:.0f}s)")

# results filing-days (aliased to day-of-date symbols)
MON = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}
def iso_from_dmy(d):
    p = str(d or "").split("-")
    if len(p) != 3 or p[1].lower()[:3] not in MON:
        return None
    return f"{p[2]}-{str(MON[p[1].lower()[:3]]).zfill(2)}-{p[0].zfill(2)}"
old_to_new = []
try:
    with open(SYMCHG, newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            o, n, vf = (row.get("OLD SYMBOL") or "").strip(), (row.get("NEW SYMBOL") or "").strip(), iso_from_dmy(row.get("EFFECTIVE DATE"))
            if o and n and vf:
                old_to_new.append((o.upper(), vf, n.upper()))
except FileNotFoundError:
    pass
fil = json.load(open(FILING))
res_days = {}
for r in fil:
    p = (r.get("purpose") or "").lower(); dsc = (r.get("desc") or "").lower()
    if not (("financial result" in p) or ("unaudited financial" in dsc) or ("results of" in p)):
        continue
    iso = iso_from_dmy(r.get("meetingDate"))
    cur = (r.get("sym") or "").upper()
    if iso is None or not cur:
        continue
    al = {cur}
    for (o, vf, n) in old_to_new:
        if n == cur and vf > iso:
            al.add(o)
    for a in al:
        res_days.setdefault(a, set()).add(iso)
print(f"results filing-days (aliased): {sum(len(v) for v in res_days.values())}")

# ---------------- S1: reaction bucket deep-dive ----------------
print("\nS1: results-day reaction lift deep-dive ...")
BUCKETS = [("GAP_GE5", lambda g: g >= 5), ("GAP_GE3", lambda g: g >= 3), ("GAP_GE2", lambda g: g >= 2),
           ("GAP_1_2", lambda g: 1 <= g < 2), ("MIXED", lambda g: -1 < g < 1),
           ("GAP_M1_M2", lambda g: -2 < g <= -1), ("GAP_LE_M2", lambda g: g <= -2), ("GAP_LE_M3", lambda g: g <= -3),
           ("GAP_GE2_ABOVE_200", lambda g: g >= 2), ("GAP_GE2_BELOW_200", lambda g: g >= 2)]
rows_by_bucket = {name: [] for name, _ in BUCKETS}
for s, dset in res_days.items():
    e200 = ema.get(s, {})
    for iso in dset:
        lo = bisect.bisect_left(tdays, iso)
        iR = lo + 1 if lo < len(tdays) and tdays[lo] == iso else lo
        if iR >= len(tdays) or iR <= 0:
            continue
        R, Rprev = tdays[iR], tdays[iR - 1]
        c1 = cl.get(s, {}).get(Rprev); c0 = cl.get(s, {}).get(R)
        if c1 is None or c0 is None:
            continue
        gap = (c0 - c1) / c1 * 100
        dd = dplus(R, FWD)
        fwd5v = cl.get(s, {}).get(dd) if dd else None
        fwd = (fwd5v - c0) / c0 * 100 if fwd5v is not None else None
        above = c0 > e200[R] if e200.get(R) is not None else None
        row = {"sym": s, "R": R, "gap": round(gap, 2), "fwd5": round(fwd, 2) if fwd is not None else None,
               "above200": above, "year": str(R)[:4]}
        for name, cf in BUCKETS:
            ok = cf(gap) and (name != "GAP_GE2_ABOVE_200" or above is True) and (name != "GAP_GE2_BELOW_200" or above is False)
            if ok:
                rows_by_bucket.setdefault(name, []).append(row)

def wilson(k, n, z=1.96):
    if not n:
        return None
    p = k / n; den = 1 + z * z / n
    s = (p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5
    return [round(100 * (p + z * z / (2 * n) - z * s) / den), round(100 * (p + z * z / (2 * n) + z * s) / den)]

s1 = {}
for name, rows in rows_by_bucket.items():
    up = [r for r in rows if r["fwd5"] is not None and r["fwd5"] > MTH]
    dn = [r for r in rows if r["fwd5"] is not None and r["fwd5"] < -MTH]
    sc = len(up) + len(dn)
    scored_rows = [r for r in rows if r["fwd5"] is not None]
    py = {}
    for r in scored_rows:
        py.setdefault(r["year"], [0, 0, 0])
        py[r["year"]][0] += 1
        if r["fwd5"] > MTH: py[r["year"]][1] += 1
        if r["fwd5"] < -MTH: py[r["year"]][2] += 1
    s1[name] = {
        "n_days": len(rows), "n_scored": sc,
        "P_up": round(100 * len(up) / max(1, sc), 1), "P_dn": round(100 * len(dn) / max(1, sc), 1),
        "mean_fwd5": round(sum(r["fwd5"] for r in scored_rows) / len(scored_rows), 2) if scored_rows else None,
        "wilson95_up": wilson(len(up), sc),
        "per_year_P_up": {y: round(100 * v[1] / v[0], 1) for y, v in sorted(py.items()) if v[0] >= 20},
        "per_year_n": {y: v[0] for y, v in sorted(py.items())},
    }
    print(f"  {name:20s} n={len(rows)} P(5d>+1%)={s1[name]['P_up']} P(<-1%)={s1[name]['P_dn']} mean={s1[name]['mean_fwd5']}% CI={s1[name]['wilson95_up']}")

# S1 option BUY layer: buy the reaction-direction ATM option on R+1, exit R+5
print("S1 option layer (BUY, sampled) ...")
con.execute("CREATE TABLE uc2(sym VARCHAR, day VARCHAR, close DOUBLE)")
s1_syms = sorted({r["sym"] for rows in rows_by_bucket.values() for r in rows})
pairs = [(s, d, c) for s in s1_syms for d, c in cl.get(s, {}).items()]
con.executemany("INSERT INTO uc2 VALUES (?,?,?)", pairs)

def resolve_atm(picked):
    if not picked:
        return {}
    con.execute("CREATE OR REPLACE TABLE sel2(date VARCHAR, sym VARCHAR)")
    con.executemany("INSERT INTO sel2 VALUES (?,?)", picked)
    rows = con.execute("""
    WITH agg AS (SELECT o.date, o.sym, o.expiry, SUM(o.oi) AS tot
                 FROM opt o JOIN sel2 s ON s.date=o.date AND s.sym=o.sym
                 WHERE o.oi>0 GROUP BY 1,2,3),
    act AS (SELECT date, sym, expiry FROM agg
            QUALIFY tot = MAX(tot) OVER (PARTITION BY date, sym)),
    cand AS (
      SELECT a.date, a.sym, a.expiry, o.strike,
             ABS(o.strike - u.close) AS gap,
             CASE WHEN o.strike BETWEEN u.close*0.92 AND u.close*1.08 THEN 1 ELSE 0 END AS inband
      FROM act a
      JOIN opt o ON o.date=a.date AND o.sym=a.sym AND o.expiry=a.expiry AND o.oi>0
      JOIN uc2 u ON u.sym=a.sym AND u.day=a.date
    )
    SELECT date, sym, expiry, strike FROM cand
    WHERE inband=1 QUALIFY gap = MIN(gap) OVER (PARTITION BY date, sym)
    """).fetchall()
    return {(d, s): (exp, stk) for (d, s, exp, stk) in rows}

def prem_lookup(pairs):
    if not pairs:
        return {}
    uniq = {}
    for p in pairs:
        uniq[(p[0], p[1], p[2], p[3], p[4])] = None
    con.execute("CREATE OR REPLACE TABLE sel3(date VARCHAR, sym VARCHAR, expiry VARCHAR, strike DOUBLE, typ VARCHAR)")
    con.executemany("INSERT INTO sel3 VALUES (?,?,?,?,?)", list(uniq))
    rows = con.execute("""
    SELECT s.date, s.sym, s.expiry, s.strike, s.typ, o.prem
    FROM sel3 s JOIN opt o
      ON o.date=s.date AND o.sym=s.sym AND o.expiry=s.expiry AND o.strike=s.strike AND o.type=s.typ
    """).fetchall()
    return {(r[0], r[1], r[2], r[3], r[4]): r[5] for r in rows}

s1_opt = {}
for name in ("GAP_GE5", "GAP_GE3", "GAP_GE2", "GAP_LE_M2", "GAP_LE_M3"):
    rows = [r for r in rows_by_bucket[name] if r["fwd5"] is not None]
    random.Random(SEED + len(name)).shuffle(rows)
    rows = rows[:SAMPLE]
    atm = resolve_atm([(r["R"], r["sym"]) for r in rows])
    pp = []
    for r in rows:
        e, x = dplus(r["R"], 1), dplus(r["R"], FWD)
        if e is None or x is None or (r["R"], r["sym"]) not in atm:
            continue
        exp, stk = atm[(r["R"], r["sym"])]
        ttype = "CE" if r["gap"] >= 2 else "PE"
        pp += [(e, r["sym"], exp, stk, ttype), (x, r["sym"], exp, stk, ttype)]
    pl = prem_lookup(pp)
    recs = []
    for r in rows:
        e, x = dplus(r["R"], 1), dplus(r["R"], FWD)
        if (r["R"], r["sym"]) not in atm:
            continue
        exp, stk = atm[(r["R"], r["sym"])]
        ttype = "CE" if r["gap"] >= 2 else "PE"
        p1 = pl.get((e, r["sym"], exp, stk, ttype))
        p5 = pl.get((x, r["sym"], exp, stk, ttype))
        if p1 is None or p1 <= 0 or p5 is None:
            continue
        recs.append(round((p5 - p1) / p1 * 100, 2))
    win = sum(1 for v in recs if v > 0)
    s1_opt[name] = {"n_traded": len(recs), "win_pct": round(100 * win / max(1, len(recs)), 1) if recs else None,
                    "mean_pct": round(sum(recs) / len(recs), 2) if recs else None}
    print(f"  opt {name}: traded={len(recs)} win%={s1_opt[name]['win_pct']} mean={s1_opt[name]['mean_pct']}%")

# ---------------- S2: random buy control ----------------
print("\nS2: random BUY control (no OI signal) ...")
elig = con.execute("""
SELECT DISTINCT date, sym FROM (
  WITH p AS (SELECT date, sym, type, SUM(oi) AS oi FROM opt WHERE oi>0 GROUP BY 1,2,3)
  SELECT c.date, c.sym FROM (SELECT * FROM p WHERE type='CE' AND oi>=?) c
  FULL JOIN (SELECT * FROM p WHERE type='PE' AND oi>=?) pe USING(date, sym)
  WHERE c.date BETWEEN ? AND ? AND c.sym IN (SELECT DISTINCT sym FROM uc2)
) t
""", [MIN_OI, MIN_OI, WIN[0], WIN[1]]).fetchall()
random.Random(SEED).shuffle(elig)
rand = elig[:SAMPLE]
atm = resolve_atm(rand)
pp = []
for (d, s) in atm:
    e, x = dplus(d, 1), dplus(d, FWD)
    if e is None or x is None:
        continue
    exp, stk = atm[(d, s)]
    pp += [(e, s, exp, stk, "CE"), (e, s, exp, stk, "PE"), (x, s, exp, stk, "CE"), (x, s, exp, stk, "PE")]
pl = prem_lookup(pp)
strad, one_s = [], []
for (d, s) in atm:
    e, x = dplus(d, 1), dplus(d, FWD)
    exp, stk = atm[(d, s)]
    ce1, pe1 = pl.get((e, s, exp, stk, "CE")), pl.get((e, s, exp, stk, "PE"))
    ce5, pe5 = pl.get((x, s, exp, stk, "CE")), pl.get((x, s, exp, stk, "PE"))
    if None in (ce1, pe1, ce5, pe5) or ce1 <= 0 or pe1 <= 0:
        continue
    strad.append((ce5 + pe5 - ce1 - pe1) / (ce1 + pe1) * 100)
    one_s.append((ce5 - ce1) / ce1 * 100)          # random-day CE buy
    one_s.append((pe5 - pe1) / pe1 * 100)          # random-day PE buy
s2 = {
    "n_random_days": len(strad),
    "straddle": {"n": len(strad), "win_pct": round(100 * sum(1 for v in strad if v > 0) / max(1, len(strad)), 1),
                 "mean_pct": round(sum(strad) / len(strad), 2)},
    "one_side_any": {"n": len(one_s), "win_pct": round(100 * sum(1 for v in one_s if v > 0) / max(1, len(one_s)), 1),
                     "mean_pct": round(sum(one_s) / len(one_s), 2)},
}
print(f"  random days={len(strad)} straddle win%={s2['straddle']['win_pct']} mean={s2['straddle']['mean_pct']}% | one-side win%={s2['one_side_any']['win_pct']} mean={s2['one_side_any']['mean_pct']}%")

os.makedirs(OUT, exist_ok=True)
result = {"generated": "2026-11-16", "protocol": "docs/DR-3STUDY-12Y-PROTOCOL.md (S1/S2 addendum, buy-side)",
          "window": list(WIN), "seed": SEED, "s1_reaction_buckets": s1, "s1_option_buy": s1_opt,
          "s2_random_buy_control": s2,
          "note": "underlying = NSE official EOD; option P&L = raw premium D+1->D+5, no costs; sampled option layers seed 42; excluded days counted in n_days vs n_scored"}
with open(os.path.join(OUT, "result.json"), "w") as f:
    json.dump(result, f, indent=1, default=str)
print(f"\ndone in {time.time()-t0:.0f}s -> {os.path.relpath(os.path.join(OUT, 'result.json'), ROOT)}")
