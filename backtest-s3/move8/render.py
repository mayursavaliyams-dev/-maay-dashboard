"""move8 - Gujarati yearly tables (A4 landscape) of every F&O stock move >= 8%: date, stock, move, why, when public.
Reads data-s3/move8/moves8.csv -> data-s3/move8/html/Move8_<YYYY>.html (+ Move8_ALL summary); render.mjs prints PDFs.
  python backtest-s3/move8/render.py"""
import datetime as dt, html, math, os
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'move8'); OUT = os.path.join(D, 'html'); os.makedirs(OUT, exist_ok=True)
FONT = 'file:///' + os.path.join(ROOT, 'data-s3', 'bigmove12', 'fonts', 'NotoSansGujarati.ttf').replace('\\', '/')
WD = ['સોમ', 'મંગળ', 'બુધ', 'ગુરુ', 'શુક્ર', 'શનિ', 'રવિ']
E = html.escape
def isnum(x): return isinstance(x, (int, float)) and not (isinstance(x, float) and math.isnan(x))
def sg(x): return '—' if not isnum(x) else f"{x:+.2f}%"
def txt(x): return '—' if x is None or (isinstance(x, float) and math.isnan(x)) else E(str(x))
CSS = f"""@font-face{{font-family:NotoGu;src:url('{FONT}')}} @page{{size:A4 landscape;margin:8mm}}
body{{font-family:NotoGu,'Nirmala UI',sans-serif;font-size:8.2pt;color:#1b1b1b;margin:0}} h1{{font-size:16pt;margin:0 0 3px}} h2{{font-size:11.5pt;margin:8px 0 3px}}
table{{border-collapse:collapse;width:100%}} th,td{{border:0.5px solid #aaa;padding:2px 3px;vertical-align:top;text-align:left}} th{{background:#eceff3}}
thead{{display:table-header-group}} tr{{page-break-inside:avoid}} .n{{text-align:right;white-space:nowrap}} .up{{color:#0a6b2d;font-weight:600}} .dn{{color:#b01f1f;font-weight:600}}
.mut{{color:#555;font-size:7.4pt}} .tech td{{color:#888}} .kpi{{display:grid;grid-template-columns:repeat(6,1fr);gap:5px;margin:5px 0}} .kpi div{{border:0.6px solid #999;padding:3px 6px;border-radius:3px}} .kpi b{{font-size:12pt;display:block}}"""
CONF_ORDER = ['પાકું', 'સંભવિત', 'નબળું', 'નથી', 'સાચી ચાલ નથી']

def table(rows):
    H = ["<table><thead><tr><th>તારીખ</th><th>શેર</th><th>ચાલ</th><th>કારણનો પ્રકાર</th><th>કારણ (NSE/BSE filing / બજાર / સેક્ટર)</th><th>પ્રથમ જાહેર (IST)</th><th>NIFTY</th><th>સેક્ટર index</th><th>ભરોસો</th></tr></thead><tbody>"]
    for r in rows.itertuples():
        d = dt.date.fromisoformat(r.date)
        H.append(f"<tr class='{'tech' if r.confidence == 'સાચી ચાલ નથી' else ''}'><td class=n>{d:%d/%m/%y}<br><span class=mut>{WD[d.weekday()]}</span></td>"
                 f"<td><b>{E(r.symbol)}</b><br><span class=mut>{txt(r.industry)}</span></td><td class='n {'up' if r.movePct > 0 else 'dn'}'>{sg(r.movePct)}</td>"
                 f"<td>{txt(r.reasonType)}</td><td>{txt(r.reason)}{'<br><span class=mut>સાથે ચાલેલા: ' + E(str(r.peersSameDay)) + '</span>' if isinstance(r.peersSameDay, str) else ''}</td>"
                 f"<td class=n>{txt(r.firstPublicIST)}<br><span class=mut>{txt(r.timing)}</span></td><td class=n>{sg(r.nifty)}</td>"
                 f"<td class=n>{sg(r.sectorIndexPct)}<br><span class=mut>{txt(r.sectorIndex)}</span></td><td>{txt(r.confidence)}</td></tr>")
    return ''.join(H) + '</tbody></table>'

