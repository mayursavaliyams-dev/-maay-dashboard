# PROPOSAL-SELL — defined-risk option selling (iron condors with wings)

Status: **PROPOSAL ONLY. Not approved. No code changes made.** Written 2026-10-10.
Scope set by the owner: option SELLING is outside the current spec (buying only, ₹25,000 per trade). Nothing here goes into paper engines or alerts unless the owner approves it in writing.

---

## ગુજરાતી સાર (ટૂંકમાં)

- **સવાલ:** પાંખવાળો iron condor (નુકસાનની મર્યાદા નક્કી) ખર્ચ કાપ્યા પછી પણ નફો આપે છે? 12 વર્ષનો NSE bhavcopy, 4 index, આશરે 1,230 expiry.
- **જવાબ: પાસ નથી થતું.** માત્ર એક જ રૂપ (1σ વેચો / 2σ પાંખ ખરીદો, expiry ના 2 સત્ર પહેલાં, expiry સુધી રાખો) નવા સમયગાળામાં (2020-09 પછી) PF **1.38** બતાવે છે. પણ:
  1. repo નો deflated-Sharpe ગેટ તે સમયગાળા પર **ફેલ** (84.8%, જોઈએ ≥ 90-95%).
  2. સાચું walk-forward (દર વર્ષે પાછલા 6 વર્ષ પરથી રૂપ પસંદ કરો) → PF **1.28**, અને એક વખતના split પર → **1.10**.
  3. આ નફો મોટે ભાગે **weekly** expiry માંથી આવ્યો — BANKNIFTY/FINNIFTY/MIDCPNIFTY ના weekly SEBI એ નવેમ્બર 2024 માં બંધ કર્યા. **આજે જે contract મળે છે** (NIFTY weekly + બાકીના monthly) તેના પર PF **1.06**. Monthly condor ખોટ કરે છે (PF 0.92).
  4. SENSEX નો BSE ડેટા repo માં નથી — SENSEX માટે પુરાવો **શૂન્ય**.
- **પાંખ શું કરે છે:** એક expiry નું સૌથી ખરાબ નુકસાન નાનું થાય છે, રૂપિયામાં drawdown 24-35% ઘટે છે — પણ કમાણી 56-76% ઘટે છે, એટલે "કમાણીની સામે drawdown" **વધુ ખરાબ** થાય છે (6.3% → 10.8% / 16.6%).
- **Margin:** Dhan નું basket-margin API repo માં હજુ જોડાયેલું નથી, એટલે આંકડા **અંદાજિત (Estimated)** છે: NIFTY 1 lot condor આશરે ₹81,000 (expiry દિવસે આશરે ₹1.4 લાખ).
- **ભલામણ:** હાલ મંજૂરી **ન આપવી**. કોઈ code બદલાયો નથી.

---

## 1. The question and the answer in one table

Does an iron condor WITH wings keep a profit factor ≥ 1.3 after costs, out of sample?

**Out-of-sample = expiries from 2020-09-01 to 2026-09-24.** Train window = 2014-09-01 to 2020-08-31 (6 years). ₹ per lot at **today's** index level and lot size (see §3). Pooled across NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, one lot per index per expiry. [MEASURED]

| structure (entry 2 sessions before expiry) | n (OOS) | win % | avg ₹/lot | PF after costs | worst expiry ₹/lot | max DD ₹ (pooled) | PSR | DSR (18 trials) |
|---|---|---|---|---|---|---|---|---|
| **IC-W** short 1σ / long 2σ, hold to expiry | 856 | 81.7 | +621 | **1.38** | −42,985 | 95,354 | 99.7% | **84.8% FAIL** |
| IC-W, take profit at 50% of credit, else hold | 856 | 85.5 | +571 | 1.43 | −42,985 | 97,380 | 99.8% | 86.5% FAIL |
| IC-W, exit at the close the day before expiry | 856 | 71.5 | +95 | 1.10 | −42,483 | 1,10,825 | 76.0% | 11.6% FAIL |
| **IC-N** short 1σ / long 1.5σ, hold | 860 | 80.0 | +322 | 1.26 | −29,249 | 80,916 | 98.2% | 57.1% FAIL |
| IC-N, TP 50% | 860 | 83.7 | +299 | 1.29 | −29,249 | 80,916 | 98.3% | 57.8% FAIL |
| IC-N, day-before exit | 860 | 65.8 | −10 | 0.98 | −22,061 | 1,11,046 | 45.1% | 2.7% FAIL |
| every variant entered **5** sessions before expiry (6 cells) | 774-786 | 68-82 | −463 to −44 | **0.81-0.98** | down to −72,162 | 2.0-4.9 L | — | all FAIL |
| *reference: NAKED strangle 1σ, hold (not proposable)* | 867 | 83.7 | +1,523 | 1.94 | −46,145 | 84,880 | 100% | 99.98% PASS |

