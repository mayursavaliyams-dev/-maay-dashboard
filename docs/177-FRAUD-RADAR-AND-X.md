# 177 — The fraud radar, and "X" on the high/low map

Date: 2026-09-18 · Status: built, tested, measured on the archive · Live at the next restart · Mode: paper, information only.

Two things were asked for:

1. An agent that finds fraud, government action and cases — **including things a company is hiding**, so puts could be bought for a large multiple.
2. "X" on the high/low feature: how many times a premium multiplied today.

## 1. The boundary, stated first

**A fraud that has not been disclosed cannot be found here, and no feature will be added that tries.**

Anything an internal team, a manager or a CEO is still hiding is unpublished price-sensitive information. Obtaining it and trading on it is insider trading under the SEBI (Prohibition of Insider Trading) Regulations, 2015 — for the person who passes it and for the person who trades on it. That is not a limitation of this software; it is the line it will not cross.

**What is possible, and is now built:** catching the moment it becomes public — which in India is often early, because SEBI LODR Regulation 30 forces a listed company to tell the exchange about a fraud by an employee or promoter, a default, a search by a tax or enforcement agency, an auditor resigning, a forensic audit, or an order against it. That filing usually lands before the story is written.

## 2. What the radar reads

`fraud-radar.js` (pure) classifies each news item and filing into one of:

| Class | Why it matters |
|---|---|
| FRAUD_DISCLOSED | Regulation 30 forces disclosure of a fraud by an employee, promoter or key person |
| FORENSIC_AUDIT | ordered when the ordinary audit is not trusted |
| AUDITOR_EXIT | an auditor leaving mid-term is the most-watched governance signal |
| SEARCH_SEIZURE | a search by a tax or enforcement agency, disclosable under Reg 30 |
| KEY_PERSON_EXIT | a sudden CEO/CFO/director exit — **on its own, not an accusation of anything** |
| DEFAULT | a default on debt: a fact about cash, not an opinion |
| INSOLVENCY | NCLT admission changes who controls the company |
| REGULATOR_ACTION | SEBI, RBI, ED, CBI, SFIO, tax, GST, CCI, IRDAI |
| RATING_GOVERNANCE | a rating cut that names governance or liquidity |
| WHISTLEBLOWER | one person's allegation; nothing is established by it |
| SHORT_SELLER | the reporter profits if the price falls — a stated interest |
| DELAYED_RESULTS | accounts that cannot be filed on time |
| SURVEILLANCE | the exchange itself put the stock under ASM/GSM |

**Severity is about how sure the fact is, never about how big a move might be:**
- **HIGH** — the company filed it itself, or an authority decided it.
- **MEDIUM** — official, or decided, but not both.
- **LOW** — a media report only.
- **CLOSED** — the matter was dropped or set aside.

## 3. Measured on 65 days of archive

19,361 items → **48 red flags**: REGULATOR_ACTION 29, INSOLVENCY 6, KEY_PERSON_EXIT 6, FRAUD_DISCLOSED 5, SHORT_SELLER 2. By severity: MEDIUM 5, LOW 41, CLOSED 2.

Only 9 named an F&O stock — the limit is the news engine's company-name matcher (docs/160), not the radar.

### Three false positives found and fixed while measuring

| Wrong flag | Fix |
|---|---|
| "ASM Technologies share price hits record high" → SURVEILLANCE | the bare abbreviation no longer counts; the framework must be named ("under ASM framework", "additional surveillance measure") |
| "ITC fraud worth Rs 74,782 crore detected in FY26" → FRAUD at ITC | **input tax credit** under GST is excluded by name; it is not the company called ITC |
| "Sebi drops fraud, disclosure charges in Max-Axis case" → FRAUD_DISCLOSED | a closure carries every fraud word and means the opposite: it is now marked **CLOSED**, dropped to the lowest severity, and never alerted |

Two rules were also too narrow and were widened after the tests caught them: "delays submission of financial results" (only "delay" matched) and "payment default on NCDs" (only "default in payment" matched).

