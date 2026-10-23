"""Read-only local archive normalizer and reviewed primary-source historical seeds.
No network or credentials; URLs were independently reviewed. Never infers causality.
"""
import argparse
import datetime as dt
import hashlib
import html
import json
import re
import time
import urllib.parse
import urllib.request
import urllib.error
from collections import Counter
from pathlib import Path

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
START, END = "2021-10-20", "2026-10-19"
REVIEWED = "2026-10-20"

# symbol, occurrence date, publication date, title, category, status, URL, brief fact.
# Occurrence dates identify PUBLIC announcements/orders, not alleged conduct dates.
SEEDS = [
 ("RELIANCE","2021-12-15","2021-12-15","CCI approval for subsidiary acquisition","MERGER_ACQUISITION","ANNOUNCEMENT","https://www.pib.gov.in/PressReleasePage.aspx?PRID=1781800&lang=2&reg=48","CCI approved RNESL's acquisition of a stake in Sterling and Wilson; RNESL is a wholly owned Reliance subsidiary."),
 ("HDFCBANK","2022-04-04","2022-04-04","HDFC and HDFC Bank merger announced","MERGER_ACQUISITION","ANNOUNCEMENT","https://www.hdfc.bank.in/press-release/2022/q2/hdfc-limited-and-hdfc-bank-limited-announce-a-transformational-merger","Boards approved a proposed merger subject to requisite approvals."),
 ("TCS","2023-03-16","2023-03-16","TCS leadership change","MANAGEMENT","ANNOUNCEMENT","https://www.tcs.com/who-we-are/newsroom/press-release/tcs-announces-leadership-change","Company announced Rajesh Gopinathan's decision to step down and a leadership transition."),
 ("ZEEL","2023-06-12","2023-06-12","SEBI interim order concerning ZEEL","FRAUD_GOVERNANCE","INTERIM_ORDER","https://www.sebi.gov.in/enforcement/orders/jun-2023/interim-order-in-the-matter-of-zee-entertainment-enterprises-ltd-_72464.html","SEBI published an interim order. Interim proceedings are not a final fraud finding; subsequent appeals and orders require separate review."),
 ("WIPRO","2024-04-06","2024-04-06","Wipro appoints Srini Pallia","MANAGEMENT","ANNOUNCEMENT","https://www.wipro.com/newsroom/press-releases/2024/wipro-appoints-srini-pallia-as-ceo-and-managing-director/","Wipro announced Srini Pallia as CEO and managing director effective immediately."),
 ("INDUSINDBK","2025-04-15","2025-04-15","External review quantifies derivative discrepancies","ACCOUNTING_DISCREPANCY","COMPANY_DISCLOSURE","https://www.indusind.com/content/dam/indusind-corporate/corporate-announcement/Others/BSENSEIntimation15042025.pdf","Bank disclosed external review quantifying INR1979 crore negative impact and a 2.27% post-tax net-worth impact."),
 ("INDUSINDBK","2025-03-10","2025-04-15","Earlier derivative discrepancy disclosure referenced retrospectively","ACCOUNTING_DISCREPANCY","RETROSPECTIVE_REFERENCE","https://www.indusind.com/content/dam/indusind-corporate/corporate-announcement/Others/BSENSEIntimation15042025.pdf","April15 filing references March10 disclosure; this source alone cannot establish what was available before March10."),
 ("ADANIGREEN","2024-11-20","2024-11-21","SEC civil proceedings concerning Adani Green executives","COURT_LEGAL","ALLEGATION","https://www.sec.gov/enforcement-litigation/litigation-releases/lr-26177","SEC release describes civil charges filed on November20 against executives; charges are allegations, not a conviction."),
 ("INDUSINDBK","2025-06-06","2025-06-06","Corrigendum to SEBI interim order","FRAUD_GOVERNANCE","CORRECTION","https://www.indusind.com/content/dam/indusind-corporate/corporate-announcement/Others/SEIntimationSEBICorrigendum06062025F.pdf","Corrigendum changes a document description from Board Note to Engagement Note; it does not itself overturn or confirm the entire interim case."),
 ("INDUSINDBK","2025-05-28","2025-05-28","SEBI interim order concerning employee trading","FRAUD_GOVERNANCE","INTERIM_ORDER","https://nsearchives.nseindia.com/corporate/INDUSINDBK3_28052025221249_SEDisclosureSEBIInterimOrder28052025F.pdf","Company disclosed an ex-parte interim order concerning officers and prima-facie insider-trading violations; this is not a final conviction."),
 ("NESTLEIND","2024-01-05","2023-12-18","Ten-for-one stock split record date","CORPORATE_ACTION","ANNOUNCEMENT","https://www.nestle.in/sites/g/files/pydnoa451/files/2023-12/Stock-Exchange-Intimation-18Dec.pdf","Company announced January5 record date for subdivision of one INR10 share into ten INR1 shares. Unadjusted price change must not be treated as an economic crash."),
 ("INFY","2024-09-09","2024-09-09","SEBI disposes insider-trading proceedings without directions","COURT_LEGAL","PROCEEDINGS_DISPOSED","https://www.sebi.gov.in/sebi_data/attachdocs/sep-2024/1725882604814_2.pdf","Final order paragraphs105-107 vacate restraints on noticees2-7, dispose proceedings against noticees1-16 without directions, and release impounded amounts with accrued interest. Outcome is specific to this case."),
]


def iso(value):
    if not value:
        return None
    try:
        parsed = dt.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            return None
        return parsed.isoformat()
    except ValueError:
        return None


def date_of(value):
    parsed = iso(value)
    return dt.datetime.fromisoformat(parsed).astimezone(IST).date().isoformat() if parsed else None


def available(publication_date, published_at):
    precise = iso(published_at)
    if precise:
        return precise
    if publication_date:
        return dt.datetime.combine(dt.date.fromisoformat(publication_date) + dt.timedelta(days=1), dt.time(), IST).isoformat()
    return None


def classify(title):
    text = title.lower()
    for category, pattern in [
        ("ACCOUNTING_DISCREPANCY", r"discrepanc|restat|accounting lapse|mismatch"),
        ("FRAUD_GOVERNANCE", r"fraud|insider trad|embezzl|governance"),
        ("COURT_LEGAL", r"court|tribunal|litigat|judgment|judgement|penalty|sebi|regulator"),
        ("MANAGEMENT", r"resign|appoint|chief executive|ceo|cfo|director"),
        ("EMPLOYEE_LABOUR", r"employee|labour|labor|strike|layoff"),
        ("MERGER_ACQUISITION", r"merger|acquis|demerger|amalgamation"),
        ("RESULTS", r"result|earnings|quarter|profit"),
    ]:
        if re.search(pattern, text):
            return category
    return "OTHER"


