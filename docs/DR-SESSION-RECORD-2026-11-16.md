# DR Session Record — 2026-11-16 (research chat, owner: research only)

All measurements 12-year (2015-01-01..2026-10-08) on NSE official data,
buy-side only per owner instruction "ONLY WORK BUY SIDE". Every protocol
frozen in docs before the first run; verdict rules fixed in advance; no
post-hoc threshold shopping. 0 Dhan calls, 0 network in the study tools
(the filing archive was downloaded earlier this day from the public NSE
archive host; NSE's live host moved to `www.nseindia.in` — `.com` now
301/403s from this machine).

## Results table (measured, with base rates)

| # | study | cell | measured | base/ref | verdict (frozen rule) |
|---|---|---|---|---|---|
| 1 | OI-signal buy (dr-oi-backtest-12y) | 5/10/25% OI CALL underlying fwd5 | 42.1% / — | base 41.2% | lift ≈ 0 → NO edge |
| 2 | OI-gate variants (dr-oi-gate-12y) | V1 trend / V2 filing / V3 both | +0.1 / −0.1 / +3.1pp | rule: ≥3pp & CI & n≥200 | V3 closest (45.3%, n=128) → forward-tracked, not claimed |
| 3 | 3-study option BUY (dr-3study-12y) | A1 all cells / A2 straddle | win% 24–37%, trimmed −8…−34% / 33.1% win −2.9% | random control −3.9…−4.8% mean | **buying on OI builds = negative, all cells** |
| 4 | pre-blast (dr-3study B) | P(\|5d\|>5% \| 25% build) | 28.9% (n=114) | base 24.0% | +4.9pp, no direction (up 13% vs down 11%) |
| 5 | reaction classes (dr-continue S1) | gap ≥+2% → P(5d>+1%) | **56.3%** (CI 54–59) | base ~49% | **real lift, monotonic: ≥+3% → 57.2%, ≥+5% → 57.3%** |
| 6 | reaction downside | gap ≤−2% → P(5d<−1%) | 53.1% | base ~51% | weak, NOT the "miss→down" trade |
| 7 | option BUY on reaction (S1 opt) | gap≥+5% buy CE | mean **+4.7%** (win 42.5%) | random buy −4.8% | best measured buy cell of the chat |
| 8 | random BUY control (S2) | random straddle / one-side | win 34.1% / 35.8%, mean −3.9 / −4.8% | — | the reference: buying randomly loses |
| 9 | ban-list lane (dr-banlane, held lake 2012–2026, 8,196 ban-days, 2018 gap labeled) | P(underlying down by d5 \| ban day) | **44.5%**, mean5d **+0.89%** | 50/50 fair | ban day is NOT a bearish signal — the drop is usually done BEFORE the ban |
| 10 | IV 12y study (dr-iv-12y, 911,667 IV-days solved: 278,151 LOW / 394,650 MED / 216,649 HIGH / 22,217 warm-up-excluded; BS ATM IV @r=6.5%) | A: OI×IV underlying hit% | CALL 51.1/51.7/52.9%, PUT 43.5/47.4/45.5% | rule: lift ≥3pp & n≥200 | lift 1.8 / 2.0pp → **NO_MEASURABLE_EDGE both sides** |
| 10b | IV study cell B: option BUY × IV class (sampled seed 42) | win% / mean / trimmed10 per class | CALL LOW 34.9% / +2.8% / −10.8; PUT LOW 38.0% / +4.5% / −11.0; PUT HIGH 26.1% / −13.4% / −27.6 | random buy control −4.8% | buying on LOW-IV days is the BEST, HIGH-IV the WORST (crush direction confirmed) but **every class is still net-negative** (win% < 50%, trimmed10 < 0) |
| 10c | IV study cell C: base IV classes (no OI gate) | P(up>+1%) LOW 39.9 / MED 40.4 / HIGH 42.4% | — | small class differences; IV level alone is not a direction signal |
| 11 | ban-list note: held `oi-2026-11-08.jsonl` is the **Diwali muhurat session** (Sun 2026-11-08, ticks 14:20–15:39 IST) — the 3 V3 PENDING rows of 11-08 need the muhurat close, labelled, not asserted | — | — | — |

## Forward tracker (the honest validator)

`tools/dr-watch-v3.js` — 10% OI CALL + above-EMA200 + NSE-filing cell,
the 45.3% (n=128) estimate is being verified live:
2026-11-16 state: 33 OI-gate rows, **5 gated, 5/5 HIT** (n=5 → CI 25–100%,
watch only), 28 pending (need the day's NSE official EOD close in
`events.db`, which the 19:30 daily event-db job loads).

## Files (all portable, rerunnable)

- protocols: `docs/DR-4DAY-QUEUE-2026-11-16.md` (queue + rules),
  `docs/DR-OI-BACKTEST-12Y-PROTOCOL.md`, `docs/DR-OI-GATE-12Y-PROTOCOL.md`,
  `docs/DR-3STUDY-12Y-PROTOCOL.md` (buy-side amendment), `docs/DR-IV-12Y-PROTOCOL.md`,
  `docs/DR-ENTRY-TIMING-PROTOCOL.md`
- data: `outputs/filing-archive-12y/board-meetings.json` (144,923 rows,
  146/146 months, `tools/filing-archive-12y.js` resumable downloader),
  `outputs/dr-*-12y/result.json`, `outputs/dr-banlane/result.json`,
  `outputs/dr-watch-v3/{log,status}.jsonl|json`, `data/daily-oi-archive/`
- tools: `tools/dr-oi-backtest-12y.py`, `tools/dr-oi-gate-12y.py`,
  `tools/dr-3study-12y.py`, `tools/dr-continue-12y.py`, `tools/dr-iv-12y.py`,
  `tools/dr-banlane.py`, `tools/dr-entry-timing.py`, `tools/dr-watch-v3.js`,
  `tools/daily-oi-archive.js`

## One-line verdicts

- OI build days: **no buy edge (12y)**, option layer negative.
- Results-day **strong up-reactions (gap ≥ +2…5%) are the one measured buy
  edge of the day** (underlying 56–57%; option-buy mean +4.7% vs random −4.8%).
- Ban days: **not a short signal** (44.5% down, mean positive).
- Blast days: 25%+ builds raise blast odds slightly, direction-neutral.