**Walk-forward, the honest way (selection inside the training data only):**

| method | what was traded out of sample | n | PF | avg ₹/lot | DSR (34 trials) |
|---|---|---|---|---|---|
| fixed split: pick best train-PF among the 12 defined-risk cells | IC-W day-before exit (train PF 1.66) | 856 | **1.10** | +95 | — |
| rolling: each year re-pick the best of 12 on the previous 6 years, trade next 12 months | IC-W day-before (2020-21), then IC-W TP50 (2021-26) | 856 | **1.28** | +377 | 47.0% FAIL |

**Restricted to the contracts that exist today** (SEBI, 2024-11-20: one weekly index per exchange → NIFTY weekly + monthly; BANKNIFTY / FINNIFTY / MIDCPNIFTY monthly only):

| IC-W hold, 2 sessions before | n | PF | avg ₹/lot |
|---|---|---|---|
| OOS window, today-tradeable contract types only | 491 | **1.06** | +116 |
| since 2024-11-20 (live regime) | 162 | 1.18 | +314 |
| monthly expiries only, OOS | 249 | **0.92** | −202 |
| weekly expiries only, OOS | 607 | 1.75 | +959 |
| NIFTY weekly only, OOS (a slice chosen after looking) | 242 | 1.38 | +443 — DSR (72 trials) **27.7% FAIL** |

### Verdict

**No defined-risk structure passes.** One cell (IC-W, hold) clears PF 1.3 on the out-of-sample years, but:
- it fails the repo's deflated-Sharpe gate on those years (84.8% < 90%);
- a genuine walk-forward that has to *choose* the cell from past data gets PF 1.10 (fixed split) or 1.28 (rolling);
- its edge came from **weekly** BANKNIFTY / FINNIFTY / MIDCPNIFTY expiries that no longer exist; on today's contract set it is PF 1.06, and monthly condors lose money (PF 0.92 — consistent with docs/115, which found the NIFTY condor negative);
- SENSEX, the other weekly index that still exists, has **no history in the repo** (BSE bhavcopy not held), so it cannot be backtested at all.

The naked strangle is still the only selling structure that passes every gate — and the owner has excluded it. That is the whole finding: **the wings cost more of the edge than they remove of the risk**, on the contracts that can be traded today.

---

## 2. Structures and rules (exactly what was tested)

All variants were declared in the script before any result was read. Grid = 2 structures × 2 entry offsets × 3 exits = **12 defined-risk cells**, plus 6 naked reference cells = **18 trials** charged by the deflated Sharpe. A second figure charges **34** (the 18 + the 16 naked grid cells docs/182 already ran on this same archive).

