# OI-Signal GATE Backtest — Frozen Protocol (2026-11-16)

Companion to `DR-OI-BACKTEST-12Y-PROTOCOL.md` (the un-gated run showed ≈ zero
lift: 5% CALL 42.1% vs base 41.2%). This run tests the hypothesis that a
gate raises the CALL lane: OI build + trending market + a fresh NSE filing.

Tool: `tools/dr-oi-gate-12y.py` (Python + DuckDB, read-only, 0 Dhan/network).
Output: `outputs/dr-oi-gate-12y/result.json`.

## 1. Variants (frozen, all share the same 5%/10% OI signals and outcomes)

- **V0 OI-only** — the already-measured baseline cell (re-measured here for
  apples-to-apples within one run).
- **V1 OI + trend** — CALL additionally requires underlying close[D] > 200-day
  EMA; PUT requires close[D] < 200-day EMA. EMA200 computed on NSE official
  EOD closes (events.db, OFFICIAL_EOD), alpha = 2/201, standard EMA. Days with
  an unavailable EMA (< 200 closes before D) are counted and excluded as
  NO_EMA, never imputed (affects ~Jan–Sep 2015 only).
- **V2 OI + event** — additionally requires a PRIMARY_VERIFIED event (NSE
  filing / regulator / company-IR source rows in `data/events/events.db`,
  event_date = published_at, else first_public_at) on the symbol within
  [D−3 trading days, D]. Event count per symbol-day is a count, not a text
  match. Media-only (SECONDARY_ONLY) events do NOT count.
- **V3 OI + trend + event** — all three.

## 2. Frozen rules carried over

- OI signal day D: ce_chg ≥ +X AND pe_chg ≤ −X (CALL); mirror (PUT).
  OI = sum over ALL listed expiries that day (labeled rule of the parent
  protocol). X ∈ {5, 10} only — 25% cells are too small post-gate (labeled,
  not run).
- Outcome: fwd5 = close[D+5 REGULAR days]/close[D] − 1 (NSE official EOD).
  HIT CALL > +1%; HIT PUT < −1%; |fwd| ≤ 1% = AMBIG; missing = NO_FWD.
- Window: main 2015-01-01..2026-10-08. Per-year cells printed (2017 partial
  Dec, 2019 partial Jan–Aug, 2026 partial →10-08: n shown, not adjusted).
- Exclusions are counted and printed, never imputed.

## 3. Pre-decided verdict rule (frozen)

A gate "works" only if: variant hit% > V0 hit% by ≥ 3pp AND the Wilson-95
interval of the variant does NOT overlap V0's point estimate AND n_variant ≥ 200.
Otherwise verdict = NO_MEASURABLE_EDGE. No post-hoc threshold shopping.

## 4. Integrity

- Events with occurred_at NULL use published_at/first_public_at (the DB
  stores dates on the source items, not the event row — recorded, not silent).
- A filing that publishes D+1 does not gate day D (no look-ahead).
- Survivorship as in the parent protocol (only that day's F&O members).
