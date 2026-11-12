# Expiry-Friday-5x: session and stock-option learning memory
## 16 October — owner report presentation preference

For every future stock, stock-option or movement report, use simple Gujarati and avoid long paragraphs. Lead with a compact table containing `Prediction score 1–10`, direction `+ / − / ±`, and `CALL / PUT / WAIT`. Then show a small flow diagram in the form `જો આ થાય → તો આવું થઈ શકે → શું કરવું`, covering bullish, bearish and unclear/range outcomes. State the trigger, confirmation, invalidation/cancel level and no-chase condition. A score is an evidence-strength study score, not a guaranteed probability; if live price, IV, volume, OI or level data is missing, write `ડેટા મળ્યો નથી` and use `WAIT`. Keep the detailed evidence available below the diagram, but concise and source/date labelled. End with `આગળનું પગલું`. Owner explicitly requested this preference be saved in memory and used from the next report onward.

## 16 October — index movement scope

Latest owner request “INDEX PAN ADD KARO” extends the One-side movement observation panel to the configured NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY and SENSEX indices. Their `one-side-index-v1` mode is explicitly price-only: no index volume/VWAP is fabricated. The original F&O stock detector retains volume/VWAP and eligibility/ban checks. Paper orders and news reports remain F&O stocks; no index-order authorization or strategy-validation claim follows from observation. Read PROGRESS-CODEX.md for verified activation, not the older pending note below.

At 18:36 IST the owner reported saved report data was not visible after reopening the page. Data was intact; the UI had no reload restoration. Main2422ca38 is live on PID14576/boot1792155903105 and now restores the latest exact stock/expiry report with a read-only GET. Live desktop/mobile verified 360ONE's 14 news, 2 Futures and 78 Option rows with no POST/paid call. AI narrative remains unavailable because the existing key returns401; factual tables remain visible. See PROGRESS-CODEX.md.

## Latest owner direction — independent Codex work, 15 October

The owner explicitly approved the complete Stock Paper + Gujarati OpenAI news/OI implementation plan and asked Codex to own backend, UI, tests and after-close activation in the **same bot**, independently of Claude. Use branch/worktree `codex/stock-paper-news`; preserve shared changes. Details: [feature documentation](docs/STOCK-PAPER-NEWS.md) and [Codex progress](PROGRESS-CODEX.md). No additional approval is needed for the approved feature or its after-close restart under the existing checks. Current key reuse and a $5/IST-day report cap are approved, alongside the ₹4,500/month/P3 guard. This authorizes paper stock options only, no broker orders.

Older learning activation notes below are historical: S1's verified restart at 17:12 IST on 15 October loaded the earlier stock/NIFTY learning modules (PID 28980, bootId 1792064513716). Read PROGRESS-CODEX for the later Stock Paper activation; do not infer deployment from source files alone.

Stock Paper activation verified by Codex at **19:10 IST on 15 October 2026**, feature commit `40d97eb8`, server PID 46092 / bootId 1792071621675. Paper UI, news/OI tables and exports are active; ops health and previous learning routes passed. The bounded HDFCBANK live report saved factual data but **Gujarati AI is blocked by the existing key's HTTP 401 / invalid_api_key**; no paid generation or report charge occurred. Key presence is not authentication. Secure credential setup and one successful live AI verification remain; see PROGRESS-CODEX for cache recovery and the restart limit (next restart no earlier than 20:10 IST). No broker orders were made.

**Latest owner direction, 15 October 2026:** proceed now without completing new API-key setup ("API KEY NAI THAY EMJ SATRT KARO ATIYRE"). Defer key creation and live AI verification until the owner asks to resume; do not block Stock Paper/news/OI operation on credentials or keep asking for a key. At 20:14 IST the existing bot remained healthy, Stock Paper returned HTTP 200, and all 213 F&O symbols loaded; no restart was needed. Gujarati AI narrative remains unavailable while factual reports and paper functionality run with the existing market/session/data gates.

**16 October owner request:** “one side moevment detaction use karo”. Added a selected-F&O-stock, completed three-minute one-direction observation to Stock Paper: EMA9/21 slopes/alignment, VWAP, six-step efficiency, directional highs/lows, pullback and no-chase checks. It uses held FINAL candles, requires no API key, and is `INFO_ONLY / UNMEASURED_V1`; CALL/PUT is a study side, not an automatic order. Earliest complete seven-candle window is 09:36:05 with prior-session warm-up. See [detector rules](docs/STOCK-PAPER-MOVEMENT.md). Focused tests passed. **Backend activation remains pending after-close restart**: the current bot booted at 08:51 on 16 October; its one-hour gate falls inside the no-restart market window. No automatic Codex restart task exists and none was created. Do not claim the new detector is live until its endpoint and new boot are verified; existing Stock Paper continues running.


