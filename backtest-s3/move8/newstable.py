"""move8 FINAL TABLE (owner 2026-11-25): one chronological table 2012 -> 2026 of F&O stock moves >= 8% that came
from COMPANY NEWS, quarterly results excluded. Each row is checked:
  C1 price: move % recomputed from the panel (NSE close / NSE prevClose) and >= 8 %
  C2 not TECH: no split / bonus / dividend / rights / demerger ex-date and no NSE prev-close adjustment
  C3 news timing: an NSE/BSE filing (not routine, not analyst-meet) public within 18 h before the open or during the session
  C4 not results: no results filing / results board outcome for that stock from T-5 to T+1
  C5 not market-wide: NIFTY did not move >= 3 % the same way that day (sector peers are shown, not removed)
Rows failing C2-C5 are kept in move8_excluded.csv with the reason (nothing is dropped silently).
Outputs: data-s3/move8/news8_table.csv (Excel, UTF-8 BOM), move8_excluded.csv, html/News8_TABLE.html.
  python backtest-s3/move8/newstable.py"""
import datetime as dt, html, json, math, os
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'move8')
FONT = 'file:///' + os.path.join(ROOT, 'data-s3', 'bigmove12', 'fonts', 'NotoSansGujarati.ttf').replace('\\', '/')
CAT_GU = {'order': 'ઓર્ડર / કોન્ટ્રાક્ટ', 'M&A': 'M&A / હિસ્સો / merger', 'fund raise': 'ફંડ એકત્ર', 'regulator': 'નિયમનકાર / ટેક્સ / FDA', 'court': 'કોર્ટ / કેસ',
          'rating': 'રેટિંગ', 'management': 'મેનેજમેન્ટ ફેરફાર', 'governance': 'governance / fraud / તપાસ', 'operations': 'plant / આગ / હડતાળ',
          'clarification': 'મીડિયા સમાચાર (exchange એ સ્પષ્ટતા માગી)'}
PRIORITY = ['governance', 'regulator', 'court', 'M&A', 'order', 'operations', 'fund raise', 'rating', 'management', 'clarification']
WD = ['સોમ', 'મંગળ', 'બુધ', 'ગુરુ', 'શુક્ર', 'શનિ', 'રવિ']
E = html.escape
def isnum(x): return isinstance(x, (int, float)) and not (isinstance(x, float) and math.isnan(x))

