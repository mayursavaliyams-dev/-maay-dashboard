# Round 3 offline results

**Fresh fetch: NOT RUN / WINDOW BLOCKED.** Twelve requests were prepared; none reached Dhan. Q8 returned-bar counts are unknown, not zero.

## Q7: held-cache strike-only coverage

HDFCBANK, 6 October 2026, CE. Seven offsets from ATM-3 through ATM+3. Join uses returned strike and exact timestamp only, with request symbol/side fixed. No price-based selection.

| Strike | Minutes / 375 | Full 9m / 366 starts | Full 18m / 357 starts |
|---:|---:|---:|---:|
| 670 | 14 | 5 | 0 |
| 680 | 375 | 366 | 357 |
| 690 | 375 | 366 | 357 |
| 700 | 375 | 366 | 357 |
| 710 | 375 | 366 | 357 |
| 720 | 375 | 366 | 357 |
| 730 | 375 | 366 | 357 |
| 740 | 360 | 351 | 342 |

Total: 2694 cache rows; 2624 regular strike-minute pairs; 70 labels at 15:30–15:39 excluded. No duplicate strike-minute pairs or collisions. Files were fetched on 5 November, not today.

A 9-minute elapsed hold requires 10 consecutive minute labels; an 18-minute hold requires 19, including entry and terminal labels. This is a declared timestamp convention, not a claim about provider bar starts/ends. The complete terminal label must remain within the declared regular grid.

- 9m pooled all-grid coverage: 2552/2928 = 87.1585%. Conditional on the entry label already being present: 2552/2561 = 99.6486%.
- 18m pooled all-grid coverage: 2484/2856 = 86.9748%. Conditional on the entry label already being present: 2484/2498 = 99.4396%.

These denominators answer different questions. Neither is a blanket G2 certification. Six strikes have full timestamp coverage, but per-bar exact expiry and option Security ID are absent. The cache explicitly marks rolling monthly nearest expiry, not exact expiry. Hypothetical windows are not executed trades.

## Q9: raw signal counts

10,629 frozen SuperTrend/EMA signals; 10,629 unique signal IDs; 217 unique symbols. Strictly before 14:00 IST: 7894; at/after: 2735; exactly 14:00:00: 0.

Unique option contracts named by the raw signals: undefined, because the raw schema has no expiry, strike or option identifier. Do not report zero.

The separate earlier diagnostic snapshot mapping produces 2150 distinct logical tuples across 10125 signal rows; 504 have no mapping. These are candidates, not raw signal contracts, certified identities or trades. The 2,033 one-side transitions are excluded.

All inputs remained byte-identical during this offline analysis. No bot, account, credential, order or runtime changes. Reproduce with analyze.py; verify independently with verify.js.
