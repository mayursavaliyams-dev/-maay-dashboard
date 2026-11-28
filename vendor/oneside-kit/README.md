# One-Side Kit (v1.0.1, 19 Nov 2026)

**શું છે:** NSE F&O સ્ટોક (અને તેના options) માં "એક દિશામાં સતત ચાલ" વહેલી પકડવા માટેનો તૈયાર code.
ફક્ત ગણતરી (pure functions) છે: કોઈ broker call નહીં, કોઈ order નહીં, `.env` ને અડતો નથી.
Live bot અને backtest બંને આ **એક જ** code વાપરે, એટલે live અને backtest ના આંકડા સરખા આવે.

## અંદર શું છે
| File | કામ |
|---|---|
| `lib/bars.js` | 1-min → 3/5-min candles, VWAP, IST સમય |
| `lib/features.js` | ATR14, noise band, KER, pullback, VWAP side, HH/HL, R², relative volume |
| `lib/score.js` | Continuous Move Score 0–10 + STARTING → RUNNING → TIRING → ENDED |
| `lib/options.js` | Contract નામ (broker format), ATM, X from low, OI quadrant, volume spike, options confirm |
| `lib/combos.js` | C1 In-Play ORB, C3 One-Side + Options Confirm (STRATEGY-S3-E9 મુજબ) |
| `lib/verifier.js` | અલગ code થી ફરી ગણતરી + ચકાસણી → VERIFIED / UNVERIFIED |
| `lib/instruments.js` | Dhan instrument master → 218 સ્ટોક, expiry, ATM±3 ladder (security_id સાથે) |
| `lib/ema.js` | EMA + cross trigger price (cross થાય તે ભાવ અગાઉથી) |
| `lib/stats.js` | Wilson CI, PF, drawdown, random baseline, Strategy Board label |
| `docs/API.yaml` | બધાં APIs નો ચોક્કસ shape |
| `docs/INTEGRATION.md` | Main chat એ bot માં કેવી રીતે જોડવું |
| `docs/DATA-SOURCES.md` | કયો ડેટા ક્યાંથી |
| `STRATEGY-S3-E9.md` | S3 નો freeze કરેલો backtest નિયમ |
| `MASTER-PROMPT.md` | S1 માં પહેલો paste કરવાનો prompt |
| `EARLY-915-PROMPT.md` | S1 માં બીજો paste કરવાનો prompt (09:15–09:30 EARLY 9:15) |
| `test/` | 20 tests (synthetic ડેટા) |
| `tools/bench.js`, `tools/fullday.js` | સમય માપ: એક મિનિટ / આખો દિવસ (દર મિનિટ) |
| `tools/daily/` | રોજનો One-Side report, 6 મહિનાનો backtest, strategy matrix, NSE bhavcopy + news fetch (6 tests) |
| `tools/research/` | Claude ના 18–19 Nov ના research scripts |
| `docs/EMA-BACKTEST-60D.md`, `docs/STRATEGY-MATRIX-19D.md`, `docs/SUMMARY-19D.md`, `docs/LEARNING-2026-11-18.md` | સાચા ડેટા પરના પરિણામ |

## ચકાસણી
`npm test` → 26/26 pass (kit 20 + daily 6). Test માં: trend day RUNNING સુધી પહોંચે, chop day ન પહોંચે,
no-repaint, incremental = batch, ખૂટતો ડેટા null રહે (0 નહીં), verifier 8 પ્રકારની ખોટી માહિતી પકડે.

## સમય (આ cloud machine પર માપેલું)
218 સ્ટોક + 3,052 contracts, આખો દિવસ 374 મિનિટ: દર મિનિટે સરેરાશ 0.16 સેકન્ડ, સૌથી વધુ 0.26 સેકન્ડ. 1 સેકન્ડથી વધુ: 0 વખત.

## મર્યાદા (સાચી વાત)
- Tests synthetic ડેટા પર છે. સાચા NSE ડેટા પર ચોકસાઈ S3 નો E9 backtest જ કહેશે.
- Thresholds અને weights પહેલેથી નક્કી (pre-registered) છે, ડેટા પર fit કરેલા નથી.
- Side હંમેશાં WAIT (INFO_ONLY) રહેશે, જ્યાં સુધી backtest PROMISING ન કહે.
