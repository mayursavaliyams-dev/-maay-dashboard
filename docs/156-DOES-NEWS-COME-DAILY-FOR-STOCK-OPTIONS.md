# 156 — Does news come daily for the stock options? Measured, and two gaps closed

2026-09-15, afternoon. The owner asked: *once the stock options are in, news
will come every day for them, right? Check once.* Answered from the 62-day news
archive and today's live scan, then two defects fixed. Suite **165/166**
(`capture-coverage` remains, operator action). Nothing committed; the bot was
not restarted, so the fixes are in code and not yet in the running process.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed live. Never merged.

---

## 1. Yes — every day, in the archive [MEASURED]

`data/news/*.jsonl`, 62 days, 22,717 items, every item already carrying a
`stocks[]` attribution. Per day, items attributed to an F&O stock and lane-class
events (M&A, order, regulatory, capital, results) among them:

| per day | min | p25 | median | p75 | max |
|---|---|---|---|---|---|
| news items | 39 | 235 | 379 | 457 | 685 |
| items attributed to an F&O stock | 7 | 41 | 78 | 98 | 129 |
| distinct F&O stocks named | 5 | 20 | 32 | 39 | 44 |
| lane-class events on F&O stocks | 1 | 13 | 21 | 33 | 67 |
| distinct F&O stocks with an event | 1 | 10 | 13 | 16 | 22 |

**Days with zero F&O-attributed news: 0 of 62. Days with zero F&O events: 0 of
62.** Today (2026-09-15, to 16:20): 367 items, 94 on F&O stocks, 38 stocks, 29
events on 15 stocks.

So the media path alone delivers news for F&O stocks every trading day. That
was the question, and the answer is yes.

## 2. But 164 of the 210 stocks could never receive it [MEASURED]

Attribution is a hand-written alias table in `news-engine.js`. It covered
**46 of the 210 F&O symbols**. The other 164 — ABB, BEL, BHEL, Apollo Hospitals,
Aurobindo, Biocon, Bank of India, GAIL, NMDC, Siemens, UPL and 153 more — had no
alias, so a headline about them attributed nothing, however loud. Every count in
§1 came from the 46.

### Fixed: aliases from the instrument masters, by whole name

`market-data/india_stock_master.json` and `data/stock-universe.json` supply a
normalised company name for every F&O symbol. Rules, all tested:

- a name of two or more words becomes the alias ("apollo hospitals enterprise");
- a one-word name only if it is a distinctive brand of five or more letters and
  not a generic word — "biocon" yes; "bank", "container", "eternal" no;
- a curated acronym list for what headlines actually print: ABB, GAIL, NMDC,
  NHPC, NBCC, SRF, UPL, BHEL, BEL, HAL, SAIL, IRFC, PFC, IOC, ONGC, NTPC and
  similar. "OIL", "REC" and "BSE" are English words or ambiguous and stay out;
- derived aliases match **whole words only** — "abb" is not inside "abbott",
  "upl" is not inside "centuple";
- **longest match wins** — a longer listed name that contains the alias
  ("nmdc steel", "city union bank", "siemens energy", "state bank of india")
  suppresses the shorter alias when it is present in the text;
- curated rows for LIC, Bank of India, Concor, Oil India and REC, where the
  legal name is not what a headline says.

Generated rows are marked `'generated'`, curated ones `'curated-2026-09-15'`.

| | before | after |
|---|---|---|
| F&O symbols with an alias | 46 | **207** of 210 |
| last 7 days, items attributed to an F&O stock | 492 | **642** |
| last 7 days, distinct F&O stocks named | 45 | **117** |

The three still uncovered: BSE (the word is the exchange), ETERNAL (the curated
ZOMATO row already carries "eternal"), LTM (no distinctive name found).

The false positives the rules refuse, each asserted in
`test/news-attribution.test.js`: *Reserve Bank of India* → nothing; *State Bank
of India* → SBIN only; *City Union Bank* → not UNIONBANK; *Abbott India* → not
ABB; *NMDC Steel* → not NMDC; *Siemens Energy* → not SIEMENS.

## 3. And the lane threshold was hiding all of it from the moment detector [MEASURED]

The lanes alert at 8/10. Today's 29 F&O events scored p50 5.5, p90 6.0, max
**6.5** — so **0 of 29** cleared the bar (3 at 6, 28 at 4). The live scan at
16:22 showed 11 candidates, all index/macro, **0 stock symbols**.

The stock-moment detector was being handed those threshold-cleared candidates as
its catalysts. With that wiring, a stock whose price, volume and options all
moved would have read **UNEXPLAINED** while three headlines about it sat in the
archive.

### Fixed: moments read the pre-threshold events

`_foScan` now also runs the scan at `minScore: 0` and keeps every event with an
eligible F&O symbol as `_foLastEvents`. The moment detector receives that list;
the 8/10 alert bar is unchanged and still applies to the lanes. The count is on
`/api/fo-monitor/sources` under `lastScan.events`, by tier.

## 4. What this does not say

- It does not say the news is *useful*. Attribution is not causation; the
  moments ledger will measure how often a filing or headline precedes a move.
- The 62-day counts are from the 46-symbol table. The 207-symbol table has
  been measured on seven days only.
- Filings and regulator feeds are separate paths with their own daily counts
  (NSE 20 latest filings per fetch; SEBI 0 attributable today). Media is the
  path that answers "daily"; filings answer "authoritative".

## 5. Operator

Restart the bot for §2 and §3 to take effect; the rest of docs/155 §5 stands.
