# 143 — The 5-rupee lows were invented, not traded

Measured 2026-09-14. Owner's complaint: *"Check whether the option chain data is
perfect, because high/low mapping has more issues because of it."*

Grades: **[MEASURED]** counted · **[VERIFIED]** observed in code or data. Never
merged.

---

## 0. THE ANSWER

**The real option chain is clean. Something else was writing invented prices into
the same tracker.**

- The live chain from the broker passed every structural check: no ltp nulls or
  zeros, no crossed bid/ask, no negative OI, no duplicate strikes, calls falling
  and puts rising with strike. [MEASURED, 90 legs across three instruments]
- The damage came from `/api/options/analytics`. When Sensibull fails, that route
  builds a **simulated** chain and wrote it into the real SENSEX high/low tracker.
- **163 archived SENSEX day lows** across seven days are prices that no exchange
  ever printed.

---

## 1. WHAT THE DATA SHOWED [MEASURED]

Across 41 days of minute candles, 15 events, every one SENSEX. Each event hit
roughly 12–15 calls **and** 12–15 puts in the same minute, 18–20 of them at exactly
5.00.

| check | result |
|---|---|
| feed-spike bars | 351, all SENSEX |
| of their lows, exactly 5.00 | 249 of 351 |
| other values off the 0.05 tick | **76 of 102** |
| ordinary SENSEX bars off the 0.05 tick | 0.27% |
| in NIFTY or BANKNIFTY | **0** |

A price off the 0.05 tick cannot trade on the exchange. 139.28, 154.22 and 30.37
were computed, not quoted.

Three archived lows, against the clean minimum for the same leg:

```
2026-07-14  SENSEX 76900 PE   saved 5.00   real 284.55
2026-08-07  SENSEX 78700 CE   saved 5.00   real 451.80
2026-09-02  SENSEX 76300 PE   saved 5.00   real 117.60
```

| day | poisoned day lows |
|---|---|
| 2026-07-07 | 22 |
| 2026-07-14 | 25 |
| 2026-07-15 | 23 |
| 2026-07-17 | 21 |
| 2026-07-20 | 24 |
| 2026-08-07 | 25 |
| 2026-09-02 | 23 |
| **total** | **163** |

---

## 2. WHERE THE PRICES CAME FROM [VERIFIED]

`option-analyzer.js`, the simulated chain generator:

```js
calculateTimeValue(strike, spotPrice) {
  ...
  return Math.max(5, baseTimeValue - decay + (Math.random() * 20 - 10));
}
```

An out-of-the-money leg has zero intrinsic value, so its price is exactly **5.00**.
An in-the-money leg is intrinsic value plus random noise, which is why it lands off
the tick.

`server.js`, `/api/options/analytics`:

```js
} catch (sbErr) {
  // Sensibull unavailable — fall back to simulated chain
  optionAnalyzer.initialize(price, 20);
  ...
  ce: _withLegHistory('SENSEX', row.strike, row.ce, 'CE'),
```

`_withLegHistory` calls `_updateOptHL`, the same function the real chain poll uses.
Pattern Signals fetches this route every 30 seconds from five call sites. So every
Sensibull outage stamped a fake chain into the day.

NIFTY and BANKNIFTY have no simulated fallback. That is why neither shows a
single event.

This breaks the charter rule *"Never invent market data"*. Nothing marked the
simulated prices as invented, so every reader treated them as real.

---

## 3. THE FIRST FIX WAS WRONG, AND WHY

The first attempt dropped any price that sat far from both neighbours while the
neighbours agreed. Measured against the archive, it would also have deleted
**69 real bars** in the last ten minutes of expiry days.

On expiry, near-the-money options swing ±50% and back within minutes. On
2026-08-13 at 15:26:

```
SENSEX 77800 CE   158.90 → 81.85 → 165.35
SENSEX 77900 PE    11.10 → 39.40 →   7.85
```

The call fell while the put rose. That is a real spot move, and a filter that
removed it would recreate the problem from `docs/130` in reverse.

**A spot move always pushes calls and puts in opposite directions. An invented
chain knocks them the same way at once.** The rule now requires at least two calls
**and** at least two puts spiking in the same direction, in the same instrument and
minute. With that rule, only 4 flagged bars fall in the final ten minutes, down from
106, and 2026-08-05 15:17 is correctly left alone. On that day the calls fell
241 → 124.8 while the puts rose 414 → 465. Put-call parity puts that at a real
spot drop of about 167 points.

The per-leg filter was removed from the live candle writer the same day.

---

## 4. WHAT WAS CHANGED

1. **The source is cut.** `_withLegHistory` takes `{ write: false }`. All four
   calls in the SENSEX analytics route use it, in the simulated branch and in the
   Sensibull branch. The Sensibull fetcher describes its own data as *"last market
   close"*. SENSEX high/low is still fed by the real poll,
   `INSTRUMENT_META.SENSEX.chainGetter → live.getOptionChain`.
2. **The live candle writer is unfiltered again.** With the invented chain cut
   off, there is nothing left for a filter to catch except real moves.
3. **`spike-filter.js`** finds invented bars across a whole day by the
   calls-and-puts rule, and removes them rather than patching them. A generated
   price has no true value to repair it to.
4. **`bt-hl-audit.js`** removes invented bars before reconciling. Its reconcile
   takes the lower low, so without this `--reconcile --write` would have copied
   the 5.00 lows back into the archive.
5. **`hl-resolve.js`** no longer calls a candle-restored record
   `EXCHANGE_RECONCILED`. Those candles are the tracker's own polls. Only a
   verifier confirmation against an exchange candle earns that tier. The test that
   asserted the old tier was proven wrong by the measurement above and was
   corrected, with the proof written into it.

`test/spike-filter.test.js` covers the invented chain, the real expiry whipsaw,
the one-sided real move, and the cut source. It has 16 assertions.

---

## 5. WHAT IS NOT DONE

- **The 163 archived lows are still wrong on disk.** They were not rewritten. The
  existing reconcile cannot fix them, because it only ever lowers a low. A repair
  needs its own mode: dry run by default, raise only a low equal to a removed
  invented bar, and keep the old value alongside. Writing it into the owner's
  record is a decision.
- **The fix is not running.** The bot needs a restart.
- **Other readers of the simulated chain are untouched.** `optionAnalyzer.initialize`
  is still called from seven other routes, for analytics output only. None of them
  writes the tracker. Any page that shows those routes still shows simulated
  numbers when Sensibull is down, and those numbers carry
  `dataSource: 'Simulated …'`.
- **The Sensibull chain is still a second vendor on the SENSEX analytics page.** It
  no longer writes the tracker. Whether its prices should be shown beside the
  broker's is a separate question.
