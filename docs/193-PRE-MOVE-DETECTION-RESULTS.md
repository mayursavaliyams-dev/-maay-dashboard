# 193 — Can a big stock move be detected before it happens? Results

Date: 2026-10-08 · Pre-registration: docs/191 · Plan: docs/192 · Scripts: `bt-bhav-equity.js`, `bt-premove.js` (S1),
`bt-premove-days.js` (S2), `bt-btst-12y.js` (S3), `bt-board-meetings-history.js` (S4), `bt-premove-intraday.js` (S5)

## 1. The answer in three sentences

Yes — a big stock move is often visible the evening before: ranking F&O stocks at the close picks tomorrow's ≥5%
movers 4.4× more often than chance, and a results board meeting tomorrow (or today) multiplies the chance 3-11×.
But the option market already knows: implied volatility alone ranks the movers as well as every other feature
combined, and buying the ATM straddle on the flagged names loses (−2.4% gross, −6.4% after a 4% round trip).
Detection is real; profit from detection is not — it is information for **risk** (what not to sell tomorrow), not a
buy signal.

## 2. Data

| set | span | size |
|---|---|---|
| `bt-data/bhav-equity/` (new, NSE CM + MTO + FO bhavcopy) | 2014-09-01 → 2026-10-07 | 2,983 days, 542,138 F&O stock-days, 0 download errors |
| `bt-data/bhav-stocks/` (stock options) | same | 373 stocks, two nearest expiries, ±10% strikes |
| `bt-data/board-meetings.json` (new, NSE API) | 2014-09 → 2026-10 | 102,299 meetings, 8,864 F&O results meetings |
| `data/stock-options/` (live archive, S5) | 2026-09-17 → 10-06 | 13 usable sessions |

Train 2014-09 → 2020-12, test 2021-01 → 2026-10-07. Every script was reviewed by independent reviewers
(look-ahead, data, statistics) and fixed before its official run; S1 alone had 21 findings fixed (§9).

## 3. S1 — which STOCK moves big tomorrow (primary)

Base rates (E1 = |r(t+1) − market median| ≥ 5%): train 2.91%, **test 1.55%**.

| measure (test 2021-26) | value | gate | verdict |
|---|---|---|---|
| combined score, within-day AUC | 0.710 [0.698, 0.721] | ≥ 0.65 | PASS |
| precision@5 (top 5 each evening) | 6.88% vs 1.55% = **4.44×** [4.0, 4.9] | ≥ 2× | PASS |
| IV-only model, within-day AUC | **0.714** | — | full − IV = −0.004 [−0.011, +0.002] |
| IV-only precision@5 (step 6) | **4.90×** (beats the full model in 5 of 6 years) | — | the score is the option market's own ranking |
| long ATM straddle on top-5, tradable (t+1 open → close) | gross −2.43%, after 4% **−6.43%** [−7.2, −5.6] | > 0 | **PAYS: FAIL** |
| same, all stocks | gross +0.31% | — | flagged names lose MORE |

Single features that add beyond IV (IV-adjusted lift on E1, stable by year and without top days/stocks — step 6):
option OI change % 2.05, futures volume (roll-neutral) 1.80, stock volume 1.78, day range 1.74. None of them makes
a straddle pay (−1.4% to −1.8% gross). Price momentum (|r(t)| 2.84×, IV-adj 1.57) is volatility clustering.

## 4. S2 — which DAY brings many big moves

Test AUC 0.82, top-decile day lift **7.89** (9 of 73 flagged days vs 22 big days in 1,408) → PASS by docs/191.
Step 6: raw India VIX above its train 90th percentile alone gives 7.31×; 5 of 9 hits were repeat days; only 4 of 16
"fresh" onsets were caught; it missed 2022-02-24 (62% of stocks moved ≥5%) and 2024-06-04. 88% of flagged days are
false alarms. **Reading: volatility clustering that VIX already shows; not advance warning of a calm-to-crash day.**

## 5. S3 — BTST on the ten years it never saw

| | n | gross (open) | after fees | after 4% round trip |
|---|---|---|---|---|
| original §5.2 (2024-07..2026-10) | 10,252 | +3.51% | +2.86% | not measured |
| our replication, same period | 7,864 | +2.80% | +2.22% | −1.20% |
| **holdout 2014-09..2024-07** | 21,907 | +1.82% | +1.25% | **−2.18%** [−2.76, −1.59], 0 of 11 years positive |

