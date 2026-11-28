#!/usr/bin/env python
"""OI-signal GATE backtest, 12y (frozen protocol: docs/DR-OI-GATE-12Y-PROTOCOL.md).
READ-ONLY, 0 Dhan/network.  Variants:
  V0 OI-only        (baseline, re-measured in the same run)
  V1 OI + trend     (EMA200 on NSE official EOD; CALL above / PUT below)
  V2 OI + event     (PRIMARY_VERIFIED filing event on the symbol within D-3..D trading days)
  V3 OI + trend+event
Verdict rule (frozen): gate "works" iff hit% > V0 + 3pp AND Wilson95(variant)
does not overlap V0 point AND n_variant >= 200. Else NO_MEASURABLE_EDGE.
"""
import json, os, random, sqlite3, time
import duckdb

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAKE = os.path.join(ROOT, "data-s3/lake/parquet/opt_daily")
DB = os.path.join(ROOT, "data/events/events.db")
OUT = os.path.join(ROOT, "outputs/dr-oi-gate-12y")
WIN = ("2015-01-01", "2026-10-08")
THRESH = [5, 10]
FWD, MTH, MIN_OI = 5, 1.0, 1000
TODDAYS_BEFORE = 200          # EMA200 warm-up guard
EVENT_WINDOW = 3             # filings within D-3..D trading days count
VERDICT_LIFT = 3.0           # pp above V0 required
VERDICT_MINN = 200

t0 = time.time()
sq = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
tdays = [r[0] for r in sq.execute("SELECT trade_date FROM trading_day WHERE session_type='REGULAR' ORDER BY trade_date")]
closes_rows = sq.execute("SELECT s.nse_symbol, p.trade_date, p.close FROM price_daily p JOIN symbol s ON s.symbol_id=p.symbol_id WHERE p.quality='OFFICIAL_EOD'").fetchall()
# PRIMARY-verified event dates (published_at preferred, else first_public_at)
ev_rows = sq.execute("""
SELECT s.nse_symbol, COALESCE(si.published_at, e.first_public_at) AS d, COUNT(*) AS c
FROM event e
JOIN symbol s ON s.symbol_id=e.symbol_id
LEFT JOIN event_source es ON es.event_id=e.event_id AND es.role='ORIGINAL'
LEFT JOIN source_item si ON si.item_id=es.item_id
WHERE e.verification='PRIMARY_VERIFIED'
GROUP BY 1,2""").fetchall()
sq.close()
rank = {d: i for i, d in enumerate(tdays)}

# closes dict + EMA200 per symbol (standard EMA alpha=2/201 over chronological closes)
cl = {}
for (s, d, c) in closes_rows:
    if c is not None:
        cl.setdefault(s, {})[d] = c
print(f"closes: {len(closes_rows)} rows ({time.time()-t0:.0f}s)")
ema = {}   # sym -> day -> ema200 (None if warm-up insufficient)
alpha = 2.0 / 201
for s, dm in cl.items():
    ds = sorted(dm)
    out, e, cnt = {}, None, 0.0
    for d in ds:
        c = dm[d]
        e = c if e is None else alpha*c + (1-alpha)*e
        cnt += 1
        out[d] = e if cnt > TODDAYS_BEFORE else None
    ema[s] = out

# event window: per symbol -> sorted list of (rank, count)
# NOTE: published_at/first_public_at are full timestamps -> date part only
evmap = {}
evmap_res = {}   # same but results-meetings only (informational V2b)
for (s, d, c) in ev_rows:
    r = rank.get(str(d)[:10])
    if r is None:
        continue
    evmap.setdefault(s, []).append((r, c))
for s in evmap:
    evmap[s].sort()

# 12-year board-meeting filing archive (outputs/filing-archive-12y/raw/*.json,
# NSE .in API, this machine 2026-11-16). meetingDate is the MEETING date; the
# public intimation lands ~1 trading day earlier, so gating on meetingDate is
# conservative (no look-ahead: information was public BEFORE the gate day).
# Symbol = NSE CURRENT symbol (day-of-date symbol not re-mapped: labeled gap).
FILING_RAW = os.path.join(ROOT, "outputs/filing-archive-12y/raw")
MON = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
       "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}

def iso_of_meeting(md):
    parts = str(md or "").split("-")  # "31-Oct-2024"
    if len(parts) != 3 or parts[1].lower()[:3] not in MON:
        return None
    return f"{parts[2]}-{str(MON[parts[1].lower()[:3]]).zfill(2)}-{parts[0].zfill(2)}"

