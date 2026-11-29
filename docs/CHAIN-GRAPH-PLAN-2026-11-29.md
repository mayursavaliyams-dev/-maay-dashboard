# Chain-to-chain backtest from 2001 — plan, tracks, topics, steps (owner order 29-11-2026)

## Owner's order
- Run the backtest from 2001 and download every piece of data it needs.
- Think through the steps first.
- List how many TRACKS and TOPICS exist, and which track drives which topic.
- Chain to chain: a track moves the chain → stocks abroad → Indian stocks, and an Indian move flows back abroad.
- Research first, measure the percentages, then decide what to use.
- Show BIG EVENTS separately; catching them is the goal. Filter and search everything once.

## Step plan
| Step | What | Status |
|---|---|---|
| 1 | India 2001-11 → 2014-08: NSE CM + F&O + delivery bhavcopy, every stock that had a stock future that day (`bt-bhav-equity.js`, ~3,350 days, public NSE archive) | running (`data/logs/bhav-equity-2001-2014.log`) |
| 2 | Abroad 2000 → today: 30 tracks, 38 global peers, 5 Indian ADRs + INDA/EPI, Sensex/Nifty — Yahoo daily (`tools/world-history.js` → `bt-data/world-max/`). `range=max` returns MONTHLY bars, so period1/period2 are used | DONE, 80 series, ~6,700 days each |
| 3 | Graph: `config/chain-graph.json` — tracks, peers, ADRs, 51 edges in 6 kinds, 3 extra Indian groups | DONE |
| 4 | Engine `tools/chain-graph-backtest.js`: every edge + the 14 earlier impact chains from 2001; 2-hop paths with the peer confirming vs diverging; big events | DONE (first run on partial data) |
| 5 | Research: published evidence on transmission (US→India, Asia→India, commodity→sector, ADR, India→abroad, crisis contagion) and a 2001–2026 big-event catalogue | running (research agent) |
| 6 | Final run on full 2001–2026 data, page `/chain-graph.html`, report with percentages | after step 1 |
| 7 | Owner decides which chains to use (live alert / paper) | owner |

## Tracks (30) by topic
| Topic | Tracks |
|---|---|
| Energy | WTI, Brent, natural gas, XLE |
| Precious | gold, silver |
| Base metals | copper, aluminium, XME |
| Agri | sugar, cotton, soybean oil (edible-oil proxy), wheat |
| Rates | US 10-year, US 3-month |
| FX | dollar index, USD/INR, USD/CNY |
| Risk | VIX |
| Global equity | S&P 500, Nasdaq |
| Tech | SOX |
| Asia | Hang Seng, Shanghai, Nikkei, KOSPI |
| EM flows | EEM |
| Sector ETFs | XPH (pharma), IBB (biotech), XLF (financials) |

## Global peers (38) by topic
| Topic | Peers |
|---|---|
| Energy | XOM, CVX, SHEL, VLO, MPC |
| Metals | FCX, SCCO, AA, RIO, BHP, VALE |
| Steel | MT, NUE, CLF |
| Precious | NEM, PAAS |
| IT | ACN, IBM, CTSH, EPAM |
| Pharma | TEVA, VTRS |
| Aviation | DAL, UAL, LUV |
| Paints | SHW, PPG |
| Tyres | GT |
| Auto | TM, GM |
| EMS | FLEX, JBL |
| FMCG | UL, PG |
| Defence | LMT |
| Chemicals | DOW, LYB |
| Banks | HSBC |

## India abroad
INFY, WIT, HDB, IBN and RDY ADRs; INDA and EPI ETFs.

## Indian stock groups (topics on the Indian side): 27
- OMC, upstream oil, paints, aviation, tyres
- IT, pharma export
- Private banks, PSU banks, NBFC, realty
- Steel, non-ferrous, copper, aluminium, silver/zinc
- Gold loan, jewellery, city gas, gas transmission, sugar, EMS, auto, high beta
- FMCG, chemicals, textile
- Plus the whole F&O market

## Edge kinds and timing (no look-ahead)
- **track → peer:** both abroad, same date.
- **peer / track → India:** a US/commodity close dated D comes after India's close, so it is paired with India's **next** session.
- **Asia → India:** HSI and Shanghai close before India, so they are tested on the **same** day and labelled.
- **ADR → India:** the next session.
- **India → abroad:** India closes before the US opens, so it is paired with the same-date US move.

## Measures
- **Correlation**, all days.
- **Normal moves (z ≥ 1):** hit % and mean.
- **BIG moves (z ≥ 2, from the previous 250 days only):** hit %, mean and n.
- **Stability:** hit % in each era (2001–08, 2009–15, 2016–20, 2021–26). "Stable" means above 50 % in every era that has 20+ days.
- **2-hop:** track moves z ≥ 1.5, then the peer confirms or diverges, then India's next session.

## Big events
- India days when the F&O market moved ±3 % or more, each with the 2σ tracks/peers that moved the night before.
- For every Indian group: its 3σ days, and how often a LINKED chain was active the night before, compared with an ordinary day (the base rate).
