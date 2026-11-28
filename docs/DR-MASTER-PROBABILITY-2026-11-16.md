# DR MASTER — Probability-Rated Research + Plan + Work + Analysis (2026-11-16)

Portable English reference (paste into ChatGPT). This is the capstone of the
research-only deep-research chat: measured probabilities (not estimates),
NSE official base data, and the forward work plan. All evidence dated.
Scope: NSE F&O stocks + their CALL/PUT options only. Not trade advice.

## 1. What was measured (work done this session)

| Work | Tool / file | Output |
|---|---|---|
| Batch-1 10-stock report (OI, results, flow) | `tools/dr-10-stock-report.js` | `data/dr-full-report.txt` (2026-10-23 run) |
| Batch-2 10-stock pick (rank 11–20 by \|x\|, 6-mo results events) | `bt-data/results-move-history.json` | `data/dr-top10-batch2.json` |
| Batch-2 OI snapshot (oi-2026-11-16) | `tools/dr-10-stock-report.js` | `data/dr-full-report-b2.txt`, `data/dr-oi-snapshot-b2.json` |
| Per-stock move REASONS (NSE filings PRIM + media SECO, impact scores) | `tools/dr-events-reasons.js` (events.db) | `docs/MOVE-REASONS-10STOCK-2026-11-16-BATCH2.md` |
| OI-signal hit-rates vs forward 5-trading-day underlying move, 3 thresholds | `tools/dr-success-rate3.js` | `data/dr-success-rate-{5,25,50}pct.txt` |
| NSE base rates + Wilson 95% CIs | `tools/dr-base-rate.js` | this doc §3 |

Data provenance: OI = `data/ema-scanner/iv-history/oi-2026-10-09..11-16.jsonl`
(Dhan feed, day intraday first-vs-last tick); prices = NSE official EOD
bhavcopy in `data/events/events.db` (`quality='OFFICIAL_EOD'`, 377 symbols,
2014-09-01..2026-11-13); events = same DB (1,416 events, PRIM/SECO labels).

## 2. Measured signal hit-rates (underlying stock, forward 5 trading days)

Rules (frozen before measuring): CALL signal = same-day CE OI +X% AND PE OI −X%;
PUT = mirror. HIT = forward 5-day close > +1% (CALL) or < −1% (PUT).
±1% inside = AMBIG. Missing forward price = EXCLUDED (never imputed).

| OI threshold | CALL h/n → hit% (CI95) | PUT h/n → hit% (CI95) | overall hit% (CI95) |
|---|---|---|---|
| 5%  | 7/11 → **64%** [35–85] | 3/18 → 17% [6–39]  | 10/29 → 34% [20–53] |
| 25% | 1/3 → 33% [6–79]      | 2/5 → 40% [12–77] | 3/8 → 38% [14–69]  |
| 50% | 1/2 → 50% [9–91]      | 0/1 → n/a           | 1/2 → 50% [9–91]   |

## 3. NSE base rates (unconditional, the "coin-flip" reference)

All 377 symbols in the event DB, official EOD closes:

| Window (base dates) | pairs | P(5d > +1%) | P(5d < −1%) | P(±1% band) | mean 5d | sd |
|---|---|---|---|---|---|---|
| 2026-08-03..2026-10-30 (~3 mo) | 13,049 | **30.8%** | **46.6%** | 22.6% | −0.46% | 4.21% |
| 2025-11-01..2026-10-30 (~12 mo) | 51,203 | **36.5%** | **41.2%** | 22.3% | −0.05% | 4.85% |

### Probability-rate comparison (the answer to "કઈ વાંચા નું success rate છે")

Correct comparison is **direction-specific lift vs base rate**, not the mixed
34%:

| Signal (5% OI threshold) | Measured | Base rate for that direction | Lift | Verdict |
|---|---|---|---|---|
| CALL hit (+>1% in 5d) | 64% | P(>+1%) = 30.8% (3mo) / 36.5% (12mo) | **+27.5pp / +27.5pp ≈ 1.7–2.1×** | beats base rate; CI [35–85] still wide |
| PUT hit (−<−1% in 5d) | 17% | P(<−1%) = 46.6% (3mo) / 41.2% (12mo) | **−29.6pp ≈ 0.4×** | WORSE than just guessing down |

Interpretation:
1. Same-day CE build-up (5% threshold) historically predicted a >+1% 5-day
   up-move in ~64% of 11 cases vs ~31–37% unconditional base — a real
   directional lift, but CI95 [35–85] means the sample is far too small to
   trust the exact number.
2. Same-day PE build-up did NOT predict down-moves (17% vs 41–47% base).
   Light PE OI rises are dominated by hedging/unwinding, not direction.
   **The PUT lane of this simple signal is currently useless.**
