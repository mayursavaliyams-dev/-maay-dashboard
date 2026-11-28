# Deep Research — F&O Stocks Batch 2 (2026-11-16)

Portable English reference for cross-chat review. Companion to
`docs/DEEP-RESEARCH-10STOCK-2026-10-23.md` (batch 1: VEDL, KEI, BANDHANBNK,
HCLTECH, ICICIGI, AMBER, KAYNES, WAAREEENER, CIPLA, TATACONSUM).

Batch 2 = ranks 11–20 by |x| of last-6-month results events (source:
`bt-data/results-move-history.json`, built 2026-10-11, NSE bhavcopy based).
All figures below are dated; recheck before trading.

## Selection (ranks 11–20, 6-month window since 2026-05-01)

| # | Stock | Last results event | Reaction | x (vs 60-day baseline) |
|---|---|---|---|---|
| 11 | APLAPOLLO | 2026-08-01 → 08-03 | 6.71% | 8.73 |
| 12 | SRF | 2026-07-22 → 07-23 | 8.53% | 8.69 |
| 13 | PIIND | 2026-08-11 → 08-12 | 9.05% | 8.60 |
| 14 | KPITTECH | 2026-07-29 → 07-30 | 7.67% | 8.57 |
| 15 | DIVISLAB | 2026-08-01 → 08-03 | 6.57% | 8.51 |
| 16 | PFC | 2026-08-07 → 08-10 | 8.30% | 8.40 |
| 17 | HYUNDAI | 2026-07-30 → 07-31 | 8.05% | 8.20 |
| 18 | CONCOR | 2026-05-25 → 05-26 | 7.06% | 7.68 |
| 19 | ASTRAL | 2026-08-12 → 08-13 | 8.74% | 7.52 |
| 20 | CAMS | 2026-05-04 → 05-05 | 9.11% | 7.35 |

## OI snapshot (local `data/ema-scanner/iv-history/oi-2026-11-16.jsonl`, day range)

| Stock | CE OI Δ | PE OI Δ | Read |
|---|---|---|---|
| APLAPOLLO | +13% | +66% | Strong PUT-side build (or heavy hedging) |
| SRF | +48% | 0% | CALL build |
| PIIND | +43% | +5% | CALL build |
| KPITTECH | −1% | −26% | PUT unwind |
| DIVISLAB | −12% | −14% | Both unwinding (post-event?) |
| PFC | −17% | −5% | CALL unwind |
| HYUNDAI | −31% | −17% | Both unwinding |
| CONCOR | −4% | −8% | Light unwind |
| ASTRAL | +6% | −5% | Mild CALL build |
| CAMS | +11% | +5% | Mild two-sided build |

## News / catalysts found (web, collected 2026-11-16 13:54 IST)

- **APLAPOLLO** — Q1FY27: PAT ₹610 cr (+38.4% YoY), revenue ₹7,044 cr (+20.6%),
  EBITDA +28.2% (Economic Times / Reuters, Nov 5 2026). Fundamentals strong
  while PE OI builds — divergence worth watching.
- **SRF** — Q3 (Nov 13 2026, Business Standard): revenue ₹4,904 cr (+34.7% YoY),
  operating profit ₹945.9 cr (−23.5% QoQ). Margin compression = risk.
- **PIIND** — Q2 FY27 revenue ₹17,018 mn (−9% YoY), gross margin 49%
  (stockfin.ai summary, Nov 4 2026). **Board meeting 2026-11-19** (in 3 days)
  for half-year results (ET announcement). Event pending.
- **KPITTECH** — Q2 FY27: revenue +6.5% YoY; off-highway +27% YoY; passenger
  cars −8% YoY, two major client losses = 13% of revenue (stockfin.ai, Nov 3
  2026). Two investor conferences Nov 16 & 18 2026 (no new price-sensitive info).
  IT-sector weakness coverage (Business Today, Sep 23 2026).
- **DIVISLAB** — Q2 FY27 (Nov 13 2026): total income ₹3,770 cr (+32% YoY),
  PAT ₹1,127 cr (+64% YoY) (stockfin.ai). Big beat, yet OI unwinding on both
  sides — reaction already partly priced.
