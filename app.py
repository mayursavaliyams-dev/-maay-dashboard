"""
Local signal dashboard server.

Reads what AmiBroker writes into ami_export and serves a filterable API + UI.

    python -m uvicorn app:app --host 127.0.0.1 --port 8787
"""
from __future__ import annotations

import csv
import json
import os
import re
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Query
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

BASE = Path(os.environ.get("AMI_EXPORT_DIR", r"C:\Users\Admin\Documents\ami_export"))
SIGNALS_JSON = BASE / "signals.json"
SIGNALS_JS = BASE / "signals.js"
OPT_MASTER = BASE / "options" / "option_master.csv"
DEAD_LIST = BASE / "options" / "dead_symbols.txt"

HERE = Path(__file__).parent
app = FastAPI(title="Signal Dashboard", docs_url="/api/docs")

OPT_RE = re.compile(r"^(?P<u>[A-Z&:\-\.]+?)(?P<e>\d{6})(?P<t>[CP])(?P<k>-?\d+(?:\.\d+)?)$")
INDEX_NAMES = {"NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50",
               "NIFTYFPI", "SENSEX", "BANKEX"}


# ---------------------------------------------------------------- source data

def _read_signal_file() -> dict:
    """signals.json if present, else strip the `window.SIGDATA=` wrapper off signals.js."""
    for path in (SIGNALS_JSON, SIGNALS_JS):
        if not path.exists():
            continue
        text = path.read_text(encoding="utf-8", errors="ignore").strip()
        start, end = text.find("{"), text.rfind("}")
        if start == -1 or end == -1:
            continue
        try:
            data = json.loads(text[start:end + 1])
        except json.JSONDecodeError:
            continue
        data["_source"] = path.name
        data["_mtime"] = path.stat().st_mtime
        return data
    return {"updated": "", "rows": [], "_source": None, "_mtime": 0}


@lru_cache(maxsize=1)
def _master(_stamp: float) -> dict[str, dict]:
    out: dict[str, dict] = {}
    if OPT_MASTER.exists():
        with OPT_MASTER.open(newline="", encoding="utf-8", errors="ignore") as fh:
            for row in csv.DictReader(fh):
                out[row["symbol"]] = row
    return out


def master_map() -> dict[str, dict]:
    stamp = OPT_MASTER.stat().st_mtime if OPT_MASTER.exists() else 0.0
    return _master(stamp)


def dead_set() -> set[str]:
    if not DEAD_LIST.exists():
        return set()
    return {l.strip() for l in DEAD_LIST.read_text(errors="ignore").splitlines() if l.strip()}


# ---------------------------------------------------------------- enrichment

def expiry_label(yymmdd: str) -> str:
    try:
        return datetime.strptime(yymmdd, "%y%m%d").strftime("%d-%b-%Y")
    except ValueError:
        return yymmdd


def classify(symbol: str, master: dict[str, dict]) -> dict[str, Any]:
    m = OPT_RE.match(symbol)
    if m:
        u, e, t, k = m.group("u"), m.group("e"), m.group("t"), float(m.group("k"))
        seg = "index_option" if u in INDEX_NAMES else "stock_option"
        info = master.get(u, {})
        try:
            spot = float(info.get("ltp") or 0)
        except ValueError:
            spot = 0.0
        try:
            step = float(info.get("step") or info.get("strike_step") or 0)
        except ValueError:
            step = 0.0
        money = ""
        if spot:
            tol = (step / 2) if step else (spot * 0.002)
            if abs(k - spot) <= tol:
                money = "ATM"
            elif (t == "C" and k < spot) or (t == "P" and k > spot):
                money = "ITM"
            else:
                money = "OTM"
        return {"segment": seg, "underlying": u, "expiry": e,
                "expiry_label": expiry_label(e), "opt_type": "CE" if t == "C" else "PE",
                "strike": k, "spot": spot, "moneyness": money}
    if symbol.endswith("1!"):
        base = symbol[:-2].split(":")[-1]
        seg = "index" if base in INDEX_NAMES else "future"
        if symbol.startswith("MCX:"):
            seg = "commodity"
        if symbol.startswith(("FX:", "FX_IDC:", "TVC:")) or base.endswith("INR"):
            seg = "forex"
        return {"segment": seg, "underlying": base, "expiry": "", "expiry_label": "",
                "opt_type": "", "strike": None, "spot": 0.0, "moneyness": ""}
    base = symbol.split(":")[-1]
    seg = "index" if base in INDEX_NAMES else "stock"
    if symbol.startswith("MCX:"):
        seg = "commodity"
    elif symbol.startswith(("FX:", "FX_IDC:")) or (symbol.startswith("TVC:") and base == "DXY"):
        seg = "forex"
    elif symbol.startswith(("SP:", "DJ:", "NASDAQ:", "TVC:", "BSE:")):
        seg = "index"
    return {"segment": seg, "underlying": base, "expiry": "", "expiry_label": "",
            "opt_type": "", "strike": None, "spot": 0.0, "moneyness": ""}


