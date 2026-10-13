# 213 — Phase 3 IV history backfill + Phase 6 account-risk module (read-only)

Date: 2026-10-09 (IST), work started 15:56 IST, all Dhan calls after 15:35 IST. Paper only. No order path
touched. Nothing committed, nothing pushed. `server.js` not edited (routes belong to another agent; this
work exports functions). The live bot on :3000 was not stopped or restarted.

Evidence grades: **Verified** = run/measured here; **Estimated** = inferred, not run; **Unknown** = not knowable
without an action that was not taken.

Backups before edits: `backups/phase-3_2026-10-09/` (`tools/iv-backfill-dhan.js`, `iv_history.jsonl`,
`runs.jsonl` as they were at 16:00). Phase 6 created only new files (the empty `backups/phase-6_2026-10-09/`
records that nothing existing was edited).

---

## Part A — Phase 3: IV history

### A1. Feasibility — Dhan `POST /v2/charts/rollingoption` (Verified, 11 probe requests)

Called through the repo's own `dhan-history.js` `_post` (shared rate lane, stored token,
`DHAN_TOKEN_REFRESH_BEFORE_H=0.4` so no token was minted, `DHAN_CHART_MIN_GAP_MS=1500`).

| probe | result |
|---|---|
| NIFTY ATM, CALL + PUT, 5 trading days, expiryCode 1, WEEK | 200, 156 bars each (26 per day) |
| NIFTY 30 / 45 calendar days | 200 (21 / 32 trading days) |
| NIFTY 92 calendar days | 400 "Data for Option Charts can be fetched for 90 days at a time" |
| NIFTY 88 calendar days | 400 "Missing required fields, bad values…" (cause unknown) |
| RELIANCE (OPTSTK, underlying **equity** id 2885, MONTH) | 200 |
| SENSEX (BSE_FNO, id 51, WEEK) · FINNIFTY (27) · MIDCPNIFTY (442) (MONTH) | 200 |

**Response.** `{ data: { ce: {…}, pe: {…} } }`, the requested side filled, parallel arrays `timestamp`
(epoch seconds, **bar start**), `open/high/low/close` (₹ premium), `iv` (**percent**: 12.03 = 12.03 %), `oi`,
`volume`, `spot`, `strike` (the ATM strike of that bar; it rolls with spot). 15-min bars 09:15 … 15:15 plus
a 15:30 bar. **`toDate` is inclusive** (a request ending 2026-10-09 returned 2026-10-09 bars; the Phase 0
tool had assumed exclusive and added a day).

**expiryCode 1 = nearest expiry, including one that expires that day.** NIFTY on the Tuesday 2026-10-06
expiry: 15:00 IV 44.7 % (CE 37.75) vs 9.5-18.7 % on the days around it; 2026-10-07 shows next week's
contract. This is the **same contract the live chain capture uses** on an expiry day (warehouse chain file
2026-10-06 has `expiry: 2026-10-06`). Expiry-day IV is therefore not comparable with other days and is
excluded from the percentile (A4).

**Same measurement as the live job.** NIFTY 2026-10-09: live row (chain feed, 15:11) CE 10.55 / PE 10.80 /
straddle 207.1; rollingoption 15:00-15:15 bar CE 10.86 / PE 10.72 / straddle 203.7, same ATM 22550.
Broad cross-check: see A3.

**Verdict: the backfill works.** The `bhav-implied` fallback was not needed and was not built; the
percentile code refuses to mix any `bhav-implied` row in, should one ever be added.

### A2. What was changed in `tools/iv-backfill-dhan.js`