- **PFC** — President approved REC merger (Business Standard, Aug 17 2026).
  Q3 FY26 standalone results + **second interim dividend ₹4.10/share,
  record date 2026-11-17, payment by 04.12.2026** (stockfin.ai, Nov 4 2026).
  Ex-dividend risk into Nov 17 close.
- **HYUNDAI** — **USD 15.5 billion India investment plan 2026–2032**
  (Hyundai Motor Group official release + Bloomberg, Oct 13 2026). Major
  multi-year positive catalyst; OI unwinding suggests it is already priced.
- **CONCOR** — Record Q2 FY27 handling 1,448,379 TEUs; operating turnover
  ₹2,373 cr (stockfin.ai, Nov 10 2026). FY26: revenue +12%, NP +9%,
  container traffic +15% to 5.2M TEUs (annual report summary, Sep 4 2026).
- **ASTRAL** — **52-week low; hit 10% lower circuit** on Nov 5–6 2026 after
  Q2 results (revenue +26% YoY, PAT −5.6% YoY, dividend ₹1.50)
  (Business Today Nov 6 2026; Trendlyne: 52-wk low 1,215.50). Bearish tape.
- **CAMS** — Analyst/institutional meetings scheduled Nov 16–27 2026
  (stockfin.ai, Nov 5 2026). No single strong catalyst found; search noise
  (Infosys) excluded. **Weak coverage = low-confidence lane.**

## Scoring (evidence strength 1–10, NOT probability)

| Stock | Score | Direction | Side | Rationale (source, date) |
|---|---|---|---|---|
| APLAPOLLO | 7 | − | PUT | PE OI +66% build vs positive Q1 — OI says market hedging downside (oi-2026-11-16, ET 11-05) |
| SRF | 6 | + | CALL | CE OI +48%; revenue +34.7% but OpP −23.5% QoQ (BS 11-13) |
| PIIND | 6 | ± | WAIT | CE OI +43%; half-year results due at 11-19 board — pre-event, no-chase |
| KPITTECH | 5 | ± | WAIT | Client losses + IT weakness; no OI build (stockfin 11-03) |
| DIVISLAB | 6 | + | WAIT | +64% PAT beat but OI unwinding — move likely priced (11-13) |
| PFC | 5 | ± | WAIT | Ex-dividend 11-17; OI unwind; merger positive long-term |
| HYUNDAI | 6 | + | WAIT | $15.5B plan (10-13) big catalyst, already 5+ weeks old — no-chase |
| CONCOR | 4 | ± | WAIT | Record TEUs but OI light, no build |
| ASTRAL | 6 | − | WAIT | 52-wk low + 10% lower circuit — tape bearish; PUT side study only |
| CAMS | 4 | ± | WAIT | No catalyst, low coverage |

## Missing data (explicit)

- IV series (7-point IV checklist): `ડેટા મળ્યો નથી` — no IV files in local store
- Order-book depth pre-release changes: not in local depth ticks (batch-1
  finding)
- F&O ban / MWPL status for batch-2 names: not checked this session
- PFC dividend record-date mechanics (ex-date vs record-date): unverified,
  treat as exchange calendar item

## Open questions

1. Does APLAPOLLO's +66% PE OI build precede a correction after the Q1 beat?
2. PIIND 11-19 half-year: will the −9% YoY Q2 revenue trend continue?
3. HYUNDAI: does the $15.5B plan show up as sustained CALL OI build in
   November expiries, or fade?
4. ASTRAL: 52-week low — is the 10% lower circuit a washout or trend break?

## Files

- `data/dr-top10-batch2.json` — batch-2 pick list
- `data/dr-full-report-b2.txt` — if-this-then flow per stock
- `data/dr-oi-snapshot-b2.json` — OI snapshot (oi-2026-11-16)
- `tools/dr-10-stock-report.js` — generator (read-only)
- `docs/DEEP-RESEARCH-10STOCK-2026-11-16-BATCH2.md` — this file
