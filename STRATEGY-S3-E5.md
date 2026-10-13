# STRATEGY-S3-E5 v1 — EMA 9/15/21/50/200 stack + pullback

**Status: FROZEN v1 (2026-10-14 00:30 IST), written BEFORE any E5 signal or outcome was computed.** Owner order
2026-10-14 ~00:0x. The SHA-1 of this file goes into every result. No tuning after results; a change = v2 + a new run.
Paper research only. Trials go into the global ledger (`reports/s3/TRIALS.md`). Items marked *reading* are where
the owner text left a detail open; they are fixed here, before any run.

## 1. Universe and data

| Item | Definition |
|---|---|
| Indices | NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY = group **index**. SENSEX is run and shown separately but is NOT in the decision group: its expiry calendar is not in the NSE bhavcopy, so the "no entry on expiry day" rule cannot be applied (*reading*). |
| Stocks | the 25 of `reports/a8-liquid25-list.md` (frozen 2026-10-11, hash in that file) = group **stocks**. **Bias stated up front:** the list was chosen on 2026 liquidity, so for 2017–2025 it is a survivor list (look-ahead). Stock results before 2026 are optimistic by construction. TMPV before the 2025 demerger = the Tata Motors price series under the same Dhan id; ETERNAL starts at its 2021 listing. |
| Intraday | Dhan official 1-min (index 1-min from NIFTY 2017-04, BANKNIFTY/FINNIFTY/SENSEX 2021-06, MIDCPNIFTY 2021-12; stocks from 2017 where Dhan has them). Weekend mock sessions dropped (`S3_DROP_MOCK=1`). |
| Bars | 3-min (base) and 5-min (variant) from 1-min, buckets aligned to 09:15; 15-min from 1-min the same way. A bar is used only after it has CLOSED. |
| Daily | indices: Dhan daily (2006 →); stocks: NSE bhav daily rebased onto the Dhan 1-min price basis (`data.js rebaseDaily`, T195). |
| Options (2020–2026) | Dhan rollingoption 1-min, expiryFlag MONTH, ATM−2 … ATM+2, CE/PE, fetched only for months with a trade (0 calls for the underlying part). |

## 2. Indicators

- EMA α = 2/(n+1), seeded with the SMA of the first n closes, carried across days, restarted after a > 10-calendar-day
  data gap. An intraday EMA of length n is usable only after **3 × n** bars of its own timeframe (EMA200 → 600 bars).
- Daily EMA200 usable only after **400** daily bars. ATR(14), Wilder, on the entry timeframe.

## 3. LONG (CALL) — all on closed candles; T = trigger bar, evaluated at T's close

1. **Big trend:** the previous completed daily bar's close > its daily EMA200 (today's daily candle is not closed — *reading*) AND the last closed 15-min bar's close > 15-min EMA200.
2. **Mid trend:** last closed 15-min close > 15-min EMA50 AND EMA50 rising: EMA50(k) − EMA50(k−3) > 0, k = last closed 15-min bar.
3. **Stack:** EMA9 > EMA15 > EMA21 on each of the 5 closed bars T−4 … T.
4. **Pullback (base band EMA15–21):** among bars T−6 … T−1 at least one bar's LOW ≤ its EMA15 (a pullback bar), and none of the bars T−6 … T closes below EMA21 − 0.1 × ATR(14).
   *Variant band EMA9–15:* low ≤ EMA9, and no close below EMA15 − 0.1 × ATR.
5. **Trigger (base):** T is the FIRST bar after the latest pullback bar P with close > EMA9 AND close > open (green).
   *Variant:* the first bar after P with close > the previous bar's high AND close > open.
6. **Time:** entry = the open of bar T+1; entry bar start in **09:33 – 14:30**; no entry on the instrument's own expiry day
   (indices: NSE bhavcopy expiry list; stocks: monthly expiry from the stock-option bhavcopy); max **2 entries per
   instrument per day** (both sides together); **one open position per instrument**.

SHORT (PUT): the exact mirror (daily close < EMA200, 15-min below EMA200 and EMA50 falling, EMA9 < 15 < 21, high ≥ EMA15
touch with no close above EMA21 + 0.1 ATR, trigger close < EMA9 and close < open / close < previous low).

## 4. Exits

**Underlying (2017–2026):** pullback low = the lowest low of bars P … T (P = the first pullback bar inside T−6 … T−1);
SL = pullback low − 0.25 × ATR(T) (short: highest high + 0.25 ATR); R = entry − SL (≤ 0 → no trade, counted);
target = entry + 2R; once any bar's high has reached entry + 1R, exit at the close of the first bar (that bar
included) that closes below EMA21; square-off at the open of the 15:15 bar; SL and target in one bar → SL first;
gaps fill at the open. Costs: index 1 point per side; stocks 2 ticks per side (scrip-master tick).

**Options (2020–2026):** ATM CE (long) / PE (short) at the entry minute, monthly expiry with ≥ 3 calendar days left
(else the next monthly = expiryCode 2), the same strike held; SL −30 %; 50 % booked at +40 %; the REST exits at the first
closed bar (entry timeframe) where the underlying closes below EMA21 (short: above) — the trail applies after the
partial only (*reading* of "rest trail"); square-off 15:15. ₹25,000 premium per trade, `charges.js` + spread: no spread
history in rollingoption → 1 % of premium per side.

## 5. Variants (the only ones) and trials

pullback band {EMA15–21 (base), EMA9–15} × trigger {close > EMA9 (base), close > previous high} × timeframe
{3-min (base), 5-min} = **8 variants**. Underlying run = 8 trials × 2 groups = 16; option run = 8 × 2 = 16. All go into
the global ledger when run.

## 6. Method

- Walk-forward per group: for each test year Y, the variant with the best PF after costs on Y−3 … Y−1 (n ≥ 30) is
  used in Y; **only out-of-sample years are reported for the decision**. Underlying test years 2020 → 2026; options
  test years 2023 → 2026 (train starts 2020).
- Random baseline, 1,000 sims: each trade replaced by a trade on a random session of the same year, same instrument,
  same entry minute, same side, SL at the same ATR multiple from entry as the real trade, the same exits and costs.
- Tables per year, per regime (STRATEGY-S3 v1 §9 tags), index vs stocks.
- Deflated Sharpe of the OOS per-trade returns with N = the global trial count at run time; PBO from walk-forward ranks.
- **PROMISING** = OOS PF after costs ≥ 1.3 AND n ≥ 100 AND OOS PF > random p95 AND positive in ≥ 70 % of test years
  (owner's four conditions; DSR reported alongside). PROMISING → MAILBOX to S1 with these exact frozen rules for
  INFO_ONLY live tracking. Else NO EDGE.
- Order: run after E2 (and E4 when the owner defines it). Report: `reports/s3/e5-ema-stack-<date>.md`, Gujarati, 8 sections.
