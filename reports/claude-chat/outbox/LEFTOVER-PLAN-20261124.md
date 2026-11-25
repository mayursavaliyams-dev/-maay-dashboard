# LEFTOVER plan 2026-11-24 17:3x (S1, ORDER-1715 a / ORDER-1640 #3) — batches of <= 20 files, tests before each commit

Done: batch 1/6 = 01faa1b35 [codex] 13 files (stock-paper movement/engine/alerts, stock-option table/options/chain,
option-warehouse, opt-candles-archive + tests; 9 test files pass 1 / fail 0 each; secret scan 0).

NEVER commit (secret pattern, left as they are): PROGRESS-S1.md, test/api-spend.test.js, test/ema-scanner-live.test.js
OWNER REVIEW (not touched): server.js, execution-engine.js, risk-guard.js (order path) ·
  live coordination files (restoring would wipe what the runners/Claude chat read now): AGENTS.md, MAILBOX.md,
  APPROVALS.md, MEMORY.md, PROGRESS.md, PROGRESS-CODEX.md, PROGRESS-S3.md, TEAM-PROTOCOL.md, WORKLOCK.md ·
  live runtime data (restore = revert the bot's state): data/alerts-inbox.json, data/config-overrides.json,
  config/ema-cross-watchlist.json, bt-data/opening-drive-forward.jsonl

Next batches (commit if the tests pass; else archive/leftover-20261124/<path> + git restore):
 2 ema-scanner/{candles,index,report,ws-bars}.js, ema-cross.js, orb-scanner.js, move-watch.js + test/ema-scanner,
   move-watch, ui-bars-chip, ui-ema-latency tests
 3 market-calendar.js, config/market-holidays.json, instrument-registry.js, registry-drift.js, dhan-chain.js,
   dhan-connector.js, nse-sources.js, warehouse-capture.js, signal-paper-engine.js, afternoon-engine.js + tests
 4 api-spend.js, claude-ai.js, ai-agent.js, ai-keys.js, pine-converter.js, preflight.js, preflight-credentials.js,
   package.json, package-lock.json, data-explorer-mount.js, all-stock-news.mount.js, ami-signals.js
   (claude-ai.js / pine-converter.js hit a loose key-word regex: check the hit is code, not a value)
 5 public/* (S2 UI) + ui-* tests
 6 tools/* + scripts/* + docs/* + .env.example/.gitignore/antigravity-bridge.afl (D) — docs not needed by the bot → archive + restore

## FINAL 17:3x (owner 17:2x: "keep them as owner review, continue batch 2")
Committed 8 batches / 109 files: 01faa1b35 (1), c36306b75 (2), d7da7d9df (3), 430d30496 (4), 48ae2db52 (5a),
29ac28617 (5b), 0d12fc7bd (6a), dc19ec1c1 (6b). Batches 2–6a were done by the S1 runner 17:17–17:18.
Archived + restored (copy verified byte-equal first): 5 docs → archive/leftover-20261124/docs/; antigravity-bridge.afl
deletion undone (git restore). No file deleted.
Left as they are (20): secret pattern 3 (PROGRESS-S1.md, test/api-spend.test.js, test/ema-scanner-live.test.js) ·
owner review: server.js, execution-engine.js, risk-guard.js, all-stock-news.mount.js (its test fails on baseline too),
coordination AGENTS/APPROVALS/DAILY-REPORT/MAILBOX/MEMORY/PROGRESS-CODEX/PROGRESS/TEAM-PROTOCOL/WORKLOCK,
runtime data alerts-inbox, config-overrides, ema-cross-watchlist, bt-data/opening-drive-forward.jsonl.
Known red tests not caused by these commits: ema-scanner registration ratchet, ema-scanner-12m-basis and phase4-sim
(old C:/Users/Admin path in bt-validate.js / bt-phase4-data.js).
