# 215 — Phase 7: the spec's 28 alerts vs alerts-engine.js's 26 rules

Date: 2026-10-09 · Spec: PROMPT-OPTION-SYSTEM.md §8 (28 items, P1–P5) and §4 Phase 4 ("PF after costs < 1.3 → no live
alerts for that family") · Engine: `alerts-engine.js` RULES (26), `config/alerts.json`, docs/200, docs/202, docs/207.
Phase 4 evidence: docs/214 (consolidated table), docs/209, docs/211.

## 1. Reconciliation table

Status words: **LIVE** (wired, on) · **PARTIAL** (wired, part of the input missing — the engine says which) ·
**NOT WIRED** (no engine rule) · **OFF — Phase 4** (switched off because its family failed the PF rule).

| Spec # | Spec alert | Engine rule (n · id) | Status | Phase 4 evidence / reason |
|---|---|---|---|---|
| 1 | 2X candidate | 1 · cand2x | LIVE (P1) | Fires only for a MEASURED bucket (n ≥ 30, ≥ 5 underlying-days) — unmeasured buckets are logged, not sent. Replay (docs/214): engine rule n = 10 trades on 1 underlying-day → Not enough data; spec 1B rule 31 % reached 2X (n=167, 25–39 %) on 21 underlying-days → information, not a trade. |
| 2 | 5X candidate | 2 · cand5x | LIVE (P1) | Replay: 28 trades on 2 underlying-days, 24 hit −30 % first, median close 0.03× → Not enough data; stays information. |
| 3 | Multiplier milestone 1.5X–25X | 3 · milestone | LIVE (P1) | A fact, not a forecast (levels < 2X logged only). |
| 4 | OI wall squeeze | 4 · oiWallSqueeze (+ 26 · writersCovering) | PARTIAL | Index only (a stock's 7 recorded strikes are not its whole chain). Rule 26 is the 1D "writers covering near spot" reading of the same idea, also PARTIAL. Rules, not backtests. |
| 5 | Silent build-up | 5 · silentBuildup | PARTIAL | Stocks only; NSE OI spurts = futures + options combined. docs/209: type 5 is a SIZE lift (×1.11), not a direction. |
| 6 | Squeeze reversal at an OI wall | — | NOT WIRED | Reversal family OOS PF 0.574 (docs/211, docs/214) → would be off by Phase 4 anyway. |
| 7 | EMA 9/21 CALL/PUT (score ≥ 8, gates) | 6 · emaCross | **OFF — Phase 4** (config, applied 2026-10-09, effective at the next bot restart) | T1 EMA: stock PF 0.744 (n 906), ATM option PF 0.67 (n 808), out of sample. Also a definition gap: the engine fires on the scanner's ELIGIBLE card with score ≥ 8/10 of the SCANNER's 0–100 score; the spec's "score ≥ 8" is the iv-oi-ema raw 0–15 scale (docs/209 DEVIATIONS: `score.trade_min` has no consumer in ema-scanner). |
| 8 | Reversal TOP/BOTTOM (with success % and n) | — | NOT WIRED | Reversal PF 0.574 → no live alert. The iv-oi-ema REVERSAL tab shows NO SIDE with the measured success % and n. |
| 9 | Mismatch strength ≥ 7 | 7 · oiPriceMismatch | PARTIAL, DESCRIPTIVE (no side) | T3 every directional type FAIL (docs/209). Kept ON as a descriptive alert because its forward outcome log only runs while the rule is on (`evaluate()` is skipped when off) — that log is the one way type 1's near-miss gets judged (n ≥ 30). No CALL/PUT is attached. Owner may switch it off; the cost is losing the forward measurement. |
| 10 | Heavy CALL / PUT writing (≥ 8) | 25 · heavyWriting | PARTIAL, DESCRIPTIVE | T2 daily writing FAIL (57,129 trades, 0/6 years). Descriptive only, forward outcome log; same reasoning as #9. |
| 11 | Writing wall shifted | 10 · oiWallShift | PARTIAL | Index only. Descriptive. |
| 12 | IV spike +3 pts / 15 min | 8 · ivSpike | PARTIAL | Index only (stock IV not read per minute). |
| 13 | Strike volume burst > 3× | 9 · volBurst | LIVE | Lot floors (measured noise on 2026-10-08). |
| 14 | Range breakout after squeeze | 11 · squeezeBreakout | PARTIAL | Index only. A rule, not a backtest. |
| 15 | 25X LOTTERY (muted by default) | 12 · lottery | LIVE, muted | Spec 1B rule produced 0 LOTTERY events in 22 recorded sessions (docs/214). Never a side. |
| 16 | +40 % book half / +60 % / −30 % SL | 13 · posPremium | LIVE (P3) | Open paper positions only. |
| 17 | Trail exit (EMA21 / Supertrend) | 14 · trailExit | LIVE (P3) | |
| 18 | IV crush on open position | 15 · ivCrush | PARTIAL | Index legs only. |
| 19 | Reversal against open trade → "Exit warning" | — | NOT WIRED | Reversal signal PF 0.574: no evidence it warns correctly; an unmeasured exit warning would push owners out of trades on noise. |
| 20 | 15:00 reminder, 15:15 square-off | 16 · eodReminder | LIVE (P3) | |
| 21 | Daily loss limit / 2 consecutive losses | 17 · dayStop | LIVE (P3) | ₹10,000 from option-system `risk.max_daily_loss_rs`. |
| 22 | News-lane score ≥ 7 | 18 · news | LIVE (P4) | Measured: news does not predict the move (3 of 187) — information. |
| 23 | Results / events next 3 days | 19 · events | LIVE (P4) | |
| 24 | F&O ban changes | 20 · banList | LIVE (P4) | |
| 25 | NIFTY / BANKNIFTY 15-min trend change | 21 · indexTrend | LIVE (P4) | |
| 26 | Expiry-day notice | 22 · expiryDay | LIVE (P4) | |
| 27 | Stale data / WS / token / Data API plan | 23 · dataHealth | PARTIAL (P5) | "Data API plan not Active": no endpoint reports it → NOT WIRED half. |
| 28 | Rate limit hit / missing data > 10 % | 24 · rateLimit | LIVE (P5) | |

Count: 28 spec items → 25 mapped to an engine rule: **15 LIVE** (#1, 2, 3, 13, 15 muted, 16, 17, 20–26, 28), **9 PARTIAL**
(#4, 5, 9, 10, 11, 12, 14, 18, 27), **1 OFF by Phase 4 (#7)**; **3 NOT WIRED (#6, #8, #19 — the reversal family)**. The engine's 26th rule
(writersCovering) has no own spec number: it is the 1D "+2 potential" link (spec Phase 1D) surfaced as a P1 alert.

Channels: the spec lists Telegram; Telegram was removed from the program at the owner's request (2026-09-14) and
option-system `alerts.telegram` is false. Delivery is inbox + toast + sound + the alert log page.

## 2. The change applied (config only — reversible)

- **What:** `config/alerts.json` → `rules.emaCross.on: true → false`. Nothing else changed. No engine code changed.
- **Backup:** `backups/phase-7_2026-10-09/alerts.json` (byte copy of the file before the edit).
- **Revert:** set `"on": true` back (or copy the backup over) and restart the bot; or switch rule 6 on in the
  alerts settings page.
- **When it takes effect:** the engine reads `config/alerts.json` when it is built (bot start). The LIVE bot on :3000
  keeps rule 6 on until the owner's next restart. Caution: saving the alerts settings page from the running bot
  before that restart writes the running config (rule 6 on) back over this change.
- **Why off and not "info only":** the config has only `on` per rule; an "info only / log only" mode per rule would
  be an engine change (a per-rule `logOnly` flag exists inside `emit()` but is not settable from config). Not done —
  engine logic is out of scope without the owner. The EMA crosses remain visible on the EMA scanner page and the
  iv-oi-ema STOCKS tab, so no information is lost; only the P2 push stops.
- Validated: `alertsEngine.validateConfig(config/alerts.json)` → ok, `emaCross.on = false`, no errors.

## 3. Proposed, NOT applied (owner decides)

1. A per-rule `deliver: 'push' | 'log'` key in config/alerts.json so a failed family can stay in the log and the
   15:45 summary without a push (engine change, small; needs a test).
2. Rule 6's threshold to read the spec's raw /15 score (iv-oi-ema `scoreSide`) instead of the scanner's 0–100 —
   only if a family ever passes Phase 4; today it is moot.
3. #9 / #10 (descriptive mismatch / writing): keep ON for the forward outcome logs, or switch off to cut noise —
   the trade-off is stated in §1.