Saved: **2026-10-15, Asia/Calcutta**. The owner explicitly requested preserving the Markdown files for all three chats and confirmed **S1 / S2 / S3**.

This is persistent local project context. The archive preserves the existing session progress files in full, not a verbatim export of the original chat conversations. It does not establish that account-level ChatGPT memory or automatic Codex memory generation was updated. `AGENTS.md` directs future Codex work in this repository to this index.

## Owner-supplied stock and stock-option learning reference

Added **2026-10-15** from the owner's attached `Pasted text.txt`, titled **Ajay — Trading Memory (14 Oct 2026 સુધી)**. The owner described it as a Markdown file for **stock + stock-option learning**.

Full, unchanged reference: [AJAY-STOCK-STOCK-OPTIONS-LEARNING.md](docs/memory/2026-10-15/AJAY-STOCK-STOCK-OPTIONS-LEARNING.md). Exact-copy check: **11,554 bytes**, SHA-256 `5C589D30C264002E1120189858C5D2DA372C9BBB1DE7DC6730880BB0E32B71AA`.

Use this as learning context and the owner's preferences:

- **Focus (owner clarified 2026-10-15): NSE F&O stocks and their stock CALL/PUT options ONLY**, especially intraday, BTST, event-driven moves, and long straddles. Index instruments/options and non-F&O stocks are excluded from this work. This explicit clarification supersedes the original reference's weaker "index options are not the main focus" wording. The stated +400% to +2500% option-move target is an aspiration, not a validated return expectation.
- **Chart context:** 3-minute charts, EMA 9 (yellow), EMA 21 (blue), the 3-minute opening range, and VWAP. Angel One `todaylist` is a named watchlist; Dhan is a data source. InvestingPro monthly picks are a separate medium-term investing interest.
- **Communication:** simple Gujarati script, explain a technical term on first use, English tickers/numbers, tables for trading reports, source/date beside facts, and an ending labelled `આગળનું પગલું`. Prefer one best-supported choice; if evidence is missing, say `ડેટા મળ્યો નથી`. Informational chats should not contain code unless subsequently requested.
- **Per-stock report fields:** score 1-10, direction `+ / - / ±`, and options side `CALL / PUT / WAIT`. These are requested presentation fields, not permission to fabricate a score or recommend a side without sufficient evidence. Use WAIT / unavailable where appropriate.
- **Report structure:** use the source's numbered sections 0-8 when preparing a full market report: timestamp/data age, short summary, market table, stock table, top-three detail, avoid/chase list, next seven days, unverified items, and the closing information disclaimer. The source calls this an eight-section pattern but actually enumerates 0-8; preserve the listed structure.
- **Before discussing an option purchase:** follow the source's seven-point IV checklist: seven-day ATM CALL/PUT IV; current versus prior straddle cost; price/IV/time contribution to premium changes; breakeven move; past event moves; IV-crush risk; and days to expiry/theta. Missing inputs stay explicitly missing.
- **Learning discipline:** distinguish underlying-stock returns from option returns. Preserve the user's recorded wait-for-confirmation, no-chase, expiry/delivery, and evidence-before-real-money preferences as context; verify current contract/exchange details when applying them.

The reference also contains research percentages, individual-stock result histories, October price levels, market/macro claims, an events calendar, and project status. **These are owner-provided historical notes as of 14 October, not independently verified current facts.** Verify the original data/source, date, and methodology before using them in a current analysis. Do not present the file's `ચકાસેલા` label as verification performed in this chat.

For operational work, reconcile its dated project section with newer session evidence, the current task/approval boards, and direct user instructions. In particular, its push/schedule rules and old latency/subscription figures should not silently replace current operating records. Its listed reviews and event follow-ups are context, not newly scheduled jobs or authorization to place trades. Saving this learning reference does not train or modify a model.

## Visual learning target: large stock-option movement

On 2026-10-15 the owner supplied [this chart](docs/memory/2026-10-15/STOCK-OPTION-MOVEMENT-REFERENCE.png), saying they want to catch moves like it in stock options. They confirmed **3-minute timeframe** and selected **chart study with testable entry/exit rules**, rather than bot/scanner implementation, for the current task.

