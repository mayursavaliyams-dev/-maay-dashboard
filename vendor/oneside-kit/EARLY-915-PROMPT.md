ORDER — EARLY MOMENTUM 09:15–09:30 ("ScanX replica") · You are S1. Follow TEAM-PROTOCOL.md.
INFO_ONLY + paper only. No AI API calls for this feature (pure rules). Dhan Data API + existing WS only.
ScanX has no official API — do NOT scrape scanx.trade; rebuild its filters from our own data.
Reuse vendor/oneside-kit (bars, ema, instruments, verifier). S2 = UI tab, S3 = backtest (via TASKS.md/MAILBOX.md).
Dhan limits (docs v2): Market Quote 1,000 instruments/request, 1 request/s · Option Chain 1 request / 3 s
(top_bid/top_ask, oi, previous_oi, IV, greeks) · Historical intraday 1/5/15/25/60 min, 5 years, 90 days per call, oi=true.

1. PRE-MARKET 08:30 (per F&O stock, universe = K.instruments, 218):
   - From previous day H/L/C: Standard pivot P=(H+L+C)/3, R1=2P−L, S1=2P−H, R2=P+(H−L), S2=P−(H−L).
   - 20-day avg cumulative volume per minute-of-day (for RVOL); ATR14; previous-day % change (prior-move flag
     if |chg| ≥ 3% same side); F&O ban list → exclude (exclusion only, no report section).
   - 15:30 previous day: save ATM CE/PE IV per stock (option chain) → today's "IV change".
   - Expiry ≤ 3 trading days (K.pickExpiry rule) → use NEXT-month contract for everything below.
2. LIVE 09:15–09:30, on every closed 1-min bar (WS), compute per stock — UP rule / DOWN mirror:
   A1 open == day low so far (DOWN: open == day high)       [ScanX: Open Price = Low Price 1 Day]
   A2 LTP > R1 (DOWN: LTP < S1)                             [Price > Resistance 1 Standard]
   A3 LTP < R2 (DOWN: LTP > S2)                             [Resistance 2 Standard > Price]
   A4 0.5 ≤ %chg ≤ 2.5 (DOWN: −2.5 ≤ %chg ≤ −0.5)            [Price %Change]
   A5 RVOL (cum. volume vs same minute 20-day avg) ≥ 1.5     [1 Day Unusual Volume]
   A6 last CLOSED 5-min candle close > EMA20(5m) (DOWN: <)  [EMA (20, 5 Min), Previous Candle]
   A7 LTP above session VWAP (DOWN: below)                  [not in ScanX — our extra]
   Live tabs (count how many hit): rise ≥ 1% from low / fall ≥ 1% from high · R1/S1 break · RVOL ≥ 2.
   CANDIDATE = A1–A7 all true AND ≥ 2 live tabs. Show grey "watch" row at once.
3. CONFIRM 09:25–09:30 (only candidates, max 20; option chain 1 call / 3 s → queue):
   C1 Futures buildup, two consecutive 5-min intervals (price Δ + OI Δ from Market Quote oi):
      UP needs Long Buildup; DOWN needs Short Buildup. (Short Covering / Long Unwinding = weak → WAIT)
   C2 ATM option (side contract): OI vs previous_oi rising with price, bid–ask spread
      (top_ask−top_bid)/mid ≤ 1%, LTP ≥ ₹5.
   C3 Risk WAIT if: gap ≥ 3% AND ATM IV up vs yesterday (IV-crush risk) · prior-move flag · banned.
   RESULT at 09:30: WATCH CALL / WATCH PUT (all pass) else WAIT + list of failed checks.
4. OUTPUT: LIVE EDGE tab "EARLY 9:15" (S2): Stock | Score 1–10 (= passed checks scaled) | ± | CALL/PUT/WAIT |
   A1–A7 ✓/✗ | live tabs | buildup | ATM contract (broker format) + LTP + spread % | reasons. English labels.
   Phone alert (INFO_ONLY) only for WATCH at 09:30. Log everything to data/early915/<date>.jsonl.
   Also mark if the same stock gets a ONE-SIDE alert (STEP 3c) later → "agree / disagree".
5. TESTS: pivot formulas, RVOL by minute-of-day, open==low tolerance (0 ticks), buildup from price/OI Δ,
   spread %, expiry roll, no look-ahead (only closed bars). Replay one recorded day: same result twice.
6. S3 — E14 backtest (pre-register STRATEGY-S3-E14.md first): last 6 months, 218 stocks, Dhan intraday
   1-min + futures OI (historical API, oi=true). Same rules, entry 09:31 next-bar open, compare: all WATCH ·
   UP vs DOWN · each check removed one at a time · vs ONE-SIDE 09:30–10:00 · vs random. Stock trend trade
   (stop 0.5 daily ATR, exit 15:15) + option result when opt1m exists, else label ESTIMATE.
   Gate unchanged: PF ≥ 1.3, n ≥ 100, beats random p95, ≥ 70% months positive. Gujarati report with tables.
FINAL REPLY (Gujarati tables): done/partial/blocked | proof | WATCH count today | top 5 with checks | test results.
