"""Owner review page (Gujarati) of the S3 work 28-11 .. 30-11-2026: what was done, what was delivered, results.
Reads the result files written by the studies (no recomputation). -> reports/s3/review/REVIEW-2026-11-30.html
  python backtest-s3/review/build_review.py"""
import html, json, os
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D8 = os.path.join(ROOT, 'data-s3', 'move8'); DM = os.path.join(ROOT, 'data-s3', 'map1y')
OUT = os.path.join(ROOT, 'reports', 's3', 'review'); os.makedirs(OUT, exist_ok=True)
FONT = 'file:///' + os.path.join(ROOT, 'data-s3', 'bigmove12', 'fonts', 'NotoSansGujarati.ttf').replace('\\', '/')
E = html.escape
def j(p, enc='utf8'):
    try: return json.load(open(p, encoding=enc))
    except Exception: return None
def f(v, d=1, s=''):
    return '—' if v is None or v != v else f'{v:.{d}f}{s}'
ctrl = j(os.path.join(D8, 'controls_result.json')); allr = j(os.path.join(D8, 'dhan_results_all.json')); news = j(os.path.join(D8, 'dhan_results_news.json'))
e26 = j(os.path.join(DM, 'e26_result.json')); e27 = j(os.path.join(DM, 'e27_result.json')); e28 = j(os.path.join(D8, 'e28_result.json'))
pdfe = os.path.join(D8, 'pdf_enriched.csv')
css = f"""@font-face{{font-family:NotoGu;src:url('{FONT}')}} body{{font-family:NotoGu,'Nirmala UI',sans-serif;margin:0;background:#f6f7f9;color:#1b1b1b}}
.sec{{background:#fff;margin:14px auto;max-width:1150px;border:1px solid #d9dde3;border-radius:8px;padding:16px 22px}} h1{{font-size:24px;margin:0 0 4px}} h2{{font-size:19px;margin:0 0 10px;border-bottom:2px solid #333;padding-bottom:4px}}
table{{border-collapse:collapse;width:100%;font-size:14px;margin:6px 0}} th,td{{border:1px solid #c9ced6;padding:5px 7px;text-align:left}} th{{background:#eef1f5}} .n{{text-align:right}}
.ok{{color:#0a6b2d;font-weight:700}} .no{{color:#b01f1f;font-weight:700}} .warn{{color:#8a5a00;font-weight:700}} .mut{{color:#555;font-size:13px}} .kpi{{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}} .kpi div{{border:1px solid #c9ced6;border-radius:6px;padding:8px}} .kpi b{{display:block;font-size:22px}}"""
S = []
S.append(f"""<div class=sec id=s0><h1>S3 કામનો રિવ્યૂ · 28-11 થી 30-11-2026</h1><div class=mut>Backtest / ડેટા કામ · paper / INFO_ONLY · કોઈ order નહીં · બધું git commit થયેલું · સ્રોત: NSE/BSE public files + Dhan 1-min (S3 door)</div>
<div class=kpi style='margin-top:10px'><div>Dhan call (S3)<b>~22,000</b><span class=mut>0–1 નિષ્ફળ દરેક run માં</span></div><div>નવા test (pre-registered)<b>4</b><span class=mut>E26, E27, E28 + controls</span></div>
<div>PROMISING<b class=warn>1 (નબળો)</b><span class=mut>E26 H1 index</span></div><div>Forward test task<b class=ok>2 બન્યા</b><span class=mut>30-11 09:22 થી</span></div></div></div>""")
rows = [('2012–2026: સમાચારથી 8%+ ચાલનું કોષ્ટક', '458 પંક્તિ (C1–C5 તપાસ), CSV + PDF zip', 'reports/s3/move8/News8_2012-2026.zip'),
        ('Dhan 1-min: 979 મોટી ચાલ + 98 સમાચાર-ચાલ', f"{allr['ok'] if allr else '—'} + {news['ok'] if news else '—'} ઉપયોગી", 'reports/s3/move8/DHAN-NEWS-RESULT.md'),
        ('Negative controls: 8,935 રાત્રેના સમાચાર', f"{ctrl['ok'] if ctrl else '—'} ઉપયોગી", 'reports/s3/move8/DHAN-NEWS-RESULT.md'),
        ('1 વર્ષ mapping: શેર/index → CALL/PUT', '236 શેર + 5 index, 51,706 દિવસ', 'reports/s3/map1y/MAP1Y-DAILY.md'),
        ('Index 1-min મોટા દિવસો', '344 દિવસ, Dhan 1,032 call', 'reports/s3/map1y/MAP1Y-DAILY.md'),
        ('E26 index 09:20 દિશા', 'H1 નબળો PROMISING', 'reports/s3/E26-RESULT.md'), ('E27 એ જ નિયમ શેરમાં', 'NO EDGE', 'reports/s3/E27-RESULT.md'),
        ('E28 સમાચારવાળા મોટા દિવસ 09:20 એ', 'NO EDGE (ત્રણેય)', 'reports/s3/E28-RESULT.md'),
        ('E26 forward test (Windows task)', 'Signal 09:22 + Outcome 15:20, સોમ–શુક્ર', 'tools/e26-forward.js'),
        ('ખૂટતા 78 શેરના Dhan ID', '83 માંથી 78 મળ્યા', 'data-s3/move8/extra-ids.json'),
        ('BOT-GUIDE S3 ચુકાદા ચકાસણી', '5 OK · 5 WRONG · 1 ખૂટે (S1 ને જાણ)', 'reports/s3/bot-guide-check.md'),
        ('Dhan F&O સમાચાર update', '219 શેર, 26 નવા સમાચાર', '/dhan-news.html')]