Re-pricing the entry by put-call parity turns 4/4 into −3.50% gross: the gain sits in NSE's computed close print,
not a tradable price. The stock's own overnight move on 4/4 nights is +0.13%. **S3 FAIL.** The BTST rule changes
waiting for the owner's OK (MASTER_RESEARCH_PROMPT §7 item 3) should not be funded with money.

## 6. S4 — results board meetings over twelve years

| definition | E1 lift | by year | note |
|---|---|---|---|
| strict, t+1 = meeting day (pre-registered primary) | **2.91** (IV-adj 1.66) | 2.15–4.17 | PASS; E3 lift 2.87 every year |
| sensitivity, t+1 = first session after the meeting | **11.49** | 8.1–14.1 | the reaction mostly comes the day after (results released after hours) |

Not tradable: the ATM straddle bought the evening before the reaction day loses −2.75% gross (median −9.3%); on the
meeting day itself +1.4% to +1.9% gross, −2.1% to −2.6% after 4%. The IV-adjusted lift is a cross-stock-decile
artefact; the straddle P&L is the direct test and shows IV prices the event. The old 2.50× (docs/167) is confirmed
on twelve years.

## 7. S5 — intraday (exploratory, 13 sessions, no verdict)

Stocks already moving since the open, with IV rising or volume running hot, move ≥1.5% in the next 1-4 sweeps
2-3× more often (day-stratified, partly beyond IV). Thirteen sessions cannot pass any gate.

## 8. What step 6 broke and what survived

| result | survives as detection | survives as "more than IV" or tradable |
|---|---|---|
| S1 combined score | YES (every year 3.6-6.0×; not one stock/day) | NO — IV-only 4.90× > full 4.44× |
| S4 calendar | YES (stronger on the next session, 11.5×) | NO — straddles lose on the reaction day |
| S2 big-move days | YES literally | NO — raw VIX ≈ model; 4/16 onsets |
| S3 BTST | — (FAIL) | NO |

Seller side, after costs: shorting the top-5 straddle at the t+1 open earns +2.43% gross but −1.57% after 4% (≥500
contract legs: +1.13% after 2%, CI barely above 0, not pre-registered) — and the IV-only flag earns the same, so it
is the volatility premium, not the detector. Tail: −28% per straddle on E1 events. Selling on results days loses.

## 9. Deviations from docs/191 (all recorded in the scripts' output)

1. NSE prevClose is NOT corporate-action adjusted in either era (docs/191 §2 was wrong); returns use a detected
   factor (futures OI, strike-continuity fingerprint), and dividend / demerger / "IV-collapse" days are dropped and
   counted by year.
2. Within-day AUC gates the score (a pooled AUC rewards picking volatile days); moving-block bootstrap with 5- and
   20-day blocks, both must hold; Bonferroni z from the larger SE; ≥30 test events per tail.
3. "Pays" uses the tradable t+1 open entry as primary, plus the close-t version as an upper bound and a range for
   exits missing because the strike left the ±10% band (those are 20-27% of event straddles).
4. Option legs need ≥25 contracts; volumes in shares (lot changes); futures volume made roll-neutral; weekday
   Muhurat sessions and 2021-03-30 (missing in NSE's archive) removed.
5. S4 join: current NSE symbol, results announced by 15:30 on t, cancelled meetings excluded, uncovered stock-months
   (MCX, ABBOTINDIA, NESTLEIND before 2023-10) removed from both groups.
6. S2: a close-only model and a fresh-onset breakdown were added; S3: contract-volume floor for "≥100 trades".

## 10. What this means for steps 8-10 (docs/192)

- **No buy signal and no Pre-move "buy" radar.** Nothing passed "pays".
- What survived is a **risk** read, honestly labelled: tomorrow's likely movers are the high-IV names, the stocks
  with a results meeting today/tomorrow, and those with an option-OI or volume surge. For an option SELLER this says
  "do not sell (or size down) on these names tomorrow". It is not an edge after costs — it is avoiding a tail.
- If the owner wants it: a small evening "risk radar" (IV rank + results calendar + OI/volume surge, each with its
  measured lift), paper-only, logged and scored for 30 sessions before anyone relies on it.
