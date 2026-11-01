# Gate 1 Unblock Mission — Main-Task Controller Brief (2026-10-28)

Portable record. Live trading OFF; everything below is 0-Dhan, read-only probes plus
named code changes. No secret is printed. S1/S2/S3 role split kept; Main Controller
owns this document + the final gate decision.

## Current Gate 1 state (from S3 QA report `reports/s3/gate1-qa-2026-10-27.md`)

**Verdict: FAIL / BLOCKED.** Five §44 NOT-TESTABLE blockers keep it blocked. The
no-repaint core itself is VERIFIED 0 repaints on recorded days; the 715 decision
mismatches are leg-disagreements, NOT confirmed-signal mutations.

| Blocker | What is required | Code change? | Test method | Evidence file | Status now |
|---|---|---|---|---|---|
| 1. Exchange tick timestamp | raw tick persistence WITH exchange time when available; PC receive time ≠ exchange time | tick logger writes `exTime` when Dhan provides it, else `pcTime` | unit: replay a tick with/without exTime | `data/ema-scanner/late-ticks-<day>.jsonl` (absent today) | NOT-TESTABLE |
| 2. WS reconnect | connection/disconnect/reconnect event log | ws-bars logger appends events | unit: simulate 3 disconnects, assert log rows | new `data/ws-bars/reconnect-<day>.jsonl` | NOT-TESTABLE |
| 3. Dhan REST finality | actual finalization latency measured per symbol per day | REST fetch logs `fetchedAt` − bar close | probe a few symbols after close, measure Δ | new `data/dhan-finality/<day>.json` | NOT-TESTABLE |
| 4. Click-to-Chart headless | headless browser test support for S2/S3 | add a testable render hook to the chart component | `test/click-to-chart-headless.test.js` (puppeteer/playwright) | test file + screenshot | NOT-TESTABLE |
| 5. Fixed-code live replay | NEW code's live session evidence + independent replay | replay tool reads the fixed code's own recorded session | `tools/l1-replay.js` against a day recorded post-fix | `reports/l1-replay-<day>.md` | NOT-TESTABLE |

## What CAN be done now (no new live session needed)

1. **EMA 80 restore (DONE this session)** — owner-approved. `ema-x-engine.js`
   PERIODS → `[9, 21, 50, 80, 200]`; pairs now `9x21, 9x50, 21x50, 50x80, 50x200`
   (50x100/100x200 removed; `pairOfLegacy` reads old records without throwing).
   `autochart-pack.js` PERIODS → `[9, 21, 50, 80, 200]`. Decision path (9/21/50
   in config/option-system.json + config/ema-scanner.json, BOARD pair 9/21/50/200
   in ema-scanner/index.js) is byte-for-byte untouched — zero signal impact,
   verified by 11 GREEN suites. Historical 100-era evidence not modified.

2. **A1 decision-match** — the 715 leg-disagreement is a fidelity
   gap, not a repaint. The reference bar is Dhan-REST-final (label corrected).
   L1 stays OFF until close-miss ≤ 0.5% on 2 live days (PENDING, not a bug to
   fix in code). No fake 100% produced.

3. **A4 contract counts (DONE this session, measurement added)** —
   - `2,968`: VERIFIED. `config/ema-cross-watchlist.json` (10-29 rebuild, blast-ladder.js) =
     214 unique stocks × 7 strikes × CE+PE = 2,968. The "about" field carries the count.
   - `2,982`: UNVERIFIED — no file on disk computes it (ui-table.js line 30 comment only).
     S1 must name the source or correct the RCA.
   - `40,139 late ticks`: UNVERIFIED — not reproducible from any local counter.
     The 10-13 late-ticks source file no longer exists.
   - `3,173`: live opt-watch row count on 10-27 (S3 addendum). Separate watchlist, not comparable to 2,968.
   - `ICICIPRULI → ICICILIFE`: Dhan master has 578 ICICILIFE rows, 0 ICICIPRULI — rename complete
     in the current master. Effective-date map does NOT exist on disk. Historical replays touching
     pre-rename rows are UNVERIFIED.

