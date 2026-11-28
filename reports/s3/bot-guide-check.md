# BOT-GUIDE S3 verdict ચકાસણી (S3 review only)

ચકાસ્યું: 2026-11-28 · `docs/BOT-GUIDE.md` (built 2026-11-27T15:28Z, `tools/bot-guide-build.js`) નો "Engine શું કરે છે" ભાગ (S3 verdict) વિરુદ્ધ `reports/s3/*` + `reports/s3/TRIALS.md` + `reports/s3/strategy-status.json` (S3, 2026-11-27 07:58).
Guide નો verdict `config/strategies.json` ના `s3Status` પરથી આવે છે, એટલે એ file પણ જોઈ. નવો study નહીં, 0 Dhan call.

| engine | guide કહે છે | S3 report કહે છે | file | OK / WRONG |
|---|---|---|---|---|
| ONE-SIDE (09:30–10:00) | NO EDGE | NO EDGE: E12-01 PF 0.97, E12-02 PF 1.09, E12-03, E12-15 ONE-SIDE ALL PF 1.05; E16 H2 UP 1.06 / DOWN 1.04 | `E12b-result.md`, `E16-RESULT.json` | ✅ OK (verdict). ⚠️ `config/strategies.json` નો `s3Source` E14 EARLY 9:15 report બતાવે છે, જે ખોટો સ્રોત છે; સાચો `E12b-result.md` |
| LATE ONE-SIDE (10:00–15:00, rv ≥ 3) | NO EDGE | NO EDGE: E24 V3 n 1345, PF 1.05 (DECIDE 1.00); E12-17 PF 1.05; E16-H1 PF 1.15 | `E24-RESULT.md`, `E12b-result.md`, `E16-RESULT.json` | ✅ OK |
| LATE3 (STARTING rv ≥ 3, 10:00–14:59) | **NOT TESTED** | ટેસ્ટ થયેલું. Live window ≈ E24 V3 (10:00–15:00 rv ≥ 3) = NO EDGE. કલાક પ્રમાણે E12-04..08 માં 10, 12, 13, 14 વાગ્યાના NO EDGE અને 11 વાગ્યાનો PROMISING → S3 status "MIXED (hours 10-14 are separate lanes)" | `E24-RESULT.md`, `E12b-result.md`, `strategy-status.json` | ❌ WRONG |
| LATE11 (STARTING rv ≥ 3, 11:00–12:00) | **NOT TESTED** | ટેસ્ટ થયેલું: E12-05 = PROMISING, n 362, PF 1.31, random p95 1.09, 77% મહિના +. ફક્ત એક cell (18 માંથી 1), બીજા data પર confirm થયું નથી. (E16-H1 11:00–15:00 = NO EDGE, પણ window અલગ) | `E12b-result.md`, `strategy-status.json` | ❌ WRONG |
| EARLY 9:15 | Guide ની line માં S3 verdict નથી (ફક્ત alertsEnabled false) | NO EDGE (E14 T1–T7, UP audit માં bug નથી) | `e14-early915-2026-11-24.md`, `audit-e14-up.md` | ⚠️ ખૂટે છે (config માં NO EDGE સાચું છે, guide માં લખાયું નથી) |
| C1 | (guide માં નથી); config NOT TESTED | કોઈ S3 study નથી | — | ✅ OK |
| C3 | (guide માં નથી); config NOT TESTED | કોઈ S3 study નથી | — | ✅ OK |
| E20_NIFTY | (guide માં નથી); config **NOT TESTED** | NO EDGE: main 0.03% n 125, PF 0.61 | `E20-RESULT.md`, TRIALS line S3-E20 | ❌ WRONG (config) |
| E18_ORB | (guide માં નથી); config **NOT TESTED** | NO EDGE: all n 2026, PF 1.19, BUILD PF 0.93 | `E18-RESULT.md`, TRIALS line S3-E18 | ❌ WRONG (config) |
| E19_NOISE | (guide માં નથી); config **NOT TESTED** | NO EDGE: A n 22330, PF 0.89 | `E19-RESULT.md`, TRIALS line S3-E19 | ❌ WRONG (config) |
| RANDOM | (guide માં નથી); config BASELINE | baseline, ચુકાદો નથી | — | ✅ OK |

**સાર:** 11 engine તપાસ્યા. 5 OK, 5 WRONG (LATE3, LATE11, E20_NIFTY, E18_ORB, E19_NOISE), 1 ખૂટે છે (EARLY 9:15). ONE-SIDE નો ચુકાદો OK છે, પણ એનો સ્ત્રોત ખોટો છે.
WRONG નું કારણ: `config/strategies.json` નો `s3Status` હાથથી લખાયેલો છે અને 11-27 ના S3 `strategy-status.json` તથા E18–E24 ના પરિણામ પછી update થયો નથી.
સૂચન (S1 માટે): `s3Status` / `s3Source` ને `reports/s3/strategy-status.json` માંથી વાંચો (S3 એ file `backtest-s3/strategy-status.js` થી બનાવે છે; E18/E19/E20 નો mapping એમાં પહેલેથી છે).
