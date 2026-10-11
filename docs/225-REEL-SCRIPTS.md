# 225 — Reel scripts: 30-60 s short-video SCRIPTS from stored data (P0-P1, text only)

Date: 2026-10-10 (S1 night work order, step 9) · Owner: "Reels backend P0–P1: reel-script API from stored data +
tests (no rendering)." · Paper / research only: no order code, no broker call, no external call, nothing rendered,
nothing written under `data/`, nothing committed. `server.js` NOT edited — the mount lines are in §9.

Evidence grades: **Measured** = computed from stored files here · **Quoted** = a number copied verbatim from an
earlier doc · **Assumption** = a reading of the owner's one-line ask, stated so it can be overruled.

## 1. Spec search — none exists

Searched before building: every root `*.md`, `docs/` (all files) and `data/` for "reel" (case-insensitive). The only
hits are the word "freely" (docs/039, 059, 076, 079, 082) and three stock symbols in data files. **No reel spec or
prompt exists.** Everything below is a conservative reading of the owner's one line plus the work-order brief; every
reading is listed in §2.

## 2. Assumptions (each one can be overruled)

| # | Assumption |
|---|---|
| A1 | A "reel" is a **script**, not a video: scenes `[{ id, t, dur, onScreenText, voiceover, dataRef }]`. `t` = start second, `dur` = seconds. Rendering (video, TTS, images) is out of scope. |
| A2 | Length 30-60 s. Scene time = words ÷ 2.6 (en) / 2.2 (gu) words per second + 1, clamped 3-10 s; the disclaimer is 4 s. Over 60 s → optional scenes are dropped lowest-priority first (listed in `omitted`). Under 30 s → scenes are held longer, never past 12 s. If that still cannot reach 30 s the script is returned with `short: true` and a `warning` — it is **not** stretched further and nothing is added to fill it. |
| A3 | Languages: `lang=gu` (default — the owner reads Gujarati) or `en`; `lang=both` returns `variants.gu` + `variants.en`. Digits stay ASCII in both, so the same token is in the source. Ticker symbols stay in English. |
| A4 | "Market move" = **breadth of F&O stocks** from the official NSE F&O bhavcopy as stored by oi-panel (`data/oi-panel/eod-<day>.json`: each stock's near-month FUTURE close vs its previous close). **No index close is stored day-wise** (`bt-data/nifty-daily.json` ends 2026-06-18, `bt-data/index/` ends 2023-12-29), so the reel says nothing about NIFTY's level. Measured, not assumed. |
| A5 | "Top movers" = the three largest rises / falls by that same future change. Ranked in code; the test re-ranks independently. |
| A6 | The stock-high-low recording's "open" is **not used**: on 2026-10-09 it lies outside the recorded day low-high on 46 of 213 stocks, on 2026-10-08 on 107 of 213 (it is the broker quote's `o` at the first header, not a verified price). Low, high, their times and the last trade ARE used (the print rule of docs/217). **Measured.** |
| A7 | The daily news report used for day D is the one whose window covers D's session (09:15-15:30 IST) — normally the file dated D+1 (built 05:40 IST). Only counts and symbols are said; **the report's CALL/PUT side, its score and its headlines are never said**. `*-live.json` files are ignored. |
| A8 | "Results tomorrow" = results board meetings filed with NSE (`bt-data/board-meetings.json`, `isResults: true`) on the **next NSE session** after `day` (weekends + `config/market-holidays.json`). The count is all companies; only F&O names (`data/stock-universe.json`, `f: 1`, NSE) are named, up to 8. A date can change; the reel says so. |
| A9 | "Multiplier board" = `data/research/big-multiplier.json` (554 sessions of stock-option bhavcopy, docs via `bt-big-multiplier.js`), used as an honest fact. The per-day Blast Watch multiples (`data/blast-watch/days/`) are **not** used: they run from the first print and include ₹0.01 prints (SUZLON 168× on 2026-10-09). |
| A10 | "Phase 4 honest findings" = docs/218 §4 (real-premium OOS backtest). "Buying at the day low — what 12 years say" = docs/105 (NIFTY, 2014-09 → 2026-09). The results-move fact = docs/193 §2, §3, §6. All numbers are quoted **exactly**; the build checks each quote is still verbatim in its doc and drops the scene if not. |
| A11 | Move-watch rows are not used directly: the board needs the live stock-options archive, async build and an AmiBroker fetch; its measured facts come from docs/193, which the reels quote at the source. |
| A12 | `type=` names: `day-recap`, `honest-fact` (`fact=buy-at-low` default · `phase4` · `big-multiplier` · `results-move`), `stock-spotlight` (`sym=` required), `results-tomorrow`. Default `day`: newest day with an end-of-day file or a Blast Watch recording (day-recap / spotlight); IST today (results-tomorrow). |
| A13 | The early-buzz lane (docs/221, UNVERIFIED until confirmed) is never a source: any `src` naming `buzz` throws. |

