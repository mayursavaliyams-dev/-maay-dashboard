# E10 પરિણામ — V0 vs V1 (STRATEGY-S3-E10, pre-registered 54154c325)

માપ: 2026-11-28 13:51 IST, `node backtest-s3/e10-agg.js <learn|oos> <V0|V1>` (data-s3/e10/out-*.json, code 1161f4bc6, ફેરફાર નહીં).
LEARN પહેલા વાંચ્યું, OOS એક જ વાર. 0 Dhan call. Option P&L = costs પછી (section 4/12, charges.js).

| Window | Variant | દિવસ | n events | resolved | precision | false % | V0 કરતાં વહેલું (median min) | option n | option PF (costs પછી) | option net ₹ |
|---|---|---|---|---|---|---|---|---|---|---|
| LEARN 2025-11-03..2026-06-30 | V0 | 161 | 109,067 | 29,515 | 0.514 | 48.6 % | — | 0 (UNDERLYING only) | — | — |
| LEARN 2025-11-03..2026-06-30 | V1 | 161 | 147,839 | 40,126 | 0.512 | 48.8 % | 4 (matched 134,673 / unmatched 13,166) | 0 (UNDERLYING only) | — | — |
| OOS 2026-07-01..11-23 | V0 | 100 | 68,521 | 17,522 | 0.520 | 48.0 % | — | 35,910 | 0.565 | −1,92,53,339 |
| OOS 2026-07-01..11-23 | V1 | 100 | 93,479 | 23,881 | 0.513 | 48.7 % | 4 (matched 84,981 / unmatched 8,498) | 49,746 | 0.545 | −2,63,04,673 |

Unresolved (દિવસના અંત સુધી ±0.5 ATR touch નહીં) ગણ્યા, precision માંથી બહાર: OOS V0 50,999 / V1 69,598.
Option data માત્ર 2026-07-28..10-19 (section 13) — option PF OOS-only.

## Gate verdict (V1, section 7 — ફેરફાર નહીં)
| શરત | મળ્યું | પાસ? |
|---|---|---|
| OOS PF costs પછી ≥ 1.3 | 0.545 | FAIL |
| n ≥ 100 | 49,746 option trades | PASS |
| random p95 કરતાં સારું | OOS હા, થોડુંક જ: V0 0.520 vs p95 0.517, V1 0.513 vs p95 0.512; Learn: V0 0.514 vs p95 0.507, V1 0.512 vs p95 0.507 (1000 draws) — PF < 1 એટલે verdict બદલાય નહીં | — |
| ≥ 70 % વર્ષ positive | option: 2026 એક જ વર્ષ, negative | FAIL |
| precision ≥ V0 | 0.513 < 0.520 (OOS) | FAIL |
| **FINAL** | | **NO EDGE** |

સાદું: V1 સિગ્નલ V0 કરતાં લગભગ 4 મિનિટ વહેલો આવે છે, પણ સાચા પડવાનો દર ~51 % (સિક્કા જેવો) અને option માં costs પછી મોટું નુકસાન. Live માં કંઈ જોડ્યું નથી.
Random baseline OOS ગણાઈ ગયો (backtest-s3/e10-baseline.js, 1000 draws, STRATEGY-S3-E10 section 16): random કરતાં થોડુંક સારું, પણ PF < 1 → NO EDGE યથાવત. Learn window baseline પણ પૂરો (161 દિવસ): random કરતાં થોડુંક સારું, verdict NO EDGE યથાવત.
