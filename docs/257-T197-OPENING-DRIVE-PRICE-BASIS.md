# 257 — T197: opening-drive B3 price-basis guard (2026-10-13, S1)

Self-contained summary (portable; paste anywhere).

## Problem
S3 measured (2273c36a, reports/s3/corp-actions-price-basis-2026-10-13.md) that Dhan `/charts/intraday` stock
1-minute history is on a MIXED price basis: splits/bonuses that happened LATER are back-adjusted over the whole
history, older ones are left raw. NSE bhavcopy (bt-data/bhav-stocks, bhav-equity) is always raw.

`bt-opening-drive.js` (docs/195 route B) mixes both for B3/B3s (the ATM-option version): the stock path and the
09:45 entry come from Dhan 1-min, while the strike grid, the previous-evening spot and the ATM IV come from raw
bhav-stocks. For a back-adjusted stock the strike "nearest the entry price" is then a strike far from the real
price (deep in/out of the money) and the Black-Scholes value is wrong.

## Measured (0 Dhan calls, local data only, 100 stocks, ~12 months)
Ratio r = 09:15 open (Dhan) / previous-evening bhav spot; outside [0.80, 1.25] = mismatch.

| Stock | B3 signals hit | r | span |
|---|---|---|---|
| LICI | 11 | 0.50 | 2025-10-30 .. 2026-05-29 |
| VEDL | 11 | 0.38 | 2025-11-03 .. 2026-04-21 |
| TRENT | 10 | 0.66 | 2025-11-10 .. 2026-06-04 |
| MCX | 2 | 0.20 | 2025-11-07 .. 2026-01-02 |

34 B3 signals were on the wrong basis; 16 of the 17 old `premiumTooSmall` drops were this bug (the model priced a
far-OTM option). Gated result before → after (base cost, TEST half):

| | n | mean | DSR | verdict |
|---|---|---|---|---|
| B3 before | 584 | 1.67 % | 0.031 | FAIL |
| B3 after | 580 | 1.71 % | 0.035 | FAIL |

Route B verdict unchanged: **FAIL**. B1/B2 (stock, one-session returns) are not affected by the basis.

## Fix
`basisOf(open, eveSpot)` in bt-opening-drive.js; a mismatch drops the B3/B3s trade as `priceBasisMismatch`
(listed in counts.basisMismatch with sym/day/r). Never rebased (a mechanical rebase can mislabel a real gap).
DEVIATION 12 written into the result. `require()` no longer runs the backtest. Test:
test/opening-drive-basis-t197.test.js 10/10.

The canonical bt-data/opening-drive-result.json was NOT overwritten (comparison runs are in tmp/); the next
regular run writes the guarded result.

## Not affected
tools/opening-drive-forward.js: the forward day's 1-min is fetched the same evening (current basis = that day's
raw price) and its strike grid comes first from the live stock-options snapshot. Only a backfill of an old day
after a later split could mismatch — noted, no change.

## Other S1 tools that read Dhan stock 1-min and bhav (not changed in this run)
bt-phase4-data.js already measures r = bhav close / last 1-min close per day (its own detector).
bt-ema-scanner-12m.js uses bhav-equity daily closes + NSE prevClose factors, model options. A full audit of
every mixed reader is left as a follow-up in T197.

## Second reader fixed (20:2x): bt-ema-scanner-12m.js

Same pattern (strike grid + evening spot + IV from raw bhav-stocks, price path from Dhan 1-min, strike nearest the
entry). Same guard (`basisOf(entry, eveSpot)`, band [0.80, 1.25]) → **245** option cards dropped as
`priceBasisMismatch` (all cards, all tf): 98 of them had shown up as `premiumTooSmall` before (111 → 13), the rest
had been priced on a wrong strike. Gated TEST n: 5m 818 → 815, 15m 1,817 → 1,813; means move by ≤ 0.01 pp; **T1 verdict FAIL
unchanged**. Comparison runs tmp/s1-e12-before.json / -after.json (0 Dhan, 4 min each); canonical
bt-data/ema-scanner-12m-result.json NOT overwritten. Test: test/ema-scanner-12m-basis-t197.test.js 7/7.

