# Historical event and news evidence

Owner-authorized independent event study; local research only. No bot restart,
broker orders, paid requests, credentials or S3 frozen strategy changes.

## Reproduce

```powershell
python tools/stock-event-news.py --root C:\Users\Admin\Downloads\Expiry-Friday-5x --out C:\Users\Admin\Downloads\Expiry-Friday-5x\outputs\stock-event-study
python -m unittest discover -s test -p test_stock_event_news.py
```

`events-seed.jsonl` contains manually reviewed primary-source examples;
`events-local.jsonl` preserves local archive candidates; `events.jsonl` combines
them. `news-coverage.json` gives measured counts, dates and missing coverage.
Candidate symbol attribution and keyword categories **require review**. A broker
quoted in an article is not necessarily its subject. No candidate classifier
asserts fraud or a final legal outcome. Original enforcement metadata survives.

Every row carries symbol, public-event date, publication date/time, first-seen
time when known, source URL/type, status, category, stable identity, grouping,
provenance and explicit unknown historical eligibility. Snake-case study fields
also have camel-case aliases for consumers. Date-only publication becomes
available at midnight IST on the following calendar day, never at the opening
of its printed date. Exact publication time has no fabricated event time.
`collectorAvailableAt` is the later of public availability and actual collection.
It stays unknown if first-seen time is unknown. The US SEC seed uses next
midnight New York, not IST; its uncertain IST occurrence date is explicitly
excluded from session joining until an exact timestamp is sourced.
For unreviewed local snapshots, `available_at` is the collector-safe timestamp
(unknown when capture time is unknown); the source's asserted public time is
kept separately as `publicAvailabilityAt`. A2026capture of a2024headline
cannot silently inject the captured version into a2024predictive feature.
First-seen time never substitutes for a missing publication or occurrence time.

These are explanatory candidates, not causality assertions. `knownBeforeEvent`
remains unknown until joined to a specific lookback cutoff. A later April filing
describing a March event is explicitly retrospective and cannot become a March
signal. Seed allegations, interim orders and corrections remain distinct.
Correction does not imply complete reversal of the preceding case. No legal
status is asserted to be current merely from an historical release.

## Initial audit,20October2026

Local stock-news:96files starting1July2026; NSE filing archive:30files
starting21September2026. A few older published media rows were first captured
much later. Neither archive provides complete2021–2026 history. Seeds span
2021–2025, deliberately chosen to exercise merger, management, interim
enforcement, court allegation, accounting discrepancy and correction handling.
They are a biased seed set, **not an event census or backtest success count**.

Primary-source URLs and short factual paraphrases are embedded in the seed
constants and emitted records. No full copyrighted articles are copied.
SEBI interim ZEEL order12June2023 requires later appeals/outcomes before making
current findings. SEC release26177 is dated21November2024 and describes charges
filed20November; it is not backdated to the allegation period. The IndusInd
15April2025 disclosure confirms the external report received that day while
separately referring back to10March.6June corrigendum has its own record.

## Recovering full historical coverage

Old day-RSS disappearance does **not** prove historical filings unrecoverable.
Public NSE corporate announcements has from/to/symbol parameters:
`https://www.nseindia.com/api/corporate-announcements`.
The normal public BSE `AnnSubCategoryGetData/w` API also exposes date and scrip
parameters. On this environment20October, ordinary session requests to NSE
landing/API timed out after20seconds; BSE returned403 Access Denied. No access
controls were bypassed. Indexed NSE corporate page shows historical HDFCBANK
merger announcement4April2022, supporting further official recovery attempts.

Bounded resumable public NSE retrieval is implemented:

```powershell
python tools/stock-event-news.py --root C:\Users\Admin\Downloads\Expiry-Friday-5x --out C:\Users\Admin\Downloads\Expiry-Friday-5x\outputs\stock-event-study --fetch-nse HDFCBANK --max-requests 1
```

