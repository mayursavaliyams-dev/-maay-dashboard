# AI Agents 5-Pipeline — Paper Ledger Backtest (2026-10-23)

**Ledger:** data/ai-agents-trades.json · 170 trades (160 closed, 10 open)
**Window:** 2026-07-06 → 2026-10-09
**Rules:** TP +40% · SL −20% · ATM option BUY · 160 closed trades charged real round-trip costs
**0 Dhan calls, 0 network. Paper / research only. No live orders.

## Summary

| Metric | Value |
|---|---|
| Gross P&L (pre-costs) | ₹3,95,154 |
| Total charges | −₹7,956 |
| **Net P&L (after costs)** | **₹3,87,194** |
| Win rate (net > 0) | 41.9% (67/93) |
| Avg net / trade | ₹2,420 |
| Median return % | -7.88% |
| TP+40% exits | 46 |
| SL−20% exits | 73 |
| TIME/SQUAREOFF exits | 41 |

## By Instrument

| Inst | n | wins | winRate | gross | charges | **net** |
|---|---|---|---|---|---|---|
| NIFTY | 86 | 43 | 50.0% | ₹4,02,519 | −₹4,239 | **₹3,98,276** |
| SENSEX | 56 | 20 | 35.7% | ₹-1,527 | −₹2,558 | **₹-4,085** |
| BANKNIFTY | 18 | 4 | 22.2% | ₹-5,839 | −₹1,159 | **₹-6,997** |

## By Month

| Month | n | wins | net |
|---|---|---|---|
| 2026-07 | 71 | 29 | ₹1,38,746 |
| 2026-08 | 44 | 21 | ₹2,81,083 |
| 2026-09 | 34 | 11 | ₹-41,537 |
| 2026-10 | 11 | 6 | ₹8,902 |

## Probability Bucket Analysis

| Bucket | n | winRate | net |
|---|---|---|---|
| 0-49 | 0 | — | ₹0 |
| 50-69 | 101 | 32.7% | ₹-21,215 |
| 70+ | 59 | 57.6% | ₹4,08,409 |

## News Alignment

| Group | n | net |
|---|---|---|
| News-aligned | 146 | ₹3,89,028 |
| Not aligned | 14 | ₹-1,834 |

## Verdict

**Net P&L after costs: ₹3,87,194 across 160 closed trades over 2026-07-06 → 2026-10-09**

This is a RETROSPECTIVE measurement of what the paper ledger recorded, not a new trade signal. The 5-pipeline (news scout → impact → fusion → risk gate → executor) is PAPER ONLY by design; this backtest quantifies the P&L of those recorded paper fills at real round-trip costs. The directional option-buying context is noted in agents-engine.js (PF 0.94 in the earlier full backtest, which is why the risk gate keeps the bar high and every trade is charged real costs).

### Caveats

- Open trades (not in the ledger with an exit) are excluded from net P&L — 10 open positions have unrealised P&L not measured here.
- The round-trip charge formula is the same one agents-engine.js calls (0.03% turn + ₹20 + 0.02% + STT 0.01%); it is an estimate, not a broker statement.
- No walk-forward out-of-sample split is applied; this is a single historical window of 10 weeks.
- The charge on SELL uses exit LTP, which for TIME/SQUAREOFF trades may be well below entry — the charge estimate for losing trades is on the lower premium, understating the true round-trip cost of the losing side.
- **Not a CALL/PUT signal. INFO ONLY. No strategy or parameter has been changed.**
