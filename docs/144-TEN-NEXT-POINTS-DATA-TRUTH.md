# 144 — Ten next points on option data truth

Prepared 2026-09-14, after `docs/143` found that SENSEX's 5.00 lows were
simulated. Each point names the measurement behind it. **Nothing here is built
yet.** Ordered by how much each point damages a trade decision.

Grades: **[MEASURED]** counted this session · **[VERIFIED]** read in code or
data. Never merged.

---

## 1. Repair the 163 poisoned archived lows — dry run first

**[MEASURED]** Across seven days, 163 SENSEX day lows in `data/opthl` are prices from
the simulated chain. One example is 78700 CE on 2026-08-07, saved at 5.00 against a
real minimum of 451.80.

`bt-hl-audit.js --reconcile` cannot fix these, because it only ever lowers a low.

**Do:** add a separate repair mode. It dry-runs by default and changes only a low that
equals a removed invented bar. It raises that low to the clean minimum and keeps the
old value as `wasLow`. Writing to disk needs the owner's approval.

---

## 2. The only real exchange-candle path has never succeeded

**[MEASURED]** `_backfillOptHLFromDhan` is the one path that can earn
`EXCHANGE_RECONCILED`. `data/logs/server.log` records **10,220 deferred attempts and
0 successes**. Every one of the 10,220 failed with *"No intraday candles yet"*.
1,894 of them were for 2026-08-23, which was a Sunday.

So no option high or low in this system has ever been confirmed against an exchange
candle. The tier exists in code and has never been reached.

**Do:** find out why the Dhan intraday call returns nothing, while `DHAN_*`
credentials are present. Stop retrying on non-trading days. Until the path works,
report it as `UNAVAILABLE` rather than `deferred`.

---

## 3. Restart the bot so the source cut runs

**[VERIFIED]** The `{ write: false }` change to the SENSEX analytics route is in the
code. The running process predates it. Until a restart, every Sensibull outage still
writes a simulated chain into today's tracker.

---

## 4. The 10-year warehouse stores "no trade" as zero

**[MEASURED]** `data/warehouse/L0_raw/chain/SENSEX/2026-09-10.jsonl` has:

| ltp | legs |
|---|---|
| a value | 18,453 |
| `0` | **6,139** |
| `null` | 4 |

A quarter of the raw legs record a price of zero. On an option, zero means the
contract expired worthless. This is the raw layer every later layer is rebuilt from,
so the error is copied into each of them.

**Do:** write `null` when the vendor sends nothing. Mark the existing files as
carrying zero-for-missing. Do not rewrite them in place; the warehouse is
write-once.

---

## 5. Three live feeding paths still turn missing into zero

**[MEASURED]** Counts of `|| 0` and `?? 0` on price or OI:

| function | coercions |
|---|---|
| `_withLegHistory` (server.js:1564) | 4 |
| `_psFetchAnalytics` (server.js:5794) | 8 |
| marketfeed quote path (server.js ~11509) | 4 |

The marketfeed path computes `ltp` as `Number(d.last_price ?? … ?? 0)`, and its
change as `prevClose ? ltp - prevClose : 0`. An unknown previous close is reported
as "no change", which is a measurement nobody made.

**Do:** carry `null` through, as the chain normaliser `_leg` already does.

---

## 6. Pages still show simulated option data without saying so

**[VERIFIED]** `optionAnalyzer.initialize` is still called from seven places. It feeds
`/api/options/greeks-matrix`, `/greeks`, `/payoff`, `/top-activity`,
`/gamma-blast` and `/api/nifty/engine/status`. `/api/options/gamma-blast` is used by
`public/command.html` and `public/command-pro.html`.

None of these write the tracker any more. They still hand invented Greeks and
prices to a screen whenever Sensibull fails.

**Do:** on failure, return `ok: false` with the reason, and show "data unavailable".
If a simulated view is kept at all, label it in the page body, not only in a JSON
field.

---

## 7. Two vendors for one SENSEX chain

**[VERIFIED]** The real SENSEX poll uses `live.getOptionChain` (the broker). The
analytics route uses Sensibull, whose own fetcher describes its data as *"last
market close"*. The same SENSEX strike can therefore show two different prices on
two pages.

**Do:** pick one source per instrument for displayed prices. Show the other only as
a labelled comparison.

---

## 8. Move the page readers onto `hl-resolve`

**[VERIFIED]** `docs/132` left four read sites reading the raw record directly, at
server.js:10227, 10271, 10712 and 10935. Since `docs/143`, the tier in `hl-resolve`
is truthful: candle-restored records are `SAMPLED`. The pages still do not show
it.

**Do:** route those reads through `hl-resolve` and show the tier next to each low.
This will change what is on screen, so it needs the owner's approval.

---

## 9. The raw warehouse cannot see intraday defects

**[MEASURED]** The SENSEX raw chain file for 2026-09-10 holds **86 snapshots**, one
every five minutes. The 14:33 invented event fell between two snapshots and is
absent from the only independent record. So the warehouse cannot be used to audit
the live tracker.

**Do:** capture at the chain poll's own cadence during market hours, or state in
the manifest that L0 is a five-minute sample and not a tick record.

---

## 10. Morning capture is still broken

**[MEASURED]** On average 118 minutes are missed at the open, against a ceiling of
115. The 08:50 scheduled task only runs while the user is logged on
(`docs/113` §2). Every strategy here is built on the day's low, and the morning is
where that low most often forms.

**Do:** re-register the task to run whether or not the user is logged on. This is
an operator action.

---

## Suggested order

| order | point | why then |
|---|---|---|
| 1 | 3 — restart | minutes, and it stops new damage |
| 2 | 10 — capture task | minutes, operator action |
| 3 | 1 — dry-run repair | clears 163 wrong lows |
| 4 | 2 — Dhan reconcile | the only path to exchange truth |
| 5 | 5, 4 — null not zero | stops wrong zeros entering |
| 6 | 6, 7 — simulated and second vendor | stops invented numbers reaching screens |
| 7 | 8, 9 | truthful tiers on screen, auditable warehouse |
