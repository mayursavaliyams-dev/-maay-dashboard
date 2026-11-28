"""bigmove12 STEP 2/5 data - NSE public JSON (corporate announcements + board meetings) per F&O symbol, one call each
for the whole period. No keys. Raw JSON kept per symbol in data-s3/bigmove12/raw/news/<SYM>.json (re-run skips held files).
A failed fetch is written as {"ok": false, "reason": ...} and is NOT the same as an empty list."""
import json, os, sys, time
import requests
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'bigmove12'); OUT = os.path.join(D, 'raw', 'news'); os.makedirs(OUT, exist_ok=True)
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Accept': 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9'}
ANN_PAGE = 'https://www.nseindia.com/companies-listing/corporate-filings-announcements'
BM_PAGE = 'https://www.nseindia.com/companies-listing/corporate-filings-board-meetings'
FROM, TO = sys.argv[1] if len(sys.argv) > 1 else '18-11-2025', sys.argv[2] if len(sys.argv) > 2 else '25-11-2026'
s = requests.Session()
def warm(): s.get(ANN_PAGE, headers=UA, timeout=20)
def get(url, ref):
    for k in range(3):
        try:
            r = s.get(url, headers={**UA, 'Referer': ref}, timeout=60)
            if r.status_code == 200: return {'ok': True, 'rows': r.json()}
            if r.status_code in (401, 403): warm()
            last = f'HTTP_{r.status_code}'
        except Exception as e: last = str(e)[:80]
        time.sleep(3 * (k + 1))
    return {'ok': False, 'reason': last}
warm()
syms = open(os.path.join(D, 'universe-union.txt')).read().split()
n = 0
for sym in syms:
    p = os.path.join(OUT, f'{sym}.json')
    if os.path.exists(p):
        j = json.load(open(p))
        if j['ann']['ok'] and j['bm']['ok']: continue
    q = requests.utils.quote(sym)
    ann = get(f'https://www.nseindia.com/api/corporate-announcements?index=equities&symbol={q}&from_date={FROM}&to_date={TO}', ANN_PAGE); time.sleep(0.8)
    bm = get(f'https://www.nseindia.com/api/corporate-board-meetings?index=equities&symbol={q}&from_date={FROM}&to_date={TO}', BM_PAGE); time.sleep(0.8)
    json.dump({'symbol': sym, 'from': FROM, 'to': TO, 'fetchedAt': time.strftime('%Y-%m-%d %H:%M:%S'), 'ann': ann, 'bm': bm}, open(p, 'w'))
    n += 1
    print(sym, 'ann', len(ann.get('rows', [])) if ann['ok'] else ann['reason'], 'bm', len(bm.get('rows', [])) if bm['ok'] else bm['reason'], flush=True)
print('done', n)
