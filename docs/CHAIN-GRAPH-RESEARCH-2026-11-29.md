# Chain-to-chain research: published evidence and the big-event catalogue (29-11-2026)

This is a web research summary done for the 2001→ chain-graph backtest (see [CHAIN-GRAPH-PLAN-2026-11-29.md](CHAIN-GRAPH-PLAN-2026-11-29.md)).
Flags: **V** = checked against a source; **M** = from memory, not re-checked. Check every M row against our own NSE closes before using it as a tag.

## A. What published studies say

| Link | Evidence | What the bot must do |
|---|---|---|
| US → India | Nasdaq/S&P daytime returns Granger-cause Nifty's **overnight gap**, one way only (NSE WP, 1999–2001). There is no long-run cointegration (2010–18). The S&P–Nifty correlation is high in only 9 of 15 years and is falling (DCC). Short spikes occur (0.68 in Jul 2022). | Measure the **open gap** and the **open→close** move separately, on rolling windows. |
| Asia → India | There is no long-run cointegration. Weekly BSE responds to up to 2 lags of the Hang Seng, with stronger tail dependence. India→Asia volatility transmission exceeds India→US/UK. | Use Asia as a same-day signal, mostly in the tails. |
| Commodity → sector | An RBI WP (01/2023) finds co-exceedances of 10 sector indices on extreme crude moves. The response is asymmetric: falls hit harder, mostly in bear regimes. There is **no study specific to OMCs**, no LME→Nifty Metal study, and only an AUM (not price) correlation for gold→Muthoot/Manappuram. | Our own measurement is the evidence. Test asymmetry and regime. |
| Global peer → India | Accenture → Indian IT follows the **guidance/bookings change**, not the headline beat. The H-1B fee (22-09-2025) took Nifty IT −2.95%. There is no academic study of US generics → Indian pharma or global steel → Indian metals. | Peer links are event-driven, not a constant beta. |
| ADR ↔ NSE | Older data (to ~2013) shows ADRs leading, with premiums up to 39% for Infosys and capital controls blocking arbitrage. 2025–26 sources suggest price discovery has moved onshore. | Treat it as a regime change around 2020. |
| India → abroad | There is no India→US return spillover. INDA/EEM overnight moves are mostly S&P beta, with overreaction (Levy & Lieberman 2013). | Net abroad targets of the S&P 500 (done). Do not claim India IT → Accenture without evidence. |
| Crisis / tails | Contagion and tail dependence rise sharply in crises: 2008, and COVID (tail dependence >0.6–0.8). RBI's spillover index hit records in 2020 and from 2022. | **Show big-event days separately** (done), and use tail measures (z ≥ 2). |

Key sources:
- [NSE WP 39](https://nsearchives.nseindia.com/content/research/Paper39.pdf)
- [RBI WP 01/2023](https://website.rbi.org.in/documents/87730/30842423/WPS1_120120231391a0e003fc4b57aa6613713df5cbc6.pdf)
- [Levy & Lieberman 2013](https://ideas.repec.org/a/eee/jbfina/v37y2013i5p1412-1421.html)
- [MDPI 2025 copula](https://www.mdpi.com/1911-8074/18/9/498)
- [RBI Bulletin spillover index](https://www.rbi.org.in/Scripts/BS_ViewBulletin.aspx?Id=22993)
- [NIPFP ADR WP](https://www.nipfp.org.in/media/documents/wp_2010_71.pdf)

## B. Big events 2001–2026 (catalogue for tagging; close-to-close unless noted)

| Date | Event | Chain | Index (close) | Flag |
|---|---|---|---|---|
| 17-09-2001 | 9/11 aftermath | US → global risk-off → FII | Sensex −5.27% | V |
| 17-05-2004 | Election shock | domestic policy → FII | Sensex ≈ −11% (sources conflict) | V/M |
| 18-05-2006 | EM selloff | commodity/EM unwind → FII | ≈ −6.8% | V pts |
| 21-01-2008 | US recession fear | subprime → global → margin calls | ≈ −7.4% | V pts |
| 24-10-2008 | Global crash | credit freeze → FII outflow | ≈ −11% | V pts |
| 07-01-2009 | Satyam fraud | governance → IT/realty | −7.25% | V |
| 18-05-2009 | UPA majority | political certainty | ≈ +17% (circuit) | V |
| 16-08-2013 | Rupee > 62 (taper) | Fed → INR → banks | −3.97% | V |
| 24-08-2015 | China devaluation | China → commodities → FII | ≈ −5.9% | V |
| 24-06-2016 | Brexit | UK → global → INR | −2.24% | V |
| 09-11-2016 | Demonetisation + Trump | domestic + US | close ≈ −1.2% (intraday −6%) | V/M |
| 20-09-2019 | Corporate tax cut | fiscal | +5.32% | V |
| 09/12/16/23-03-2020 | Oil war, pandemic, lockdowns | crude + COVID → global | −5.2 / −8.2 / −8.0 / −13.2% | V |
| 24-02-2022 | Russia–Ukraine | war → Brent → global | −4.72% | V |
| 27-01-2023 | Hindenburg / Adani | short-seller → Adani → PSU banks | −1.45% | V |
| 04-06-2024 | Election short of majority | policy → PSU | −5.74% | V |
| 05-08-2024 | Yen carry unwind | BoJ → JPY → Nikkei −12% → global | ≈ −2.7% | V |
| 07-04-2025 | US tariffs, HSI −13% | US → China → metals | −2.95%, Metal −6.75% | V |
| 12-05-2025 | India–Pak ceasefire + US–China truce | geopolitics + trade | +3.74% | V |
| 22-09-2025 | H-1B $100k fee | US policy → IT | Nifty IT −2.95% | V |
| 02-03-2026 | US–Israel strike on Iran | war → crude → OMC/aviation | ≈ −1.3%, IndiGo −6% | V |
| ~08-04-2026 | Iran–US ceasefire | crude drop → relief | +3.95% | V |

The full 47-row list (with sources) is the agent report quoted in the owner reply of 29-11-2026. The bot's own big-day list (F&O market ±3%) is computed from bhavcopy in `/chain-graph.html`.
