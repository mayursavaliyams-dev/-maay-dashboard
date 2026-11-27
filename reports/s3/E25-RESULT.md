# E25 RESULT — 2940 alerts "buy window N min" (2026-11-27 07:3x IST, PREREG reports/s3/E25-PREREG.md)
Window: alert days with tick folder 2026-11-05 .. 2026-11-24 (14 days scanned; 7 CLEAN days without truncated tick files used for
the table; truncated days reported apart). Offline, 0 Dhan. INFO_ONLY — measured facts about past alerts, not an order or forecast.
Files: backtest-s3/e25-{map,scan,random,report}.js; data-s3/e25/{coverage,ckpt,random-ckpt}.json; outputs/alert-buy-window/buy-window.json.

| rule | alerts | clean n | fallMin median | never fell % | hit +50 % | buy window N | CONTROL n / fall med / never % / hit50 % / N |
|---|---|---|---|---|---|---|---|
| milestone 1.5X | 1333 | 211 | 0.4 | 14.7 | 39.8 | 0 | 186 / 1.3 / 21.5 / 33.3 / 0 |
| milestone 2X | 715 | 167 | 0.8 | 24.6 | 31.1 | 0 | 145 / 1.1 / 20.0 / 41.4 / 0 |
| milestone 3X | 308 | 69 | 0.3 | 21.7 | 21.7 | 0 | 57 / 0.8 / 14.0 / 47.4 / 0 |
| milestone 5X | 93 | 33 | 2.4 | 21.2 | 27.3 | 1 | 31 / 5.6 / 16.1 / 35.5 / 1 |
| milestone 10X | 53 | 28 | 7.3 | 21.4 | 7.1 | null (n<30) | 28 / 5.2 / 17.9 / 17.9 / null |
| milestone 25X | 13 | 11 | 45.2 | 18.2 | 36.4 | null (n<30) | 11 / 1.5 / 0.0 / 18.2 / null |
| cand2x | 163 | 0 | - | - | - | null | all measured alerts on truncated days |
| cand5x | 131 | 0 | - | - | - | null | all measured alerts on truncated days |

Random control: same contract, same day, entry at a random whole minute 09:20–15:00 IST (seed 2501 XOR yyyymmdd), P0 = last tick
at/before that minute, same metrics.

VERDICT (plain): NO BUY WINDOW. For every rule with n >= 30 the premium falls back below the alert price within ~0–2 minutes (N = 0,
5X N = 1), and a random minute behaves the same (control N = 0/1). Alert time is NOT better than a random moment on "+50 % reached"
(alert 22–40 % vs control 33–47 %; for 2X/3X the alert is lower). No rule earns a "safe to buy for N minutes" label.
Caveats: 7 clean days only (~3 weeks window, many strikes never streamed: coverage 163/431 cand2x .. 93/1174 5X mappable);
ticks are last-trade prices (no bid/ask, no cost, no lot); survivorship of the subscribed set; no test split (too short). DEVIATION:
none from PREREG except the step-2 subscription-plan id map (amended before any metric, logged in PREREG).
Live change: NONE (S3 never changes live; S1/S2 may show buy-window.json as INFO_ONLY "no window measured").