## 3. Script types

| type | phase | scenes (in order; * = optional, dropped first when over 60 s) |
|---|---|---|
| `day-recap` | P0 | hook (day) · breadth (n up / n down of N F&O stocks) · biggest rises* · biggest falls* · option ladder* (contracts whose high ÷ low reached 2×, how many low-first; "hindsight") · news count* (stocks named, top two by item count) · results next session* · disclaimer |
| `honest-fact` buy-at-low | P0 | hook (495,223 contract-days) · mean close position 0.423 · 20.7% closed at the low (n) · expiry day 56.6% of 18,394 · "nobody can buy the low live — every number is a ceiling" · disclaimer |
| `honest-fact` phase4 | P0 | hook (OOS window) · F2 2X candidate (n 34,585, 35.6%, PF 0.55, −2,166 ₹/trade) · F5 writers covering (n 3,982, 31.6%, PF 0.44, −1,968) · pass mark PF 1.3, no family passes · disclaimer |
| `honest-fact` big-multiplier | P0 | hook (sessions, range, entries) · a payable 5× 6.655% — one in 15 (n) · 64.447% worth nothing at expiry (n) · sell-at-5x-else-hold average −22.3% before costs · disclaimer |
| `honest-fact` results-move | P0 | hook (102,299 meetings, 8,864 F&O results) · first session after: ≥5% move 11.49× as often (n) · straddle the evening before loses −2.75% gross; direction unknown · disclaimer |
| `stock-spotlight` | P1 | hook (sym, day) · minute low/high with times + last trade · option ladder* · near-month future close vs previous close · news items* · last (≤7 days) / next (≤30 days) results meeting* · disclaimer |
| `results-tomorrow` | P1 | hook (next session) · count + F&O names · "dates can change"* · results-move lift* · straddle priced-in* · disclaimer (the two facts only when ≥1 meeting is filed) |

## 4. Sources (all read only)

| source | what is read | API that serves the same |
|---|---|---|
| `data/oi-panel/eod-<day>.json` (`OI_PANEL_DIR`) | `rows[].symbol / price / priceChg` — NSE F&O bhavcopy, near-month future | `/api/oi-panel` |
| Blast Watch minute recording `data/blast-watch/min/<day>.jsonl.gz` via `stock-hl.js` | `counts.all.contracts / x2 / x2LowFirst`, `stocks[].spot.low/lowHm/high/highHm/ltp`, `contracts / traded / x2 / expFlag` | `/api/stock-hl?day=&view=stocks` |
| `data/news-report/<day>.json` (`NEWS_REPORT_DIR`) | `day`, `window`, `counts.stocks`, `rows[].symbol / count / first.at / first.source` | `/api/news-report?day=` |
| `bt-data/board-meetings.json` | `sym, meetingDate, isResults` (30 MB, parsed once per file change) | (move-watch `upcoming`) |
| `data/stock-universe.json` (`STOCK_UNIVERSE_FILE`) | `stocks[s, e, f]` — F&O flag | — |
| `data/research/big-multiplier.json` (`BIG_MULTIPLIER_FILE`) | `sessions, entries, range, rules.plus400, all.hit5xSure / oneIn5x / zeroAtExpiry / ev5` | `bt-big-multiplier.js` mount (not mounted in server.js) |
| `config/market-holidays.json` | holiday dates → next session | — |
| docs/105, docs/193, docs/217, docs/218 | exact quotes (§5) | — |

## 5. Traceability contract (`dataRef`)

