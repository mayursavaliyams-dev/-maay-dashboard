# 227 — Next Session Outlook (backend)

Date: 2026-10-11 (Sunday) · Session: S1 (backend), owner's 4-hour work order STEP 3 · Status: built, tested, first run done,
Task Scheduler jobs registered ENABLED · **not mounted yet** (server.js lines in §9 for the coordinator) · INFO ONLY.

Files: `outlook.js` (engine + CLI), `outlook.mount.js` (read-only API + WebSocket), `config/outlook.json`,
`tools/outlook.bat`, `tools/outlook-install.ps1`, `test/outlook.test.js` (69 assertions),
`test/fixtures/outlook-latest.sample.json` (for S2). Runtime: `data/outlook/` (cache/, published/, latest.json,
accuracy.jsonl, measurement.json, runs.jsonl). No existing file was edited.

## 1. The answer in four sentences

The bot now builds a "next session outlook" for NIFTY from 15 world markets (US closes, Asian opens, dollar, rupee,
crude, gold, copper, US 10-year yield, VIX, India VIX) — each move turned into a z-score against its own last 60 moves.
Measured out of sample on 2021-01 → 2026-10 (≈1,400 sessions), the pre-declared equal-weight score calls the NIFTY
opening-gap direction **70.4 %** of the time at 08:45 — but the sign of the S&P 500 close alone already gets **69.8 %**,
and "always up" gets 63.2 %, so **the score has no edge** (`edge:false`, paired z 0.48; at 20:00 it is even worse than
the S&P alone, 66.2 % vs 69.9 %, z −3.09). What IS measured and useful: the size of the score is well calibrated — when
|score| ≥ 1 the gap went the lean's way 94 % of 134 test sessions — so `confidence` is a counted number, not a guess.

## 2. Assumptions (the MASTER PROMPT file was not in the repo or in Downloads)

| # | Assumption | Why |
|---|---|---|
| A1 | Target = the next NIFTY session's **opening gap direction** (open(T) vs close(P)) | the outlook is published before the open; the gap is what overnight news moves |
| A2 | Indicators via Yahoo's chart API through `node_modules/yahoo-finance2` (already used by bt-premove-days.js, stock-analyst.js) | the repo's existing fetcher; one call per series per run, 0.7 s apart; incremental (last bar − 20 days) |
| A3 | GIFT Nifty → `null` | global-market.js (2026-09-30) found no free public feed; not approximated |
| A4 | FII/DII → `null` while `data/fii-dii.json` is empty | the bot has no FII/DII feed; rows arrive only via a manual POST /api/fii-dii |
| A5 | Model = **equal weights**, sign = textbook direction (+ world equities; − crude, dollar, USD/INR, US 10y, VIX), z clipped ±3, ≥ 4 inputs | pre-declared in code BEFORE the first measurement; no fitting |
| A6 | Train ≤ 2020-12-31, test ≥ 2021-01-01 | docs/193's split |
| A7 | Baselines: sign of the S&P 500 cash-close change; always up | the owner's brief |
| A8 | `edge:true` only if the model beats BOTH baselines on test AND beats S&P-sign in a paired McNemar test (z > 1.96) | a higher hit rate inside the CI is not an edge |
| A9 | Confidence = test-window hit rate of the |score| bucket (0–0.25, 0.25–0.5, 0.5–1, ≥ 1) if that bucket has ≥ 30 sessions, else `UNMEASURED` | "calibrated only if measured" |
| A10 | Three measured editions by what has happened: **morning** (08:45: US closes + Nikkei/KOSPI/Hang Seng opens), **early** (06:30: no Hang Seng yet — it opens 07:00 IST), **evening** (Sunday 20:00 / before Asia opens). The **weekday 20:00** run happens while the US session is trading → edition `preview`, **UNMEASURED** (daily bars cannot replay 20:00 IST) | point in time |
| A11 | Sector → F&O map: F&O list = `config/ema-cross-watchlist.json` (213 stocks), sector/industry = `market-data/india_stock_master.json`; driver sensitivities are textbook channels set by hand, **UNMEASURED** | the repo has sector data but no measured sector betas |
| A12 | Weekday 20:00 runs added (owner asked Sunday 20:00 + Monday 06:30/08:45); a Saturday 10:00 re-measure added | "a weekday 20:00 run for the next session" was in the brief |
| A13 | Accuracy counted ONE outlook per target session (the last before 09:15 IST) | several editions for one session are not independent (the "count per expiry" lesson) |
| A14 | No Dhan call at all; NIFTY/BANKNIFTY bars from disk (`daily-candles.js` with `fill:false`), Yahoo ^NSEI only after the disk ends | today's Dhan budget was used by Phase 4 (11,135 calls logged); this module needs none |

## 3. Indicators (first run, 2026-10-11 13:13 IST)

