# ORB + High/Low + EMA (3-min) — verdict record

| Field | Value |
|---|---|
| Study | STRATEGY-S3 v1 (ORB 3/15/30 × breakout-close / retest, EMA 9/15/21/50/200, High/Low map) |
| Owner verdict | **NO EDGE on index 2017–2026** (owner, 2026-10-13 ~17:2x IST) |
| Evidence | `reports/s3/orb-ema-2026-10-13-interim-index.md` (commit 64443228): 0 of 6 variants PROMISING; best ORB3-A PF 0.97 after 1-pt slippage (n 8,170); walk-forward out-of-sample PF 0.98 (n 6,154), 2 of 7 test years profitable |
| Window | NIFTY 2017-04-03 → 2026-10-12; BANKNIFTY / FINNIFTY / SENSEX 2021-08 →; MIDCPNIFTY 2022-01 → (Dhan 1-min depth) |
| Rule | **No re-tuning on the same data.** Any changed rule = a new study id on data not yet seen. |
| Remaining | ONE run with the same frozen v1 rules when the data arrives: stocks (110) underlying + index option version (2020+). Then the study is CLOSED. |