```
dataRef = { kind: 'context' | 'measurement' | 'probability' | 'disclaimer', sources: [src…], fields: [field…] }
field   = { src, path, agg?, value }          value = resolve(source, path) — computed from the source, never typed
        | { src, quote, role? }               a verbatim substring of the doc `src`
        | { src, calc: 'nextSession', from, value }
path    = a.b · [3] · [k=v,k2=v2] (first match) · [?k=v] (all matches) · [*] (all)
agg     = count | countUnique | countPos | countNeg
```

Rule: **every numeric token in `onScreenText` + `voiceover` (commas joined, sign ignored) must appear among the
numeric tokens of that scene's field values / quotes.** Ticker names with digits (360ONE) and times (09:26) and dates
are fields too. `test/reels.test.js` re-reads each source independently (JSON files, the stock-hl build from the same
recording, the docs) and checks every field value and every token. A doc number is typed in reels.js only inside a
string that is also its quote; if the doc changes, the quote fails and the scene is dropped (`omitted`, reason
"quote not found in its doc").

## 6. Content rules (SEBI / honesty) — enforced in code, fail closed

- **No advice words.** Every rendered scene is screened (English with word boundaries; Gujarati as substrings;
  Hinglish lower-case whole words so ticker `PAKKA` is not caught): buy now, sell now, must/should buy, target(s),
  target price, guaranteed/guarantee, multibagger, sure-shot, jackpot, risk-free, double your money, easy money,
  can't lose, will go up / rise / fall / crash, best stock to buy, tip(s), rocket, assured/fixed return, zero/no risk,
  100% profit; ખરીદો, ખરીદી લો, વેચો, વેચી દો, ટાર્ગેટ, ગેરંટી/ગેરન્ટી, પાક્કો, પાકો નફો, ચોક્કસ નફો, મલ્ટીબેગર,
  શ્યોર શોટ, જેકપોટ, ટિપ; kharido, becho, pakka… A hit **drops the scene** (never silently reworded) and is listed.
  Full list: `GET /api/reels/types` → `banned`.
- No CALL/PUT/BUY/SELL label from any source reaches the text (tested).
- A `probability` scene must say its sample size n (a `role: 'n'` field whose number ≥ 30 is in the text) or it is dropped.
- Missing data → the scene is omitted and listed in `omitted[]` with a reason; nothing is filled in. No usable data at
  all → `{ ok: false, error }`.
- Every script ends with: **માહિતી માટે છે, રોકાણ સલાહ નથી. / For information only, not investment advice.**
  (on screen and spoken, both languages; `disclaimerOk` is reported).
- Past-only wording: movers say "This already happened — it says nothing about what comes next"; ladder / spotlight
  say "hindsight"; results say "direction is not known".

## 7. API

`GET /api/reels/types` → `{ ok, types[{id, phase, en, gu, params}], facts[{id, en, gu, src}], langs, seconds:[30,60], disclaimer, sources, banned[] }`

`GET /api/reels/script?type=&day=YYYY-MM-DD&sym=&fact=&lang=gu|en|both` →
`{ ok, type, phase, day, sym, fact, next, lang, title, durationSec, padded, short, warning, disclaimerOk, scenes[], omitted[], disclaimer, rules, builtAt }`
(`lang=both`: the per-language part is under `variants.gu` / `variants.en`). Bad type / day / lang / sym → 400.
Missing data → 200 `{ ok: false, error, omitted }`. Cached 30 s per query.

## 8. Real output (2026-10-09, `type=day-recap&lang=en`, 57 s, 39 numbers traced) — Measured

| t | scene | voiceover |
|---|---|---|
| 0 | hook | Market day 2026-10-09. What the bot's own records show — no opinion, only stored numbers. |
| 7 | breadth | Of 213 F&O stocks, 186 closed higher than the day before and 27 lower — measured on each stock's near-month future, from the NSE bhavcopy. |
| 17 | movers-up | Biggest rises: INOXWIND +6.73%, PERSISTENT +5.45%, APOLLOHOSP +4.73%. This already happened — it says nothing about what comes next. |
| 26 | movers-down | Biggest falls: ANANDRATHI -3.2%, ENRIN -1.78%, TIINDIA -1.59%. … |
| 35 | ladder | On the option ladder, 235 of 2,982 contracts had a day high at least 2× their day low; in 92 of them the low came first. That is hindsight … |
| 45 | results | For the next session, 2026-10-12, 12 companies have results board meetings filed with NSE. F&O names: HCLTECH, RBLBANK. |
| 53 | disclaimer | માહિતી માટે છે, રોકાણ સલાહ નથી. / For information only, not investment advice. |

