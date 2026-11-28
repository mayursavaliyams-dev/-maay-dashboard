"""bigmove12 STEP 6 - one Gujarati HTML per expiry (A4 landscape, Noto Sans Gujarati) -> render.mjs prints PDF.
Facts only (no score, no prediction). Missing value = "—". Reads data-s3/bigmove12/analysis.json + daily_context.json.
  python backtest-s3/bigmove12/render.py   (then: node backtest-s3/bigmove12/render.mjs)"""
import datetime as dt, html, json, math, os
from collections import Counter
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'bigmove12'); OUT = os.path.join(D, 'html'); os.makedirs(OUT, exist_ok=True)
FONT = 'file:///' + os.path.join(D, 'fonts', 'NotoSansGujarati.ttf').replace('\\', '/')
WD = ['સોમવાર', 'મંગળવાર', 'બુધવાર', 'ગુરુવાર', 'શુક્રવાર', 'શનિવાર', 'રવિવાર']
CAT_GU = {'results': 'પરિણામ', 'order': 'ઓર્ડર', 'M&A': 'M&A', 'fund raise': 'ફંડ એકત્ર', 'regulator': 'નિયમનકાર', 'court': 'કોર્ટ', 'rating': 'રેટિંગ',
          'management': 'મેનેજમેન્ટ', 'broker': 'analyst / broker', 'macro/sector': 'મેક્રો / સેક્ટર', 'none': 'કોઈ નહીં'}
FT_GU = {'follow-through': 'આગળ વધી', 'reversal': 'પાછી ફરી', 'flat': 'સપાટ'}
E = html.escape
def isnum(x): return isinstance(x, (int, float)) and not (isinstance(x, float) and math.isnan(x))
def f(x, d=2, suf=''): return '—' if not isnum(x) else f"{x:,.{d}f}{suf}"
def sg(x, d=2): return '—' if not isnum(x) else f"{x:+.{d}f}%"
def ddmmyy(iso): return dt.date.fromisoformat(iso).strftime('%d/%m/%y')
def wd(iso): return WD[dt.date.fromisoformat(iso).weekday()]
def best(m):
    if not m['bestSide']: return '—'
    s = m['bestSide']; c = m[f'best{s}']
    return f"{E(c)}<br><span class=mut>₹{f(m[f'best{s}prev'])} → ₹{f(m[f'best{s}close'])} = <b>{f(m['bestMult'], 2)}x</b>{'' if m['sideMatched'] else ' · દિશા ઉલટી'}</span>"
def news_cell(m):
    if m['newsStatus'] != 'OK': return f"<span class=mut>NSE fetch: {E(m['newsStatus'])}</span>"
    if not m['firstNewsIST']: return '<span class=mut>NSE પર સમાચાર નથી' + (f" · {E(m['sectorDay'])}" if m['sectorDay'] else '') + '</span>'
    ew = ' <b class=ew>સાંજ/રજા</b>' if m['eveningWeekend'] else ''
    return f"{E(m['firstNewsIST'])}{ew}<br><span class=mut>{E(CAT_GU.get(m['firstNewsCat'], m['firstNewsCat'] or ''))}: {E((m['firstNewsDesc'] or '')[:90])}</span>"