Windows cover20Oct2021–19Oct2026 in calendar-month chunks. Each successful
response is cached with query URL, timestamp, hash and raw JSON metadata as
`news-nse-SYMBOL-YYYY-MM.json`; successful windows skip on resume. A timeout,
403, schema failure or other source error is recorded and stops that invocation.
No automatic paid retries, cookie challenges or proxy workaround. Default run
does not fetch network data. Maximum100requests per explicit invocation;1s
spacing. The manifest does not label fetched windows complete: endpoint paging,
truncation, expected filing totals and date/symbol consistency still need proof.

Next full-scope work: obtain normal access or owner-provided official exports;
audit pagination and exchange timestamps; normalize raw historical rows with
date/symbol validation; dedup equivalent NSE/BSE filings by attachment/event;
review corrections and litigation sequence; corroborate material news from
contemporaneous sources; join historical F&O membership and exact-contract
market data. Count only tested eligible symbol/events in denominators.
No absence of a news row means absence of an event or suppressed news.

## Systematic SEBI listing recovery

The public order listing GET responds normally, while its JavaScript-disclosed
historical search POST returned530. The separately public, search-indexed
`HomeAction.do?doListingAll=yes&search=COMPANY` GET responds normally and exposes
historical order/filing metadata. `--fetch-sebi SYMBOL... --max-requests50` uses
that public route only. It caches response hash, query URL, collection timestamp,
reported total and observed listing metadata in `news-sebi-SYMBOL.json`.
No protected POST retries or access-control workaround is used.

Default normalization reads these caches and emits `events-sebi.jsonl`, then
merges them into `events.jsonl`. Title attribution requires whole query words;
an Infosys query result mentioning HCL Infosystems is excluded, with a reason
in `news-sebi-exclusions.json`. Current dated universe names can be truncated,
renamed or absent, so search misses are explicit and not proof of no event.
Known name overrides are maintained in code.

These rows verify official listing existence/date/title; the order's findings
remain `ORDER_OUTCOME_UNREVIEWED`. Source type alone does not prove wrongdoing.
Queries return up to25first-page records and retain `truncated:true` when the
reported total exceeds rows. Pagination remains unavailable via the blocked
POST route; no completeness assertion follows even from a nontruncated query
because aliases, historical names and entity naming may differ.

Additional reviewed queue case: NESTLEIND5Jan2024 is a10-for-1split, announced
18Dec2023. The seed distinguishes action date from announcement date and records
the adjustment factor. A raw price drop near90% must not be used as a giant
news-driven loss. This verified factor is scoped to that date and stock; it
does not adjust all queued moves automatically.

To resume the full local current/historical symbol query union:

```powershell
python tools/stock-event-news.py --root C:\Users\Admin\Downloads\Expiry-Friday-5x --out C:\Users\Admin\Downloads\Expiry-Friday-5x\outputs\stock-event-study --fetch-sebi-universe --max-requests 100
```

Successful queries are reused. The historical union comes from the root study's
`price-investigation-queue.jsonl`; company names come from the entire local NSE
stock-name master, including rows outside current F&O membership. Historical
names missing from that master are not guessed. Normalization also emits
`news-symbol-year-coverage.json`, identifying every queried/unqueried symbol,
local candidate counts by year, truncated search and missing name. This file
never uses zero search hits as a no-event finding.

Official date-bounded alias query plans can be consumed separately:

```powershell
python tools/stock-event-news.py --root C:\Users\Admin\Downloads\Expiry-Friday-5x --out C:\Users\Admin\Downloads\Expiry-Friday-5x\outputs\stock-event-study --fetch-sebi-plan C:\Users\Admin\Downloads\Expiry-Friday-5x\outputs\stock-event-study\historical-news-query-plan.json --max-requests 100
```