Still to audit (not changed): bt-btst-12y, bt-premove*, bt-reversal-wf + reversal-engine optionContext (ATM from the
bhav spot — internally consistent, but the trade price source must be checked), daily-candles stock path.
highlow-data.js already refuses a > 10 % 1-min vs bhav disagreement (SPOT_SCALE_MISMATCH).


## Audit of the remaining readers (21:0x, S1 loop, 0 Dhan)

| Reader | Sources | Mixed? | Action |
|---|---|---|---|
| bt-btst-12y.js | bhav-stocks + bhav-equity only | no (one raw basis) | none |
| bt-premove.js, bt-premove-days.js | bhav-equity + bhav-stocks only | no | none |
| bt-premove-intraday.js | recorded live chain snapshots (Upstox / Dhan era) | no Dhan history | none |
| bt-reversal-wf.js + reversal-engine.js labelRow | Dhan stock 1-min entry + raw bhav-stocks strike grid / evening IV | **yes** | **fixed** (below) |
| daily-candles.js stock path | raw bhav-equity first, Dhan daily only where bhav has no day | latent | measured: 3 cached stocks, 71 Dhan-filled days, **0** off-basis; a >= 35 % jump is already listed in suspects; no change |

### reversal-engine.js fix

optionContext now returns the bhav evening spot it was built from (ctx.spot). labelRow refuses the option label when
entry-minute open / ctx.spot is outside [0.80, 1.25] (same band as the two earlier readers): opt null, optWhy
'priceBasisMismatch: …' (a fixed text, so bt-reversal-wf's reason counter stays one key) and basis = the ratio as a
field. The stock label stays (one Dhan series). A context without a spot is a mismatch, never a silent pass. The live
alerts-engine path does not call labelRow (live → null), so live alerts are unchanged.

Measured on the 10-09 result (tmp/s1-rev-basis-2115.js, read only): **168 of 14,091** stock ATM option labels (1.2 %)
were priced on a strike from the other basis — TRENT 49, LICI 44, VEDL 29, KOTAKBANK 28, MCX 10, HDFCAMC 8; 23 of them
in a fold. Their mean R −0.061 vs −0.071 for the rest → the reversal verdict cannot move on them. The canonical
bt-data/reversal-wf-result.json is NOT re-run here: the script has a fixed output path that the live
getReversalStats reads; a re-run is left for an output-path flag (T197 note). Backup:
backups/s1-t197-2110_2026-10-13/reversal-engine.js. Test: test/reversal-basis-t197.test.js 10/10 (failed first on
the unchanged code); reversal-engine 135, ui-reversal-stats 38.


### reversal re-run with the guard (21:0x–21:15, 0 Dhan, 453 s)

bt-reversal-wf.js got --out <file> (a comparison run no longer replaces bt-data/reversal-wf-result.json, which the
live getReversalStats reads; canonical sha1 checked unchanged after the run). Same data window 2025-10-08 → 2026-10-08.
optionNotLabelled 'priceBasisMismatch …' = **375** candidates (all folds, ATM and OTM1 together; 168 of them had an
ATM label before). OOS, ATM leg (n / PF after costs / avgR):

| Family | 10-09 canonical | with the guard |
|---|---|---|
| SPEC | 413 / 0.576 / −0.115 | 413 / 0.576 / −0.115 |
| AVAIL | 2,203 / 0.698 / −0.085 | 2,202 / 0.693 / −0.088 |
| CONFIRMED | 6,449 / 0.754 / −0.073 | 6,454 / 0.751 / −0.074 |
| TRAINSEL | 102 / 0.510 / −0.155 | 71 / 0.536 / −0.147 |

**Every family still FAILS the PF ≥ 1.3 gate; the verdict text is identical.** Caveat (Unknown attribution): the 10-09
file was made by the 10-09 code; other commits since then may also move CONFIRMED (+5) and the train-selected
TRAINSEL set (102 → 71), so not every difference above is the guard. Output tmp/s1-rev-after-2110.json (+ trades,
log) — untracked comparison files, canonical not replaced.
