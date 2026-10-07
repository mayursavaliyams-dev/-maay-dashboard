# 182 — The last of Upstox, the engines checked, and twelve years of expiries

Date: 2026-09-25 · Status: built and measured; the live fixes are **waiting for a restart** · Orders: still impossible.

Four things were asked for: clear out what remained of Upstox, do all of it on Dhan, make the running
strategies work properly, and backtest 1200 expiries. This is what each of them turned out to be.

---

## 1. What was still on Upstox, and what it is on now

docs/181 §9 left four dependencies standing. Three are closed here; the fourth is deliberate.

| Path | Was | Is now |
|---|---|---|
| ORB scanner — 1-min equity candles **inside the live server** | Upstox `/historical-candle` | `dhan-history.js`, selected by `ORB_SOURCE` |
| ORB scanner — the 210-stock quote poll | Upstox `/market-quote/quotes`, 250 keys per URL | `DhanConnector.quoteBatch()`, **the whole universe in one request** |
| `tools/resolve-news-flags.js` — daily candles | Upstox | `dhan-history.daily()` |
| `bt-fetch-1min.js` — index minute history | Upstox | `dhan-history.intraday()` |
| Instrument Registry drift check (`preflight-registry.js`, `preflight.js`) | Upstox `/option/contract` | `dhan-contracts.js`, Dhan's public scrip master |
| Credential preflight | graded Upstox only | **grades Dhan too**, in two scopes |
| `upstox-connector.js`, `stock-chain.js` | — | kept on purpose as the rollback path |

The ORB scanner mattered most: it runs in the live server and it was still reading from a broker whose
token the operator is no longer renewing. It had 1,620 successful Upstox calls this morning and zero
failures, so nothing looked wrong — which is exactly the shape of a dependency that breaks on the day
the token lapses, not before.

**One request instead of many.** Dhan takes up to 1000 instruments per quote call. Measured: the whole
210-stock universe came back in **one call, 265 ms, all 210 answered, every field the scanner reads
present**.

### Two things the source does not have, found by asking rather than assuming

**Dhan's intraday series for an equity ends at 15:15.** The session runs to 15:30.

> **Corrected 2026-09-25, same day, by measurement — see docs/184 §3.** This is not a
> permanent property of the feed. RELIANCE returned the full 375 bars (09:15-15:29) on
> every day up to 2026-07-30 and 360 bars (09:15-15:14) on every day from 2026-08-03.
> The truncation began in August 2026 and affects equities only; the index is complete
> on the same days. Equity minute data older than that is whole.

| RELIANCE, 2026-09-24 | bars | last bar | covers to |
|---|---|---|---|
| 1-minute | 360 | 15:14 | 15:15 |
| 5-minute | 72 | 15:10 | 15:15 |
| 15-minute | 24 | 15:00 | 15:15 |
| 60-minute | 6 | 14:15 | 15:15 |

Four intervals, one boundary — so it is the data, not a bar-count cap. TCS is the same, and so are
2026-09-15, 09-08 and 08-20. The **index** series is complete: NIFTY returns 375 bars, 09:15 to 15:29.

What the missing quarter hour costs, on that same RELIANCE day: **4.4% of the day's volume**, ₹1.70 of
the close — and **the day's low**, 1219.20, which happened inside it and is simply not in the intraday
series (its lowest is 1219.50). Anything that needs a whole equity day must therefore come from
`dayOHLC()`, which reads the daily endpoint and is correct. ORB is untouched by this: its opening range
is 09:15–09:18 and it squares off at 15:15, which is exactly where Dhan's data stops.

**Dhan's `toDate` is exclusive on the daily endpoint.** Asking for 2026-08-25..09-24 returned a last bar
of 09-23, and 09-24 was a full trading day. An off-by-one at the end of a range shortens a study without
ever failing. `dhan-history.js` asks for one day more than the caller wants and trims.

**And a range wider than about five days is refused as a RATE error.** 09-01..09-05 returned 1500 bars;
08-01..08-31 answered `429 Too many requests` and left the next call refused as well. A caller reading
that at face value would slow down and get the same answer for ever. The module cuts the range into
windows the endpoint accepts. Measured after the fix: a 15-day span returned **11 trading days, exactly
375 bars each, no refusal**.

### The registry now agrees with the broker the bot actually uses

`npm run preflight:registry`, against Dhan's own master:

