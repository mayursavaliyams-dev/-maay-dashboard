# 175 — Saving every stock's news: the stock-news ledger

Date: 2026-09-18 · Status: built, tested, backfilled; **the live save starts at the next server restart** · Mode: paper, information only.

## 1. What was being lost

| What | Before | Consequence |
|---|---|---|
| NSE filings | **Never written to disk.** The filings RSS is a day feed held in one object in memory | A restart emptied it, and the feed rolls forward. Measured 2026-09-17: 145 attributed F&O filings in memory, 0 on disk. Yesterday's filing was unrecoverable |
| Which stock an item was filed under | Recomputed on every page load | No history, and no way to check a past attribution |
| Source check (does the link belong to the named source) | Recomputed | Same |
| Enforcement reading (order vs allegation) | Shown, then forgotten | No question about a past case could be answered |
| Media items themselves | `data/news/*.jsonl` since 2026-07-01 | Kept, but with no stock link and no reading |

## 2. What is saved now

`stock-news-store.js` → `data/stock-news/<IST day>.jsonl`, append-only, one row per item.

A row is written when the item **names at least one F&O stock**, or when it is a **government / regulator action** (those matter market-wide even when the company is not an F&O name).

Each row keeps:

- `id`, `title`, `url`, `source`, `sourceName`, `category`
- `kind` (MEDIA / FILING), `tier` (B / A1)
- `publishedAt` (the source's own time), `capturedAt` (ours), `lagMin`, `writtenAt`
- `symbols`, `sectors`, `duplicateOf`
- `verification`: level, the link's host, whether it matched the named source, and why not
- `enforcement`: status, stage, kind, authorities, the amount named, whether it is against people rather than the company, and the phrases that decided it

Nothing is recomputed on read. A row is what was believed at that moment, which is the point of a ledger. A later correction is a **new row**, never an overwrite — the same rule as the moments ledger.

### Failure behaviour

- A failed write is reported with its reason, counted in `writeErrors`, and the ids are **forgotten again** so the next tick retries. A failed write never counts as a write.
- A torn line is counted (`badLines`) and the good rows still read.
- A day with no file is reported as **missing** — an empty history says "nothing was saved then", never "no news".

## 3. Backfill of the days we already had

`node tools/backfill-stock-news.js [--write]`

| Measure | Value |
|---|---|
| Archive days read (`data/news`) | 65 (2026-07-01 → 2026-09-18) |
| Items read | 23,753 |
| Named an F&O stock or were a government action | **4,719** |
| Written | 4,719 |
| Ledger size | 3.95 MB, 65 day files |
| Distinct stocks with saved news | 84 of 210 |
| Enforcement rows | 35 |

Examples: RELIANCE 499 rows, AXISBANK 123 (3 enforcement), PAYTM 81 (2 enforcement, including the SEBI show-cause notice of 2026-08-13), NTPC 79.

### A dating error found and fixed during the backfill

The first run produced 81 day files starting at **2024-04-23**, which is impossible for a 65-day archive.

- **Cause:** the older archive files carry no `capturedAt` at all (measured: 344 of 344 items on 2026-07-01). The tool fell back to the published time, so an item we saw in July was filed under its own headline date, and seven rows landed in April 2024.
- **Fix:** a backfilled row is dated by the **archive file**, which is named for the IST day our collector wrote it — that is the day we saw it. Rows dated this way carry `firstSeenIsArchive: true` and the page marks them with a `*`.
- The mis-dated output was deleted and rewritten. The ledger now runs 2026-07-01 → 2026-09-18, exactly the archive's range.

**What the backfill cannot do:** NSE filings from before the store existed. They were never saved anywhere and the exchange's feed is a day feed. The tool says so and never invents one.

## 4. Where it is used

- **Boot:** yesterday's and today's rows are read back, so a restart no longer empties the news panel and a filing does not vanish with the feed.
- **Every news refresh (5 min) and every panel rebuild:** new items are saved before they are shown. Ids already on today's file are skipped, so repeated calls are safe.
- **`GET /api/stock-news/status`** — days held, first and last day, size, counts, write errors.
- **`GET /api/stock-news/history?s=SYMBOL&days=N`** — one stock's saved news, newest first, with the days that have no file named.
- **Stock detail on `/option-chains.html`** — a "Saved history" section (60 days) with the official/media badge, the link check, the ⚖ enforcement badge, the published time and the day it was saved.

`data/stock-news/` is git-ignored, like `data/news/`.

## 5. Tests

| Suite | Result |
|---|---|
| `stock-news-store` (new) | 29 ✓ |
| `enforcement-news` | 36 ✓ |
| `option-chain-timing-news` | 40 ✓ |
| `stock-option-table` | 27 ✓ |
| `nse-filings-rss` | 28 ✓ |
| `ui-shell` | 89 ✓ |
| `repo-integrity` | 7 ✓ |
| `catch-triage` | 0 failing |

Browser check on real data (Gujarati, read-only mock): POWERGRID's detail shows 69 saved items across 60 days, each with its source, badge and day.

## 6. Known limits

- **Only 84 of 210 stocks have any saved news.** The stock link comes from the news engine's company-name matcher, which docs/160 records as having known false claims. The ledger faithfully records whatever the matcher claimed, including its mistakes — which is what makes them checkable later.
- The same headline can appear on two days with different ids (the news engine keeps duplicates and marks `duplicateOf`). The row shows the day it was saved.
- Filings are saved only from the moment the store goes live.
- Growth: about 60 KB per day at the current rate, so roughly 22 MB a year.