def canonical(symbol, event_date, title, url, publication_date=None, published_at=None,
              first_seen=None, category=None, status="UNREVIEWED", source_type="MEDIA",
              summary=None, origin=None, reviewed=False, event_group=None):
    if not re.fullmatch(r"[A-Z0-9&_-]+", symbol or "") or not url or not url.startswith(("https://", "http://")):
        return None
    if not event_date or not START <= event_date <= END:
        return None
    # Never convert first-seen date into an asserted event/publication date.
    category = category or classify(title)
    identity = hashlib.sha256(f"{symbol}|{event_date}|{url}|{title}".encode()).hexdigest()[:24]
    pub = iso(published_at)
    first = iso(first_seen)
    availability = available(publication_date, pub)
    group = event_group or hashlib.sha256(f"{symbol}|{event_date}|{category}|{title.lower()}".encode()).hexdigest()[:20]
    return dict(event_id=identity, id=identity, symbol=symbol, event_date=event_date,
                eventDate=event_date, event_at=None, eventAt=None,
                available_at=availability, publishedAt=pub, publicationDate=publication_date,
                firstSeenAt=first, source_urls=[url], sourceUrl=url,
                sourceType=source_type, title=title, category=category, status=status,
                eventGroupId=group, summary=summary, origin=origin,
                reviewed=reviewed, attributionVerified=reviewed,
                timing="RETROSPECTIVE" if publication_date and publication_date > event_date else "PUBLICATION_ONLY",
                availabilityPrecision="TIMESTAMP" if pub else "NEXT_CALENDAR_DAY_CONSERVATIVE",
                eligibility="UNKNOWN", causalClaim=False,
                eventDateBasis="PUBLIC_ANNOUNCEMENT_OR_ORDER",
                knownBeforeEvent=None, collectorAvailableAt=max(
                    filter(None, (availability, first)), default=None,
                    key=lambda x: dt.datetime.fromisoformat(x)) if first else None)


def seed_rows():
    result = []
    for symbol, event_date, pubdate, title, category, status, url, summary in SEEDS:
        row = canonical(symbol, event_date, title, url, pubdate, category=category,
                        status=status, source_type="OFFICIAL", summary=summary,
                        origin="REVIEWED_PRIMARY_SEED", reviewed=True)
        row["reviewedOn"] = REVIEWED
        # Curated identity groups equivalent sources without merging distinct
        # announcement/order/correction stages of a continuing case.
        row["eventGroupId"] = f"{symbol}:{event_date}:{category}"
        if symbol == "INDUSINDBK":
            row["caseGroupId"] = "INDUSINDBK:DERIVATIVE_ACCOUNTING_AND_RELATED_EMPLOYEE_PROCEEDINGS:2025"
            if status == "CORRECTION":
                row["correctsEventGroupId"] = "INDUSINDBK:2025-05-28:FRAUD_GOVERNANCE"
                row["correctionScope"] = "DOCUMENT_DESCRIPTION_ONLY"
            if status == "RETROSPECTIVE_REFERENCE":
                row["event_at"] = row["eventAt"] = "2025-03-10T18:34:45+05:30"
                row["eventTimeEvidence"] = dict(
                    sourceUrl="https://nsearchives.nseindia.com/corporate/INDUSINDBK3_28052025221249_SEDisclosureSEBIInterimOrder28052025F.pdf",
                    sourceDate="2025-05-28", page=4,
                    note="Later official order records the historic exchange timestamp; not information available before that event.")
        if symbol == "RELIANCE":
            row["publishedAt"] = "2021-12-15T17:22:00+05:30"
            row["available_at"] = row["publishedAt"]
            row["availabilityPrecision"] = "TIMESTAMP"
        if symbol == "ADANIGREEN":
            # SEC publication date is a US date, not an IST day. Next midnight
            # New York (November EST) is10:30IST; avoid introducing early access.
            row["available_at"] = "2024-11-22T00:00:00-05:00"
            row["publicationTimezone"] = "America/New_York"
            row["eventDateTimezone"] = "America/New_York"
            row["eventDateISTUncertain"] = True
            row["joinEligible"] = False
            row["joinExclusion"] = "US_OCCURRENCE_DATE_REQUIRES_EXACT_TIMESTAMP_FOR_IST_SESSION"
        if symbol == "NESTLEIND":
            row["eventDateBasis"] = "SCHEDULED_CORPORATE_ACTION_RECORD_DATE"
            row["corporateAction"] = dict(kind="SPLIT", newShares=10, oldShares=1,
                                         previousPriceDivisor=10, effectiveDate="2024-01-05")
        row["collectorAvailableAt"] = None
        result.append(row)
    return result


def local_rows(root):
    audit, rows, seen = {}, [], set()
    for folder in ("stock-news", "nse-filings", "news"):
        files = sorted((root / "data" / folder).glob("*.jsonl"))
        stats = dict(files=len(files), records=0, malformed=0, normalized=0,
                     firstFile=files[0].name if files else None, lastFile=files[-1].name if files else None,
                     publicationMin=None, publicationMax=None, missingPublication=0)
        for path in files:
            for line_no, line in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
                if not line.strip():
                    continue
                try:
                    raw = json.loads(line)
                except (ValueError, TypeError):
                    stats["malformed"] += 1
                    continue
                stats["records"] += 1
                pub = iso(raw.get("publishedAt"))
                if folder == "nse-filings" and raw.get("sortTime"):
                    try:
                        pub = dt.datetime.fromisoformat(raw["sortTime"]).replace(tzinfo=IST).isoformat()
                    except ValueError:
                        pass
                day = date_of(pub)
                if not day:
                    stats["missingPublication"] += 1
                    continue
                stats["publicationMin"] = min(stats["publicationMin"] or day, day)
                stats["publicationMax"] = max(stats["publicationMax"] or day, day)
                symbols = [raw["symbol"]] if raw.get("symbol") else raw.get("symbols", raw.get("stocks", []))
                for symbol in symbols:
                    if not isinstance(symbol, str):
                        continue
                    title = raw.get("title") or raw.get("subject") or ""
                    row = canonical(symbol, day, title, raw.get("url") or raw.get("file"),
                                    day, pub, raw.get("capturedAt") or raw.get("seenAt"),
                                    source_type="OFFICIAL" if folder == "nse-filings" or raw.get("kind") == "FILING" else "MEDIA",
                                    origin=f"{folder}/{path.name}:{line_no}", summary=raw.get("detail"))
                    if row and row["id"] not in seen:
                        row["publicAvailabilityAt"] = row["available_at"]
                        # For local unreviewed media/filings we only possess the
                        # captured version. An old publication label cannot
                        # backdate that version into an as-of feature.
                        row["available_at"] = row["collectorAvailableAt"]
                        if date_of(row["firstSeenAt"]) and date_of(row["firstSeenAt"]) > day:
                            row["timing"] = "RETROSPECTIVE_CAPTURE"
                        row["rawEnforcement"] = raw.get("enforcement")
                        row["duplicateOf"] = raw.get("duplicateOf")
                        row["classificationMethod"] = "KEYWORD_CANDIDATE_REQUIRES_REVIEW"
                        seen.add(row["id"])
                        rows.append(row)
                        stats["normalized"] += 1
        audit[folder] = stats
    return rows, audit


def write_jsonl(path, rows):
    path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")