```
  ✓ NIFTY       lot 65,  tick 5, step 50,  WEEKLY_AND_MONTHLY (4010 contracts)
  ✓ BANKNIFTY   lot 30,  tick 5, step 100, MONTHLY            (2342 contracts)
  ✓ SENSEX      lot 20,  tick 5, step 100, WEEKLY_AND_MONTHLY (3038 contracts)
  ✓ FINNIFTY    lot 60,  tick 5, step 50,  MONTHLY            (1122 contracts)
  ✓ MIDCPNIFTY  lot 120, tick 5, step 25,  MONTHLY            (1550 contracts)
  ✓ BANKEX      lot 30,  tick 5, step 100, MONTHLY            (658 contracts)
  registry agrees with the broker on all 6 instruments
```

Every value the registry has asserted since 2026-07-09, confirmed by a **second, independent broker**.
The check also needs no token now, which retires the old outcome where an unset token quietly downgraded
it to a warning.

### The credential check grades Dhan, and learned a lesson on its first run

Dhan was added to `preflight-credentials.js` with two scopes reported separately, for the reason the
Upstox branch already carried in writing: a credential that works for half its job is not ready.

**Dhan: READY on both — market data and account.** This is worth noting beside docs/141: Upstox's account
APIs are all 401 because of its static-IP rule, and Dhan's are not. Reconciliation becomes possible again.

The first run of the new check met an HTTP 429 — the live bot and the check share one account — and the
classifier duly told the operator to *"replace the value in .env"*. That advice would have destroyed a
working credential to fix a queue. A rate limit is now classified as `UNREACHABLE / RATE_LIMITED`, which
says the credential **was not judged**, and a test asserts it can never be graded REJECTED for that cause.

---

## 2. Four faults in the running bot

Found by reading the log of the live process rather than by running tests.

### 2.1 SENSEX was halted for a 96% drawdown that never happened

`/api/engine/status` reported `halted: true, reason: DRAWDOWN, drawdownPct: 96`, against
`peakEquity 2,500,000` and `currentEquity 100,000`.

```
.env                    CAPITAL_TOTAL = 2500000   → peak equity initialised to 25,00,000
config-overrides.json   CAPITAL_TOTAL =  100000   → setConfig lowered capital to 1,00,000
```

No trade happened between those two lines. The engine compared a peak recorded on one capital base with
equity on another, called the gap a drawdown, and refused to arm — permanently, because the halt is
durable by design (ADR-003).

Peak equity measures **performance**. Adding or removing capital is a deposit or a withdrawal: it moves
the peak by exactly the rupees it moves the equity. `_rebaseCapital()` carries the peak with the base, so
the **distance** between them — a drawdown someone actually suffered — survives, and one manufactured by
editing a config file cannot exist. Proven three ways:

| | result |
|---|---|
| 25,00,000 → 1,00,000 with no trades | halt clears; peak follows to 1,00,000 |
| a real 30% loss | still `DRAWDOWN` |
| a ₹50,000 real drawdown, then a withdrawal | the ₹50,000 survives the rebase and still halts |

### 2.2 Forty writes lost to Windows

`EPERM: operation not permitted, rename`, 40 times in one session, including
`[strangle] IV save failed` — a real measurement thrown away. On Windows the atomic rename fails while
any other handle holds the destination: a scanner, the indexer, one of our own readers. It is transient;
the lost write is not. `safe-write.js` now retries the attempt (EPERM/EACCES/EBUSY only, ~150 ms bounded,
still throwing at the end so a caller fails closed). The rename is no less atomic; only the attempt repeats.

### 2.3 Prices from contracts that never traded

Measured on the live SENSEX chain: **346 legs, of which 144 had volume 0 and open interest 0** — nobody
traded them and nobody holds them — yet **143 of those carried a "last price"**, and every one was
reported to the UI with `chng: 0`, which reads as *"it did not move today"*.

Some are not even prices. SENSEX 67700 CE came back at **76,693.36** with the index at 73,628. The tick
guard caught that one because 76,693.36 is not a multiple of 0.05 — which is luck, not protection:
68000 CE at 6,910.15 is on the tick and would have become today's high for a contract that never traded.
This is docs/143 ("the 5-rupee lows were invented") arriving through a different broker.

`_updateOptHL` now refuses a price when the leg's session volume is a **known** zero. Null volume is not
zero volume — an unknown must not refuse a real print — and the refusals are counted and exposed as
`untradedRefused`, beside `offTickRefused`.

### 2.4 Our own queue reported as a broker outage

