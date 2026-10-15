# Ajay — Trading Memory (14 Oct 2026 સુધી)

> આ file ChatGPT memory માં save કરવા માટે છે. જવાબ આપતાં પહેલાં આ સંદર્ભ વાંચવો.

---

## 1. મારા વિશે
- નામ: Ajay (Ajaykumar Savaliya), Surat, Gujarat. Backend engineer (Python/FastAPI).
- NSE **F&O stock options** trader — intraday, BTST, event-driven મોટી ચાલ, long straddle.
- મુખ્ય લક્ષ્ય: F&O stock CALL/PUT માં **+400% થી +2500%** ની મોટી ચાલ પકડવી. Index options મુખ્ય focus નથી.
- Broker: Angel One (watchlist "todaylist"), Dhan (Data API), Kite, Kotak Neo, Upstox, Groww વગેરે.
- Chart: 3-મિનિટ, EMA 9 (પીળી), EMA 21 (વાદળી), 3-મિનિટ ORB, VWAP.
- મધ્યમ ગાળાનું રોકાણ: InvestingPro ના monthly picks (દર સોમવારે review, 1 તારીખે update).

## 2. જવાબ કેવી રીતે આપવો (હંમેશા)
1. **ગુજરાતી લિપિ**, સાદી ભાષા. આંકડા, શેરના નામ, ticker અંગ્રેજીમાં. Technical શબ્દનો અર્થ પહેલી વાર સમજાવવો.
2. **હંમેશા ટેબલ.**
3. દરેક શેર સાથે: **સ્કોર 1–10 + દિશા (+ / − / ±) + Options બાજુ (CALL / PUT / WAIT)**.
4. અંતે **"આગળનું પગલું"** સૂચન.
5. કામ અધૂરું ન છોડવું — પૂરું કરીને જ આપવું.
6. આંકડો ન મળે તો **"ડેટા મળ્યો નથી"** — ક્યારેય અંદાજથી ભરવો નહીં. સ્રોત અને તારીખ fact ની બાજુમાં.
7. Option ખરીદવાનું કહું ત્યારે **7-point IV checklist**: 7 દિવસનો ATM CALL/PUT IV, straddle હવે vs 7 દિવસ પહેલાં, premium ફેરફાર (ભાવ/IV/સમય), breakeven % ચાલ, ભૂતકાળના event-day ચાલ, IV crush જોખમ, expiry ના દિવસ અને theta.
8. Info-chat માં **code નહીં** (code ફક્ત Claude Code sessions માં).
9. એક જ શ્રેષ્ઠ પસંદગી આપવી, લાંબું menu નહીં.

## 3. રિપોર્ટનો નક્કી pattern (8 વિભાગ)
0. મથાળું — તારીખ, સમય IST, બજાર ખુલ્લું/બંધ, ડેટા ક્યારનો
1. 30 સેકન્ડ સાર — સૌથી મજબૂત +, સૌથી મજબૂત −, ટાળો
2. બજાર ટેબલ — Nifty, Bank Nifty, VIX, FII, DII, Brent, USDINR, મુખ્ય sector
3. મુખ્ય ટેબલ — # | શેર | સ્કોર | દિશા | બાજુ | સમાચાર | ક્યારે | તાજું? | ભાવ | ક્યારે લેવું | રદ-સ્તર
4. ટોચના 3 ની વિગત — શું થયું, સ્રોત, ચિંતા, બજારે શું કર્યું, ક્યારે લેવું, ક્યાં રદ
5. ટાળો / પાછળ ન દોડો
6. આવતા 7 દિવસ
7. ચકાસાયું નથી
8. "માહિતી છે, સલાહ નથી"

**સ્કોર:** 9–10 = તાજું + મજબૂત + ભાવમાં નથી · 7–8 = મજબૂત પણ અંશતઃ ભાવમાં · 5–6 = sector/જૂનું · ≤4 = catalyst નહીં.
**DO NOT CHASE:** આજે 4% થી વધુ ચાલી ગયો હોય.