Subsequent explicit scope: **"only work in F&O STOCK NA"**. Apply this study only to F&O-eligible stocks and their stock options. Any future historical test must verify F&O eligibility on the test date and report stock-option results separately; index results do not validate this target. This clarification updates study scope, not runtime subscriptions/configuration or a frozen research run's approval state.

- Visible sequence: narrow range, sharp rise, pullback/consolidation, another rise, then holding near the upper area. These are visual descriptions, not proof of predictive edge. The instrument, date, stock-versus-option chart type, price axis, expiry/strike, indicator labels and volume are missing. Do not identify the colored lines or infer a percentage return. A historical BUY marker does not establish when it originally appeared.
- Keep early breakout notification separate from a later pullback entry; measure returns only from the actual executable entry. Do not claim the initial move was captured by a signal that appears later.
- The closest existing continuation hypothesis is [STRATEGY-S3-E5.md](STRATEGY-S3-E5.md), which defines underlying-stock signals, completed candles, next-bar entry, and separate option exits. It is not a dedicated initial-base-breakout detector. Its frozen rules must not be silently amended to fit this picture.
- Read-only code audit: `ema-scanner/signals.js:173` requires a new EMA cross, so it can omit a later continuation setup while the averages remain aligned. Running Strikes describes the move so far and is INFO_ONLY; its mixed stock/index H5 summary is not stock-option profitability evidence.
- More current historical measurement than the owner's old 5.0% note: [official capture census](reports/capture-census-official-2026-10-13.md) reports stock early capture **10/184 = 5.4%**, 85 late and 89 missed, across just 2026-10-09 and 2026-10-12; random average approximately 14%. [T135](reports/T135-2x-miss-study-2026-10-13.md) reports that 71% of missed/late moves started before 09:45. These are historical diagnostic results, not a current live score.
- Data inspection found stock-option rolling caches with 5-minute bars; those cannot reconstruct 3-minute candles. The inspected official stock-option 1-minute caches cover 2026-10-09 and 2026-10-12 with incomplete/selective contract coverage, no stock OI values, and no IV column. Exact screenshot replay needs symbol/date and, if applicable, CE/PE, strike and expiry. Do not substitute index-option results or underlying-stock returns for stock-option returns.
- E5 remains unrun/WAITING-OWNER under A21 (E4 dependency) in the inspected task board. This learning discussion does not resolve A21 or authorize running that study. No runtime code or trading settings were changed for this chart study.

## Bot learning implementation (owner-authorized 15 October)

The owner subsequently requested **“APDO BOT LEARNING KARA VO”** and explicitly selected **both stock-option movement and NIFTY constituent contribution**. This supersedes the earlier chart-study-only scope for this new task. Trading evidence stays F&O-stock-option-only; NIFTY attribution is permitted market context, not index-option trading.

Implementation and activation details: [Stock learning](docs/learning/STOCK-LEARNING.md). Local evidence report: [LEARNING.md](outputs/stock-learning/LEARNING.md). The initial strict join retained 1,246 retrospective diagnostic observations from two sessions, PF approximately 0.516; 0 verified 3-minute costed samples. Missing historical measured expiry and timeframe are not invented. New H5 observations capture immutable three-minute features and validated NIFTY context after the new code loads. The stored top-ten NIFTY weights are dated 30-Sep, only 52.27% coverage; absent stocks are never assumed flat.

This adds actual local evidence evaluation and prospective logging code; it is not LLM model training. Offline report completed; running bot not restarted or claimed activated. No automatic trading weight changes, strategy promotion, live order or E5 run. The owner subsequently approved **A20 after-close restart** as recorded below; no further permission question is needed for that action.

## The three saved records (archive)

| Session | Responsibility | Current working log | Preserved copy, 2026-10-15 |
|---|---|---|---|
| S1 | Backend, engines, data collection, operations, backend tests | [PROGRESS-S1.md](PROGRESS-S1.md) | [Saved S1](docs/memory/2026-10-15/PROGRESS-S1.md) |
| S2 | Pages, shared UI, charts, browser checks, UI tests | [PROGRESS-S2.md](PROGRESS-S2.md) | [Saved S2](docs/memory/2026-10-15/PROGRESS-S2.md) |
| S3 | Isolated research, historical data audits, backtests | [PROGRESS-S3.md](PROGRESS-S3.md) | [Saved S3](docs/memory/2026-10-15/PROGRESS-S3.md) |

