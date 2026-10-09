# 204 — OI–price mismatch: nine types, z-scored strength, a forward scorecard

Status: built 2026-10-09 · module `oi-mismatch.js` · wired as alerts-engine rule #7 (P2, PARTIAL,
ON by default at strength ≥ 7) · tests `test/oi-mismatch.test.js` (55 checks) and
`test/alerts-engine.test.js` (90 checks) · paper/alert only, no order code, no broker call.

## 0. Read this first — what these alerts are and are not

The owner's alert list asks for "OI–price mismatch strength ≥ 7 (types 1–9)". The nine types were
not defined anywhere in the repository (checked: `grep mismatch` found only data-reconciliation
checks). They are defined here, as the classic option/futures OI-versus-price divergences an Indian
F&O trader reads from a chain.

**They are DESCRIPTIVE, not predictive.** The repository has already measured the nearest thing —
the OI panel's build-up score (long build-up / short covering / …) — against the next session:

| Evidence | Grade |
|---|---|
| OI panel scorecard, 20 sessions, n = 2,281 directional calls: hit 48.6 % vs 51.6 % for simply following the market → **−2.95 pts** (`data/oi-panel/scorecard.json`, read 2026-10-09; repo memory recorded −2.71 pts on an earlier build) | Measured |
| Any of the nine types below predicting the next 15 / 30 / 60 minutes | **Unknown** — that is what the forward scorecard (§6) measures |

So every alert says "DESCRIPTIVE", carries no CALL/PUT side, and is tagged **[unmeasured]** until its
type has at least 30 known 60-minute outcomes. Nothing in this document is a trading rule.

## 1. Inputs (all already recorded by the bot)

| Source | What | Cadence (measured) | Used for |
|---|---|---|---|
| `chain` | NIFTY, BANKNIFTY, SENSEX option chains as alerts-engine polls them each minute (`/api/{nifty,banknifty}/options/analytics`, `/api/options/analytics`): spot + CE/PE OI per polled strike | 1 min (engine tick) | index, all nine types |
| `sweep` | `data/stock-options/<day>.jsonl` — the 210-stock chain sweep (compact lines, `strikeCols`) | **per symbol: 14.0 min on 2026-09-24; 40.9–42.2 min median on 2026-10-01, 10-06, 10-08** (p95 42–43.5, max 85.9) | stocks, types 1, 2, 6, 7, 8, 9 (and 3, 4, 5 when NSE OI is missing) |
| `oiu` | NSE "OI spurts – underlyings" via `nse-sources.oiUnderlyings()` (already fetched by alerts-engine every 3 min): `underlyingValue`, `latestOI` = **futures + options combined** | ~3 min | stocks, types 3, 4, 5 |

Not available, stated rather than substituted: **index futures OI** (no live source in the bot —
index types 3-5 use the total option OI of the polled strikes) and a **futures-only** stock OI.

## 2. The window and point-in-time rules

- **Decision time t.** "now" = the newest snapshot of the symbol with `at ≤ t`. "then" = the newest
  snapshot with `at ≤ now.at − (15 − 2) min` (a 2-min slack lets a 14-min sweep count as 15).
- **Gap limits** (no alert beyond them, reason counted): chain ≤ 20 min, oiu ≤ 20 min, sweep ≤ 50 min.
- **Freshness**: "now" older than 3 min (chain), 7 min (oiu), 10 min (sweep) at t → stale, no alert.
- **A stock's window is its previous sweep, not 15 minutes** — ~42 min today. The real window
  (`Window 42 min 10:38→11:21 (stock chain sweep)`) is printed on every alert. To compare windows,
  continuous changes are scaled to a 15-minute equivalent by √(15 / gap) before their z-score
  (random-walk scaling — an **assumption**, Opinion grade; OI may grow closer to linearly in time).
- **Each snapshot is judged once.** A future snapshot (`at > t`) is never read. Baseline samples are
  stamped with the time of their newer snapshot, and a z-score uses only samples stamped strictly
  before "now".

## 3. The changes measured between "then" and "now" (like with like)

Only strikes present in both snapshots are used.

