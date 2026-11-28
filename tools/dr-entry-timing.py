#!/usr/bin/env python
"""Entry-timing study (frozen protocol: docs/DR-ENTRY-TIMING-PROTOCOL.md).
RECENT-WINDOW measurement (held 1m sessions), UNDERLYING-only arms — local
data has NO 1m option premiums (daily opt-candles only), so option P&L is the
12y daily-close baseline from outputs/dr-3study-12y/result.json; this tool
answers: does an intraday 3m/VWAP entry beat the 15:14 daily entry on the
SAME high-probability days?

Signal sets (frozen, no new signal invention):
  #1: gated V3 watch-log days (outputs/dr-watch-v3/log.jsonl, non-rejected)
  #2: strong up-reaction days (results day D; reaction day R = first trading
      day after D; gap = close[R]/close[R-1]-1 >= +2%), recomputed from the
      held 12y NSE filing archive + symbol aliases + official EOD closes
READ-ONLY. 0 Dhan, 0 network. Output: outputs/dr-entry-timing/result.json.

Arms (same days, frozen):
  E0: enter at the day's 15:14 close (bot's blind spot; last observed 1m bar <=15:14)
  E1: enter at the first finalized 3m bar at/after 09:36 in the detector
      direction (direction = 09:36 close vs 09:15 open; 3m bars built from 1m)
  E2: enter at the first 1m VWAP cross in 09:15-09:45 (up or down, direction-agnostic)
Exit: T+5 held sessions' 15:14 close (underlying). PRE-COST mean/win; a
labeled 0.1% round-trip costed column. NO option P&L is fabricated.
"""
import json, os, zlib, csv, sqlite3, bisect
from datetime import datetime, timedelta
import glob

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
O1 = os.path.join(ROOT, "bt-data/one-side-1m")
WATCH = os.path.join(ROOT, "outputs/dr-watch-v3/log.jsonl")
FILING = os.path.join(ROOT, "outputs/filing-archive-12y/board-meetings.json")
SYMCHG = os.path.join(ROOT, "bt-data/nse-symbolchange.csv")
DB = os.path.join(ROOT, "data/events/events.db")
OUT = os.path.join(ROOT, "outputs/dr-entry-timing")
FWD = 5
COST_RT = 0.001
MIN_GAP = 2.0

def load1m(sym):
    """sym -> {date: [(hhmm, open, high, low, close, vol), ...]} from held files.
    Dhan 1m rows are positional arrays: [ts_ms, open, high, low, close, volume].
    ts_ms is the bar's epoch-ms; date + hhmm are derived in IST (UTC+5:30)."""
    out = {}
    for f in glob.glob(os.path.join(O1, f"{sym}__*.json.gz")):
        try:
            j = json.loads(zlib.gunzip(open(f, "rb").read()))
        except Exception:
            continue
        for row in j.get("rows", []):
            if isinstance(row, dict):
                ts = row.get("ts") or row.get("time") or 0
                o = row.get("open"); h = row.get("high"); l = row.get("low")
                c = row.get("close"); v = row.get("volume") or 0
            else:
                if len(row) < 6:
                    continue
                ts, o, h, l, c, v = row[0], row[1], row[2], row[3], row[4], row[5]
            try:
                dt = datetime.utcfromtimestamp(ts / 1000.0)
            except Exception:
                continue
            ist = dt + timedelta(hours=5, minutes=30)
            d = ist.strftime("%Y-%m-%d")
            hhmm = ist.strftime("%H%M")
            if None in (o, h, l, c):
                continue
            out.setdefault(d, []).append((hhmm, float(o), float(h), float(l), float(c), float(v)))
    for d in out:
        out[d].sort()
    return out

def vwap_cross(entries, frm="0915", to="0945"):
    """first 1m VWAP cross direction in the window; returns 'up'/'down'/None + price."""
    pv = pc = 0.0
    for (hhmm, o, h, l, c, v) in entries:
        if not (frm <= hhmm <= to):
            continue
        pv += c * v
        pc += v
        if pc == 0:
            continue
        w = pv / pc
        if c > w and o <= w:
            return "up", c
        if c < w and o >= w:
            return "down", c
    return None, None

