# Chain graph result: 2001-11 → 2026-11 (6,192 Indian sessions)

- **Data:** NSE bhavcopy for every F&O stock as of each day (2001→, 453,085 rows added this session; 208 split/bonus days and >±30% prints dropped), plus 80 Yahoo daily series since 2000.
- **Engine:** `tools/chain-graph-backtest.js`. Page: `/chain-graph.html`.
- **"Hit"** = the target moved the way the chain claims, on days the source made a BIG move (z ≥ 2 against its own previous 250 days).
- **Eras:** 2001–08 / 2009–15 / 2016–20 / 2021–26.
- **Base rate:** ~50%. Not trading advice; costs are not deducted.

## Strongest chains (big source moves, stable in every era)

### Link 1: track → stock abroad (same day)
| Chain | Hit on big moves | Avg excess move |
|---|---|---|
| SOX → Flex | 79% | +2.4% |
| Gold → Newmont | 74% | +1.9% |
| Copper → Freeport | 73% | +1.9% |
| Hang Seng → BHP | 73% | +1.2% |
| Silver → Pan American Silver | 71% | +2.1% |

### Link 2: abroad → India (next session)
| Chain | Hit on big moves | Avg excess move | After the 09:15 open |
|---|---|---|---|
| Aluminium → Hindalco / NALCO / Vedanta | 81% | +1.19% | 72% hit, +0.71% |
| Infosys ADR → Infosys | 72% | +1.34% | 63% hit, +0.56% |
| EEM → F&O market | 72% | +0.91% | 53% hit; the gap absorbs it |
| Hang Seng → Indian steel (same day) | 69% | +0.85% | — |
| S&P 500 → F&O market | 68% | +0.78% | 45% hit; the gap absorbs it |
| Freeport → copper names | 67% | — | — |
| ArcelorMittal → steel | 67% | — | — |
| ICICI ADR → ICICI Bank | 67% | — | — |
| Crude → IndiGo | 67% | — | — |
| Gold → gold loan | 67% | — | — |
| Alcoa → aluminium names | 66% | — | — |
| Cognizant → Indian IT | 65% | — | — |
| Crude → OMC (down) | 64% | — | — |
| Vale → steel | 63% | — | — |
| Crude → paints (down) | 62% | — | — |

## 2-link chains (track → peer confirms or diverges → India)
| Path | Peer confirms | Peer diverges |
|---|---|---|
| Copper → Freeport → copper names | 68%, +0.83% | 55%, +0.12% |
| Crude → Delta → IndiGo | 69%, +1.00% | 60%, +0.18% |
| Aluminium → Alcoa → aluminium names | 75%, +1.11% | 68%, +0.80% |
| Crude → Exxon → ONGC/Oil India | 61%, +0.65% | 54%, ~0 |

A confirming peer abroad roughly doubles to quintuples the Indian move.

### Wrong paths
| Path | Hit | Why |
|---|---|---|
| Crude → Valero → OMC | 40% | Indian OMCs are price-controlled; they move opposite to US refiners |
| XPH → Teva → Indian pharma | 45% | — |

## Chains that do NOT hold (~50%, or unstable across eras)
- Nasdaq → Accenture
- US 10Y → banks / NBFC / realty
- VIX → high beta
- Natural gas → city gas / GAIL
- Sugar
- Cotton → textiles
- Toyota → Indian auto
- Unilever → FMCG
- Goodyear → tyres
- Dow → chemicals
- HSBC → banks
- Gold → jewellers
- Rupee → OMC
- Dollar → IT

## Big events
- **279 days** where the F&O market moved ±3% (2001–2026).
- Of the 60 biggest, **54** had at least one 2σ move abroad the night before. On some days the "move abroad" is the ADR reacting to India's own earlier fall (May 2004), so this is association, not cause.
- Pure domestic events show no foreign trigger, or an irrelevant one: 2009 election +14.4%, 2004 election −12.4%, Satyam 2009.
- **Group 3σ days, preceded by a LINKED chain vs an ordinary day:**

| Group | Before a 3σ day | Ordinary day |
|---|---|---|
| Steel | 50% | 26% |
| IT | 37% | 19% |
| ICICI Bank | 35% | 5% |
| Aluminium | 30% | 8% |
| Infosys | 28% | 5% |
| Non-ferrous | 27% | 9% |
| OMC | 25% | 14% |

- **Realty, auto, city gas, EMS:** no foreign chain precedes their big days. Their big moves are domestic or news-driven.

## Conclusion
- **Commodity-own-price and ADR chains work.** Metals and crude work for 25 years, in every era, and are strongest on big moves. Many keep part of the move after the 09:15 open.
- **The chain-to-chain confirmation (abroad peer agrees) is the best filter found.**
- **Broad macro chains (yields, dollar, VIX, Nasdaq) mostly fail** at the sector level once measured against the market.
- **Market-level US/EM moves are absorbed in the 09:15 gap.**
- **Big moves of domestic sectors (realty, auto, PSU banks) need news and events,** not foreign chains.
