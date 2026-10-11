# 238 — Reels player: scene-by-scene playback, scene list, S3 bar race (T28, S2)

Date: 2026-10-11 · Session: S2 (UI) · Task: T28 in TASKS.md (owner queue "T27") · Status: REVIEW, not committed.
Educational / research only: the page places no order and says no buy or sell call. Amounts and numbers are in
English digits.

## 1. What existed

- Spec: `docs/225-REEL-SCRIPTS.md` (S1). A reel is a TEXT script: `scenes[{ id, t, dur, onScreenText, voiceover, dataRef }]`,
  every number traced to a stored file or a verbatim doc quote. No other reel spec exists (S1 searched, §1 of 225).
- Backend (read only, not edited): `reels.js`, `reels.mount.js` — `GET /api/reels/types`, `GET /api/reels/script?type=&day=&sym=&fact=&lang=gu|en|both`.
  **Measured 2026-10-11 19:50: both answer 200 on the running bot.** `/api/reels/reel-script` does not exist (404) — the
  route name is `/api/reels/script`.
- Page: `public/reels.html` (S2, 2026-10-10) — controls (type / fact / symbol / day / language), timeline of scenes,
  evidence (dataRef) panel, omitted list, copy-script, disclaimer. **All of it is kept unchanged in behaviour.**

## 2. What was added

| Part | Where | What |
|---|---|---|
| Player logic | `public/js/reels-player.js` (new, UMD: browser `window.ReelsPlayer`, node `require`) | `timeline()` (t honoured, else running sum; missing / zero dur → 4 s and flagged `durGuessed`), `sceneAt`, `sceneProgress`, `Player` state machine with an injectable clock (play / pause / toggle / tick / seek / goto / next / prev), `keyAction` + `runAction`, `orderFrame` / `raceRange` / `barGeom` / `frameAt` / `raceOf`, `fmtVal` (null → "—"), `esc`, `useFixture`, and `Race` (DOM bar race) |
| 9:16 stage | `reels.html` `#pl` column | segmented progress bar (click to seek), scene counter + id + duration, on-screen text, voiceover caption, disclaimer strip; ⏮ ▶/⏸ ⏭ buttons and a time readout |
| Keyboard | document `keydown` | Space (or K) play/pause, ← previous, → next, Home first, End last. Never taken while typing in an input / select / textarea; Space on another button still clicks that button |
| Scene list | existing timeline column | a tap jumps the player to that scene (and still opens its evidence); the playing scene carries class `cur` + `aria-current="true"`; the scene column scrolls itself to keep it in view (never the page) |
| S3 bar race | stage, for any scene whose series exists | plain divs + CSS transitions (no new CDN). Bars from zero (negatives left of zero, red; positives green), ranked largest first per frame, ties by label, nulls last as "—". One value range across all frames so a bar means the same in every frame. Frames share the scene time equally. Title, frame label ("2026-10-07 · frame 3/5"), and a **Source … · as of …** line |
| Fixture | `public/js/fixtures/reel-script.json` (new) | used **only** when the API answers 404, or with `?fixture=1`; FIXTURE badge in the header, the status line and on the stage; controls locked |
| Layout | `reels.html` CSS | desktop: player · scenes · evidence in the one `data-fit` region (each column scrolls inside it); phone (≤900 px): player on top, scene list below; ≤600 px: script options collapse behind a "Script options" button, sub-title and key hint hidden; a stage under 230 px wide hides the repeated caption and race title so all race rows stay visible |
| Reduced motion | CSS + JS | `prefers-reduced-motion: reduce` → no transitions on bars / rows / progress and **no autoplay** (the viewer presses play) |
| Hidden tab | `visibilitychange` | the player pauses |

## 3. The data series — what is real and what is missing

- The live API sends **no `scenes[].visual`** (no series). So on the live page the movers scenes race **one frame built
  from that scene's own `dataRef.fields`** (paths `rows[symbol=X].priceChg`, e.g. INOXWIND +6.73%, PERSISTENT +5.45%,
  APOLLOHOSP +4.73% on 2026-10-09). The stage says "1 frame — this scene's own dataRef values; the API sends no series
  yet", the source line names the file, and as-of shows "—" (the API sends none; nothing is invented).
- The fixture's scene 3 carries a real 5-frame series: the day change (`priceChg`) of the six biggest risers of
  2026-10-09 across the five stored sessions 2026-10-05 … 2026-10-09, read from `data/oi-panel/eod-<day>.json`
  (a stock missing from a day file would be `null`; none was). `test/ui-reels.test.js` re-reads those files and checks
  all 30 values, and checks the last frame's top three equal the scene's on-screen text.
