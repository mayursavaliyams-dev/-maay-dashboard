"""move8 - read the PDF of every 'generic subject' filing (C3b: moves >= 8 % excluded only because the filing title said
nothing, e.g. 'Updates') WITHOUT AI: download the exchange PDF (NSE nsearchives / BSE AttachLive, public), extract text
(pdftext.mjs, first 3 pages), classify the TEXT with the same classifier v2, pull the first Rs crore / USD amount.
AI is unavailable (Claude gateway key expired 2026-11-21, measured 2026-11-30 00:4x).
  python backtest-s3/move8/pdf_enrich.py fetch  -> data-s3/move8/pdf/*.pdf
  python backtest-s3/move8/pdf_enrich.py text   -> *.pdf.txt (node)
  python backtest-s3/move8/pdf_enrich.py classify -> data-s3/move8/pdf_enriched.csv"""
import datetime as dt, glob, hashlib, json, os, re, subprocess, sys, time
import pandas as pd, requests
sys.path.insert(0, os.path.dirname(__file__))
from classify import classify, TEXT_MAP, BOILER
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'move8'); PDF = os.path.join(D, 'pdf')
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36'}
def parse(s):
    for f in ('%d-%b-%Y %H:%M:%S', '%Y-%m-%d %H:%M:%S', '%Y-%m-%dT%H:%M:%S'):
        try: return dt.datetime.strptime(str(s)[:19], f)
        except ValueError: pass
    return None
def candidates():
    X = pd.read_csv(os.path.join(D, 'move8_excluded.csv'), encoding='utf-8-sig'); X = X[X.excludedBecause.str.startswith('C3b')]
    days = sorted(pd.read_parquet(os.path.join(D, 'panel2012.parquet')).date.unique()); di = {d: i for i, d in enumerate(days)}
    out = []
    for r in X.itertuples():
        sym, T = r.symbol, r.date; i = di[T]
        open_t = dt.datetime.fromisoformat(T).replace(hour=9, minute=15); close_t = open_t.replace(hour=15, minute=30)
        fresh_from = dt.datetime.fromisoformat(days[i - 1]).replace(hour=15, minute=30) - dt.timedelta(hours=18)
        for f in glob.glob(os.path.join(D, 'raw', 'ann', f'{sym}_*.json')):
            j = json.load(open(f))
            for a in j.get('rows', []) if j.get('ok') else []:
                ts = parse(a.get('exchdisstime')) or parse(a.get('an_dt'))
                if not ts or not (fresh_from < ts <= close_t): continue
                if classify(a.get('desc') or '', a.get('attchmntText') or '') != 'unclear': continue
                url = a.get('attchmntFile') or ''
                if url.lower().endswith('.pdf'): out.append({'symbol': sym, 'T': T, 'move': r.movePct, 'ts': ts, 'src': 'NSE', 'subject': a.get('desc'), 'url': url})
        bp = os.path.join(D, 'raw', 'bse', f'{sym}_{T}.json')
        if os.path.exists(bp):
            j = json.load(open(bp))
            for b in j.get('rows', []) if j.get('ok') else []:
                ts = parse(b.get('DissemDT') or b.get('NEWS_DT'))
                if not ts or not (fresh_from < ts <= close_t): continue
                if classify(str(b.get('SUBCATNAME') or b.get('NEWSSUB') or ''), f"{b.get('NEWSSUB') or ''} {b.get('HEADLINE') or ''}", b.get('CATEGORYNAME') or '') != 'unclear': continue
                if b.get('ATTACHMENTNAME'): out.append({'symbol': sym, 'T': T, 'move': r.movePct, 'ts': ts, 'src': 'BSE', 'subject': b.get('NEWSSUB'), 'url': 'https://www.bseindia.com/xml-data/corpfiling/AttachLive/' + b['ATTACHMENTNAME']})
    C = pd.DataFrame(out).drop_duplicates('url'); C['file'] = [os.path.join(PDF, hashlib.md5(u.encode()).hexdigest()[:16] + '.pdf') for u in C.url]
    return C
def fetch():
    C = candidates(); C.to_csv(os.path.join(D, 'pdf_candidates.csv'), index=False); got = bad = 0
    for r in C.itertuples():
        if os.path.exists(r.file) and os.path.getsize(r.file) > 500: continue
        try:
            x = requests.get(r.url, headers={**UA, 'Referer': 'https://www.bseindia.com/' if r.src == 'BSE' else 'https://www.nseindia.com/'}, timeout=40)
            if x.status_code == 200 and x.content[:4] == b'%PDF': open(r.file, 'wb').write(x.content); got += 1
            else: bad += 1
        except Exception: bad += 1
        time.sleep(0.5)
    print('candidates', len(C), 'events', C[['symbol', 'T']].drop_duplicates().shape[0], 'downloaded', got, 'failed', bad)
def text():
    C = pd.read_csv(os.path.join(D, 'pdf_candidates.csv')); lst = os.path.join(D, 'pdf_list.txt')
    open(lst, 'w').write('\n'.join(f for f in C.file if os.path.exists(f)))
    subprocess.run(['node', os.path.join(os.path.dirname(__file__), 'pdftext.mjs'), lst], check=False)
AMT = re.compile(r'((?:rs\.?|inr|₹|usd|us\$|\$)\s*[\d,]+(?:\.\d+)?\s*(?:crore|cr\.?|lakh|million|mn|billion|bn)?)', re.I)
def classify_all():
    C = pd.read_csv(os.path.join(D, 'pdf_candidates.csv')); rows = []
    for r in C.itertuples():
        t = open(r.file + '.txt', encoding='utf8', errors='ignore').read() if os.path.exists(r.file + '.txt') else ''
        clean = re.sub(r'\s+', ' ', BOILER.sub(' ', t))
        cat = 'NO_TEXT' if len(clean) < 40 else classify('Updates', clean[:6000])
        hit = None
        for c, p in TEXT_MAP:
            if c == cat:
                m = re.search(p, clean, re.I)
                if m: hit = clean[max(0, m.start() - 140): m.end() + 200]
                break
        am = AMT.search(clean)
        rows.append({'symbol': r.symbol, 'T': r.T, 'move': r.move, 'ts': r.ts, 'src': r.src, 'subject': r.subject, 'pdfCategory': cat, 'snippet': hit, 'amount': am.group(1) if am else None, 'url': r.url, 'textChars': len(clean)})
    O = pd.DataFrame(rows); O.to_csv(os.path.join(D, 'pdf_enriched.csv'), index=False, encoding='utf-8-sig')
    ev = O.groupby(['symbol', 'T']).pdfCategory.apply(lambda s: next((c for c in ['governance', 'regulator', 'court', 'M&A', 'order', 'operations', 'fund raise', 'rating', 'clarification', 'results'] if c in set(s)), sorted(set(s))[0]))
    print('filings', len(O), 'events', len(ev)); print(ev.value_counts().to_string())
if __name__ == '__main__': {'fetch': fetch, 'text': text, 'classify': classify_all}[sys.argv[1]]()
