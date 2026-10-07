# 173 — Audit: how the option-chain call/put High/Low is measured

Date: 2026-09-17 (evening) · Data day: 2026-09-17, the only day in `data/stock-options/` · Tool: `node tools/audit-stock-option-hl.js [day] [--out file]` (read-only, about 4 s).

This audit answers the operator's question: **how many measurements are behind each High/Low, how far apart they are, and how good the result is.** It also records two defects found and fixed during the same session.

## 1. How the High/Low is produced (docs/172)

1. The sweep reads 15 F&O stocks per 60-second tick, during market hours only. It gets the nearest-expiry option chain from Upstox and writes one archive line per stock read.
2. For every strike and side (CE, PE), each read updates high, highAt, low, lowAt and a read count.
3. A price is used only when LTP > 0 **and** the contract has traded today (cumulative volume > 0).
4. After a restart, the same values are rebuilt from the day's archive.

## 2. Findings

### A. The reads (Measured, 2026-09-17)

| Measure | Value |
|---|---|
| Archive lines / unreadable / failed chains | 5,572 / 0 / 0 |
| Stocks | 210 |
| Reads per stock | min 24 · median 27 · p90 29 · max 30 |
| Minutes between reads of the same stock | p10 13.99 · **median 14.00** · p90 14.17 · min 1.11 · max 27.47 |
| First read of the day | 09:15 IST; per stock, median 7.6 min after the open (max 13.6) |
| Last read of the day | 15:29 IST; per stock, median 7.7 min before the close (max 13.7) |
| Pace | 14.94 reads per active minute (target 15), 373 active minutes |
| Gaps over 20 min | 120 |
| Gaps under 10 min | 142 |

**Cause of the irregular gaps (Verified).** The server restarted four times: around 10:36, 10:38, 10:41 and 13:42 IST. The restore log shows today's archive holding 1,192, 1,207, 1,252 and 3,967 lines at those restarts, and those lines carry exactly those times. The only minutes with no reads at all are 10:36→10:38 and 13:41→13:43.

Each restart starts the sweep again from the first symbol:
- Stocks early in the list were re-read within 2–7 minutes (for example 360ONE and ABB at 10:12:50 → 10:15:38).
- Stocks late in the list waited up to 27.5 minutes.

On a day without restarts, the gap is 14 minutes (p10–p90: 13.99–14.17).

### B. Which prices feed the High/Low (Measured)

| Strike-side readings (5,572 records × median 28 strikes × 2 sides) | Count | Share |
|---|---|---|
| Used (price > 0 and traded today) | 187,698 | 58.6% |
| **Excluded: price present but 0 traded today** | 93,011 | 29.0% |
| No price (0 or missing) | 39,805 | 12.4% |
| Volume unknown | 0 | 0% |

The excluded 29% is the fix made during the browser check.
- Found: POWERGRID CE 230 showed "34.8 @ 09:25" with 0 contracts traded. That was an old last price.
- Before the fix, nearly a third of all strike-side readings could have fed a stale price into a High/Low.

### C. The result (Measured)

| Measure | Value |
|---|---|
| Strike-sides with a High/Low | 7,855 |
| Reads behind each | min 1 · p10 17 · **median 25** · p90 28 · max 30 |
| Built from a single read | 50 (0.6%) |
| High equals Low (no change seen) | 725 (9.2%) |
| ATM strike-sides | 417; reads median 26 (min 6) |
| ATM **high at the first read** of the day | 83 of 417 (20%) |
| ATM low at the first read | 51 (12%) |
| ATM high at the last read | 12 |
| ATM low at the last read | 35 |
| ATM high by IST hour | 09: 160 · 10: 54 · 11: 53 · 12: 54 · 13: 43 · 14: 32 · 15: 21 |
| ATM low by IST hour | 09: 81 · 10: 36 · 11: 61 · 12: 71 · 13: 43 · 14: 60 · 15: 65 |
| ATM (high − low) ÷ low | p10 28% · **median 49%** · p90 100% · max 461% |
| Distinct ATM strikes per stock in the day | median 2 · p90 3 · max 6 |

What this means:
- The ATM premium often peaks in the first hour (160 of 417 highs). Many highs sit on the very first read, which for a given stock can be up to 13.6 minutes after 09:15. **The true opening high is often before our first read and is not captured.**
- The table shows the High/Low of the **current** ATM strike. The ATM moved for most stocks (median 2 strikes), so the High/Low shown can include readings from when that strike was not ATM. It is the same contract, so the numbers are consistent.

### D. Parity (Verified)

The High/Low was recomputed straight from the raw archive lines, independently of `StockOptionsStore._track`, and compared value by value and time by time.