| item | rule |
|---|---|
| data | `bt-data/bhav-multi/idx-*.csv`, NSE F&O bhavcopy, 2014-09-01 → 2026-09-24, NIFTY / BANKNIFTY / FINNIFTY / MIDCPNIFTY. 2,965 trading days. |
| entry | the CLOSE of the session N before expiry (N = 2 or 5). Strikes chosen from that same close — no look-ahead (same rule as `bt-expiry-1200.js`). |
| σ (expected move) | ATM straddle at the entry close × 1.25 (E\|move\| = 0.798σ). Market-implied, observable at the entry instant. Median σ at 2 sessions = **1.33% of the index**. |
| strikes | short CE = first **traded** strike ≥ spot + 1σ; short PE = last traded strike ≤ spot − 1σ; long wings = first traded strike beyond spot ± 2σ (IC-W) or ± 1.5σ (IC-N). "Traded" = volume > 0 that day — settlement-only prints (the MIDCPNIFTY trap in docs/182) are never used to open a leg. |
| exits | HOLD = cash settlement at intrinsic vs the index close on expiry day. DAYBEFORE = all 4 legs closed at the close of the session before expiry. TP50 = close all legs at the first daily close where the cost to close ≤ 50% of the credit received, else hold. No stop (docs/109: stops were worse once fill slippage is applied). |
| unit | one lot per index per expiry. |
| ₹ scaling | net points ÷ entry spot × **today's** spot × **today's** lot (NIFTY 65, BANKNIFTY 30, FINNIFTY 60, MIDCPNIFTY 120 — instrument-registry.js). Old expiries are therefore expressed at today's notional (~₹15-17 L per lot for every index), so they compare across years and indices. |

Skips (counted, not hidden): 318 entries had no traded ATM pair; 54 IC-W and 22 IC-N entries had no traded strike at the wing distance; 49 listed expiries never settled inside the archive.

## 3. Costs and spread (assumptions stated)

| cost | how it is applied |
|---|---|
| statutory | `charges.js` rates per leg: STT 0.1% on sell premium, exchange 0.03503% + SEBI 0.0001% both sides, stamp 0.003% on buys, GST 18%. **Plus STT 0.125% of intrinsic on a long wing exercised ITM at settlement.** Today's STT is used for all 12 years (older rates were lower → conservative). |
| brokerage | ₹20 + 18% GST per order: 4 orders if held to settlement, 8 if closed early. In ₹, not points. |
| bid-ask | half the **measured** spread per leg per transaction: `bt-data/phase4/index-spreads.json` (Dhan chain captures, 28 sessions, docs/218), by index, moneyness bucket (0-10 strikes, capped at 10) and day type ("0-1" = expiry day and the day before). Floor: one tick (₹0.05) per side. FINNIFTY / MIDCPNIFTY use the worst of the three measured indices. Settlement has no spread. |
| sensitivity | spread × 2 changes almost nothing (IC-W hold PF 1.38 → 1.37; TP50 1.43 → 1.41; day-before 1.10 → 1.06). **The condor does not fail on spread; it fails on the wing premium.** |

Median per trade (IC-W, 2 sessions): credit 33.5 points, spread cost 0.2, statutory 0.08 points, credit = **11.6% of wing width**, wing width = 1.39% of the index.

**What is not modelled (each one flatters the result):** spreads in 2014-2019 were almost certainly wider than the 2026 measurement; a bhavcopy close is not a guaranteed fill; strike selection uses the day's volume, which is only fully known at the close; no intraday path (a defined-risk position cannot lose more than the wing, so this matters less than for naked).

## 4. Per index, out of sample (IC-W, 2 sessions, hold)

| index | n | PF | avg ₹/lot | worst ₹/lot |
|---|---|---|---|---|
| NIFTY | 315 | **1.05** | +76 | −26,664 |
| BANKNIFTY | 239 | 1.59 | +1,070 | −42,985 |
| FINNIFTY | 206 | 1.54 | +851 | −27,041 |
| MIDCPNIFTY | 96 | 1.45 | +799 | −25,554 |
| SENSEX | — | **no data** (BSE archive not held) | — | — |

NIFTY, the one NSE index that still has weekly expiries, is the weakest. NIFTY monthly IC-W: PF 0.55 (n 73).

By year (full period, IC-W hold): 2014 0.41 · 2015 1.38 · 2016 1.13 · 2017 0.74 · 2018 1.66 · 2019 2.50 · 2020 2.24 · 2021 2.18 · 2022 1.19 · 2023 1.10 · 2024 1.27 · 2025 1.38 · 2026 1.00. The edge is concentrated in 2019-2021 (weekly-expiry boom, high IV) and fades afterwards.

