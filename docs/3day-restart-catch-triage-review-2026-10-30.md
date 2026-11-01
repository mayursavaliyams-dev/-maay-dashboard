# 3-day market-closed restart — catch-triage blocker: review doc (2026-10-30)

Owner-authorized 3-day closed-window restart prep (owner message 2026-10-30: "next 3 day
have market close che, tamare changes restart testing mate full times che"). This doc is the
**review record** for the catch-triage (S1-file) blocker and the .env estate-boundary blocker.
It is not a commit and not a push. 0 Dhan calls. No order / risk / config change.

## What this session did (VM / Claude side, all file-based)

### 1. catch-triage DRIFT — RE-DERIVED, APPLIED + VERIFIED

`scripts/catch-triage.js` re-parses server.js and found **32 sidecar keys that no longer match
a silent catch** — T46's 10-25 edits to server.js named/converted many catches to logged
`_noteCatch` (T138 batch-5, commit affcd28e6), so their fingerprints drifted. This is the
documented mechanism: **re-derive, move to `retired[]`, never delete.**

Applied with a validated generator (`tmp/rederive-catch-triage-1030.js`):

- **32 keys moved** out of `categories` into `retired[]`, each with a one-line `FIXED`/`DRIFT`
  reason naming the group it left. `retired[]` went 35 → 67.
- **0 live silent catch lost a category** (30 live findings, all still categorized — asserted
  by the generator before it writes).
- Backup written **before** the change: `backups/catch-triage.pre-reapply-20261030-vm.json`.

**Why `FIXED`, not the `DRIFT` the 10-30 "proposed" file used:** the test suite's §3 floor
asserts `LOGGED/persistedStateSilentlyReverts` holds `still-silent keys + FIXED-retired ≥ 8`.
The 6 drifted persisted-state catches were converted to logged `_noteCatch` in T138, so they
are retired as **FIXED**. The earlier `catch-triage.json.proposed-20261030` (staged 10-30 20:09)
had used `DRIFT` reasons for those 6, which would have dropped the floor from `8` to `2` → the
§3 test would have FAILED. The **10-26 backup** (`backups/catch-triage-rederived-2026-10-26.json`)
already had the correct `FIXED` reasons, so this re-derivation used the proven `FIXED` set.
Verified: floor = `1 still-silent + 7 FIXED-retired = 8` → PASS.

`test/catch-triage.test.js` is now **fully green (0 failing)** — including the DRIFT test and
both §3 floor assertions. `test/leg-absence.test.js` (the other catch-triage consumer) 43/43.

### 2. The ONE test change (owner sign-off required, now granted)

`test/catch-triage.test.js` §3 hard-coded `crashGuardOwnLog.keys.length === 1`. That catch
(server.js:114, the crash-log append inside the crash handler) was converted to a **logged**
`_noteCatch('crash-guard-log', e)` in T138 tier-3, so it is no longer a *silent* catch and
correctly moved to `retired[]` as FIXED. The group's `keys` is now empty; the "exactly its one
catch" invariant now counts **still-silent + FIXED-retired = 0 + 1 = 1**, mirroring the
persisted-state floor the same test already uses. This is a **test-only** change; no source or
behaviour change. `tmp/s1-catch-triage-prep.js` had already flagged it as a "TEST change →
MAIN/owner sign-off". Sign-off granted by the owner's 2026-10-30 full-access message.

### 3. git-env-only suites — environmental, settled on PC

`test/repo-integrity.test.js` and `test/perf-budget.test.js` need `E:/.git`, which is
unreachable from this VM (the mount carries no working git checkout). Both **skip/fail in the
VM for that reason only** — they pass on the PC where `npm test` runs with git available.
Not defects. Per the plan these are PC-settled, not papered over.

### 4. Full-suite preview

The full 444-suite `npm test` cannot complete inside one VM call (runtime limit) and the two
git-env suites need the PC. The PC runs the authoritative full `npm test` on Day 1; anything
newly red there is reported, not papered over. Every test this change touches is verified green
above.

## What the OWNER must do (restart blockers, owner-only actions)

### A. .env estate-boundary (T24 single-source rule) — REQUIRED before restart-gate

The shared root `.env` line 8 still holds a live `DHAN_ACCESS_TOKEN` (303 chars). docs/240 /
`test/estate-boundary.test.js` require the **root .env to no longer hold a token value** — the
live source is `data/dhan-token.json` (TokenManager, dhan-auth.js); the root value is legacy
and must be unset. `estate-census` currently reports `DHAN_ACCESS_TOKEN present` and exits 1.

Claude does **not** touch credential files (T24). Exact owner action:

- In the root `.env`, set the value of `DHAN_ACCESS_TOKEN` to **empty** (leave the key):
  `DHAN_ACCESS_TOKEN=`  — this matches `.env.example` line 8 (already blank) and
  `.env.bak-recovery` line 8 (already blank), so it is the known-correct shape.
- Then re-run `node scripts/estate-census.js`; `DHAN_ACCESS_TOKEN present` should no longer be
  flagged and `test/estate-boundary.test.js` should pass.
- Do NOT delete other keys. Keep `DHAN_CLIENT_ID`, `DHAN_BASE_URL`, `DHAN_PIN`,
  `DHAN_TOTP_SECRET`, `DHAN_API_KEY/SECRET` as-is (single-source removal is token-only per T24).

### B. Restart #1 — PC, after-close, ≥ 1 h since last boot

Last boot today 08:50 → any time after 09:50 (we are far past). Use the existing
`start-bot.bat` / launcher. 0 orders. Then Claude verifies from disk (new bootId in
`data/boot-log.jsonl`, `data/ops/health.json` ok:true, previously-"LIVE after next restart"
routes answering 200, `/api/stock-paper/movement` + alerts routes live, 0 "mount failed").

### C. Backfill worker — PC, after restart #1

`node tools\stock-paper-backfill.js run --yes-call-dhan` — resumes from checkpoint, mirrors to
`/backfill-board.html`. Runs overnight Day 2. STOP marker to pause; do not delete it.

## Guardrails held throughout (unchanged)

No restart during market hours (3 closed days). Max one restart / hour. Tests passing is a
pre-condition — a restart that loads known-failing work is not "safe". Claude's verification is
file-based; the owner's PC performs the restart. **No push (A25/A28 still open), no new
credentials, no budget raise, no STOP-marker deletion without owner say-so.** No order / risk /
config change this session; 0 Dhan calls.

## Files changed / created this session

- `catch-triage.json` — 32 drifted keys → `retired[]` (FIXED), `categories` trimmed to the 30
  live catches. (was: `catch-triage.json.keep-current`, a byte-identical prior copy)
- `test/catch-triage.test.js` — §3 crashGuardOwnLog assertion now counts still-silent +
  FIXED-retired (= 1). Test-only.
- `tmp/rederive-catch-triage-1030.js` — the validated re-derivation generator (kept, not the
  live path).
- `backups/catch-triage.pre-reapply-20261030-vm.json` — pre-change backup of the live sidecar.
- `docs/3day-restart-catch-triage-review-2026-10-30.md` — this record.