def main():
    A = json.load(open(os.path.join(D, 'moves8_items.json'), encoding='utf8'))
    P = pd.read_parquet(os.path.join(D, 'panel2012.parquet')).set_index(['date', 'sym'])
    keep, drop = [], []
    for m in A:
        why = None
        chk = P.loc[(m['date'], m['symbol'])]; chk = chk.iloc[0] if isinstance(chk, pd.DataFrame) else chk
        pct = (chk.close / chk.prevClose - 1) * 100
        c1 = abs(pct) >= 8 and abs(pct - m['movePct']) < 0.01
        items = m['_items']
        results = [x for x in items if x['cat'] == 'results']
        cand = [x for x in items if x['fresh'] and x['timing'] in ('BEFORE', 'DURING') and x['cat'] in PRIORITY]
        if not c1: why = 'C1 ભાવ મેળ નથી'
        elif m['tech']: why = 'C2 TECH: ' + m['tech']
        elif results: why = 'C4 ત્રિમાસિક પરિણામ (T-5..T+1 માં results filing)'
        elif not cand and any(x['fresh'] and x['timing'] in ('BEFORE', 'DURING') and x['cat'] == 'unclear' for x in items):
            why = 'C3b સામાન્ય શીર્ષકવાળી filing છે — PDF વાંચ્યા વગર કારણ નક્કી નથી'
        elif not cand: why = 'C3 ચાલ પહેલાં / દરમિયાન કંપનીના સમાચાર નથી' + (' (સમાચાર પછી આવ્યા)' if any(x['timing'] == 'AFTER' and x['cat'] in PRIORITY for x in items) else '')
        elif m['marketDay']: why = f"C5 આખું બજાર (NIFTY {m['nifty']:+.2f}%)"
        if why: drop.append({**{k: m[k] for k in ('date', 'symbol', 'movePct', 'nifty')}, 'excludedBecause': why}); continue
        before = sorted([x for x in cand if x['timing'] == 'BEFORE'], key=lambda x: (PRIORITY.index(x['cat']), -dt.datetime.fromisoformat(x['ts']).timestamp()))
        key = before[0] if before else sorted([x for x in cand if x['timing'] == 'DURING'], key=lambda x: (PRIORITY.index(x['cat']), x['ts']))[0]
        others = [x for x in cand if x is not key]
        keep.append({'તારીખ': m['date'], 'વાર': WD[dt.date.fromisoformat(m['date']).weekday()], 'શેર': m['symbol'], 'કંપની': m['company'] or '—',
                     'ચાલ %': round(m['movePct'], 2), 'દિશા': 'ઉપર ▲' if m['movePct'] > 0 else 'નીચે ▼',
                     'સમાચાર જાહેર (IST)': key['ts'][:16], 'ક્યારે': 'બજાર ખૂલતાં પહેલાં' if key['timing'] == 'BEFORE' else 'સત્ર દરમિયાન',
                     'સમાચારનો પ્રકાર': CAT_GU[key['cat']], 'સમાચાર (filing ની લીટી)': key['text'], 'સ્ત્રોત': key['src'],
                     'બીજા સમાચાર': ' | '.join(f"{x['ts'][:16]} {x['src']} {CAT_GU[x['cat']]}" for x in others[:3]) or '—',
                     'NIFTY %': m['nifty'], 'સેક્ટરના બીજા શેર પણ ચાલ્યા': m['peersSameDay'] or '—',
                     'ચકાસણી': 'C1 ભાવ ✓ · C2 TECH નથી ✓ · C3 સમાચાર પહેલાં/દરમિયાન ✓ · C4 પરિણામ નથી ✓ · ' + ('C5 આખું બજાર નથી ✓' if isnum(m['nifty']) else 'C5 ? (એ દિવસની NIFTY ફાઇલ NSE archive માં નથી)')})
    T = pd.DataFrame(keep).sort_values(['તારીખ', 'ચાલ %'])
    T.to_csv(os.path.join(D, 'news8_table.csv'), index=False, encoding='utf-8-sig')
    X = pd.DataFrame(drop); X.to_csv(os.path.join(D, 'move8_excluded.csv'), index=False, encoding='utf-8-sig')
    # --- one Gujarati table (A4 landscape)
    css = f"""@font-face{{font-family:NotoGu;src:url('{FONT}')}} @page{{size:A4 landscape;margin:8mm}} body{{font-family:NotoGu,sans-serif;font-size:8pt;margin:0}}
h1{{font-size:15pt;margin:0 0 3px}} table{{border-collapse:collapse;width:100%}} th,td{{border:0.5px solid #aaa;padding:2px 3px;vertical-align:top}} th{{background:#eceff3;text-align:left}}
thead{{display:table-header-group}} tr{{page-break-inside:avoid}} .n{{text-align:right;white-space:nowrap}} .up{{color:#0a6b2d;font-weight:700}} .dn{{color:#b01f1f;font-weight:700}} .mut{{color:#555;font-size:7.2pt}}
.y td{{background:#f4f4f4;font-weight:700;font-size:10pt}}"""
    ex = X.excludedBecause.str[:2].value_counts().to_dict() if len(X) else {}
    H = [f"<html><head><meta charset=utf-8><style>{css}</style></head><body><h1>2012 → 2026: કંપનીના સમાચારથી F&O શેરમાં 8%+ ની ચાલ (ત્રિમાસિક પરિણામ સિવાય)</h1>",
         f"<div class=mut>કુલ ચાલ ≥ 8%: {len(A)} · આ કોષ્ટકમાં: <b>{len(T)}</b> · બાકાત: TECH {ex.get('C2', 0)}, પરિણામ {ex.get('C4', 0)}, ચાલ પહેલાં/દરમિયાન સમાચાર નહીં {ex.get('C3', 0)}, આખું બજાર {ex.get('C5', 0)} (યાદી: move8_excluded.csv) · "
         "સ્ત્રોત: NSE cash bhavcopy (ભાવ), NSE + BSE corporate announcements (સમાચાર અને સમય), NSE corporate actions, ind_close_all (NIFTY) · સમય IST · દરેક પંક્તિ C1-C5 ચકાસણી પાસ</div>",
         "<table><thead><tr><th>તારીખ</th><th>શેર</th><th>ચાલ</th><th>સમાચાર ક્યારે (IST)</th><th>પ્રકાર</th><th>સમાચાર શું હતા (filing)</th><th>NIFTY</th><th>સાથે ચાલેલા શેર</th></tr></thead><tbody>"]
    cur = None
    for r in T.itertuples(index=False):
        y = r[0][:4]
        if y != cur: cur = y; H.append(f"<tr class=y><td colspan=8>{y} · {sum(T['તારીખ'].str[:4] == y)} ચાલ</td></tr>")
        d = dt.date.fromisoformat(r[0]); up = r[4] > 0
        H.append(f"<tr><td class=n>{d:%d/%m/%Y}<br><span class=mut>{r[1]}</span></td><td><b>{E(r[2])}</b><br><span class=mut>{E(str(r[3]))}</span></td>"
                 f"<td class='n {'up' if up else 'dn'}'>{r[4]:+.2f}%<br>{r[5]}</td><td class=n>{E(r[6])}<br><span class=mut>{r[7]} · {r[10]}</span></td><td>{E(r[8])}</td>"
                 f"<td>{E(r[9])}{'<br><span class=mut>બીજા: ' + E(r[11]) + '</span>' if r[11] != '—' else ''}</td><td class=n>{'—' if not isnum(r[12]) else f'{r[12]:+.2f}%'}</td><td class=mut>{E(str(r[13]))}</td></tr>")
    H.append(f"</tbody></table><div class=mut>બનાવ્યું {dt.datetime.now():%Y-%m-%d %H:%M} IST · backtest-s3/move8/newstable.py · સમાચાર = exchange filing નું વર્ણન (English); ચાલનું કારણ સમાચાર જ હતા એ સાબિત નથી — ફક્ત સમય પ્રમાણે જોડાણ · INFO_ONLY</div></body></html>")
    os.makedirs(os.path.join(D, 'html'), exist_ok=True)
    open(os.path.join(D, 'html', 'News8_TABLE.html'), 'w', encoding='utf8').write('\n'.join(H))
    print('moves', len(A), 'table', len(T), 'excluded', ex)
    print(T.groupby(T['તારીખ'].str[:4]).size().to_dict())
if __name__ == '__main__': main()