Nine `chain: probe chain timed out after 6000ms`, each flipping the banner to
**"Data source DEGRADED (dhan)"**. Nothing was wrong with the feed. Dhan allows one option chain every
3 seconds, the 210-stock sweep holds that lane, and the watchdog gave a probe 6 seconds for a turn that
can take 40.

The watchdog exists to catch **stale** data, and "is the chain fresh?" is answered by when a chain last
arrived — not by forcing another request into a queue we filled ourselves. A probe timeout now consults
`DhanConnector.lastChainAt()` and only calls the feed degraded when nothing has arrived for three
minutes. A broker that has genuinely stopped answering still shows up, three minutes late at worst.

---

## 3. What the running strategies actually are

Six engines are enabled. Their own ledgers, read this morning:

| Engine | State | Its own record |
|---|---|---|
| `strangle` | ON, paper | IV rich on all three indices (NIFTY 83rd pct, SENSEX 70th, BANKNIFTY 90th) |
| `signal-paper` | ON | 64 trades, **76.6% win, +₹26,334** |
| `gamma-blast` | ON, paper | 13 trades, 30.8% win, **−₹3,927, PF 0.55** |
| `trend-ride` | ON, paper | 91 trades, 22% win, **−₹5,307, PF 0.29** |
| SENSEX directional (`engine`) | auto OFF, **was falsely halted** — see §2.1 | — |
| `ai-agents`, `pattern-signals` | ON | not on the status paths tried here |

The four mechanical faults above are fixed. But two of these engines are **net losers by their own
records**, and no amount of correct plumbing changes that: `trend-ride` has a profit factor of 0.29 over
91 trades and 28 days, and `gamma-blast` 0.55 over 13. Making a strategy "work perfectly" cannot mean
making a negative edge positive. The honest options for those two are to keep them paper-only as
forward-tests, or to stop them. That is a decision for the operator, not a bug to fix.

---

## 4. Twelve years, four indices, 1,329 expiries

### 4.1 The data

The repo already held 2,959 days of NSE bhavcopy — but **NIFTY only**, because the fetcher filtered the
file down to NIFTY rows and deleted the archive. 480 NIFTY expiry dates is not 1,200.

`bt-bhav-history.js` now takes `BHAV_SYMBOLS` (default unchanged: NIFTY alone, into `bt-data/bhav`), and
a fresh twelve-year pull was made for four indices into `bt-data/bhav-multi`:

```
2014-09-01 → 2026-09-24 · 2,965 day files · 671 UDiFF + 2,289 legacy · 184 holidays · 0 errors
1,26,00,000 option rows · 1,422 symbol-expiry pairs · 1,329 that resolved inside the archive
```

Two things it had to get right that the old code could not:

- **The symbol is a column, not a substring.** `/,NIFTY,/` happened to be safe for one symbol; for a set
  it would have swept in `NIFTYNXT50` and equity rows. Column 7 does not have that problem.
- **Each index needs its own underlying close** for the legacy era. NSE renamed the whole family from
  "CNX …" to "Nifty …" in late 2015, and there are near-misses that must not match — "Nifty Financial
  Services 25/50" beside "Nifty Financial Services". The four names were **read out of the archive**, not
  guessed. Result: **0 days missing an underlying**.

### 4.2 The rule

Sell a strangle 1.5% out of the money at the **close** two sessions before expiry, with strikes chosen
from that same close; hold to expiry and settle at intrinsic against the underlying's settlement close.
No stop, no target, no adjustment — this measures the raw premium edge, and adding a stop would mix two
measurements. Everything is in **premium points per unit**, because NIFTY's lot has been 25, 50, 65 and
75 over this period and the legacy files do not carry it at all.

### 4.3 The first answer, and why it was wrong

| | trades | win% | mean % of index | PF |
|---|---|---|---|---|
| MIDCPNIFTY | 168 | 90.5 | **3.83%** | **51.6** |
| FINNIFTY | 223 | 86.1 | 0.91% | 9.6 |
| BANKNIFTY | 484 | 83.5 | 0.15% | 1.9 |
| NIFTY | 450 | 86.7 | 0.07% | 1.7 |

A profit factor of 51 is not a market. **The bhavcopy prints a settlement price for contracts that never
traded**, and MIDCPNIFTY's far strikes are exactly that. Re-reading the same 1,325 expiries with both
legs required to have non-zero volume on the entry day:

| | trades | win% | mean % of index | PF |
|---|---|---|---|---|
| MIDCPNIFTY | 98 | 83.7 | **0.10%** | **1.81** |
| FINNIFTY | 197 | 84.8 | **0.10%** | **1.87** |
| BANKNIFTY | 484 | 83.5 | 0.15% | 1.94 |
| NIFTY | 450 | 86.7 | 0.07% | 1.70 |

NIFTY and BANKNIFTY do not move at all — they were always liquid. MIDCPNIFTY's edge falls by **97%** and
FINNIFTY's by 89%. Almost all of the headline was **a price, not a trade**. It is precisely the defect
§2.3 fixed in the live feed, wearing a twelve-year costume, and it is the reason the tradeable set is
what everything below is graded on.

### 4.4 The answer

**1,229 tradeable expiries, 2014–2026, four indices.**

```
per-expiry Sharpe      0.1633     skew -1.84, kurtosis 28.7 — not a bell curve, and the gate is told so
probabilistic Sharpe   100%       the true Sharpe is above zero
DEFLATED Sharpe        99.93%     after charging for all 16 grid variants tried
verdict                PASS (edge real @95%)   benchmark to beat: Sharpe 0.0517
walk-forward           20 rolling out-of-sample folds, 1,000 expiries, OOS Sharpe 0.163, OOS win 84.3%
purged 5-fold          0.209 · 0.203 · 0.158 · 0.185 · 0.127   (mean 0.176, spread 0.034)
```

The out-of-sample Sharpe equals the in-sample one to three decimals, and all five purged folds are
positive. This is as clean a pass as this harness gives.

**And the price of it:**

```
deepest drawdown    19.67% of the underlying, bottoming at the 2020-03-26 expiry
                    = 15% of everything the strategy ever made, in one hole
longest losing run  6 expiries in a row, ending the same day
```

| move into expiry | expiries | win% | mean points |
|---|---|---|---|
| under 0.5% | 419 | 100 | +109 |
| 0.5–1% | 324 | 100 | +99 |
| 1–2% | 378 | 92.6 | +125 |
| 2–3% | 127 | 26.0 | +1 |
| **3% or more** | **77** | **15.6** | **−232** |

The 100% win rates are a tautology, not a finding: if the index barely moves, an out-of-the-money
strangle cannot lose. The finding is the last row — **5.8% of expiries take back a third of everything**,
and March 2020 is what that looks like when the losses arrive consecutively.

### 4.5 What this does not say

- **It is not a live result.** It is the bhavcopy's closing prices. A real fill is worse: the bid-ask on
  an index option two sessions from expiry is not zero, and none of it is modelled here.
- **Brokerage is excluded from the points**, because a flat ₹20 per order cannot be expressed per unit
  without a lot size and the legacy files have none. In the 346 expiries whose files do carry one, it was
  **9.85% of the result** — not a rounding error.
- **The grid is printed in full on purpose.** "5 sessions before expiry" shows the best mean of any cell.
  That is what 16 variants looked at with one eye looks like, and it is the reason the deflated Sharpe
  charges for all 16 rather than grading the winner.
- **Nothing here says to trade it.** The bot still cannot place an order.

---

## 5. Tests

`npm test` — 189 suites.

| | |
|---|---|
| before the two fixes below | 17 failing |
| after | **15 failing — 174 of 189 pass** |

