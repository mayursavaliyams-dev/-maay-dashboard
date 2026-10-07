# 154 — The stop is now measured on a fresh price, or not at all

2026-09-15. The first item on the open list in docs/145 and docs/135: `stop-loss.js`
existed, and no engine used it. The stop in production was still measured against a
price with no timestamp. This closes that.

---

## 1. THE DEFECT, PROVED BEFORE IT WAS TOUCHED

`execution-engine.js` and `afternoon-engine.js` share the same monitor loop:

```js
let ltp = pos.currentPrice;
try   { ...fetch the chain, set ltp... }
catch (_) { /* use last known */ }
```

When the chain call fails — dead feed, expired token, rate limit — `ltp` keeps the last
value that ever worked, for as long as the outage lasts. The trail, the target and
`ltp <= pos.sl` are then evaluated against a frozen number. The position reports OPEN
with a steady P&L while nothing is measuring it.

The Testing Rule says a change to existing code starts with a characterization test
that fails on the live bug. `test/engine-stale-price.test.js` was written first and run
against the untouched engines:

```
✗ execution-engine.js: the position records the time its price was observed (priceAt)
```

It failed on the first stale-related assertion: the position carried no observation
time at all. That failure is the evidence.

---

## 2. WHAT CHANGED

Both engines, identically:

1. **Every fresh quote stamps `pos.priceAt`.** A failed chain call records
   `pos.lastPriceError` instead of being swallowed.
2. **`stop-loss.freshness()` decides whether the price can be trusted** — a new,
   narrow helper: missing timestamp, future-dated, or older than `maxPriceAgeMs`
   (default 45 s, `MAX_PRICE_AGE_MS`) is `trusted: false` with a reason.
3. **An untrusted price stops the evaluation.** The position is marked
   `PRICE_STALE` with `priceAgeMs`, `priceStaleReason` and `staleSince`; the stop,
   target and trail are **not** evaluated on the frozen number; a rate-limited
   `PRICE STALE — … The stop at N is NOT being measured` is logged once a minute.
4. **In PAPER mode, an unobservable position is closed.** After `stalePaperExitMs`
   (default 180 s, `STALE_PAPER_EXIT_MS`) it exits as `FEED_STALE` at the last known
   price, and the log says that exit is a labelled assumption, not a fill.
5. **In LIVE mode it is not closed.** There is no honest price to close at, and
   inventing one would be a paper-style fill on a real position. It stays
   `PRICE_STALE` and loud, which is what the live supervisor and the operator are
   for. Live is not possible today in any case (docs/130, F1).

`freshness()` was added rather than reusing `evaluate()`, because the loop would have
had to assert a protection state it does not know. `evaluate()` remains the function
for the future live path, where broker-side protection is a real input.

---

## 3. VERIFIED

| | |
|---|---|
| `test/engine-stale-price.test.js` | 12 assertions, both engines: a fresh tick stamps `priceAt`; five minutes of failed polls → `PRICE_STALE` with the age on the position; past the paper window → closed as `FEED_STALE` |
| `test/stop-loss.test.js` | 107 assertions, `freshness()` covered |
| engine suites | halt-invariant, ledger-safety, engine-broker-wiring, order-path-characterization, order-path-chokepoint, live-supervisor, estate-boundary, catch-triage — all pass |
| boot | the server constructs both engines with the new knobs and no runtime error |

The running bot on port 3000 was not restarted; the change takes effect on the next
restart, in paper mode, where it can only close an unobservable paper position.

---

## 4. WHAT THIS DOES NOT DO

- It does not place a broker-side stop. That needs a connector with a stop order
  type (docs/135 §1). Until then every stop is software, and this change only makes
  the software stop honest about when it is blind.
- It does not retry the feed or switch sources. It reports.
- `priceAt` is not persisted. A position restored after a restart has no
  observation time until its first fresh tick, and is treated as stale until then —
  which is the correct reading of an unknown age.
