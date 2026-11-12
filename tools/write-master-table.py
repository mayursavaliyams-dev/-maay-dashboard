import csv

rows = [
["CANDIDATE","1","TATAPOWER","Q2 FY27 PAT +32.7% group / +48.6% attr; Kleros caution; Shirwata 11871cr approval","NEW","11Nov 17:16 BSE / 17:31 media / 18:00 call","Positive","8","0.00% FRESH","IV39.9 strd5.82 CE11.4 PE9.5","Clear","First reaction 12Nov"],
["CANDIDATE","2","KALYANKJIL","Q2 FY27 PAT +64% 427.1cr; rev+31.5%; debt-zero","NEW","10Nov filing (time unverified)","Positive","7","+8.35% (611 to 662)","IV52.2 strd7.61 PE520@0.90","Clear","AFTER/extended - chase risk"],
["CANDIDATE","3","COCHINSHIP","Q2 FY27 PAT -50% 53.77cr; shipbuilding loss 6.08cr; OPM8vs15; 3rs div rec16Nov","NEW","10Nov board (time unverified)","Negative","7","-6.86% (1290 to 1201.5)","IV43.3 strd6.33 PE920@0.85","Clear","AFTER/extended; IV crush"],
["CANDIDATE","4","PNB","Q2 beat + PSU-bank momentum OLD; 12Nov CPI beta","OLD+UPDATE","26-28Oct OLD; CPI 12Nov16:00","Mixed","5","+5.08% (132.17 to 138.89)","IV36 strd5.26 putOI+25.1%","Clear","Target hit - avoid chase"],
["CANDIDATE","5","JUBLFOOD","Q2 PAT -42.6% 111.58cr(06Nov); 09Nov OI+23.8%; 11Nov reversal","OLD+UPDATE","06Nov post-close","Two-way","5","+2.66% (428.5 to 439.9)","IV35 strd5.16 OI-1.2M squaring","Clear","REVERSING; re-shorting risk"],
["12NOV-RES","1","IDEA","Q2 expected loss ~5356cr ESTIMATE; ARPU~180","SCHEDULED","12Nov board","Two-way","6","+1.18% flat","CE13@0.43 PE12@0.15 lot71475","Clear","Surprise vs est=4-5%"],
["12NOV-RES","2","MANAPPURAM","Q2+dividend; highest IV build +15.1","SCHEDULED","12Nov board","Two-way","6","-0.73%","CE/PE~14.6 strd9.05","Near-ban 87.3% recheck","Heaviest event premium"],
["12NOV-RES","3","BDL","Q2 defence result","SCHEDULED","12Nov board","Two-way","5","-0.83%","PE860@0.90 thin strd8.01","Clear","Defence beta(Cochin-7%)"],
["12NOV-RES","4","HAL","Q2 defence result","SCHEDULED","12Nov board","Two-way","5","-1.20%","No cheap-OTM band(ATM high)","Clear","Defence beta"],
["12NOV-RES","5","AMBER","Q2; base Q2FY26 LOSS 32.14cr; Q1FY27 PAT3.09cr","SCHEDULED","12Nov board","Two-way","6","-0.77%","Low-base 2-way strd8.99 IV61.3","Clear","Loss-to-profit=big%"],
["12NOV-RES","6","OIL","Q2+soft crude (Q2FY26 PAT-25%)","SCHEDULED","12Nov board","Two-way","4","n/a","PE390@1.00 strd5.76","Clear","Commodity day-move"],
["12NOV-RES","7","PAGEIND","Q2+2nd div; preview rev+14 PAT+8; call 16:00 POST-CLOSE","SCHEDULED","12Nov board; call16:00","Two-way","5","n/a","CE835 PE1346 high prem","Clear","Reaction 13Nov"],
["12NOV-RES","8","POWERINDIA","Q2(Hitachi Energy India); call 18:00-19:00 POST-CLOSE","SCHEDULED","12Nov board; call18-19h","Two-way","5","n/a","Highest IV61.9 strd9.02","Clear","Reaction 13Nov"],
["12NOV-RES","9","ALKEM","Q2; base Q2FY26 PAT 779.6cr HIGH; Q1FY27 521.49cr","SCHEDULED","12Nov board","Two-way","4","n/a","Largest IV build+14.6 strd6.55","Clear","High base caps%"],
["12NOV-RES","10","NMDC","Q2; base Q2FY26 PAT 1683cr +41% HIGH","SCHEDULED","12Nov board","Two-way","4","n/a","CE75@0.96 PE68@0.70 liquid pair","Clear","Iron-ore beta"],
["12NOV-RES","11","RVNL","Q2 (2nd notice - verify)","SCHEDULED","12Nov board","Two-way","4","n/a","CE260@0.69 PE180@0.88 strd8.27","Clear","Check 12vs13 dup"],
["EX-DIV","1","ONGC","ex-div 12Nov 8rs ~3.4% of 234ref","SCHEDULED","12Nov 09:15 pre-known","Mechanical","4","n/a","PE225@0.77 cheapest put","Clear","<4-12% unless crude shock"],
["EX-DIV","2","HUL","ex-div 12Nov 19rs ~0.95%","SCHEDULED","12Nov 09:15","Mechanical","2","n/a","Below band","Clear","Small"],
["EX-DIV","3","GODFRYPHLP","ex-div 12Nov 10rs ~0.56%","SCHEDULED","12Nov 09:15","Mechanical","2","n/a","Below band","Clear","Small"],
["EX-DIV","4","BAYERCROP","ex-div 12Nov 90rs ~2.77% of 3246","SCHEDULED","12Nov 09:15","Mechanical","3","n/a","Below band","Check F&O","Yield small"],
["MACRO","1","India CPI","Oct CPI 12Nov 16:00 post-close","SCHEDULED","12Nov 16:00","Two-way","5","n/a","13Nov rate-beta banks/NBFC/auto","n/a","Print vs est=13Nov driver"],
["MACRO","2","India WPI","16Nov 12:00","SCHEDULED","16Nov 12:00","Two-way","3","n/a","Commodity/infra beta","n/a","Minor"],
["13NOV","1","INOXWIND","Q2 small-cap high-IV; near-ban 82.2% MWPL","SCHEDULED","13Nov board","Two-way","6","n/a","CE75@0.70 PE60@0.81 strd9.03 lot6400","Near-ban recheck 13Nov","Check ban before fresh"],
["13NOV","2","ABB","Q2","SCHEDULED","13Nov board","Two-way","3","n/a","Strd6.96","Clear","Order beta"],
["13NOV","3","EICHERMOT","Q2","SCHEDULED","13Nov board","Two-way","3","n/a","Strd5.19","Clear","EV mix"],
["13NOV","4","GRASIM","Q2","SCHEDULED","13Nov board","Two-way","3","n/a","Strd4.76 lowest IV","Clear","Cement beta"],
["13NOV","5","TMPV","Q2 (Tata Motors PV)","SCHEDULED","13Nov board","Two-way","4","n/a","Strd6.61","Clear","Car volumes"],
["16NOV","1","KAYNES","Q2 board 14Nov SAT->reaction16Nov; BANNED 09Nov file","SCHEDULED+BAN","14Nov board;16Nov react","Two-way","5","+2.42% 11Nov","PE spread66.6% illiquid","BANNED recheck","No fresh F&O till verified"],
["16NOV","2","ASHOKLEY","Q2+div board 14Nov SAT->reaction16Nov ex-div","SCHEDULED+EXDIV","14Nov board;16Nov react","Two-way","4","n/a","Strd6.5","Clear","Ex-div+result same day"],
["16NOV","3","COCHINSHIP","3rs div record date","SCHEDULED","16Nov","n/a","2","n/a","Below band","Clear","Small mechanical"],
["OI-BUILD","1","IDEA","Total OI+206M vs09Nov (CE+11.2 PE+9.8)","OBSERVATION","11Nov15:30","Two-way","n/a","n/a","NOT insider proof","Clear","12Nov result settles"],
["OI-BUILD","2","IRFC","CE+50.1% day total+37M - no event","UNEXPLAINED","11Nov15:30","Unknown","n/a","n/a","Observation only","Clear","Watch 12Nov trigger"],
["OI-BUILD","3","TATAPOWER","CE+73.8% day = pre-result build","OBS+EVENT","11Nov15:30","Bullish build","n/a","n/a","NOT foreknowledge proof","Clear","Consistent w 17:16 beat"],
["OI-BUILD","4","BPCL","CE+132.4% day - no event","UNEXPLAINED","11Nov15:30","Unknown","n/a","n/a","Observation only","Clear","Watch for order/val"],
["OI-BUILD","5","NMDC","Total+23M (CE+27.6 PE+21.8)=12Nov 2-way","OBS+EVENT","11Nov15:30","Two-way","n/a","n/a","Position build","Clear","12Nov result settles"],
["REJECTED","1","IREDA","7-session momentum OLD; 11Nov PAUSED +0.59%","OLD/EXTENDED","19Oct OLD","n/a","n/a","+0.59%","AVOID CHASING","Clear","No new fact"],
["REJECTED","2","PSU-banks","UNIONBANK/PNB/BANKINDIA/BANKBARODA/INDIANB/CANBK = OLD Q2 26-28Oct","OLD/EXTENDED","26-28Oct","n/a","n/a","Moved","AVOID CHASING","Clear","12Nov CPI re-beta"],
["REJECTED","3","Pharma","DIVISLAB/MANKIND/GLENMARK = Nifty Pharma 52wk high +27%YTD","OLD/EXTENDED","Ongoing","n/a","n/a","DIVISLAB-2.31% pause","AVOID CHASING","Clear","Sector momentum"],
["REJECTED","4","ABCAPITAL","User Q: news? NSE feed 09-10Nov=2 routine debt notes;11-12Nov 0; -2.2% UNEXPLAINED; PE OI+5.1%=hedge","UNEXPLAINED","No verified news","Unknown","n/a","-2.2% (401.65 to 395)","IV28.3 PCR1.1 lot3100","Clear","WAIT - no event basis"],
["REJECTED","5","TATASTEEL/MPHASIS","09Nov -2.81/-2.73 sector drag; 11Nov steel+2.19 OI-13.8M=covering","COVERING","Sector beta","n/a","n/a","+2.19% steel","No fresh catalyst","Clear","Nothing scheduled"],
["17-18NOV","1","(all)","656-row NSE calendar: 17-18Nov=ZERO F&O names","CONFIRMED GAP","verified 11Nov","n/a","n/a","n/a","Quiet week - empty calendar","n/a","Next=orders/court/RBI4Dec"],
["BAN","1","KAYNES","09Nov NSE mirror=only in-ban 84.5%MWPL","BAN 09-Nov file","09Nov trade-date","n/a","n/a","n/a","11-16Nov UNVERIFIED","BANNED","Recheck every pre-open"],
]

out = "reports/fno-master-table-20261112.csv"
with open(out, "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["Section","Rank","Symbol","Event/DataPoint","Label","TimeIST","Direction","Impact","11NovMove","OptionNote(exp11-23)","Ban","Status/Next"])
    w.writerows(rows)
print("saved:", out, "| data rows:", len(rows))
