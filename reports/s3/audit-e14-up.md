# audit-e14-up — E14 માં T2 UP = 0 કેમ? (AUDIT, re-tune નથી)

Order: CLAUDE CHAT → S3, 2026-11-24 12:10. Script `backtest-s3/audit-e14-up.js` (offline, 0 Dhan call, rules `early915/` READ-ONLY).
Data = E14 નો જ cache (`data-s3/e14`), 125 સત્ર (2026-05-25 → 11-23), 220 stocks. Raw JSON: `reports/s3/audit-e14-up.json`.

## ચુકાદો: **BUG મળ્યો નથી** → E14b rerun જરૂરી નથી

| તપાસ | પરિણામ | ✅/❌ |
|---|---|---|
| MIRROR test: 27,300 stock-દિવસ × 2 side = 54,600 સરખામણી (bars + levels ને prevClose ફરતે ઉલટાવ્યા) | A1–A7 માં સાચો ફરક **0** | ✅ symmetric |
| MIRROR ફરક 341 | 337 = `move1pct` tab (UP માં % low થી, DOWN માં % high થી માપાય છે, તેથી 1% ની નજીક જ ફરક), 3 = A7, 1 = A6 (બંને ±0.01 ની સીમા પર, float rounding) | ✅ boundary only |
| Candidate (A1–A7 + ≥2 tabs) | UP **45** · DOWN **51** | ✅ લગભગ સરખું |
| T6 (C1 વગર) trades | UP 41 · DOWN 49 | ✅ સરખું |
| C1 ચકાસી શકાય તેવા queue rows (22 દિવસ) | UP **5** · DOWN **8** | — નાનો sample |
| C1 પાસ (LONG/SHORT_BUILDUP × 2) | UP **0 / 5** · DOWN **5 / 8** | — કારણ અહીં છે |

**કારણ:** UP = 0 નું કારણ rule ની mirror bug નથી. Futures OI ફક્ત 22 દિવસ (Oct 22 → Nov 23) ચકાસી શકાયું. એ દિવસોમાં queue માં UP ના ફક્ત 5 stocks આવ્યા અને એક પણને સળંગ બે વાર LONG_BUILDUP ન મળ્યું. 5 vs 8 rows નો આંકડો નિર્ણય માટે ઘણો નાનો છે.

## 1. Funnel (125 સત્ર, દરેક stock-દિવસ, 09:29 bar પર)

| તપાસ | UP પાસ | DOWN પાસ |
|---|---|---|
| મૂલ્યાંકન | 27,300 | 27,300 |
| A1 open = low (DOWN: = high) | 2,130 | 3,352 |
| A2 LTP > R1 (DOWN: < S1) | 3,309 | 3,565 |
| A3 LTP < R2 (DOWN: > S2) | 26,371 | 26,472 |
| A4 %chg 0.5…2.5 | 7,113 | 8,013 |
| A5 RVOL ≥ 1.5 | 4,250 | 4,250 |
| A6 5m close vs EMA20 | 13,407 | 13,892 |
| A7 LTP vs VWAP | 12,196 | 15,103 |
| બધા A1–A7 | 50 | 54 |
| ≥ 2 live tabs | 2,850 | 2,919 |
| Candidate | 45 | 51 |
| Top-20 queue | 45 | 51 |
| C1 ચકાસી શકાય | 5 | 8 |
| C1 પાસ | 0 | 5 |
| C3 પાસ (queue માંથી) | 41 | 49 |

A1, A4 અને A7 DOWN બાજુ વધુ પાસ થયા. આ બજારના ડેટામાંથી આવે છે, code માંથી નહીં (mirror test તે બતાવે છે). છતાં candidate સંખ્યા લગભગ સરખી રહી.

UP C1 intervals (5): SHORT_COVERING→LONG_BUILDUP, LONG_BUILDUP→SHORT_COVERING, LONG_UNWINDING→SHORT_COVERING, LONG_BUILDUP→LONG_UNWINDING, LONG_UNWINDING→LONG_UNWINDING.
DOWN (8): SHORT_BUILDUP→SHORT_BUILDUP ×5 (પાસ), SHORT_BUILDUP→LONG_BUILDUP ×2, LONG_BUILDUP→LONG_UNWINDING ×1.

## 2. ત્રણ replay દિવસ: 20 સૌથી મોટા UP movers (09:29 %chg)

દિવસ પસંદગીનો નિયમ (પહેલેથી નક્કી): C1 ચકાસી શકાય એવા 22 દિવસમાંથી 09:29 ના median %chg પ્રમાણે સૌથી મજબૂત UP breadth વાળા 3 દિવસ.

| દિવસ | median %chg | UP queue | A1 નાપાસ | A2 | A3 | A4 | A5 | A7 | candidate |
|---|---|---|---|---|---|---|---|---|---|
| 2026-11-02 | +0.83 | 0 | 15/20 | 1 | 9 | **20** | 5 | 2 | 0 |
| 2026-11-05 | +1.34 | 2 | 10/20 | 0 | 18 | **20** | 1 | 10 | 0 |
| 2026-11-11 | +0.86 | 1 | 18/20 | 2 | 11 | 13 | 6 | 2 | 0 |

(A6 કોઈ પણ mover પર નાપાસ થયું નથી. "UP queue" = તે દિવસની queue માં આવેલા UP candidates, top-20 movers સિવાયના.)

Top movers નાપાસ થાય છે **design ને કારણે**:
- A4 ની ઉપલી સીમા 2.5% અને A3 (LTP < R2) મોટા movers ને જાણીજોઈને બહાર રાખે છે. 11-02 અને 11-05 બંને દિવસે 20 માંથી 20 movers 2.5% થી ઉપર હતા.
- A1 સંપૂર્ણ સમાનતા (`open === low`) માંગે છે. ઘણા movers માં open, low થી ફક્ત 0.01–0.3% ઉપર હતો (PHOENIXLTD 0.01%, WAAREEENER 0.01%, INDIGO 0.01%), છતાં A1 નાપાસ થયું. DOWN બાજુએ પણ આ જ કડકાઈ લાગુ પડે છે, એટલે આ bug નથી.

ઉદાહરણ (11-11): RVNL +2.43% અને BANKBARODA +2.30% માં **ફક્ત A1** નાપાસ થયું (open low થી 0.19% અને 0.78% ઉપર). BAJAJHLDNG +2.73% માં ફક્ત A4 નાપાસ થયું (2.5% થી ઉપર).

## 3. નિષ્કર્ષ

| પ્રશ્ન | જવાબ |
|---|---|
| A1–A7 / tabs માં mirror bug? | ❌ નથી (54,600 સરખામણીમાં 0 સાચો ફરક) |
| UP = 0 નું કારણ | C1: UP ના 5 testable rows માંથી 0 પાસ, DOWN ના 8 માંથી 5 પાસ. Expired futures history ન હોવાથી માત્ર 22 દિવસ ચકાસાયા. |
| S1 ને code fix? | ના, rule code સાચો છે |
| E14b rerun? | ના, bug નથી, એટલે frozen E14 verdict (NO EDGE) યથાવત્ છે |
| Design નોંધ (tuning નહીં) | A1 ની exact equality અને A4 ની 2.5% સીમા મોટા movers ને બહાર રાખે છે. બદલવું હોય તો તે નવો study ગણાય (નવી trials). |

TRIALS: આ audit એ P&L અથવા rule variant ચકાસ્યો નથી, તેથી ledger માં 0 trials ઉમેર્યા.
