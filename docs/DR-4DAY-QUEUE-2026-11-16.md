# 4-Day Non-Stop Research Queue (owner: "4 day non stop kam chalu")

All work is READ-ONLY over local data + free NSE public archive (.in host).
0 Dhan, 0 bot restart, 0 credentials. Every study's protocol is frozen in
the referenced doc BEFORE its first run (no post-hoc threshold shopping).
Missing inputs are labelled `ડેટા મળ્યો નથી`, never filled in.

## Day 1 (2026-11-16, from ~21:00 IST)

| # | work | tool / output | status |
|---|---|---|---|
| 1 | continuation: reaction-bucket deep-dive (GAP≥3/≥5, EMA combos, option-buy P&L) + RANDOM BUY control | `tools/dr-continue-12y.py` → `outputs/dr-continue-12y/result.json` | **DONE** — gap≥+2 → P(up 5d)+56.3% (CI 54–59), monotonic to 57.3% at ≥+5%; downside days do NOT keep dropping; option-buy on ≥+5% gap mean +4.7% (win 42.5%) vs random-day buy −4.8% |
| 2 | V3 watch `--refill` after the 19:30 event-db job loads today's official close | `tools/dr-watch-v3.js` | event-db refresh started manually 2026-11-16 (owner: "jari data lai lo"); 28 pending rows will resolve on next `--refill` |
| 3 | 12-year synthetic-IV study: IV computed from published option premiums (Black-Scholes implied vol) over `opt_daily`; then **IV-gate variant** of the OI signal. Protocol frozen in `docs/DR-IV-12Y-PROTOCOL.md` | `tools/dr-iv-12y.py` → `outputs/dr-iv-12y/result.json` | RUNNING (date fix applied 2026-11-16 evening) |

## Day 2 (2026-11-17)

| # | work | tool / output |
|---|---|---|
| 4 | **Buy-side 1-min option execution study** (the owner's +400–2500% target): using `bt-data/one-side-1m` (21 sessions, Oct 13–Nov 12) + 12y daily results, measure: on reaction/blast days, what is the option premium return of the 3m/1m ENTRY window vs the daily-close entry already measured — i.e. does intraday entry timing beat the daily entry (protocol frozen before run) | new `tools/dr-entry-timing.py` |
| 5 | F&O ban list lane: 12-year ban archive check (`data-s3/lake/parquet/ban_list/` 2012–2017 exists) + extend to 2018–2026 from nsearchives if reachable; verdict: "ban-list day → option move" base rates | extend of `dr-continue-12y` idea, new tool |
| 6 | V3 forward-tracker: log 11-17 signal rows (after close), refill 11-16 pendings | `tools/dr-watch-v3.js` |

## Day 3 (2026-11-18)

| # | work |
|---|---|
| 7 | **Investing.com PRO lane** (only if the owner drops cookies into `data/investing-pro/cookies.json`): economic-calendar 2y extract + PRO earnings calendar; JOIN to the 12y reaction study → "macro event day × results day" lift. Without cookies: `ડેટા મળ્યો નથી` (never guessed) |
| 8 | Pre-blast DIRECTION study: the 25% build cell showed +4.9pp blast probability WITHOUT direction — add trend gate (EMA200) + 200-day-position (percentile of close vs 1-year range) and re-measure up-blast vs down-blast |
| 9 | Weekly OI-ARCHIVE backfill of the daily digests: every held `oi-*.jsonl` day → `data/daily-oi-archive` (idempotent, 0 Dhan) |

## Day 4 (2026-11-19)

| # | work |
|---|---|
| 10 | **Synthesis: one master report** — every 12y cell (OI buy, gates, reaction lift, IV gate, execution, base rates) in one table set + Gujarati report + the if-this-then decision tree, saved to `docs/DR-MASTER-2026-11-*.md` (portable, paste-into-ChatGPT form) |
| 11 | V3 tracker: 100+ forward signals logged → verdict on the 45.3% cell (protocol's n≥200 rule, or explicit "insufficient, extend forward") |
| 12 | Queue of next-week work: anything that needs the 19:30 daily event-db job to have run (fresh closes), the NSE .in archive refresh, and the 7-point IV checklist data |

## Standing rules for this queue

- Frozen protocols first; verdict rules fixed BEFORE runs (lift thresholds,
  Wilson CIs, min-n). A cell that fails the frozen rule is reported as
  NO_MEASURABLE_EDGE — no re-shaping the gate to make a preferred number appear.
- Sampled option layers always state seed + cap; FULL layers say FULL.
- Stale/thin quotes: any option-day with ≤0 volume/contracts in the bhavcopy
  is excluded from option-P&L cells and the exclusion is counted (the 2017–19
  "900% winner" artifacts of the first diagnostic run came from these).
- NSE live API = `www.nseindia.in` only; `www.nseindia.com` now 301/403s
  from this machine (probed 2026-11-16).
- No broker orders, no bot changes, no credentials; the password the owner
  pasted once into chat is to be rotated by the owner — the research uses
  browser cookies only if/when provided.