def load_reaction_days(held_dates, min_gap=MIN_GAP):
    """Strong up-reaction days whose reaction day R is a HELD 1m date.
    Recomputed directly from the held 12y NSE filing archive + symbol aliases
    + official EOD closes (the same join as the 12y study)."""
    if not os.path.exists(FILING):
        return set()
    MON = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7,
           "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}

    def iso(d):
        p = str(d or "").split("-")
        if len(p) != 3 or p[1].lower()[:3] not in MON:
            return None
        return f"{p[2]}-{str(MON[p[1].lower()[:3]]).zfill(2)}-{p[0].zfill(2)}"

    o2n = []
    if os.path.exists(SYMCHG):
        for row in csv.DictReader(open(SYMCHG, newline="", encoding="utf-8-sig")):
            o, n, vf = (row.get("OLD SYMBOL") or "").strip(), (row.get("NEW SYMBOL") or "").strip(), iso(row.get("EFFECTIVE DATE"))
            if o and n and vf:
                o2n.append((o.upper(), vf, n.upper()))

    res = {}  # day-of-date symbol -> set of results meeting days
    for r in json.load(open(FILING, encoding="utf-8")):
        p = (r.get("purpose") or "").lower(); dsc = (r.get("desc") or "").lower()
        if not (("financial result" in p) or ("unaudited financial" in dsc) or ("results of" in p)):
            continue
        dd = iso(r.get("meetingDate")); cur = (r.get("sym") or "").upper()
        if not dd or not cur:
            continue
        al = {cur}
        for (o, vf, n) in o2n:
            if n == cur and vf > dd:
                al.add(o)
        for a in al:
            res.setdefault(a, set()).add(dd)

    sq = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    tdays = [x[0] for x in sq.execute("SELECT trade_date FROM trading_day WHERE session_type='REGULAR' ORDER BY trade_date")]
    held = set(held_dates)
    cands = set()
    for s, dset in res.items():
        for dd in dset:
            i = bisect.bisect_left(tdays, dd)
            if i >= len(tdays):
                continue
            R = tdays[i + 1] if tdays[i] == dd else tdays[i]
            if R in held:
                cands.add((R, s))
    need = {s for (_, s) in cands}
    cl = {}
    for s in need:
        for (d, c) in sq.execute("SELECT p.trade_date, p.close FROM price_daily p JOIN symbol s ON s.symbol_id=p.symbol_id WHERE p.quality='OFFICIAL_EOD' AND s.nse_symbol=?", [s]):
            cl.setdefault(s, {})[d] = c
    sq.close()
    rank = {d: i for i, d in enumerate(tdays)}
    final = set()
    for (R, s) in cands:
        c1 = cl.get(s, {}).get(R)
        r0 = rank.get(R)
        if c1 is None or r0 is None or r0 == 0:
            continue
        c0 = cl.get(s, {}).get(tdays[r0 - 1])
        if c0 is None:
            continue
        if (c1 - c0) / c0 * 100 >= min_gap:
            final.add((R, s))
    return final

