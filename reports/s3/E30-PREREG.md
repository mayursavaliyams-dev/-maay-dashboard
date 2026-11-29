# E30 PRE-REGISTRATION — does a stock move / build OI / raise IV in the 5 days BEFORE critical news? (research only)

Frozen 2026-11-30 before any E30 outcome is read. Owner (chat 2026-11-30): "news na 5 divas pehla movement aavi jati hoy che, OI buildup thatu hoy, IV vadhtu hoy — backtest karo; only research, improvement pachhi sathe nakki karishu". S3 backtest only, no live change.

## Events and window
Events = the move8 overnight critical NSE filings (reports/s3/move8, controls_events.csv): 8,935 events, 2021-11-29 .. 2026-11-23, critical categories (no results/routine), T = first session after the filing. Pre-window = sessions T-5 .. T-1 (the filing time is after the T-1 close, so the pre-window never contains the news itself).
Baseline = the same stock's own days with NO critical filing and NO results filing within ±10 sessions ("quiet days"), same calendar span.

## Daily features per stock-day (public files only, 0 Dhan)
From NSE cash bhav (bt-data/bhav-equity): close-to-close return, volume, delivery %. From NSE F&O bhav: futures OI summed over expiries (OI chg %), and ATM IV = mean of Black-Scholes implied vols of the ATM CE and PE (strike nearest the cash close, nearest expiry with ≥ 2 sessions left, r = 6.5 %, q = 0).
Each feature is turned into a z-score against that stock's previous 60 sessions (median/MAD), so stocks are comparable.
Window statistics (T-5..T-1): CUMRET = |sum of returns| (z of 5-day abs return), RVOL = mean z of volume, OI = z of 5-day futures OI change %, IV = z of 5-day ATM IV change, DELIV = mean z of delivery %.

## Questions (pre-registered)
Q1 FOOTPRINT: is the pre-news window abnormal vs quiet 5-day windows of the same stocks? For each statistic: median and share with z ≥ 2 (events vs quiet windows), difference tested by a permutation of event labels within stock (1,000 shuffles, seed 3001). "Footprint present" = event median above the quiet-window p95 of the permutation distribution.
Q2 PREDICTS SIZE: among events, does a high pre-window score (any of OI z ≥ 2, IV z ≥ 2, RVOL z ≥ 2) raise the share of |T-day move| ≥ 4 % and ≥ 8 % vs events without it? (risk ratio with 95 % bootstrap interval).
Q3 PREDICTS SIDE: is the T-1 5-day price drift sign (and OI-buildup class: long/short buildup) the same as the T-day move sign more often than 50 %? (binomial test, events with |T move| ≥ 4 %.)
Splits reported (descriptive): category, year, large vs small F&O stocks.
Trials: 3 (Q1–Q3). No thresholds changed after results. Research only — any trading rule from this is a separate future pre-registration.