## 4. The ledger — why this is not just another alert

Every flag is written to `data/fraud-signals/<IST day>.jsonl` **with the stock's price at the moment it was seen** (spot, ATM strike, call and put premium). A stock that had not been swept records `null` and says why — no price is invented.

Each row carries `resolution: null` and the note *"filled later by a resolve pass: what the share and the option premium did afterwards. Until then this row is a question, not an answer."*

That is deliberate. **This repository has already measured that news does not predict moves** — docs/160: of 187 moves of 5% or more, only 3 had a genuine earlier news cause; docs/164: direction from an event class is unsupported. So the radar makes no claim about what a red flag is worth. It records the flag and the price so the question can be answered with data in a few months instead of assumed today.

- `GET /api/fraud-radar/live?hours=48` — the flags now, with their limits stated in the response.
- `GET /api/fraud-radar/history?s=SYMBOL` · `GET /api/fraud-radar/status`
- A **HIGH** flag raises one inbox alert per flag per day. A media allegation never does.
- News panel filter: **🚩 Fraud / governance red flags**, with the severity badge and the reason on hover.

## 5. "X" — how many times a premium multiplied

Added to the high/low map:
- **per strike and side**: today's high ÷ low, shown beside the high when it is 1.5X or more;
- **per stock**: the biggest X anywhere in its chain (new table column);
- **in the chain detail**: the day's biggest X with the two prices and times;
- plus X from the contract's **first traded price** of the day.

Each X says whether the **low came before the high**. When it did not, nobody could have bought at that low and sold at that high — it is arithmetic about the day, not a trade that existed.

### What actually happened on 2026-09-17 (7,805 strike-sides)

| | reached it | of which the low came first |
|---|---|---|
| 2X or more | 955 (12.2%) | **286 (3.7%)** |
| 3X or more | 184 (2.4%) | 81 (1.0%) |
| 5X or more | 35 (0.45%) | 17 (0.22%) |
| 10X or more | 7 (0.09%) | **3 (0.04%)** |

- ATM strikes only: 10.3% reached 2X, 0.48% reached 5X.
- From a contract's **first price of the day**, only 3.2% ever reached 2X and 0.2% reached 5X.
- Median strike-side: **1.41X** high-to-low, **1.05X** from its first price.
- The biggest was SAIL 195 CE at 40X — from **2 paise to 80 paise**. The next, HDFCLIFE 465 PE at 23X, had its high *before* its low, so it could not have been caught.

**Read that table before planning to make money in X.** Three sides in the whole day did a catchable 10X, and they were 2–20 paise options where a fill at the low is not a given. The measurement is also an understatement of the true high (docs/173: a 14-minute read shows a high a median 1.8% below the real one), and it ignores brokerage, STT and the buy–sell gap.

## 6. Tests

| Suite | Result |
|---|---|
| `fraud-radar` (new) | 40 ✓ |
| `option-chain-timing-news` (X added) | 44 ✓ |
| `stock-option-table` | 27 ✓ |
| `news-finder` / `enforcement-news` / `stock-news-store` | 30 ✓ / 36 ✓ / 29 ✓ |
| `ui-shell` / `catch-triage` / `repo-integrity` | 89 ✓ / 0 failing / 7 ✓ |

Browser check on real data: the table shows POWERGRID's best X as "2X ✗ PE 250" (the ✗ meaning the high came first), and the 🚩 filter lists the SEBI items with their severity.

A real UI defect was found by that check: the filter options for 🚩 and for the agent's "company events only" existed in the label dictionary but had never been added to the `<select>` markup, so choosing them did nothing. Fixed.

## 7. What is still missing

- Filings are the fastest channel and we only started saving them yesterday (docs/175). The radar will get much stronger as that ledger fills.
- The stock-name matcher decides which company a headline belongs to, and it has known false claims. That is now the single biggest limit on this feature.
- Nothing measures yet what a red flag is worth. The ledger is the instrument; the answer needs months, not opinions.