def main():
    held = set()
    held_dates = set()
    for f in os.listdir(O1):
        parts = f.split("__")
        if len(parts) >= 3 and f.endswith(".json.gz"):
            held.add(parts[0])
            held_dates.add(parts[1])
    # protocol signal set #1: gated V3 watch-log days
    days = set()
    if os.path.exists(WATCH):
        for line in open(WATCH, encoding="utf-8"):
            line = line.strip()
            if not line:
                continue
            try:
                r = json.loads(line)
            except Exception:
                continue
            if not r.get("rejected") and not r.get("gatePending"):
                days.add((r.get("date"), r.get("sym")))
    # protocol signal set #2: strong up-reaction days on held 1m dates
    rx = load_reaction_days(sorted(held_dates), MIN_GAP)
    days |= rx
    need = {s for (_, s) in days} & held
    print(f"held 1m dates: {sorted(held_dates)}")
    print(f"watch-log gated days: {len(days)}; reaction days on held 1m: {len(rx)}; symbols with 1m: {len(need)}")
    data = {}
    for s in sorted(need):
        data[s] = load1m(s)
    sym_days = {s: sorted(data[s]) for s in data}

    res = {}
    n = 0
    for (d, s) in sorted(days):
        if s not in data or d not in data[s]:
            continue
        rows = data[s][d]
        if not rows:
            continue
        e0c = None
        for (hhmm, o, h, l, c, v) in rows:
            if hhmm <= "1514":
                e0c = c
        if e0c is None:
            continue
        # T+5 exit (held 1m sessions only; a gap means the exit day is not held)
        ds = sym_days[s]
        i = ds.index(d) if d in ds else -1
        if i < 0 or i + FWD >= len(ds):
            continue
        ex_day = ds[i + FWD]
        ex_rows = data[s].get(ex_day, [])
        if not ex_rows:
            continue
        ex_c = None
        for (hhmm, o, h, l, c, v) in ex_rows:
            if hhmm <= "1514":
                ex_c = c
        if ex_c is None:
            continue
        ret0 = (ex_c - e0c) / e0c * 100
        # E1: detector direction from 09:36 vs 09:15 open; enter at first 3m
        # bar boundary after 09:36
        open0915 = None
        c0936 = None
        for (hhmm, o, h, l, c, v) in rows:
            if hhmm == "0915" and open0915 is None:
                open0915 = o
            if hhmm == "0936" and c0936 is None:
                c0936 = c
        e1c = None
        if open0915 is not None and c0936 is not None:
            up = c0936 > open0915
            for (hhmm, o, h, l, c, v) in rows:
                # first finalized 3m bar after 09:36 -> the 09:37 close
                if hhmm >= "0937" and hhmm <= "0939":
                    e1c = c
                    break
        ret1 = ((ex_c - e1c) / e1c * 100) if e1c else None
        # E2: VWAP cross in first 30 min
        cr, px = vwap_cross(rows)
        ret2 = ((ex_c - px) / px * 100) if px else None
        n += 1
        res[f"{d}|{s}"] = {"exit_day": ex_day, "exit": ex_c,
                            "E0": round(ret0, 2),
                            "E1": round(ret1, 2) if ret1 is not None else None,
                            "E2": round(ret2, 2) if ret2 is not None else None,
                            "E0_costed": round(ret0 - 200 * COST_RT, 2),
                            "E1_costed": round((ret1 - 200 * COST_RT), 2) if ret1 is not None else None,
                            "E2_costed": round((ret2 - 200 * COST_RT), 2) if ret2 is not None else None,
                            "src": "watch" if (d, s) in set(days - rx) else "reaction"}
    e0 = [v["E0"] for v in res.values()]
    e1 = [v["E1"] for v in res.values() if v["E1"] is not None]
    e2 = [v["E2"] for v in res.values() if v["E2"] is not None]
    agg = {
        "n_days": n,
        "held_1m_dates": sorted(held_dates),
        "E0_1514": {"n": len(e0), "mean": round(sum(e0) / len(e0), 2) if e0 else None,
                     "win_pct": round(100 * sum(1 for v in e0 if v > 0) / max(1, len(e0)), 1)},
        "E1_3m0936": {"n": len(e1), "mean": round(sum(e1) / len(e1), 2) if e1 else None,
                      "win_pct": round(100 * sum(1 for v in e1 if v > 0) / max(1, len(e1)), 1)},
        "E2_vwap": {"n": len(e2), "mean": round(sum(e2) / len(e2), 2) if e2 else None,
                    "win_pct": round(100 * sum(1 for v in e2 if v > 0) / max(1, len(e2)), 1)},
        "verdict_rule": "an arm beats E0 iff mean > E0 mean + 2pp AND win% >= E0 win% - 3pp AND n >= 10; else NO_TIMING_EDGE",
        "costed_note": "0.1% round-trip subtracted from the costed columns (estimate, not a fill)",
        "honesty": "UNDERLYING-only arms; held 1m sessions are a recent small window; option P&L baseline is the 12y daily-close study, not 1m options",
    }
    def beats(vals, base_mean, base_win):
        if len(vals) < 10:
            return "INSUFFICIENT_N"
        w = 100 * sum(1 for v in vals if v > 0) / len(vals)
        m = sum(vals) / len(vals)
        return "BEATS_E0" if (m > base_mean + 2 and w >= base_win - 3) else "NO_TIMING_EDGE"
    agg["verdicts"] = {"E1": beats(e1, agg["E0_1514"]["mean"] or 0, agg["E0_1514"]["win_pct"]),
                       "E2": beats(e2, agg["E0_1514"]["mean"] or 0, agg["E0_1514"]["win_pct"])}
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "result.json"), "w") as f:
        json.dump({"generated": datetime.now().isoformat(),
                   "protocol": "docs/DR-ENTRY-TIMING-PROTOCOL.md",
                   "label": "UNDERLYING-ONLY recent-window arms (no 1m option premiums held; option baseline = 12y daily-close from dr-3study-12y)",
                   "summary": agg, "per_day": res}, f, indent=1)
    print(json.dumps(agg, indent=1))
    print(f"\nsaved {os.path.relpath(os.path.join(OUT, 'result.json'), ROOT)}")

if __name__ == "__main__":
    main()