- **12,070 strike-sides compared: 12,070 agree, 0 disagree.**
- High, low, highAt, lowAt and read count all match.
- Restore of 5,572 lines took 268 ms.

### E. What a 14-minute read misses (Estimated — proxy)

**Method.**
- Data: 44 days of 1-minute option candles for NIFTY, BANKNIFTY and SENSEX (`data/opt-candles` plus the warehouse mirror). Only near-full sessions (≥ 300 bars) were used.
- Truth: the 1-minute bar high and low.
- Simulation: a read every N minutes at every possible starting minute, taking the price at each read.
- **This is not stock-option data.** There is no stock-option truth on disk.

| Read every | Samples | Shown high below true (median / p90) | Shown low above true (median / p90) | High time off (median / p90) | Exact high | Exact low |
|---|---|---|---|---|---|---|
| 1 min | 6,957 | 0% / 0% | 0% / 0% | 0 / 0 min | 92.3% | 92.8% |
| 5 min | 34,785 | 0.06% / 7.3% | 0% / 5.9% | 2 / 36 min | 49.4% | 53.4% |
| **14 min (current)** | 97,398 | **1.8% / 12.7%** | **1.2% / 10.8%** | **7 / 106 min** | **35.2%** | **39.6%** |

Notes:
- Even 1-minute sampling is exact only about 92% of the time, because the true high can occur between the bar's ticks.
- The time error has a long tail (p90 about 100 minutes). When the true peak falls between reads, the highest reading can come from a different, smaller peak hours away.

This estimate is now part of the High/Low note shown on the page (`HL_NOTE` in `stock-option-table.js`).

## 3. Grades

| Claim | Grade |
|---|---|
| Read counts, gaps, first/last times, used/excluded share, result distributions | Measured |
| Gaps caused by four restarts at 10:36 / 10:38 / 10:41 / 13:42 | Verified (log line counts matched to archive times) |
| Tracker equals an independent recomputation (12,070 / 12,070) | Verified |
| A 14-minute read misses the high by a median 1.8% (p90 12.7%) | Estimated (index-option proxy) |
| The same size of miss applies to stock options | Unknown — stock options trade more thinly, which could make the miss smaller (fewer ticks) or larger (jumpier prints) |
| One day of data is representative | Unknown — only 2026-09-17 exists |

## 4. Defect found in the same session: filing-to-stock matching

While checking the news panel live, NSE filings for other hotel companies were attributed to INDHOTEL.

**Cause.** `nse-filings-rss.js` matched a company name that *contained* an F&O name of 6 or more characters. INDHOTEL's official name, "THE INDIAN HOTELS CO. LTD", normalises to the single word "HOTELS", so it matched every other company with "Hotels" in its name.

**Measured on the live feed** (2026-09-17 20:55 IST, 879 companies): containment made 24 attributions and **all 24 were wrong**:
- Leela Palaces, Lemon Tree, Juniper, Chalet and Apeejay Surrendra Park Hotels → INDHOTEL
- Reliance Home Finance and six Reliance MF schemes → RELIANCE
- Bajaj Auto Credit → BAJAJ-AUTO
- Mahindra & Mahindra Financial Services → M&M
- six Angel One / Bajaj Finserv mutual-fund ETFs → ANGELONE / BAJAJFINSV

It made 0 correct attributions.

**Fix.** Containment matching was removed; unmatched names go into `EXTRA_ALIASES`, one measured miss at a time.
- The self-match check (each of the 210 F&O stocks against its own official name) went from 209 to **210 of 210**.
- Containment attributions on the live feed went from 24 to 0.
- New tests cover the hotels, the subsidiaries, the MF schemes and the parent companies.

The same matcher feeds the F&O monitor's filings lane, so that lane is corrected too. **The fix is live only after the next server restart.**

## 5. Options (not implemented — a broker-call decision)

The High/Low resolution is set by the sweep pace. Reading only the ATM ±2 strikes of the most active stocks more often would cut the miss (5-minute reads: median 0.06%, exact high about 49%) at the cost of more broker calls.

This audit does not recommend a change until the miss is measured on stock options themselves. That needs a stock-option tick or 1-minute source, which the repository does not have.

## 6. Tests

| Suite | Result |
|---|---|
| `option-chain-timing-news` | 40 ✓ |
| `stock-option-table` | 27 ✓ |
| `nse-filings-rss` | 28 ✓ (5 new assertions) |
| `repo-integrity` | 7 ✓ |
| `catch-triage` | 0 failing |
| `ui-shell` | 89 ✓ |
| `fo-watch` | 88 ✓ |
| `fo-lanes` | 70 ✓ |
| `fo-agents` | 85 ✓ |

New files are staged, not committed.