- **Request to S1 (MAILBOX.md 2026-10-11 20:03):** add to `GET /api/reels/script` on the day-recap movers scenes
  `scenes[].visual = { kind:'barRace', title, unit:'%', source, asOf, frames:[{ label:'YYYY-MM-DD', items:[{ label:SYMBOL, value:number|null }] }] }`,
  each value traced in `dataRef.fields`. The page already renders that shape (it is the fixture's shape); no page change
  is needed when it arrives.

## 4. Rules kept

- Null / missing → "—" (values, as-of, source); a scene without a series shows only its own text.
- Every API string reaches the DOM escaped (`esc`), race values and frame labels as `textContent`.
- The disclaimer is visible on the page and on the stage at all times.
- The fixture is never used on a 500 or a network error — only on 404 (`useFixture(status)`).
- No page scroll (fit.js), works at 390 px, UI kit: tokens.css, app.css, ui-kit.js, rail.js, fit.js.

## 5. Tests and checks (2026-10-11 20:00-20:05)

| Check | Result |
|---|---|
| `node test/ui-reels.test.js` (new) | 75 passed — timing/advance with a fake clock, next/prev/seek/goto, keyboard map, per-frame ordering (synthetic + all 5 fixture frames), null handling, range/geometry, derived race, escaping, fixture rule + badge, page wiring, reduced motion, single rAF scheduling |
| ui-qa / ui-shell / ui-chart-table / ui-links / ui-tokens | 148 / 89 / 41 / 70 / 13 passed |
| ui-news-diagram / ui-rumour-radar / ui-results-watch | 61 / 78 / 42 passed |
| `test/reels.test.js` (S1 backend) | 94 passed |
| `test/perf-budget.test.js` | 47 passed |
| Headless Edge, 1366×768 and 390×844, live and `?fixture=1` | 0 console errors, 0 px page scroll (attempted scroll), no horizontal overflow; player advanced 2.0 s in 2 s; list tap on scene 3 → highlighted `cur`; Space paused, → went to scene 4; fixture race at frame 3/5 with ranked rows; FIXTURE badge only in fixture mode |

Screenshots: `reports/ui/2026-10-11/t28-reels-1366-live.png`, `t28-reels-1366-fixture.png`, `t28-reels-390-live.png`,
`t28-reels-390-fixture.png`.

Bug found and fixed while testing: the first draft scheduled the animation frame both in the loop and in the change
handler, doubling the callbacks every frame (the page froze in headless Edge). Now only the change handler schedules,
once; a test guards it.

## 6. Files

| File | Change |
|---|---|
| `public/reels.html` | player column, CSS, fixture fallback, list jump + highlight, keyboard, sizing; old functions kept |
| `public/js/reels-player.js` | new |
| `public/js/fixtures/reel-script.json` | new (real values; badged FIXTURE) |
| `test/ui-reels.test.js` | new |
| `docs/238-REELS-PLAYER.md` | this |
| `MAILBOX.md` | one request line to S1 |
| `TASKS.md` | T28 S2 row → REVIEW |
| `PROGRESS-S2.md` | one line |

Backups: `backups/t28-reels_2026-10-11/` (reels.html, TASKS.md, MAILBOX.md, PROGRESS-S2.md before editing).

## 7. Limits / next

- Stage is small on a 768 px-tall laptop (≈207×368 px) because the header, controls and status sit above it; on the
  owner's 2560×1330 panel it grows with the region (font scales with stage width).
- Nothing is rendered to video or audio (docs/225: text only). The player is a preview of timing and on-screen text.
- When S1 adds `visual` to the API, the derived one-frame race disappears by itself for those scenes.

## T50 (2026-10-11 22:55 IST) — live bar race from scenes[].visual (T34)

Live check: GET /api/reels/script?type=day-recap now carries `visual.kind='barRace'` on `movers-up` and `movers-down`
(5 frames, 2026-10-05 … 2026-10-09, 6 symbols each, all stored; shape as docs/225 §12).

| Rule | How |
|---|---|
| Live race plays every frame in date order | `RP.raceOf` copies the visual and sorts frames with `RP.sortFrames` (YYYY-MM-DD labels oldest first; undated keep API order after them); the API object is not mutated |
| null → "—" | unchanged `fmtVal`; a `stored:false` session shows every value "—" and its frame label says "no stored file"; a stored 0 stays 0% |
| One-frame fallback only when visual is missing | `visual` undefined/null → dataRef one-frame race + note ("this scene has no visual series"); visual present but not a usable barRace (other kind / no frames) → text only + the reason, never the fallback |
| Fixture | unchanged: only on 404 or ?fixture=1, FIXTURE badge |

Tests: test/ui-reels.test.js 74 → 89 (live shape shuffled → date order, missing session, null priceChg, stored 0,
absent symbol, fallback only when visual missing / null, unusable visual → reason). All test/ui-*.test.js and
perf-budget pass. Script cache key bumped to `reels-player.js?v=20261011b`.

Headless Edge, /reels.html?type=day-recap at 1366×768 and 390×844: 0 console errors, 0 px page scroll (attempted)
and 0 horizontal overflow; live movers-up race showed **5 frames** (2026-10-05 → 2026-10-09, frame 1/5 … 5/5), no
fallback note, no FIXTURE badge. With ?fixture=1: 5 frames on scene 3, FIXTURE badge ×3, and the fixture's scene
without a visual shows the one-frame fallback note (correct — its visual is missing).
Screenshots: reports/ui/2026-10-11/t50-reels-1366-live.png, t50-reels-1366-fixture.png, t50-reels-390-live.png,
t50-reels-390-fixture.png. Backups: backups/t50-reels_2026-10-11/.
