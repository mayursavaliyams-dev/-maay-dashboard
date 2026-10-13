# STRATEGY-S3-E v1 — E1 earnings straddles, E2 expiry-day 5X, E3 filing lead (data plan)

**Status: FROZEN v1 (2026-10-13 23:45 IST), written BEFORE any E1/E2 outcome was computed.** Owner order 2026-10-13
~23:2x: at most 3 studies, pre-registered, a global trials counter across all S3 studies, deflated significance.
Only data availability was checked before writing this file (event counts, date ranges, column names), never an outcome.
The SHA-1 of this file goes into every result. A change = v2 + a new run. Paper research only, 0 Dhan calls.

Global trials ledger: `reports/s3/TRIALS.md` (+ `data-s3/trials.json`). Every decision row of every S3 study adds 1.
Deflated significance = deflated Sharpe ratio (Bailey & López de Prado) of the study's per-event returns with
N = the GLOBAL trial count at the time of the run (not only the study's own trials).

## E1 — earnings: implied vs realized move (stock options)

| Item | Definition |
|---|---|
| Events | `bt-data/results-move-history.json` events (board meetings with results, `s` stock, `m` meeting date, `r` reaction session = first session strictly after `m`), reaction session 2020-01-01 → 2026-10-12, where the stock had listed options on the entry session. |
| Why a 2-day window | the archive has no results-filing time. Results can land during the meeting-day session. To buy strictly BEFORE any announcement, the entry is the close of S0 = the last session BEFORE the meeting date; the exit is the close of the reaction session r. |
| Prices | `bt-data/bhav-equity` (stock O/H/L/C, raw), `bt-data/bhav-stocks` (option closes, strikes, `under`, lot; raw — same basis as the stock bhav). |
| Straddle | expiry = the first listed expiry ≥ r; strike = the listed strike nearest the S0 stock close (ties → lower); CE + PE closes at S0 > 0 both, else unmeasured (reason counted). |
| Implied move | I = (CE + PE close at S0) ÷ stock close at S0 (= the breakeven as a fraction). |
| Realized | from P0 = stock close at S0: gap = \|open(r) ÷ P0 − 1\|; extreme = max over sessions m … r of \|high ÷ P0 − 1\|, \|low ÷ P0 − 1\|; close = \|close(r) ÷ P0 − 1\|. |
| Ratio | **primary = close-realized ÷ I**; gap and extreme ratios reported. "realized > breakeven" = close-realized > I. |
| IV crush | Black-Scholes IV of the same CE and PE from bhav closes at S0 and at r (r = 6.5 %, no dividends, ACT/365 to expiry 15:30): crush % = (IV_r ÷ IV_S0 − 1), mean of CE and PE. Unsolvable IV → unmeasured. |
| Trade (PF) | buy the straddle at S0 closes, sell both legs at the r closes; ₹ on ₹25,000 premium (fractional qty); `charges.js` both legs + 1 % slippage per side per leg (no spread history). Win = net > 0. |
| Random baseline | 1,000 sims: each event replaced by the SAME stock on a random session of the same year that is ≥ 5 sessions away from any of its result meetings, same 2-session window, same expiry/strike rules → mean ratio, hit %, PF per sim. |
| OOS | train = reaction years 2020–2023, test = 2024–2026. |
| Ranked list | **"systematically cheap"** = median ratio > 1.2 with n ≥ 8 in TRAIN **and** median ratio > 1.2 in TEST (n ≥ 3). Ranked by test median ratio. The list rule is one trial. |
| Decision (whole study) | PROMISING = PF after costs ≥ 1.3 AND n ≥ 100 AND PF > random p95 AND positive in ≥ 70 % of years AND DSR (global N) ≥ 0.95. Else NO EDGE. The list is reported either way; a stock on it is information, not a trade, unless the decision is PROMISING. |
| Trials | 2 (whole-study straddle rule; the cheap-list rule). |

## E2 — expiry-day 5X events (index options, 2020+)

| Item | Definition |
|---|---|
| Days | expiry days of NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY from the NSE F&O bhavcopy expiry list (a session equal to the nearest listed expiry), with `data-s3/ro1` premiums. SENSEX excluded (not in the NSE bhavcopy, no exchange expiry list on disk). |
| Contracts | fixed strikes rebuilt from the rollingoption ATM−3 … ATM+3 series (the `strike` field per minute); a strike is observed only while it is within ATM±3 (coverage gap stated; far-OTM lottery strikes are mostly NOT covered). |
| 5X event | for a strike + type, running low L(t) from 09:15 with L ≥ ₹1 (`milestone.minLow` live = 1); EVENT at the first minute whose high ≥ 5 × L(t). One event per contract per day. Frequency per expiry day, by strike distance at the low (ATM offset) and by hour. |
| Signals (live thresholds, `config/alerts.json`) | S1 **IV jump**: ATM IV (offset 0 series, mean of CE and PE) +`ivSpike.points` 3 in `lookbackMin` 15. IV has no side (`P2_TRADE_NEVER`), so S1 is scored on precision only (no PF). S2 **volume burst**: a strike's 1-min volume ≥ `volBurst.mult` 3 × its mean of the previous `bars` 20 minutes and ≥ 20 lots → that contract. S3 **OI unwinding at the wall**: the max-OI strike of a type inside ATM±3 loses ≥ `oiWallSqueeze.unwindPct` 2 % OI in 15 min → CE wall unwinding → CE at ATM, PE wall → PE at ATM. |
| Precision | P(the signalled contract — or, for S1, any ATM±1 contract — makes a 5X event within 60 min) vs random: same expiry days, same minute-of-day distribution, random contract of the same class; 1,000 sims. Lift = precision ÷ random median. |
| PF (S2, S3) | buy the signalled contract at the next minute open; exits SL −30 %, half +40 %, rest +60 %, square-off 15:15 (STRATEGY-S3 v1 §7); ₹25,000 premium; `charges.js` + 1 % slippage per side. Random baseline = same minutes, random contract of the class, same exits. |
| OOS | train 2020–2023, test 2024–2026; walk-forward not needed (nothing fitted; thresholds are the live ones). |
| Decision | PROMISING = (S2/S3) PF ≥ 1.3 AND n ≥ 100 AND PF > random p95 AND positive in ≥ 70 % of years AND DSR (global N) ≥ 0.95; S1 = precision lift with Wilson 95 % lower bound > 1 in BOTH train and test. Else NO EDGE. |
| Trials | 3 (S1, S2, S3). The frequency table is descriptive (no trial). |

## E3 — NSE filing → price lead: DATA PLAN ONLY (owner rule: archive not available)

| Need | Have | Gap |
|---|---|---|
| Every NSE corporate filing with the exchange timestamp, 2020→ | `data/nse-filings/<day>.jsonl` = the bot's 60-s logger, **23 days only** (2026-09-21 →) | ~6 years of history |
| Board-meeting intimations with timestamps | `bt-data/board-meetings.json` (`announcedAt`, 2014-09 → , 146 monthly raw files) | one filing category only (intimations, not outcomes) |
| Stock 1-min prices | `data-s3/min1` 110 stocks 2017 → | — |

Plan (not run): (1) keep the 60-s logger running (S1) — 30 sessions give a first look, 250 a test; (2) backfill from
NSE's public corporate-announcements archive (date-range JSON, no login) if its timestamps prove equal to the logger's
on the 23 overlapping days — a check of ≤ 23 requests, owner approval first (new outside source); (3) a narrow
E3a on board-meeting INTIMATIONS 2017→ is possible today with 0 calls, but it is a 4th study → only on owner request.