Two of the failures were caused by this work and both are now fixed: `preflight-credentials` asserted
"three services are checked" and there are four now (the test was updated, and it gained assertions that
Dhan's two scopes are reported separately and that a 429 is never graded REJECTED), and `repo-integrity`
found `dhan-rate.js`, `dhan-history.js` and `dhan-contracts.js` untracked — a fresh clone could not have
booted. All three are staged.

**An honest note on the other 15.** A baseline run was attempted with this session's edits stashed, and
it is not a clean comparison: the stash also removed unstaged work from a concurrent session, which is
why the baseline shows *more* failures, not fewer. What can be said precisely is this — `fo-resolver`
fails on a `setInterval` ratchet, and `server.js` has gone from 16 timers to 19 in the working tree while
**this session's edits add none**; `server-config-overrides` counts 16 config keys where it expects 15,
and this session added no config key. Those, and the four already recorded in docs/181 §8, are not from
this work.

---

## 6. To make the live fixes real

**A restart.** Everything in §2 is code that the running process has not loaded. The bot is running this
morning's build, with the 96% halt, the EPERM losses, the untraded-leg prices and the false DEGRADED
banner all still live. Nothing in §1 or §4 needs a restart; nothing anywhere places an order.

Rollback for §1 is an env value: `ORB_SOURCE=upstox` puts the scanner back on the old path, which remains
in the file.


---

## 7. After the restart — 2026-09-26

The bot had already been restarted by someone at 18:58 on the 26th, so most of this document was
live before anyone asked. Checking that boot's log found two things, one of them my own fault.

### 7.1 The ORB scanner did not start — a fault this work introduced

```
[orb-scanner] mount failed: Cannot access 'SOURCE' before initialization
```

§1 moved the scanner to a named source. The new `keyOf` reads `SOURCE`, but `SOURCE` was declared
further down the same function, and a `const` is unusable until its own line has run. The mount
threw, `server.js` caught it so the rest of the bot could boot, and **the scanner simply did not
exist** from that boot until the fix.

Nothing else noticed. `node --check` passed, because the file is valid syntax — this class of fault
only appears when the code runs — and every existing suite stayed green.

- **Fix:** the source block now sits above `keyOf`, with a comment saying why the order matters.
- **Guard:** `test/orb-source.test.js` calls the real factory with a fake app, once per source
  (`dhan`, `upstox`, the `STOCK_CHAIN_SOURCE` fallback .env actually uses, and an unknown name that
  must be refused). **9 assertions.** Run against the broken file it fails with the production error
  word for word, so it is not a test that passes regardless.
- **Restarted 21:10:02** by PID (29820 only; the four warehouse processes were left running and the
  launcher skipped them). The boot logs `[orb-scanner] mounted`, and `/api/orb-scanner` answers
  `source: dhan`, universe 210.

### 7.2 Fixing the false halt switched an engine ON

`data/config-overrides.json` has said `SENSEX_DIRECTIONAL_AUTO: true` since it was last written,
**2026-09-22 21:25**. But every boot until the 25th logged `sensexAuto=false` — because ADR-003
refuses to arm auto while a durable halt stands, and the halt was the fake 96% drawdown of §2.1.

So for three days the config asked for SENSEX directional auto and a bug quietly refused it. §2.1
removed the bug, and the engine is now doing what the config says:

```
[config] engine-state applied → … niftyAuto=false sensexAuto=true …
/api/engine/status → halted: false · drawdown 0% · autoEnabled: true · paperMode: true
```

It is **paper only** (`TRADE_MODE=paper`, and the order path refuses in two places), and it has not
entered anything — the 26th is a Saturday. It will start taking paper trades at Monday's open.

This is recorded because a fix changed what an engine *does*. It is, as it turns out, the
**operator's own choice being honoured**: on 2026-07-02 the operator asked for both directional
autos ON in paper as a forward-watch, knowing the same engine class had shown no edge on NIFTY
(1,200-trade backtest, profit factor 0.94). NIFTY was later set back to OFF; SENSEX stayed ON in the
config and was blocked by the halt instead. Nothing here changed the setting — whether it should
still be ON is the operator's call, and the question has been put to them.

### 7.3 Live, after the restart

| check | result |
|---|---|
| Dhan token | valid, expires 2026-09-27 12:41 IST |
| SENSEX / NIFTY capital base | 25,00,000 → 1,00,000, peak carried — logged on boot |
| ORB scanner | mounted, `source: dhan` |
| `/api/chart/candles` index | NIFTY 375 bars |
| equity | RELIANCE 360 bars (the post-August 15:15 cut, docs/184 §3) |
| index option | NIFTY 23200 PE 375 bars |
| stock option | RELIANCE 1220 CE 375 bars |
| unlisted strike | NIFTY 23217 CE → refused, `contract not listed` |

**Not verifiable on a Saturday:** the untraded-leg refusal (§2.3), the Windows rename retry (§2.2)
and the queue-aware watchdog (§2.4) only act while the market is open. Monday's log is where they
will show, or not.

### 7.4 Found, not touched

`server.js` now requires `./ema-scanner`, a directory created on the 26th between 12:35 and 18:56 by
another session (an EMA 9/21 crossover scanner, paper-only, with its own docs `EMA-SCANNER-00` to
`-09`). It is built on `dhan-history.js`. It is **untracked**, so `test/repo-integrity.test.js` fails
again — a fresh clone would not boot. It was left unstaged here on purpose: it is somebody's work in
progress, and staging it belongs to whoever is finishing it. Its route answers after the restart.

Suite: **177 of 193**. The 16 that fail are the 15 recorded in §5 plus `repo-integrity`, for the
reason above.