# NSE's own symbol-change archive (public, no auth) so filings can be re-registered
# under the bhavcopy symbol-of-the-day (the feed files old meetings under CURRENT symbols).
SYMCHG_CSV = os.path.join(ROOT, "bt-data/nse-symbolchange.csv")
old_to_new = []  # (old_sym, valid_from_iso, new_sym)
def iso_from_dmy(d):  # "30-OCT-2019" -> "2019-10-30"
    p = str(d).split("-")
    if len(p) != 3 or p[1].lower()[:3] not in MON:
        return None
    return f"{p[2]}-{str(MON[p[1].lower()[:3]]).zfill(2)}-{p[0].zfill(2)}"
import csv as _csv
try:
    with open(SYMCHG_CSV, newline="", encoding="utf-8-sig") as f:
        for row in _csv.DictReader(f):
            old = (row.get("OLD SYMBOL") or "").strip()
            new = (row.get("NEW SYMBOL") or "").strip()
            vf = iso_from_dmy(row.get("EFFECTIVE DATE") or "")
            if old and new and vf:
                old_to_new.append((old.upper(), vf, new.upper()))
except FileNotFoundError:
    old_to_new = []
print(f"symbol-change map: {len(old_to_new)} rows from {SYMCHG_CSV.split('/')[-1]}")

def aliases_for(cur_sym, iso_day):
    """all symbols that referred to this company on iso_day (current + any old in effect then)."""
    al = {cur_sym}
    for (old, vf, new) in old_to_new:
        if new == cur_sym.upper() and str(vf)[:10] > iso_day:
            al.add(old)          # the old symbol was in use on that day
    return al

filing_months = 0
filing_rows = 0
if os.path.isdir(FILING_RAW):
    for fn in sorted(os.listdir(FILING_RAW)):
        if not fn.endswith(".json"):
            continue
        try:
            c = json.load(open(os.path.join(FILING_RAW, fn)))
        except Exception:
            continue
        rows = c.get("rows") or []
        if not rows:
            continue
        filing_months += 1
        filing_rows += len(rows)
        for r in rows:
            cur = (r.get("sym") or "").upper()
            iso = iso_of_meeting(r.get("meetingDate"))
            if not cur or iso is None:
                continue
            rn = rank.get(iso)
            if rn is None:
                continue
            purpose = (r.get("purpose") or "").lower()
            desc = (r.get("desc") or "").lower()
            is_res = ("financial result" in purpose) or ("unaudited financial" in desc) or ("results of" in purpose)
            for a in aliases_for(cur, iso):
                evmap.setdefault(a, []).append((rn, 1))
                if is_res:
                    evmap_res.setdefault(a, []).append((rn, 1))
for s in evmap:
    evmap[s].sort()
for s in evmap_res:
    evmap_res[s].sort()
print(f"filing archive: {filing_months} months / {filing_rows} rows -> {sum(len(v) for v in evmap.values())} filing-days "
      f"(results-only: {sum(len(v) for v in evmap_res.values())}) [meetingDate-gated, conservative, no look-ahead]")

import bisect
def ev_count(s, rnk):
    """sum of filing counts in (rnk-EVENT_WINDOW, rnk]  -> D-3..D inclusive"""
    lst = evmap.get(s)
    if not lst:
        return 0
    rs = [x[0] for x in lst]
    lo = bisect.bisect_right(rs, rnk - EVENT_WINDOW)
    hi = bisect.bisect_right(rs, rnk)
    return sum(lst[i][1] for i in range(lo, hi))

# ---- option OI data (same as parent backtest) ----
print("loading opt_daily parquet ...")
con = duckdb.connect()
_TD = os.path.join(ROOT, "tmp-duckdb"); os.makedirs(_TD, exist_ok=True)
con.execute("SET temp_directory=?", [_TD]); con.execute("SET memory_limit='8GB'")
con.execute("""
CREATE TABLE sig AS
WITH p AS (SELECT date, sym, type, SUM(oi) AS oi FROM read_parquet(?) WHERE instrument='OPTSTK' AND oi>0 GROUP BY 1,2,3),
day AS (SELECT c.date, c.sym, c.oi AS ce, p.oi AS pe
       FROM (SELECT * FROM p WHERE type='CE') c FULL JOIN (SELECT * FROM p WHERE type='PE') p USING(date, sym))
SELECT d.date, d.sym,
       CASE WHEN v.cep>0 THEN (d.ce-v.cep)/v.cep*100 END AS ce_chg,
       CASE WHEN v.pep>0 THEN (d.pe-v.pep)/v.pep*100 END AS pe_chg
FROM day d
JOIN (SELECT date, sym, LAG(ce) OVER w AS cep, LAG(pe) OVER w AS pep FROM day WINDOW w AS (PARTITION BY sym ORDER BY date)) v USING(date, sym)
WHERE d.ce IS NOT NULL AND d.pe IS NOT NULL AND v.cep>0 AND v.pep>0 AND d.ce>=? AND d.pe>=?
""", [os.path.join(LAKE, "year=*/part.parquet"), MIN_OI, MIN_OI])
n_sig = con.execute("SELECT COUNT(*) FROM sig").fetchone()[0]
print(f"  sig rows (all days, both sides): {n_sig} ({time.time()-t0:.0f}s)")