The three copies were checked against their sources with SHA-256. [manifest.json](docs/memory/2026-10-15/manifest.json) records file sizes, source modification timestamps, capture time, and hashes. The dated copies are a fixed snapshot; subsequent changes belong in the working logs or a new dated snapshot.

## How to resume

- Use this summary for orientation, then read the newest relevant entries in the working logs. Logs include earlier states that later entries supersede.
- For present assignments, dependencies, and owner decisions, consult [TASKS.md](TASKS.md), [APPROVALS.md](APPROVALS.md), [MAILBOX.md](MAILBOX.md), and [IDEAS.md](IDEAS.md).
- For ownership and operating rules, consult [TEAM-PROTOCOL.md](TEAM-PROTOCOL.md) and [WORKLOCK.md](WORKLOCK.md). S3's boundaries are specified in WORKLOCK; its research definitions are in [STRATEGY-S3.md](STRATEGY-S3.md) and the associated study documents.
- These notes record what the sessions reported. No runtime checks, strategy reruns, or application tests were performed while saving memory. A reported historical test pass does not establish that today's working tree is green.
- Old handoffs such as `docs/CONTEXT-SHORT.md`, `docs/MASTER-CONTEXT.md`, and `docs/CHATGPT-HANDOFF.md` contain July history and must not override October session records. `CONTEXT-SHORT.md` explicitly marks itself superseded.

## Shared context and decisions

- Project: Antigravity / Expiry-Friday-5x, an Indian stock and index options research and paper-trading system. The owner is Ajay; user-facing replies should use Gujarati script.
- Keep S1 backend, S2 UI, and S3 research ownership distinct. S3 owns `backtest-s3/`, `data-s3/`, `reports/s3/`, `test/s3/`, and its strategy/progress files; it does not operate the live bot or alter its configuration.
- Current protocol prohibits live orders / Phase 9 and exposing credentials. Preserve the distinction between missing data and zero, measured evidence and hypotheses, and INFO_ONLY research and validated strategies.
- TEAM-PROTOCOL records a Dhan budget of 90,000 calls per IST day: bot 50,000, S1 tools 20,000, S3 20,000; S3 fetches only 16:00-08:00 IST through the shared counter. Re-read the current protocol before any API work.
- **A20 resolved by the owner on 2026-10-15 at approximately 14:54 IST:** “S1ને બજાર બંધ પછી restart કરવાની છૂટ આપું છું”. S1 may restart after market close, following passing checks and the existing maximum-one-per-hour rule. The owner acknowledged that other pending changes also load on restart. Permission is granted; do not ask again. Permission alone is not proof that a restart or activation occurred.

## S1: latest recorded state

Source: saved S1 log, final 2026-10-14 and 2026-10-15 entries.

- The last reported full backend/project suite was **401/401**, run 00:15-00:19 on 2026-10-15. The 08:04 run started at its stop-new-work deadline and performed no new code work or tests.
- Implemented changes still awaiting a restart in that log: T227 subscription snapshot priming, T233 pure `/plan`, T236 previous-session close correction, T168 section 4 nonblocking filings refresh, and T244 step 1 scanner wait-reason logging. Do not describe them as already active without checking runtime evidence.
- Next recorded work: T234 pre-market status; T199 after-close own-leg data; T137 check after the 15:45 job; T238; two market-day latency reads for T168; further T244 work after a measured midday warm-up.
- A20 was pending in the archived log, but the owner approved it on 15 October as recorded above. A22 (PC sleep during market hours) remains a separate decision.
- The logs distinguish PC sleep interruptions, session usage-limit failures, data-capture gaps, and stale runtime code. Preserve those distinctions when diagnosing a missed run.

## S2: latest recorded state

Source: saved S2 log, final 2026-10-15 entries.

- T245 and T246 corrected missing-number displays to `—` instead of fabricated zero values; both were in REVIEW. T246 also fixed undefined gamma-blast percentage labels.
- Reported checks: **62 UI test files green**; pre-open sweep of **59 pages** at widths 1366 and 390 showed no JavaScript errors, 5xx responses, or horizontal overflow. Mutating browser requests were blocked during verification.
- T230 waits for market activity to verify F&O LIVE WebSocket deltas and fallback. T239 is the market-hours sweep and subscriptions-card inspection after 09:20.
- Other dependencies remain with S1: T147/T134, T148/T136, and T149/T137. Re-read current TASKS before deciding they are still blocked.
- The latest pre-open sweep reported two old paper rows with missing expiry and a strike/autoKey mismatch to S1. This is a reported data issue, not a repair completed by S2.