3. Raising the OI threshold (25/50%) shrank samples to n≤5 — no threshold
   shows a monotone edge; the 5% rule is the only cell with any n.
4. No option P&L was measured anywhere in this session (no local premium
   history): probabilities are on the UNDERLYING stock move.

## 4. Analysis — per-stock probability view (batch 2, 2026-11-16)

Probability labels use measured base rates, not opinion. A stock-day with a
fresh positive catalyst is compared to P(>+1%)=30.8%; a stale-catalyst day
is compared to base rate and treated as 50/50 (no edge).

| Stock | Side | Why that probability (evidence, date) | Edge vs base? |
|---|---|---|---|
| APLAPOLLO | PUT | PE OI +66% (11-16) + downgrade (11-12). BUT PUT signal measured 17% hit vs 46.6% base → **probability says WAIT, not PUT** | NONE (measured anti-edge) |
| SRF | CALL | CE OI +48% (11-16) + revenue +34.7% (11-13). CALL lane has 64% measured hit vs 30.8% base → best batch-2 CALL candidate | YES, if OI build persists |
| PIIND | WAIT | H1 results due ~11-19; pre-event days are low-information. CE OI +43% may be dip-buying after −15% day (11-05) | UNKNOWN (event day) |
| HYUNDAI | WAIT | $15.5B catalyst (10-13) already expressed; OI unwinding both sides | NONE (stale) |
| DIVISLAB | WAIT | +64% PAT beat (11-13) already moved; OI unwinding | NONE (stale) |
| PFC | WAIT | 11-17 dividend record date; ex-div days are mechanical | NONE (date-driven) |
| KPITTECH | WAIT | governance cluster (10-28) + client losses (11-03); no OI build | NONE (unresolved) |
| CONCOR | WAIT | record TEUs (11-10) but no OI build | NONE |
| ASTRAL | WAIT | 52-wk low + 10% lower circuit (11-06); PUT lane unproven (see APLAPOLLO) | NONE |
| CAMS | WAIT | meetings 11-16..27; low coverage | NONE |

**Net: only SRF carries a measured-direction edge in this batch; APLAPOLLO's
PUT read is explicitly contradicted by the measured PUT-lane base rate.**

## 5. Plan (next work, in order)

1. **Extend the OI sample** (blocking item): OI files exist only
   2026-10-09..11-16. The 5-year backfill job
   (`tools/stock-paper-backfill.js`) covers underlying + option 1m; add a
   companion daily OI archive (chain OI snapshot per day) so the CALL/PUT
   hit-rate can be re-measured at n>200. Until then every % in §2 stays a
   small-sample directional indicator.
2. **Option P&L layer**: once the backfill lands premium history, recompute
   hit-rates on option returns (entry at next open, +8%/−4% stops as in the
   flow docs) — the owner's original question is about option success, not
   stock-only.
3. **Event-gated variant**: combine OI signal with event-DB catalysts
   (PRIM filings only) and re-measure; hypothesis: gate raises CALL-lane
   hit rate and removes the PUT-lane noise.
4. **Forward test, daily**: `tools/dr-success-rate3.js` already supports
   new OI days; run after 11-17/11-18 closes and log. Do NOT backtest-trade.
5. **Data gaps to fill (ડેટા મળ્યો નથી items)**: IV series (7-point IV
   checklist), pre-release order-book depth, F&O ban/MWPL status for
   batch-2 names, PFC ex-date mechanics.

## 6. Open questions

1. Does the 64% CALL-lane lift survive a >200-sample re-measure, or is it
   3-of-11 luck? (CI includes 35%.)
2. Is same-day OI first-vs-last-tick the right OI definition? (vs
   day-over-day exchange OI) — measure both when chain OI archive exists.
3. Do PRIM-filing events + OI build coincide (event-gated variant §5.3)?
4. Which expiry's OI is being read in the local files — need per-contract
   breakdown before sizing any option decision.

## 7. Files index

- `tools/dr-10-stock-report.js` · `tools/dr-events-reasons.js` ·
  `tools/dr-success-rate3.js` · `tools/dr-base-rate.js` (all read-only,
  no bot/restart/network dependency except opus-research web searches)
- `data/dr-top10-batch2.json` · `data/dr-oi-snapshot-b2.json` ·
  `data/dr-full-report-b2.txt` · `data/dr-success-rate-{5,25,50}pct.txt`
- `docs/MOVE-REASONS-10STOCK-2026-11-16-BATCH2.md` (reason report + §success)
- `docs/DEEP-RESEARCH-10STOCK-2026-11-16-BATCH2.md` (batch-2 OI+news)
- `docs/DEEP-RESEARCH-10STOCK-2026-10-23.md` (batch-1, incl. KAYNES SEBI)
