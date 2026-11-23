# Data sources — what each part needs and where it comes from

All data comes from what the bot already has (Dhan WS ticks, Dhan REST candles, instrument master,
NSE bhavcopy history in data-s3). The kit itself makes **zero** network calls.

| Kit input | Used for | Source in the bot | Rule |
|---|---|---|---|
| Today's closed 1-min bars (o,h,l,c,v) per stock | All features, states | ws-bars (built from Dhan WS ticks); REST candle as reconcile | Closed bars only; a bar is closed when the next bar starts or REST confirms |
| Prior 20 sessions of 1-min bars per stock | noise sigma (14), relVolume (20), RVOL5 (14) | data-s3 1-min store (2017+) or bot's own cache | Load once at 09:00; never include today |
| Prior 15 daily bars (h,l,c) | ATR14 Wilder | NSE bhavcopy / Dhan daily | Prior completed days only |
| Option 1-min bars (o,h,l,c,v,oi) for ATM±1 trade side | multipleFromLow, volumeSpike, optionsConfirm | WS ladder (ATM±3) + reaction-ladder | `oi` may be null → "OI-less" label, never 0 |
| Prior 10 sessions of the same strikes' 1-min bars | volumeSpike baseline | data-s3 options 1-min (2020+) | Same time-of-day window |
| NIFTY 09:15–09:20 candle | C1 context filter | existing index bars | — |
| Sector map | sectorShare, sector alert | config (NSE sector of each F&O stock) | Static file, reviewed monthly |
| Instrument master (strike list, expiry, lot size) | ATM strike, contract name, verifier | existing instrument registry | Point-in-time |
| Bid/ask, last trade time | verifier LTP band check | Dhan quote (WS depth) | — |
| REST close sample (5%/min) | verifier WS vs REST check | Dhan REST candles | Counts toward bot budget |

**Budget:** the kit adds no calls. The only extra calls are the verifier's 5% REST sample and the
SNAPSHOT refresh of low-priority option rows (≤ every 60 s) — both inside the bot's 50,000/day.

**Secrets:** the kit never reads `.env` or tokens. All broker access stays in the existing connector.

## Checked against Dhan's real instrument master (18 Nov 2026)
- F&O stocks (OPTSTK underlyings): **218**. Stock option expiries listed: 2026-11-23, 2026-12-29, 2027-01-25.
- **November expiry is Monday 23 Nov 2026** (not the last Tuesday, 24 Nov) — so never compute expiry by
  weekday; always take it from the master (`instruments.expiries`). January expiry is also a Monday (25 Jan 2027).
- Strikes per stock (nearest expiry): 20 to 140 (median 70). Lot sizes: 20 to 71,475.
- ATM±3 CE+PE for all 218 stocks, one expiry = 3,051 contracts; + 218 spot = 3,269 → fits one WS connection
  (5,000). Two expiries + spot + futures ≈ 6,540 → needs the dynamic subscription manager (priority tiers),
  OR a 2nd WS connection (Dhan allows 5 per user; a 6th disconnects the first with code 805).
- Dhan DISPLAY_NAME looks like "AMBUJACEM 23 NOV 290 CALL"; the dashboard shows the broker-chart format
  "AMBUJACEM 23 NOV 2026 CE 290.00" via `contractName()`. Subscriptions always use SECURITY_ID.
- `test/master-sample.csv` is a small real extract (AMBUJACEM, RELIANCE) used by the tests.
