# server.js uncommitted hunks — read-only review (S1, 2026-11-24 ~23:15 IST)
Source: `git diff -U0 server.js` (+134/-48). Line = NEW file line. Nothing committed, nothing reverted.
Orders/Dhan column: "Dhan data" = market-data read only; no hunk adds an order endpoint or order call.
Test column: only tests I know by name from the continuity notes; "not verified" = I did not run it tonight.

| # | New lines | What it does | Session / task | Orders? | Dhan? | Covering test |
|---|---|---|---|---|---|---|
| 1 | 53, 244, 341, 844, 1592-1595, 7316, 15363, 15604-15608 | AmiBroker temporary detach: `AMI=require('./ami-integration')`; mount gate, stub bridge, skip Ami routes/consolidation/export/selftest when disabled | Codex 2026-11-08 (docs/AMIBROKER-TEMPORARY-DETACH.md) | no | no | Codex Ami-detach suites (not verified tonight) |
| 2 | 745, 4809, 4988 | NIFTY lotSize 65 -> `instrumentRegistry.lotSize('NIFTY')` (3 sites) | Codex STEP5 2026-11-08 | no (sizing input only; invalid -> refuses new entries) | no | Codex STEP5 suites (not verified tonight) |
| 3 | 783-786 | `getMarketSession()` now from `market-calendar.sessionAt(...,'NSE_FNO')` + `strategy-session.regularSession` (special sessions don't activate strategies) | Codex data/scanner batch 2026-11-08 | gates entries (no order code) | no | market-calendar / strategy-session tests (not verified tonight) |
| 4 | 3496-3510 | Greek fallback: `unresolved:true` placeholders -> null, not model zeros | Codex STEP13 | no | no | Codex STEP13 test (not verified tonight) |
| 5 | 9840 | log text "210-stock" -> "F&O stock" | Codex STEP3 | no | no | none needed |
| 6 | 9875-9878, 10106, 10231-10233 | Stock-options sweep uses dated NSE eligibility snapshot (`getUniverseSnapshot`), `sweepComplete===true` needed, `/api/stock-options/table` 503 when universe unavailable | Codex STEP3 | no | reads held data | Codex STEP3 suites (not verified tonight) |
| 7 | 11758-11760 | paper quote fn returns `null` (was 0) for un-quoted strikes | Claude 2026-11-15 fix | paper executor only | no | paper-risk tests (not verified tonight) |
| 8 | 15239-15243, 15363 | `_emaReadinessState = require('./ema-scanner')(...)` return value kept for readiness getter | Codex readiness panel | no | no | ema-scanner tests (ratchet already red, pre-existing) |
| 9 | 15414-15416, 15435-15444 | early915 mount closing block moved + `ema-fast/report-job` report line moved | S1 early915 / ema-fast (Claude Code) | no | no | test/early915.test.js 16 |
| 10 | 15485-15500 | range-scan mount: one batched Dhan equity-quote of F&O stocks every 60 s, INFO_ONLY score, `_rangeScan.start()` | S1 T280 | no | YES Dhan DATA (quote), share tool:range-live ~375 calls/day | range-scan tests (not verified tonight) |
| 11 | 15537-15541 | movement-tracker mount (read-only, loopback fetch) | Claude 2026-11-15 | no | no | not verified |
| 12 | 15659 | all-stock-news gets `getUniverse` | Codex STEP3 | no | no | all-stock-news tests (not verified) |
| 13 | 15662-15701 | news-ai-tagger, nse-official-ai, bot-auditor, source-links (flag OFF) mounts | Claude Code 2026-11-09 | no | no (AI via gateway, INFO_ONLY) | nse-official-ai 23, bot-auditor 14 (as recorded 11-09) |
| 14 | 15706-15724 | passive dhan-pool IPC + bot-readiness mount | Codex 2026-11-08 | no | no (credential-free, network-denied) | Codex pool/readiness suites |
| 15 | 15727-15732 | ema-vix-forward: bare `fs` -> `require('fs')` + log line | Claude Code 2026-11-09 | no | no | none |
| 16 | 15831 | graceful shutdown stops pool IPC | Codex | no | no | none |

Notes: hunks 1-6, 8, 12, 14, 16 are Codex-owned (Nov 8); 7, 11, 13, 15 Claude Code earlier sessions; 9, 10 S1 own.
Attribution is from AGENTS.md continuity + hunk comments, not from git blame (the hunks are uncommitted).
Risk worth a human look: hunk 3 changes session gating for every strategy; hunk 10 adds a recurring Dhan data call.
