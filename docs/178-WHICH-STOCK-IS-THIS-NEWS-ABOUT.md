# 178 — Which stock is this news about? The sibling-brand fix

Date: 2026-09-18 · Status: fixed, measured, ledger rebuilt · Live at the next restart.

docs/175 and docs/177 both ended with the same sentence: the thing that decides which company a headline belongs to is the weakest part of the news stack, and it now limits everything built on top — the panel, the enforcement tags, the fraud radar and the saved ledger. This is that fix.

## 1. What was measured

Today's matcher was re-run over the whole archive: **23,760 items, 7,481 (item, symbol) claims.**

A first pass judged each claim against the company's official name and flagged 978 (13.1%) as unsupported — but reading them showed the *test* was too strict: "SBI", "HUL", "LIC", "Sun Pharma", "Eternal" (Zomato's new name) and "Divi's Labs" are all correct claims that a strict name check rejects.

So the question was narrowed to one that can be answered without judgement: **when an alias fires, what word follows it?** A brand followed by "finance", "mutual fund", "securities" or "payments bank" is usually a *different company*.

| Claims | Pattern |
|---|---|
| 76 | `SBI` + "funds management" → SBIN |
| 62 | `airtel` + "payments bank" → BHARTIARTL |
| 35 | `SBI` + "life share" → SBIN |
| 9 | `L&T` + "technology services" → LT |
| 8 + 4 + 3 | `kotak` + "securities" / "institutional equities" → KOTAKBANK |
| 7 | `SBI` + "mutual fund" → SBIN |
| 6 | `PNB` + "housing finance" → PNB |
| 3 | `mahindra & mahindra` + "financial services" → M&M |

**236 claims across 17 patterns.** Most of those siblings are separately listed companies in their own right — SBILIFE, SBICARD, LTTS, LTF, PNBHOUSING, M&MFIN — so the parent was being credited with another listed company's news. A broking arm recommending shares is not news about the bank.

## 2. Two defects, not one

The old rule was: *if a sibling phrase appears anywhere in the text, drop the parent.*

- It **missed** the cases above, because the sibling list was short (four symbols).
- Where it did fire, it **over-suppressed**: "Reliance Industries, Jio Financial announce Q1 earnings dates" lost RELIANCE altogether, because "jio financial" was in the text.

**The new rule cuts the sibling's name out of the text and then looks for the alias in what remains.** That answers the real question: is the brand used for the parent *anywhere outside* its sibling's name?

The sibling list was also extended from 4 symbols to 13, from the measurement above: SBIN, BHARTIARTL, LT, KOTAKBANK, PNB, ICICIBANK, HDFCBANK, AXISBANK, M&M, RELIANCE, LICI, BAJFINANCE, TATAMOTORS.

One more was found while testing: "Kotak Mahindra Bank Q2 results" claimed **M&M** as well, because "Mahindra" is a whole word inside the bank's name.

## 3. The result

| | before | after |
|---|---|---|
| claims over the archive | 7,481 | 7,183 |
| wrong claims removed | — | **310** (SBIN 153, BHARTIARTL 62, M&M 38, KOTAKBANK 27, LT 17, PNB 13) |
| correct claims recovered | — | **12** (the over-suppression bug) |

Thirteen assertions were added to `test/news-attribution.test.js`, each one a real headline from the archive, including both directions: "SBI Life" alone is not SBIN, but "SBI Q1 profit rises; SBI Life also gains" still is.

## 4. The saved ledger was rebuilt

The stock-news ledger (docs/175) had been backfilled with the claims the *old* engine stored in the archive. It was deleted and rebuilt with the stock link re-read by today's matcher.

| | before | after |
|---|---|---|
| rows | 4,719 | **5,633** |
| distinct stocks with saved news | 84 | **201 of 210** |
| rows whose stock link changed | — | 2,608 |
| size | 3.95 MB | 5.16 MB |
| SBIN rows | 336 | 166 |
| BHARTIARTL | 175 | 106 |
| KOTAKBANK | 145 | 104 |
| PNB | 41 | 25 |

The jump from 84 to 201 stocks is the bigger story: most of the archive predates the alias table being filled from the instrument master, so items naming 117 F&O stocks had been filed under no stock at all.

Every rebuilt row that changed keeps `symbolsAsCaptured` — the claim made when the item arrived — beside the corrected one, and says why in `attributionNote`. Nothing is quietly rewritten.

## 5. What is still not fixed

- `Vedanta Power` and a handful of other borderline arms were left alone rather than guessed at.
- The matcher still reads only the headline plus the article's own summary. A stock named only in the body is not found, and that is not an error.
- Attribution correctness itself is still judged by rules, not by a human-labelled sample. The honest next step is a small labelled set — the same instrument the news agent (docs/176) already has a button for.

## 6. Tests

| Suite | Result |
|---|---|
| `news-attribution` | 27 ✓ (14 before, 13 added) |
| `stock-news-store` | 29 ✓ |
| `news-dedup-silence` / `news-silence-hours` | ✓ |
| `news-finder` / `enforcement-news` / `fraud-radar` | 30 ✓ / 36 ✓ / 40 ✓ |
| `repo-integrity` / `catch-triage` / `ui-shell` | 7 ✓ / 0 failing / 89 ✓ |
