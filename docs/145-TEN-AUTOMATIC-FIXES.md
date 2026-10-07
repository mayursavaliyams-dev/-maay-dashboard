# 145 — Ten automatic fixes to option data truth, and what each one found

Built 2026-09-14 from the points in `docs/144`. Suite **155/156**. The one failure
is `capture-coverage`, which depends on an operator action. New test:
`test/data-truth.test.js`, 27 assertions.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed in code, data or a live
call. Never merged.

**Nothing below runs until the bot is restarted.** No archive file was rewritten.
Nothing was committed.

---

## Two findings made while fixing

**1. The SENSEX afternoon engine was scaling its decisions by random numbers.**
[VERIFIED] Its `getGammaBlast` callback ran `optionAnalyzer.initialize()` on
every tick. That builds the simulated chain (`Math.max(5, … Math.random() …)`),
and the resulting blast level multiplied the engine's conviction by up to ×1.4.
`SENSEX_AFTERNOON_AUTO` is on.

**2. Exchange-candle confirmation of an option high or low has never worked.**
[MEASURED] There were 10,220 attempts and 0 successes. The Upstox shim knew only three
index ids and returned empty arrays for every option leg. [VERIFIED live]
Upstox itself returned 385 one-minute candles for NIFTY `NSE_FO|47215` on
2026-09-11, and 177 for SENSEX `BSE_FO|888809`.

---

## The ten

### 1. Repair tool for invented archived lows — dry run only

`node bt-hl-audit.js --repair-invented` finds saved lows that equal an invented bar.
It raises each one to the leg's minimum once invented bars are removed, and keeps
`wasLow`. A second run never overwrites the original value. **[MEASURED] Dry run:**

| day | lows |
|---|---|
| 2026-07-07 | 22 |
| 2026-07-14 | 25 |
| 2026-07-15 | 23 |
| 2026-07-17 | 3 |
| 2026-07-20 | 24 |
| 2026-08-07 | 25 |
| 2026-09-02 | 23 |
| **total** | **145** |

Worst example: 2026-08-07 SENSEX 78500 CE, saved 81.14, real 552.85. **Not
written.** `--write` applies it.

### 2. The reconcile can reach an option leg

`upstox-connector.js`: a securityId containing `|` is passed to Upstox as-is.
`server.js`: the reconcile returns at once on a non-trading day, after 1,894
attempts for one Sunday.

**Not verified:** today's candles come from Upstox's intraday endpoint, which
returned nothing after the close. Past days are verified. Today's candles need a
check during market hours.

### 3. `_withLegHistory` keeps null

All four `|| 0` are removed. A missing LTP is no longer fed to the tracker as 0.

### 4. The watchlist path keeps null

A missing LTP stays null. An unknown previous close no longer reports "no change".
**The invented ±20% circuit band is gone:** a limit the exchange did not send is now
null, not previous close × 1.2.

### 5. `_psFetchAnalytics` keeps null

Rows, spot, PCR, max pain and IV no longer turn missing values into 0.
`atm` still falls back to 0. Both of its readers already start from
`let atm = 0` as their own "unknown", and a null would turn their strike
arithmetic into NaN.

### 6. The warehouse stores "no trade" as null

`warehouse-capture.js`: an ltp, open, high, low, close, prevClose, bid or ask of 0
is stored as null. The smallest option tick is 0.05, so 0 was the vendor saying
"nothing". SENSEX on 2026-09-10 held 6,139 such legs. OI and volume keep a real
0. **Existing files are not rewritten,** because the layer is write-once.

### 7. The simulated chain reaches no screen and no engine

| where | now |
|---|---|
| `/api/options/greeks-matrix` | built from the real chain, with each Greek's source |
| `/api/options/greeks` | built from the real chain |
| `/api/options/top-activity` | 503 `SIMULATED_DATA_REMOVED` |
| `/api/options/iv-analysis` | 503 — its IV percentile was `Math.random()` |
| `/api/options/gamma-blast` fallback | 503 when Sensibull is down |
| `/api/options/analytics` fallback | 503 when Sensibull is down |
| `/api/options/oi-analysis` fallback | 503 when there is no real chain |
| SENSEX afternoon engine gamma | `null`, which gives multiplier 1.0 |

`optionAnalyzer.initialize(` now has **0** calls left in `server.js`.

**Behaviour changes to expect:**
- `command.html` and `command-pro.html` show an error for gamma-blast when Sensibull is down.
- Pattern Signals gets an empty SENSEX chain in that case, instead of a random one.
- The afternoon engine loses its gamma boost. That boost was never based on real data.

### 8. The second vendor is named

The SENSEX analytics response now carries
`priceSource: { vendor: 'sensibull', note: 'last market close …', writesTracker: false }`.

### 9. A ratchet on null-to-zero

`test/data-truth.test.js` counts `|| 0)` and `?? 0)` in code, not in comments,
inside `_withLegHistory` and `_psFetchAnalytics`. The ceiling is 0.

### 10. The chain route cannot crash on a missing LTP

`/api/option-chain-full` called `ltp.toFixed(2)`. A single leg without an LTP threw
an error and emptied the whole response. It now uses null-safe formatting, and each
leg carries `hlTier` and `hlUsable` from `hl-resolve`.

---

## Two of my own assertions were wrong

- **`data-truth` §3** counted a comment that quoted the old `Number(x || 0)`.
  Comments are now stripped, and the pattern is shown to still match real code.
- **`spike-filter` §3** expected four read-only calls in the analytics route. The
  simulated branch stopped calling anything, so two remain. The assertion now
  also checks that the simulated branch is gone.

The §9 ratchet was also set to 0 before the remaining coercions were counted. They
were then counted and removed.

---

## Still needs the operator

1. **Restart the bot.** None of this is running.
2. **Decide on `--repair-invented --write`** for the 145 lows.
3. **Re-register the 08:50 capture task.** The morning is still missed by 118 minutes on average.
4. **Check the reconcile during market hours.** Past-day candles are verified, today's are not.