| Metric | Formula |
|---|---|
| dP | (spot_now − spot_then) / spot_then × 100 |
| dCEz | % change of Σ CE OI over the 3 nearest strikes **at/above** spot_now (≥ 2 strikes needed) |
| dPEz | % change of Σ PE OI over the 3 nearest strikes **at/below** spot_now (≥ 2 strikes needed) |
| dOI | % change of Σ (CE + PE) OI over common strikes (≥ 3); for `oiu`: % change of NSE `latestOI` |
| dPCR | Σ PE OI / Σ CE OI (now) − same (then), over common strikes |
| dMP | (max pain now − max pain then) / strike step (max pain = argmin of the value writers owe) |
| dCEW | (CALL wall now − then) / step; CALL wall = strike with the most CE OI at/above that snapshot's spot |
| dPEW | (PUT wall now − then) / step; PUT wall = strike with the most PE OI at/below that snapshot's spot |

## 4. The nine types

A leg passes when the raw change has the stated sign **and** direction × z ≥ `zMin` (default 1).
For wall/max-pain legs the shift must also be ≥ 1 strike. "Reading" is the classic interpretation;
"expect" is the price direction that reading implies, used only by the scorecard.

| # | Name | Legs (all must pass) | Classic reading | Expect |
|---|---|---|---|---|
| 1 | CALL writing into a rally | dP ↑, dCEz ↑ | call writers add above a rising price — resistance | fade (↓) |
| 2 | PUT writing into a fall | dP ↓, dPEz ↑ | put writers add below a falling price — support | fade (↑) |
| 3 | Short covering | dP ↑, dOI ↓ | rise is positions closing, not new buying — weak rally | fade (↓) |
| 4 | Long unwinding | dP ↓, dOI ↓ | fall is longs closing, not new selling — weak fall | fade (↑) |
| 5 | Silent OI build-up | dOI ↑ and \|z(dP)\| < 0.5 | positions built while the price is flat | none (move size) |
| 6 | Support leaving | dP ↑, dPEz ↓ | put writers below close as price rises | fade (↓) |
| 7 | Resistance leaving | dP ↓, dCEz ↓ | call writers above close as price falls | fade (↑) |
| 8 | PCR against price | (dP ↑, dPCR ↓) or (dP ↓, dPCR ↑) | writers do not follow the move | fade |
| 9 | Max pain / wall against price | (dP ↑ and dMP ↓ or dCEW ↓) or (dP ↓ and dMP ↑ or dPEW ↑) | the OI centre moves against the price | fade |

One snapshot pair can match several types (e.g. a rally with call OI added above spot is usually
also a PCR fall: T1 + T8). Each type alerts separately; dedupe is per symbol + type.
**One source per type per stock:** when NSE OI is fresh for the stock, types 3-5 come only from
`oiu` and the sweep answers only 1, 2, 6, 7, 8, 9.

## 5. Strength 1-10 (z-scores against the symbol's own history)

- For each (source, symbol, metric) a baseline of past 15-min-equivalent changes is kept (≤ 300
  samples, spaced ≥ 13 min apart so overlapping minute windows are not counted many times).
- z = (x − mean) / max(σ, floor). Floors only stop a near-constant history from producing z = 10⁶:
  dP 0.02 %, dCEz/dPEz 0.2 %, dOI 0.1 %, dPCR 0.003, walls/max pain 0.5 strike.