def summary(O, title):
    ok = O[O.confidence != 'સાચી ચાલ નથી']
    H = [f"<h1>{E(title)}</h1><div class=mut>NSE F&O શેર · એક દિવસમાં બંધ ભાવ ≥ 8% ઉપર કે નીચે · સ્ત્રોત: NSE cash bhavcopy (prevClose = NSE adjusted), NSE + BSE corporate announcements, NSE corporate actions, ind_close_all · સમય IST · આગાહી નથી</div>"]
    H.append("<div class=kpi>" + ''.join(f"<div>{a}<b>{b}</b></div>" for a, b in [('કુલ ચાલ ≥ 8%', len(ok)), ('ઉપર / નીચે', f"{(ok.movePct > 0).sum()} / {(ok.movePct < 0).sum()}"),
        ('કંપનીના સમાચાર પહેલાં', (ok.reasonType == 'કંપનીના સમાચાર (ચાલ પહેલાં)').sum()), ('આખું બજાર', (ok.reasonType == 'આખું બજાર').sum()),
        ('સેક્ટર ચાલ', (ok.reasonType == 'સેક્ટર ચાલ').sum()), ('કારણ મળ્યું નથી', (ok.reasonType == 'NSE/BSE પર કારણ મળ્યું નથી').sum())]) + "</div>")
    t = ok.reasonType.value_counts(); c = ok[ok.category.notna()].category.value_counts()
    H.append("<table style='width:60%'><tr><th>કારણનો પ્રકાર</th><th>ચાલ</th><th>%</th></tr>" + ''.join(f"<tr><td>{E(k)}</td><td class=n>{v}</td><td class=n>{100 * v / len(ok):.0f}%</td></tr>" for k, v in t.items()) + "</table>")
    if len(c): H.append("<div class=mut>Filing નો પ્રકાર: " + ', '.join(f"{E(k)} {v}" for k, v in c.items()) + f" · TECH બાકાત {(O.confidence == 'સાચી ચાલ નથી').sum()}</div>")
    top = ok.reindex(ok.movePct.abs().sort_values(ascending=False).index).head(10)
    H.append("<h2>સૌથી મોટી 10 ચાલ</h2>" + table(top))
    return H

def main():
    O = pd.read_csv(os.path.join(D, 'moves8.csv'), encoding='utf-8-sig')
    head = f"<html><head><meta charset=utf-8><style>{CSS}</style></head><body>"
    for y, g in O.groupby('year'):
        H = [head] + summary(g, f"{y}: F&O શેરમાં 8%+ ની દરેક ચાલ — ક્યારે અને કેમ")
        H.append("<h2 style='page-break-before:always'>આખી યાદી (તારીખ પ્રમાણે)</h2>" + table(g.sort_values(['date', 'movePct'])))
        H.append(f"<div class=mut>બનાવ્યું {dt.datetime.now():%Y-%m-%d %H:%M} IST · backtest-s3/move8 · ભરોસો: પાકું = ચાલ પહેલાંના 18 કલાકમાં કંપનીની NSE/BSE filing; સંભવિત = સત્ર દરમિયાનની filing / આખું બજાર (NIFTY ≥ 3%) / સેક્ટર (≥ 3 બીજા F&O શેર ≥ 4% અથવા સેક્ટર index ≥ 3%); નબળું = જૂની કે પછીની filing; નથી = NSE/BSE પર કંઈ નહીં (media તપાસ બાકી).</div></body></html>")
        open(os.path.join(OUT, f'Move8_{y}.html'), 'w', encoding='utf8').write('\n'.join(H))
    H = [head] + summary(O, "12 વર્ષ (Sep-2014 → Nov-2026): F&O શેરમાં 8%+ ની ચાલ — સાર")
    ok = O[O.confidence != 'સાચી ચાલ નથી']
    yt = ok.groupby('year').reasonType.value_counts().unstack(fill_value=0)
    H.append("<h2>વર્ષ પ્રમાણે</h2><table><tr><th>વર્ષ</th><th>કુલ</th>" + ''.join(f"<th>{E(c)}</th>" for c in yt.columns) + "</tr>" +
             ''.join(f"<tr><td>{y}</td><td class=n>{int(r.sum())}</td>" + ''.join(f"<td class=n>{int(v)}</td>" for v in r) + "</tr>" for y, r in yt.iterrows()) + "</table>")
    top = ok.symbol.value_counts().head(20)
    H.append("<h2>સૌથી વધુ 8%+ ચાલ આપનારા 20 શેર</h2><div>" + ' · '.join(f"{E(k)} {v}" for k, v in top.items()) + "</div></body></html>")
    open(os.path.join(OUT, 'Move8_ALL.html'), 'w', encoding='utf8').write('\n'.join(H))
    print('years', O.year.nunique())
if __name__ == '__main__': main()
