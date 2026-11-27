# E11 C-a પરિણામ — RVOL >= 1.5 trend ને વધુ સાચો બનાવે છે? (backtest only)

Pre-registration: backtest-s3/STRATEGY-S3-E11.md (frozen 11-24, data check section 6). Runner: backtest-s3/e11-run.js.
Window: 2026-11-20, 2026-11-23 (section-4 window માં C-a માટે માત્ર 2 દિવસ; relVolume ને 20 પાછલા sessions જોઈએ). 218 F&O stocks, held data/oneside-store, 0 Dhan, 0 AI.
માપ: event bar close થી +0.5 ATR પહેલાં -0.5 ATR પહેલાં (side પ્રમાણે). બંને નહીં = UNRESOLVED (precision માં નથી ગણ્યું).

| Base | n base | base precision (95% CI) | n C-a | C-a precision (95% CI) | ફેરફાર | random p95 | ચુકાદો |
|---|---|---|---|---|---|---|---|
| B1 STARTING | 166 (+287 unres.) | 65.7% (58.2–72.5) | 50 (+59) | 56.0% (42.3–68.8) | −9.7 pts | 74.4% | NOT KEPT |
| B2 RUNNING | 93 (+148 unres.) | 65.6% (55.5–74.5) | 39 (+30) | 56.4% (41.0–70.7) | −9.2 pts | 76.9% | NOT KEPT |

- C-a (RVOL >= 1.5) precision વધારતું નથી, ઘટાડે છે; n < 100; random p95 થી નીચે. Keep rule ના ત્રણેય ભાગ fail.
- Base પોતે પણ random mean (~63%) કરતાં ખાસ ઉપર નથી અને random p95 થી નીચે છે.
- B3 (EMA 9/21 5-min cross) અને C-b..C-h હજુ ચલાવ્યા નથી. C-e/C-f/C-g = NOT TESTABLE (no data).
- Option PF: ગણ્યું નથી (opt1m 4 દિવસ જ). 2 દિવસ = ખૂબ ટૂંકો span; આ "EDGE" નથી, માત્ર "NO EDGE for C-a".
- UNRESOLVED મોટું છે (~63%): ઘણા events માં દિવસના અંત સુધી ±0.5 ATR માંથી કોઈ સ્પર્શ્યું નહીં. Rule બદલ્યો નથી (no re-tuning).

## C-h — 15:00 પછી entry નહીં (same window, reports/s3/E11-Ch-result.json)
| Base | n base | base | n C-h | C-h | ફેરફાર | random p95 | ચુકાદો |
|---|---|---|---|---|---|---|---|
| B1 STARTING | 166 | 65.7% | 166 (+280 unres.) | 65.7% | 0 | 70.1% | NOT KEPT |
| B2 RUNNING | 93 | 65.6% | 93 (+140 unres.) | 65.6% | 0 | 72.6% | NOT KEPT |
- 15:00 પછીના બધા events (B1 7, B2 8) UNRESOLVED હતા, એટલે precision બદલાતું નથી. CI low base થી ઉપર નથી.

