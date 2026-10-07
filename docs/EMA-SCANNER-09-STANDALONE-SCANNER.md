# EMA 9/21 — scanner only (standalone), 2026-09-26

The owner asked for **only the scanner**: "tame mane only scanner banavi apo — baki hu joish". This is that.

## Start

- Double-click `EMA-SCANNER.bat`, or run `node tools/ema-scan/server.js`.
- Then open **http://localhost:3100** (the .bat opens it by itself).
- It needs **no** `server.js` change. It runs next to the bot or without it.

## What it shows

- Every EMA 9/21 cross on **closed** 3/5/15-min bars, for all F&O stocks in Dhan's map plus NIFTY and BANKNIFTY.
- For each cross:
  - its state: ELIGIBLE / WATCH / BLOCKED
  - the 0–100 checklist score
  - for ELIGIBLE crosses: the matching **stock option** — ATM strike, expiry, bid/ask, LTP, lot, 1-lot ₹ and spread %
- **Alerts:** a beep, and an optional browser notification on each new ELIGIBLE cross.

## What it does not do

- No paper book, no report and no order code (`scannerOnly: true` in the mount).
- The decision stays with the owner.

## How it differs from the bot-mounted scanner

| Topic | Standalone scanner |
|---|---|
| Unknown F&O ban list | Shown as "?" (warn), not blocked. A **known** ban still blocks. |
| Results / event calendar | Not available standalone, so it is shown as "?". |
| Lot | Taken from Dhan's contract master. |
| Port | 3100 (`EMA_SCAN_PORT`), so it does not clash with the bot's port 3000. |

## Token and rate

- **Token:** uses the bot's existing Dhan token through `dhan-auth`. It never asks for, prints or stores one.
- **Quotes:** 1 call per 1.2 s on the `quote` lane, every 10 s.
- **Candles:** read through `dhan-history`'s chart lane.
- **Sharing limits:** if the bot runs at the same time, both processes share the account's rate limits. Any 429 is counted at `/api/ema-scan/quote-stats`.
- **Warm-up:** about 15 min for all stocks. It may start on a weekend, so the scanner is ready by Monday 09:15. With no token it pauses for 10 min and shows why.

## Checks done in the cloud workspace

- **Tests:** all 3 suites pass — 79, 59 and 82 assertions.
- **Server started without a token:**
  - the page loads
  - `/api/ema-scanner` answers with `scannerOnly: true` and no paper book
  - warm-up stops after one attempt with "Dhan token unavailable"

**Not verified here:** a live market session with the real token. Run it on the PC on a trading day.
