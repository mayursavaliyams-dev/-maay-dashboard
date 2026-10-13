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