if os.path.exists(pdfe):
    P = pd.read_csv(pdfe, encoding='utf-8-sig'); rows.append(('સામાન્ય-શીર્ષક filing ની PDF વાંચી (AI વગર)', f"{len(P)} PDF, {P[['symbol','T']].drop_duplicates().shape[0]} ચાલ", 'data-s3/move8/pdf_enriched.csv'))
S.append('<div class=sec id=s1><h2>1. શું કામ થયું અને શું મળ્યું</h2><table><tr><th>#</th><th>કામ</th><th>Deliver થયું</th><th>File</th></tr>' + ''.join(f'<tr><td>{i}</td><td>{E(a)}</td><td>{E(b)}</td><td class=mut>{E(c)}</td></tr>' for i, (a, b, c) in enumerate(rows, 1)) + '</table></div>')
if ctrl:
    bm = ctrl['byMove']
    S.append(f"""<div class=sec id=s2><h2>2. મુખ્ય પરિણામ: રાત્રેના critical સમાચાર → 09:15 એ CALL+PUT</h2>
<table><tr><th>બીજા દિવસની ચાલ</th><th class=n>દિવસ</th><th class=n>CALL+PUT median</th><th class=n>સરેરાશ</th></tr>""" + ''.join(f"<tr><td>{k}</td><td class=n>{v['n']:,}</td><td class=n>{f(v['median'], 1, '%')}</td><td class=n>{f(v['mean'], 1, '%')}</td></tr>" for k, v in bm.items()) +
             f"<tr><th>બધા</th><th class=n>{ctrl['all']['n']:,}</th><th class=n>{f(ctrl['all']['medianBothT'],1,'%')}</th><th class=n>{f(ctrl['all']['meanBothT'],1,'%')}</th></tr></table><div class=no>ચુકાદો: NO EDGE — 100 માંથી ફક્ત {f(ctrl['all']['pctPos'],0)} વાર ફાયદો; 75% દિવસ શેર 2% થી ઓછો ચાલે.</div></div>")
def vrow(name, r):
    if not r: return ''
    cls = 'ok' if r.get('verdict') == 'PROMISING' else 'no'
    return f"<tr><td>{E(name)}</td><td class=n>{r.get('n')}</td><td class=n>{f(r.get('pf'),2)}</td><td class=n>{f(r.get('randomP95'),2)}</td><td class=n>{f((r.get('monthsPos') or 0)*100,0,'%')}</td><td class={cls}>{r.get('verdict')}</td></tr>"
