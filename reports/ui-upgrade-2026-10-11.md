# UI અપગ્રેડ રિપોર્ટ — 2026-10-11 (Steps 3, 5, 8, 9, 10)

સત્ર: S2 (UI) · કમિટ કર્યું નથી (માલિક કમિટ કરશે) · પૂરી અંગ્રેજી વિગત: `docs/232-UI-UPGRADE-REPORT.md`

ટૂંકમાં: Home પેજ હવે સાચું ઓવરવ્યૂ છે, Alerts પેજ હવે Alert Center છે, દરેક મુખ્ય ટેબલના દરેક કૉલમ પર "?" છે,
મોટાં ટેબલ ઝડપી થયાં, અને accessibility સ્કોર 86.1 થી 95.4 થયો (90 થી નીચે 72 પેજ → 0). બધું paper જ — કોઈ ઓર્ડર બટન નથી.

---

## 1. બદલાયેલાં પેજ (પહેલાં / પછી સ્ક્રીનશોટ)

ફોલ્ડર: `reports/ui/2026-10-11/` — નામ `<page>-<1440|390>-<light|dark>-<before|after>.png`

| પેજ | શું બદલાયું | સ્ક્રીનશોટ (ઉદાહરણ) |
|---|---|---|
| `home.html` | placeholder હતું → 9 લાઇવ કાર્ડ (Market, Top 5 signals, 2X/5X hits, News, Buzz, Feed health, Paper P&L, Risk, Events) + 5 સ્ટેપની tour | `home-1440-light-before.png` → `home-1440-light-after.png` |
| `alerts.html` | Alert Center: P1–P5 chip, [STOCK]/[INDEX], symbol + સમય + unread ફિલ્ટર, type પ્રમાણે mute, sound test, Outcome કૉલમ | `alerts-1440-dark-before.png` → `alerts-1440-dark-after.png` |
| `glossary.html` (નવું) | દરેક કૉલમની વ્યાખ્યા + ફોર્મ્યુલા, શોધ સાથે; rail માં Learn → Glossary | `glossary-1440-light-after.png` |
| `iv-oi-ema.html` | 38 કૉલમ પર "?", મોટું ટેબલ virtual (ઝડપી), ખાલી ટેબલ કારણ કહે છે | `iv-oi-ema-1440-light-before/after.png` |
| `stock-hl.html` | "?" બંને view માં, 2,210 rows માંથી ફક્ત ~70 એકસાથે દોરાય છે, ઝાંખા અક્ષર વાંચી શકાય તેવા | `stock-hl-1440-dark-before/after.png` |
| `move-watch.html` | "?" (અંગ્રેજી વ્યાખ્યા), `<main>` landmark, ઝાંખા અક્ષર સુધાર્યા | `move-watch-1440-dark-before/after.png` |
| `writing-board.html` | "?" દરેક કૉલમ, રજાના દિવસે બેનર "Market closed — showing 2026-10-09" | `writing-board-1440-light-before/after.png` |
| `news-diagram.html` | ટેબ છુપાયેલું હોય ત્યારે કંઈ દોરાતું નથી; Radar ટેબ પર Sankey પછી દોરાય છે | `news-diagram-1440-dark-before/after.png` |
| `chart-any.html` + ચાર્ટ ડ્રોઅર | D timeframe હવે `/api/chart/daily` (1y/2y/5y/12y), split/bonus "not adjusted" નિશાન | `chart-any-1440-light-after.png` |

## 2. ઉમેરાયેલા components (ui-kit list)

| Component | કામ |
|---|---|
| `UIKit.toast` | એક જ toast — ડેસ્કટોપ પર ઉપર-જમણે, ફોન પર ઉપર આખી પહોળાઈમાં; P1 = role=alert |
| `UIKit.fmt` | null → "—" (ક્યારેય 0 નહીં), PoP ઉપર "≥99%" (ક્યારેય 100% નહીં), ₹ ફોર્મેટ |
| `UIKit.empty` | ખાલી જગ્યા કારણ કહે: "Market closed", "IV history short (needs N days)", "Backend not mounted" |
| `UIKit.poll` | બજાર ચાલુ હોય ત્યારે 30 સેકન્ડ, બંધ હોય ત્યારે 2 મિનિટ, ટેબ છુપાય ત્યારે બંધ |
| `UIKit.batch` | ઝડપી લાઇવ અપડેટ સેકન્ડમાં વધુમાં વધુ 4 વાર દોરે |
| `UIKit.help` (`/js/ui-help.js`) | 97 શબ્દોની એક જ glossary, ટેબલ header પર "?", first-run tour |
| `UIKit.table` virtual rows | 200 થી વધુ rows હોય ત્યારે ફક્ત દેખાતી rows જ DOM માં |
| a11y floor (ui-kit) | નામ વગરના input ને તેનું જ title/placeholder નામ તરીકે; `<main>` ન હોય ત્યાં role=main |

## 3. Token drift સુધાર્યો