STATUS_NAME = {0: "running", 1: "target", 2: "stop"}


def load_rows() -> tuple[list[dict], dict]:
    raw = _read_signal_file()
    master = master_map()
    dead = dead_set()
    rows = []
    for r in raw.get("rows", []):
        sym = r.get("s", "")
        row = {
            "symbol": sym,
            "side": "BUY" if r.get("d", 0) == 1 else "SELL",
            "entry": r.get("e"),
            "stop": r.get("sl"),
            "target": r.get("tg"),
            "ltp": r.get("l"),
            "pnl_pct": (r.get("c") or 0) + 0.0,
            "bars": r.get("b"),
            "status": STATUS_NAME.get(int(r.get("st", 0) or 0), "running"),
            "signal_time": r.get("t", ""),
            "dead": sym in dead,
        }
        row.update(classify(sym, master))
        rows.append(row)
    meta = {"updated": raw.get("updated", ""), "source": raw.get("_source"),
            "mtime": raw.get("_mtime", 0), "count": len(rows)}
    return rows, meta


# ---------------------------------------------------------------- API

@app.get("/api/signals")
def api_signals(
    segment: str = Query("all"),
    side: str = Query("all"),
    status: str = Query("all"),
    opt_type: str = Query("all"),
    moneyness: str = Query("all"),
    underlying: str = Query(""),
    expiry: str = Query(""),
    q: str = Query(""),
    min_pnl: float | None = None,
    max_pnl: float | None = None,
    max_bars: int | None = None,
    hide_dead: bool = False,
    sort: str = Query("bars"),
    desc: bool = False,
    limit: int = 2000,
):
    rows, meta = load_rows()
    ql = q.strip().upper()

    def keep(r: dict) -> bool:
        if segment != "all" and r["segment"] != segment:
            return False
        if side != "all" and r["side"] != side.upper():
            return False
        if status != "all" and r["status"] != status:
            return False
        if opt_type != "all" and r["opt_type"] != opt_type:
            return False
        if moneyness != "all" and r["moneyness"] != moneyness:
            return False
        if underlying and r["underlying"] != underlying:
            return False
        if expiry and r["expiry"] != expiry:
            return False
        if ql and ql not in r["symbol"].upper():
            return False
        if min_pnl is not None and (r["pnl_pct"] or 0) < min_pnl:
            return False
        if max_pnl is not None and (r["pnl_pct"] or 0) > max_pnl:
            return False
        if max_bars is not None and (r["bars"] or 0) > max_bars:
            return False
        if hide_dead and r["dead"]:
            return False
        return True

    out = [r for r in rows if keep(r)]
    key = sort if sort in (out[0] if out else {}) else "bars"
    out.sort(key=lambda r: (r.get(key) is None, r.get(key)), reverse=desc)

    counts: dict[str, int] = {}
    for r in rows:
        counts[r["segment"]] = counts.get(r["segment"], 0) + 1

    meta["shown"] = len(out)
    meta["by_segment"] = counts
    return JSONResponse({"meta": meta, "rows": out[:limit]})


@app.get("/api/facets")
def api_facets():
    rows, _ = load_rows()
    unders = sorted({r["underlying"] for r in rows if r["underlying"]})
    expiries = sorted({(r["expiry"], r["expiry_label"]) for r in rows if r["expiry"]})
    return {"underlyings": unders,
            "expiries": [{"code": c, "label": l} for c, l in expiries]}


@app.get("/api/health")
def api_health():
    _, meta = load_rows()
    age = (datetime.now().timestamp() - meta["mtime"]) if meta["mtime"] else None
    return {"ok": bool(meta["source"]), "file": meta["source"],
            "age_seconds": round(age) if age else None, "signals": meta["count"],
            "export_dir": str(BASE)}


@app.get("/")
def index():
    return FileResponse(HERE / "static" / "index.html")


app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")
