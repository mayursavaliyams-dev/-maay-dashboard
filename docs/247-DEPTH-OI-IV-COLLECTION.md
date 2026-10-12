# 247 — Depth, per-contract OI and IV collection (T152)

Owner order, 2026-10-13 ~03:15, item 3: *"5-level market depth, per-contract intraday OI, per-contract IV from LTP — only the 25 A8 stocks + the 5 indices and their subscribed option ladders, to stay within limits."*

The order named this file `docs/246-…`. Number 246 was already used by `246-AUTO-START-KIT.md`, and `test/doc-numbering.test.js` refuses a new duplicate, so this is **247**.

Status: built and tested; **live from the next bot restart** (the hook is in `dhan-tick-feed.js shared()`, like the tick archive). The status API needs one mount line in `server.js` (§9). Config flag `config/collect.json → enabled`. Paper / data only: no order code, no broker call, no REST call.

## 1. What it adds

| # | Asked | Built |
|---|---|---|
| 1 | 5-level depth, FULL packet mode, archived ≤ 1 snapshot / instrument / s | The 25 A8 stocks move from QUOTE (RequestCode 17) to FULL (21). Option legs were already FULL. Books are written to `data/ticks/<day>/depth-<SEG>-<HH>.jsonl.gz` |
| 2 | Per-contract 1-min OI series stored with the ws-bars | OI open / close / packets per minute per option contract, in `data/ema-scanner/ws-bars/<day>-oi-iv-1m.jsonl.gz`, keyed by the same option keys as `<day>-1m.jsonl.gz` |
| 3 | Per-contract BSM IV per minute, `ivSource:'bsm'`, flag ESTIMATED, solver-failure counter | Same minute file. Every refusal is counted by reason; no IV is ever written for a failed solve |
| — | `GET /api/collect/status` | instruments covered, depth snapshots, OI minutes, IV minutes, solver failures, drops, bytes/day estimate, the WS budget. Plus `GET /api/collect/series?key=` (today's minutes of one contract) |

Files: `collect-depth-oi-iv.js` (new), `config/collect.json` (new), `test/collect-depth-oi-iv.test.js` (new, 77 checks), `dhan-tick-feed.js` (edited), `tick-archive.js` (edited, backward-compatible). Backups: `backups/T152_2026-10-13/`.

## 2. Scope (and only this)

| Group | Source | Count |
|---|---|---|
| A8 stocks | `config/collect.json scope.stocks` = the frozen list in `bt-data/phase4/a8/liquid25.json`. Its canonical sha256 must equal `344391a5…8b60` (the same rule as `tools/a8-liquid25.js recut`). If the hash or the list differs, the collector stays OFF and says why | 25 |
| Indices | the scanner's `live.indices`: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX | 5 |
| Stock option ladder | the contracts ema-cross already streams through ws-bars (ATM ±3, CE + PE) for those 25 stocks | 25 × 2 × 7 = 350 |
| Index option ladder | the contracts ws-bars already streams (NIFTY, BANKNIFTY, SENSEX ATM ±10) | 3 × 2 × 21 = 126 |
| **In scope** | | **506 instruments**, of which **501 have a book** (an index has none) |

The scope is rebuilt every minute from the ws-bars router (`routes`, `opts`). **Nothing new is subscribed.** A name that ws-bars does not stream is listed under `instruments.stocks.missing` / `indices.missing` in the status. Coverage is reported as found, never assumed.

## 3. The FULL packet and the parser (Verified against `dhan-tick-feed.js`)

Dhan v2 FULL packet (response code 8), 162 bytes, little-endian:
`0-7 header · 8 LTP f32 · 12 LTQ u16 · 14 LTT u32 · 18 ATP f32 · 22 volume u32 · 26 total sell qty · 30 total buy qty · 34 OI u32 · 38 OI high · 42 OI low · 46 open · 50 close · 54 high · 58 low · 62-161 depth: 5 levels × 20 B = bid qty u32, ask qty u32, bid orders u16, ask orders u16, bid price f32, ask price f32`.
The existing parser reads exactly these offsets. Test §1 builds a 162-byte fixture and checks every level (price, quantity, orders) on both sides.

Three edits in `dhan-tick-feed.js`:
1. **`setFull(seg, ids)`**: the named non-F&O ids are subscribed with RequestCode 21. An id already subscribed in QUOTE on the open socket is re-sent once with 21. After a reconnect they are FULL from the start. `IDX_I` is refused and counted (`stats.fullRefused`): an index has no book. Every other id keeps its old mode. `status().fullForced` shows the count.
2. **OI of a stock**: Dhan's FULL packet has an OI field for every segment. For a stock it is 0. The parser now sets `q.oi` only for F&O segments, so the tick archive never stores `oi:0` for a stock (the "absent = unknown, never 0" rule of docs/243).
3. **`take()`**: a book is handed out only when it passed the feed's own sanity check (`depthOk`). Options already needed this. A stock in FULL mode now has the same rule. Its price is still served, without the book.

Consumers are unaffected. A FULL packet carries everything a QUOTE packet carries at the same offsets for LTP, LTT and volume. A book-only FULL packet does not change cumulative volume, so `candles.js wsTick` answers `noTrade` and its price is not used (that rule is already in place for the options).

## 4. Depth snapshots

`data/ticks/<day>/depth-<SEG>-<HH>.jsonl.gz` + `depth-manifest.json`. This reuses the tick archive's machinery: a `DepthArchive` subclass of `TickArchive` with its own file prefix and manifest name. So it has the same bounded queue, flush ≤ 5 s, a gzip stream per segment-hour, no appending (a restart writes `-p2`), crash-readable files, the disk guard and the drop counters.

Row: `{"t": exchange ms (LTT), "r": receive ms, "id": …, "b": [[price, qty, orders] ×≤5 best first], "a": [[price, qty, orders] ×≤5]}`. A level without a price is left out. It is never written as 0.

**Throttle, ≤ 1 per instrument per second.** The time is cut into 1-s buckets of receive time. The row stored for a bucket is that bucket's **last** book, which is the state at the end of the second. It is written when the next bucket's first book arrives, or by a 1-s sweep when no further book comes. A book identical to the last stored one is not written. It is counted as `sameAsLast`. Books replaced inside their own second are counted as `superseded`. Only books that passed `depthOk` are considered.

The tick reader (`readTicks`) ignores depth files: its file pattern needs an upper-case segment first, and that is tested. `collect-depth-oi-iv.readDepthSync(day, {seg, ids})` reads them back. **One writer:** the depth files follow the tick archive's `data/ticks/writer.lock` decision in the same process.

## 5. Per-contract OI minutes

Option contracts only. Each minute is `[open, close, packets]` per 1-min bucket of **receive** time. OI is a state, not a trade. Dhan's LTT is the time of the last trade, not of the OI change, so the receive clock is the honest one. The minute job runs at every minute + 2 s (`minute.graceMs`; ws-bars seals at + 1.5 s). It writes one line per minute: `{t, m, tf: 1, oi: {key: [o, c, n]}, iv: {key: [ivPct, price, spot]}, ivFail: {key: reason}, ivSource: 'bsm', flag: 'ESTIMATED', r, q}` to `data/ema-scanner/ws-bars/<day>-oi-iv-1m.jsonl.gz`. Only the ws-bars lock holder writes it. The write is async (zlib + fs.promises) and never on the tick path.

## 6. Per-contract IV (ESTIMATED)

- **Price:** the LAST trade of each traded minute. The minute is the exchange-time minute, the same one ws-bars closes. A trade is a packet whose cumulative volume went up. The first packet after a (re)connect is a baseline. Book-only packets are not trades.
- **Spot:** the underlying's newest tick **at the moment the option traded**: the stock's own NSE_EQ price, or the index (IDX_I). It is paired on the live path, so the solve later uses a consistent pair. If the spot is older than `maxSpotAgeSec` (30 s) → `staleSpot`. If there is no spot → `noSpot`.
- **T:** the contract's own expiry date (from the contract master, via ws-bars) at **15:30 IST**, which is `instrument-registry.js`'s close rule, minus the trade time, divided by 365 days. For index contracts the registry's `nextExpiry` is cross-checked and counted (`expiryCheck.match / mismatch`). On a mismatch the contract's own date wins, because the registry does not know holiday-shifted expiries (Tue 2026-10-20 is a holiday). There is no 0.5-day floor (`timeToExpiryYears` has one): T ≤ 0 → `expired`.
- **r = 6.5 % a year (continuous), q = 0.** r is an **assumption** (THE-ONE-DOCUMENT F3: no futures feed, no observable rate). q = 0 by owner order. Both are written on every line.
- **Solver:** Newton steps inside a bisection bracket over [1 %, 500 %], to |error| < 1e-10 × price. The cumulative normal is Hart's double-precision version (West 2005, error ~1e-14). The A&S erf used elsewhere (error 1.5e-7) is too coarse for a round trip on a ₹25,000 underlying.
- **Failures, counted by reason, no IV written:** `noSpot`, `staleSpot`, `noExpiry`, `expired`, `badInput`, `priceTooSmall` (< ₹0.50), `belowIntrinsic` (price ≤ discounted intrinsic, deep ITM), `aboveMax`, `volBelowMin`, `volAboveMax`, `noConvergence`, and **`lowVega`**: one vol point moves the price by less than one tick (₹0.05). Typical case: a deep-ITM contract with a few paise of time value. The price is tick-rounded, so any IV within ±1 point prints the same price, and an "IV" there would be invented.
- An untraded minute is not attempted (`ivAttempts` counts only traded minutes): there is no price to invert.

Tests (§6-§8): Hull's textbook value (S 42, K 40, r 10 %, T 0.5, σ 20 %: CE 4.7594, PE 0.8086) is matched. **Price → IV → price over 315 cases** (two underlyings, five moneyness levels, four expiries, four vols, CE and PE): worst price error < 1e-6, and IV comes back to < 1e-9 wherever one vol point moves the price by at least a tick. Every failure reason above has its own test.

## 7. Off the live path (measured)

The collector is chained on `feed.tap` after the tick archive. Each tap has its own try/catch, so a throwing earlier tap is contained and counted.
- Out-of-scope packet: one Map lookup, **0.02 µs**.
- In-scope option packet: **0.12 µs** (Measured, test §12, 200,000 packets).
- No solve, no stringify, no I/O inside the tap. Bounded: the depth queue (`limits.maxDepthQueue` 100,000) and the minute-ready list (`limits.maxReady` 50,000) DROP and count when full (`drops.*`). The feed never waits. Garbage packets and a throwing archive are contained (`tapErrors`).

## 8. The 90 % WebSocket rule, recomputed

| | count | % of 5,000 | limit (90 %) |
|---|---|---|---|
| wsEstimate before (option-config, Estimated) | 3,966 | 79.3 % | 4,500 |
| after (Dhan counts instruments per connection; a mode is not an instrument) | **3,966** | **79.3 %** | 4,500 |
| worst case, if Dhan counted the 25 QUOTE→FULL re-subscribes as extra subscriptions (UNKNOWN) | 3,991 | 79.8 % | 4,500 |

Under the line either way. `GET /api/collect/status → budget` recomputes this from the live `option-config` estimate.

**Bandwidth (Estimated):**
- A FULL packet is 162 B, a QUOTE packet 50 B (parser lengths, Verified).
- A FULL packet is also sent when only the book changes.
- Upper bound for the 25 stocks: 25 × 5 packets/s × 162 B ≈ **20 KB/s** extra.
- For comparison, the whole feed measured 1,386 packets/s on 2026-10-12, mostly 162-B option FULL packets (≈ 200 KB/s). So the 25 stocks add about +10 % at most.

## 9. Config, API, mount

- `config/collect.json`: every key is required, unknown keys are refused (like option-config), and keys starting with `_` are comments. A broken file, or an A8 hash mismatch, leaves the collector OFF with the reason in the status, and the feed untouched. `enabled:false` leaves `feed.tap` exactly as it was, with no FULL mode and no files. It is read at feed creation, so a change needs a restart.
- **Mount line for S1 (server.js, next to the tick-archive mount):**
  ```js
  /* >>> collect mount (T152 docs/247) — depth / OI / IV collection status, read-only, no order code >>> */
  try { require('./collect-depth-oi-iv').mount(app); console.log('[collect] mounted — /api/collect/status, /api/collect/series'); } catch (e) { console.warn('[collect] mount failed:', e.message); }
  /* <<< collect mount <<< */
  ```
  Without the mount the collector still runs, because the hook is in `dhan-tick-feed.js`. Only the API is missing.
- `GET /api/collect/status` → `instruments` (found / missing per group, fullMode), `depth` (snapshotsStored, sameAsLast, superseded, archive rows/bytes/drops/disk), `oi.minutes`, `iv` (minutes, attempts, solverFailures.byReason, expiryCheck, r, q, lateTrades), `drops`, `bytesPerDay` (depth + minute file, linear extrapolation, and an upper bound), `budget`.
- `GET /api/collect/series?key=NIFTY|CE|25000` → today's minutes `{t, m, oi, iv, fail}`.

## 10. Disk per day

| stream | estimate | grade |
|---|---|---|
| depth files | upper bound **≈ 565 MB/day** = 501 book instruments × 22,500 s (09:15-15:30) × **50 B/row gz**, with a changed book EVERY second | 50 B/row Measured on a synthetic random-walk bench (144 k rows, 204 B raw, ratio 4.1; test §12); the share of seconds with a changed book is **UNKNOWN**. Quiet strikes change far less often, so the real figure should be well below |
| OI + IV minute file | ≤ 476 contracts × 375 min × 60 B ≈ **11 MB/day** (likely ~3 MB) | Estimated |
| tick archive growth (25 stocks now send FULL packets; a best bid/ask change is a new tick row) | ≤ 25 × 5/s × 22,500 s × 24 B ≈ **13.5 MB/day** | Estimated |

Total upper bound ≈ **590 MB/day** on top of the tick archive's ~770 MB/day (docs/243). Free disk now: 156.9 GB. At the full upper bound, the 20 GB warning line is ~100 trading days away. The measured figure is in `/api/collect/status → bytesPerDay` after the first session, and in `depth-manifest.json`. **If it is close to the upper bound,** the levers are `depth.minIntervalMs` 1000 → 5000 (5× less) or narrowing the index ladder. Both are owner decisions; nothing is deleted.

## 11. Tests and checks

`test/collect-depth-oi-iv.test.js` (77):
1. FULL-packet fixture parse (stock + option, crossed book rejected, stock has no OI).
2. setFull (re-send, idempotent, index refused, reconnect).
3. Scope filter.
4. Throttle (≤ 1 per second, the last book of the second, identical skipped, sweep, gzip round trip, manifest, the tick reader is not confused).
5. OI minute bars.
6. BSM textbook value + round trip + normCdf.
7. Every failure reason.
8. Minute job: IV of the last trade with the paired spot, late trade counted, untraded minute not attempted, minute file fields, non-writer writes nothing.
9. Bounded queues + never throws.
10. attach (flag off = feed untouched, chaining, throwing earlier tap contained, bad config, tampered A8 list, shared writer lock, status before the feed exists).
11. Budget from the real option-config estimate.
12. µs per packet + bytes/row bench.

Also run: `dhan-tick-feed` 22, `tick-archive` 49, `ws-candles` 70, `option-config` 118, `phase2-ws-bars` 9, `perf-budget` 47 (61 / 94 / 304 unchanged), and `repo-integrity` 7 (the new files are marked `git add -N`; the commit must include them).

## 12. Unknowns, stated

- Whether Dhan counts a QUOTE→FULL re-subscribe of the same id as one subscription or two. The worst case (+25) is shown, and it stays under 90 %.
- How often a real book changes per second, and so the real depth bytes/day. Only the upper bound is known until the first session.
- r is an assumption. Measured sensitivity: r ± 1 point moves the IV of a 7-day ATM NIFTY CE by ∓0.18 vol point (12.00 → 12.18 / 11.82), and of a 14-day ATM stock PE by about 0.24 point. Small, but r is still not a market rate.
- The IV is the IV of one trade price against one spot tick. That is noisy for illiquid strikes, so it stays ESTIMATED and is not a signal. No alert or engine reads it yet.

## 13. Rollback

Set `config/collect.json enabled:false` and restart. Then there is no FULL mode for stocks, no tap and no files. The `dhan-tick-feed.js` edits (setFull unused, stock OI not stored as 0, the book handed out only when sane) are safe with the flag off. Full rollback: copy `backups/T152_2026-10-13/{dhan-tick-feed.js, tick-archive.js}` back and remove the new files.