## S3: latest recorded state

Source: saved S3 log, especially 2026-10-14 results and 2026-10-15 08:12 / 09:18 entries.

- T190 ORB+EMA final report was completed; T163 was closed against it. Latest recorded studies did not establish an edge. The 09:18 entry reiterates squeeze options PF 0.66 and H2 options PF 0.65 (n=246), with verdict **NO EDGE**; T191/T192 remain REVIEW.
- T241 audited **4,718 option files**. It found duplicate SENSEX series in September 2025: 4,736 duplicate minutes and 664 same-strike rows with different prices, expiry unknown. Measured impact on stored results was PF change at most 0.0017, with verdicts unchanged; the session did not rerun the studies.
- Historical availability gaps and thin early option series must remain labelled unmeasured. Do not fill missing history with invented data or treat a completed download as proof of complete market coverage.
- **T220 / E5 is WAITING-OWNER on A21.** The owner required E2 and E4 before E5; E2 is complete, but E4 is undefined. E5 code/data readiness does not resolve that dependency. T222 option work depends on T220 and uses the nighttime Dhan window.
- At the latest 09:18 entry, S3 reported no ready TODO, no background worker, no Dhan calls, and **12/12 S3 test files passing**.

## Scope of this save

The first save added the three-session archive, this index, and `AGENTS.md`. The follow-up added the owner's unchanged stock/stock-option learning reference and its index above. Neither save resolved approval rows, started scheduled tasks, ran backtests, restarted the bot, changed trading configuration, committed, or pushed. Future work should proceed from the user's next instruction and current evidence.

16 October16:07 IST: index movement extension ACTIVATED in existing bot, main5d6a5c81, PID22308/boot1792147033186. Five configured index endpoints and desktop/mobile GET-only smoke passed; market-closed WAIT is correct, not missing activation. Next allowed restart17:08 IST. Detailed evidence in PROGRESS-CODEX.md supersedes older pending notes.


## 20 October — owner-authorized Dhan backtest download
Owner requested downloading the discussed stock + CALL/PUT data using the existing paid Dhan subscription. The independent Codex downloader and hidden Windows task `Codex-StockPaper-Backfill-1m` are installed; fixed scope213 current F&O stocks,2021-10-20 through2026-10-19,1-minute stock + nearest monthly rolling options ATM±3, no indices. See docs/STOCK-PAPER-BACKFILL.md and live `bt-data/stock-paper-1m-20261020/status.json`. At14:06 IST task was RUNNING / WAITING_WINDOW with0 requests; do not claim data fetched from this launch before checking status. Download window16:00–08:00, existing tools20k/day quota, resumable checkpoints, no bot restart or strategy/order changes. This is an ongoing multi-session download; historical eligibility and exact expiry/strike QA remain necessary for backtesting.


## 8 November — Full-work first batch and current progress report
Latest current-state evidence is in PROGRESS-CODEX.md (2026-11-08 batch) and /bot-readiness.html. Codex activated correctness/calendar/held-freshness reporting at02:11:31IST, while Ami stays detached. Backfill resumed (PID36480) and exceeds5million saved bars; incomplete. The panel reads the actual static checkpoint and exports the composed snapshot. A small host getter fix for the raw readiness API is saved but awaits next permissible checked restart >=03:11:31IST; do not confuse source tests with live activation. AI auth/full live coverage remain unverified; owner-deferred credential setup remains deferred. No broker order or paid AI call.

2026-11-08 getter activation/capacity follow-up: [verified runtime and market-open plan](docs/BOT-GETTER-ACTIVATION-CAPACITY-2026-11-08.txt). Raw getter pending note is resolved; boot03:12:00.131IST/PID32068. Next ordinary restart>=04:12:00.131IST; read current WORKLOCK before acting. Live market coverage and5000 options remain unverified/blocked; no settings change.

2026-11-08 pool source prototype: [dormant5000-option implementation and blockers](docs/BOT-5000-POOL-OFFLINE-2026-11-08.txt).10 additive files;9/9 focused suites; cached5218IDs synthetic replay2shards. NOT activated or wired into server; project budgets/account inventory/current listing/resource/live coverage gates remain. Existing03:12 boot/PID32068 unchanged; no restart or settings change.


