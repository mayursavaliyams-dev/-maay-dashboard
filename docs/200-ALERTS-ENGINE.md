# 200 — Alerts engine: 2X / 5X first, every other alert quieter, every probability measured

**Status:** built and tested (`test/alerts-engine.test.js`, 90 checks; rule 7 also `test/oi-mismatch.test.js`, 55); **not yet mounted** in
`server.js` (see `docs/202-ALERTS-MOUNT.md` — four lines for the owner's session). Alert only,
paper only: no order code, no broker import.

| File | Role |
|---|---|
| `alerts-engine.js` | rule registry (24 types + 25-26 CALL / PUT writing, docs/207), live collectors, evaluators, dedupe/upgrade, priority routing, persistence, 09:00 digest, 15:45 summary + learning log |
| `alerts-prob.js` | the measured probability table (also a CLI: `node alerts-prob.js --build`) |
| `alerts-engine.mount.js` | HTTP: `/api/alerts-engine/feed`, `/stream` (SSE), `/settings` GET/POST, `/summary`, `/prob`, `/status` |
| `config/alerts.json` | settings (written only by the settings page, validated) |
| `public/alerts.html` | log + filters, toast, WebAudio sound, settings, day summary, probability table; rail entry under Live |
| `public/chart-any.html` | now honours `?tf=` and `?at=` (open at the exact candle, marked) |
| `data/alerts-engine/` | `alerts-<day>.jsonl`, `summary-<day>.json`, `learning.jsonl`, `unmeasured-<day>.json`, `prob-table.json` |

## 1. Priorities and channels

| Priority | Meaning | Delivered to | Sound |
|---|---|---|---|
| P1 TARGET | 2X / 5X candidates, milestones, OI-wall squeeze, silent build-up | Telegram, bot inbox, page toast | loud (4 tones) |
| P2 TRADE | EMA cross, IV spike, volume burst, wall shift, squeeze breakout, 25X LOTTERY | Telegram, inbox, toast | normal (1 tone) |
| P3 RISK & EXIT | open paper positions | Telegram, inbox, toast | short beep |
| P4 INFO | news, events, ban list, index trend, expiry day | log + 09:00 digest + 15:45 summary | none |
| P5 SYSTEM | data/feeds/token, rate limits, missing data | log; critical ones as P1-style delivery | critical (2 low tones) |

- **Every alert** is tagged `[STOCK]` or `[INDEX]`, carries its priority, and a chart link
  `/chart-any.html?inst=|q=…&type&strike&expiry&tf=<1|3|5|15|60>&at=<candle open, epoch s>`. The
  candle grid is the one `/api/chart/candles` builds (bars counted from 09:15 IST), so `at` is the
  exact bar; the page marks it and scrolls to it (verified in headless Edge: `exact: true`).
- **Dedupe:** the same type family + contract (or subject) is silent for `dedupeMin` (15) minutes
  **unless the new alert is a higher level** — 2X → 5X candidate, +40% → +60% → SL, 15:00 → 15:15 —
  which re-alerts tagged `⬆ UPGRADE`. Once-a-day events (a milestone level, a candidate level for a
  contract, a news id, a ban-list date) never repeat. The dedupe state is rebuilt from the day's
  log after a restart.
- **Quiet mode:** only P1 is delivered; everything is still logged. **LOTTERY** is muted by default
  (logged, never delivered, never given a CALL/PUT side).
- **Flood guard:** at most `maxPerTickPerRule` (5) new alerts per type per minute, best first;
  the rest are counted (`stats.capped`). Applied after dedupe, so an alert that already fired cannot
  starve a new one.
- **Telegram** goes through `telegram-notify.js` `shared()`. It is inert until the owner puts
  `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` in `.env` himself; the log shows `telegram` in red with
  the reason until then. `channels.telegramPriorities` narrows which priorities are sent.
  **Removed by owner** (2026-09-14, re-confirmed A16 2026-10-12): no Telegram channel, keys, digest or summary copy — `channels.telegram*` true is refused (TELEGRAM_REMOVED); delivery = inbox + toast + sound.

Message format (Gujarati explanation line, English labels):

```
[P1][INDEX] SENSEX 71600 PE (exp 08-Oct) — 5X candidate
Premium ₹17.05 | Potential 10X | Prob 0.24 (n=59, 6 sessions) | Score n/a | Side PUT
OI wall 72000 CE | IV 13.2 ↑ | Lots for ₹25,000: 73 | Zero risk ₹24,893 | Avg value at close 0.46x | Window 15-Sep–08-Oct | Chart: <link>
આવા જૂના 59 કેસમાંથી 24% દિવસ બંધ થતાં પહેલાં 5 ગણા થયા (6 દિવસ, 15-Sep–08-Oct). બંધ સમયે સરેરાશ 0.46 ગણા રહ્યા — ન વેચો તો મોટા ભાગે ઘટે છે. …
```

`Score` is filled only where a source score exists (the blast-watch rule for stock options, the
EMA scanner score); it says `n/a` otherwise rather than inventing one. `Zero risk` = what the
suggested lots lose if the premium goes to zero.

## 2. The measured probability (the honesty rule)

**What "Prob" is.** For a live contract, its **bucket** = INDEX/STOCK × premium band (<2, 2-5,
5-15, 15-50, 50+) × time of day (09:15-10:30, 10:30-12:00, 12:00-13:30, 13:30-15:00) × sessions to
expiry (0, 1, 2-4, 5+) × moneyness (ITM, ATM ±0.5%, OTM 0.5-1.5%, 1.5-3%, 3%+). Prob(k) = share of
recorded **cases** in that bucket whose premium later **closed** at k× or more of its price at the
case, the same session.

- Cases: every 15 min 09:30-15:00; one contract-day counts **once per bucket**; a case needs prices
  until 15:20 (else its outcome is unknown and it is skipped — 1,696 skipped).
- Index: `data/opt-candles` 1-minute closes; spot by put-call parity (spot ≈ K + CE − PE at the
  strike with the smallest |CE − PE|); expiry = the registry's next expiry, moved back over holidays.
  Stock: `data/blast-watch/min` per-minute last price, the stock's own price for moneyness.
- **Window:** index from **2026-09-15** (before 2026-09-14 the simulated chain could write fake
  5.00 prints into `opt-candles` — server.js note; including those days doubles the "passing"
  buckets, which is exactly the kind of edge that is not real). Stock: every recorded day.
- **Gate:** `n ≥ 30` (cannot be lowered in settings) **and ≥ 5 distinct underlying-days**
  (`prob.minClusters`; five strikes of one stock on one day are one event — repo memory: "count per
  expiry"). Below the gate the alert shows `Prob n/a (n=…)` and the P1 candidate **does not fire**;
  the contract is recorded in `unmeasured-<day>.json` and on the page.
- **Potential X** = the largest multiple on the ladder (1.5, 2, 3, 5, 10, 25) that at least
  `potentialProb` (10%) of the bucket's cases reached.
- **Avg value at close** is shown beside every candidate: what holding to 15:30 returned on average.
  "Reached" assumes you sold at that close; most did not stay there.

### The table as built on 2026-10-09 (`data/alerts-engine/prob-table.json`)

Window INDEX 2026-09-15 → 2026-10-08 (18 sessions, 39,605 cases); STOCK 2026-10-05 → 2026-10-08
(3 sessions, 47,163 cases). 318 buckets, 239 pass the gate.

| Pooled by sessions to expiry | n | P(≥2X) | P(≥5X) | P(≥25X) | Avg value at close |
|---|---|---|---|---|---|
| INDEX, expiry day (0) | 7,381 | 0.127 | 0.028 | 0.0011 | 0.49x |
| INDEX, 1 session | 6,050 | 0.044 | 0.002 | 0.0003 | 0.86x |
| INDEX, 2-4 sessions | 16,883 | 0.056 | 0.006 | 0.0010 | 1.09x |
| INDEX, 5+ sessions | 9,291 | 0.015 | 0.000 | 0 | 0.98x |
| STOCK (all 5+ sessions) | 47,163 | 0.006 | 0.000 | 0 | 1.01x |

- **8 buckets pass the 2X rule (P ≥ 0.30) and 10 pass the 5X rule (P ≥ 0.10). Every one is an
  INDEX expiry-day bucket, ATM or OTM 0.5-1.5%**, e.g. `INDEX|15-50|09:15-10:30|0|OTM 0.5-1.5%`
  n=59, P2 0.44, P5 0.24, avg value at close 0.46x. Each rests on only **4-8 expiry sessions**.
- **No stock bucket passes.** The best stock bucket reaches 2X 6.8% of the time; the stock window is
  3 sessions, all 13-16 sessions before expiry. Stock P1 candidates therefore cannot fire today —
  correctly. They start to be measurable as the blast-watch record grows into expiry weeks.
- **Out of sample (Measured, small):** buckets chosen on 09-15…09-30, tested on 10-01…10-08:
  2X buckets 0.35 → 0.41 (n=113); 5X buckets 0.14 → 0.34 (n=113). Replay of 2026-10-08 (a SENSEX
  expiry) with a table that excludes that day: 26 2X candidates → 13 reached 2X, 14 touched −30%;
  44 5X candidates → 8 reached 5X, 38 touched −30%, average value at close 0.71x. That is one expiry
  day: effective n ≈ 1. The repo's 12-year research (docs/187-196) found **no buy rule that survives
  out of sample**; this table measures how often the move happened, not whether buying it pays after
  costs. Treat the P1 candidates as "the measured base rate is high here", never as an edge.

## 3. The alert types (the owner's 24, plus 25-26 from PHASE 1D) — what each uses, and its status

| # | Pri | Alert | Status | Live input |
|---|---|---|---|---|
| 1 | P1 | 2X candidate (P≥0.30, potential ≥2) | LIVE | prob table × index chain polls / blast-watch minutes |
| 2 | P1 | 5X candidate (P≥0.10, potential ≥5) | LIVE | same |
| 3 | P1 | Milestone 1.5/2/3/5/10/25X from day low (minutes taken) | LIVE | `data/opt-candles` (index), `data/blast-watch/min` (stock). Levels below `loudFrom` (2X) are logged only — replay of 10-08: 1,097 of 1,529 milestones were 1.5X |
| 4 | P1 | OI wall squeeze | PARTIAL — index only | `/api/{nifty,banknifty}/options/analytics`, `/api/options/analytics` + `/api/chart/candles` 5m (ATR14) |
| 5 | P1 | Silent build-up | PARTIAL — stocks only; OI = NSE "OI spurts" futures+options combined (no futures-only live OI in the bot), ~3-min refresh | `nse-sources.oiUnderlyings()` |
| 6 | P2 | EMA 9/21 cross, score ≥ 8, all gates | LIVE | `data/ema-scanner/cards-<day>.jsonl` (read only, defensive: state ELIGIBLE, no blocking gate, score/10 ≥ 8, fresh, replays skipped) |
| 7 | P2 | OI–price mismatch (strength ≥7, types 1-9) | PARTIAL (since 2026-10-09, ON by default) — stock window = the previous sweep (~41-42 min measured, not 15); index has no futures OI (types 3-5 use polled option OI); DESCRIPTIVE, tagged [unmeasured] until a type has n ≥ 30 outcomes | `oi-mismatch.js` (docs/204): index chain polls, `data/stock-options/<day>.jsonl`, `nse-sources.oiUnderlyings()`; outcomes → `data/alerts-engine/mismatch-outcomes-<day>.jsonl` |
| 8 | P2 | IV spike (ATM IV +3 pts / 15 min) | PARTIAL — index only | chain `iv` per strike |
| 9 | P2 | Strike volume burst (> 3× 20-bar avg) | LIVE | 5-min bars; floor `minVolumeLots` 20 and average ≥ 1 lot (a first trade against a zero baseline is not a burst) |
| 10 | P2 | OI wall shifted ≥ 1 strike | PARTIAL — index only | chain OI, held two polls |
| 11 | P2 | Range breakout after squeeze (BB width lowest 20%) | PARTIAL — index only (210 stock candle sets every 5 min would be 210 broker calls) | `/api/chart/candles` 5m |
| 12 | P2 | 25X LOTTERY | LIVE, muted by default | prob table P(≥25X) ≥ 0.005 |
| 13 | P3 | Position +40% book 50% / +60% target / −30% SL | LIVE | `/api/positions` (every paper engine) + live premium |
| 14 | P3 | Trail exit (5-min close × EMA21, Supertrend flip) | LIVE | 5-min bars of the leg from today's minute closes |
| 15 | P3 | IV crush on an open position | PARTIAL — index legs only | chain `iv` |
| 16 | P3 | 15:00 reminder, 15:15 square-off | LIVE (only with a position open) | `/api/positions` |
| 17 | P3 | Daily loss limit (₹3,000) / 2 consecutive losses | LIVE | paper ledgers (`gamma-blast`, `gamma-blast-v2`, `buylow`, `trend-ride`, `ai-agents` trades) |
| 18 | P4 | News-lane score ≥ 7 | LIVE | `data/news-panel/<day>.jsonl` |
| 19 | P4 | Results / events in next 3 sessions (F&O only) | LIVE | `bt-data/board-meetings.json` + F&O list |
| 20 | P4 | F&O ban list changes | LIVE | `nse-sources.banList()` |
| 21 | P4 | NIFTY/BANKNIFTY 15-min EMA 9/21 trend change | LIVE | `/api/chart/candles` tf=15, last two closed bars |
| 22 | P4 | Expiry-day notice | LIVE | registry next expiry (holiday-adjusted) + stock expiry |
| 23 | P5 | Data stale > 5 min / WS disconnect-reconnect / token / **Data API plan** | PARTIAL — the plan check is **NOT WIRED** (no endpoint reports the Dhan Data API subscription state) | `/api/data-health`, `/api/data-panel`, `/api/dhan/token` |
| 24 | P5 | Rate-limit hit / missing data > 10% of universe | LIVE | `/api/data-panel` lane refusals + blast-watch coverage |
| 25 | P2 | Heavy CALL writing / Heavy PUT writing at <strike> (strength ≥ `writing.alert_heavy_strength`, 8) | PARTIAL (added 2026-10-09, ON by default) — index: NIFTY/BANKNIFTY/SENSEX chain polls; stock: only the blast-watch ladder strikes; a strike needs 5 earlier windows before it has a strength; DESCRIPTIVE, tagged [unmeasured] until n ≥ 30 outcomes; OI build-up readings measured NO edge (OI panel −2.95 pts vs following the market, 20 sessions) | `writing-flow.js` (docs/207) on the 5-min candle that just closed; thresholds from `config/option-system.json` (`writing.*`), `minContracts` 20 in alerts.json; outcomes → `data/writing-flow/outcomes-<day>.jsonl` |
| 26 | P1 | CALL writers covering near spot / PUT writers covering near spot (strength ≥ `writing.alert_covering_strength`, 7, strike within `oi.wall_near_atr` × ATR) | PARTIAL — same inputs as #25; ATR14 of 5-min spot bars built from minute prices (from ~10:30; understates a true ATR); DESCRIPTIVE, [unmeasured] | `writing-flow.js` CSC / PSC rows; same outcome log |

The settings page shows each rule's status and reason, and a NOT WIRED rule's switch is disabled;
`POST /settings` refuses to switch it on. "Live inputs right now" lists every collector with
OK/not OK and its last error, so "no alert" is never confused with "no input".

## 4. Schedule

- **09:00** pre-open digest (P4): events in the next 3 sessions, ban-list change, expiry day,
  probability window. Sent to Telegram as one message when `telegramDigest` is on.
- **09:15-15:30** live evaluation every minute (20 s past it). Candidates stop at 15:00 (the
  measured buckets end there).
- **15:45** day summary: every P1/P2 alert with its outcome from the recorded minute closes — max
  multiple after the alert, time to 2X, whether −30% was touched (and whether before 2X), value at
  the close → `summary-<day>.json`, one row per alert appended to `learning.jsonl`.
- **15:50** the probability table is rebuilt (child process) so the next day uses today too.

## 5. Replay of recorded days (offline, read-only, defaults)

| Day | Alerts | of which P1 candidates | Milestones (1.5X logged only) | Volume bursts | LOTTERY (muted) |
|---|---|---|---|---|---|
| 2026-10-08 (SENSEX expiry) | ≈2,000 | 26 × 2X, 44 × 5X | 1,529 (1,097) | 270 | 100 |
| 2026-10-06 (NIFTY expiry, in-sample) | ≈960 | 10 × 2X (4 reached 2X), 15 × 5X (0 reached 5X) | ≈570 | at cap | 66 |

The volume-burst rule fires at its flood cap on most 5-minute bars: with ~3,500 contracts a 3×
burst somewhere is ordinary. Raise `mult` or `minVolumeLots`, or drop P2 from
`telegramPriorities`, if that is too much.

## 6. Tests and verification

- `node test/alerts-engine.test.js` — 96 checks: every wired type fires on a fixture (26 of 26; #25-26 added 2026-10-09 on a NIFTY chain fixture, own suite `test/writing-flow.test.js` — docs/207;
  #7 wired 2026-10-09, its own suite is `test/oi-mismatch.test.js`, 55 checks — see docs/204), n < 30 → no P1 and "Prob n/a (n=29)", too few underlying-days →
  unmeasured, 2X → 5X upgrade re-alerts inside 15 min, dedupe and its restore after restart, quiet
  mode, LOTTERY mute and no side, deep link = the exact candle (5m, 15m, 60m anchored at 09:15),
  settings validation, summary outcomes, the HTTP surface incl. SSE, the page shell rules.
- Headless Edge against a throwaway server on :3198 (public/ + the mount, replay of 2026-10-08):
  alerts page scrolls 0 px on all four tabs at 1600×900 and on the log at 2560×1330; toast appears on a live SSE
  alert; `chart-any.html?…&tf=5&at=1791436800` reports `__agChartFocus = {barTime: 1791436800,
  exact: true}` with the marker drawn.

## 7. Known limits (stated, not hidden)

- The stock side of the probability table has 3 sessions, none in an expiry week.
- Index series carry no expiry; "nearest expiry" is assumed (the bot's chain poll).
- Outcomes use 1-minute closes; an intraminute spike is not counted as "reached" (conservative).
- `minClusters` (5) is stricter than the owner's n ≥ 30; set it to 1 in settings to use n alone.
- Volume units are the feed's (`v` of the quote / chain), compared in lots via `nse-sources.lotOf`.