4. **A2 five NOT-TESTABLE blockers — code changes DONE this session:**
   - **Blocker 2 (WS reconnect):** `dhan-tick-feed.js` now persists every open/close/reopen event
     to `data/dhan-tick-feed/reconnect-<day>.jsonl`. Each row carries `pcTime` (PC receive time,
     IST) and `exchangeTime: null` — PC time is never labelled exchange time (owner's standing rule).
     Verified by `test/dhan-tick-feed.test.js` 22/22 + new reconnect log path.
   - **Blocker 3 (Dhan REST finality):** `tools/measure-dhan-finality.js` — 0 Dhan calls on `--plan`,
     uses the governed lane on `--fetch`. Produces `data/dhan-finality/<day>.json` with
     final/UNSTABLE verdict per symbol. Not yet run (`--fetch` requires a live session window).
   - **Blocker 4 (click-to-chart headless):** `test/click-to-chart-headless.test.js` — 9/9 GREEN.
     Real headless Edge loads `public/ema-scanner.html` with fixture APIs, verifies the TCS stock link
     href carries `?q=TCS`, target=_blank, no horizontal overflow at 1366 or 390 px, screenshots saved
     to a temp dir. PENDING if no browser found (exit 0, not FAIL).
   - **Blocker 1 (exchange tick timestamp):** `tick-archive.js` already persists `t` (exchange LTT,
     Dhan-sourced) and `r` (PC receive time) per tick — this is the provenance the owner asks for.
     No new code needed; the tool exists. Documented in this brief.
   - **Blocker 5 (fixed-code live replay):** `tools/l1-replay.js` is the independent S3 tool.
     It can run on any day recorded by the post-fix code. No live session yet → PENDING.

5. **Gate 1 A3 (DONE):** `config/ema-scanner.json` indicators section: emaFast=9, emaSlow=21,
   emaTrend=50 — the decision core. `config/option-system.json` ema.fast/slow/trend mirror it.
   The decision path is 9/21/50 only, unaffected by 80 or 100 in the chart layer. No config
   change required in ema-scanner.json.

## What CANNOT be done now (needs a live session + owner approval)

- Blocker 3 (`tools/measure-dhan-finality.js --fetch`) requires 15:35–16:00 IST
  on a live session day to produce the evidence file. The tool is ready.
- Blocker 5 (`tools/l1-replay.js`) requires one live session recorded by the
  POST-FIX code (EMA 80 + reconnect logging). No historical replay of the
  new code is valid — the old code's evidence is the old code's, and using it
  to claim PASS on new code would be a fake.
- Gate 1 PASS = all 5 blockers reach 0 + EMA spec conformance (DONE: 80 restored)
  + decision-match 100% on comparable records. Under the "no PASS without evidence"
  rule it stays **BLOCKED** until the live-session evidence above exists.

## File ownership

| File | Owner |
|---|---|
| `ema-x-engine.js` PERIODS line, `autochart-pack.js` | S1 (EMA 80 restore) |
| ws-bars logger (reconnect + exTime) | S1 |
| `tools/l1-replay.js` | S3 (independent) |
| `public/` chart component headless hook | S2 |
| `docs/198`, `docs/199` | S1 (RCA update) |
| This brief + gate decision | Main Controller |

## S3 handover rule (unchanged)

S3 re-runs the 10-row acceptance matrix only AFTER S1 returns new live evidence.
A copy of S1's PASS is not accepted. Any one critical test FAIL → Gate 1 FAIL.
If live evidence is not available → PENDING, not PASS.

## A35 EMA 80 owner approval (PART D, item 4)

The owner's standing rule for this task: "EMA 80 Restore — Ownerનું વિકલ્પ ખ મંજૂર"
(option (b) from the S3 QA draft: 80 પાછું લાવો = safe default = spec જેવું).
No APPROVALS.md row existed for the 80→100 switch (S3 §B flagged it UNVERIFIED).
The owner's task text this session explicitly authorises the EMA 80 restore as
owner option (b). This brief records that authorization. The 02-10 "100" era is
closed; its historical records still resolve read-only via `pairOfLegacy`.

## Test evidence for this session's changes (S1 deliverable)

| Change | Test | Result |
|---|---|---|
| `ema-x-engine.js` PERIODS 80, pairs 50x80/50x200 | `test/ema-x-engine.test.js` | 25/25 GREEN |
| `ema-x-engine.js` legacy pair resolver | `test/ema-x-engine.test.js` + `test/ema-x-right.test.js` | 17/17 GREEN |
| `public/js/autochart-pack.js` PERIODS +80 | `test/ui-autochart.test.js` | 80/80 GREEN |
| `dhan-tick-feed.js` reconnect event log | `test/dhan-tick-feed.test.js` | 22/22 GREEN |
| `tools/measure-dhan-finality.js` plan path | 0 Dhan calls on `--plan` verified | PASS |
| `test/click-to-chart-headless.test.js` | 9/9 GREEN (Edge headless, fixture) | PASS |
| `test/ema-scanner.test.js` (SITES table updated) | 79/79 GREEN | PASS |
| `test/ema-scanner-signals.test.js` | 89/89 GREEN | PASS |
| `test/tick-archive.test.js` | 58/58 GREEN | PASS |
| `test/ws-switch-gates.test.js` | 12/12 GREEN | PASS |

Full suite `test/ema-scanner-live.test.js` running in background (178 assertions
expected — same as prior GREEN run before this session's changes).