Available (18 series, all cached with source + fetchedAt + bar dates, ~3,100–3,300 daily bars each since 2014-01):
S&P 500, Nasdaq Composite, Dow, S&P futures, Nasdaq futures, Nikkei, KOSPI, Hang Seng (opens), US dollar index,
USD/INR, US 10y yield, Brent, gold, copper, CBOE VIX, India VIX, NIFTY, BANK NIFTY.
Missing: GIFT Nifty (no feed), FII/DII (file empty); on Sunday evening the three Asian opens are correctly `null`
("has not opened for the target session yet").

Point in time: close-type series use `C(last bar dated < T) / C(last bar dated < P)` (bt-premove-days.js alignment);
Asian indices use only the OPEN of the bar dated T. Weekend-dated bars (Yahoo's INR=X Sunday quote) are dropped.
The published JSON records `pointInTime.maxCloseBarDateUsed` (< T) and per-row `barDate`, `refDate`, `inProgress`.

## 4. Measured result (job=measure, data/outlook/measurement.json)

Rows: 3,151 NIFTY sessions 2014-01 → 2026-10-09 (NIFTY from disk: NSE index archive → nifty-daily.json → recorded
1-minute file). Test = 2021-01-01 → 2026-10-09.

| edition | model (test) | 95 % CI | n | S&P-sign | always-up | paired z vs S&P | edge |
|---|---|---|---|---|---|---|---|
| morning 08:45 | **70.4 %** | 67.9–72.7 | 1,420 | 69.8 % | 63.2 % | 0.48 | **false** |
| early 06:30 | 69.2 % | 66.8–71.6 | 1,385 | 69.8 % | 63.0 % | −0.44 | **false** |
| evening / Sunday | 66.2 % | 63.7–68.7 | 1,379 | 69.9 % | 63.1 % | −3.09 (worse) | **false** |

Mean gap captured (morning, test): model +0.239 % per session vs S&P-sign +0.224 %, mean |gap| 0.387 %.

Reliability (morning, test): |score| 0–0.25 → 56.7 % (n 520); 0.25–0.5 → 69.1 % (391); 0.5–1 → 82.1 % (375);
≥ 1 → 94.0 % (134, mean |gap| 0.82 %). Evening: 54.2 % / 64.4 % / 77.5 % / 89.4 %.

Single inputs on their own (test, sign × z): S&P 68.3 %, Nasdaq 67.2 %, KOSPI 69.2 %, Hang Seng 68.8 %, Nikkei 68.7 %,
VIX 67.6 %, dollar index 58.5 %, US 10y 54.8 %, USD/INR 52.4 %, **Brent 48.3 %** (no information on the gap).
Reading: the equal-weight average dilutes the strong inputs with four weak ones — that is why it does not beat the
S&P close.

**Candidate (NOT the headline).** A ridge regression fitted on 2014–2020 only and frozen scores **75.9 %** on the test
years at 08:45 (CI 73.6–78.0, paired z **4.41** vs S&P-sign), 73.2 % at 06:30 (z 2.68), 73.0 % in the evening (z 2.71).
Most of its gain is the intercept (+0.14 %: NIFTY gaps up more often than not) plus magnitude weighting. It was chosen
AFTER the test window was seen, so it is published only as `candidate` beside the headline and graded by the forward
accuracy log (`candidateOnePerSession`); it replaces the headline only after that log confirms it.

## 5. First run (Sunday 2026-10-11, job evening, target Monday 2026-10-12)

`2026-10-12_evening_20261011T0743`: lean **UP**, score **+0.233** from 7 inputs (S&P +0.59 % z 0.78, Nasdaq +0.64 %,
VIX −3.7 %; crude, dollar, rupee, yield flat), edition evening. Confidence: MEASURED_OUT_OF_SAMPLE — in 513 test
sessions with |score| 0–0.25 the gap went the lean's way **54.2 %** [49.9–58.5] — i.e. a coin flip. `edge:false`.
Candidate ridge: predicted gap +0.31 %, UP. Most exposed sectors (exposure, not a buy/sell): Metals (copper +1.9 %,
z 1.34), gold-loan financiers (gold +1.4 %, z 1.02), IT, capital-market names. NIFTY prev session 2026-10-09:
close 22,520.45, +1.30 %, range 1.27 %. Logged in data/outlook/accuracy.jsonl; the 06:30/08:45 Monday runs will
publish the measured editions, and Monday 20:00 fills Monday's actual gap.

## 6. API (outlook.mount.js — read-only, every answer `info: "INFO_ONLY"`)

| route | returns |
|---|---|
| GET /api/outlook/latest | the published outlook + `ageMin`, `stale`, `staleWhy`, `push.ws`; `NO_FILE` before the first run |
| GET /api/outlook/history?days=10 | rows (1..60 days) `{id, publishedAt, target, prevSession, edition, lean, score, confidence, edge, job, plain, actual}` |
| GET /api/outlook/accuracy | `{records, filled, pending, editions{e:{allPublished, onePerSession, candidateOnePerSession}}, overallOnePerSession, candidateOverallOnePerSession, latest[]}` each `{n, hits, hitRate, ci95}` |
| GET /api/outlook/indicators | `indicators[]` (value, change, unit, z, sign, upIs, inModel, barDate, refDate, inProgress, stale, fetchedAt, fetchAgeMin, reason), `missing[]`, `pointInTime`, `nifty`, `cache[]` per series |
| GET /api/outlook/sectors | `drivers[]` (z, unusual) and `sectors[]` (`exposure`, `channel` supportive/adverse/mixed, `via[]`, `stocks[]`), `basis` = UNMEASURED |
| GET /api/outlook/model | the frozen measurement (train/test, baselines, reliability, per-indicator, ridge candidate) |

Headline fields: `headline.{lean UP|DOWN|NONE, score, nInputs, confidence{label MEASURED_OUT_OF_SAMPLE|UNMEASURED, p, ci95, n, bucket, means}, edge, edgeWhy, plain}`.

WebSocket `/ws/outlook` (config/outlook.json `ws`): `hello {type, channel:"outlook", at, transport:"ws", heartbeatSec, latest}`;
`update {type:"update", channel:"outlook", at, id, publishedAt, target, prevSession, edition, lean, score, confidence{label,p,n}, edge, info}`
when data/outlook/latest.json changes (polled every 15 s — the jobs run in another process); ping/pong heartbeat 25 s;
at most 20 clients (503 beyond). Server → client only.

## 7. Schedule (Windows Task Scheduler, registered ENABLED 2026-10-11, verified with Get-ScheduledTask)

| task | when | next run |
|---|---|---|
| `Expiry-Friday-5x OUTLOOK-EVENING` | Sun–Fri 20:00 | 2026-10-11 20:00 |
| `Expiry-Friday-5x OUTLOOK-EARLY` | Mon–Fri 06:30 | 2026-10-12 06:30 |
| `Expiry-Friday-5x OUTLOOK-MORNING` | Mon–Fri 08:45 | 2026-10-12 08:45 |
| `Expiry-Friday-5x OUTLOOK-MEASURE` | Sat 10:00 | 2026-10-17 10:00 |

Action `tools\outlook.bat <job>` → `node outlook.js --job=<job>`, log `bt-data/logs/outlook.log`. 06:30/08:45 skip NSE
holidays (market-calendar; e.g. Dussehra 2026-10-20 → "skipped: holiday (Dussehra)" in data/outlook/runs.jsonl). Every
run first fills the actual gap of earlier outlooks. Because the job (not the bot) writes `latest.json`, the API serves
the outlook even if the bot was down. Remove: `pwsh -File tools\outlook-install.ps1 -Uninstall`.

## 8. Tests

`node test/outlook.test.js` — 69 assertions: z maths (mean/sd, window strictly older, bp for yields, Wilson 7/10, clip),
missing inputs (null + reason, score null under 4 inputs, GIFT/FII listed), **poison test** (bars dated T and T+1 set
to 1e9 change nothing; Asian rows use only the T open; walk-forward train result unchanged when the test years are
poisoned), preview/inProgress → UNMEASURED, accuracy fill-in (gap, hit, close, holiday → noSession, one per session),
holiday skip (Dussehra), target sessions, a full noNet publish, API shapes, WS hello/update/refusal, no CALL/PUT/BUY/SELL
in sources, config, output and fixture. No network; temp folders only.

## 9. server.js lines (for the coordinator — S1 owner of server.js)

Mount, next to the results-watch block (~line 14815):

```js
/* >>> outlook mount (docs/227-NEXT-SESSION-OUTLOOK.md) — next session outlook, read only, INFO ONLY, no order code >>> */
try { require('./outlook.mount.js').mount(app); } catch (e) { console.log('[outlook] mount failed: ' + e.message); }
/* <<< outlook mount <<< */
```

WebSocket, directly after the news-diagram attachWs line (~line 14875, after `app.listen` returned `_ndHttpServer`):

```js
try { require('./outlook.mount.js').attachWs(_ndHttpServer); } catch (e) { console.error('[outlook] ws attach failed:', e.message); }
```

Note: with two WS channels both upgrade handlers ignore paths that are not theirs; an upgrade to an unknown path is no
longer refused with 404 (it waits for the client's timeout). Harmless; a shared router is a later clean-up.

## 10. Hand-over row for WORKLOCK.md (S1 → S2)

| Next Session Outlook (docs/227) | outlook.js + outlook.mount.js — mounted at S1's next restart (§9 lines); jobs write data/outlook/ even when the bot is down | GET /api/outlook/latest · /history?days= · /accuracy · /indicators · /sectors · /model · WS /ws/outlook (hello/update); shape: test/fixtures/outlook-latest.sample.json | one card: lean UP/DOWN/NONE + score + edition label; confidence shown as "p% of n test sessions [CI]" or UNMEASURED; `edge:false` → a visible "no edge vs the S&P close" badge with edgeWhy; contributions bar; indicators table (value, change, z, barDate, inProgress/stale, reason for every null); `candidate` in a separate muted box labelled CANDIDATE; sectors = exposure list (not buy/sell) with basis UNMEASURED; accuracy (one per session, n + CI); INFO ONLY disclaimer always visible; no CALL/PUT buttons | Ready for S2 |

## 11. What is NOT done / risks

- Not mounted until the next bot restart with the §9 lines.
- The sector sensitivities are unmeasured (bhavcopy 2014+ could measure them — a later study).
- Yahoo's chart API is unofficial; a failed series keeps its cache and the row says `fetchError`; a run with fewer than
  4 model inputs publishes `score:null` with the reason.
- The weekday 20:00 `preview` will never have a measured confidence (daily bars cannot replay 20:00 IST).


## 12. T35 (2026-10-11) — weekly accuracy series (S2 request, MAILBOX 20:13)

`GET /api/outlook/accuracy` adds `series[]` (and `seriesNote`):

```
[{ week:'YYYY-Www', from:<Monday>, to:<Friday>, weekN, weekHits, n, hits, hitRate, ci95:[lo,hi], cumulative:true,
   baseline:{ spxSign:{n,hits,hitRate}, alwaysUp:{n,hits,hitRate} } }]
```

- ONE outlook per target session — the existing onePer rule (the last one published before 09:15 IST of the target).
- A session counts only when the model was graded (actual.hit true/false: lean not NONE, gap not 0); noSession
  holidays and pending records are excluded. The baselines are graded on exactly those sessions, so all three share n.
- spxSign = sign of the S&P 500 change stored in that outlook's own `inputs.spx.change` (missing or 0 → up, the same
  rule as the backtest in measure()); alwaysUp = up every session.
- n / hits / hitRate / ci95 are cumulative to the end of each ISO-8601 week; weekN / weekHits are that week alone.
  Weeks with no graded session are left out (no flat filler points). ci95 = Wilson 95% (the same wilson()).
- from / to = Monday and Friday of the ISO week (calendar bounds, matching S2's fixture), not the first/last session.
- Empty or ungraded history → `series: []`. Today's live log has 2 records, both pending → [].
- Tests (test/outlook.test.js §4b): ISO edges (2026-01-01 → W01, 2027-01-01 → 2026-W53, 2024-12-30 → 2025-W01,
  Sunday/Monday boundary), cumulative maths, Wilson CI against an independent formula, one-per-session (an earlier
  edition superseded, a post-09:15 outlook ignored), NONE lean / flat gap / holiday / pending excluded, baselines with
  a missing and a zero S&P change, last point = overallOnePerSession; the API answer carries series[].
- Live after S1's next bot restart.

## 13. T164 (2026-10-13) — a missed grade is an alert, not silence
- Problem: `fillActuals` skipped a published outlook whose target was a finished trading day with no NIFTY bar;
  the record stayed `actual: null` and nothing said so.
- Step 1 (31b560f8): `fillActuals` returns `missedGrades[] {id, target, why}`; the record stays `actual: null`
  (a later fill can still grade it).
- Step 2: `outlook.js gradeCheck()` runs once at the bot's start (alerts-engine.mount, like token-sources). It is
  READ ONLY (the accuracy file is written only by the Task Scheduler jobs): the same rule via `missedGradesOf`, then
  ONE P5 alert `outlookGradeMissed` per target day (alerts-engine rule 41, critical = always delivered, onceKey per
  target; several editions for one day = one alert listing their ids). Only targets BEFORE today count: today's
  daily bar arrives with the 20:00 evening job. Holiday / weekend target = noSession (no alert).
- Fix 17:1x 2026-10-13: the 17:05 bot start (first live run) raised 3 FALSE P5 alerts for target 2026-10-13
  (3 editions, bar not fetched yet). Now: today never counts at startup, one alert per day.
- `GET /api/outlook/accuracy` adds `missedGrades[]` and `missedGradesCheckedAt` from that check; `null` means
  "not checked in this process", never 0.
- Tests: test/outlook-missed-grade-t164.test.js 14 (§3 = step 2), alerts-engine 175 (41 rules, 7 P5 types).
- Rule 41 + gradeCheck LIVE since the 17:05 restart (owner session); the 17:1x fix is live at the next restart (>= 18:05).
