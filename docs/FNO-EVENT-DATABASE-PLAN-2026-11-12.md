# F&O Big News + Permanent Event Database + 3/5-day Event Study — PLAN (2026-11-12)

Status: PLAN ONLY. Read-only investigation done; nothing built, no database created, no config or
credential touched. Research / paper only: no real order, no broker setting, no auto-trading.
Evidence grades: **Verified** (read from code/disk/live API today), **Reported** (from a sub-survey of the
code, spot-checked), **Unknown** (to be checked).

---

## A. Current state of the bot (evidence, 12 Nov 2026 ~08:50 IST)

### A1. Connections
| Thing | State | Evidence |
|---|---|---|
| Dhan | CONNECTED (token valid, ~10 h left); mode showed `DISCONNECTED` before market open | `/api/health` |
| Claude (reseller gateway) | CONFIGURED + enabled; key expires 2026-11-21 | `/api/claude-status` enabled+hasApiKey; AGENTS.md |
| OpenAI / ChatGPT | NOT configured: no `OPENAI_API_KEY` value in `.env` | names-only check |
| Feeder.co | NOT connected to the bot. Connected only to the Claude Code session via MCP (254 feeds in the account). Webhook route is 404 by design (APPROVALS A29) | MCP calls 11 Nov; `POST /api/fno-news/feeder` = 404 |
| InvestingPro | NOT connected. Only a hand-placed file `data/investing-propicks.json` dated 25 Aug; login variables exist in `.env` but no sync code runs | file mtime; bot-readiness.js text |
| Redis / Postgres | NOT used (`redis` is a dependency, no `REDIS_URL`/`DATABASE_URL`) | names-only check |

### A2. What already collects news / filings (all Verified running unless noted)
| Module | Source | Store | First-seen time kept? | Deleted? |
|---|---|---|---|---|
| News Radar `news-engine/` | 250 RSS feeds (NSE 3, media 5, Google News 227, company 13) — 249 ok this morning | `news-engine/data/news/news-YYYYMMDD.jsonl`, `score-log.jsonl` | yes (`firstSeenAt`), `publishedAt` nullable | no (memory 48 h, files kept) |
| `news-engine.js` (root) | 5 media RSS | `data/news/news-YYYY-MM-DD.jsonl` (from 2026-07-01) | `capturedAt`; publish time falls back to fetch time | no |
| `stock-news-store.js` | media + NSE RSS filings | `data/stock-news/<day>.jsonl` (from 2026-07-01) | `writtenAt` | no |
| `nse-sources.js` minute logger | NSE corporate announcements API | `data/nse-filings/<day>.jsonl` (from 2026-10-28) | yes (`seenAt`) + NSE `time` | no |
| `nse-official-ai.js` | announcements, board meetings, SAST | `data/nse-official/state.json` | no | announcements dropped after 10 days (Reported) |
| `results-watch.js` | board-meeting calendar + results filings | `data/results-watch/` | `filedAt` | no |
| `all-stock-news.js` | reads the stores above | nothing persisted | — | — |
| `fo-eligibility.js` | NSE `fo_mktlots.csv` + ban list | `data/fo-eligibility/<day>.json` (14 snapshots from 2026-10-29), indices separate, count not hardcoded | snapshot date | no |

Gaps in what exists (Reported, spot-checked):
- Five separate stores, no shared event identity, no cross-day dedup (same story re-appears on later days).
- No store keeps all four times (event / first public / source update / bot first-seen).
- No verification status, no event history (correction / update chain), no source-to-event links.
- Scores differ per module (0–100 lexicon, 1–10 keyword); none is a verified-impact score.
- results-watch measures ONE horizon only (first session after results), underlying only.

### A3. Price history — the main blocker
- `bt-data/bhav/` = 3,006 daily files 2014-09-01 → 2026-11-11, but they hold **NIFTY index options only**, no
  equity closes (Verified: file header rows).
- The equity stores the code expects are **MISSING on disk**: `bt-data/bhav-equity`, `bt-data/bhav-stocks`,
  `bt-data/bhav-multi` (Verified). `bt-data/bhav-daily-status.json` says "store empty — run the full
  downloader once". So today there is **no daily close history for F&O stocks** in the project.
- `bt-data/stock-paper-1m-20261020/` (641 MB) = Dhan 1-minute stock backfill, still incomplete.
- Also missing: `outputs/stock-event-study/` (Codex five-year study outputs), `bt-data/board-meetings.json`,
  `bt-data/nse-symbolchange.csv`, any split/bonus factor table.