| Token / જગ્યા | પહેલાં | પછી | કેમ |
|---|---|---|---|
| dark `--dim` (ત્રીજા દરજ્જાના અક્ષર) | `#5a6a80` (3.2–3.6:1) | `#7a8aa1` (5.0–5.6:1) | AA 4.5:1 — એક token બદલતાં બધાં પેજ સુધર્યાં |
| light `--up-text` (લીલા અક્ષર) | `#15803d` (લીલી ટિન્ટ પર 4.49:1) | `#166534` (6.5:1) | AA |
| alerts P1 chip | literal `#ff8aa0` | token (`--down-text`) | light માં 2.1:1 હતું |
| ticker "WATCH" / "—" | `#6d7a92` / `#5a6577` | `#9aa7bd` / `#8d9ab0` | દરેક પેજ પર 3.96:1 હતું |
| stock-hl `.t .rank .off`, writing-board CW/PW/PSC chip, move-watch `.s` | `--faint` / કાચો રંગ | `--muted` / `-text` tokens | AA |

નવાં પેજ (home, glossary) માં 0 literal રંગ. બધાં v2 પેજ એક જ `ui-kit.js?v=20261011` લોડ કરે છે.

## 4. Accessibility સ્કોર (Lighthouse જેવી જ રીત; axe-core repo માં નથી)

13 audit (contrast AA, label, button/link નામ, alt, lang, title, duplicate id, role, tabindex, main landmark, focus દેખાય).
Lighthouse નો નિયમ: audit ત્યારે જ ગણાય જ્યારે 0 ભૂલ હોય.

| | પહેલાં | પછી |
|---|---|---|
| માપેલાં (પેજ × theme) | 110 | 112 |
| સરેરાશ | 86.1 | **95.4** |
| સૌથી ઓછો | 79 | **91** |
| 90 થી નીચે | 72 | **0** |
| 100 પર | — | 55 |

આ રાઉન્ડનાં પેજ — home, alerts, iv-oi-ema, stock-hl, move-watch, writing-board, glossary: light અને dark બંનેમાં 100.

## 5. Performance (headless Edge, cache વગર, 1440 px)

લક્ષ્ય: પહેલો paint 1.5 સેકન્ડથી ઓછો, પેજ JS 300 KB થી ઓછું — **પહેલાં અને પછી, બધાં પેજ લક્ષ્યમાં.**

| | પહેલાં | પછી |
|---|---|---|
| પહેલો paint (median / max) | 248 / 460 ms | 248 / 468 ms |
| પેજ JS (median / max) | 97 / 205 KB | 108 / 215 KB |
| iv-oi-ema DOM nodes | 14,861 | **5,956** |
| stock-hl contracts view | 2,210 rows બધી | **~70 દોરાય** |
| alerts DOM nodes | 6,315 | 1,622 |
| home પહેલો paint | 236 ms | 60 ms |

JS થોડું વધ્યું (~45 KB) કારણ કે toast, help, virtual rows ઉમેર્યાં — છતાં 300 KB થી ઘણું નીચે.

## 6. જાણીતી ખામીઓ (છુપાવી નથી)

1. `opt-watch.html` ની 2,982 rows (72 હજાર DOM nodes) હજુ virtual નથી — તે પેજ `UIKit.table` વાપરતું નથી.
2. 57 પેજ × theme માં એક contrast audit હજુ ફેલ છે (સ્કોર 91, એટલે 90 ઉપર) — દરેક પેજનાં પોતાનાં class; યાદી `reports/ui/2026-10-11/a11y-final.json` માં.
3. Breadth = F&O સ્ટોક પોતાના open થી ઉપર/નીચે — NSE advance/decline નહીં (bot માં એ endpoint નથી). Paper P&L માં strangle / gamma-blast / AI-agents ના ચોપડા ઉમેર્યા નથી (એકીકૃત risk module mounted નથી) — કાર્ડ પર લખ્યું છે.
4. Outcome કૉલમ "—" બતાવે છે જ્યાં day summary માં પરિણામ નથી (P3–P5, અને 15:45 પહેલાં "final નથી").
5. LOTTERY સિવાયનો type "mute" કરવો = engine માં તે rule બંધ (log પણ નહીં) — engine માં બીજો mute નથી; confirm dialog આ કહે છે.
6. `npm test`: 267/269 — બાકી 2 (estate-boundary, perf-budget) જૂની backend ખામીઓ છે, S1 ની.

## 7. Tests

* નવો `test/ui-qa.test.js` — 64/64 પાસ. ui-shell 85, ui-tokens 13, ui-links 70, ui-chart-table 41 — બધા પાસ.
* `test/ui-smoke-headless.js` (હાથેથી ચલાવવાનો): 56/56 પેજ લોડ, કોઈ નવી console ભૂલ નહીં; deep link (`?symbol=&tf=&at=`, `#chart=`) સાચી candle ખોલે છે (exact); badge / "—" / "≥99%" / toast fixture પાસ.
* S1 ની બે નવી વસ્તુઓ જોડી: `/api/chart/daily` (D timeframe, 1y/2y/5y/12y) અને રજાના દિવસે "Market closed — showing <day>" — WORKLOCK queue માં "Done".

## 8. આગળનું સૂચન (એક જ)

S1 ને alerts-engine માં "log કરો પણ toast/sound/inbox ન મોકલો" એવો સાચો per-type mute ઉમેરવા કહો, જેથી Alert Center નું Mute
બટન rule બંધ કરવાને બદલે ફક્ત અવાજ બંધ કરે; UI બાજુ `opt-watch.html` ને `UIKit.table` (virtual rows) પર મૂકો.
