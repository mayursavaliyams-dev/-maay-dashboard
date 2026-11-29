# Impact chains — research, linking, conclusion, backtest (owner order 29-11-2026)

Owner: "analysis માટે 'આનાથી આ impact આવશે' એવી chain જરૂરી છે. Chains નું સંશોધન કરો, બધાને જોડો, નિષ્કર્ષ બનાવો, backtest કરો. News સૌથી મોટું છે."

## What was built
- `config/impact-chains.json`: 24 stock groups (F&O names), 27 chains (20 single-trigger + 7 reverse/linked), and keyword sign rules for news events.
- `tools/impact-chain-backtest.js`:
  - **Triggers:** world daily closes 2015-11 → 2026-11 from `bt-data/world-daily`.
  - **Stocks:** NSE bhavcopy closes 2014-09 → 2026-11-27 from `data/events/events.db`. Returns use the adjusted prev_close.
  - **Measure:** each group's excess over the equal-weight market on the next 1/3/5 Indian sessions after the world close (no look-ahead), plus the open→close part a trader can still catch after the 09:15 gap.
  - **Validation:** in-sample 2015–2021, out-of-sample 2022–2026; triggers within 5 sessions of the previous one are dropped.
  - **Verdicts:** WORKS / WEAK / NO EDGE / REVERSED.
  - **News study:** events.db company events, 2024-04 → 2026-11, 1,614 stock-events.
- Page `/impact-chains.html` (rail → Event Board group → 🔗 Impact Chains), test `test/impact-chains.test.js` (10 checks: a planted chain must come out WORKS, noise must not, linked chains work, no look-ahead).
- Full result table: [IMPACT-CHAINS-RESULT-2026-11-29.md](IMPACT-CHAINS-RESULT-2026-11-29.md).

## Conclusion (out-of-sample 2022–2026)

### Works (15)
| Chain | Group | Next day vs market | Hit | After 09:15 open |
|---|---|---|---|---|
| Crude ≥ +3% | Aviation ▼ | −0.76% | 74% | −0.48% |
| Crude ≥ +3% | Upstream oil ▲ | +1.08% | 69% | +0.64% |
| Crude ≥ +3% | OMC ▼ | −0.43% | 62% | −0.28% |
| Crude ≤ −3% | OMC ▲ | +0.64% | 60% | — |
| Crude ≤ −3% | Aviation ▲ | +0.65% | 66% | — |
| Crude ≤ −3% | Upstream oil ▼ | −0.45% | 64% | — |
| Copper ≤ −3% | Copper names ▼ | −1.37% | 80% | −1.22% |
| Aluminium ≥ +2.5% | Aluminium producers ▲ | +1.87% | 90% | +1.07% |
| Aluminium ≤ −2.5% | Aluminium producers ▼ | −1.08% | 75% | — |
| Gold ≥ +1.5% | Gold-loan ▲ | +0.58% | 67% | +0.48% |
| Gold ≤ −1.5% | Gold-loan ▼ | −0.52% | 61% | — |
| Silver ≥ +3% | Hindustan Zinc/Vedanta ▲ | +0.61% | 69% | — |

The three WORKS chains not in the table above are all LINKED chains:

| Linked trigger | Group | Next day vs market |
|---|---|---|
| Crude up + rupee weak | Aviation ▼ | −1.08% |
| Copper up + Hang Seng up | Steel ▲ | — |
| Dollar down + copper up | Non-ferrous ▲ | +0.74% |

### Do NOT hold
- **Rupee → IT:** no edge. This matches published work: no long-run link once IT is measured against the market.
- **Rupee → OMC:** no edge.
- **US yields → banks/realty:** weak or none.
- **Dollar → metals:** weak.
- **Hang Seng alone → metals:** no edge. China needs a metal-price confirmation, which the linked chain shows.
- **Gas → city gas:** no edge.
- **Sugar → Balrampur:** no edge.
- **SOX → EMS:** weak.
- **US pharma ETF → Indian pharma:** no edge.
- **Gold → jewellers:** no edge.

### Linking matters
- Crude up + rupee weak hits aviation twice as hard as crude alone (−1.08% vs −0.76%).
- Copper up only works for steel when China (HSI) confirms it.
- The best chains are "own price" chains, where the trigger is the company's product (aluminium, copper, silver, crude for producers). Macro-sentiment chains (rupee, yields, dollar, Nasdaq) mostly fail once measured against the market.

### Tradability
- Roughly half of the next-day move is already in the 09:15 gap. The open→close part is still significant for aluminium, copper, gold-loan, aviation and upstream.
- No costs or slippage have been deducted yet.

### News (5 months, association, not tradable)
- Event days are larger than an ordinary day: board outcomes and guidance 2.6×, results 2.1×, management change 1.9×. An ordinary stock-day |excess move| is 1.19%.
- **Analyst rating:** in the headline's direction +1.01%, 63% hit, t 5.0. This is probably reverse causality: media report the call after the move.
- **Order wins:** no edge (+0.08%).
- **Results with a positive/negative headline:** +0.34%, 51% hit — weak.
- News size is real; news direction from headlines is not yet usable.

## Not tested (data missing)
- RBI repo decisions: no dated list held.
- Monsoon / IMD forecasts.
- Budget days.
- USFDA plant actions per company (only 19 events).
- India VIX spikes: the world series has no VIX.

These need dated event lists. The research sources for every chain (62 rows, S1–S59) are in the agent report summarised in the owner reply of 29-11.
