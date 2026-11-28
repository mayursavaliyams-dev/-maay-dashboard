# STRATEGY-S3-E15 — EARLY 9:15 RELAXED (3 variants, PRE-REGISTRATION, FROZEN)

Frozen 2026-11-24 ~14:10 IST by S3 (unattended run) BEFORE any run or outcome read. Order: Claude chat ORDER-20261124-1405 (S3 item 2, owner-approved).
S3 = backtest only: no server code, no live change, no orders, no AI call. Rule code is imported READ-ONLY (early915/rules.js); a variant overrides ONE
threshold in a private copy of the evaluation inputs (never edits early915/). A NEW study: E14 stays closed (NO EDGE) and is not re-run.

## 1. Question
Does loosening the EARLY 9:15 candidate filter (E14 T1 produced few candidates: UP 45 / DOWN 51 over 6 months) give a tradable set after costs?

## 2. Variants (max 3, everything else = E14 T1 unchanged)
| ID | Change | Definition |
|---|---|---|
| E15-V1 | A1 tolerance | A1 passes when open is within 0.10 % of the day low so far: (open - low) / open <= 0.001 (DOWN: (high - open) / open <= 0.001); rest unchanged |
| E15-V2 | A4 cap | A4 upper cap 4.0 % (UP 0.5 <= %chg <= 4.0, DOWN -4.0 <= %chg <= -0.5); rest unchanged |
| E15-V3 | V1 + V2 | both changes together |
No further variant, threshold or loosening after the verdict; any later look is a NEW study and adds to the ledger (3 trials registered now, N for DSR = ledger total at run time).

## 3. Split (frozen)
BUILD = 2025-11-24 .. 2026-05-22 (variant mechanics, counts, sanity only; nothing is chosen from it).
DECIDE = 2026-05-25 .. 2026-11-23 (OOS). The gate verdict uses ONLY the DECIDE window. The BUILD window is shown for reference, never gates.

## 4. Trade, costs, random, gate = E14 (STRATEGY-S3-E14.md §4, §6, §8) unchanged
Next-bar entry (09:31 open), stop 0.5 x ATR14, exit 15:15 open, cost 0.06 %. Random control 1,000 seeded draws (same trades per day, random stock/side), p95 of PF.
GATE: PF >= 1.3 AND n >= 100 AND PF > random p95 AND >= 70 % of calendar months positive (DECIDE window). n < 30 -> "—". Verdict per variant.
Best possible verdict on a 6-month window: PROMISING, never EDGE.

## 5. C1 (futures buildup)
Applied only on days where the picked futures contract has 09:15/09:20/09:25 5-min bars with OI in the cache; those days are marked "C1 testable".
Days without = C1 UNTESTABLE (excluded from C1 arms, counted); each variant is reported twice: with C1 (testable days) and without C1 (all days). The with-C1 line is the gate line only if n >= 100, else the without-C1 line is reported with the label "C1 dropped".

## 6. Execution order
Runs AFTER tonight's night-e12x-e13.sh finishes (its Dhan budget is not shared; E15 reuses data-s3/e14/m1 and makes 0 Dhan calls). Not in parallel.
Same known limits as E14: survivorship (current F&O list), C2 untested, ban days from lake files, E14 T7 ban-stock note stays as a known limit (not re-run). Output reports/s3/E15-result.{md,json}.


## NEWS BEFORE/AFTER RULE (ORDER-20261124-1725, added 24-11 17:40, before any run of this study)
A news item counts as BEFORE only if receivedAt <= alert time. Items from the first-poll backlog (receivedAt = 2026-11-24 but published earlier) are NOT usable as BEFORE for past days; such days are news-UNKNOWN and excluded from the BEFORE/AFTER split.
