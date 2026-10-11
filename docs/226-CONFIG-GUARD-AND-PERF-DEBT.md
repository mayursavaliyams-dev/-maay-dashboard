# 226 — Config guard, the 11:47 config change, WebSocket budget, perf debt ratchet

S1, 2026-10-11. Paper only. No broker call, no restart, nothing committed. Evidence grades: Verified / Measured /
Estimated / Unknown.

## 1. Who changed `universe.stock_strikes_each_side` 5 → 7?

| Evidence | What it shows | Grade |
|---|---|---|
| `data/option-system/changes.jsonl` | `2026-10-11T06:17:06.301Z` (11:47:06 IST) `who:"owner"` 5 → 7; `06:57:37.907Z` (12:27:37 IST) S1 revert 7 → 5. Earlier: 10-09 13:54Z 5 → 3 (decision A), 14:02Z 3 → 5 (revert) | Verified |
| `data/logs/server.log` (no timestamps) | line 143765 `[control-auth] ALLOWED POST /api/option-system via loopback from 127.0.0.1` sits after the 11:34:54 launch banner and before the 11:53:01 relaunch (line 143829); line 143953 = the 12:27 revert | Verified order, time Estimated |
| control-auth audit ring (`GET /api/control/audit`) | records the userAgent of every allowed POST; the 12:27 revert shows `curl/8.19.0`. The 11:47 entry was in memory only and was lost at the 11:53 restart | Unknown (evidence destroyed) |
| git | `config/option-system.json` committed only in e17e48c1 and bb8a5b31 (10-09); blame of line 11 → e17e48c1; `git log -S` never finds 7. S2's commit ba40d051 (12:01) docs/233 notes the working tree had 7 and "not made by S2" | Verified |
| Who sends `who:"owner"` | `/option-system.html` "Changed by" box defaults to `owner`; the API's own default is `settings page`; the iv-oi-ema settings tab sends `iv-oi-ema settings` and cannot edit `universe.*` | Verified (code) |
| Claude sessions | both session transcripts + subagents, 11:30-12:00 IST: no tool call POSTs `/api/option-system`; S2's headless captures were 11:38-11:43 and 11:54-12:00, nothing at 11:47; S1's `npm test` (11:45-11:47) has no suite that POSTs to :3000 for this route | Verified for this machine's transcripts |

Conclusion: the change came through the logged API from this machine, almost certainly the Save button of
`/option-system.html` (or a script copying its body). WHO is Unknown. Fix for next time (not done, proposal): persist the
control-auth audit ring to disk (userAgent + ip + time), or put `ua` into the option-system change row.

## 2. WebSocket instrument budget (Dhan, 1 connection, limit 5,000)

5,000 comes from `dhan-tick-feed.js:47` `MAX_PER_CONN = 5000` (header line 11), `config/option-system.json`
`data.ws_instrument_budget 5000` with `ws_max_connections_this_bot 1`, checked in `option-config.js:295`.

The feed's list is demand-driven (`want()` from quoteBatch callers); `stock_strikes_each_side` is HELD by
`blast-ladder.js` (ladder keeps ATM ±3), so the stored value does not change the subscription today. Index ±10 is
not on the WebSocket (index chains are REST polls).

| Case | Ladder contracts | + 213 equities + ~610-645 other ids | vs 5,000 | Grade |
|---|---|---|---|---|
| Live now (Sun 12:33, market closed) | — | wanted 436, subscribed 436, overLimit 0 | 8.7% | Measured |
| Market day, held ±3 (in use) | 3,006 in the file (2,982 by plan + carries) | ~3,830-3,865 | ~77% | Estimated |
| Stored value 5 (if applied) | 4,686 (plan() dry run on the 10-09 prices) | ~5,510-5,545 | ~110% — over by ~510; ladder brake 3,600 also refuses | Estimated |
| The 11:47 value 7 (if applied) | 6,390 | ~7,215-7,250 | ~145% — over by ~2,215 | Estimated |

## 3. Config guard (`config-guard.js`)

