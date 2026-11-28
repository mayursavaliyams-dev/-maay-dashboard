#!/usr/bin/env python
"""Three 12-year studies (frozen protocol: docs/DR-3STUDY-12Y-PROTOCOL.md).
READ-ONLY over local data. 0 Dhan, 0 network, 0 bot.
  Study A: short-premium (SELL) lane on OI build days (single side + straddle)
  Study B: pre-blast detection (5% / 7% underlying moves within 5 trading days)
  Study C: results-day reaction classes -> next-5-days probability + option side P&L
Output: outputs/dr-3study-12y/result.json (+ printed tables).
"""
import json, os, random, sqlite3, time
import bisect
import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAKE = os.path.join(ROOT, "data-s3/lake/parquet/opt_daily")
DB = os.path.join(ROOT, "data/events/events.db")
FILING = os.path.join(ROOT, "outputs/filing-archive-12y/board-meetings.json")
SYMCHG = os.path.join(ROOT, "bt-data/nse-symbolchange.csv")
OUT = os.path.join(ROOT, "outputs/dr-3study-12y")
WIN = ("2015-01-01", "2026-10-08")
THRESH = [5, 10, 25]
FWD = 5
MTH = 1.0
MIN_OI = 1000
SEED = 42
SAMPLE = 600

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
print(f"closes: {len(closes_rows)} rows / {len(cl)} symbols ({time.time()-t0:.0f}s)")

con = duckdb.connect()
TD = os.path.join(ROOT, "tmp-duckdb"); os.makedirs(TD, exist_ok=True)
con.execute("SET temp_directory=?", [TD]); con.execute("SET memory_limit='8GB'")
con.execute("CREATE TABLE tday(day VARCHAR, rnk INTEGER)")
con.executemany("INSERT INTO tday VALUES (?,?)", [(d, i) for i, d in enumerate(tdays)])

print("loading opt_daily parquet (OPTSTK) ...")
con.execute("""
CREATE TABLE opt AS SELECT date, sym, type, expiry, strike, oi, close AS prem
FROM read_parquet(?) WHERE instrument='OPTSTK' AND date BETWEEN '2015-01-01' AND '2026-10-08'
""", [os.path.join(LAKE, "year=*/part.parquet")])
n_opt = con.execute("SELECT COUNT(*) FROM opt").fetchone()[0]
print(f"  opt rows: {n_opt} ({time.time()-t0:.0f}s)")

con.execute("""
CREATE TABLE sig AS
WITH p AS (SELECT date, sym, type, SUM(oi) AS oi FROM opt WHERE oi>0 GROUP BY 1,2,3),
day AS (SELECT c.date, c.sym, c.oi AS ce, p.oi AS pe
        FROM (SELECT * FROM p WHERE type='CE') c
        FULL JOIN (SELECT * FROM p WHERE type='PE') p USING(date, sym))
SELECT d.date, d.sym,
       CASE WHEN v.cep>0 THEN (d.ce-v.cep)/v.cep*100 END AS ce_chg,
       CASE WHEN v.pep>0 THEN (d.pe-v.pep)/v.pep*100 END AS pe_chg
FROM day d
JOIN (SELECT date, sym, LAG(ce) OVER w AS cep, LAG(pe) OVER w AS pep
      FROM day WINDOW w AS (PARTITION BY sym ORDER BY date)) v USING(date, sym)
WHERE d.ce IS NOT NULL AND d.pe IS NOT NULL AND v.cep>0 AND v.pep>0 AND d.ce>=? AND d.pe>=?
""", [MIN_OI, MIN_OI])
n_sig = con.execute("SELECT COUNT(*) FROM sig").fetchone()[0]
print(f"  sig rows: {n_sig}")

# active-expiry ATM resolution for a set of (date, sym) pairs.
# uc2 (built by build_uc2 for the study's symbols) carries official EOD closes;
# the active expiry is the one with the largest total OI on that day; the ATM
# strike is the one nearest the underlying close, within +-8% (frozen protocol).
def resolve_atm(picked, t1_map=None, t5_map=None):
    """picked: list of (date, sym). Returns {(date,sym): (expiry, strike)}."""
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

