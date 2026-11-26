# AmiBroker temporary removal — owner request 2026-11-08

`config/ami-integration.json` sets `enabled:false`. Only an explicit boolean true
can restore the integration, after a fresh owner request and a checked restart.
Missing/malformed configuration also leaves the integration disabled.

- The server exposes `/api/integrations/amibroker` with the boot-loaded state.
- Ami-specific API routes return HTTP503 `AMIBROKER_TEMPORARILY_DISABLED` before
  any receiving, order, storage, reset, symbol-building or export handler runs.
- Direct Ami HTML links show an explanatory disabled page; navigation and the
  dashboard/home Ami cards stay hidden. Shared pages retain their non-Ami data.
- No bridge instance/route registration, consolidation interval, scoring/alert
  timer, export interval/EOD job or futures-export tap starts while disabled.
- Internal Ami index votes and move-watch Ami input are explicitly unavailable.
- Ami CSV reads are excluded from shared stock charts; their existing fallback
  source/timeframe remains labelled and is not presented as an Ami continuation.
- History, raw exports, credentials and the Windows AmiBroker installation are
  preserved. Dhan subscription settings and order permissions are unchanged.

Offline acceptance: `node test/ami-integration-detach.test.js` and
`node test/ui-ami-detach.test.js`. Neither starts the live bot nor sends broker orders.
After activation verify new boot, health, disabled integration state, rejected
Ami routes and preserved `/api/signal` / normal stock scanner routes. Never infer
activation from this document; see PROGRESS-CODEX.md for measured runtime status.
