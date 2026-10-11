# WORKLOCK — who may edit what (two Claude Code sessions in one repo)

Created 2026-10-10 21:20 IST by S1 (backend session) for the owner's 10-hour work order. Both sessions read
this before editing; a session that needs a file the other owns asks first (cross-session message) and waits.

| Area | Owner | Notes |
|---|---|---|
| `server.js` (mount blocks, catch/timer cleanup) | **S1** | S2 asks; every mount block documented in a doc first, backup first |
| backend modules `*.js` at repo root, `ema-scanner/`, `tools/`, `bt-*.js`, `config/*.json` (except UI-only config) | **S1** | |
| `test/*.test.js` for backend modules | **S1** | S2 owns tests of its own UI files (`ui-shell`, `ui-*`) |
| `data/` (runtime) | the running bot | sessions only read; quarantines need a backup first |
| `public/*.html`, `public/js/*`, `public/css/*`, `public/js/fit.js`, `public/js/rail.js` | **S2** | S1 adds no page code; a backend feature that needs a page is handed to S2 via this file |
| `PROGRESS-S1.md` | S1 | S2 keeps its own progress file |
| `PROGRESS.md` | both | append-only lines at the end; never rewrite earlier lines |
| bot restart (Task Scheduler `AntigravityBot-Server`) | **S1** | at most once per hour, only after tests pass; S2 asks S1 |
| `git commit` | each session commits only its own files (selective staging); never push | |

## Hand-over queue (S1 → S2: backend ready, page needed)

| Feature | Backend | API | Page wanted | Status |
|---|---|---|---|---|
| Reels (script viewer) | reels.js, reels.mount.js (docs/225) — mounted at S1's next restart | GET /api/reels/types · GET /api/reels/script?type=&day=&sym=&fact=&lang=gu\|en\|both | pick type/fact/sym/day/lang; scenes as a timeline (t, dur, onScreenText, voiceover); tap a scene → its dataRef; show omitted[] reasons + `short` warning; copy-script button; disclaimer always visible; text only, no rendering | Done by S2 2026-10-10: /reels.html |
| Results watch (docs/224) | results-watch.js + results-watch.mount.js — mounted at S1's next restart | GET /api/results-watch · /api/results-watch/day?day=&kind=watch\|preopen\|eod · /api/results-watch/reactions · /api/results-watch/days | 5-session watch list with 2.91×/11.49× labelled "context, not a signal"; preopen digest (textGu); EOD state table FILED/OUTCOME_FILED/POSTPONED/NOT_YET/MISSING/UNVERIFIABLE with evidence links; reaction book; NO_FILE ≠ empty day | Done by S2 2026-10-10: /results-watch.html |
| Auto Chart Pack layers (docs/223) | autochart.js + autochart.mount.js — mounted at S1's next restart | GET /api/autochart?symbol=&tf=3\|5\|15\|60\|D&at=&layers=ema,pivots,zigzag,trendlines,fib,cpr · GET /api/autochart/config | chart-any.html: a Layers toggle per layer; crosses + pivots as markers; trendlines as 2-anchor lines extended by slopePerBar; BROKEN lines dashed ending at the break; fib + CPR as price lines; every label INFO ONLY; pass ?at= through for replay | Done by S2 2026-10-10: chart-any.html Auto layer row + the shared chart drawer (docs/231) |
| High-Low zones (docs/222) | highlow-zones.js (zonesAt / scanDay / decide) + config/highlow.json — **no API yet** (backtest = INFO ONLY: gated n 0, ungated PF 0.58 = luck 0.57) | none — S1 adds /api/highlow/zones on request | zones page only if the owner wants it; every signal labelled "INFO ONLY — backtest PF 0.58 = luck"; no CALL/PUT button | Skipped by S2 2026-10-10: no API yet (S1: skip) |
| Daily history + market-closed flag (docs/223 §11, docs/207 §12) | daily-candles.js + autochart.mount.js; writing-flow trading-day gate — live after S1 restart 23:3x | GET /api/chart/daily?symbol=&years=1..12&to=&fill=0 → candles [t,o,h,l,c,v,src], gaps, suspects, adjusted · /api/autochart?tf=D now ~1,900 bars · /api/writing-flow/board and /chart add tradingDay + nonTradingDay{requested,shown,why} | drawer D button: years picker; show suspects ("possible split/bonus — not adjusted") and gaps; writing-board banner "market closed — showing <shown>" when nonTradingDay | Done by S2 2026-10-10 23:50: drawer D = /api/chart/daily with 1y/2y/5y/12y chooser (default 2y), suspects as amber markers + note, gaps noted; chart-any ?tf=D same (+ ?years=); writing-board banner + drawer writing layer + chart-any writing meta say "Market closed — showing <day>" (docs/232) |

## Current locks

| File / area | Held by | Since | Why |
|---|---|---|---|
| (none) | — | 2026-10-10 22:25 | S1 released server.js after the night work; bot restarted 22:17 IST (next restart allowed after 23:17) |
