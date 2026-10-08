# 196 — Big-move capture: results of routes A-E

Date: 2026-10-09 · Pre-registration: docs/195 · Plan: docs/194 · Follows docs/193
Scripts: `bt-cheap-signal.js` (A), `bt-opening-drive.js` (B), `bt-results-gap.js` (C), `bt-spread-map.js` (D),
`bt-fetch-stock-1min.js` (B data). Gate (docs/195): mean net of base cost > 0, both block-bootstrap CIs (5 and 20
days) above 0, majority of test years (months for B), deflated Sharpe ≥ 0.95.

## 1. Answer

No route passes. The closest is route B3 — buy the ATM option in the direction of a ≥1.5% opening drive — which is
positive in both halves (+1.67% test, +2.15% train after 4%) but its CI includes 0 and it is priced by a model that
holds IV constant (optimistic). It is the one lead worth forward-testing with real option prices.

## 2. Results

| route | idea | test result (base cost) | verdict |
|---|---|---|---|
| A1 | cheap IV + strong signal, ATM straddle t+1 open→close | −3.50% (n 21,786), CI [−4.1, −2.8] | FAIL |
| A2/A3 | same, hold 2 / 5 days | −6.2% / −8.8% | FAIL |
| A4 | single CALL/PUT by r(t) sign | −2.18%, 1 of 6 years positive | FAIL |
| B1 | future-equivalent, ≥1.5% move in first 30 min on ≥2× volume, stop at range end, exit 15:14 | +0.09% after 0.10% (gross +0.19%), CI [−0.07, +0.24] | FAIL |
| B2 | same, no stop | +0.09%, 3/7 months | FAIL |
| **B3** | **ATM option of the drive direction, BS-modelled, IV held at previous evening** | **+1.67% after 4% (gross +5.67%), train +2.15%, CI [−1.5, +4.8], DSR 0.03** | **FAIL (closest)** |
| C1/C2 | future after results gap: continue / reverse | +0.05% / −0.25%; train had the opposite sign | FAIL |
| C3/C4 | ATM option with / against the gap | +3.86% (biased open prints, train −2.29%) / −18% | FAIL |
| D | ATM spread ≤1% on ≥80% of sessions | 0 of 210 names (expiry days 8-22%); without expiry and the day before: BSE, TCS, INFY, RELIANCE, MCX | rule FAIL; cost finding below |
| E | gamma-blast paper ledgers | v1 16 trades 6 wins −₹2,781; v2 24 trades 3 wins −₹15,294; < 30 expiries | not answerable yet |

Route B data: 100 most liquid F&O stocks, 1-minute bars 2025-10-07 → 2026-10-08 (248 sessions), 1,299 signals at
1.5% (714 up / 585 down), stop hit 11%. Train first half / test second half.

## 3. What was learned

1. **Real round-trip cost is lower than assumed** (route D): median ATM spread 2.07% for all names, ~1% for the top
   25, 0.8% for the top 10 — but 8-22% on expiry day and the day before. At 1-2% cost B3 is +3.7% to +4.7%.
2. **Direction after a strong opening drive persists slightly** (B gross +0.19%), but a futures trade's cost eats it.
3. **Results gaps have no stable intraday follow-through** (C): continuation in one era, reversal in the other.
4. **Cheap options lose less than expensive ones** (A): +2.05% gross for cheap vs expensive, but cheap ≈ all stocks;
   the signal adds nothing. Expensive IV is where buyers lose most — a seller's fact.
5. Open prints of options are often stale (C: the gap-side option prints ~14% cheap vs parity at the open) —
   any backtest entering at bhavcopy OPEN prices must re-price the entry.

## 4. Deviations (all printed by the scripts)

B: 15:15 exit = close of the 15:14 bar (Dhan stops there since Aug 2026); months instead of years for the majority
rule; B3 is a Black-Scholes model with the previous evening's IV — labelled, likely optimistic because IV rises on a
moving day. C: event day = first session after the meeting; "future" = stock open→close. A: entry-day leg volume ≥25
known only at the close (mild liquidity look-ahead). D: rule applied with expiry sessions included (as written).

## 5. Next

- **Forward-test B3 with REAL option prices**: `data/blast-watch/min/` records every stock option contract every
  minute since 2026-10-05 — after ~30 sessions the opening-drive option trade can be measured on real bid/ask-free
  prints, liquid names only (spread ≤1%), never on expiry day or the day before. Paper only.
- Nothing here changes docs/193: detection is real, option buying on detection does not pay on average.
