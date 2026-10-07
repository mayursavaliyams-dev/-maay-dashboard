# EMA 9/21 CE/PE scanner — Steps 4, 5, 6: option pick, live page, paper book, daily report

Status: **code complete, tested offline (221 assertions over 3 suites).** The live run needs these, in order:

1. the owner's Dhan token (already the bot's own)
2. `node tools/ema-scanner-install.js --apply` (the protected mount — docs/EMA-SCANNER-05)
3. a restart

Nothing was committed or pushed.

## Files

| File | Step | What it does |
|---|---|---|
| `ema-scanner/options.js` | 4 | Picks the expiry (rolled at ≤ 2 days left) and a listed strike (ATM / 1ITM / 1OTM). Lot comes from NSE and Dhan, which must agree. One Dhan quote of the contract gives bid, ask, volume and OI. IV comes from the bot's chain sweep with its age. Also checks liquidity (spread ≤ 5%, volume ≥ 500 contracts, unit unverified — D9) and does paper sizing (₹25,000 per trade, max 2 lots, SL −30% and target +60% on premium). Charges are estimated (E1). |
| `ema-scanner/index.js` | 5 | The live loop (D1 hybrid), 5 GET routes, SSE push (D2), card persistence, the report, and the equity tail file. |
| `public/ema-scanner.html` | 5 | The page, in Gujarati. It shows ELIGIBLE picks with ₹ amounts, every crossing with its gates, the paper positions and the report. Data age is shown as STALE. There is no order button. |
| `tools/ema-scanner-install.js` | 5 | Applies or reverts the protected mount (check / `--apply` / `--revert`). |
| `ema-scanner/paper-book.js` | 6 | Enters at the ASK and exits at the BID. Exits: SL, target, reverse cross, 15:15 square-off. With no bid, the exit is an estimate or UNRESOLVED. Limits: 5 open, 1 per symbol. Saved with safe-write. |
| `ema-scanner/report.js` | 6 | Measures every cross, in any state, 3 and 6 bars later, and writes the daily report as JSON plus Gujarati markdown. |

**Existing files touched (registration only):**
- `public/js/rail.js`: 1 nav line.
- `test/testing-rule.test.js`: 3 GOVERNED lines.
- `.gitignore`: `data/ema-scanner/`.
- `server.js`: **not touched**. See the approval package.

## Routes (all GET)

| Route | What it returns |
|---|---|
| `/api/ema-scanner` | status, warm-up, health, STALE age, today's cards, the paper book and the honesty lines |
| `/api/ema-scanner/stream` | SSE: `status` every poll; `card`, `exit`, `report` and `warmup` when they happen |
| `/api/ema-scanner/symbol/:sym` | indicator values per timeframe, plus that symbol's cards |
| `/api/ema-scanner/report?day=` | the written report, or a live one for today (marked "not final") |
| `/api/ema-scanner/config` | the configuration in force (read-only) |

## The live loop (every 10 s)

1. **Warm-up in the background.** Each symbol goes one at a time through dhan-history's paced chart lane: 1-min history plus daily bars.
   - For 210 stocks this is about 15 minutes after boot. Until a symbol is warm it is not scanned.
   - With no token it tries once and pauses for 10 minutes.
2. **Quotes.** One quote call for stocks and one for indices build the forming minute. These are sampled bars, used for screening only.
3. **At each 3-minute boundary:**
   - The stocks whose EMA9/21 are within 0.5 ATR (or already crossed) are chosen, closest first, at most 20.
   - Their exact Dhan 1-min bars are re-read.
   - Only those are evaluated. **A sampled bar never makes a signal.**
4. **ELIGIBLE → pick → paper position.** Any cross exits the opposite position on the same symbol and timeframe.
5. **Marking.** Open positions are marked every poll from one NSE_FNO quote call.
6. **At 15:40:**
   - The report is written. A restart later that day does not overwrite it.
   - The equity 15:15–15:29 minutes built from quotes are saved to `tail/<day>.json`. The next warm-ups add them back, which closes the tail gap from Step 2 going forward. They are sampled bars, and the file says so.

## Measured in the offline test (a fake broker with Dhan's measured rules)

This is from a fake broker: 3 stocks, 1 index, and 10 days of history. It proves the plumbing works. **It says nothing about profit.**

- **Crossings:** 22 in all — ELIGIBLE 6, WATCH 2, BLOCKED 14.
  - Every CCC card was blocked by the ban list.
  - Every card was decided on exact bars.
- **Paper:** 5 positions closed, 1 rejected, none left open after 15:15.
- **Files and restart:** the report, tail file and paper book were written. A restart at 16:00 reloaded all 22 cards and kept the report.
- **Speed:** the whole day of 2,340 ticks took about 4 s, after one fix — see the next point.
- **Fix made:** `candles.istParts` date formatting took 90% of the CPU. It is now cached per day, which took the day from 54 s to 4 s.

## Honest limits

1. **No measured edge** (PF 0.94). The paper book and the "3 / 6 candles later" table are the measurement; the page and every report say so.
2. **Charges rates are unknown** (E1). Net ₹ is an estimate.
3. **Volume and OI units:**
   - Option volume unit: unverified (D9).
   - Futures OI: not built in the scanner. Its place is kept "beside" the score, and it stays UNVERIFIED until F4 is measured.
4. **IV** comes only from the chain sweep. A sweep older than 20 min shows "—". No model-based IV was invented.
5. **Cards survive a restart; the signal engine's cooldown memory does not.** After a restart, a same-direction cross within 3 bars could appear once more. A real restart hits this rarely, so it is written down here rather than hidden.
6. **Positions:** the paper book exposes the `positions-book` shape (`status().openPositions`). Wiring it into `/api/positions` needs a second protected edit (`_positionsBookAll`). That is left out on purpose and is not claimed.
7. **The original prompt's exact Step 3–6 numbers were not available in this session.** Every number is in `config/ema-scanner.json`.
