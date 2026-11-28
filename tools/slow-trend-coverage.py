"""Audit an existing bot's held NSE cash/stock-option records. No network, no bot writes."""
import argparse
import csv
import gzip
import hashlib
import json
import math
import re
import subprocess
import zlib
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

IST = timezone(timedelta(hours=5, minutes=30))
ROOT = Path(__file__).resolve().parents[1]
SEGMENTS = {"NSE_EQ": "stock", "NSE_FNO": "option"}
FRESHNESS_BASIS = {
    "exchangeAndReceiptFresh": "Most recent admissible same-session trade known at the point-in-time cutoff.",
    "latestPacketBothClocks": "Most recently received positive-price packet only; both clocks must be inside the age window and at or before cutoff.",
    "latestPacketAdmissible": "Latest packet clock window plus the identical archive skew check: exchange time <= receipt time + 1000 ms."
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def pos(x):
    return type(x) in (float, int) and math.isfinite(x) and x > 0


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, IST).isoformat(timespec="milliseconds") if ms else None


def stime(day, clock):
    return int(datetime.fromisoformat(f"{day}T{clock}+05:30").timestamp() * 1000)


def previous_session(root, day):
    script = ("const fs=require('node:fs'),cal=require(process.argv[1]).create("
              "JSON.parse(fs.readFileSync(process.argv[2],'utf8')));"
              "console.log(cal.prevExchangeTradingDay(process.argv[3],{segment:'NSE_CASH'})||'');")
    return subprocess.check_output(["node", "-e", script, str(ROOT / "market-calendar.js"),
                                    str(root / "config/market-holidays.json"), day], text=True).strip()