- Market calendar `config/market-holidays.json` covers 2026 only; no "add N trading days" helper.
- Several data folders start 2026-10-28/29 while others start 2026-07-01 → looks like a partial data loss /
  restore around 28 Oct. Cause Unknown.

### A4. Storage, restart survival, backup
- Everything is JSONL/JSON under the project folder on **C:** (476 GB, 83 % full, 82 GB free). `data/` = 21 GB.
- Only real database file: `data/ema-x/ema-x.db` (SQLite via built-in `node:sqlite`, Node v24.14.1, in use).
- Survives bot restart and PC restart: **Verified** — bot booted fresh this morning (boot 1794452223413) and
  yesterday's radar file (2.1 MB) and `score-log.jsonl` (82 rows) are intact.
- Hosting = the owner's own Windows PC (local disk, not a container). Auto-start tasks exist.
- **Backup: none for project data.** No scheduled backup task for this project (only Windows' own). Docs 025 and
  039 state "no backup system implemented". `E:\Expiry-Friday-5x.rar` (25 Oct) is a manual archive. No restore
  test is recorded anywhere. E: has 381 GB free; whether E: is a separate physical disk is Unknown.
- Git metadata lives on E: (`gitdir: E:/.git`); nothing is pushed.

---

## B. Exists vs to build
| Need | Exists | To build |
|---|---|---|
| Discovery of news (RSS, NSE filings) | YES (News Radar 250 feeds, NSE logger, results-watch) | reuse; add BSE filings feed (to verify) |
| Symbol matching | YES (`news-engine/engines/news/match.js`) | reuse |
| F&O universe with dated snapshots | PARTLY (from 2026-10-29 only) | import into DB; historical membership before 29 Oct = to verify (NSE archive availability Unknown) |
| One permanent event database | NO | **new SQLite DB** |
| Four separate timestamps, NULL + reason | NO | new |
| Verification against original source | NO (only keyword match) | new verify step |
| Event history / corrections / event-to-source links | NO | new |
| Gujarati short summary | PARTLY (nse-official-ai does it for NSE items) | reuse the same model call, optional |
| Daily equity closes | **NO (store missing)** | one-time download + daily append (needs approval) |
| Trading calendar for past years | NO (2026 only) | derive from the price file dates |
| Corporate actions / symbol changes | NO table | new table, fed from NSE corporate-action + symbolchange files |
| 3/5 trading-day study | NO (results-watch = 1 session; Codex study outputs missing) | new calculator |
| Dashboard cards + timeline | PARTLY (news-radar.html, all-stock-news.html) | new page |
| XLSX / PDF export | PARTLY (`.xls` SpreadsheetML writer; `window.print()`; puppeteer-core PDF tool) | reuse; true .xlsx needs a new dependency (approval) |
| Backup + restore test | **NO** | new |

---

## C. Schema and flow

```
SOURCES (RSS / NSE filings / company IR / regulator pages / Feeder as discovery only)
   -> INGEST (idempotent, raw item kept)        table: source_item
   -> MATCH + CLASSIFY (symbol, event type)     table: event, event_source
   -> VERIFY (original document found? status)  table: event_revision (append-only)
   -> STORE (SQLite, WAL)                       data/events/events.db
   -> EVENT STUDY (3 and 5 trading days)        tables: price_daily, study_result, calc_version
   -> DASHBOARD + EXPORT (read-only API)
   -> BACKUP (nightly copy to 2nd disk, hash check, monthly restore test)  table: backup_log
```

SQLite via built-in `node:sqlite` (already used by ema-x; no new package). Foreign keys ON, WAL mode.

| Table | Key columns | Purpose |
|---|---|---|
| `symbol` | `symbol_id` PK, `nse_symbol`, `company_name`, `isin` (nullable) | one row per company |
| `symbol_alias` | `symbol_id` FK, `old_symbol`, `valid_from`, `valid_to`, `source_url` | symbol changes |
| `universe_snapshot` | `snapshot_id` PK, `fetched_at_ist`, `source_url`, `file_sha256`, `row_count` | each `fo_mktlots.csv` refresh |
| `universe_member` | `snapshot_id` FK, `symbol_id` FK, `segment` (STOCK / INDEX), `lot_size` | membership per snapshot; count never hardcoded |
| `source_item` | `item_id` PK, `source_type` (NSE_FILING, BSE_FILING, COMPANY_IR, COURT, REGULATOR, MEDIA, AGGREGATOR), `url`, `url_sha1` UNIQUE, `title`, `doc_sha256` (nullable), `source_doc_id` (e.g. NSE seq id), `published_at_ist`, `source_updated_at_ist`, `first_seen_at_ist`, `fetch_status`, `raw_ref` (path to the stored permitted metadata, never a full copyrighted article) | every observed item, once |
| `event` | `event_id` PK, `symbol_id` FK, `event_type`, `legal_stage` (ALLEGATION / INVESTIGATION / HEARING / INTERIM_ORDER / FINAL_OUTCOME / NA), `headline`, `summary_gu`, `amount_value`, `amount_unit`, `occurred_at_ist`, `first_public_at_ist`, `source_updated_at_ist`, `bot_first_seen_at_ist`, `time_unknown_reason`, `novelty` (NEW / OLD / NEW_DEVELOPMENT), `parent_event_id` (self FK), `verification` (PRIMARY_VERIFIED / SECONDARY_ONLY / UNVERIFIED / CONTRADICTED), `confidence`, `impact_score_1_10`, `impact_reason`, `in_fno_at_event` (YES / NO / UNKNOWN), `dedup_key` UNIQUE, `created_at` | current view of one event |
| `event_source` | `event_id` FK, `item_id` FK, `role` (ORIGINAL / SUPPORTING / CORRECTION / DISCOVERY) | many-to-many |
| `event_revision` | `revision_id` PK, `event_id` FK, `changed_at`, `changed_by` (rule / ai / owner), `field`, `old_value`, `new_value`, `reason` | append-only history; nothing is overwritten silently |
| `price_daily` | `symbol_id` FK, `trade_date`, `open, high, low, close, prev_close, volume`, `source`, `source_file_sha256`, `fetched_at_ist`, `quality` (OFFICIAL_EOD / DELAYED / LIVE_SNAPSHOT) — PK(`symbol_id`,`trade_date`,`source`) | raw, unadjusted |
| `trading_day` | `trade_date` PK, `session_type` (REGULAR / SPECIAL / HOLIDAY), `source` | calendar |
| `corporate_action` | `symbol_id` FK, `ex_date`, `kind`, `ratio_text`, `price_factor` (nullable), `reviewed` (0/1), `source_url` | splits / bonus / demerger |
| `calc_version` | `calc_id` PK, `code_sha`, `rules_json`, `created_at` | which rules produced a result |
| `study_result` | `event_id` FK, `calc_id` FK, `anchor_session`, `anchor_rule` (SAME_SESSION / NEXT_SESSION / NEXT_FULL_SESSION), `pre_close`, `c1..c5`, `ret3`, `ret5`, `strict3`, `strict5` (UP / DOWN / MIXED), `side3`, `side5` (ALL_ABOVE / ALL_BELOW / MIXED), `net3`, `net5` (UP / DOWN / FLAT), `status` (COMPLETE_5 / COMPLETE_3 / IMMATURE / MISSING_PRICE / TIME_UNCERTAIN / OVERLAP / CORP_ACTION / EXCLUDED), `exclusion_reason` — PK(`event_id`,`calc_id`) | results kept per rule version, never overwritten |
| `ingest_run`, `backup_log` | run id, started/ended, counts, errors / file, sha256, size, verified_at, restored_ok | operations audit |

Rules fixed in advance:
- `dedup_key` = symbol + event_type + (source_doc_id, else normalised-headline hash + public date). Re-running
  ingestion inserts nothing new (idempotent).
- Anchor: first verified public time before 09:15 → that session; 09:15–15:30 → label
  `NEXT_FULL_SESSION` when only daily data exists (immediate move = unavailable); after 15:30, weekend or
  holiday → next actual session. Unknown time → `TIME_UNCERTAIN`, kept but outside the clean denominator.
- Three measures stored separately: strict (every close up/down vs the previous close), side (every close
  above/below the pre-event close), net (final 3/5-day return only). Never merged.
- Overlap: another event for the same symbol inside the window → `OVERLAP`.
- Corporate action inside the window without a reviewed factor → `CORP_ACTION`, excluded, not deleted.
- Per-stock summary shows detected / complete-3 / complete-5 / eligible / excluded / counts; median only when
  eligible n >= 10, else "unreliable (small sample)". Score 1–10 is evidence strength, not probability.
- Option-premium moves are a separate later table; underlying only in phase 1.

---

## D. Source limits, cost, risks
| Item | Fact / status |
|---|---|
| NSE RSS + announcements API | free, public; a stale cookie caused timeouts (fixed 11 Nov); rate kept at ≤30 req/min |
| NSE equity bhavcopy (daily closes) | free, public archive; how far back the current URL format serves = **to verify** |
| BSE filings | not integrated; feed format and limits = **to verify** |
| Company IR feeds | 13 found, 1 blocked (Fortis 403) — not bypassed |
| Court / regulator documents | no feed found for most; SEBI/RBI pages need a per-site check = **to verify** |
| Google News RSS | discovery only; titles lag and are not original sources |
| Feeder.co | discovery for the owner's phone; bot has no access. Publishing a folder as RSS for the bot = possible on the plan, URL privacy **to verify** |
| Dhan | no new call planned; using it for daily candles needs separate approval |
| Claude (Gujarati summaries) | optional; gateway key expires 2026-11-21, 60 req/min; without it `summary_gu` stays NULL |
| Cost | no new paid service. Disk: DB estimated tens of MB per year (Estimated, not measured) |

Main risks: (1) no backup today — one disk failure loses everything; (2) C: is 83 % full; (3) evidence of a
partial data loss around 28 Oct, cause unknown; (4) wrong announcement time shifts the whole study by a day;
(5) raw prices across splits/bonus give false moves; (6) small samples per stock; (7) a move after news is
not proof the news caused it; (8) historical F&O membership before 29 Oct is not held.
"Data forever" cannot be promised by design alone: it needs a second physical copy, a checked hash, and a
restore that has actually been run.

---

## E. Test plan (small fixture set, all offline)
| Test | Check |
|---|---|
| Duplicate | same filing ingested 3 times and on 2 days → 1 `source_item`, 1 `event` |
| Correction | corrected filing → new `event_revision` + `event_source` role CORRECTION; old row unchanged |
| Timing | events at 08:50, 11:20, 15:45, Saturday, eve of a holiday → expected anchor session each |
| Unknown time | date-only event → `TIME_UNCERTAIN`, absent from the clean denominator, still listed |
| Holiday / special session | window spanning Diwali Muhurat and a holiday counts only real sessions |
| 3/5-day maths | hand-computed fixture: strict, side and net differ on purpose and must each match |
| Immature | event 2 sessions old → `IMMATURE`, becomes complete after more price rows |
| Corporate action | split inside the window → `CORP_ACTION` excluded; with reviewed factor → adjusted |
| Overlap | two events in 3 sessions → `OVERLAP` flagged on both |
| Universe | snapshot with indices → indices separate; count read from file |
| Restart | kill the process mid-ingest → reopen, no partial rows (transaction), no duplicates |
| Backup / restore | backup → hash equal → restore into a temp folder → row counts and a sample query equal |
| Disk alert | simulated low free space → alert row in the bot inbox, ingestion keeps running |

---

## F. Files, side effects, rollback
New files only (proposed): `event-db/{schema.sql,db.js,ingest.js,verify.js,study.js,prices.js,backup.js,mount.js}`,
`tools/event-db.js` (CLI), `public/event-study.html` + `public/js/event-study.js`, `test/event-db*.test.js`,
`docs/FNO-EVENT-DATABASE.md`. Data: `data/events/events.db` (+ `-wal`), `data/events/raw/`.
Edits to existing files: one guarded mount block in `server.js` (default OFF behind `EVENT_DB=1`), one rail
entry in `public/js/rail.js`, one line in `.gitignore`. No existing store is moved, rewritten or deleted;
the DB only reads them.
Side effects: extra disk use; one more scheduled task (nightly backup) and one more outbound fetch per day
(NSE bhavcopy) — both only after approval.
Rollback: set `EVENT_DB=0` (or remove the mount block) and restart → bot behaves as today; delete nothing —
the DB file can stay or be archived.

### Decisions needed from the owner before any build
1. Create `data/events/events.db` (SQLite, local C:)? 
2. Backup destination: E: drive (is it a separate physical disk?) and/or Google Drive via existing rclone.
3. One-time download of NSE equity bhavcopy history (public NSE archive, not Dhan) + daily append.
4. Use Claude for Gujarati summaries (key ends 21 Nov) or leave NULL.
5. Import the existing stores (from 2026-07-01) into the DB as historical discovery items.

---

## PHASE 1 — BUILT (2026-11-12, owner approved "start phase 1")

Scope approved: create the local SQLite event database. NOT approved yet and NOT done: backup destination,
price download, Claude summaries, import of existing news stores, server/dashboard wiring.

| Piece | File | State |
|---|---|---|
| Schema v1 (15 tables, foreign keys, WAL) | `event-db/schema.sql` | done |
| Open / transaction / IST helpers | `event-db/db.js` | done |
| Universe snapshots + F&O-at-date lookup | `event-db/universe.js` | done |
| Idempotent ingest, four times, revision trail | `event-db/ingest.js` | done (library only; no feed is wired to it yet) |
| 3/5 trading-day study, three separate measures | `event-db/study.js` | done (needs prices to produce results) |
| Backup + verification + restore test | `event-db/backup.js` | done (code + tests only; no real backup taken) |
| CLI | `tools/event-db.js` | done |
| Tests | `test/event-db.test.js` | 64 assertions pass |

Real database: `data/events/events.db` created (gitignored). Loaded: 14 universe snapshots
(2026-10-29 .. 2026-11-11, 218 stocks + 6 indices each, read from the file not hardcoded), 224 symbols.
Re-running the import adds 0 rows. `PRAGMA integrity_check` = ok. Events: 0. Prices: 0. Backups: 0.

Behaviour fixed by tests: duplicate filing on several days = 1 event; correction keeps the old value in
`event_revision`; verification is derived from the evidence (exchange filing as ORIGINAL = PRIMARY_VERIFIED,
media only = SECONDARY_ONLY); unknown time = NULL + reason; anchors for 08:50 / 11:20 / 15:45 / Saturday /
holiday eve / holiday; strict vs side vs net; IMMATURE vs MISSING_PRICE; CORP_ACTION and OVERLAP excluded but
kept; rollback of a half-failed batch; data intact after close + reopen; backup verified vs restore proven;
damaged backup fails the restore test.

Not built: live ingest from the news stores, BSE/court/regulator sources, price loader, corporate-action
loader, dashboard page, exports, scheduled backup, encryption, disk-space alert, server.js mount.
Known limits: F&O membership before 2026-10-29 is UNKNOWN; `trading_day` is empty until prices are loaded;
backups are not encrypted (key location is an owner decision).

Rollback: nothing in the running bot loads `event-db/`; deleting nothing is required. The database file can stay.

## PHASE 1b — PRICE HISTORY LOADED (2026-11-12, owner: "Yes, download")

Download: existing `bt-bhav-equity.js 2014-09-01` (NSE public archive, no login, no Dhan), log
`data/logs/bhav-equity-full-20261112.log`. 3,183 weekdays scanned: 3,006 files written (2,295 legacy format,
703 UDiFF, 8 cached), 176 weekday holidays, 1 day without F&O rows, **0 errors**. 36 MB in `bt-data/bhav-equity/`.

Load: `node tools/event-db.js load-prices` -> 3,006 files, 0 bad.

| Measure (verified in the DB) | Value |
|---|---|
| Sessions in `trading_day` | 3,006 (2014-09-01 .. 2026-11-11) |
| Daily closes in `price_daily` | 548,129 |
| Symbols ever seen with a stock future | 377 |
| Rows per day | min 135, max 227 |
| Rows with missing prevClose | 0 |
| Calendar gaps longer than 5 days | 1 (2014-10-01 -> 10-07, three holidays + weekend) |
| Unreviewed `SUSPECT_RAW_GAP` rows | 337 (135 of them are falls of 33 % or more = split/bonus shaped) |
| SQLite integrity_check | ok |
| DB size | 92.7 MB |
| Tests | `test/event-db.test.js` 73 pass |

Historical F&O membership now answers from the price files when no lot-file snapshot is that old
(spot checks: RELIANCE 2015-06-15 YES, YESBANK 2019-01-10 YES, YESBANK 2021-06-01 NO, PAYTM 2020-01-06 NO,
RELIANCE 2014-08-01 UNKNOWN = before coverage).

Known limits (not fixed):
- The downloader skips Saturday/Sunday, so weekend special sessions (Budget day, Muhurat) are absent: `specialSessions` = 0.
- Prices are RAW. The 337 suspects are unreviewed; a window touching one is excluded from clean results until a
  corporate-action source is loaded and each is reviewed. A real 20 %+ move is excluded too until cleared.
- Still 0 events, 0 backups. The database has one copy only (C: drive).
- Read-only check script: `data/_probe/event-db-price-check.js`.

## PHASE 1c — FIRST BACKUP (2026-11-12 12:38 IST, owner chose "E: + Google Drive")

| Copy | File | Proof |
|---|---|---|
| 1 (E: drive) | `E:/Expiry-Friday-5x-backups/event-db/events-20261112-123736.db` | VACUUM INTO snapshot, integrity ok, table counts equal to live, restore test PASSED |
| 2 (Google Drive for desktop, F:) | `F:/My Drive/Expiry-Friday-5x-backups/event-db/events-20261112-123736.db` | byte copy of copy 1, sha256 equal, restore test PASSED |

Size 90,529,792 bytes, sha256 `2a6845798f6b64c4f676b53d84dea62271b97f98235f6ae64433152820ec312b`. Both rows are in `backup_log`.
Limits: NOT encrypted (content is public market data + F&O membership, no credentials); the cloud upload itself is
done by the Google Drive app and was not verified from here; backups are manual (no schedule yet); nothing is pruned.
Second-copy helper: `data/_probe/event-db-copy-backup.js <verifiedBackupFile> <destFolder>`.

## PHASE 2a — HELD NEWS + FILINGS IMPORTED, FIRST STUDY RUN (2026-11-12, owner: "Yes, import")

New: `event-db/import-stores.js`, CLI `node tools/event-db.js import-stores [--dry-run]`, `test/event-db-import.test.js` (22 pass;
`test/event-db.test.js` still 73 pass). Local files only: no network, no AI, no Dhan. Only headline + link + times are stored, never article text.

Stores read (108 files, 25,653 lines, 0 unreadable lines):
`data/nse-filings/` (2026-10-28..11-12), `data/stock-news/` (2026-07-01..11-12, FILING + MEDIA), `news-engine/data/news/news-*.jsonl` (2 days).
NOT imported: `data/news/` (raw feed; its stock-tagged rows are 89 % already inside stock-news), `data/results-watch/`, `data/nse-official/state.json`.

Rules:
- Filing -> event only when the NSE subject (or, for press releases / updates, its text) maps to a material type; routine paperwork skipped.
- Media headline -> event only when it names 1-2 stocks, matches a keyword lane other than price_move, and is not a market round-up.
- One event per stock + type + IST day; later items of the same stock/type/day are linked as SUPPORTING evidence.
- Stock must be F&O ON THE EVENT DATE. Filing = PRIMARY_VERIFIED; media-only = SECONDARY_ONLY / LOW (derived from the evidence).
- Impact score: keyword-lane estimate for media (not a probability); NULL for filings.

| Import result | Filings | Media |
|---|---|---|
| Rows seen | 10,622 | 14,410 |
| Routine / no keyword lane | 7,692 | 8,431 |
| 3+ stocks or none | — | 2,994 |
| Not F&O on the date | 2,253 | 112 |
| Duplicates (store or already held) | 170 | 1,133 + 584 |
| Linked as supporting evidence | 122 | 458 |
| **New events** | **385** | **796** |

Total 1,181 events on 208 stocks, 1,694 source items; a second run adds 0. Largest types: RESULTS 532, MNA 101,
ANALYST_RATING 96, MGMT_CHANGE 82, ORDER_WIN 73, FUND_RAISE 69. By month: Jul 298, Aug 156, Sep 151, Oct 290, Nov 315
(12 events carry older publisher dates, 2024-04 / 2026-06).

First study (`node tools/event-db.js study`, calc `underlying-3-5-day` v1, daily closes, underlying only):

| Status | Events |
|---|---|
| OVERLAP (another event of the same stock inside the window; excluded, kept) | 741 |
| COMPLETE_5 | 278 |
| COMPLETE_3 | 8 |
| IMMATURE (sessions not yet happened) | 154 |

Clean windows 286 (69 primary, 217 media-only). All clean events together: median 3-day move +0.05 %, 5-day +0.10 %, 50 % up after 3 days;
largest single move 15.1 % (3 d) / 20.6 % (5 d). Strict one-direction (every close on one side AND each day continuing): 65 of 286 at 3 days,
19 of 278 at 5 days. Per-type samples are small (RESULTS 118, ANALYST_RATING 36, MNA 30, ORDER_WIN 27, FUND_RAISE 18, MGMT_CHANGE 15, the rest
below 10) — these are measurements of 4.5 months, NOT an edge, not a forecast, and say nothing about option P&L.

Known limits:
- Keyword classification is coarse: a customer or a look-alike name can be tagged (seen: an order headline tagged to the customer).
  Media events are LOW confidence by construction.
- Primary filings exist only from 2026-09-18 (RSS store) / 2026-10-28 (logger); before that an event rests on media alone.
- Media time is the publisher's RSS time; for archive rows the bot's capture time is unknown (noted on the source item).
- 63 % of events are OVERLAP: busy stocks have several events inside 5 sessions. They are stored but not in the clean figures.
- No Gujarati summaries (summary_gu NULL), no BSE / court / regulator sources, no live feed into the DB yet (import is manual, re-runnable).

Backup after import: `events-20261112-125336.db` on E: and Google Drive (same hash, both restore tests passed).
Read-only helpers: `data/_probe/event-db-event-sample.js`, `data/_probe/event-db-study-summary.js`.

## PHASE 2b — EVENT BOARD PAGE (2026-11-12 13:15 IST, owner: "Yes, build page")

- `event-db/board.js` + CLI `node tools/event-db.js board` -> writes `public/event-board.json` (atomic, gitignored, 852 KB, 1,181 events).
- `public/event-board.html` (static; polls only that JSON; 0 broker / AI / network calls beyond the bot's own static server).
  Tiles, if-this-then-that block, per-type table (median hidden below 10 clean events), event table with search / type / status /
  "NSE filing only" filters, closes per event, source link, `?q=SYMBOL` deep link. Headlines rendered as text (no HTML injection); only http(s) links.
- Rail entry "Event Board" under "stock" (`public/js/rail.js`, one added row).
- No server.js change and NO restart: the running bot already serves it (HTTP 200 for page and JSON, verified in the browser,
  0 console errors, filters work).
- Tests: ui-tokens, ui-qa, ui-contrast, ui-width, ui-null-zero, ui-links, ui-smoke-routes, ui-no-telegram, ui-contract-name pass;
  ui-shell still fails only on the 3 older unlinked pages (ami-export-panel, dhan-live-options, index-diagram).
- Limit: the page shows a SNAPSHOT. After a new import/study, run `node tools/event-db.js board` again (the page flags a snapshot older than 26 h).
  Nothing refreshes it automatically yet.

## PHASE 2c — DAILY REFRESH TASK (2026-11-12 13:15 IST, owner: "Yes, daily refresh")

- Worker `tools/event-db-daily.js`: prices (existing `bt-bhav-equity.js`, day after the newest held session .. today; NSE public archive,
  the only network step) -> universe snapshots -> load prices -> import stores -> study -> `public/event-board.json` -> backup.
- Backup only when the run added events or prices: verified copy + restore test in `E:\Expiry-Friday-5x-backups\event-db`; on FRIDAYS the
  same file is also copied to the Google Drive folder + restore test. Refuses below 5 GB free. Nothing is pruned (about 93 MB per backup).
- Launcher `scripts/run-event-db-daily.ps1` (monthly console log `data/logs/event-db-daily-YYYYMM.log`), installer
  `scripts/install-event-db-daily-task.ps1` (plan by default, `-Install` registers, never overwrites).
- Windows task `Claude-Event-DB-Daily`: daily 19:30 IST, current user (Interactive), StartWhenAvailable, IgnoreNew, 45 min limit.
  Verified: manual worker run OK (5 new events, backup `events-20261112-131310.db` restore-tested); a real Task Scheduler run finished
  with LastTaskResult 0 and refreshed the served snapshot (1,186 events); next run 2026-11-12 19:30.
- One JSON line per run in `data/events/daily-log.jsonl`; exit code 1 if any step failed. A lock file stops two runs overlapping.
- Limits: the PC must be awake and the user logged in; a day NSE has not published yet is simply retried next run; weekend special sessions
  are still not downloaded; `bt-data/bhav-equity-manifest.json` is rewritten by the downloader on every run (the full-history tally lives in
  `data/logs/bhav-equity-full-20261112.log`); a failed run is only visible in the log (no inbox alert yet).
- Remove (owner): `Unregister-ScheduledTask -TaskName 'Claude-Event-DB-Daily'`.
