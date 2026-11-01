# Project continuity

## 2026-11-01 — Backfill session view (portable report for cross-chat review)
Owner asked for a standalone overview of this chat's work so another chat can review/approve.
Full portable report: `docs/STOCK-PAPER-BACKFILL-SESSION-2026-11-01.md`. Snapshot at write time
(2026-11-01 12:34 IST): worker PID 7924 LIVE, `WAITING_WINDOW` (0 Dhan calls until 16:00 IST),
checkpoint cursor 81/428,370, 282,993 bars, failed 0, stale lock ARCHIVED (pid 27120, never deleted).
No code/config/live-strategy change this session; all work isolated in
`bt-data/stock-paper-1m-20261020/` + one disposable monitor `data/_probe/backfill-window-monitor.js`.

## 2026-10-29 — Backfill resumed: Dhan rollingoption now 1-day-per-request
Owner-authorized resume of the 10-20 stock-paper backfill, executed from the VM by the owner's direct "start" order.
Findings: (1) the Windows task `Codex-StockPaper-Backfill-1m` never ran since 10-20 — the job dir
`bt-data/stock-paper-1m-20261020` had been lost (owner rule DO NOT DELETE FILE: flag, do not re-delete).
(2) Map rebuild: `node tools/dhan-map-instruments.js --refresh --write` maps 210/210 static-universe symbols;
the 10 paper-universe extras were merged additively into `data/dhan/instrument-map.json`
(backup `data/dhan/instrument-map.json.bak-pre-backfill-merge-20261029`), now 218/218 mappable; `prepare` frozen
218 symbols × 428,370 task windows. (3) Measured 2026-10-29: `/v2/charts/intraday` 14-day windows work;
`/v2/charts/rollingoption` returns 400 DH-905 for any multi-day window (3-day, 14-day, full month, 2021 and 2026
all 400 with the exact S3-10-24 shape that returned 200 on 10-24). Dhan support (MadeForTrade forum thread by
Vipul_Goswami, 10-28; Dhan reply 10-29): expired-options handling changed — rollingoption now serves up to 1
trading day per request; iterate day-by-day. Confirmed by probe: single-day windows return 200 (NIFTY OPTIDX and
360ONE OPTSTK). Final patch in `tools/stock-paper-backfill.js`: any multi-day OPTIONS task fetches STRAIGHT to
single-day pieces (no wasted 400 probe; the 504-split path is kept for stocks only; an intermediate 400-split
variant was also written and superseded — both kept at
`backups/claude-backfill-1daycap-20261029/stock-paper-backfill.js`); test/stock-paper-backfill.test.js
call-count expectations updated to the day-piece model; 36/36 tests PASS. Verified live: option day-requests now
return 200, 0 failures, cursor advancing (last measured cursor 19/428,370, 60,901 bars).
CHECKPOINT / RESUME: `bt-data/stock-paper-1m-20261020/status.json` (cursor) + per-day cache files; a new run
continues from the cursor and re-uses cached days (0 refetch). Stale VM locks are ARCHIVED, never deleted.
SCALE (measured): the 1-day cap turns the 428,370-task plan into ≈1.9 M option day-requests ≈ 96 nonstop days at
the tools 20k/day share (stock 1m windows stay 14-day chunks). No budget raised. The VM reaps any backgrounded
node process when a tool call ends, so sustained/overnight progress must run on the owner's Windows machine:
`node tools\stock-paper-backfill.js run --yes-call-dhan` (market-closed window only, as before) — it resumes from
the checkpoint. `phase4-dhan.js` hardcodes the Windows ROOT, so the VM side needs its root-shim for direct runs;
on the PC that path is already correct and no shim is needed.
BOARD (same session): the worker now mirrors its checkpoint + the shared Dhan counter (budget) to
`public/stock-paper-backfill-status.json` on every update (0 Dhan, static-served, gitignored as a
generated artifact). New page `public/backfill-board.html` (rail entry added under "stock") polls ONLY
that mirror — 0 broker calls — and shows: progress band (pct/cursor/bars/failed/measured pace+ETA), an
AI-diagram pipeline with live per-stage tint (universe→window-gate→1-day-requests→validate/cache→checkpoint),
budget lanes (tools 20k + global 90k with a bySource table), and a day-long bars sparkline persisted in
localStorage (missing fields show "—"; STALE/PAUSED/GATED states named, not hidden). ui-shell + backfill
36/36 tests PASS. Static only: NO server.js/restart needed — the running bot serves public/ already. Note:
stale `worker.lock` files were ARCHIVED (copied to `.stale-*`), not deleted, per the project's DO-NOT-DELETE
rule; no data, cache, or source file was removed.

## 2026-10-20 — Dhan backtest data download
Owner explicitly requested downloading the discussed stock + CALL/PUT history using the existing Dhan subscription. Codex owns `tools/stock-paper-backfill.js`, its tests/docs and the isolated local `bt-data/stock-paper-1m-20261020/` job. Scope: current F&O stocks, five years ending19-Oct, one-minute underlying + monthly nearest rolling CE/PE ATM±3, no indices. Reuse existing1m stock caches; keep missing/failed data explicit. Existing budget/auth/window gates remain; no live bot restart, orders or S3 strategy/run change. See docs/STOCK-PAPER-BACKFILL.md.

## 2026-10-20 — SuperTrend / EMA match alerts
Owner clarified that a matching SuperTrend + EMA signal must alert. Codex owns `stock-paper-alerts.js`, scoped mount lifecycle, Stock Paper alert history/toasts and tests/docs. New same-direction finalized3m confirmation emits one INFO_ONLY bot-inbox alert, with persisted per-symbol dedup across restart. All current F&O stocks and enabled index observations are scanned from held data only; no order or global strategy change. Activation remains after-close under existing restart checks.