def closes(root, day):
    result = {}
    file = root / "bt-data/bhav-equity" / f"eq-{day.replace('-', '')}.csv.gz"
    if day and file.exists():
        with gzip.open(file, "rt", encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                if row["date"] == day and pos(v := float(row["close"] or 0)):
                    key = row["sym"]
                    result[key] = v if key not in result or v == result[key] else None
    return result


def file_digest(path):
    with path.open("rb") as f:
        h = hashlib.sha256()
        for chunk in iter(lambda: f.read(262144), b""):
            h.update(chunk)
        return h.hexdigest()


def instruments(root, day, cutoff):
    config = read_json(root / "config/ema-cross-watchlist.json")
    eligibility = read_json(root / "data/fo-eligibility" / f"{day}.json")
    if eligibility["day"] != day or config["ladder"]["for"] != day or config["expiry"] < day:
        raise ValueError("The saved ladder or eligibility day differs from the requested session.")
    for stamp in (eligibility["fetchedAt"], config["ladder"]["at"]):
        if datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp() * 1000 > cutoff:
            raise ValueError("Membership or ladder was unavailable at the requested cutoff.")
    eligible = set(eligibility["symbols"])
    ladder = {r["symbol"]: r["strikes"] for group in config["lists"] for r in group["stocks"]}
    stocks = sorted(eligible | set(ladder))
    expiry = config["expiry"]
    options = {(s, str(float(k)).removesuffix(".0"), typ) for s, strikes in ladder.items()
               for k in strikes for typ in ("CE", "PE")}
    master = root / "data/dhan/api-scrip-master-detailed.csv"
    cash, legs = defaultdict(set), defaultdict(set)
    special_legs = Counter()
    with master.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            s = row["UNDERLYING_SYMBOL"]
            if row["EXCH_ID"] != "NSE" or s not in stocks:
                continue
            if row["SEGMENT"] == "E" and row["INSTRUMENT"] == "EQUITY" and row["SERIES"] == "EQ":
                cash[s].add((int(row["SECURITY_ID"]), row["ISIN"]))
            if row["SEGMENT"] == "D" and row["INSTRUMENT"] == "OPTSTK" and row["SM_EXPIRY_DATE"] == expiry:
                leg = (s, str(float(row["STRIKE_PRICE"])).removesuffix(".0"), row["OPTION_TYPE"])
                if leg in options:
                    legs[leg].add(int(row["SECURITY_ID"]))
                if s in ("ACUTAAS", "APARINDS"):
                    special_legs[s] += 1

    up_files = sorted(p for p in (root / "data/upstox").glob("upstox-instruments-*.json")
                      if p.stem[-10:] <= day and p.stat().st_mtime * 1000 <= cutoff)
    up = read_json(up_files[-1]) if up_files else {}
    old_map = read_json(root / "data/dhan/instrument-map.json")["map"]
    out, crosscheck = [], {}
    for s in stocks:
        sid, isin = next(iter(cash[s])) if len(cash[s]) == 1 else (None, None)
        out.append({"key": "S:" + s, "symbol": s, "kind": "stock", "id": sid, "isin": isin,
                    "eligible": s in eligible, "inLadder": s in ladder})
        if s in ("ACUTAAS", "APARINDS"):
            prefix = f"{s}|{expiry}|"
            crosscheck[s] = {"eqId": sid, "isin": isin, "upstoxEq": up.get("eq", {}).get(s),
                             "oldConsolidatedMapEntry": old_map.get(s), "dhanExpiryContracts": special_legs[s],
                             "upstoxExpiryContracts": sum(k.startswith(prefix) for k in up.get("opt", {}))}
    for s, strike, side in sorted(options):
        ids = legs[(s, strike, side)]
        sid = next(iter(ids)) if len(ids) == 1 else None
        up_key = up.get("opt", {}).get(f"{s}|{expiry}|{strike}|{side}")
        out.append({"key": f"{s}|{side}|{strike}|{expiry}", "symbol": s, "kind": "option", "id": sid,
                    "strike": float(strike), "side": side, "expiry": expiry, "eligible": s in eligible,
                    "upstoxIdAgrees": bool(up_key and up_key == f"NSE_FO|{sid}"), "inLadder": True})
    ids = [(k["kind"], k["id"]) for k in out if k["id"] is not None]
    if len(set(ids)) != len(ids):
        raise ValueError("Ambiguous master identity across stock/option tuples.")
    return out, {"eligible": len(eligible), "ladderStocks": len(ladder), "expiry": expiry,
                 "missingFromLadder": sorted(eligible - set(ladder)), "extraLadderStocks": sorted(set(ladder) - eligible),
                 "eligibilityCapturedAt": eligibility["fetchedAt"], "ladderBuiltAt": config["ladder"]["at"],
                 "cashAndOptionMapping": str(master), "masterModifiedAt": iso(master.stat().st_mtime * 1000),
                 "masterSha256": file_digest(master), "upstoxMirrorDay": up.get("day"),
                 "specialMapping": crosscheck}


def json_lines(path, meta):
    # Freeze the readable compressed byte prefix, since the current hour grows during this audit.
    # An unsealed gzip member contributes complete lines only. Its missing trailer is disclosed.
    dec = zlib.decompressobj(wbits=31)
    tail = b""
    with path.open("rb") as f:
        limit = f.seek(0, 2)
        meta["prefixBytes"] = limit
        f.seek(0)
        while f.tell() < limit:
            buf = f.read(min(32768, limit - f.tell()))
            if not buf:
                break
            while buf:
                if dec.eof:
                    dec = zlib.decompressobj(wbits=31)
                lines = (tail + dec.decompress(buf)).split(b"\n")
                tail = lines.pop()
                yield from lines
                buf = dec.unused_data
    meta["sealed"] = dec.eof
    meta["partialLineBytes"] = len(tail)


def observe(record, cutoff, session_open, state, depth):
    r, t = record.get("r"), record.get("t")
    if type(r) != int or not session_open <= r <= cutoff:
        return
    if depth:
        if r >= state.get("bookReceivedAt", 0):
            b, a = record.get("b"), record.get("a")
            state.update(bookReceivedAt=r, twoSided=bool(b and a and pos(b[0][0]) and pos(a[0][0]) and b[0][0] <= a[0][0]))
        return
    if not pos(record.get("ltp")):
        return
    if r >= state.get("receivedAt", 0):
        state.update(receivedAt=r, exchangeAt=t, price=record["ltp"])
    if type(t) == int and session_open <= t <= min(r + 1000, cutoff):
        if (t, r) >= (state.get("tradeAt", 0), state.get("tradeReceivedAt", 0)):
            state.update(tradeAt=t, tradeReceivedAt=r, tradePrice=record["ltp"])


def row_measures(row, state, cut, valid_close):
    t = state.get("tradeAt")
    r = state.get("tradeReceivedAt")
    # Both exchange and receipt clocks must qualify; archives cannot establish socket continuity right now.
    age = max(cut - t, cut - r) if t and r else None
    d = state.get("bookReceivedAt")
    price = state.get("tradePrice")
    return {**state, **latest_packet_measures(state, cut), "exchangeAndReceiptAgeMs": age, "fresh5s": age is not None and 0 <= age <= 5000,
            "fresh60s": age is not None and 0 <= age <= 60000,
            "bookReceipt5s": bool(d and 0 <= cut - d <= 5000 and state.get("twoSided")),
            "moveFromDatedClosePct": round(100 * (price / valid_close - 1), 6) if price and valid_close else None}


def latest_packet_measures(state, cut):
    # Unlike the most recent admissible trade, an inadmissible newer packet replaces
    # the latest packet. Preserve the distinction between age and clock ordering.
    t, r = state.get("exchangeAt"), state.get("receivedAt")
    clocks = type(t) == int and type(r) == int and t <= cut and r <= cut
    age = max(cut - t, cut - r) if clocks else None
    skew_ok = bool(clocks and t <= r + 1000)
    return {"latestPacketAgeMs": age, "latestPacketClockAdmissible": skew_ok,
            "latestPacketBothClocks5s": age is not None and age <= 5000,
            "latestPacketBothClocks60s": age is not None and age <= 60000,
            "latestPacketAdmissible5s": skew_ok and age <= 5000,
            "latestPacketAdmissible60s": skew_ok and age <= 60000}


def totals(rows, key):
    def one_group(rs):
        m = [r[key] for r in rs]
        return dict(configured=len(rs), mapped=sum(r["id"] is not None for r in rs),
                    withReceivedPacket=sum("receivedAt" in x for x in m),
                    withSessionTrade=sum("tradeAt" in x for x in m),
                    exchangeAndReceiptFresh5s=sum(x["fresh5s"] for x in m),
                    exchangeAndReceiptFresh60s=sum(x["fresh60s"] for x in m),
                    latestPacketBothClocks5s=sum(x["latestPacketBothClocks5s"] for x in m),
                    latestPacketBothClocks60s=sum(x["latestPacketBothClocks60s"] for x in m),
                    latestPacketAdmissible5s=sum(x["latestPacketAdmissible5s"] for x in m),
                    latestPacketAdmissible60s=sum(x["latestPacketAdmissible60s"] for x in m),
                    archiveTwoSidedBookReceipt5s=sum(x["bookReceipt5s"] for x in m),
                    missingSessionPrice=[r["key"] for r in rs if not r[key].get("tradeAt")])
    return {name: one_group([r for r in rows if pred(r)]) for name, pred in {
        "eligibleStocks": lambda r: r["kind"] == "stock" and r["eligible"],
        "ladderStocks": lambda r: r["kind"] == "stock" and r["inLadder"],
        "ladderOptions": lambda r: r["kind"] == "option"}.items()}


def run(root, day, at, target):
    tickdir = root / "data/ticks" / day
    manifest = read_json(tickdir / "manifest.json")
    if manifest["day"] != day:
        raise ValueError("Wrong tick manifest date")
    # Leave the most recent in-flight seconds to the recorder before taking compressed prefixes.
    now = int(datetime.now(IST).timestamp() * 1000)
    cut = stime(day, at) if at else min(now, manifest["lastAt"] - 5000, stime(day, "15:30:00"))
    if cut > manifest["lastAt"] or cut > now:
        raise ValueError("The requested as-of exceeds the observed recorder time.")
    session_open = stime(day, "09:15:00")
    if cut < session_open:
        raise ValueError("No regular session prices exist at this time.")
    rows, config = instruments(root, day, cut)
    day_before = previous_session(root, day)
    prev = closes(root, day_before)
    saved = read_json(root / "data/opt-watch/last.json")
    legacy = {r["key"]: r for r in saved["rows"]} if saved.get("day") == day else {}
    keys = {(r["kind"], r["id"]): r["key"] for r in rows if r["id"] is not None}
    cuts = {"atCut": cut}
    if cut > stime(day, "09:59:59.999"):
        cuts["firstHourCut"] = stime(day, "09:59:59.999")
    states = {name: defaultdict(dict) for name in cuts}
    files = {}
    for file in sorted(tickdir.glob("*.jsonl.gz")):
        m = re.fullmatch(r"(depth-)?(NSE_EQ|NSE_FNO)-(\d\d)(?:-p\d+)?\.jsonl\.gz", file.name)
        if not m or int(m[3]) < 9 or int(m[3]) > datetime.fromtimestamp(cut / 1000, IST).hour:
            continue
        kind, depth = SEGMENTS[m[2]], bool(m[1])
        meta = files[file.name] = {"rows": 0, "lastReceiptAt": None}
        for line in json_lines(file, meta):
            record = json.loads(line)
            meta["rows"] += 1
            r = record.get("r")
            if type(r) == int:
                meta["lastReceiptAt"] = max(meta["lastReceiptAt"] or 0, r)
            key = keys.get((kind, record.get("id")))
            if key:
                for label, limit in cuts.items():
                    if type(r) == int and session_open <= r <= limit:
                        observe(record, limit, session_open, states[label][key], depth)
    for row in rows:
        prior = prev.get(row["symbol"]) if row["kind"] == "stock" else None
        if prior:
            row.update(previousCloseDay=day_before, previousClose=prior)
        for label, limit in cuts.items():
            row[label] = row_measures(row, states[label][row["key"]], limit, prior)
        q = legacy.get(row["key"])
        row["legacySnapshotPriced"] = bool(q and pos(q.get("ltp")))
    result = {"day": day, "readOnlyInputRoot": str(root.resolve()), "cuts": {k: iso(v) for k, v in cuts.items()},
              "freshnessBasis": FRESHNESS_BASIS,
              "generatedAt": datetime.now(IST).isoformat(), "config": config,
              "rawManifestLastReceipt": iso(manifest["lastAt"]), "dropsAsRecorded": manifest.get("dropsTotal"),
              "legacySnapshot": {"day": saved.get("day"), "savedAt": iso(saved.get("savedAt")),
                  "basis": "Legacy cache polling time; no original exchange age",
                  "stocksPriced": sum(r["kind"] == "stock" and r["legacySnapshotPriced"] for r in rows),
                  "optionsPriced": sum(r["kind"] == "option" and r["legacySnapshotPriced"] for r in rows),
                  "missingOptions": [r["key"] for r in rows if r["kind"] == "option" and not r["legacySnapshotPriced"]]},
              "previousCashSession": day_before, "datedPreviousCloseEligible": sum(
                  r["kind"] == "stock" and r["eligible"] and bool(r.get("previousClose")) for r in rows),
              "archiveCoverage": {k: totals(rows, k) for k in cuts}, "inspectedFiles": files,
              "basis": "Dhan archive only. Price cutoff uses actual trade and receipt clocks together. A two-sided "
                       "book is a received archived changed depth observation; no exchange book timestamp or socket "
                       "continuity certificate. Unchanged books are deduplicated. No assumption of executability. "
                       "See per-ID rows for every stale or missing identity. Current gzip members are fixed byte "
                       "prefixes; only newline-terminated records are counted. Prices do not certify 5m candles.",
              "rows": rows}
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(result, ensure_ascii=True, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    for k in cuts:
        print(k, result["cuts"][k], json.dumps({n: {a: b for a, b in vals.items() if not isinstance(b, list)}
                  for n, vals in result["archiveCoverage"][k].items()}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=ROOT, type=Path, help="Read-only source bot tree")
    parser.add_argument("--day", required=True)
    parser.add_argument("--at", help="Optional intraday cutoff HH:MM:SS (IST)")
    parser.add_argument("--output", type=Path, default=ROOT / "outputs/slow-trend/coverage.json")
    args = parser.parse_args()
    run(args.root, args.day, args.at, args.output)