# per-symbol-day official close lookup table (only symbols we need, all days)
def build_uc2(syms):
    pairs = []
    for s in set(syms):
        for d, c in cl.get(s, {}).items():
            pairs.append((s, d, c))
    con.execute("CREATE OR REPLACE TABLE uc2(sym VARCHAR, day VARCHAR, close DOUBLE)")
    con.executemany("INSERT INTO uc2 VALUES (?,?,?)", pairs)
    print(f"  uc2: {len(pairs)} close rows for {len(set(syms))} symbols")

def prem_lookup(pairs):
    """pairs: list of (date, sym, expiry, strike, type) -> {key: prem}"""
    if not pairs:
        return {}
    uniq = {}
    for p in pairs:
        uniq[(p[0], p[1], p[2], p[3], p[4])] = None
    keys = list(uniq)
    con.execute("CREATE OR REPLACE TABLE sel3(date VARCHAR, sym VARCHAR, expiry VARCHAR, strike DOUBLE, typ VARCHAR)")
    con.executemany("INSERT INTO sel3 VALUES (?,?,?,?,?)", keys)
    rows = con.execute("""
    SELECT s.date, s.sym, s.expiry, s.strike, s.typ, o.prem
    FROM sel3 s JOIN opt o
      ON o.date=s.date AND o.sym=s.sym AND o.expiry=s.expiry AND o.strike=s.strike AND o.type=s.typ
    """).fetchall()
    return {(r[0], r[1], r[2], r[3], r[4]): r[5] for r in rows}

def trimmed(vals, pct=0.1):
    if len(vals) < 10:
        return None
    s2 = sorted(vals)
    k = max(1, int(len(s2) * pct))
    return round(sum(s2[k:len(s2)-k]) / (len(s2) - 2 * k), 2)

