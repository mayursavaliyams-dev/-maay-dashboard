# Indirect news ("news making") — research 2026-11-27

Owner: some news does not name a stock but still moves it (crude → oil marketers, China → metals …). The bot should
"make" that news, the way a newsroom connects a world move to the companies it hits.

## Method (tools/indirect-news-study.js)
- 14 world drivers × 62 driver→stock links (config/indirect-links.json), written from domain knowledge first.
- Driver history: Yahoo public daily, ~11 years. India: NSE bhavcopy in data/events/events.db (2016+), raw closes,
  days with |move| > 20 % dropped (split/bonus gaps).
- Big driver day = |daily move| ≥ 1.5 × its median absolute move. India day = next NSE session (US/futures drivers)
  or the same day (USD/INR, Hang Seng — they trade during/just before the India session).
- Reaction = stock return minus the equal-weight average of all F&O stocks that day. Hit = moved the expected way.
- LEARN 2016–2022 and TEST 2023→latest must BOTH pass (n ≥ 25, hit ≥ 55 %, mean in the expected direction) → USABLE.

## Result: 22 USABLE, 13 WEAK, 27 REJECTED
| Driver | Usable stocks (TEST 2023+ hit %) | Rejected |
|---|---|---|
| Brent crude ↑ | HINDPETRO 61, BPCL 63, INDIGO 66 (down) · ONGC 59 (up) · PIDILITIND (learn only strong) | — |
| Aluminium ↑ | HINDALCO 64, NATIONALUM 63, VEDL 59 | — |
| Copper ↑ | HINDALCO 56, VEDL 57 | — |
| Hang Seng ↑ (same day) | TATASTEEL 60, JSWSTEEL 59, SAIL 62, JINDALSTEL 61, HINDALCO 64, VEDL 65, NMDC 60 | — |
| Gold ↑ | MUTHOOTFIN 58 | MANAPPURAM weak |
| Nasdaq ↑ | PERSISTENT 55, MPHASIS 60 | **INFY, TCS, WIPRO, HCLTECH, TECHM — no edge** |
| USD/INR ↑ | HCLTECH 57, TECHM 55 | INFY, BPCL, IOC |
| US pharma ETF | — | **all 7 pharma names rejected** |
| Dollar index, US 10Y, nat-gas, sugar | — | all rejected |

Surprises: the popular "Nasdaq up → Indian IT up" and "US pharma → Indian pharma" links do NOT hold after removing the
market's own move. Metals vs China and oil marketers vs crude are the strongest.
Most of the edge is in the opening gap: after the open (o2c) hit rates fall to ~55–63 %.

## Generator (tools/indirect-news.js, task Claude-Indirect-News, every 15 min Mon–Fri 06:00–15:30)
A driver beyond its threshold → one 🧠 bot-made row per linked stock (USABLE, or WEAK only when 2023+ passes) in
data/dhan-news/made-<day>.jsonl → Dhan F&O News page, 📰 chips on every panel, News Map. Labelled as an inference
from history, never as a reported fact. INFO_ONLY.

## Next
- Add drivers: iron ore, coal, steel HRC, Baltic dry, wheat/edible oil, US 2Y, Japan yen, peer results (Accenture,
  TSMC, global auto sales) — each only after the same two-period test.
- Feed world headlines (global-market RULES) into the maker: e.g. "OPEC cut" before crude actually moves.
- Score the made news live (Scorecard: correct / wrong / break-even at 15:15).