- Runs once at startup from `alerts-engine.mount.js` (production only — same `noTimer` switch as the engine timers);
  no server.js change. `GET /api/config-guard` = last result + incidents.
- Store `data/config-guard/fingerprints.json`: per file sha256, every leaf value, bytes read of each change log.
- Check: expected = stored leaves + log rows appended since; a leaf on disk that differs and is not explained →
  `UNLOGGED`; a log row whose `old` disagrees with the expected value → `LOG_OLD_MISMATCH`; also `UNREADABLE` (last good
  state kept), `DELETED`, `LOG_TRUNCATED`, `STORE_UNREADABLE` (copy kept, new baseline).
- Output: `console.warn` per key (old → new), a row in `data/config-guard/incidents.jsonl`, and alert rule
  `configUnlogged` (#35, P5, critical → delivered even when the type is muted) through the alerts engine. Raised once;
  then the file on disk becomes the new baseline.
- Guarded: `config/option-system.json` (changes.jsonl), `config/alerts.json` (mute-changes.jsonl + NEW
  config-changes.jsonl written by every settings save). `data/config-overrides.json` has no log → console warning only.
  Not guarded (no log): ema-cross-watchlist.json (ladder keeps per-session records), highlow/autochart/results-watch/… json.
- Limit: a change through the API with a false `who` (the 11:47 case) is logged and stays silent.

## 4. Perf debt ratchet

- `test/perf-scan.js` = the scope + 3 patterns (shared). `tools/perf-debt-report.js` writes `PERF-DEBT.md` (546 sites,
  tiered, 22 batches of 25; tiers 1-3 = 45 sites, all in batches 1-2).
- `test/perf-budget.test.js`: hard limits 10 / 13 / 112 printed ("KNOWN DEBT: writes 63/10 …"); PASS/FAIL = ratchet vs
  `test/perf-debt-baseline.json` (63 / 112 / 371): fails if a count rises, if a count falls without the baseline being
  lowered, if the baseline is above git HEAD's, or below its hard limit.

## 5. The WebSocket estimate formula and the 90% rule (owner work order 2026-10-11 STEP 1)

`option-config.js` `wsEstimate(config)` — one function, used by the validator, the API and the load-time warning:

    stock ladder  = stocks × 2 (CE + PE) × (2·N + 1)      N = universe.stock_strikes_each_side, stocks = 213
    total         = stock ladder + stocks (each underlying's price) + 645 (ids other modules hold)
    capacity      = min(5,000 × 1 connection, data.ws_instrument_budget)
    limit         = 90% × capacity = 4,500
    refused when  total > limit   (code WS_BUDGET; index strikes are REST polls, so they add 0)

| N | ladder | total | % of 5,000 | 90% rule | docs/226 §2 (measured/estimated) |
|---|---|---|---|---|---|
| 3 (stored since 2026-10-11 07:37:47Z) | 2,982 | 3,840 | 76.8% | allowed | ladder 2,982 by plan; ~3,830-3,865 |
| 4 | 3,834 | 4,692 | 93.8% | refused | — |
| 5 | 4,686 | 5,544 | 110.9% | refused | 4,686 dry run; ~5,510-5,545 |
| 7 | 6,390 | 7,248 | 145.0% | refused | 6,390; ~7,215-7,250 |

Constants (Estimated, in `option-config.js` `WS`): 213 stocks and 645 other ids are the 2026-10-09/11 measurements
(645 = the upper end of the measured ~610-645, so the estimate errs high); 1 connection because `dhan-tick-feed.js`
opens ONE connection for the whole process (`MAX_PER_CONN = 5000`). Refresh them when the stock list or the other
modules' subscriptions change. Behaviour on refusal / on a file already over the line: docs/206 §9.2.

The 11:47 question (§1) now has a disk record for next time: every gated POST is written to
`data/audit/config-audit-<IST day>.jsonl` with ip, userAgent, origin, referer and an `ag_sid` browser session
(docs/206 §9.3) — the fix proposed in §1, done.
