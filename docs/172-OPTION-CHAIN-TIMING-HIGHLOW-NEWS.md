# 172 — Option chains: read timing, call/put high-low, and stock news with a source check

Date: 2026-09-17 · Status: built and tested, **not live until the server is restarted** (restart requires operator approval) · Mode: paper, information only.

## 1. What was asked

On `/option-chains.html` (210 F&O stocks):

1. For each stock, show **when** the chain was read, how often it updates, and **what changed** since the previous read.
2. Show day **High/Low** for the **call side and put side**.
3. When a stock is opened, show its **news**, placed next to its moves.
4. Add a **News panel** that keeps updating (also when the market is closed), shows the **time** of every item, and shows whether the **source is verified**.

## 2. What was built

| Piece | File | What it does |
|---|---|---|
| Day series | `stock-options.js` (`daySeries`, `_track`, `seriesOf`) | Every read of every stock today (restored reads too): time, spot, ATM, ATM CE/PE, IV, OI. Per strike and side: high/highAt, low/lowAt, first, last, read count. |
| Timing + change | `stock-option-table.js` (`timingOf`, `sincePrevOf`, `hlOf`, `biggestMove`) | Last read, previous read, gap, reads today, next read due (**only while the market is open**), CE/PE % change since the previous read (same ATM only), and the biggest ATM premium change between two consecutive reads. |
| News normaliser | `stock-news.js` (new, pure) | Media items → `MEDIA` (tier B); NSE filings → `OFFICIAL` (tier A1). Link check, published/first-seen times, BEFORE/AFTER a move. |
| Routes | `server.js` | `/api/stock-options/table` now carries timing, H/L and 24 h news counts. `/api/stock-options/chain` carries reads, per-strike H/L, biggest move and the stock's 48 h news with its moves. New `/api/stock-options/news-feed`. |
| Page | `public/option-chains.html` | New columns (Call H/L, Put H/L, change since last read, news, read at/next). News panel beside the table. Chain detail shows timing, all reads, per-strike H/L and stock news. English and Gujarati. |
| Tests | `test/option-chain-timing-news.test.js` | 40 assertions. |

## 3. Rules the feature follows

### High/Low

- These are the high and low **at our reads** (about every 14 minutes). They are **not** the exchange's traded high/low, which the option chain does not send. Every H/L cell and header says so.
- A premium of 0 is never a low.
- **A side with no volume today does not count.** The broker still sends the last traded price for an untraded contract, and that price can be days old.
  - Found in the browser check on real data: POWERGRID CE 230 showed "34.8 @ 09:25" with 0 contracts traded.
  - Unknown volume counts as not traded.
- After a restart, the series and H/L are rebuilt from the day's archive. Verified on 2026-09-17:
  - 5,572 lines restored.
  - POWERGRID ATM 265: CE high 3.8 @10:14, low 2.7 @14:35; PE high 4.1 @14:35, low 3.05 @10:14.

### Timing

- Cadence comes from the server: 15 stocks per 60 s tick, so all 210 take ≈14 minutes, and only during market hours.
- "Next read due" = last read + one round, **only when the market is open**. When it is closed, the page says "after the open" instead of inventing a time.
- "Change since last read" is shown only when both reads have the same ATM strike. Otherwise the cell shows ↻ and the reason.

### News verification

- **OFFICIAL**: the company's own filing on the NSE corporate-announcements RSS. The link must be on `nseindia.com`, including subdomains such as `nsearchives.nseindia.com`.
- **MEDIA**: a news outlet's report, labelled "not an official filing". The link host must belong to the named outlet:
  - ET: `economictimes.indiatimes.com`
  - Mint: `livemint.com`
  - Business Standard: `business-standard.com`
  - Moneycontrol: `moneycontrol.com`
- A look-alike host such as `livemint.com.evil.example` **fails** the check.
- No link, or an unknown source, gives `null` (not checked). It is never shown as passed.
- Each feed's own health is shown in the panel header, taken from the news engine's silence rows (OK / QUIET_HOURS / SILENT) and the NSE feed's last successful read.
- Times:
  - `publishedAt` is the time the source gives.
  - `capturedAt` is when our collector first saw the item. The lag is shown.
  - NSE filings have no per-row first-seen record; the item says so and no time is invented.

### BEFORE / AFTER a move

- **Moves:**
  - the moments ledger's MOMENT/WATCH transitions (today and yesterday);
  - the day's biggest ATM premium change.
- **Labels:**
  - BEFORE = the item was published within 24 h before the stock's next move.
  - AFTER = the item was published after a move.
  - Further than 24 h from any move: no label.
- **This is a time fact, not a cause.** Docs/160 measured 187 moves of ≥5%. For 61 of them the only news was a report written after the move. Only 3 had a genuine earlier cause. The page states this rule next to the news.

### Market closed

- The news engine refreshes every 5 minutes, 24/7.
- The news-feed route reads the NSE filings day-feed when its last read is older than 15 minutes. The read is single-flight, and the feed's own minimum gap still applies.
- The panel refreshes itself every 2 minutes, independent of the table refresh setting.
- The route **never** triggers the F&O scan. A test asserts this, so no IV quote can be written from the news panel, and the 08:36 BEFORE-quote readback stays clean.

## 4. Evidence

| Claim | Grade | Source |
|---|---|---|
| 941 media items on 09-16/17 normalised to 862; 0 link mismatches (livemint 88, bs-markets 136, et-markets 185, et-economy 62, moneycontrol 15 on 09-17) | Measured | `data/news/*.jsonl` |
| Capture lag median 21 min, p90 489 min | Measured | same |
| NSE RSS live read: 1,191 rows, 145 F&O rows, 128 attachments on `nsearchives.nseindia.com`, 17 with no link, 0 mismatches | Measured | one live RSS read, mock server |
| Page on real data (Gujarati, 1600×900): 210 rows, 150 news items, page does not scroll (scrollY 0), no script errors | Measured | headless Chrome against a read-only mock on port 3999 |
| POWERGRID: last read 15:17, previous 15:03, 27 reads, biggest change PE 265 +20% (3.25→3.9, 13:25→13:39) | Measured | archive restore |
| A news item beside a move caused it | **Not claimed** | docs/160 |

Two 404s and an "index feed unreachable" banner in the mock screenshots came from `rail.js` calling APIs the mock does not serve. They do not happen on the real server.

## 5. Tests run

| Suite | Assertions |
|---|---|
| `option-chain-timing-news` (new) | 40 ✓ |
| `stock-option-table` | 27 ✓ |
| `option-flow` | 16 ✓ |
| `ui-shell` | 89 ✓ |
| `catch-triage` | 0 failing |
| `repo-integrity` | 7 ✓ (new files staged, not committed) |
| `iv-quote-pair` | 52 ✓ |
| `fo-watch` | 88 ✓ |
| `news-silence-hours` | 9 ✓ |

The full suite was not run.

## 6. Known limits

- H/L resolution is the sweep round (≈14 min). A spike between reads is not seen.
- Stock attribution for media is by company-name match. Docs/160 measured false claims and corrected the known ones; others may remain.
- NSE filings come from the day-feed only. A filing from an earlier day is not in the panel unless it is still in that feed.
- The biggest-move calculation uses ATM premiums only.

## 7. To go live

A server restart is required, and only with explicit operator approval. After the restart:

1. Open `/option-chains.html` and check the new columns.
2. Check that the News panel header shows each feed's status.
3. Open POWERGRID and check the timing block and per-strike H/L.