By move into expiry (full, IC-W hold): \|move\| < 1%: n 696, win 99.9%, +₹2,470 · 1-2%: n 352, win 73.6%, +₹1,322 · 2-3%: n 115, win 30.4%, −₹4,885 · ≥ 3%: n 65, win 24.6%, −₹11,437. 34 of 1,228 expiries ended at ≥ 95% of max loss (IC-N: 89 of 1,233).

## 5. How the wings change the drawdown

docs/182's naked strangle (1.5% OTM fixed) had a deepest drawdown of **19.67% of the underlying = 15% of everything it ever made**. The paired comparison here uses the same σ-scaled 1σ short strikes with and without wings, full 12 years, pooled, ₹ at today's notional. [MEASURED]

| | naked 1σ | IC-W (wings 2σ) | IC-N (wings 1.5σ) |
|---|---|---|---|
| total made (₹, one lot each expiry) | 19.8 L | 8.8 L | 4.9 L |
| deepest drawdown ₹ | 1,25,196 (2020-03) | 95,354 (2026-03) | 80,916 (2026-03) |
| drawdown in % of one lot's notional | 7.9% | 6.0% | 5.1% |
| **drawdown as % of everything made** | **6.3%** | **10.8%** | **16.6%** |
| worst single expiry ₹/lot | −83,338 (BANKNIFTY 2020-05-28) | −50,302 (same) | −36,461 (NIFTY 2020-03-12) |

Note: the 1σ naked here (6.3%) is already far better than docs/182's 15%, because σ-scaled strikes move out when IV is high (March 2020), while fixed 1.5% strikes sat inside the move. **Wings cut the hole in rupees by 24-35% but cut the profit by 56-76%, so the hole relative to the profit gets worse, not better.** (bt-expiry-1200.js was not re-run because it writes into `bt-data/`.)

## 6. Margin per lot and max loss

**Dhan margin: not available.** `dhan-connector.js:699 getBasketMargin()` throws "Dhan basket margin is not wired yet"; `dhan-client.js` has no margin call. Per instructions no endpoint was invented, so all margins below are **Estimated**.

Estimator: margin ≈ wing width × lot (SPAN ≈ max loss for a defined-risk condor) + exposure margin 2% × spot × lot on each of the 2 short legs. Calibration: the one broker-measured condor in the repo (Upstox, 2026-07-30, NIFTY 23900P/24700C short, 23400P/25200C wings, lot 65 → **₹92,694**, docs/068) — the estimator gives ₹95,680 (+3%). Expiry day: SEBI's additional 2% ELM on short options expiring that day adds roughly another 2% × spot × lot × 2. Geometry = backtest medians at 2 sessions out (σ 1.33%, IC-W width 1.39%, credit 11.6% of width; IC-N width 0.74%, credit 15.8%). Spots: NIFTY 23,063 (bhav 2026-09-24), BANKNIFTY 56,833 and SENSEX 73,091 (bot chain, 2026-10-10).

| index (lot) | structure | width (pts) | credit (pts) | **max loss ₹/lot** = (width − credit) × lot | margin ₹/lot (Estimated) | on expiry day (Estimated) |
|---|---|---|---|---|---|---|
| NIFTY (65) | IC-W | ~320 | ~37 | **~18,400** | ~81,000 | ~1,41,000 |
| NIFTY (65) | IC-N | ~170 | ~27 | **~9,300** | ~71,000 | ~1,31,000 |
| BANKNIFTY (30) | IC-W | ~790 | ~91 | **~21,000** | ~92,000 | ~1,60,000 |
| BANKNIFTY (30) | IC-N | ~420 | ~66 | **~10,600** | ~81,000 | ~1,49,000 |
| SENSEX (20) | IC-W | ~1,020 | ~117 | **~18,000** | ~79,000 | ~1,37,000 |
| SENSEX (20) | IC-N | ~540 | ~85 | **~9,100** | ~69,000 | ~1,28,000 |

