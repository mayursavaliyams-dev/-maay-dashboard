# 174 — Government action and fraud allegations in the news panel, and what one lot costs

Date: 2026-09-18 · Status: built and tested; **live only after the next server restart** · Mode: paper, information only.

Two things were asked for on `/option-chains.html`:

1. Show **government / regulator action and fraud allegations** separately, per stock, saying whether it is an allegation or a decision, and who said it.
2. Show, per stock, the **option quantity (lot size) and what buying it costs in rupees**.

## Part 1 — Enforcement and fraud news

### The module

`enforcement-news.js` (pure). It does not invent a new vocabulary: the enforcement **stage** is read by `fo-rules.js`, whose phrase list was already checked against 64 days of the news archive and the live primary feeds. This module adds only:

- **who** is acting — SEBI, RBI, ED, CBI, SFIO, Income Tax, GST/DGGI, Customs/DRI, CCI, NCLT/NCLAT, SAT, a court, MCA/RoC, police, the exchange, IRDAI, CAG;
- **what kind** — fraud, tax, default/insolvency, disclosure lapse, auditor/accounts, or other legal.

### How a claim is worded

| Stage in the headline | Shown as | Wording |
|---|---|---|
| allegation, complaint, accuses | **CLAIMED** | "someone has alleged this; nothing is decided" |
| probe, investigation, raid, summons | **CLAIMED** | "an investigation is going on; nothing is decided" |
| show-cause notice | **CLAIMED** | "the authority has asked the company to explain; nothing is decided" |
| interim order, ex-parte, restrains | **ORDERED** | "an interim order is in force; the final decision is still to come" |
| final order, penalty, fined, debars | **ORDERED** | "the authority has passed an order" |
| drops, withdraws, quashes, sets aside | **CLOSED** | "the matter was dropped, set aside or closed" |
| moves SAT / SC, files appeal | **APPEAL** | "the matter has been taken to an appeal" |

Also carried: the amount named in the headline, and whether the action is against **people named** or **a private company** rather than the listed entity (`affectsCode`, so each page says it in its own language).

It never says what a share price will do. docs/164 measured that direction from an event class is unsupported (59.4% against a 53.1% null on 32 rows).

### Measured while narrowing the rules

Archive: `data/news`, 65 days, 19,355 items.

| Version | Items tagged | Verdict |
|---|---|---|
| Title **plus the article body**, no stage requirement | 154 (0.80%) | Mostly wrong |
| Title only, a definite stage required, exclusions added | **31 (0.16%)** | Reviewed one by one; all are real actions |

What the first version got wrong, and the rule that now stops it:

| Wrong tag from the archive | Rule added |
|---|---|
| "Balu Forge acquires a ring rolling production line", "14 penny stocks plunge 85%" | **Headline only** — the article body is not read. `fo-rules` reads the title by contract. |
| "Sebi proposes changes to derivatives settlement", "Sebi pitches greater role for clearing corporations", "Sebi widens its AI-powered surveillance net" (87 of 154 had no clear stage) | A **definite stage phrase is required**; UNCLEAR is dropped |
| "SEBI revises position limits, caps penalties for violations" | Rule-making is not enforcement |
| "Sebi sees no manipulation in closing auction session" | The authority saying it found nothing is not an action |
| "Subex inks pact for fraud management solutions" | "fraud" as a product name |
| "Sebi takes up 402 investigation cases in FY26" | A count of cases is not a case |
| "RBI deputy guv asks ombudsmen to…" | An official speaking is not an order |
| "Lok Sabha adjourned amid uproar over alleged police action during NEET protest" | Politics is not company enforcement |
| "CIC upholds Indian Oil's refusal to disclose records" | RTI is not market enforcement |
| "CCI avoiding suo motu probes" | The regulator describing its own process |
| F&O ban list, credit-rating actions, business orders won, IPO approvals, product bans, sport | Already excluded by name |