CSS = f"""@font-face{{font-family:NotoGu;src:url('{FONT}')}}
@page{{size:A4 landscape;margin:9mm 9mm 10mm 9mm}}
body{{font-family:NotoGu,'Nirmala UI',sans-serif;font-size:8.6pt;color:#1b1b1b;margin:0}}
h1{{font-size:17pt;margin:0 0 4px}} h2{{font-size:12pt;margin:10px 0 4px;border-bottom:1.5px solid #333;padding-bottom:2px}} h3{{font-size:10pt;margin:6px 0 3px}}
table{{border-collapse:collapse;width:100%;margin:2px 0 6px}} th,td{{border:0.5px solid #aaa;padding:2px 3px;vertical-align:top;text-align:left}}
th{{background:#eceff3;font-weight:600}} td.n{{text-align:right;white-space:nowrap}} .up{{color:#0a6b2d}} .dn{{color:#b01f1f}} .mut{{color:#555;font-size:7.6pt}}
.ew{{color:#8a4b00;font-size:7.4pt}} .pb{{page-break-before:always}} .kpi{{display:grid;grid-template-columns:repeat(6,1fr);gap:5px;margin:6px 0}}
.kpi div{{border:0.6px solid #999;padding:4px 6px;border-radius:3px}} .kpi b{{font-size:13pt;display:block}} .card{{border:0.7px solid #777;padding:4px 6px;margin:0 0 7px;page-break-inside:avoid;border-radius:3px}}
.day{{page-break-inside:auto}} .dayh{{background:#f4f4f4;padding:3px 5px;font-weight:600;margin-top:6px;page-break-after:avoid}} .cols{{column-count:3;column-gap:12px;font-size:7.6pt}}
.foot{{font-size:7pt;color:#666;margin-top:6px}}"""