## C-d — VWAP ની સાચી બાજુ >= 90% (છેલ્લા 30 bars, kit vwapSide, reports/s3/E11-Cd-result.json)
| Base | n base | base | n C-d | C-d | ફેરફાર | random p95 | ચુકાદો |
|---|---|---|---|---|---|---|---|
| B1 STARTING | 166 | 65.7% | 128 (+232 unres.) | 64.8% (56.3–72.6) | −0.8 pts | 70.3% | NOT KEPT |
| B2 RUNNING | 93 | 65.6% | 93 (+148 unres.) | 65.6% | 0 | 73.2% | NOT KEPT |
- RUNNING events બધા પહેલેથી જ VWAP ની સાચી બાજુ પર છે, એટલે C-d કંઈ ફિલ્ટર કરતું નથી.
## C-b — NIFTY પહેલા 30 મિનિટની દિશા સાથે (09:45 પછી જ ખબર પડે, reports/s3/E11-Cb-result.json)
NIFTY દિશા: 11-20 = ઉપર (+1), 11-23 = નીચે (−1). 09:45 પહેલાંના events = check fail (look-ahead નહીં).
| Base | n base | base | n C-b | C-b | ફેરફાર | random mean / p95 | ચુકાદો |
|---|---|---|---|---|---|---|---|
| B1 STARTING | 166 | 65.7% | 61 (+173 unres.) | 78.7% (66.9–87.1) | +13.0 pts | 76.3% / 85.5% | NOT KEPT |
| B2 RUNNING | 93 | 65.6% | 40 (+114 unres.) | 75.0% (59.8–85.8) | +9.4 pts | 75.8% / 88.0% | NOT KEPT |
- precision વધે છે, પણ એ જ મિનિટ + એ જ દિશાના random stock પણ ~76% આપે છે → વધારો બજારની દિશાથી છે, stock પસંદગીથી નહીં. n < 100, ફક્ત 2 દિવસ (1 ઉપર, 1 નીચે).
## C-c — એ જ sector ના >= 5 stock એ જ બાજુ (event ની મિનિટે, પોતાના 09:15 open સામે; reports/s3/E11-Cc-result.json)
અર્થ (S3 એ નક્કી કર્યો, tune નથી કર્યો): sector = oneside/sector.js, event stock ગણાય છે. 5 થી ઓછા stock વાળા sector કદી pass ન થાય.
| Base | n base | base | n C-c | C-c | ફેરફાર | random p95 | ચુકાદો |
|---|---|---|---|---|---|---|---|
| B1 STARTING | 166 | 65.7% | 145 (+248 unres.) | 65.5% (57.5–72.8) | −0.2 pts | 70.7% | NOT KEPT |
| B2 RUNNING | 93 | 65.6% | 83 (+127 unres.) | 65.1% (54.3–74.4) | −0.5 pts | 75.8% | NOT KEPT |
- મોટા ભાગના events પહેલેથી જ sector સાથે છે (B1 87%), એટલે C-c લગભગ કંઈ ફિલ્ટર કરતું નથી.
## E11 અત્યાર સુધી: C-a, C-b, C-c, C-d, C-h = NOT KEPT. બાકી: B3 EMA 9/21 base. C-e/C-f/C-g = NOT TESTABLE.
## B3 — EMA 9/21 5-min cross base (kit lib/ema.js, prior 20 સત્ર પર warm-up; reports/s3/E11-B3-C-*-result.json)
Events: 11-20 = 701, 11-23 = 665; target/stop પહેલું (±0.5 ATR) resolved = 383. B3 base precision = 50.4% (સિક્કા જેટલું).
| Check | n | precision (95% CI) | random mean / p95 | ચુકાદો |
|---|---|---|---|---|
| C-a RVOL | 0 | — (B3 events પાસે RVOL નથી) | — | NOT COMPUTED |
| C-b NIFTY દિશા | 111 | 80.2% (71.8–86.5) | 78.1% / 84.1% | NOT KEPT |
| C-c sector | 278 | 52.9% (47.0–58.7) | 52.4% / 57.0% | NOT KEPT |
| C-d VWAP | 87 | 78.2% (68.4–85.6) | 69.8% / 77.4% | NOT KEPT (point > p95, પણ n < 100 અને CI નીચું < p95) |
| C-h 15:00 | 383 | 50.4% | 47.4% / 51.1% | NOT KEPT (કંઈ ફિલ્ટર નથી) |
- C-d B3 પર જ random p95 થી ઉપર છે — પણ 2 દિવસ, n 87: hypothesis જ, edge નહીં. વધુ દિવસ (11-25..) = અલગ labelled extension, gate નહીં.
## E11 અંતિમ (frozen window 11-20 + 11-23): B1/B2/B3 પર બધા testable checks NOT KEPT. C-e/C-f/C-g NOT TESTABLE. Option PF ગણ્યો નથી (opt1m 4 દિવસ).