def wilson(k, n, z=1.96):
    if not n:
        return None
    p = k/n; den = 1+z*z/n
    s = (p*(1-p)/n + z*z/(4*n*n))**0.5
    return [round(100*(p+z*z/(2*n)-z*s)/den), round(100*(p+z*z/(2*n)+z*s)/den)]

result = {"generated": "2026-11-16", "protocol": "docs/DR-OI-GATE-12Y-PROTOCOL.md",
          "window": list(WIN), "thresholds": THRESH, "forward_days": FWD,
          "event_window_trading_days": EVENT_WINDOW, "verdict_rule": "lift>=3pp over V0, CI no overlap, n>=200"}

for th in THRESH:
    for side in ("CALL", "PUT"):
        ttype = "CE" if side == "CALL" else "PE"
        cond = f"ce_chg>={th} AND pe_chg<=-{th}" if side == "CALL" else f"pe_chg>={th} AND ce_chg<=-{th}"
        sigdays = con.execute(f"SELECT date, sym FROM sig WHERE {cond} AND date BETWEEN ? AND ?", [WIN[0], WIN[1]]).fetchall()
        print(f"\n== {th}% {side}: {len(sigdays)} signal days ==")
        variants = {}
        vstats = {}
        for vn in ("V0", "V1", "V2", "V3"):
            vals, no_ema, no_ev = [], 0, 0
            for (d, s) in sigdays:
                rnk = rank.get(d)
                if rnk is None:
                    continue
                if vn in ("V1", "V3"):
                    e = ema.get(s, {}).get(d)
                    if e is None:
                        no_ema += 1; continue
                    close_d = cl.get(s, {}).get(d)
                    if close_d is None:
                        continue
                    if side == "CALL" and not (close_d > e):
                        continue
                    if side == "PUT" and not (close_d < e):
                        continue
                if vn in ("V2", "V3"):
                    if ev_count(s, rnk) < 1:
                        no_ev += 1; continue
                dd = tdays[rnk + FWD] if rnk + FWD < len(tdays) else None
                a = cl.get(s, {}).get(d); b = cl.get(s, {}).get(dd) if dd else None
                if a is None or b is None:
                    continue
                vals.append((b - a) / a * 100)
            up = sum(1 for v in vals if v > MTH)
            dn = sum(1 for v in vals if v < -MTH)
            amb = len(vals) - up - dn
            hit = up if side == "CALL" else dn
            scored = up + dn + amb
            vstats[vn] = {"n": len(vals), "hit": hit, "ambiguous": amb,
                          "hit_rate": round(100*hit/max(1, scored), 2) if scored else None,
                          "wilson95": wilson(hit, scored)}
            if vn == "V1":
                vstats[vn]["no_ema_excluded"] = no_ema
            if vn == "V2":
                vstats[vn]["no_event_excluded"] = no_ev
            if vn == "V3":
                vstats[vn].update(no_ema=no_ema, no_event=no_ev)
            print(f"   {vn}: n={len(vals)} hit_rate={vstats[vn]['hit_rate']}% CI={vstats[vn]['wilson95']}")
        # frozen verdict
        v0 = vstats["V0"]["hit_rate"]
        verdicts = {}
        for vn in ("V1", "V2", "V3"):
            c = vstats[vn]
            lift = (c["hit_rate"] - v0) if (c["hit_rate"] is not None and v0 is not None) else None
            ci = c["wilson95"]
            overlap = not (ci and v0 is not None and not (ci[0] <= v0 <= ci[1]))
            ok = lift is not None and lift >= VERDICT_LIFT and c["n"] >= VERDICT_MINN and overlap
            verdicts[vn] = {"lift_pp": round(lift, 2) if lift is not None else None,
                            "n_ok": c["n"] >= VERDICT_MINN, "ci_excludes_v0": overlap,
                            "verdict": ("GATE_WORKS" if ok else "NO_MEASURABLE_EDGE")}
            print(f"   VERDICT {vn}: lift={verdicts[vn]['lift_pp']}pp n_ok={verdicts[vn]['n_ok']} ci_excl={overlap} -> {verdicts[vn]['verdict']}")
        result[f"{th}%/{side}"] = {"variants": vstats, "verdicts": verdicts, "v0_rate": v0}

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "result.json"), "w") as f:
    json.dump(result, f, indent=1, default=str)
print(f"\ndone in {time.time()-t0:.0f}s -> {os.path.relpath(os.path.join(OUT, 'result.json'), ROOT)}")