def page(e, A, ctx):
    S = A['sessions']; exps = A['expiries']; prev = '2025-11-25' if e == exps[0] else exps[exps.index(e) - 1]
    days = [d for d in S if prev < d <= e]
    ms = [m for m in A['moves'] if m['expiry'] == e]; ok = [m for m in ms if not m['tech']]; tech = [m for m in ms if m['tech']]
    sdays = [x for x in A['sectorDays'] if prev < x['date'] <= e]; runs = [x for x in A['runs'] if x['expiry'] == e]
    n = len(ok); up = sum(m['dir'] == 'UP' for m in ok)
    cnt = Counter(m['newsTiming'] for m in ok)
    sig = sum(m['preMoveSignal'] for m in ok); ftd = [m for m in ok if m['followThrough']]; ft = sum(m['followThrough'] == 'follow-through' for m in ftd)
    ew = sum(m['eveningWeekend'] for m in ok)
    top = sorted([m for m in ok if m['bestMult']], key=lambda m: -m['bestMult'])[:10]
    H = [f"<html><head><meta charset=utf-8><style>{CSS}</style></head><body>"]
    H.append(f"<h1>મોટી ચાલનો ઇતિહાસ · monthly expiry {ddmmyy(e)}</h1><div class=mut>NSE F&O શેર · series {ddmmyy(days[0])} → {ddmmyy(e)} · descriptive study (strategy નથી, score નથી, આગાહી નથી) · સ્ત્રોત: NSE public archives (sec_bhavdata_full, FO UDiFF bhavcopy, ind_close_all, corporate announcements/actions) · સમય IST</div>")
    H.append("<div class=kpi>" + ''.join(f"<div>{a}<b>{b}</b></div>" for a, b in [
        ('સત્ર', len(days)), ('BIG MOVE (કુલ)', n), ('ઉપર / નીચે', f"{up} / {n - up}"), ('સમાચાર પહેલાં (BEFORE)', cnt['BEFORE']), ('સમાચાર પછી (AFTER)', cnt['AFTER']),
        ('NSE સમાચાર નથી', cnt[None]), ('સાંજ / રજાના સમાચાર (BEFORE)', ew), ('SECTOR DAY', len(sdays)), ('TECH બાકાત', len(tech)),
        ('pre-move signal', f"{(100 * sig / n if n else 0):.1f}%"), ('follow-through', f"{(100 * ft / len(ftd) if ftd else 0):.1f}%" + ('' if ftd else ' (—)')), ('ONE-SIDE runs (3+ દિવસ, ≥8%)', len(runs))]) + "</div>")
    H.append("<div class=mut>BIG MOVE = |close-to-close| ≥ 4% અથવા nearest monthly ATM±3 CE/PE નો close ≥ 2x (પાછલો close ≥ ₹1, બંને દિવસે ≥ 50 contracts). TECH = split / bonus / dividend / rights / demerger નો ex-date અથવા NSE એ prev close બદલ્યો હોય તે દિવસ — ગણતરીમાંથી બાકાત. BEFORE = NSE dissemination સમય move સત્ર ખૂલતા પહેલાં, અથવા સત્રમાં 1-min ડેટા મુજબ ચાલ અડધી થઈ તે મિનિટ પહેલાં.</div>")
    H.append("<h3>ટોચના 10 option multiple</h3><table><tr><th>તારીખ</th><th>Stock</th><th>શેર %</th><th>Contract</th><th>પાછલો → બંધ</th><th>Multiple</th><th>દિશા મેળ</th></tr>" + ''.join(
        f"<tr><td>{ddmmyy(m['date'])}</td><td>{m['symbol']}</td><td class='n {'up' if m['dir'] == 'UP' else 'dn'}'>{sg(m['movePct'])}</td><td>{E(m['bestCE'] if m['bestSide'] == 'CE' else m['bestPE'])}</td><td class=n>₹{f(m['bestCEprev'] if m['bestSide'] == 'CE' else m['bestPEprev'])} → ₹{f(m['bestCEclose'] if m['bestSide'] == 'CE' else m['bestPEclose'])}</td><td class=n><b>{f(m['bestMult'])}x</b></td><td>{'હા' if m['sideMatched'] else 'ના'}</td></tr>" for m in top) + "</table>")
    if sdays: H.append("<h3>SECTOR DAY (એક જ દિવસે, એક જ દિશામાં ≥ 4 BIG MOVE)</h3><div class=mut>" + ' · '.join(f"{ddmmyy(x['date'])} {E(x['group'])} {x['dir']} ({x['n']})" for x in sorted(sdays, key=lambda x: x['date'])) + "</div>")
    # ---------------- day by day
    H.append("<h2 class=pb>દિવસ પ્રમાણે (દરેક સત્ર)</h2>")
    for d in days:
        c = ctx.get(d, {}); dm = sorted([m for m in ok if m['date'] == d], key=lambda m: -abs(m['movePct'] or 0))
        dt_ = [m for m in tech if m['date'] == d]
        H.append(f"<div class=day><div class=dayh>{wd(d)}, {ddmmyy(d)} · NIFTY {sg(c.get('nifty'))} · India VIX {f(c.get('vix'))} · BIG MOVE {len(dm)}</div>")
        if not dm: H.append("<div>મોટી ચાલ નથી</div>")
        else:
            H.append("<table><tr><th>Stock</th><th>%</th><th>RVOL</th><th>OI class</th><th>શ્રેષ્ઠ CE/PE contract અને multiple</th><th>સમાચાર (પ્રથમ જાહેર IST)</th><th>tag</th><th>BEFORE/AFTER</th><th>pre-move</th><th>follow-through</th></tr>")
            for m in dm:
                H.append(f"<tr><td><b>{m['symbol']}</b>{'<br><span class=mut>' + E(m['sectorDay']) + '</span>' if m['sectorDay'] else ''}{'<br><span class=mut>' + E(m['oneSideRun']) + '</span>' if m['oneSideRun'] else ''}</td>"
                         f"<td class='n {'up' if m['dir'] == 'UP' else 'dn'}'>{sg(m['movePct'])}</td><td class=n>{f(m['rvol'], 1, 'x')}</td><td>{E(m['oiClass'] or '—')}<br><span class=mut>OI {sg(m['futOiChgPct'], 1)}</span></td>"
                         f"<td>{best(m)}</td><td>{news_cell(m)}</td><td>{E(m['firstNewsTag'] or '—')}</td><td>{m['newsTiming'] or '—'}</td><td>{'હા' if m['preMoveSignal'] else 'ના'}</td>"
                         f"<td>{FT_GU.get(m['followThrough'], '— (ડેટા પૂરો થયો)')}{'' if not m['followThrough'] or m['followDays'] >= 5 else ' (' + str(m['followDays']) + ' દિવસ)'}</td></tr>")
            H.append("</table>")
        if dt_: H.append("<div class=mut>TECH બાકાત: " + ', '.join(f"{m['symbol']} {sg(m['movePct'])} ({E(m['tech'])})" for m in dt_) + "</div>")
        H.append("</div>")
    # ---------------- cards
    W = A['win']; cards = sorted([m for m in ok if (m['bestMult'] or 0) >= 5 or abs(m['movePct'] or 0) >= 7], key=lambda m: (m['date'], m['symbol']))
    H.append(f"<h2 class=pb>મોટી ચાલનાં કાર્ડ (option ≥ 5x અથવા શેર ≥ 7%) · {len(cards)}</h2>")
    for m in cards:
        rows = W.get(f"{m['symbol']}|{m['date']}", [])
        H.append(f"<div class=card><b>{m['symbol']}</b> · {wd(m['date'])} {ddmmyy(m['date'])} · <span class={'up' if m['dir'] == 'UP' else 'dn'}>{sg(m['movePct'])}</span> · gap {sg(m['gapPct'])} · RVOL {f(m['rvol'], 1, 'x')} · delivery {f(m['delivPct'], 1, '%')} · close vs VWAP {sg(m['closeVsVwapPct'])} · {E(m['oiClass'] or '—')} · {best(m).replace('<br>', ' ')}")
        H.append("<table><tr><th>T</th><th>તારીખ</th><th>બંધ %</th><th>સંચિત %</th><th>RVOL</th><th>delivery % (20d)</th><th>Fut OI %</th><th>OI class</th><th>ATM CE*</th><th>ATM PE*</th><th>નોંધ</th></tr>")
        for w in rows:
            if w.get('reason'): H.append(f"<tr><td>T{w['k']:+d}</td><td>{ddmmyy(w['day']) if w.get('day') else '—'}</td><td colspan=9 class=mut>— ({E(w['reason'])})</td></tr>"); continue
            H.append(f"<tr{' style=background:#fff7d6' if w['k'] == 0 else ''}><td>T{w['k']:+d}</td><td>{ddmmyy(w['day'])}</td><td class=n>{sg(w['closePct'])}</td><td class=n>{sg(w['cumPct'])}</td><td class=n>{f(w['rvol'], 1, 'x')}</td>"
                     f"<td class=n>{f(w['delivPct'], 1)} ({f(w['deliv20'], 1)})</td><td class=n>{sg(w['oiChgPct'], 1)}</td><td>{E(w['oiClass'] or '—')}</td><td class=n>{f(w['atmCE'])}</td><td class=n>{f(w['atmPE'])}</td><td>{E(w['tech'] or '')}</td></tr>")
        H.append("</table>")
        bm = (m['boardMeetings'] or '').split('; ')[0] if m['boardMeetings'] else None
        H.append(f"<div>ઘટના: {E(bm) if bm and m['firstNewsCat'] == 'results' else (E(m['firstNewsIST']) if m['firstNewsIST'] else '— (ડેટા મળ્યો નથી)')} | પ્રથમ જાહેર: {E(m['firstNewsIST']) + ' IST' if m['firstNewsIST'] else '—'} | હાલની સ્થિતિ: {E(m['firstNewsTag'] or 'UNVERIFIED')} | reaction: {m['newsTiming'] or 'UNCLEAR'}"
                 f"{' · ચાલ અડધી થઈ ' + m['moveMinuteIST'] if m['moveMinuteIST'] else ''} · pre-move: {E(m['preMoveReasons'] or 'ના')} · follow-through: {FT_GU.get(m['followThrough'], '—')}</div></div>")
    # ---------------- lessons (facts only) + Dot list
    H.append("<div class=foot>* ATM CE/PE = તે દિવસની nearest monthly expiry નો ATM (પાછલા બંધ ભાવની નજીકનો strike). Expiry પછી contract બદલાય છે, એટલે એ દિવસે ભાવમાં કૂદકો દેખાય છે.</div>")
    cats = Counter(m['firstNewsCat'] or 'none' for m in ok)
    exp_week = [m for m in ok if m['date'] in days[-4:]]
    big7 = [m for m in ok if abs(m['movePct'] or 0) >= 7]
    trig = Counter(m['trigger'] for m in ok)
    H.append("<h2 class=pb>આ expiry ના તથ્યો (આગાહી નથી)</h2><ul>")
    H += [f"<li>{x}</li>" for x in [
        f"{n} BIG MOVE: શેર ≥ 4% અને option ≥ 2x બંને {trig.get('STOCK>=4%+OPTION>=2x', 0)}, ફક્ત શેર ≥ 4% {trig.get('STOCK>=4%', 0)}, ફક્ત option ≥ 2x {trig.get('OPTION>=2x', 0)}.",
        f"છેલ્લાં 4 સત્ર (expiry week) માં {len(exp_week)} ({(100 * len(exp_week) / n if n else 0):.0f}%) BIG MOVE; ત્યારે option premium નાનું હોવાથી 2x સહેલાઈથી થાય છે.",
        f"NSE સમાચાર move પહેલાં: {cnt['BEFORE']} ({(100 * cnt['BEFORE'] / n if n else 0):.0f}%), પછી: {cnt['AFTER']}, NSE પર કંઈ નહીં: {cnt[None]}.",
        "સમાચારના પ્રકાર (પ્રથમ item): " + ', '.join(f"{CAT_GU.get(k, k)} {v}" for k, v in cats.most_common()),
        f"શેર ≥ 7% ની ચાલ: {len(big7)}; તેમાંથી NSE સમાચાર પહેલાં {sum(m['newsTiming'] == 'BEFORE' for m in big7)}.",
        f"pre-move signal (T-5..T-1 માં RVOL ≥ 2x / delivery ≥ 1.5x / OI ≥ +10% એ જ દિશામાં): {sig} of {n}. Signal વગરની ચાલ પણ ઘણી છે; signal = કારણ નહીં.",
        f"follow-through (T+1..T+5 માં એ જ દિશામાં ≥ 2% વધુ): {ft} of {len(ftd)}; પાછી ફરી {sum(m['followThrough'] == 'reversal' for m in ftd)}, સપાટ {sum(m['followThrough'] == 'flat' for m in ftd)}.",
        f"TECH બાકાત {len(tech)} (split/bonus/dividend/rights/demerger ex-date અથવા NSE prev-close ફેરફાર). Survivorship: universe = તે દિવસની NSE STF યાદી."]]
    H.append("</ul>")
    need = [m for m in ok if m['newsTiming'] is None]
    H.append(f"<h3>Dot માટે સમાચાર બાકી ({len(need)}) — data-s3/bigmove12/need_news_{e}.csv</h3><div class=cols>" + '<br>'.join(
        f"{ddmmyy(m['date'])} {m['symbol']} {sg(m['movePct'])} · {f(m['bestMult'], 1, 'x')}" for m in sorted(need, key=lambda m: (m['date'], m['symbol']))) + "</div>")
    H.append(f"<div class=foot>બનાવ્યું {dt.datetime.now().strftime('%Y-%m-%d %H:%M')} IST · backtest-s3/bigmove12 · INFO_ONLY · નફાનો દાવો નથી</div></body></html>")
    return '\n'.join(H)

def main():
    A = json.load(open(os.path.join(D, 'analysis.json'))); ctx = json.load(open(os.path.join(D, 'daily_context.json')))
    import pandas as pd
    W = pd.read_parquet(os.path.join(D, 'master_windows.parquet'))
    A['win'] = {}
    for (s, d), g in W.groupby(['symbol', 'date']): A['win'][f"{s}|{d}"] = [{k: (None if (isinstance(v, float) and math.isnan(v)) else v) for k, v in r.items()} for r in g.sort_values('k').to_dict('records')]
    for e in A['expiries']:
        p = os.path.join(OUT, f'BigMove_{e}.html'); open(p, 'w', encoding='utf8').write(page(e, A, ctx)); print('wrote', p)
if __name__ == '__main__': main()