## 2026-10-19 — SuperTrend with EMA
Owner requested SuperTrend Length10/Factor2 with EMA. Codex owns the additional read-only `supertrendEma` observation under stock-paper movement and its UI/tests/docs. EMA9/21, finalized3m candles, stable new-signal identity, INFO_ONLY evidence score and no-chase apply. No change to global strategy parameters or order automation. See docs/STOCK-PAPER-MOVEMENT.md; activation follows existing after-close restart checks.

- For work on this project, read `MEMORY.md` to recover the saved S1 / S2 / S3 context, then consult only the source documents relevant to the task.
- The owner confirmed on 2026-10-15 that "all three chats" means S1 (backend), S2 (UI), and S3 (backtests). Their saved Markdown records are indexed in `MEMORY.md`.
- For stock / stock-option learning or analysis, also read the owner-supplied learning reference linked in `MEMORY.md`. The owner explicitly restricted trading study to **NSE F&O stocks and their stock CALL/PUT options only** on 2026-10-15. They subsequently explicitly included **NIFTY constituent contribution as market context** in bot learning; this does not include index-option trading. See `docs/learning/STOCK-LEARNING.md` for the implementation and activation boundary. Use Gujarati reporting preferences. Recheck dated market facts and research claims before relying on them for a current answer.
- Treat the dated memory as history. Verify current task status and authorization against the latest user instructions, `TASKS.md`, `APPROVALS.md`, `TEAM-PROTOCOL.md`, `WORKLOCK.md`, and the relevant session log before acting. Saving a pending task does not authorize executing it.
- Reply to the owner in Gujarati script; preserve code, paths, and identifiers in English.
- Owner report preference (2026-10-16): avoid long prose. For stock/option/movement reports lead with a compact table (`Prediction score 1–10`, `+ / − / ±`, `CALL / PUT / WAIT`) and an if-this-then-that flow diagram covering bullish, bearish and unclear outcomes. Use simple Gujarati, explicit trigger/confirmation/invalidation/no-chase, label missing inputs `ડેટા મળ્યો નથી`, and end with `આગળનું પગલું`. Treat the score as evidence strength, not a guaranteed probability. Details remain concise with source/date.

## 2026-10-16 — Index movement observation
Owner explicitly requested “INDEX PAN ADD KARO” for the One-side movement panel. Codex may add configured NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY and SENSEX observations in the existing feature worktree and activate after close under the same restart checks. This extends detector observation only; paper orders/news reports remain F&O stocks. Indices use explicit price-only rules with volume/VWAP not applicable. See docs/STOCK-PAPER-MOVEMENT.md and PROGRESS-CODEX.md.

## 2026-10-15 — Codex independent owner-approved feature
The owner explicitly instructed Codex to implement Stock Paper + Gujarati OpenAI News/OI reports independently in this same bot, including backend, UI, tests and after-close activation. For this feature Codex owns stock-paper*, stock-report*, openai-stock-report*, their tests, public/stock-paper.html and associated JS/CSS, plus scoped integration edits to server.js, rail.js, feed/subscription manager, paper-books, api-spend, pricing and launcher. This direct owner instruction supersedes S1/S2 handoff requirements for this feature only. Work occurs on codex/stock-paper-news in a separate worktree; existing work is preserved. No broker orders; shared risk limits and after-close <=1/hour restart checks remain. See PROGRESS-CODEX.md.

## 2026-10-17 — All Stock News
Owner requested a separate All Stock News tab for every NSE F&O stock, with Court/Legal, Fraud/Governance, CEO/Management, Employee/Labour and material low-source-coverage views. Codex owns `all-stock-news*`, `public/all-stock-news.html`, its UI/test files, the optional `impactScore` preservation in `stock-news*`, and scoped `server.js`/`rail.js` integration. Public official and media sources only; an allegation is not a finding, and `LOW_SPREAD` is collector coverage rather than evidence of suppression or direction. See `docs/ALL-STOCK-NEWS.md` and `PROGRESS-CODEX.md`.

## 2026-10-23 — S2 live check: T264 dashboard "No plan — no quote yet"
Measured 10-23 11:2x by S2 (UI session, GET only, 0 Dhan calls): the live bot boot
(bootId 1792707060258, 08:52 IST) now answers GET /api/trade-plan/banknifty with HTTP 503
{"ok":false,"error":"No recorded BANKNIFTY quote is available","code":"NO_QUOTE","reason":"Dhan returned
no usable price for BANKNIFTY"} — S1 T263 (06448aaa) is LIVE, which was the last unmet dependency of
S2 T264. The S2 dashboard.html plan card renders "BANKNIFTY — No plan — no quote yet" with structure
chip "—" (exact 503 shape exercised in-page; no NIFTY/SENSEX change). S1: T263 live-check is met, T263
may be closed; T264 live check passes (commits ec3151ce + b008a8f8). No code change, no commit, no restart.

## 2026-10-20 — Five-year event study (in progress)
Owner requested a separate-agent retrospective F&O stock/CALL OI-volume study for 2021-10-20..2026-10-19, lags 2/3/5 trading sessions, major moves and linked legal/governance/management news. Codex owns tools/stock-event-*.py, their tests, docs/STOCK-EVENT-*.md and isolated outputs/stock-event-study. Agents event_data/event_backtest/event_news own extraction/measurement/news respectively; root owns protocol/report/integration. No S3 frozen study, source archive or live trading changes. Frozen protocol: docs/STOCK-EVENT-STUDY.md. Extraction and minute download remain incomplete; seed news is not complete historical coverage. Do not infer completion from tests or running workers.
