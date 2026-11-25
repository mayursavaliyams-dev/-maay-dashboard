"""move8 - 12-year (2014-09 .. 2026-11) F&O stock moves >= 8%: fetch NSE public data needed to explain them.
No keys, no Dhan. Raw kept under data-s3/move8/raw/ (re-run skips held files). A failed fetch is recorded as
{"ok": false, "reason": ...} - never confused with an empty answer.
  1. corporate actions per calendar year            raw/ca/<YYYY>.json
  2. NSE corporate announcements per (symbol, year) raw/ann/<SYM>_<YYYY>.json  (old symbols retried under the new symbol)
  3. ind_close_all for every move date (+ previous session)  raw/idx/ind_close_all_DDMMYYYY.csv  (NIFTY + sector indices)
  python backtest-s3/move8/fetch.py
"""
import datetime as dt, json, os, time
import concurrent.futures as cf
import pandas as pd, requests
POOL = cf.ThreadPoolExecutor(max_workers=4)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'move8'); RAW = os.path.join(D, 'raw')
for k in ('ca', 'ann', 'idx'): os.makedirs(os.path.join(RAW, k), exist_ok=True)
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Accept': 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9'}
ANN = 'https://www.nseindia.com/companies-listing/corporate-filings-announcements'
CA = 'https://www.nseindia.com/companies-listing/corporate-filings-actions'
s = requests.Session()
def ok_file(p):
    """held and readable with ok:true (a torn file from a killed run is fetched again)"""
    try: return json.load(open(p)).get('ok') is True
    except Exception: return False
def log(*a): print(time.strftime('%H:%M:%S'), *a, flush=True)
def warm(): s.get(ANN, headers=UA, timeout=20)
def get_json(url, ref):
    last = '?'
    for k in range(4):
        try:
            fut = POOL.submit(s.get, url, headers={**UA, 'Referer': ref}, timeout=(15, 60))
            r = fut.result(timeout=120)   # hard wall-clock cap: the NSE API sometimes trickles forever (stalls seen 25-Nov 19:10 and 19:41)
            if r.status_code == 200: return {'ok': True, 'rows': r.json()}
            last = f'HTTP_{r.status_code}'
            if r.status_code in (401, 403): warm()
        except Exception as e: last = (type(e).__name__ + ' ' + str(e))[:80]; warm_safe()
        time.sleep(4 * (k + 1))
    return {'ok': False, 'reason': last}
def warm_safe():
    try: POOL.submit(warm).result(timeout=40)
    except Exception: pass
def symbol_chain():
    """old symbol -> list of later symbols (NSE symbol-change file, followed forward)."""
    c = pd.read_csv(os.path.join(ROOT, 'bt-data', 'nse-symbolchange.csv'), encoding='latin1')
    c.columns = [x.strip() for x in c.columns]
    nxt = {str(o).strip(): str(n).strip() for o, n in zip(c['OLD SYMBOL'], c['NEW SYMBOL'])}
    def chain(sym):
        out, cur, seen = [], sym, set()
        while cur in nxt and cur not in seen: seen.add(cur); cur = nxt[cur]; out.append(cur)
        return out
    return chain
def main():
    P = pd.read_parquet(os.path.join(ROOT, 'data-s3', 'move8', 'panel2012.parquet'))
    M = P[P.ret.abs() >= 8]
    warm()
    # 1. corporate actions
    for y in range(2012, 2027):
        p = os.path.join(RAW, 'ca', f'{y}.json')
        if ok_file(p): continue
        j = get_json(f'https://www.nseindia.com/api/corporates-corporateActions?index=equities&from_date=01-01-{y}&to_date=31-12-{y}', CA)
        json.dump(j, open(p, 'w')); log('ca', y, len(j.get('rows', [])) if j['ok'] else j['reason']); time.sleep(1)
    # 2. announcements per (symbol, year); years with a move, plus the next year when the move is in early January
    chain = symbol_chain(); pairs = set()
    for sym, d in zip(M.sym, M.date):
        y = int(d[:4]); pairs.add((sym, y))
        if d[5:7] == '01': pairs.add((sym, y - 1))
    n = 0
    for sym, y in sorted(pairs):
        p = os.path.join(RAW, 'ann', f'{sym}_{y}.json')
        if ok_file(p): continue
        tried = []
        for q in [sym] + chain(sym):
            j = get_json(f'https://www.nseindia.com/api/corporate-announcements?index=equities&symbol={requests.utils.quote(q)}&from_date=01-01-{y}&to_date=31-12-{y}', ANN)
            tried.append(q); time.sleep(0.8)
            if not j['ok'] or j['rows']: break
        json.dump({'symbol': sym, 'year': y, 'queried': tried, **j}, open(p, 'w')); n += 1
        if n % 25 == 0: log('ann', n, 'of', len(pairs), sym, y, len(j.get('rows', [])) if j['ok'] else j['reason'])
    # 3. index closes for move dates and the session before
    days = sorted(P.date.unique()); idx = {d: i for i, d in enumerate(days)}
    need = sorted({days[idx[d] - 1] for d in M.date if idx[d] > 0} | set(M.date))
    for d in need:
        dd = dt.date.fromisoformat(d); p = os.path.join(RAW, 'idx', f'ind_close_all_{dd:%d%m%Y}.csv')
        if os.path.exists(p) and os.path.getsize(p) > 500: continue
        try:
            r = s.get(f'https://nsearchives.nseindia.com/content/indices/ind_close_all_{dd:%d%m%Y}.csv', headers=UA, timeout=30)
            if r.status_code == 200 and len(r.content) > 500: open(p, 'wb').write(r.content)
            else: open(p + '.missing', 'w').write(f'HTTP_{r.status_code}')
        except Exception as e: open(p + '.missing', 'w').write(str(e)[:80])
        time.sleep(0.35)
    log('done: pairs', len(pairs), 'index days', len(need)); os._exit(0)
if __name__ == '__main__': main()
