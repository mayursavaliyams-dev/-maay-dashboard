# 179 — Does the news mean anything for the price? The first real measurement

Date: 2026-09-18 · Tool: `node tools/resolve-news-flags.js [--all-news] [--write]` · Data: the rebuilt stock-news ledger (docs/178) plus daily candles from the broker, cached in `data/daily-cache/`.

Everything built in the last four days — the news panel, the enforcement reader, the fraud radar, the agent — rested on an assumption nobody had tested here: *that news matters to a share price.* This is the test.

## 1. Red flags: not answerable yet, and the tool says so

Fraud and enforcement flags are rare. Across 65 archive days the ledger holds **15 distinct stock-days** with a flag and a price.

| | n | median D0 | down on D0 | move ≥ 3% |
|---|---|---|---|---|
| ordinary days of the same stocks | 579 | −0.03% | 50.4% | 6.2% |
| flagged days | 15 | −0.69% | 60.0% | 6.7% |

**Verdict: NOT ANSWERABLE.** Fifteen is not a sample. The tool refuses to report a difference below 30 flags and prints why. Exchange filings — the fastest and most reliable channel — were never saved before 2026-09-18 (docs/175), so this number can only grow from here.

## 2. The bigger question, answerable today

The agent (docs/176) sorts every headline into a company **EVENT** or market **CHATTER**. The ledger holds thousands of both. Measured over **199 stocks and 10,746 stock-days**:

| the day had… | n | median D0 | down on D0 | **move ≥ 3% that day** | median D+1 | **move ≥ 3% the NEXT day** | median day range |
|---|---|---|---|---|---|---|---|
| no news at all | 7,756 | −0.16% | 55.0% | **5.96%** | −0.29% | **7.25%** | 2.05% |
| only chatter | 1,051 | −0.07% | 51.5% | 6.76% | −0.21% | 5.04% | 1.84% |
| at least one EVENT | 1,939 | +0.04% | 49.0% | **15.06%** | +0.04% | **10.37%** | 2.31% |

Three things follow, and only three.

**1. An event day is 2.5× more likely to carry a big move** (15.06% against 5.96%). That is real and large.

**2. It says nothing about direction.** On event days the stock closed down 49.0% of the time — a coin flip. Buying puts on bad news has no support in this data.

**3. Most of that 2.5× is not a forecast.** The day we saw the news is usually the day of the move, and much financial news exists *because* the stock moved. docs/160 measured exactly this: of 187 moves of 5% or more, 61 had only a report written after the move and 3 had a genuine earlier cause.

**The honest, forward-looking number is the last column: after an event day, the next day has a ≥3% move 10.37% of the time against 7.25% after a quiet day — 1.43×.**

## 3. Is 1.43× enough to buy an option? No — measured against what options cost

On 2026-09-17, across all 210 F&O stocks with 12 days to expiry (median), the ATM straddle cost:

| | straddle as % of share price |
|---|---|
| p10 | 2.65% |
| **median** | **3.46%** |
| p90 | 4.36% |

So the option market already charges about **3.5% of the share price** for a move by expiry — roughly 0.29% per remaining day. A buyer needs the stock to move *more than that* just to break even, before brokerage, STT and the buy–sell gap.

Put the two measurements side by side:
- after an event, the next day gives a ≥3% move **10.4%** of the time;
- the option costs about **3.5%** to hold to expiry.

**Buying an option on news is not supported by this data.** This is the same conclusion the repository reached twice before from different directions (docs/163: option buying bleeds theta; docs/177: 3 catchable 10X moves in a whole day, on 2-paise options), and it is consistent with selling being the measured edge.

What the 2.5× *does* support is the thing this program already says: an event day is a **volatility** event, not a direction event. Anything built on it belongs on the selling side or on a delta-neutral structure, and must still be backtested net of costs.

## 4. How it was measured

- **Flag day** = the IST day we saw the item, from the ledger. Not necessarily the publication day.
- **D0 return** = previous close → that day's close. **D+1** = previous close → next close. "Move ≥ 3% the next day" is the next day's own close-to-close move.
- **Yardstick** = the same stocks' other days in the same window, so sector and period cannot explain the gap.
- **Candles** = the broker's daily historical endpoint, one call per symbol, cached to `data/daily-cache/` (git-ignored).

### Limits, stated

- One stock contributes many days, so the rows are not independent; no p-value is claimed.
- The EVENT label is a rule, not a truth (the agent's model is still gated on 50 operator labels).
- 80 calendar days, one market regime.
- Close-to-close ignores where inside the day the news landed.
- Stocks with no ISIN in the master have no candles: 199 of 201 were covered.

## 5. Found while running this

Two things surfaced that were not part of the measurement.

**A module the repository could not boot without was untracked.** `server.js` requires `./ami-signals`, and `ami-signals.js` plus `public/ami-signals.html` — both created 2026-09-18 05:44 by work outside this session — were never added to git. A fresh clone would have crashed on boot. `test/repo-integrity.test.js` caught it the moment `server.js` was staged. Both files are now staged, and the new page needed its width cap lifted for a wide display to meet the shell standard the other pages follow.

**The Zomato ticker was renamed to ETERNAL in `news-engine.js` at 06:37, also by concurrent work.** That inverted an old assertion: the test said "eternal" must NOT attribute, written when it was only an English adjective. Before changing the test, the archive was measured — all 41 items containing the word "eternal" are about the company ("Eternal among 4 stocks flashing bullish signals", "Eternal's investors can prepare for..."), and none use it as an adjective. The assertion now states today's truth, and the guard that the *generated* path still refuses generic one-word names is kept.

## 6. What this changes

- The fraud radar keeps recording, and the question stays open until at least 30 flags exist.
- **No feature will suggest buying a put on a red flag.** The measurement says direction is a coin flip and the option is priced above the observed move.
- The next thing worth measuring is the same table split by **how big the surprise is** (an exchange filing at 9am versus a wrap at 4pm), which needs the filings ledger to fill — the reason docs/175 exists.