tb = '<tr><th>Test (છેલ્લો ભાગ DECIDE)</th><th class=n>Trades</th><th class=n>PF</th><th class=n>Random p95</th><th class=n>મહિના +</th><th>ચુકાદો</th></tr>'
if e26: tb += ''.join(vrow(n, e26['results'].get(k)) for n, k in (('E26 H1 index પહેલી 5 મિનિટ (ભાવ)', 'H1-DECIDE'), ('E26 H2 index option flow', 'H2-DECIDE'), ('E26 H3 બંને', 'H3-DECIDE')))
if e27: tb += vrow('E27 એ જ H1 નિયમ શેરમાં', e27.get('DECIDE'))
if e28: tb += ''.join(vrow(n, e28.get(k)) for n, k in (('E28 H-A gap+5 મિનિટ', 'HA-DECIDE'), ('E28 H-B gap ≥ 2%', 'HB-DECIDE'), ('E28 H-C 5 મિનિટ', 'HC-DECIDE')))
S.append(f"<div class=sec id=s3><h2>3. નવા test (નિયમ ડેટા જોયા પહેલાં freeze)</h2><table>{tb}</table><div class=mut>PROMISING = PF ≥ 1.3, n ≥ 100, random કરતાં સારું, 70% મહિના ફાયદો. E26 H1 નબળો: જૂના 6 મહિનામાં PF 0.92, 126 અલગ દિવસ, option median −1.2% → live નહીં, ફક્ત 3 મહિના forward test.</div></div>")
S.append("""<div class=sec id=s4><h2>4. 1 વર્ષ mapping: શેર ચાલે તો ATM CALL / PUT (median, બંધ ભાવ)</h2><table><tr><th>શેરની ચાલ</th><th class=n>CALL</th><th class=n>PUT</th><th>Index (NIFTY) ચાલ</th><th class=n>NIFTY CALL</th><th class=n>NIFTY PUT</th></tr>
<tr><td>−4% થી વધુ</td><td class=n>−67%</td><td class=n>+125%</td><td>−1 થી −2%</td><td class=n>−81%</td><td class=n>+184%</td></tr><tr><td>±0.5% સપાટ</td><td class=n>−7%</td><td class=n>−6%</td><td>±0.25% સપાટ</td><td class=n>−22%</td><td class=n>−19%</td></tr>
<tr><td>+1 થી +2%</td><td class=n>+25%</td><td class=n>−32%</td><td>+0.5 થી +1%</td><td class=n>+43%</td><td class=n>−70%</td></tr><tr><td>+4% થી વધુ</td><td class=n>+103%</td><td class=n>−63%</td><td>+1 થી +2%</td><td class=n>+98%</td><td class=n>−73%</td></tr></table>
<div class=mut>મોટા દિવસોમાં અડધી ચાલ 09:30 સુધી: શેર 54%, index 61%. Expiry નજીક અસર બમણી. સપાટ દિવસે CALL+PUT બંને ઘટે.</div></div>""")
if os.path.exists(pdfe):
    P = pd.read_csv(pdfe, encoding='utf-8-sig'); ev = P.groupby(['symbol', 'T']).pdfCategory.apply(lambda s: next((c for c in ['governance', 'regulator', 'court', 'M&A', 'order', 'operations', 'fund raise', 'rating', 'clarification', 'results'] if c in set(s)), sorted(set(s))[0]))
    vc = ev.value_counts()
    S.append('<div class=sec id=s5><h2>5. સામાન્ય-શીર્ષક filing ની PDF વાંચીને કારણ (AI વગર, keyword)</h2><table><tr><th>PDF માંથી મળેલો પ્રકાર</th><th class=n>8%+ ચાલ</th></tr>' + ''.join(f'<tr><td>{E(k)}</td><td class=n>{v}</td></tr>' for k, v in vc.items()) + f'</table><div class=mut>{len(P)} PDF ({P[["symbol","T"]].drop_duplicates().shape[0]} ચાલ). Claude AI key 21-11-2026 એ expire થઈ (30-11 00:4x માપ્યું) — એટલે નિયમ-આધારિત વાંચન. "routine/unclear" = PDF માં પણ ખાસ કારણ નહીં.</div></div>')
S.append("""<div class=sec id=s6><h2>6. આજે (30-11) શું થશે અને બાકી</h2><table><tr><th>સમય</th><th>શું</th><th>સ્થિતિ</th></tr>
<tr><td>08:30</td><td>Dhan token refresh (Antigravity task; token 09:43 એ પૂરો)</td><td class=ok>Task તૈયાર</td></tr><tr><td>09:22</td><td>E26 forward signal (5 index)</td><td class=ok>Task Ready</td></tr>
<tr><td>15:20</td><td>E26 forward outcome</td><td class=ok>Task Ready</td></tr><tr><td>—</td><td>Claude AI key renew (સમાચાર વાંચવા)</td><td class=no>તમારે કરવાનું</td></tr>
<tr><td>—</td><td>HDFC, IDFC, MINDTREE, PEL, GSPL (merge/delist) — Dhan ડેટા નથી</td><td class=warn>બહાર</td></tr></table></div>""")
open(os.path.join(OUT, 'REVIEW-2026-11-30.html'), 'w', encoding='utf8').write(f"<html><head><meta charset=utf-8><style>{css}</style></head><body>{''.join(S)}</body></html>")
print('sections', len(S))