- Request windows ≤ 31 trading days **and** ≤ 45 calendar days (measured), `toDate` inclusive.
- Today included after 15:35 IST (today's bars are final); refuses to run 08:55-15:35 IST on weekdays.
- Rows: `source: "backfill-rollingoption"`, `expiry` = nearest listed expiry ≥ the day from exchange files
  already on disk (`bt-data/bhav-stocks`, `bt-data/bhav-multi`, warehouse chain captures; unknown → null),
  `expiryDay`, `expiryFrom`. Null, never 0.
- `storeBackfill()`: goes through `iv-snapshot.store()` (a row with values — a live snapshot — is never
  overwritten; an all-null row is upgraded) plus one rule for resumability: a row **this tool** wrote may be
  replaced by one with **more** observed fields (a side that timed out on the first run).
- Resumable: `data/iv-history/backfill-progress.json` (finished underlyings per window set); every request
  is counted on disk the moment it is sent (`data/iv-history/backfill-calls-2026-10-09.json`); each run
  appends a line to `data/iv-history/backfill-runs.jsonl`. Hard stop at `--max-calls` (30,000).
- Timeout 20 s → 60 s with one retry: run 1 measured ~15 % of 31-day stock requests over 20 s (an aborted
  request is a wasted call). Universe = 5 indices ∪ `data/stock-universe.json` ∪ **Dhan master OPTSTK**
  (spec §2): the master has 3 stocks the file lacks (ANANDRATHI, ENRIN, UJJIVANSFB).

### A3. The run (Verified)

Window **2026-07-14 → 2026-10-09 = 62 trading days** (61 before today + today, bars final after 15:30),
2 windows (07-14..08-25, 08-26..10-09), CALL + PUT → 4 requests per underlying, expiryCode 1.

| run | when (IST) | Dhan requests | errors | note |
|---|---|---|---|---|
| probes | 15:57-16:00 | 11 | 2 (the two range probes, 400) | A1 |
| run 1 | 16:01-16:07 | 64 (+ ≤ 2 in flight, uncounted) | 10 timeouts (20 s) | stopped by me to raise the timeout; 10 underlyings finished, rows kept |
| run 2 | 16:07-18:05 | 820 | **0** | 205 underlyings, 7,049 s (~8.6 s per request incl. the 1.5 s gap) |
| run 3 | 18:05 | 12 | 0 | ANANDRATHI, ENRIN, UJJIVANSFB (Dhan master only) |
| **total** | | **907** (≤ 909) | | budget 40,000/day; stop line 30,000 never near; max rate ≈ 0.6 req/s |

No token was minted, no rate refusal (429/805) was seen, no request was sent inside 08:55-15:35.

**Store after the run (Verified):** `data/iv-history/iv_history.jsonl` = **13,516 rows = 218 underlyings × 62
days**, unique `date|underlying`; 213 live rows (2026-10-09 15:15 job) untouched; FINNIFTY and MIDCPNIFTY
2026-10-09 (all-null in the live job — not captured) upgraded from the backfill; 13,303 backfill rows;
**0 zeros**; 321 all-null rows (no 15:00 bar: options not yet listed — ANANDRATHI / ENRIN / UJJIVANSFB have 7
days, ATHERENERG / MAHABANK / SAGILITY 31 — or an illiquid day: SAIL 50, BANKBARODA 52, TIINDIA 57, …);
651 rows flagged `expiryDay`.

**Cross-check vs the bot's own files (Verified, in memory, nothing written).** For 2026-09-29 … 10-08 the rows
`iv-snapshot` would have built from `data/stock-options` and the warehouse chain captures were compared with
the backfill rows: 1,055 non-expiry pairs, expiry identical in 1,055/1,055; on the same ATM strike (752 pairs)
backfill − live IV: **CE median +0.05, |diff| median 0.78, P90 2.12 IV points; PE median +0.01, |diff| median
0.66, P90 1.87**. The rest is timing (stock sweep ~14:30-15:05 vs the 15:15 bar) and a different ATM strike
(303 pairs, spot moved). On **expiry days** the two disagree wildly (P90 37-58 points: an expiring option's IV
explodes in the last hour) → expiry days are excluded from the percentile, in both live and backfill rows.

### A4. IV percentile — new `iv-percentile.js` (read-only)

- IV of a day = mean(atmCeIv, atmPeIv); one side missing → the other, labelled `ivBasis`.
- percentile = 100 × (prior days with IV ≤ IV now) / (prior days) — the definition `ema-scanner/ivoi.js` uses.
- Prior days exclude expiry days (`expiry === date` or `expiryDay === true`).
- Minimum = `config/option-system.json iv.pctile_min_days` (20 in the file; the spec text says 60 — the
  file wins, owner's value); fewer → `pct: null`, `status: 'insufficient'`.
- `coverage(day)` = acceptance check; `node iv-percentile.js --day YYYY-MM-DD` prints it.

**Acceptance (Verified, 2026-10-09): IV percentile filled for 215 / 218 = 98.62 % of the universe — PASS
(≥ 90 %).** Prior non-expiry days per filled underlying: min 29, median 58, max 58 (NIFTY 48 — weekly expiries
removed). Gaps (3): ANANDRATHI, ENRIN, UJJIVANSFB — `insufficient`, 6 prior days (options listed ~2026-10-01);
they fill on their own after 20 sessions **if** the live job records them (Owner decision 2).

Examples (2026-10-09): NIFTY IV 10.68 → percentile 45.8 · BANKNIFTY 14.31 → 65.5 · FINNIFTY 15.70 → 72.4 ·
MIDCPNIFTY 17.17 → 93.1 · SENSEX 12.67 → 39.3 · RELIANCE 23.68 → 87.9 · HDFCBANK 21.31 → 51.7.

Not wired into the scanner or any page yet (that is the page/API agent's job): `require('./iv-percentile.js')
.percentile(underlying, day)` / `.coverage(day)`.

---

## Part B — Phase 6: account risk, read-only

### B1. `risk-module.js`

`status({scope})` → per rule `{limit, current, unit, wouldBlock, sources[]}`; `canEnter(candidate, {scope})`
→ `{allow, reasons[]}`; `recordEntry/recordExit` for the option system's own paper trades (Phase 5).
Rules and numbers from `config/option-system.json risk.*` through `option-config.js` (validated; nothing in
code). Exports `create, status, canEnter, recordEntry, recordExit, SOURCES, ENGINE_STATES, RULE_KEYS` for the
page/API agent. `node risk-module.js [--own]` prints the status JSON.

| rule | current value = |
|---|---|
| `max_daily_loss_rs` | realised ₹ P&L of trades closed today (IST) across the ledgers; `partial` names trades with no ₹ P&L; unrealised is not on disk |
| `max_open_trades` | open positions in ledgers that persist them; `openUnknown` lists engines that do not (strangle, trend-ride) |
| `max_trades_per_day` | closed today + open now |
| `stop_after_consecutive_losses` | trailing run of losing trades today, close-time order; plus each engine's persisted `consecLosses` / today's `dailyLossHalt` from `data/equity-*.json` (their limits are in engine memory → `limit: null`) |
| `one_position_per_underlying` | open count per underlying; `wouldBlockFor`, `violations` |

Ledgers read (only): strangle-trades, gamma-blast(-open), gamma-blast-v2(-open), gb2-stocks(-open, absent today),
buylow(-open), trend-ride-trades, ai-agents(-open), signal-paper-positions, pop-book, bounce-book,
low-signal-book (index %, no ₹ → P&L null), ema-scanner/paper-book (absent today), equity-nifty,
equity-nifty-afternoon, equity-sensex.

**Fail-closed:** a ledger that exists but does not parse, an incomplete risk config, or a candidate with no
underlying → `canEnter` denies and names it. A missing ledger = that engine has no record.

**Own counters:** `data/risk-module/<IST day>.json` (`entries, exits, checks{total,allowed,denied,byReason},
lastDecision`), atomic write + `.bak` through `safe-write` before the call returns → survives a restart.
Counters are day-scoped (a new IST day starts at 0). `status()` writes nothing at all.

**Scopes:** `account` (default: every ledger + own) and `own` (only the option system's own records).

### B2. What it says about today (Verified, 2026-10-09 ~16:06 IST, scope `account`)

| rule | limit | current | would block | main sources |
|---|---|---|---|---|
| max_daily_loss_rs | 10,000 | −13,765.04 (partial: 1 trade without ₹ P&L) | yes | bounce-book −15,028 (138 trades), ai-agents −1,246, buylow −1,132, trend-ride −7.92, strangle +1,699, pop-book +1,950 |
| max_open_trades | 3 | 33 (+ unknown: strangle, trend-ride) | yes | bounce-book 31, pop-book 2 |
| max_trades_per_day | 6 | 184 (151 closed + 33 open) | yes | all |
| stop_after_consecutive_losses | 2 | 22 | yes | all; engine streaks NIFTY 0, NIFTY-AFT 0, SENSEX 2 (file last written 2026-07-09) |
| one_position_per_underlying | true | NIFTY 32, SENSEX 1 | yes for NIFTY, SENSEX | bounce-book, pop-book |

Scope `own`: every rule 0 / not blocking (no option-system paper trade exists yet). **Finding:** the spec
limits cannot be applied to the estate as it runs today; see Owner decision 1.

### B3. Read-only proof (Verified in `test/risk-module.test.js` §4)

- Requires only `fs`, `path`, `data-paths`, `safe-write`, `option-config` — no engine module.
- No raw write/delete call in the source; the only writer is `safe-write` into its own directory.
- After `status()` + `canEnter()` on a fixture, every ledger is byte-identical (SHA-1); the only new files are
  `risk-module/<day>.json` and its `.bak`.
- `status()` over the **real** `data/`: all 17 real ledger files byte-identical afterwards, and nothing written.
- No engine calls it: enforcement is not wired anywhere (`enforced: false` in every answer).

---

## Tests

New: `test/risk-module.test.js` (53 assertions: each rule, canEnter, restart survival, read-only proof,
scope, iv-percentile), `test/iv-backfill.test.js` (18: measured windows, inclusive toDate, segment/instrument,
market-window refusal, expiry-day flag, nulls, never-overwrite-live, partial completion). `test/phase0.test.js`
still 79/79.

`npm test` (Verified, run while the backfill was running): **232/253 suites passed, 21 failed** = the 20
known failures named by the run (catch-triage, connector-select, data-path-overrides, data-truth,
estate-boundary, execution-layer, fo-analyst, fo-monitor, fo-resolver, hl-map-pane, index-ticker,
order-path-characterization, payoff-engine, perf-budget, repo-integrity, route-smoke, server-config-overrides,
stock-analyst, testing-rule, trend-verify) **+ ema-scanner**, which was already failing in Phase 0 (docs/210 §7:
its boundary rule rejects files that name `ema-scanner`; today it also lists other agents' new files).
`risk-module.js` adds 2 lines to that list because it reads `ema-scanner/paper-book.json` (the scanner's
paper ledger) — a read-only consumer; the owner/that suite should allow it or the source can be dropped.
`data-path-overrides` unchanged at 58 (no new hard-coded data path). The two new suites pass (53 + 18).

## Files

New: `risk-module.js`, `iv-percentile.js`, `test/risk-module.test.js`, `test/iv-backfill.test.js`, this doc,
`reports/phase-3-2026-10-09.md`, `reports/phase-6-2026-10-09.md`.
Modified: `tools/iv-backfill-dhan.js` (backup in `backups/phase-3_2026-10-09/`).
Data: `data/iv-history/iv_history.jsonl` (backfill rows appended; FINNIFTY/MIDCPNIFTY 2026-10-09 all-null rows
upgraded), `backfill-progress.json`, `backfill-runs.jsonl`, `backfill-calls-2026-10-09.json`.

## How to undo

- Backfill rows: `copy backups\phase-3_2026-10-09\iv_history.jsonl data\iv-history\` restores the store as it
  was at 16:00 (215 live rows of 2026-10-09). Or filter out `source == "backfill-rollingoption"`.
- Tool: `copy backups\phase-3_2026-10-09\iv-backfill-dhan.js tools\`.
- Phase 6: the new files can be removed; nothing else references them.

## Owner decisions

1. **Risk scope before enforcing.** On `account` scope today every rule already blocks (B2) — the config
   limits (₹10,000, 3 open, 6 trades, 2 losses) were written for the option system's own trades, while the
   estate runs ~12 paper books. Recommended: enforce on scope `own` (the Phase 5 executor calls `canEnter`
   then `recordEntry/recordExit`), keep `account` as a dashboard view. Owner chooses.
2. **IV live job universe.** The live job (`iv-snapshot.js`) reads `data/stock-universe.json` (210); the spec
   universe (Dhan OPTSTK master) is 213. Add ANANDRATHI, ENRIN, UJJIVANSFB to the stock-options sweep, or
   they lose a live row each day (their backfill exists).
3. `iv.pctile_min_days` = 20 in the file vs 60 in the spec text — the file wins; with 61 days of history either
   works from today.

---

## Addendum 2026-10-10 (S1 night order, steps 3 + 7)

**IV history coverage (Verified, day 2026-10-09, universe 218 = iv-percentile specUniverse).**
Before: 62 trading days on disk → after removing expiry days at most 59 per underlying → **≥ 60 days: 0 / 218 = 0 %**; ≥ 20 (config `iv.pctile_min_days`): 215 / 218 = 98.62 %.
After: window 2026-05-29 … 2026-07-13 (31 trading days) added → 93 trading days on disk →
**≥ 60 non-expiry days: 212 / 218 = 97.25 %**; config minimum 20: **215 / 218 = 98.62 %** (unchanged). The percentile code with a 60-prior-day minimum also fills 212 / 218.
- Live run (rollingoption, CE + PUT, 1 window): 17 Dhan calls; the 5 indices filled, then 6 consecutive HTTP 504 gateway timeouts on stocks → the tool's 6-errors stop fired. No 429 / 805, no token minted.
- The rest came from **0 calls**: the Phase 4 rollingoption cache (`bt-data/phase4/cache/ro`, same endpoint, ATM, expiryCode 1, same WEEK/MONTH flags, 5-min). The 5-min bar closing 15:15 was compared with the existing 15-min-bar rows on 2026-07-14 … 10-09: **IV identical in 25,581 / 25,581 CE+PE pairs**, ATM strike identical 99.85 %. New mode `tools/iv-backfill-dhan.js --from-cache bt-data/phase4/cache/ro --days 31 --end 2026-07-13`; rows keep `source: backfill-rollingoption` and carry `via` naming the cache.
- **SENSEX expiry repair:** SENSEX rows before the first chain capture had `expiry: null`, which the percentile KEEPS → 14 Thursday expiry sessions (IV 1.8 … 115.8) were inside SENSEX's base (this also affected 2026-07-14 … 09-03 in the first run). `--repair-expiry SENSEX` fills them from the instrument-registry weekday rule (holiday → previous trading day), labelled Estimated in `expiryFrom`; the rule agreed with 24 / 24 capture-dated SENSEX rows. 69 rows fixed, 14 flagged. SENSEX percentile 2026-10-09: 34.25 (73 prior non-expiry days).
- Still short of 60 (6): ANANDRATHI, ENRIN, UJJIVANSFB — options listed ~2026-09-30, 7 days (not in `data/stock-universe.json`, so the live job does not record them: Owner decision 2 still open); ATHERENERG, MAHABANK, SAGILITY — in F&O from the 2026-08-26 series, 30 non-expiry days; Dhan and the cache return nothing before. They reach 60 by themselves (≈ late Nov) if the live job records them.
- The cache holds ATM IV back to 2025-10-10 for most underlyings (one year at 0 calls). NOT loaded: iv-percentile uses ALL prior days (no look-back cap), so adding a year would change every percentile from a ~4-month to a 1-year base — an owner decision.
- Backups: `backups/s1-steps347_2026-10-10/` (iv_history before, after the 504 run, after the cache fill; progress; runs; the tool).

**Risk module (step 7).** Restart survival, daily-loss stop (≤ −limit, exactly −10,000 blocks), 2-consecutive-loss stop (a win resets), day roll-over and default scope `own` verified in `test/risk-module.test.js` §7 (81 assertions). **Bug fixed:** an own position still OPEN at IST midnight vanished on the next day (counters were read from today's file only) → `max_open_trades` and one-per-underlying would have allowed a second position on the same stock. Now open entries carry across days until their exit (`carriedOpen` names them); the exit books its P&L on its own day; duplicate ids are refused across days; a torn own day-file with no `.bak` (today or earlier) → `canEnter` denies. `status()` default scope stays `account` (a display); `canEnter()` default is `own`.

## Addendum 2026-10-13 23:1x — T137 step 1 (S1 loop): FINNIFTY / MIDCPNIFTY in the 15:15 IV job

**Problem.** Every 15:15 run writes FINNIFTY and MIDCPNIFTY as all-null rows ("no chain captured … CAPTURE_INSTRUMENTS does not include it"), so their IV percentile depends on a manual backfill.

**Measured (Verified).**
- One GET to the live bot: `/api/options/chain?instrument=FINNIFTY` → `ok:false`, "Unknown instrument", `supported: [SENSEX, NIFTY, BANKNIFTY, ALL]`. warehouse-capture asks exactly this route, so **adding FINNIFTY to CAPTURE_INSTRUMENTS would only log an error every 300 s**. The old reason text pointed at the wrong fix. (The route refusing them is correct: FINNIFTY / MIDCPNIFTY are catalog-only, tradingEnabled false — widening the chain route is not the way.)
- `node tools/iv-backfill-dhan.js --yes-call-dhan --only FINNIFTY,MIDCPNIFTY --days 1 --max-calls 4` at 23:12 (after 15:35, outside the bot's window): **4 Dhan calls** (S1 tools share), both 10-13 rows upgraded from all-null: FINNIFTY ATM 25200 IV CE 16.89 / PE 15.32, MIDCPNIFTY ATM 13725 IV CE 17.38 / PE 17.77; 0 errors.

**Step 1 done (this run).** `iv-snapshot.js` reason for an instrument the chain route does not serve now says so: "no chain captured for FINNIFTY (the bot's /api/options/chain serves NIFTY, BANKNIFTY and SENSEX only, so warehouse-capture cannot capture it)". For NIFTY / BANKNIFTY / SENSEX the old CAPTURE_INSTRUMENTS text stays (there it is the right fix). The "no chain captured for" prefix is kept (phase0 + T175 read it). Test `test/iv-snapshot-reason-t137.test.js` 11/11 (failed first on the old code). Backup `backups/s1-t137-2315_2026-10-13/iv-snapshot.js`. Live after the next restart (the module is cached by the running server).

**Step 2 (same run, 23:14).** No new scheduled task and no server change: `tools/opening-drive-forward.bat` (already run weekdays 15:45 by Task Scheduler, docs/201) gets one more line after the forward test: `node tools\iv-backfill-dhan.js --yes-call-dhan --only FINNIFTY,MIDCPNIFTY --days 1 --max-calls 4 >> "bt-data\logs\iv-backfill-evening.log" 2>&1`. Measured: a second run for a day already done plans **0 Dhan requests** (progress file); the tool refuses 08:55–15:35; on a holiday `--days 1` picks the last trading day, which is already done → 0 calls. Cost: **at most 4 calls per trading day** (S1 tools share 20,000). Test §3 pins the line (fails on the old bat). Backup `backups/s1-t137-2316_2026-10-13/opening-drive-forward.bat`. First real run: Wed 2026-10-14 15:45 → check `bt-data/logs/iv-backfill-evening.log` and the two 10-14 rows. **Coverage (Measured 23:16, iv-percentile.coverage):** 2026-10-13 = **215 of 218 = 98.62 %** (≥ 90 % met; FINNIFTY pct 75.28, MIDCPNIFTY 83.15 after the backfill); 2026-10-12 = 213 / 218 = 97.71 %. The 3 gaps are new listings with 7 days of history (ANANDRATHI, ENRIN, UJJIVANSFB: no-iv-today). T137 → REVIEW; closes after the first unattended 15:45 run (Wed 10-14) shows both rows filled.