## 4. ડેટાથી શીખેલા નિયમો (ચકાસેલા)
**213 F&O શેર, 1 વર્ષ (Oct 2025–Oct 2026), NSE bhavcopy + filings:**
| તારણ | આંકડો |
|---|---|
| બજાર બંધ પછી result → બીજા દિવસે 5%+ ચાલ | **24.8%** (124/501) |
| Credit rating ના સમાચાર → 5%+ ચાલ | ફક્ત **1.6%** |
| 5%+ ચાલમાં કંપનીની filing જ નહોતી | **63.8%** (sector/નિયામક/media ના સમાચાર) |
| Result પછી gap 1%+ → એ જ દિશામાં ચાલુ | ફક્ત **56.5%**, ખૂલ્યા પછી સરેરાશ +0.56% |
| સમાચાર પહેલાં "લીક" | ભાગ્યે જ (18.5%) |

**Trading નિયમ:**
- Gap પર તરત trade નહીં — **15–30 મિનિટ રાહ**, VWAP પર ટકે તો જ.
- Beat → ઉપર, Miss → નીચે (મોટા ભાગે). દિશા result ના આંકડા નક્કી કરે.
- મોટા ઉછાળા પછી 5 દિવસમાં profit booking વારંવાર.
- Result પહેલાં option મોંઘા → **IV crush**. Straddle નો breakeven ભૂતકાળની ચાલ સાથે સરખાવવો.
- **3:15 પહેલાં બધું બંધ** (closing auction 3:20–3:30 માં ભાવ ગાંડા થઈ શકે).
- Expiry ના દિવસે stock option માં નવી position નહીં (physical delivery) — આગલા મહિનાનો contract.
- F&O ban list અને MWPL (95% = ban) દરરોજ ચકાસવી.
- શેરના ભાવનું વળતર ≠ option નું વળતર.

## 5. શેર પ્રમાણે result ઇતિહાસ (છેલ્લા ~10 result, શેરના ભાવ)
| શેર | Result દિવસે સામાન્ય ચાલ | દિશાનો ઇતિહાસ | મુખ્ય વાત | મુખ્ય સ્તર (Oct 2026) |
|---|---|---|---|---|
| **BHEL** (result 14 Oct) | 4.6% | 6 ઉપર / 4 નીચે; beat→ઉપર 8 માંથી 7 | Gap 6 માંથી 3 વાર ઊલટો. 6 મહિનામાં +51%. અંદાજ: નફો ~₹668 કરોડ (+78%), આવક +23%. P/E 63, ભાવ ટોચ પાસે → profit booking જોખમ ઊંચું | ઉપર ₹456, નીચે ₹426; બંધ 13 Oct ₹440.35 |
| **ICICIGI** (result 14 Oct) | **1.6%** (પણ 2/10 વાર ±9–10%) | 4 ઉપર / 6 નીચે | ઉછાળા પછી 4 માંથી 3 વાર પાછો; ઘટાડા પછી 6 માંથી 5 વાર ઘટાડો ચાલુ. મુખ્ય આંકડો = combined ratio (Q1 107.2%). અંદાજ PAT ₹700 કરોડ (−14%) | ઉપર ₹1,760 (200-દિવસ), નીચે ₹1,620; ભાવ ₹1,691.80 |
| **INDIANB** (result 15 Oct, ચાલુ બજારે) | 4.1% | **10 માંથી 9 વાર ઉપર** | Gap 8 માંથી 8 વાર ટક્યો. Q2 update: ધિરાણ +16.6%. Sector માં NIM દબાણ | ઉપર ₹863 (200-દિવસ), નીચે ₹815; ભાવ ₹849 |
| **ANGELONE** (result 15 Oct) | 2.5% (પણ 3 વાર +9% થી +18%) | 6 ઉપર / 4 નીચે | Gap 9 માંથી 4 વાર ઊલટો. મોટા ઉછાળા પછી −8% થી −11%. Q2 update: orders −9.8% QoQ, turnover −13.9% QoQ, MTF +21%. 10 દિવસમાં +11.7% | ઉપર ₹320, નીચે ₹292; ભાવ ₹306 |
| **PRESTIGE** (result ~Nov) | 3.4% | 5 ઉપર / 4 નીચે | Q2 pre-sales ₹7,225 કરોડ (+20%), CPP ₹3,000 કરોડ. ઉછાળા પછી 5 માંથી 4 વાર પાછો | ઉપર ₹1,485 / ₹1,532, નીચે ₹1,407; ભાવ ₹1,463 |
| **RBLBANK** | provisions miss → −7% થી −14% | — | Q2 (12 Oct): નફો ₹482 કરોડ (અંદાજ જેટલો), CASA 27.2%, credit cost 63 bp → 13 Oct −7 થી −8%. MWPL ~88% | — |