Plan entries require `symbol`, `queryName`, `validFrom`, `validTo`, `sourceFile`.
They remain query hints, not legal-entity or option-contract identity assertions.
The root-generated plan additionally retains official name/symbol-change
effective dates and `contractStitching:false`. Each distinct plan entry gets a
hashed cache; previous base queries remain intact. Publication outside the
alias interval is excluded and logged. Duplicate listing IDs across queries
collapse. Fulltext outcome review and historical F&O membership remain pending.
# Reviewed legal and regulatory case pack

Run `python tools/stock-event-news.py --root C:\Users\Admin\Downloads\Expiry-Friday-5x --out C:\Users\Admin\Downloads\Expiry-Friday-5x\outputs\stock-event-study --cases-only`.
This writes **separate** `events-case-reviewed.jsonl` (26 stages across twelve cases) and `news-case-pack.json` (Gujarati explanations, alternative explanations, raw price evidence with source hashes). It never changes the main ledger or predictive validation sample.

Cases: Sony/Zee termination and subsequent settlement; Hindenburg allegations, company denial, Supreme Court directions and the scope-specific SEBI Milestone/Rehvar outcome; Adani US allegations and later proposed SEC consent judgments; CERC market coupling directions and APTEL's subsequent disposal with reserved challenge rights.

Additional cases: RBL's December2021 leadership change, RBI-appointed director and later succession committee; Infosys April2022 earnings/guidance; IIFL's gold-loan restriction and subsequent lifting documented retrospectively; Manappuram's Asirvad restriction, response and January2025 lifting. Original Manappuram disclosure includes the October17 RBI press release but is dated October18; exact release time is unavailable, so executable availability is October19 and cannot explain a trade before the October18 reaction. IIFL's lifting is sourced from a June24,2025 annual-report filing, never backdated to September2024. The March2024 IIFL reaction has no dated cash/options evidence in this database and is context only. Infosys' scheduled 16:30 comments are not substituted for an exact first-release timestamp or a verified consensus estimate.

Next batch adds IDEA's January2022 equity-conversion decision and later allotment confirmation, OFSS January2024 results, Cyient January2025 combined earnings/CEO departure plus subsequent results, and POLICYBZR September2026 distribution-policy news. POLICYBZR's initial archived media record was captured at 09:27:49 IST on September24, after the open. Its official September24 call transcript was published/captured September25; management explicitly described a consultation draft. Neither source supplies a pre-open executable signal or proves final regulation. Original September23 regulator publication remains missing. IDEA's later allotment evidence is a February14,2023 results document, not contemporaneous January2022 knowledge. POLYCAB remains under research: the January10,2024 PIB release did not name a company, so its claims must not be automatically attributed to POLYCAB.

The pack reads the current `event-data.sqlite` read-only, including the recovered special cash session. ZEEL's 23-Jan-2024 provider-close return is therefore −32.6059%, with no previous-close mismatch, rather than the obsolete investigation queue's −33.6383%. Raw returns remain unadjusted and are not attributed solely to news. ADANIGREEN has no dated stock/options row on 21-Nov-2024 in this database and remains public context only. Related ADANIENT evidence is explicitly a different security, never a substitute return.

AP's public timestamp `2024-11-20T21:10:13Z` converts to `2024-11-21T02:40:13+05:30`; it establishes a public report before the Indian session, not the precise official DOJ release time. Hindenburg's initial report has an unverified publication timezone, so executable availability is null. Later judgments and settlements have distinct event groups and cannot enter initial-event knowledge.

Primary PDFs for CERC, APTEL and Supreme Court were read through ordinary public HTTPS with normal system TLS validation. APTEL's conclusion is on pages134–135; Supreme Court conclusion on pages43–46; SEBI Milestone/Rehvar directions on page44. SEC May14,2026 explicitly described proposed judgments subject to court approval, without admitting or denying allegations. The pack does **not** claim a complete subsequent US criminal docket or final current disposition. These cases are outcome-conditioned examples, not a forecast success-rate sample.

