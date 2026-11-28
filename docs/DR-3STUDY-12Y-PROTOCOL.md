# Three 12-Year Studies — Frozen Protocol (2026-11-16)

Frozen BEFORE running. One tool: `tools/dr-3study-12y.py` (Python + DuckDB,
read-only over local data; 0 Dhan, 0 network, 0 bot).
Output: `outputs/dr-3study-12y/result.json` + printed tables.

Shared definitions (same as the parent OI backtest):
- OI signal day D: day-level OI = SUM over all listed expiries that day;
  ce_chg/pe_chg vs previous available day; eligible = prev-day OI exists and
  both sides OI ≥ 1000.
- Active nearest monthly = expiry with the largest total (CE+PE) OI on D.
- ATM strike = strike nearest the underlying's official EOD close on D,
  within ±8%.
- Option prices = the published option CLOSE on that day (bhavcopy).
- All option-P&L figures are PREMIUM moves with NO costs, NO spread: an upper
  bound is not claimed, a lower bound is not claimed — they are raw premium
  moves. Executable P&L is always worse by spread + charges.
- Option-layer samples are capped at 600 cells/threshold-side, seed 42
  (labeled). Underlying-layer cells are FULL sample.
- Forward steps that land on calendar-extended days are labelled, not asserted.
- Exclusions are always counted, never imputed.

## Study A — BUY lane (option buying on OI build days)  [owner amendment 2026-11-16]

Owner instruction: "ONLY WORK BUY SIDE" — the sell/short-premium arm was
replaced by a BUY arm. Hypothesis: the OI build days (12y measured no
directional edge on the underlying, 42% vs base 41%) — does buying the
option on those days beat the option's own base rate over 5 days?
- Cells: OI build threshold X ∈ {5, 10, 25} × {CALL build, PUT build}.
- Trade A1 (single side): BUY the ATM option of the BUILD side
  (CALL build → buy the CE; PUT build → buy the PE) at D+1 close,
  EXIT at D+5 close of the SAME contract.
  P&L% = (exit − entry)/entry × 100 (long premium, raw, no costs/spread).
  win% = P(P&L > 0).
- Trade A2 (long straddle on ANY build ≥10%): BUY ATM CE+PE on D+1,
  exit D+5. P&L% = (ce_exit+pe_exit−ce_entry−pe_entry)/(ce_entry+pe_entry)×100.
- Report per cell: n_traded, win%, mean P&L%, trimmed-10% mean,
  worst loss, per-year win%, exclusions.
- Comparison base: the same entry/exit procedure on RANDOM eligible days
  with no OI signal (option-layer base rate) — computed by the tool when
  the underlying-layer base already exists. If the random-buy base is not
  measured in a given run, do NOT quote a "vs random" lift: say
  ડેટા મળ્યો નથી instead.

## Study B — PRE-BLAST detection

Question (owner): "5–7% move nu prediction?" — can OI builds (± trend)
identify the days on which a ≥5% / ≥7% underlying move happens within 5
trading days?
- Blast5 = |close[D+5]/close[D]−1| > 5%; Blast7 = > 7% (underlying, official EOD).
- FULL sample, per threshold X ∈ {5,10,25} × side ∈ {CALL,PUT} (+ trend gate
  EMA200 as before): base-rate P(Blast5), P(Blast5|signal), Wilson95, lift.
- Directional split too: P(upward blast > +5% | CALL build) vs
  P(downward blast < −5% | CALL build) — a build predicting a blast in the
  OPPOSITE direction is a sell signal, not a buy.
- Verdict rule (frozen): "pre-blast edge" = lift ≥ 2pp AND CI excludes the
  base rate AND n ≥ 200. Otherwise NO_MEASURABLE_EDGE.

## Study C — RESULTS-DAY direction (the owner's if-this-then table)

Question (owner): "am result ave to am thay, avu result ave to am thay" —
with measured probabilities from 12 years of board-meeting RESULTS reactions.
- Source: 12-year filing archive (`outputs/filing-archive-12y/board-meetings.json`,
  NSE board-meeting intimations; results-only rows), day-of-date symbol
  aliases via NSE symbolchange.csv (1,080 rows), same join as the gate tool.
- Reaction day R = first REGULAR trading day strictly after the meeting day
  (results usually land after-hours, so the reaction is R).
- Reaction magnitude: gap% = close[R]/close[R−1] − 1.
  Classes: STRONG_UP gap ≥ +2%, UP +1…+2, MIXED −1…+1, DOWN −2…−1, STRONG_DOWN ≤ −2%.
  (classes frozen; "beat/miss" is NOT observable from filings alone — the
  class is measured from PRICE, which is what options see.)
- Forward 5 days after R: P(close[R+5] > close[R]) for underlying.
- Option side P&L (SAMPLED ≤600 per class, seed 42): BUY and SELL of the
  ATM CE and PE on R+1 close, exit R+5 close, on the active nearest monthly:
  for each reaction class, P(CA P&L>0), P(CB P&L>0) — CA = buy the side the
  reaction went (up→CE, down→PE), CB = buy the opposite side.
- Output table = the if-this-then rows: "reaction STRONG_UP → next 5 days
  P(continue up) = X% (n, CI); option side that made money: CA Y% / CB Z%".

## Integrity

- Survivorship: stock-days only where that stock had listed OI rows that day
  (membership on that day). Stocks that left F&O mid-year are measured for
  their F&O days only.
- 2013 (H1 only), 2014 (Sep–Dec only), 2017 (no Dec), 2019 (no Jan–Aug),
  2026 (→10-08): per-year cells carry their n — read as partial, not full
  year rates.
- Filings carry the CURRENT NSE symbol; the alias join re-registers them on
  the day-of-date symbol; any filing that maps to no alias on R is dropped
  and counted (no_filing_alias).
- No look-ahead anywhere: gates use data ≤ D; outcomes use data after D only.