def wilson(k, n, z=1.96):
    if not n:
        return None
    p = k / n; den = 1 + z * z / n
    s = (p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5
    return [round(100 * (p + z * z / (2 * n) - z * s) / den), round(100 * (p + z * z / (2 * n) + z * s) / den)]

result = {"generated": "2026-11-16", "protocol": "docs/DR-3STUDY-12Y-PROTOCOL.md",
          "window": list(WIN), "seed": SEED, "option_sample_cap": SAMPLE,
          "note": "option P&L = raw premium move (close-to-close, same contract), NO costs/spread; underlying = NSE official EOD"}

sig_days_all = con.execute("SELECT date, sym, ce_chg, pe_chg FROM sig WHERE date BETWEEN ? AND ?", [WIN[0], WIN[1]]).fetchall()
print(f"signal-window sig rows: {len(sig_days_all)} ({time.time()-t0:.0f}s)")

def dplus(day, n):
    r = rank.get(day)
    return tdays[r + n] if (r is not None and r + n < len(tdays)) else None

# ---------------- STUDY B: pre-blast (underlying, FULL sample, fast) ----------------
print("\nSTUDY B: pre-blast base rates ...")
bbase = {}
blast_vals_all = []
for (d, s, cc, pp) in sig_days_all:
    pass
# compute base blast rates over ALL eligible days (not just signal days)
all_day_syms = con.execute("SELECT DISTINCT date, sym FROM sig WHERE date BETWEEN ? AND ?", [WIN[0], WIN[1]]).fetchall()
bl5 = bl7 = up5 = up7 = dn5 = dn7 = 0
n_all = 0
for (d, s) in all_day_syms:
    dd = dplus(d, FWD)
    if dd is None:
        continue
    a = cl.get(s, {}).get(d); b = cl.get(s, {}).get(dd)
    if a is None or b is None:
        continue
    n_all += 1
    mv = (b - a) / a * 100
    if mv > 5: up5 += 1
    if mv > 7: up7 += 1
    if mv < -5: dn5 += 1
    if mv < -7: dn7 += 1
    if abs(mv) > 5: bl5 += 1
    if abs(mv) > 7: bl7 += 1
bbase["all_elig_days"] = {"n": n_all, "P_abs5": round(100 * bl5 / max(1, n_all), 1),
                          "P_abs7": round(100 * bl7 / max(1, n_all), 1),
                          "P_up_gt5": round(100 * up5 / max(1, n_all), 1),
                          "P_up_gt7": round(100 * up7 / max(1, n_all), 1),
                          "P_dn_lt_5": round(100 * dn5 / max(1, n_all), 1),
                          "P_dn_lt_7": round(100 * dn7 / max(1, n_all), 1)}
print("  base:", bbase["all_elig_days"])

study_b = {}
for th in THRESH:
    for side in ("CALL", "PUT"):
        cond = f"ce_chg>={th} AND pe_chg<=-{th}" if side == "CALL" else f"pe_chg>={th} AND ce_chg<=-{th}"
        rows = con.execute(f"SELECT date, sym FROM sig WHERE {cond} AND date BETWEEN ? AND ?", [WIN[0], WIN[1]]).fetchall()
        c5 = c7 = cu5 = cdn5 = nsc = 0
        per_year = {}
        for (d, s) in rows:
            dd = dplus(d, FWD)
            a = cl.get(s, {}).get(d); b = cl.get(s, {}).get(dd) if dd else None
            if a is None or b is None:
                continue
            mv = (b - a) / a * 100
            nsc += 1
            y = str(d)[:4]
            per_year.setdefault(y, [0, 0, 0])
            per_year[y][0] += 1
            if abs(mv) > 5:
                c5 += 1; per_year[y][1] += 1
            if abs(mv) > 7:
                c7 += 1; per_year[y][2] += 1
            if side == "CALL":
                if mv > 5: cu5 += 1
                if mv < -5: cdn5 += 1
        study_b[f"{th}%/{side}"] = {
            "n_scored": nsc,
            "P_abs5": round(100 * c5 / max(1, nsc), 1), "P_abs7": round(100 * c7 / max(1, nsc), 1),
            "P_up5_given": round(100 * cu5 / max(1, nsc), 1) if side == "CALL" else None,
            "P_dn5_given": round(100 * cdn5 / max(1, nsc), 1) if side == "CALL" else None,
            "P_dn5_given": round(100 * cdn5 / max(1, nsc), 1) if side == "PUT" else None,
            "per_year": {y: {"n": v[0], "blast5": v[1], "blast7": v[2]} for y, v in sorted(per_year.items())},
        }
        print(f"  {th}% {side}: n={nsc} P(|5d|>5%)={study_b[f'{th}%/{side}']['P_abs5']}% >7%={study_b[f'{th}%/{side}']['P_abs7']}% (base {bbase['all_elig_days']['P_abs5']}/{bbase['all_elig_days']['P_abs7']})")
result["studyB"] = {"base": bbase["all_elig_days"], "cells": study_b,
                    "verdict_rule": "pre-blast edge iff P(blast5|signal) - base >= 2pp AND Wilson95 excludes base AND n>=200; verdicts per cell in the JSON"}

# ---------------- STUDY A: option BUY lane (owner: ONLY buy side) ----------------
# A1: BUY the option on the build side (CALL build -> buy CE, PUT build -> buy PE),
#     enter at D+1 close, exit D+5 close of the SAME contract.
# A2: LONG straddle (buy CE+PE) on any build >=10%, same D+1 -> D+5 window.
# P&L = raw premium move, NO costs/spread. win% = P(pnl > 0).
print("\nSTUDY A: option BUY lane (owner: buy side only) ...")
build_uc2([s for (d, s, c, p) in sig_days_all])
study_a = {}
for th in THRESH:
    for side in ("CALL", "PUT"):
        cond = f"ce_chg>={th} AND pe_chg<=-{th}" if side == "CALL" else f"pe_chg>={th} AND ce_chg<=-{th}"
        sel = con.execute(f"SELECT date, sym FROM sig WHERE {cond} AND date BETWEEN ? AND ?", [WIN[0], WIN[1]]).fetchall()
        atm = resolve_atm(sel, None, None)
        prem_pairs = []
        for (d, s) in atm:
            e, x = dplus(d, 1), dplus(d, FWD)
            if e is None or x is None:
                continue
            exp, stk = atm[(d, s)]
            ttype = "CE" if side == "CALL" else "PE"
            prem_pairs.append((e, s, exp, stk, ttype))
            prem_pairs.append((x, s, exp, stk, ttype))
        pl = prem_lookup(prem_pairs)
        recs = []
        for (d, s) in atm:
            e, x = dplus(d, 1), dplus(d, FWD)
            exp, stk = atm[(d, s)]
            ttype = "CE" if side == "CALL" else "PE"
            p1 = pl.get((e, s, exp, stk, ttype))
            p5 = pl.get((x, s, exp, stk, ttype))
            if p1 is None or p1 <= 0:
                recs.append([d, s, "NO_ENTRY"]); continue
            if p5 is None:
                recs.append([d, s, "NO_EXIT"]); continue
            pnl = (p5 - p1) / p1 * 100          # BUY: long the option
            recs.append([d, s, round(pnl, 2)])
        ok = [r[2] for r in recs if isinstance(r[2], (int, float))]
        win = sum(1 for v in ok if v > 0)
        per_year = {}
        for (d, s, st) in recs:
            if not isinstance(st, (int, float)):
                continue
            y = str(d)[:4]
            per_year.setdefault(y, []).append(st > 0)
        study_a[f"{th}%/{side}"] = {
            "n_traded": len(ok),
            "win_pct": round(100 * win / max(1, len(ok)), 1) if ok else None,
            "mean_pct": round(sum(ok) / len(ok), 2) if ok else None,
            "trimmed10": trimmed(ok),
            "worst": min(ok) if ok else None,
            "no_entry": sum(1 for r in recs if r[2] == "NO_ENTRY"),
            "no_exit": sum(1 for r in recs if r[2] == "NO_EXIT"),
            "per_year_win_pct": {y: round(100 * sum(v) / len(v), 1) for y, v in sorted(per_year.items()) if len(v) >= 10},
        }
        print(f"  A1 {th}% {side}: traded={len(ok)} win%={study_a[f'{th}%/{side}']['win_pct']} mean={study_a[f'{th}%/{side}']['mean_pct']}% trimmed={study_a[f'{th}%/{side}']['trimmed10']}% worst={study_a[f'{th}%/{side}']['worst']}")
# straddle arm: any build >=10%
strad = con.execute(f"SELECT date, sym FROM sig WHERE (ce_chg>=10 OR pe_chg>=10) AND date BETWEEN ? AND ?", [WIN[0], WIN[1]]).fetchall()
atm_s = resolve_atm(strad, None, None)
pairs = []
for (d, s) in atm_s:
    e, x = dplus(d, 1), dplus(d, FWD)
    if e is None or x is None:
        continue
    exp, stk = atm_s[(d, s)]
    pairs += [(e, s, exp, stk, "CE"), (e, s, exp, stk, "PE"), (x, s, exp, stk, "CE"), (x, s, exp, stk, "PE")]
pl_s = prem_lookup(pairs)
recs = []
for (d, s) in atm_s:
    e, x = dplus(d, 1), dplus(d, FWD)
    exp, stk = atm_s[(d, s)]
    ce1, pe1 = pl_s.get((e, s, exp, stk, "CE")), pl_s.get((e, s, exp, stk, "PE"))
    ce5, pe5 = pl_s.get((x, s, exp, stk, "CE")), pl_s.get((x, s, exp, stk, "PE"))
    if ce1 is None or pe1 is None or ce1 <= 0 or pe1 <= 0:
        recs.append([d, s, "NO_ENTRY"]); continue
    if ce5 is None or pe5 is None:
        recs.append([d, s, "NO_EXIT"]); continue
    pnl = (ce5 + pe5 - ce1 - pe1) / (ce1 + pe1) * 100   # BUY: long straddle
    recs.append([d, s, round(pnl, 2)])
ok = [r[2] for r in recs if isinstance(r[2], (int, float))]
study_a["straddle/any10+"] = {
    "n_traded": len(ok),
    "win_pct": round(100 * sum(1 for v in ok if v > 0) / max(1, len(ok)), 1) if ok else None,
    "mean_pct": round(sum(ok) / len(ok), 2) if ok else None,
    "trimmed10": trimmed(ok),
    "worst": min(ok) if ok else None,
    "no_entry": sum(1 for r in recs if r[2] == "NO_ENTRY"),
    "no_exit": sum(1 for r in recs if r[2] == "NO_EXIT"),
}
print(f"  A2 straddle(any build>=10%): traded={len(ok)} win%={study_a['straddle/any10+']['win_pct']} mean={study_a['straddle/any10+']['mean_pct']}%")
result["studyA"] = study_a

# ---------------- STUDY C: results-day reactions ----------------
print("\nSTUDY C: results-day reaction classes ...")
MON = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}