Backtest distribution of max loss (₹/lot at today's notional): IC-W median 19,386, 95th pct 44,624; IC-N median 10,086, 95th pct 23,181 (high-IV entries widen the wings). Return on margin for IC-W hold OOS ≈ ₹621 ÷ ~₹81-92k ≈ **0.7-0.8% per expiry before the expiry-day ELM**, against a worst expiry of −₹43k.

Must be replaced by a real broker figure before anything else happens (margin-calculator.js refuses to size on an estimate; that is correct).

## 7. Risks

- **Gap / expiry-day risk.** 2 sessions to expiry is where the edge lives and where gamma is highest. A gap through a short strike on expiry morning takes the position to near max loss before any order can fill; the wings cap it, nothing else does. 2-3% moves into expiry: win rate 30%; ≥3%: 25%.
- **Liquidity of wings.** 54 of ~2,400 IC-W entries had no traded strike at 2σ. On expiry day + the day before, NIFTY's measured spread 10 strikes out is **3.1% of mid** (vs 0.58% on other days) — early exits pay it; that is why DAYBEFORE loses most.
- **Margin changes.** SPAN/ELM change without notice; expiry-day +2% ELM roughly doubles margin on the last day. Closing wings before shorts instantly turns it into a naked position (docs/068: ₹92,694 → ₹1,80,959). Unwind must be shorts first.
- **Assignment:** none — index options are European and cash-settled. Settlement STT 0.125% on an ITM long wing is charged (modelled).
- **Event days.** Budget, RBI, election results, US CPI on/near expiry: the worst expiries (2020-03-12, 2020-05-28, 2026-03-30, 2022-02-24) were all macro/event shocks. No event filter was tested; adding one now would be another trial.
- **Regime / product risk.** The weekly contracts that produced most of the edge were abolished in Nov 2024; NSE moved weekly expiry days more than once. The edge is a property of a contract calendar that the regulator controls.
- **Data risk.** SENSEX has zero backtest evidence. Spreads before 2026 are assumed, not measured.
- **Existing paper evidence is negative.** strangle-engine paper ledger: 49 trades, 16% win, −₹5,911 (charges ₹9,772). signal-paper condors (+₹40,201) carry no charges and some fills outside market hours (docs/216) — not usable as evidence.

## 8. What a paper rollout would look like — ONLY if the owner approves

Not recommended on this evidence. If the owner nevertheless wants a forward test:

1. **One structure only:** IC-W (short 1σ / long 2σ from the ATM-straddle σ), entry at the close 2 sessions before expiry, hold to settlement. NIFTY weekly and SENSEX weekly, 1 lot each. No other variants (every extra variant is another trial).
2. **Shadow ledger, separate file**, not inside any existing paper engine or alert path; not shown as a signal to act on. Fills at mid − measured half-spread; `charges.js` costs + settlement STT; timestamps must be inside market hours (docs/216 defect).
3. **Margin from the broker** for every entry (needs the Dhan basket-margin wiring — a code change that itself needs approval). No entry on an estimate.
4. **Gate, written before it starts:** ≥ 40 expiries (~10 months), PF after costs ≥ 1.3, max drawdown ≤ 2 × the worst single expiry in the backtest, and SENSEX judged separately (no history). Fail → stop, no re-tuning.
5. Live trading is out of scope regardless (the bot has never placed a real order; live gate 0/6).

## 9. Evidence grades

- MEASURED: every PF / n / win / DD / ₹ figure in §1, §4, §5 (bhavcopy + scripts below).
- VERIFIED: Dhan basket margin not wired (`dhan-connector.js:699`); Upstox condor margin ₹92,694 (docs/068).
- ESTIMATED: every margin in §6; ₹ scaling to today's notional; spreads before 2026.
- UNKNOWN: SENSEX history; real fills at the close; event-day behaviour beyond the 12-year sample.

## 10. Reproduction and statement

Throwaway analysis scripts (outside the repo, session scratchpad): `scratchpad/sell/condor-wf.js` (prices every leg; reuses bt-expiry-1200.js's entry/settlement rules and bhav column map, bt-validate.js for PSR/DSR/walk-forward, charges.js rates, docs/218 spreads), `analyse.js`, `extra.js`, `nw.js`. Runtime ≈ 50 s. Run with `SPREAD_MULT=2` for the sensitivity.

**No code changes made.** No bot code, config, paper engine, alert or data file was modified; nothing was committed; no order or margin request was sent to any broker. The only file added to the repository is this proposal.