`omitted`: news (time: over 60 s). The Gujarati version drops news and ladder (Gujarati runs longer) and is 52 s.

## 9. server.js — the mount (written here; NOT added tonight)

One guarded block, immediately after the `buzz-lane mount` block (currently server.js ~line 14811):

```js
/* >>> reels mount (docs/225-REEL-SCRIPTS.md) — text scripts from stored data only, no rendering, no order code >>> */
try { require('./reels.mount.js').mount(app); console.log('[reels] mounted — /api/reels/types, /api/reels/script'); }
catch (e) { console.error('[reels] mount failed:', e.message); }
/* <<< reels mount <<< */
```

Both routes are GET (nothing for route-guard to gate). After adding: re-run `node test/route-smoke.test.js` (it reaches
every registered route) and restart under the WORKLOCK rule (S1, ≤ once an hour, after tests pass). Rollback: delete
the block; nothing else references the files. First request after a restart parses the 30 MB board calendar (~1-2 s).

## 10. Files

| file | what |
|---|---|
| `reels.js` | engine: sources, path resolver, scene builders, banned filter, timing, `Reels.script()` / `types()` |
| `reels.mount.js` | `mount(app, deps)` — the two GET routes, 30 s cache, 400 on bad input |
| `test/reels.test.js` | 94 assertions: filter (17 caught / 6 not), resolver, every type × gu/en traced number-by-number against independently re-read sources, ordering, missing data → omitted, docs missing → quoted scenes dropped, banned source name → scene dropped, short flag, buzz guard, probability-without-n guard, mount (200/400), read-only smoke on the real files |
| `docs/225-REEL-SCRIPTS.md` | this |

## 11. Not done / next

- No page (S1 adds no page code) — hand-over text for S2 is in the S1 progress report.
- No rendering, no TTS, no images (owner: "no rendering").
- Index level (NIFTY / SENSEX close) is not stored day-wise → not said. Storing one daily index close per session
  (e.g. from the index bhavcopy) would let the day recap open with the index move.
- The news report's per-row `side` (CALL/PUT at score ≥ 6) is deliberately unused; if the owner ever wants it in a
  reel it needs its own measured accuracy first (docs/160-161: news did not lead moves, 3 of 187).
- Real-data run of all 4 honest facts + day-recap + results-tomorrow is in the test (read-only, skipped when absent).


## 12. T34 (2026-10-11) — bar-race visual on the day-recap movers scenes (S2 request, MAILBOX 20:03)

`movers-up` and `movers-down` scenes now carry `scenes[].visual`:

```
{ kind:'barRace', title (in the script's language), unit:'%', source, asOf (the recap file's `at`), sessions:5, missing,
  frames:[{ label:'YYYY-MM-DD', src:'data/oi-panel/eod-<day>.json'|null, stored:true|false,
            items:[{ label:SYMBOL, value:number|null }] }] }
```

- Symbols: the recap day's top 6 risers (movers-up) / top 6 fallers (movers-down), same ordering rule as the scene
  (the spoken text still names the top 3).
- Frames: the last 5 NSE sessions ending at the recap day (weekends + config/market-holidays.json), oldest first.
- Source: the SAME files as the scene's own numbers — `data/oi-panel/eod-<day>.json` `rows[symbol=X].priceChg`
  (NSE F&O bhavcopy, near-month future vs previous close). The equity bhavcopy is not mixed in.
- Missing: a session with no stored file → every item null, `stored:false`, `src:null`; a symbol absent from that
  file, or a non-numeric priceChg → null. Never carried forward, never 0.
- Traced: every non-null value is also a `dataRef.fields` entry `{ src, path:'rows[symbol=X].priceChg', value,
  role:'visual', frame }`.
- Tests (test/reels.test.js, 94 → 104): the verifier re-reads each frame's file independently and checks every value
  equals the file's priceChg and is traced in dataRef.fields, every null is a real gap, 5 frames in date order on
  weekdays, same symbols per frame; fixture with a missing session file, an absent symbol, a null priceChg, a stored 0
  and a Saturday file that must never be a frame. The real 2026-10-09 recap (read-only) equals S2's fixture
  public/js/fixtures/reel-script.json value for value.
- Live after S1's next bot restart (reels.js is loaded once at mount).