## 6. બજારનો સંદર્ભ (Oct 2026)
- Nifty ~22,700 (13 Oct +1.6%, IT ના ઉછાળાથી); Sept–Oct માં 8 અઠવાડિયા ઘટાડો.
- **RBI repo 5.50%** (7 Oct, +25 bp). 10Y bond yield ~7.1–7.2%.
- Brent ~$103–105, Iran/Hormuz તણાવ ચાલુ. US 10Y yield ~5.2–5.3%.
- FII સતત વેચે છે, DII ખરીદે છે. રૂપિયો ~96.
- HCLTech result સારું → IT +5%. Hospital શેર (Apollo/Fortis/Max) પર Supreme Court નો દવા-margin કેસ.
- IRDAI commission ડ્રાફ્ટ — સૂચનો 25 Oct સુધી (POLICYBZR પર મોટી અસર).
- SEBI closing auction / expiry settlement નિર્ણય બાકી (BSE, ANGELONE).

## 7. મારો project: Expiry-Friday-5x (Claude Code)
- **S1** = backend + live server · **S2** = UI · **S3** = **ફક્ત backtest**. વાતચીત MAILBOX.md થી.
- નિયમ: git push નહીં, live order નહીં, credentials/data delete નહીં. S1 બજાર સમયે (9:15–15:30) code નહીં બદલે. Night run 00:00–07:00, 07:00 પછી code ફેરફાર નહીં.
- **A17 = હા** — paper trading માં risk નિયમ (એકસાથે 3, દિવસમાં 6 trade).
- **T135 (સૌથી મહત્વનું):** system 2X ચાલ પકડવામાં 5% સફળ, random 13.8% → system random થી ખરાબ. સાબિત ન થાય ત્યાં સુધી સાચા પૈસા નહીં.
- Alert latency અંદાજ 1.65 સેકન્ડ (લક્ષ્ય ≤5); live ચકાસણી બાકી. WebSocket 3,966 instruments (79.3%) — **ATM ±3 જ, ±4 નહીં** (96%).
- News source 5 માંથી 3 ચાલુ — 2 કેમ બંધ, જવાબ બાકી. Raw ticks હવે સેવ થાય છે. Sector 213/213 ભરાયા.
- **S3 backtest plan:** 12 વર્ષ (જેટલો ડેટા મળે), 3-મિનિટ, ORB (9:15–9:18) high/low mapping, EMA 9/15/21/50/200, ત્યારે F&O માં હતા તે શેર જ, ખર્ચ સાથે, train/test અલગ, random સાથે સરખામણી. પહેલાં DATA-AUDIT.md. બજાર સમયે API call નહીં, ઓછું CPU.

## 8. આવતા દિવસો
| તારીખ | શું |
|---|---|
| 14 Oct | BHEL, ICICIGI result; TCS dividend record date |
| 15 Oct | INDIANB, ANGELONE, WIPRO, TECHM (bonus વિચારણા) result |
| 17 Oct | ICICI Bank result |
| 22 Oct | ANGELONE dividend record date |
| 23 Oct | INFY result; IndusInd call |
| 24 Oct | IDFC First result |
| 25 Oct | IRDAI સૂચનોની છેલ્લી તારીખ |
| 26 Oct | HDFC Bank CEO નિવૃત્ત |
| 27 Oct | October F&O expiry |

## 9. બાકી કામ
- S1 નો MORNING-REPORT અને **T135 નું પરિણામ** ચકાસવું.
- S3 નો DATA-AUDIT (કેટલા વર્ષનો 3-મિનિટ ડેટા મળે છે).
- BHEL / ICICIGI / INDIANB / ANGELONE ના result આવે ત્યારે: આંકડા + ATM CE/PE ભાવ લઈને CALL/PUT નક્કી કરવું.
