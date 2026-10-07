# 176 — The news agent: finding a stock's real news, and learning from the operator

Date: 2026-09-18 · Status: built, tested, training started (1 operator label so far) · **The trained model is not in use and will not be until it earns it.**

## 1. What was asked, and what is possible here

"Build an AI agent to find news and start training it."

**There is no API key on this machine** (`CLAUDE_AI_ENABLED=false`, the operator uses a subscription). docs/168 measured what happens when a lane assumes a model anyway: every card read "could not assess — model ABSENT". So the agent is not a language model. It is a classifier that runs entirely on this machine:

- a **rule baseline** with a stated reason for every call, and
- a **Naive Bayes** over the headline's words and named features, trained from labels kept in this repository.

Nothing is sent anywhere. A test asserts the agent module contains no network call at all.

## 2. The one question it answers

**"Is this headline a company EVENT worth putting under a stock, or is it market CHATTER?"**

It does not say what a price will do, and a test checks that no reading contains a direction word. Two measurements forbid it:
- docs/164 — direction from an event class is unsupported (59.4% against a 53.1% null on 32 rows).
- docs/160 — news does not predict moves (3 genuine earlier causes out of 187 moves of ≥5%).

## 3. The rule baseline

Pushes a headline **up**: an exchange filing (the company said it itself), a government action, naming an F&O stock, event words (order, results, dividend, merger, penalty, resigns…), a number or amount.

Pushes it **down**: live-blog and wrap patterns, listicles ("5 stocks to buy", "do you own any"), a repeated headline, a backdated item.

Every reading carries `why`.

## 4. How it learns, and the two gates

Labels live in `data/news-labels.jsonl`, append-only. A correction is a new row, never an overwrite, and an **operator label always beats a structural one** for the same headline.

| Label source | Meaning | Count today |
|---|---|---|
| `operator` | you pressed 👍 / 👎 on the news panel | 1 |
| `weak-cross-source` | the same story from two different outlets on one day → EVENT | 232 |
| `weak-repeat` | the same headline 3+ times from ONE outlet in a day (a rolling live blog) → CHATTER | 522 |

`node tools/train-news-finder.js [--write]` trains and measures. The split is by a **hash of the item id**, so the same headline always lands in the same fold and two runs are comparable.

**First run, 2026-09-18, on structural labels only:**

| | precision | recall | F1 | accuracy |
|---|---|---|---|---|
| rules | 0.762 | 0.281 | 0.410 | 0.701 |
| model | 0.724 | 0.965 | **0.827** | 0.851 |

The model won **5 of 5 folds** (F1 0.73–0.86 against 0.31–0.41).

**That is not a reason to use it, and the tool refuses to save it.** Those labels were made by structure, so beating the rules at reproducing them is close to a tautology — it shows the model learned the label-making process, not what the operator finds useful. The EVENT side is also mostly IPO coverage, so the model leans that way.

Two gates therefore apply before a model can answer in the product:

1. **At least 50 operator labels** (`NEWS_FINDER_OPERATOR_MIN`).
2. It must **beat the rule baseline on the held-out fold** and win at least **3 of 5 folds**.

If either fails, the file is left alone and the rules keep answering. A tie is not a win — a test asserts that too.

## 5. Where it shows

- Every item in the news panel carries the agent's mark: ◆ EVENT or ◇ CHATTER with its score, and a tooltip saying which reasons applied and **who answered** — the rules or the trained model.
- A filter, **"Company events only (agent)"**.
- **👍 useful / 👎 not useful** on each item. One click appends a label and the row says how many of your labels exist and how many are still needed.
- `GET /api/news-finder/status` — the labels, the model's measurement, and which one is answering.
- `POST /api/news-finder/label` — one label. `POST /api/news-finder/reload` — re-read the model file.

## 6. Two source findings from the same session

### investing.com is not useful here (measured 2026-09-18)

The operator offered a login. **No credentials were taken, and none are needed**: the public RSS feeds answer without a login, and automating a logged-in account would breach their terms and risk the account.

| Feed | items | naming an F&O company | newest item |
|---|---|---|---|
| investing.com (in) | 10 | **0** | 5 h 40 m old |
| Business Today markets | 115 | **37** | 3 h |
| BusinessLine markets | 60 | **19** | 2 h 49 m |
| Mint (already used) | 35 | 15 | 19 m |
| ET Markets (already used) | 50 | 10 | 1 h 19 m |

investing.com's feeds carry US and global stories (Ultragenyx, McDonald's, Nasdaq, crude), 10 items each, hours stale. Its India-specific feeds are either 404 or months-old analysis posts. Its HTML pages and `robots.txt` return 403, so only the RSS is readable at all.

**Recommendation: do not add it for stock news.** Business Today and BusinessLine are worth adding — measured 37 and 19 F&O-named headlines, all new to us.

### Our own Moneycontrol feed is serving two-year-old articles

`https://www.moneycontrol.com/rss/business.xml` returned items published **2024-04-23**, a single frozen day, ingested as today's news. Over the 65-day archive: **930 such items, every one from Moneycontrol.** Nothing caught it — the ids were new, so the silence check saw a healthy feed.

Fix: `news-engine.js` now marks an item `backdated` when the outlet's own date is `NEWS_BACKDATED_DAYS` (default 7) or more before the fetch, counts it per source, and `status()` reports it. The item is kept — deleting it would hide the fault — and the agent's rules push a backdated item down. This is also why the first stock-news backfill produced 2024 dates (docs/175).

## 7. Tests

| Suite | Result |
|---|---|
| `news-finder` (new) | 30 ✓ |
| `stock-news-store` | 29 ✓ |
| `enforcement-news` | 36 ✓ |
| `news-silence-hours` | 9 ✓ |
| `option-chain-timing-news` | 40 ✓ |
| `ui-shell` / `catch-triage` / `repo-integrity` | 89 ✓ / 0 failing / 7 ✓ |

Browser check on real data: pressing 👍 saved a real label and the row answered "1 of your labels saved — the agent uses them once there are 50". (That automated test click was corrected afterwards with a second operator row, since a "stocks to watch" list is chatter.)

## 8. What to do next

1. Press 👍 / 👎 on the news panel while reading. Fifty labels is the bar.
2. Then run `node tools/train-news-finder.js --write`. It will print both scores and refuse to save unless the model actually wins.
3. Consider adding Business Today and BusinessLine as sources (measured above).