- **strength = clamp(round(2.5 × geometric mean of the legs' z), 1, 10)**, each z capped at 4 first
  (one extreme leg cannot carry a weak one: z 25 and 1.2 → 5). Type 5 uses its OI leg alone.
  So strength 7 ⇔ geometric-mean z ≈ 2.6; 10 needs every leg at ≥ 4 σ. The 2.5 scale is a chosen
  mapping (Opinion); the z-scores are measured.
- **No baseline, no strength:** fewer than `minHist` (20) samples for a needed metric → no alert,
  reason `baseline n=… < 20`. Stocks are seeded from the previous 10 sessions' sweep archives
  (a child process at 08:30 → `data/alerts-engine/mismatch-baseline-seed.json`; 2026-10-09 seed:
  10 sessions, 148,614 samples, 1,680 keys = 210 stocks × 8 metrics). Index and NSE-OI baselines
  have no archive and **build live** (`mismatch-baseline.json`, written every 15 min): an index needs
  ~20 × 15 min ≈ one session before its first strength.

## 6. The forward scorecard

Every detection at strength ≥ `minStrength` (after the 15-min per symbol + type dedupe) is written to
`data/alerts-engine/mismatch-outcomes-<day>.jsonl`:

- `{"kind":"alert", id, at, sym, src, type, strength, price, expect, sigmaP15, gapMin, legs}`
- one `{"kind":"outcome", id, h, …}` per horizon `15`, `30`, `60`, `close`: the first price seen in
  [alert + h, + 10 min] (close: the last price in 15:20-15:30), from the chain spot (index), NSE
  `underlyingValue`, the blast-watch stock spot or the sweep spot. None seen → `known:false` with why
  (e.g. bot down). A restart restores pending outcomes and the dedupe from the file.
- **hit**: directional types — sign(price_h − price_alert) = expect (a flat price is a miss);
  type 5 — |move| ≥ the symbol's own 1 σ for that horizon (σ15 × √(h/15)).
- `GET /api/alerts-engine/status` → `mismatch.scorecard`: per type and horizon n, hits, hit %,
  average move in the reading's direction. **Hit % is shown only from n ≥ 30**; a type is
  "unmeasured" until its 60-min horizon has n ≥ 30. The scorecard measures detections, not deliveries
  (a detection held by quiet mode or the flood cap is still scored).
- A fair comparison for a fade hit-rate is ~50 % minus drift; read it against the OI panel's −2.95
  pts before believing any type.

## 7. Replay of recorded stock sweeps (volume only — not an edge)

`node oi-mismatch.js --replay <day>`: seed from the 10 sessions before the day, then the day's sweeps
in time order, defaults. Strength ≥ 7 detections across 210 stocks:

| Day | Sweep lines | Strength ≥ 7 | By type |
|---|---|---|---|
| 2026-10-08 | 1,889 | 30 | T1 2, T2 14, T5 10, T7 1, T8 2, T9 1 |
| 2026-10-06 | 1,872 | 27 | T1 8, T3 3, T5 9, T8 2, T9 5 |
| 2026-10-01 | 1,800 | 123 | T1 17, T2 29, T5 31, T6 1, T7 1, T8 30, T9 14 |
| 2026-09-24 (5-session seed, 14-min sweeps) | 5,625 | 104 | all nine types |

(10-08's largest were the ADANI group falls with heavy put writing — T2.) The live engine also caps
any rule at 5 alerts per tick (`maxPerTickPerRule`). Index detections were not replayed: no chain OI
history is archived.

## 8. Settings (config/alerts.json → rules.oiPriceMismatch)

`on` (default true) · `minStrength` 7 (1-10) · `lookbackMin` 15 (5-60) · `zMin` 1 (0.5-5) ·
`minHist` 20 (10-300; fewer than 10 samples is not a measurement and is refused).

## 9. Tests

`node test/oi-mismatch.test.js` (55): each of the nine types on its own fixture; nothing changed →
nothing; point in time (a future snapshot and future baseline samples change nothing); missing data
(no / short baseline, gap too old, stale, chain without OI, failed sweep) → no alert with a counted
reason; strength scaling (z 1/2/2.6/4 → 3/5/7/10, the z cap, monotone in the move, weaker for a
noisier symbol); the sweep archive read incrementally with the 42-min window and √ scaling; NSE OI
answering types 3-5 and the one-source rule; outcomes 15/30/60/close, unknown when unseen, restart
restore; scorecard n ≥ 30 gate; baseline persistence; the seed reading only earlier sessions;
engine wiring (off = ingest only, on = P2 at ≥ 7 tagged unmeasured, once per snapshot, 15-min dedupe,
status + inputs). `node test/alerts-engine.test.js` (90): rule 7 on by default, settings bounds, P2
+ dedupe per symbol + type, fires on an index fixture, logged to the outcome file, 24 of 24 wired
types fire.

## 10. Known limits

- Stock windows are ~42 min, not 15, while the sweep runs at today's pace (Measured).
- The √(15/gap) scaling and the 2.5 strength scale are choices (Opinion), stated, not fitted.
- Index baseline starts empty after this ships; strengths appear after ~1 session (Measured design).
- NSE OI (`oiu`) mixes futures and options OI and is stamped at the engine's fetch time, not NSE's.
- Zones and walls use only the strikes the chain carries (index: the polled window; stock: the
  sweep's strikes).
- No outcome is known yet; every type is unmeasured on day one (Unknown).