2026-11-08 passive IPC/current published master follow-up: [verified catalog, runtime and market validation](docs/BOT-POOL-IPC-MASTER-2026-11-08.txt). RootPID37276/boot04:26:43.123IST, passivechild27480, next ordinary restart>=05:26:43.123IST. Earlier master/server-pending notes resolved for passive control only. Live market pool/account authority/capacity/freshness remain unverified; no activation command or settings change. Primary master preserved. Read current WORKLOCK.


2026-11-08 account occupancy/gate hardening: [evidence requirements, fixes and exact blockers](docs/BOT-ACCOUNT-OCCUPANCY-2026-11-08.txt).6/6 installed suites,new58checks;root37276/passive27480 unchanged, new planner source not hot-loaded. No active authority/livepool/restart. Occupancy unknown; policy/account settings preserved. Read WORKLOCK; live per-ID/resource/controller validation remains pending.


2026-11-08 continuous freshness/CAS source: [tested changes and activation block](docs/BOT-CONTINUOUS-FRESHNESS-2026-11-08.txt).10/10 installed,new66checks,218rulematches;runtime diagnostics NOT loaded,root37276 unchanged. Restart-capable preflight denied by automatic approval review;explicit current approval missing,no mutation executed. Preserve14:45 cutoff;read WORKLOCK before next action.


2026-11-08 general STEP1: [confirmed universe-refresh failure fix and93checks](docs/BOT-STEP1-UNIVERSE-REFRESH-2026-11-08.txt).1builder source+1test;production universe5869/210 unchanged,no rebuild/restart/network.210vs218 reconciliation is a separate next step,not done.


2026-11-08 restart approval follow-up: [exact local guard blocker and unchanged runtime](docs/BOT-APPROVED-RESTART-BLOCKED-2026-11-08.txt). Explicit owner consent verified;restart not executed because.envmtime newer than old verified boot. No repeat permission question. Source22/22/439hashes verified;root37276 remains. Read WORKLOCK before continuing;do not bypass environment guard.

2026-11-08 21:56 IST — Codex automatic stock backtest/report COMPLETE. Owner explicitly requested daily/periodic reports. Codex-Stock-Weekly-Backtest is installed daily18:30IST, Interactive current user/IgnoreNew/StartWhenAvailable/45min; actual scheduled execution finished21:54:41IST, Ready/LastTaskResult0, nextNov9 18:30. Main Stock -> Stock Backtest Report (/stock-weekly-backtest.html), Markdown and Print, available without restart. Nov2-6 retained218datedF&Ostocks/3924001m candles09:15-15:14, current3m EMA9/21+ST10/2 replay:10629STmatches/2033one-side; ST18m underlying mean+0.008244%, not option P&L/profit/win-rate/portfolio. Late eligibility waits and bans respected;1219missing horizons remainnull. Four focused suites pass(42/158/62checks+8fixturetests); scheduled replay byte-identical to manual;235input/source+3toolhashes verified. Desktop/mobile checks and five static HTTP200 byte-matches passed. Eight task health checks unchangedboot1794152992449; no bot restart/provider/AI/credential/order/strategy/cap/settings/archive or frozen S3 changes. Daily runner uses helddata only; missing=>PARTIAL/NO_DATA, unknowncalendar=>FAILED, unchanged evidence=>CACHED. PC must be awake/user loggedin. Details/evidence: docs/STOCK-WEEKLY-REPORT.txt and outputs/stock-weekly-reports/verification/. No edit lock; no commit/push. Existing monthly cap removal/Ami detachment remain unchanged.

## 2026-11-09 — Gap-up/down + EMA study (not live activation)
Owner asked whether gap+EMA can give earlier signals. The measured five-session comparison and diagram are now in Stock -> [Gap + EMA Study](/stock-gap-ema-study.html). Rules: raw gap >=0.5%, finalized3m, same-direction EMA9/21 or5/13, price/slope/no-chase and actual eligibility availability. [Result](docs/STOCK-GAP-EMA-RESULT-2026-11-09.txt), [frozen protocol](docs/STOCK-GAP-EMA-STUDY.txt). On260identicalstock/session candidatepairs,5/13was earlier142/same110/later8;median3minutes. Separatebaseline leads18/24minutes use different matchedcohorts and must not be subtracted. Early09:18 observations are research; existing09:30entry unchanged. OptionP&L, corporate-action adjustment and forward/live validity remain unknown. The report is static; no new livealerts, orders, scheduler change or restart occurred. Existing18:30dailybacktest remains separate. Local project memory only.