def monthly_windows(start=START, end=END):
    cursor, final = dt.date.fromisoformat(start), dt.date.fromisoformat(end)
    while cursor <= final:
        following = (cursor.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
        last = min(following - dt.timedelta(days=1), final)
        yield cursor, last
        cursor = following


def nse_url(symbol, start, end):
    return "https://www.nseindia.com/api/corporate-announcements?" + urllib.parse.urlencode(
        dict(index="equities", symbol=symbol, from_date=start.strftime("%d-%m-%Y"),
             to_date=end.strftime("%d-%m-%Y")))


def fetch_nse(symbols, out, max_requests=1):
    """Bounded normal public HTTP only. A timeout/block stops this invocation.

    Cache raw successful response before interpretation. No daily-RSS substitution.
    A nonempty response is not proof of completeness (server pagination unknown).
    """
    out.mkdir(parents=True, exist_ok=True)
    requests_made, state = 0, dict(status="REQUEST_BUDGET", requests=0, last=None)
    for symbol in symbols:
        if not re.fullmatch(r"[A-Z0-9&_-]+", symbol):
            raise ValueError("Invalid NSE symbol")
        for start, end in monthly_windows():
            file = out / f"news-nse-{symbol}-{start:%Y-%m}.json"
            if file.exists():
                cached = json.loads(file.read_text(encoding="utf-8"))
                if cached.get("status") == "FETCHED":
                    continue
            if requests_made >= max_requests:
                return state
            url = nse_url(symbol, start, end)
            state["last"] = dict(symbol=symbol, start=str(start), end=str(end), url=url)
            record = dict(**state["last"], fetchedAt=dt.datetime.now(IST).isoformat(),
                          complete=False, status="FAILED")
            requests_made += 1
            state["requests"] = requests_made
            try:
                with urllib.request.urlopen(url, timeout=20) as response:
                    raw = response.read(20_000_001)
                    if len(raw) > 20_000_000:
                        raise ValueError("Response too large")
                    body = json.loads(raw)
                    if not isinstance(body, list):
                        raise ValueError("Unexpected response schema")
                    if any(not isinstance(row, dict) for row in body):
                        raise ValueError("Unexpected row schema")
                    record.update(status="FETCHED", sha256=hashlib.sha256(raw).hexdigest(),
                                  rows=body, rowCount=len(body), httpStatus=response.status,
                                  completenessNote="Public endpoint response; paging/truncation not proven absent")
            except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
                record["error"] = type(exc).__name__
                record["httpStatus"] = getattr(exc, "code", None)
                state["status"] = "SOURCE_UNAVAILABLE"
            file.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
            (out / "news-nse-status.json").write_text(json.dumps(state, indent=2), encoding="utf-8")
            if record["status"] != "FETCHED":
                return state
            time.sleep(1)
    state["status"] = "WINDOWS_FETCHED_COMPLETENESS_UNVERIFIED"
    (out / "news-nse-status.json").write_text(json.dumps(state, indent=2), encoding="utf-8")
    return state


def parse_sebi_listing(text):
    rows = []
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", text, re.I | re.S):
        cells = re.findall(r"<td\b[^>]*>(.*?)</td>", tr, re.I | re.S)
        if len(cells) < 3:
            continue
        clean = lambda x: " ".join(html.unescape(re.sub(r"<[^>]+>", " ", x)).split())
        try:
            date = dt.datetime.strptime(clean(cells[0]), "%b %d, %Y").date().isoformat()
        except ValueError:
            continue
        match = re.search(r"""href\s*=\s*["']([^"']+)["']""", cells[-1], re.I)
        if match:
            url = urllib.parse.urljoin("https://www.sebi.gov.in", html.unescape(match.group(1)))
            if urllib.parse.urlparse(url).hostname not in ("www.sebi.gov.in", "sebi.gov.in"):
                continue
            rows.append(dict(date=date, type=clean(cells[1]), title=clean(cells[-1]), url=url))
    total = re.search(r"\b\d+\s+to\s+\d+\s+of\s+(\d+)\s+records", text)
    count = int(total.group(1)) if total else (0 if "No record(s) available." in text else None)
    return rows, count


def fetch_sebi(symbols, root, out, max_requests):
    """Public indexed GET search pages; never retries protected POST endpoints."""
    universe = json.loads((root / "data/stock-universe.json").read_text(encoding="utf-8"))
    # Include known names for historical symbols outside today's F&O membership.
    # This is query-name lookup only, never historical eligibility evidence.
    names = {r["s"]: r["n"] for r in universe["stocks"] if r.get("e") == "NSE"}
    names.update(TCS="Tata Consultancy Services", LT="Larsen & Toubro", SBIN="State Bank of India",
                 ZEEL="Zee Entertainment Enterprises", SUNPHARMA="Sun Pharmaceutical Industries",
                 DRREDDY="Dr Reddy", INDUSINDBK="IndusInd Bank")
    out.mkdir(parents=True, exist_ok=True)
    state = dict(status="REQUEST_BUDGET", requests=0, symbols=[], complete=False,
                 universeSourceDate=universe.get("builtAt"), historicalEligibility="UNKNOWN")
    for symbol in symbols:
        if symbol not in names:
            state["symbols"].append(dict(symbol=symbol, status="MISSING_CURRENT_UNIVERSE_NAME"))
            continue
        query = re.sub(r"\b(LTD|LIMITED)\.?\s*$", "", names[symbol], flags=re.I).strip()
        if len(query) < 3:
            raise ValueError("Ambiguous short company name")
        path = out / f"news-sebi-{symbol}.json"
        if path.exists() and json.loads(path.read_text(encoding="utf-8")).get("status") == "FETCHED":
            continue
        if state["requests"] >= max_requests:
            break
        url = "https://www.sebi.gov.in/sebiweb/home/HomeAction.do?" + urllib.parse.urlencode(dict(doListingAll="yes", search=query))
        record = dict(symbol=symbol, query=query, url=url, fetchedAt=dt.datetime.now(IST).isoformat(),
                      status="FAILED", complete=False)
        state["requests"] += 1
        try:
            with urllib.request.urlopen(url, timeout=20) as response:
                raw = response.read(2_000_001)
                if len(raw) > 2_000_000:
                    raise ValueError("Response too large")
                rows, total = parse_sebi_listing(raw.decode("utf-8"))
                if total is None:
                    raise ValueError("Missing result count; not accepted as an empty search")
                record.update(status="FETCHED", rows=rows, total=total,
                              sha256=hashlib.sha256(raw).hexdigest(), httpStatus=response.status,
                              truncated=total > len(rows), complete=False)
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
            record.update(error=type(exc).__name__, httpStatus=getattr(exc, "code", None))
            state["status"] = "SOURCE_UNAVAILABLE"
        path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
        state["symbols"].append(dict(symbol=symbol, status=record["status"],
                                     rows=len(record.get("rows", [])), total=record.get("total")))
        if record["status"] != "FETCHED":
            break
        time.sleep(1)
    else:
        state["status"] = "LISTINGS_FETCHED_COMPLETENESS_UNVERIFIED"
    (out / "news-sebi-status.json").write_text(json.dumps(state, indent=2), encoding="utf-8")
    return state


def sebi_rows(out):
    result, exclusions = [], []
    for path in sorted(out.glob("news-sebi-*.json")):
        cache = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(cache, dict) or cache.get("status") != "FETCHED":
            continue
        # Search is broad. Require all full query words contiguously in title,
        # allowing spacing/punctuation, before attributing the entity.
        words = re.findall(r"\w+", cache["query"].lower())
        pattern = r"\b" + r"\W+".join(map(re.escape, words)) + r"\b"
        for item in cache["rows"]:
            if not cache.get("validFrom", START) <= item["date"] <= cache.get("validTo", END):
                exclusions.append(dict(symbol=cache["symbol"], url=item["url"], reason="OUTSIDE_ALIAS_DATE_BOUND"))
                continue
            if not re.search(pattern, item["title"].lower()):
                exclusions.append(dict(symbol=cache["symbol"], url=item["url"], reason="TITLE_ENTITY_MISMATCH"))
                continue
            row = canonical(cache["symbol"], item["date"], item["title"], item["url"],
                            item["date"], category="COURT_LEGAL" if item["type"] == "Orders" else "CORPORATE_FILING",
                            status="ORDER_OUTCOME_UNREVIEWED" if item["type"] == "Orders" else "UNREVIEWED",
                            source_type="OFFICIAL", origin=path.name)
            if row:
                row.update(verifiedListing=True, orderOutcomeVerified=False, archiveFetchedAt=cache["fetchedAt"],
                           searchTruncated=cache["truncated"], sourceTypeLabel=item["type"],
                           queryNameEvidence=cache.get("queryNameEvidence"))
                result.append(row)
    (out / "news-sebi-exclusions.json").write_text(json.dumps(exclusions, indent=2), encoding="utf-8")
    return list({row["id"]: row for row in result}.values())


def fetch_sebi_plan(plan_path, out, max_requests):
    """Fetch reviewed, date-bounded historical query names without stitching securities."""
    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    if not isinstance(plan, list):
        raise ValueError("Query plan must be an array")
    state = dict(status="REQUEST_BUDGET", requests=0, results=[], complete=False,
                 queryPlan=str(plan_path), planSha256=hashlib.sha256(plan_path.read_bytes()).hexdigest())
    for task in plan:
        symbol, name = task.get("symbol", ""), task.get("queryName", "").strip()
        start, end = task.get("validFrom") or START, task.get("validTo") or END
        if not re.fullmatch(r"[A-Z0-9&_-]+", symbol) or len(name) < 3 or len(name) > 200:
            raise ValueError("Invalid symbol/query name")
        dt.date.fromisoformat(start)
        dt.date.fromisoformat(end)
        if end < start or not task.get("sourceFile"):
            raise ValueError("Invalid query interval or missing provenance")
        query = re.sub(r"\b(LTD|LIMITED)\.?\s*$", "", name, flags=re.I).strip()
        digest = hashlib.sha256(json.dumps(task, sort_keys=True).encode()).hexdigest()[:16]
        path = out / f"news-sebi-{symbol}-alias-{digest}.json"
        if path.exists() and json.loads(path.read_text(encoding="utf-8")).get("status") == "FETCHED":
            continue
        if state["requests"] >= max_requests:
            break
        url = "https://www.sebi.gov.in/sebiweb/home/HomeAction.do?" + urllib.parse.urlencode(dict(doListingAll="yes", search=query))
        record = dict(symbol=symbol, query=query, url=url, fetchedAt=dt.datetime.now(IST).isoformat(),
                      validFrom=start, validTo=end, queryNameEvidence=task,
                      status="FAILED", complete=False)
        state["requests"] += 1
        try:
            with urllib.request.urlopen(url, timeout=20) as response:
                raw = response.read(2_000_001)
                if len(raw) > 2_000_000:
                    raise ValueError("Response too large")
                rows, total = parse_sebi_listing(raw.decode("utf-8"))
                if total is None:
                    raise ValueError("Missing result count")
                record.update(status="FETCHED", rows=rows, total=total,
                              sha256=hashlib.sha256(raw).hexdigest(), httpStatus=response.status,
                              truncated=total > len(rows))
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
            record.update(error=type(exc).__name__, httpStatus=getattr(exc, "code", None))
            state["status"] = "SOURCE_UNAVAILABLE"
        path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
        state["results"].append(dict(symbol=symbol, query=query, status=record["status"]))
        if record["status"] != "FETCHED":
            break
        time.sleep(1)
    else:
        state["status"] = "PLAN_FETCHED_COMPLETENESS_UNVERIFIED"
    (out / "news-sebi-plan-status.json").write_text(json.dumps(state, indent=2), encoding="utf-8")
    return state


def coverage_by_symbol(root, out, rows):
    queue = out / "price-investigation-queue.jsonl"
    historical = {json.loads(line)["symbol"] for line in queue.read_text(encoding="utf-8").splitlines() if line} if queue.exists() else set()
    universe = json.loads((root / "data/stock-universe.json").read_text(encoding="utf-8"))
    names = {r["s"]: r["n"] for r in universe["stocks"] if r.get("e") == "NSE"}
    current = {r["s"] for r in universe["stocks"] if r.get("e") == "NSE" and r.get("f") == 1}
    counts = Counter((r["symbol"], r["event_date"][:4]) for r in rows)
    reviewed_counts = Counter((r["symbol"], r["event_date"][:4]) for r in rows if r.get("reviewed"))
    queries = {}
    for file in out.glob("news-sebi-*.json"):
        cache = json.loads(file.read_text(encoding="utf-8"))
        if isinstance(cache, dict) and cache.get("symbol") and cache.get("query"):
            queries.setdefault(cache["symbol"], []).append(cache)
    result = []
    for symbol in sorted(historical | current):
        symbol_queries = queries.get(symbol, [])
        fetched = [q for q in symbol_queries if q.get("status") == "FETCHED"]
        result.append(dict(symbol=symbol, historicalPriceCandidate=symbol in historical,
                           inDatedCurrentUniverse=symbol in current, companyName=names.get(symbol),
                           queryStatus="FETCHED" if fetched else ("FAILED" if symbol_queries else "NOT_QUERIED"),
                           truncated=any(q.get("truncated") for q in fetched) if fetched else None,
                           queries=[dict(query=q["query"], status=q["status"], total=q.get("total"),
                                         validFrom=q.get("validFrom"), validTo=q.get("validTo"),
                                         sourceUrl=q["url"], truncated=q.get("truncated")) for q in symbol_queries],
                           rowsByYear={str(y): counts[(symbol, str(y))] for y in range(2021, 2027)},
                           reviewedRowsByYear={str(y): reviewed_counts[(symbol, str(y))] for y in range(2021, 2027)},
                           completeFiveYearNews=False, historicalEligibility="UNKNOWN"))
    report = dict(universeSourceDate=universe.get("builtAt"), historicalPriceSymbols=len(historical),
                  currentUniverseSymbols=len(current),
                  historicalOutsideCurrent=sorted(historical - current),
                  historicalMissingMasterNames=sorted(historical - set(names)),
                  historicalUnqueriedSymbols=sorted(s for s in historical if s not in queries),
                  symbols=result,
                  caveat="Zero rows means missing or unreviewed search coverage, not no event. Current membership is not historical membership.")
    (out / "news-symbol-year-coverage.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def case_rows():
    """Purposive explanatory cases. Never include in an unbiased prediction denominator."""
    specs = [
        ("ZEEL", "2024-01-22", "MERGER_ACQUISITION", "TERMINATION_ANNOUNCED",
         "Sony announces termination of proposed Zee merger",
         "https://www.sony.com/en/SonyInfo/IR/news/20240122_E.pdf",
         "Sonyએ mergerની closing conditions પૂર્ણ ન થતાં termination જાહેર કર્યું. આ fraudનો ચુકાદો નથી.", "ZEEL_SONY", "INITIAL"),
        ("ZEEL", "2024-08-27", "COURT_LEGAL", "SETTLEMENT_ANNOUNCED",
         "Zee and Sony announce comprehensive non-cash settlement",
         "https://assets-prod.zee.com/wp-content/uploads/2024/08/31144313/SEintimationpressrelease27Aug241.pdf",
         "બંને પક્ષે દાવા અને કાર્યવાહી પાછાં ખેંચવાની સમજૂતી જાહેર કરી. દરેક કાર્યવાહી એ જ દિવસે બંધ થઈ હતી એવો દાવો નથી.", "ZEEL_SONY", "LATER_OUTCOME"),
        ("ADANIENT", "2023-01-24", "FRAUD_GOVERNANCE", "ALLEGATION",
         "Hindenburg publishes allegations and discloses short interest",
         "https://hindenburgresearch.com/adani/",
         "Hindenburgએ હિસાબ અને share manipulationના આરોપ મૂક્યા; પોતાનો short interest પણ જાહેર કર્યો. આરોપ એટલે સાબિત ગુનો નહીં.", "ADANI_HINDENBURG", "INITIAL"),
        ("ADANIENT", "2023-01-29", "FRAUD_GOVERNANCE", "COMPANY_DENIAL",
         "Adani publishes response rejecting Hindenburg allegations",
         "https://www.adani.com/-/media/Project/Adani/Invetsors/Adani-Response-to-Hindenburg-January-29-2023",
         "Adaniએ આરોપો નકાર્યા અને વિગતવાર જવાબ આપ્યો. કંપનીનો જવાબ પણ સ્વતંત્ર ન્યાયિક નિર્ણય નથી.", "ADANI_HINDENBURG", "RESPONSE"),
        ("ADANIENT", "2024-01-03", "COURT_LEGAL", "JUDICIAL_DIRECTIONS",
         "Supreme Court declines transfer of SEBI investigation",
         "https://api.sci.gov.in/supremecourt/2023/5354/5354_2023_1_1501_49132_Judgement_03-Jan-2024.pdf",
         "Supreme Courtએ તપાસ SEBI પાસેથી ખસેડી નહીં; બાકી બે તપાસ પૂરી કરવા કહ્યું. આખા જૂથના બધા આરોપોમાં નિર્દોષ જાહેર કર્યાનું આ અર્થ નથી.", "ADANI_HINDENBURG", "LATER_OUTCOME"),
        ("ADANIENT", "2025-09-18", "COURT_LEGAL", "ALLEGATIONS_NOT_ESTABLISHED_SPECIFIC_CASE",
         "SEBI disposes Milestone/Rehvar transaction proceedings without directions",
         "https://www.sebi.gov.in/sebi_data/attachdocs/sep-2025/order_matter_milestone_rehvar.pdf",
         "આ ચોક્કસ Milestone/Rehvar transaction કેસમાં SEBIએ આરોપો સ્થાપિત ન થયાનું કહી કાર્યવાહી directions વિના બંધ કરી. બીજા કેસો માટે આપમેળે આ નિર્ણય લાગુ નથી.", "ADANI_HINDENBURG", "LATER_OUTCOME"),
        ("ADANIGREEN", "2024-11-21", "COURT_LEGAL", "ALLEGATION",
         "US charges publicly reported before Indian session",
         "https://www.justice.gov/usao-edny/pr/billionaire-chairman-conglomerate-and-seven-other-senior-business-executives-indicted",
         "અમેરિકામાં executives સામે આરોપ જાહેર થયા; તે conviction નથી. AP સમાચાર 21 નવેમ્બર સવારે 02:40:13 IST સુધી જાહેર હતા; DOJની ચોક્કસ પ્રથમ release ઘડિયાળ મળી નથી.", "ADANI_US", "INITIAL"),
        ("ADANIGREEN", "2026-05-14", "COURT_LEGAL", "PROPOSED_CONSENT_JUDGMENTS",
         "SEC seeks consent judgments subject to court approval",
         "https://www.sec.gov/enforcement-litigation/litigation-releases/lr-26554",
         "SECએ consent judgmentsની મંજૂરી માગી; આરોપો સ્વીકાર્યા કે નકાર્યા વિના consent. આ source મુજબ court approval બાકી હતું; criminal કેસનું પરિણામ અલગ તપાસવું પડે.", "ADANI_US", "LATER_OUTCOME"),
        ("IEX", "2025-07-23", "REGULATORY_POLICY", "REGULATORY_DIRECTIONS",
         "CERC initiates phased market coupling process",
         "https://cercind.gov.in/2025/orders/8-SM-2025.pdf",
         "CERCએ Day-Ahead Market coupling જાન્યુઆરી 2026 સુધી શરૂ કરવાના હેતુથી પ્રક્રિયા અને regulatory amendments આગળ વધારવા કહ્યું. આ business modelનો જોખમ છે, IEX સામે fraud finding નથી.", "IEX_COUPLING", "INITIAL"),
        ("IEX", "2026-02-13", "COURT_LEGAL", "APPEAL_DISPOSED_WITH_RESERVATION",
         "APTEL disposes appeal preserving later regulatory challenge",
         "https://aptel.gov.in/sites/default/files/2026-02/JUDGEMENT%20IN%20APL%20298%20OF%202025%20dtd%2013-02-2026.pdf",
         "APTELએ આ તબક્કે રાહત ન આપી; regulations પછી યોગ્ય challengeનો અધિકાર રાખ્યો. SEBI interim orderમાં ઉલ્લેખિત officersને તપાસ પૂરી થાય ત્યાં સુધી rule-makingથી દૂર રાખવા કહ્યું.", "IEX_COUPLING", "LATER_OUTCOME"),
        ("RBLBANK", "2021-12-25", "MANAGEMENT", "INTERIM_CEO_APPOINTMENT",
         "RBL board accepts CEO leave and appoints interim CEO",
         "https://webassets.rbl.bank.in/ir_admin/pdfs/regulatory/StockExchangeintimationDec252021.pdf",
         "Boardએ Vishwavir Ahujaની રજા સ્વીકારી અને Rajeev Ahujaને approvalsને આધીન interim CEO બનાવ્યા. આ disclosureમાં fraudનો નિર્ણય નથી.", "RBL_LEADERSHIP", "INITIAL"),
        ("RBLBANK", "2021-12-25", "REGULATORY_POLICY", "ADDITIONAL_DIRECTOR_APPOINTED",
         "RBL discloses RBI appointment of additional director",
         "https://d2e6x8l1x3qfpt.cloudfront.net/ir_admin/pdfs/regulatory/AppointmentofAdditionalDirectorontheBoardoftheBankbyRBI.pdf",
         "25 ડિસેમ્બરના filingમાં RBIના 24 ડિસેમ્બરના પત્ર મુજબ Yogesh Dayalની additional director તરીકે નિમણૂક જાહેર થઈ. પત્રની તારીખ અને જાહેર disclosure અલગ છે.", "RBL_LEADERSHIP", "DIRECTOR_DISCLOSURE"),
        ("RBLBANK", "2021-12-30", "MANAGEMENT", "SUCCESSION_SEARCH_COMMITTEE",
         "RBL establishes search committee for regular MD and CEO",
         "https://webassets.rbl.bank.in/ir_admin/pdfs/regulatory/StockExchangeintimationDecember302021final.pdf",
         "Boardએ કાયમી MD અને CEO શોધવા committee અને recruitment firmની પ્રક્રિયા નક્કી કરી. આ નવા CEOની અંતિમ નિમણૂક નથી.", "RBL_LEADERSHIP", "FOLLOWUP"),
        ("INFY", "2022-04-13", "RESULTS", "EARNINGS_AND_GUIDANCE",
         "Infosys reports Q4 FY22 results and FY23 guidance",
         "https://www.infosys.com/investors/reports-filings/quarterly-results/2021-2022/q4/documents/ifrs-usd-press-release.pdf",
         "Q4 constant-currency revenue 1.2% QoQ વધ્યું; operating margin 21.5%. FY23 revenue guidance 13–15% અને margin 21–23%. સારો growth headline હોવા છતાં ભાવ ઘટી શકે; consensus estimate અહીં ચકાસેલું નથી.", "INFY_FY22", "INITIAL"),
        ("IIFL", "2024-03-04", "REGULATORY_POLICY", "BUSINESS_RESTRICTION",
         "RBI restricts new IIFL gold-loan business",
         "https://www.fidcindia.org.in/wp-content/uploads/2019/06/RBI_IIFL_04_03_24-1.pdf",
         "RBIએ નવા gold loans અને assignment/securitisation પર રોક લગાવી; existing loansની servicing મંજૂર રહી. Gold valuation, LTV, cash અને auction પ્રક્રિયાની ખામીઓ દર્શાવી. આ criminal conviction નથી.", "IIFL_GOLD", "INITIAL"),
        ("IIFL", "2024-09-19", "REGULATORY_POLICY", "RESTRICTION_LIFTED_RETROSPECTIVE_SOURCE",
         "IIFL annual report records lifting of gold-loan restrictions",
         "https://nsearchives.nseindia.com/content/debt/WDM/IIFL_24062025213726_SEIntimation.pdf",
         "પછીના annual report મુજબ remedial actions અને audit બાદ 19 સપ્ટેમ્બર 2024એ રોક દૂર થઈ. આ જૂન 2025ના sourceને સપ્ટેમ્બર 2024ની tradeમાં અગાઉથી ઉપલબ્ધ ગણવો નહીં.", "IIFL_GOLD", "LATER_OUTCOME"),
        ("MANAPPURAM", "2024-10-17", "REGULATORY_POLICY", "SUBSIDIARY_BUSINESS_RESTRICTION",
         "RBI restricts Asirvad new lending; Manappuram discloses order",
         "https://www.manappuram.com/sites/default/files/2024-10/seintimations.pdf",
         "Asirvadના loan pricing અને spread અંગે RBIએ નવા loans પર 21 ઑક્ટોબર closeથી રોક મૂકી. Parentની gold-loan business અને subsidiaryની microfinance restriction એક જ વસ્તુ નથી.", "MANAPPURAM_ASIRVAD", "INITIAL"),
        ("MANAPPURAM", "2024-10-18", "REGULATORY_POLICY", "COMPANY_REMEDIATION_RESPONSE",
         "Manappuram commits to remediation and governance review",
         "https://www.manappuram.com/sites/default/files/2024-10/PRESSRELEASE.pdf",
         "કંપનીએ RBI observations માટે સુધારા અને governance reviewની ખાતરી આપી. આ પ્રતિભાવથી restriction એ જ દિવસે દૂર થઈ ન હતી.", "MANAPPURAM_ASIRVAD", "RESPONSE"),
        ("MANAPPURAM", "2025-01-08", "REGULATORY_POLICY", "RESTRICTION_LIFTED",
         "RBI lifts Asirvad sanction and disbursal restrictions",
         "https://www.manappuram.com/sites/default/files/2025-01/Intimation.pdf",
         "8 જાન્યુઆરીના company filing મુજબ RBIએ Asirvadની loan sanction/disbursal restriction તાત્કાલિક દૂર કરી. આ પછીની ખબરને ઑક્ટોબરની entryમાં વાપરી શકાતી નથી.", "MANAPPURAM_ASIRVAD", "LATER_OUTCOME"),
        ("IDEA", "2022-01-11", "CAPITAL_STRUCTURE", "CONVERSION_OPTION_APPROVED",
         "Vodafone Idea discloses decision to convert deferred interest into equity",
         "https://www.myvi.in/content/dam/microsite/pdfs/stock-exchange-submission/FY2021-22/mail3/Outcome_of_Board_Meeting_11-jan-2022.pdf",
         "10 જાન્યુઆરીના Board નિર્ણયનું 11 જાન્યુઆરીએ disclosure: deferred spectrum/AGR interestને equityમાં ફેરવવાનો વિકલ્પ સ્વીકાર્યો. Existing shareholders માટે dilutionનું જોખમ; એ દિવસે allotment પૂર્ણ થયેલું નહોતું.", "IDEA_CONVERSION", "INITIAL"),
        ("IDEA", "2023-02-07", "CAPITAL_STRUCTURE", "ALLOTMENT_RETROSPECTIVE_CONFIRMATION",
         "Quarterly results confirm government share allotment",
         "https://www.myvi.in/content/dam/microsite/pdfs/Results/FY2022-23/Q32023/Unaudited_Results_Q3FY23.pdf",
         "14 ફેબ્રુઆરીના results મુજબ 7 ફેબ્રુઆરીએ Governmentને shares allot થયા. Conversion અને promoter warrants બાદ Government shareholding 33.1%; જૂના 2022ના અંદાજને final holding ન ગણવી.", "IDEA_CONVERSION", "LATER_OUTCOME"),
        ("OFSS", "2024-01-17", "RESULTS", "EARNINGS_RELEASE",
         "OFSS reports strong Q3 FY24 income and revenue growth",
         "https://www.oracle.com/in/a/ocom/docs/industries/financial-services/ofss-q3fy24-pr.pdf",
         "OFSSએ quarterly revenue ₹1,824 કરોડ (+26% YoY), net income ₹741 કરોડ (+69%) અને operating margin 46.1% જાહેર કર્યા. Growthનો પુરાવો છે; આટલા ટકા ભાવ વધશે તેની ખાતરી નથી.", "OFSS_Q3FY24", "INITIAL"),
        ("CYIENT", "2025-01-23", "RESULTS_MANAGEMENT", "EARNINGS_AND_CEO_DEPARTURE",
         "Cyient discloses DET profit decline and CEO departure",
         "https://nsearchives.nseindia.com/corporate/CYIENT_23012025170120_PRSigned.pdf",
         "DET PAT ₹124 કરોડ, −28.3% YoY; EBIT margin 13.5%. સાથે Karthikeyan Natarajanએ CEO પદ છોડ્યું અને Krishna Bodanapuએ interim operations લીધા. બંને સમાચાર હોવાથી એકલ કારણ નક્કી નથી.", "CYIENT_Q3FY25", "INITIAL"),
        ("CYIENT", "2025-04-24", "RESULTS_MANAGEMENT", "LATER_QUARTER_UPDATE",
         "Cyient subsequent results discuss profit recovery and new leadership",
         "https://www.cyient.com/news/2025/4/cyient-announces-q4-and-annual-fy25-results-profit-up-32-per-cent-qoq-cash-position-strongest",
         "પછીના April resultsમાં profit recovery અને નવા CEO Sukamal Banerjeeનું સ્વાગત જાહેર થયું. આ પછીનો વિકાસ Januaryની entryમાં ઉપલબ્ધ નહોતો.", "CYIENT_Q3FY25", "FOLLOWUP"),
        ("POLICYBZR", "2026-09-24", "REGULATORY_POLICY", "MEDIA_REPORT_OF_DRAFT_POLICY",
         "Captured media report discusses proposed insurance distribution reform",
         "https://economictimes.indiatimes.com/markets/stocks/news/why-pb-fintech-sbi-life-hdfc-life-other-insurance-stocks-could-face-pressure-on-thursday/articleshow/134450720.cms",
         "Collectorમાં IRDAI distribution proposal અંગે સમાચાર 09:27:49 IST સુધી capture થયા. આ capture market open પછી છે; તેને pre-open signal ગણવો નહીં. પ્રસ્તાવને final regulation ન માનવું.", "POLICYBZR_DISTRIBUTION", "INITIAL"),
        ("POLICYBZR", "2026-09-24", "REGULATORY_POLICY", "COMPANY_DRAFT_POLICY_RESPONSE",
         "PB Fintech transcript distinguishes draft consultation from final rules",
         "https://nsearchives.nseindia.com/corporate/POLICYBZR_25092026141226_TrancriptofAnalystCall25092026.pdf",
         "24 સપ્ટેમ્બરના callની 25 સપ્ટેમ્બરે પ્રકાશિત transcriptમાં managementએ industry-wide draft અને હજી અસ્પષ્ટ implementation જણાવ્યું. Business impact અંગે managementના estimates ખાતરી નથી.", "POLICYBZR_DISTRIBUTION", "RESPONSE"),
    ]
    rows = []
    for symbol, day, category, status, title, url, summary, case_id, stage in specs:
        row = canonical(symbol, day, title, url, day, category=category, status=status,
                        source_type="OFFICIAL", summary=summary, origin="REVIEWED_CASE_PACK",
                        reviewed=True, event_group=f"{case_id}:{day}:{stage}")
        row.update(caseGroupId=case_id, caseStage=stage, summaryGujarati=summary,
                   selection="OUTCOME_CONDITIONED_PURPOSIVE_EXAMPLE",
                   predictiveValidationEligible=False, legalStatusAsOfSource=day,
                   latestLegalStatusComplete=False, reviewedOn=REVIEWED,
                   firstSeenAt=None, collectorAvailableAt=None,
                   joinEligible=True, knowledgeBoundary="Later stages must never be backdated to initial reaction.")
        if symbol == "ADANIENT" and stage == "INITIAL":
            row.update(sourceType="PRIMARY_ALLEGATION_AUTHOR", sourceTimezone="UNKNOWN",
                       available_at=None, availabilityPrecision="DATE_ONLY_TIMEZONE_UNKNOWN",
                       joinEligible=False)
        if symbol == "ADANIGREEN" and stage == "INITIAL":
            anchor = "2024-11-21T02:40:13+05:30"
            row.update(available_at=anchor, publishedAt=anchor, publicationDate="2024-11-21",
                       event_at=anchor, eventAt=anchor, eventDateBasis="VERIFIED_MEDIA_PUBLICATION_IST",
                       availabilityPrecision="MEDIA_TIMESTAMP_NOT_OFFICIAL_RELEASE_TIME",
                       officialReleaseDate="2024-11-20", officialReleaseTimezone="America/New_York",
                       timestampSourceUrl="https://apnews.com/article/9f4c7ff20e7a47ae560c2ad72f4dda44",
                       timestampSourceUtc="2024-11-20T21:10:13Z", sourceType="OFFICIAL_WITH_MEDIA_TIME_ANCHOR")
            row["source_urls"].append(row["timestampSourceUrl"])
        if symbol == "ADANIGREEN":
            row.update(eligibility="UNKNOWN", tradingScope="PUBLIC_CONTEXT_ONLY",
                       joinEligible=False, missing=["No dated stock or options rows in study database for 2024-11-21",
                                                   "Latest criminal-case disposition not verified from court docket"])
        if symbol == "ADANIGREEN" and stage == "LATER_OUTCOME":
            # SEC publication has a US calendar date, not a confirmed Indian intraday timestamp.
            row.update(available_at="2026-05-15T00:00:00-04:00",
                       availabilityPrecision="NEXT_US_EASTERN_CALENDAR_DAY_CONSERVATIVE")
        if case_id == "IIFL_GOLD":
            row.update(tradingScope="PUBLIC_CONTEXT_ONLY", joinEligible=False,
                       missing=["No dated stock/options evidence in study database for 2024-03-05"])
            if stage == "INITIAL":
                row.update(sourceType="PRIMARY_REGULATOR_DOCUMENT_MIRROR",
                           sourceHostRole="FIDC industry association; RBI-authored press release 2023-2024/1994")
            else:
                row.update(publicationDate="2025-06-24", available_at=available("2025-06-24", None),
                           timing="RETROSPECTIVE", availabilityPrecision="LATER_FILING_NEXT_DAY")
        if case_id == "MANAPPURAM_ASIRVAD" and stage == "INITIAL":
            row.update(publicationDate="2024-10-18", available_at=available("2024-10-18", None),
                       timing="RETROSPECTIVE", availabilityPrecision="COMPANY_FILING_NEXT_DAY",
                       officialReleaseDate="2024-10-17", effectiveFrom="2024-10-21_CLOSE_OF_BUSINESS",
                       missing=["Exact public timestamp of October17 RBI release and October18 filing"],
                       initialReactionExecutable=False)
        if case_id == "INFY_FY22":
            row.update(managementCommentsScheduledAt="2022-04-13T16:30:00+05:30",
                       scheduleSourceUrl="https://www.infosys.com/investors/reports-filings/quarterly-results/2021-2022/q4.html",
                       missing=["Verified contemporaneous consensus estimate", "Exact first results publication time"])
        if case_id == "IDEA_CONVERSION" and stage == "LATER_OUTCOME":
            row.update(publicationDate="2023-02-14", available_at=available("2023-02-14", None),
                       timing="RETROSPECTIVE", availabilityPrecision="LATER_RESULTS_NEXT_DAY")
        if case_id == "POLICYBZR_DISTRIBUTION":
            if stage == "INITIAL":
                pub, captured = "2026-09-24T03:48:59+00:00", "2026-09-24T03:57:49.556+00:00"
                row.update(sourceType="MEDIA", publishedAt=pub, firstSeenAt=captured,
                           available_at=captured, collectorAvailableAt=captured, publicAvailabilityAt=pub,
                           availabilityPrecision="LOCAL_CAPTURE_TIMESTAMP",
                           localSource="data/stock-news/2026-09-24.jsonl",
                           localRecordId="m:6fbb7aea29b04c7a",
                           missing=["Original September23 regulator paper and exact first publication time"],
                           summaryVersion="FIRST_CAPTURED_HEADLINE_ONLY")
            else:
                pub, captured = "2026-09-25T14:14:41+05:30", "2026-09-25T08:45:49.826+00:00"
                row.update(publicationDate="2026-09-25", publishedAt=pub, firstSeenAt=captured,
                           available_at=captured, collectorAvailableAt=captured, publicAvailabilityAt=pub,
                           timing="RETROSPECTIVE", availabilityPrecision="LOCAL_CAPTURE_TIMESTAMP",
                           localSource="data/nse-filings/2026-09-25.jsonl")
        rows.append(row)
    return rows


def write_case_pack(out):
    import sqlite3
    rows = case_rows()
    reactions = {"ZEEL_SONY": [("ZEEL", "2024-01-23")],
                 "ADANI_HINDENBURG": [("ADANIENT", "2023-01-25"), ("ADANIENT", "2023-01-27")],
                 "ADANI_US": [("ADANIGREEN", "2024-11-21"), ("ADANIENT", "2024-11-21")],
                 "IEX_COUPLING": [("IEX", "2025-07-24")],
                 "RBL_LEADERSHIP": [("RBLBANK", "2021-12-27")],
                 "INFY_FY22": [("INFY", "2022-04-18")],
                 "IIFL_GOLD": [("IIFL", "2024-03-05")],
                 "MANAPPURAM_ASIRVAD": [("MANAPPURAM", "2024-10-18"), ("MANAPPURAM", "2025-01-09")],
                 "IDEA_CONVERSION": [("IDEA", "2022-01-11")],
                 "OFSS_Q3FY24": [("OFSS", "2024-01-18")],
                 "CYIENT_Q3FY25": [("CYIENT", "2025-01-24")],
                 "POLICYBZR_DISTRIBUTION": [("POLICYBZR", "2026-09-24")]}
    alternatives = {
        "ZEEL_SONY": "Merger value expectations, company response, concurrent market weakness; exact intraday causal share unknown.",
        "ADANI_HINDENBURG": "FPO financing context, group contagion, market/sector risk and liquidity; allegations alone do not identify causal magnitude.",
        "ADANI_US": "Group financing and liquidity reactions may affect related stocks; ADANIENT proxy is not ADANIGREEN and cannot replace its returns.",
        "IEX_COUPLING": "Expected exchange competition, contemporaneous results and market conditions; final implementation differs from announcement.",
        "RBL_LEADERSHIP": "Leadership uncertainty, regulator appointment and concurrent banking sentiment; no inferred undisclosed fraud.",
        "INFY_FY22": "Margin/guidance expectations, IT-sector repricing and intervening holiday/global market moves; no verified consensus miss.",
        "IIFL_GOLD": "Gold-loan business restriction, financing/liquidity and remedial costs; historical F&O eligibility absent in database.",
        "MANAPPURAM_ASIRVAD": "Subsidiary earnings/loan pricing, microfinance sector stress and parent valuation; no automatic ban on parent's gold business.",
        "IDEA_CONVERSION": "Dilution, financing survival, debt relief and telecom competition; announcement is not completed allotment.",
        "OFSS_Q3FY24": "Earnings repricing, license-revenue variability, liquidity and IT-sector sentiment; no verified consensus benchmark.",
        "CYIENT_Q3FY25": "Profit/margin developments and CEO departure coincide; attribution between them is unresolved.",
        "POLICYBZR_DISTRIBUTION": "Industry-wide draft commission/cost concerns, market weakness and liquidity; draft is not final law and current revenue loss is not established."
    }
    db = out / "event-data.sqlite"
    conn = sqlite3.connect(f"{db.as_uri()}?mode=ro", uri=True) if db.exists() else None
    cases = []
    try:
        if conn:
            conn.row_factory = sqlite3.Row
        for case_id, days in reactions.items():
            prices = []
            for symbol, day in days:
                price = conn.execute("SELECT * FROM stocks WHERE symbol=? AND date=?", (symbol, day)).fetchone() if conn else None
                contracts = conn.execute("SELECT count(*) FROM options WHERE symbol=? AND date=?", (symbol, day)).fetchone()[0] if conn else 0
                previous = conn.execute("SELECT date,close FROM stocks WHERE symbol=? AND date<? ORDER BY date DESC LIMIT 1", (symbol, day)).fetchone() if conn else None
                evidence = dict(symbol=symbol, date=day, optionContractRows=contracts,
                                historicalEligibility="DATED_OPTION_ROWS_PRESENT" if contracts else "UNKNOWN",
                                status="RAW_PRICE_EVIDENCE" if price else "ડેટા મળ્યો નથી",
                                corporateActionStatus="UNREVIEWED", adjustedReturnPct=None)
                if price:
                    evidence.update(dict(price))
                    evidence.update(rawProviderCloseReturnPct=100*(price["close"]/price["prev_close"]-1) if price["prev_close"] else None,
                                    previousObservedSession=previous["date"] if previous else None,
                                    previousObservedClose=previous["close"] if previous else None,
                                    previousCloseMismatch=abs(previous["close"]-price["prev_close"]) > 0.011 if previous and price["prev_close"] else None,
                                    source=dict(conn.execute("SELECT * FROM sources WHERE id=?", (price["source_id"],)).fetchone()))
                prices.append(evidence)
            cases.append(dict(caseGroupId=case_id, eventIds=[r["id"] for r in rows if r["caseGroupId"] == case_id],
                              stages=[dict(date=r["event_date"], status=r["status"], summaryGujarati=r["summaryGujarati"],
                                           sources=r["source_urls"]) for r in rows if r["caseGroupId"] == case_id],
                              reactionEvidence=prices, alternatives=alternatives[case_id], causalClaim=False,
                              selection="OUTCOME_CONDITIONED_NOT_PREDICTIVE_VALIDATION"))
    finally:
        if conn:
            conn.close()
    write_jsonl(out / "events-case-reviewed.jsonl", rows)
    (out / "news-case-pack.json").write_text(json.dumps(dict(reviewedOn=REVIEWED, cases=cases,
        caveatGujarati="આ પસંદ કરેલા જૂના કેસ છે. ભાવ બદલાવ raw છે; કારણનો પુરાવો કે આગાહીનો success rate નથી. પછીના ચુકાદા જૂની entryમાં વાપરવા નહીં.",
        sourceAvailability="Publication dates preserved; first historical capture unknown. AP anchors public report, not exact DOJ release.",
        completeLegalHistory=False), ensure_ascii=False, indent=2), encoding="utf-8")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--fetch-nse", nargs="+", metavar="SYMBOL")
    parser.add_argument("--fetch-sebi", nargs="+", metavar="SYMBOL")
    parser.add_argument("--fetch-sebi-universe", action="store_true",
                        help="Query union of dated current F&O names and historical price-investigation symbols")
    parser.add_argument("--fetch-sebi-plan", type=Path)
    parser.add_argument("--max-requests", type=int, default=1)
    parser.add_argument("--cases-only", action="store_true")
    args = parser.parse_args()
    if args.cases_only:
        args.out.mkdir(parents=True, exist_ok=True)
        rows = write_case_pack(args.out)
        print(json.dumps(dict(caseRows=len(rows), cases=len({r["caseGroupId"] for r in rows}), completeLegalHistory=False)))
        return
    if args.fetch_sebi_universe:
        universe = json.loads((args.root / "data/stock-universe.json").read_text(encoding="utf-8"))
        symbols = {r["s"] for r in universe["stocks"] if r.get("e") == "NSE" and r.get("f") == 1}
        queue = args.out / "price-investigation-queue.jsonl"
        if queue.exists():
            symbols.update(json.loads(line)["symbol"] for line in queue.read_text(encoding="utf-8").splitlines() if line)
        args.fetch_sebi = sorted(symbols)
    if args.fetch_nse or args.fetch_sebi or args.fetch_sebi_plan:
        if not 1 <= args.max_requests <= 100:
            parser.error("--max-requests must be1..100")
        if args.fetch_sebi_plan:
            args.out.mkdir(parents=True, exist_ok=True)
            result = fetch_sebi_plan(args.fetch_sebi_plan, args.out, args.max_requests)
        else:
            result = (fetch_nse(args.fetch_nse, args.out, args.max_requests) if args.fetch_nse
                      else fetch_sebi(args.fetch_sebi, args.root, args.out, args.max_requests))
        print(json.dumps(result))
        return
    local, audit = local_rows(args.root)
    seeds = seed_rows()
    args.out.mkdir(parents=True, exist_ok=True)
    sebi = sebi_rows(args.out)
    write_jsonl(args.out / "events-seed.jsonl", seeds)
    write_jsonl(args.out / "events-local.jsonl", local)
    write_jsonl(args.out / "events-sebi.jsonl", sebi)
    combined = {row["id"]: row for row in local + sebi + seeds}
    write_jsonl(args.out / "events.jsonl", list(combined.values()))
    symbol_coverage = coverage_by_symbol(args.root, args.out, list(combined.values()))
    report = dict(scope=dict(start=START, end=END), archives=audit, reviewedSeedRows=len(seeds),
                  localCandidateRows=len(local), seedYears=dict(Counter(r["event_date"][:4] for r in seeds)),
                  localMissingSafeAvailability=sum(r["available_at"] is None for r in local),
                  localRetrospectiveCaptures=sum(r["timing"] == "RETROSPECTIVE_CAPTURE" for r in local),
                  officialListingRows=len(sebi), officialListingYears=dict(Counter(r["event_date"][:4] for r in sebi)),
                  officialQueriedSymbols=sum(r["queryStatus"] == "FETCHED" for r in symbol_coverage["symbols"]),
                  officialQueryCount=sum(len(r["queries"]) for r in symbol_coverage["symbols"]),
                  officialTruncatedQueries=sum(q.get("truncated") is True for r in symbol_coverage["symbols"] for q in r["queries"]),
                  historicalUnqueriedSymbols=symbol_coverage["historicalUnqueriedSymbols"],
                  completeFiveYearCoverage=False, historicalEligibilityVerified=False,
                  missing=["Full historical exchange announcements", "Contemporaneous media for2021-2025",
                           "Historical F&O membership", "Corrections and appellate outcomes for reviewed interim orders",
                           "Exact public timestamp where date-only", "Full2026 coverage beforeJuly"],
                  interpretation="Seeds are purposive examples, not complete events or evidence that events caused price moves.")
    (args.out / "news-coverage.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
