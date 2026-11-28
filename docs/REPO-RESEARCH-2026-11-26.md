# Research of 6 downloaded repos — 2026-11-26

Owner asked: should the 4 (actually 6) downloaded repos be set up in the bot?
The repos came from C:\Users\MAYUR\Downloads\GIT and were extracted to research/repos-20261126/.
Two of the zips were byte-identical copies:
- fkh786-BlockRadar = BlockRadar-main
- rahulkrbcs-hue-nse-fno-scanner = nse-fno-scanner-main

The review only read files. No repo code was run, nothing was installed, and the bot was not changed.

| Repo | What it is | Safety | Overlap with the bot | Score | Verdict |
|---|---|---|---|---|---|
| NSE-FNO-Data-bank | 1,632 NSE F&O bhavcopy zips, 2020-04-13..2026-11-23 (1.3 GB) plus a 292-line Node downloader. Sample zips test OK | Only calls NSE archive hosts | Needed: bt-data/bhav-stocks is absent on the new PC | 8 | USE THE DATA: rebuild the stock-option history offline with 0 NSE calls |
| tej-bazaar | Python pipeline for corporate actions (NSE parser + factors), back-adjustment, 2010-2026 holidays, Black-76 greeks, unusual-activity z-scores | 434 tests; publishes to HuggingFace/R2 (needs tokens); hard-deletes data; uses BSE TLS impersonation | Fills the event-db gap (337 SUSPECT_RAW_GAP rows, empty corporate_action table); holidays only cover 2026 | 7 | PORT 3 parts to Node: corp-action parser + factors, holidays 2010-2025, Black-76 |
| indian-market-data | Python URL registry for 51 NSE datasets | No tests; no telemetry | Most of its feeds are already fetched in Node | 4 | Take URLs only: the PR zip (bc/AN/BM), NSE_FO_contract (lot sizes), sec_bhavdata_full |
| BlockRadar | Python app: order-block/liquidity-trap scorer with multi-broker support | No orders; credentials stored in plain text; needs its own Dhan token; hard-deletes data | Large overlap: smart-money.js, paper-books, alerts | 4 | Do not install. Ideas to backtest: trap rule, choppy filter, stock→option plan conversion |
| candL | FastAPI + DuckDB + React EOD analytics | Fetches without throttling; uses Yahoo; no licence | Participant OI and delivery are already in the lake | 3 | Skip. Keep only formula ideas (cost of carry, quadrant) |
| nse-fno-scanner | Browser page, 9-factor score | Requests go through public CORS proxies plus Yahoo (data-integrity risk); has bugs | The bot's bhav/OI pipeline is better | 3 | Skip. Ideas only: Camarilla, VCP, Turtle Soup (backtest first) |

Next steps, in order. None of these is approved yet; each needs the owner's OK.
1. Point bt-bhav-stocks.js at the Data-bank zips as a local source. Rebuild bt-data/bhav-stocks with 0 NSE calls.
2. Port tej-bazaar's corporate-action parser and factors into event-db, using the NSE corporate-actions page, chunked and cached. Fill corporate_action and settle the SUSPECT_RAW_GAP rows. The ladder check remains the verifier.
3. Add holidays 2010-2025 to config/market-holidays.json after checking them against bhavcopy dates.
4. S3 backtests of the BlockRadar trap/choppy rules and Camarilla/VCP. These are ideas only.