The 9 tagged items that named an F&O stock over 65 days, all checked by hand:

- NTPC — exchange penalty for non-compliance (ORDERED)
- AXISBANK ×2 — SEBI dropped the Max/Axis case (CLOSED)
- PAYTM ×2 — SEBI show-cause notice on a 2023 disclosure (CLAIMED)
- HDFCBANK — US law firms' probe (CLAIMED)
- KOTAKBANK — Supreme Court upheld a SEBI penalty on Kotak AMC (ORDERED)
- RELIANCE — SEBI warning over alleged insider trading (CLAIMED)
- GRASIM — CCI appeal against an NCLAT order (APPEAL)

**One known weakness, not in this module:** the same Kotak item also claims M&M, and an RTI item claimed DIVISLAB. Those stock claims come from the **news engine's company-name matcher**, which docs/160 already records as having false claims. The tag is right; one of the stock names is not.

### Where it shows

- News panel filter **"Government action / fraud"**. With this filter on, items that name no F&O stock are also shown: a regulator's order on a firm outside the F&O list is still market news, and hiding it would read as "nothing happened".
- A ⚖ badge on the item, coloured by stage, with the authority, the kind, the meaning, the amount and who it is against.
- A ⚖ mark in the table's news column for a stock that has one.
- The stock's own news section in the chain detail counts them.
- Every label exists in English and Gujarati; the page translates the authority, kind, stage and "who it is against" from codes, so no English leaks into the Gujarati page.

## Part 2 — Quantity and rupee cost

An option is quoted per share but traded in lots, so a put at 3.85 is not ₹3.85.

- `costOf(lot, ce, pe)` in `stock-option-table.js`: lot size from the instrument master, cost = price × lot, for the nearest-strike call and put and for both together.
- The chain detail shows the same for the ATM strike, **and every strike row shows its own cost under the price**.
- The chain detail also shows the day's traded value on that chain (contracts × price), calls and puts separately.

Measured on 2026-09-17:

| Stock | Lot | Call cost | Put cost | Both |
|---|---|---|---|---|
| POWERGRID | 1,900 | ₹5,225 | ₹7,315 | ₹12,540 |
| RELIANCE | 500 | ₹7,975 | ₹9,175 | ₹17,150 |
| NESTLEIND | 500 | ₹9,450 | ₹8,825 | ₹18,275 |

- 207 of 210 stocks have a lot size in the master. **ATHERENERG, MAHABANK and SAGILITY do not**, and those three show no rupee figure and say why — never a guessed lot of 1.
- **Buying only.** What it costs to SELL an option is broker margin, which is in neither the option chain nor the master. It is not shown at all, rather than shown as a premium credit that could be mistaken for the requirement.
- Brokerage, STT and other charges are not included, and the page says so.

## Tests

| Suite | Result |
|---|---|
| `enforcement-news` (new) | 36 ✓ |
| `option-chain-timing-news` | 40 ✓ |
| `stock-option-table` | 27 ✓ |
| `nse-filings-rss` | 28 ✓ |
| `fo-rules` / `fo-lanes` / `fo-agents` / `fo-watch` | 85 / 70 / 85 / 88 ✓ |
| `ui-shell` | 89 ✓ |
| `option-flow` / `news-silence-hours` / `iv-quote-pair` | 16 / 9 / 52 ✓ |
| `catch-triage` | 0 failing |
| `repo-integrity` | 7 ✓ |

Browser check on real archived data (Gujarati, 1600×900, read-only mock on port 3999): the page does not scroll, the cost column reads "C ₹5,225 · P ₹7,315 · 1 લોટ = 1,900 શેર", and the enforcement filter shows three SEBI items with the ⚖ badge, the amount and "against the people named, not the company".

## Still to do

- A restart is needed for this, for the lot cost, and for the filings name-matcher fix in docs/173.
- The news engine's stock-name matcher still makes false stock claims (docs/160). That is the next thing worth measuring, because it decides which stock an item is filed under.