def iso_from_dmy(d):
    p = str(d or "").split("-")
    if len(p) != 3 or p[1].lower()[:3] not in MON:
        return None
    return f"{p[2]}-{str(MON[p[1].lower()[:3]]).zfill(2)}-{p[0].zfill(2)}"

# symbol aliases (NSE current symbol -> day-of-date symbol)
import csv
old_to_new = []
try:
    with open(SYMCHG, newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            old = (row.get("OLD SYMBOL") or "").strip()
            new = (row.get("NEW SYMBOL") or "").strip()
            vf = iso_from_dmy(row.get("EFFECTIVE DATE"))
            if old and new and vf:
                old_to_new.append((old.upper(), vf, new.upper()))
except FileNotFoundError:
    pass
print(f"  symbol-change map: {len(old_to_new)} rows")

fil = json.load(open(FILING))
res_days = {}   # (day_of_date_sym, iso) -> True
no_alias = 0
for r in fil:
    p = (r.get("purpose") or "").lower()
    dsc = (r.get("desc") or "").lower()
    is_res = ("financial result" in p) or ("unaudited financial" in dsc) or ("results of" in p)
    if not is_res:
        continue
    iso = iso_from_dmy(r.get("meetingDate"))
    cur = (r.get("sym") or "").upper()
    if iso is None or not cur:
        continue
    aliases = {cur}
    for (old, vf, new) in old_to_new:
        if new == cur and vf > iso:
            aliases.add(old)
    for a in aliases:
        res_days.setdefault(a, set()).add(iso)
n_res_pairs = sum(len(v) for v in res_days.values())
print(f"  results filing-days (aliased): {n_res_pairs}")

study_c = {}
CLS = [("STRONG_UP", lambda g: g >= 2), ("UP", lambda g: 1 <= g < 2),
       ("MIXED", lambda g: -1 < g < 1), ("DOWN", lambda g: -2 < g < -1),
       ("STRONG_DOWN", lambda g: g <= -2)]
for cname, cf in CLS:
    rows = []
    for (s, dset) in res_days.items():
        for iso in dset:
            # find reaction day R = first trading day STRICTLY after iso
            lo = bisect.bisect_left(tdays, iso)
            # if iso itself is a trading day, strictly-after means lo+1; otherwise lo
            iR = lo + 1 if lo < len(tdays) and tdays[lo] == iso else lo
            if iR >= len(tdays):
                continue
            R = tdays[iR]
            Rprev = tdays[iR - 1]
            c1 = cl.get(s, {}).get(Rprev); c0 = cl.get(s, {}).get(R)
            if c1 is None or c0 is None:
                continue
            gap = (c0 - c1) / c1 * 100
            if cf(gap):
                dd = dplus(R, FWD)
                fwd = cl.get(s, {}).get(dd) if dd else None
                rows.append({"s": s, "R": R, "gap": round(gap, 2),
                             "fwd5": round((fwd - c0) / c0 * 100, 2) if fwd is not None else None,
                             "no_fwd": fwd is None})
    if not rows:
        study_c[cname] = {"n": 0}
        continue
    up = sum(1 for r in rows if r["fwd5"] is not None and r["fwd5"] > MTH)
    dn = sum(1 for r in rows if r["fwd5"] is not None and r["fwd5"] < -MTH)
    sc = up + dn
    study_c[cname] = {
        "n_days": len(rows), "n_scored": sc, "no_fwd": sum(1 for r in rows if r["no_fwd"]),
        "P_continue_up": round(100 * up / max(1, sc), 1) if sc else None,
        "P_cont_down": round(100 * dn / max(1, sc), 1) if sc else None,
        "mean_fwd5": round(sum(r["fwd5"] for r in rows if r["fwd5"] is not None) / max(1, sc), 2) if sc else None,
        "wilson95": wilson(up + dn, sc),
        "samples": rows[:2000],   # keep a slice for the option layer below
    }
    print(f"  {cname}: n={len(rows)} P(up>+1%)={study_c[cname]['P_continue_up']} P(dn<-1%)={study_c[cname]['P_cont_down']} mean5d={study_c[cname]['mean_fwd5']}%")

# option side P&L per class (sampled <=600/class, seed 42)
print("STUDY C option layer (buy/sell ATM on R+1, exit R+5, sampled) ...")
build_uc2([r["s"] for c in study_c.values() for r in c.get("samples", []) if isinstance(r, dict)])
study_c_opt = {}
for cname in ("STRONG_UP", "UP", "MIXED", "DOWN", "STRONG_DOWN"):
    c = study_c.get(cname) or {}
    smp = c.get("samples") or []
    random.Random(SEED + len(cname)).shuffle(smp)
    smp = smp[:SAMPLE]
    pairs = []
    valid = []
    for r in smp:
        R1 = dplus(r["R"], 1)
        R5 = dplus(r["R"], FWD)
        if R1 is None or R5 is None:
            continue
        valid.append((r, R1, R5))
    atm_c = resolve_atm([(r["R"], r["s"]) for (r, R1, R5) in valid], None, None)
    for (r, R1, R5) in valid:
        key = (r["R"], r["s"])
        if key not in atm_c:
            continue
        exp, stk = atm_c[key]
        pairs += [(R1, r["s"], exp, stk, "CE"), (R5, r["s"], exp, stk, "CE"),
                  (R1, r["s"], exp, stk, "PE"), (R5, r["s"], exp, stk, "PE")]
    pl_c = prem_lookup(pairs)
    ca_b = ca_s = cb_b = cb_s = 0
    ca_tot = []
    for (r, R1, R5) in valid:
        key = (r["R"], r["s"])
        if key not in atm_c:
            continue
        exp, stk = atm_c[key]
        ce1 = pl_c.get((R1, r["s"], exp, stk, "CE"))
        ce5 = pl_c.get((R5, r["s"], exp, stk, "CE"))
        pe1 = pl_c.get((R1, r["s"], exp, stk, "PE"))
        pe5 = pl_c.get((R5, r["s"], exp, stk, "PE"))
        if None in (ce1, ce5, pe1, pe5) or ce1 <= 0 or pe1 <= 0:
            continue
        up_react = r["gap"] >= 1
        down_react = r["gap"] <= -1
        if cname in ("MIXED",):
            continue
        if up_react or down_react:
            # CA = buy the side the reaction went; CB = opposite
            if up_react:
                ca = (ce5 - ce1) / ce1 * 100; cb = (pe5 - pe1) / pe1 * 100
            else:
                ca = (pe5 - pe1) / pe1 * 100; cb = (ce5 - ce1) / ce1 * 100
            ca_b += 1; cb_b += 1
            ca_tot.append(ca)
            if ca > 0: ca_s += 1
            if cb > 0: cb_s += 1
    study_c_opt[cname] = {
        "n_option_trades": ca_b,
        "P_CA_positive": round(100 * ca_s / max(1, ca_b), 1) if ca_b else None,
        "P_CB_positive": round(100 * cb_s / max(1, ca_b), 1) if ca_b else None,
        "mean_CA_pct": round(sum(ca_tot) / len(ca_tot), 2) if ca_tot else None,
        "note": "CA = buy option in reaction direction on R+1; CB = opposite side; raw premium, no costs",
    }
    print(f"  {cname} opt: n={ca_b} P(CA>0)={study_c_opt[cname]['P_CA_positive']} P(CB>0)={study_c_opt[cname]['P_CB_positive']} meanCA={study_c_opt[cname]['mean_CA_pct']}")
result["studyC"] = {"classes": {k: {kk: vv for kk, vv in v.items() if kk != "samples"} for k, v in study_c.items()},
                    "option_side": study_c_opt}

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "result.json"), "w") as f:
    json.dump(result, f, indent=1, default=str)
print(f"\ndone in {time.time()-t0:.0f}s -> {os.path.relpath(os.path.join(OUT, 'result.json'), ROOT)}")
