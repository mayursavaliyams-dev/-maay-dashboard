"""move8 - BSE corporate announcements for each >= 8% move window (T-5 .. T+1), public BSE API, no keys.
NSE symbol -> BSE scrip code: BSE scrip list scrip_id (= NSE symbol for most), then the NSE symbol-change chain.
raw/bse/scrips.json, raw/bse/<SYM>_<YYYY-MM-DD>.json ({"ok":false,...} on failure; {"ok":true,"rows":[]} = looked, nothing).
  python backtest-s3/move8/fetch_bse.py [k/n]   (shard; run n copies in parallel)"""
import datetime as dt, json, os, time
import pandas as pd, requests
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
RAW = os.path.join(ROOT, 'data-s3', 'move8', 'raw', 'bse'); os.makedirs(RAW, exist_ok=True)
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://www.bseindia.com/', 'Origin': 'https://www.bseindia.com'}
s = requests   # a cookie session gets HTTP 403 from the BSE API; plain requests work (measured 2026-11-25)
def ok_file(p):
    """held and readable with ok:true (a torn file from a killed run is fetched again)"""
    try: return json.load(open(p)).get('ok') is True
    except Exception: return False
def log(*a): print(time.strftime('%H:%M:%S'), *a, flush=True)
def get(url):
    last = '?'
    for k in range(4):
        try:
            r = s.get(url, headers=UA, timeout=60)
            if r.status_code == 200: return {'ok': True, 'json': r.json()}
            last = f'HTTP_{r.status_code}'
        except Exception as e: last = str(e)[:80]
        time.sleep(4 * (k + 1))
    return {'ok': False, 'reason': last}
def main():
    sp = os.path.join(RAW, 'scrips.json')
    if not os.path.exists(sp):
        j = get('https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=')
        json.dump(j['json'] if j['ok'] else [], open(sp, 'w'))
    sc = {}
    for r in json.load(open(sp)):
        k = str(r.get('scrip_id') or '').strip().upper()
        if k and (k not in sc or r.get('Status') == 'Active'): sc[k] = r['SCRIP_CD']
    c = pd.read_csv(os.path.join(ROOT, 'bt-data', 'nse-symbolchange.csv'), encoding='latin1'); c.columns = [x.strip() for x in c.columns]
    nxt = {str(o).strip(): str(n).strip() for o, n in zip(c['OLD SYMBOL'], c['NEW SYMBOL'])}
    def code(sym):
        cur, seen = sym, set()
        while cur and cur not in seen:
            if cur in sc: return sc[cur]
            seen.add(cur); cur = nxt.get(cur)
        return None
    P = pd.read_parquet(os.path.join(ROOT, 'data-s3', 'move8', 'panel2012.parquet'))
    days = sorted(P.date.unique()); di = {d: i for i, d in enumerate(days)}
    M = P[P.ret.abs() >= 8]
    n = miss = 0
    import sys; K, N = (int(x) for x in (sys.argv[1] if len(sys.argv) > 1 else '1/1').split('/'))   # shard k/n
    for idx, (sym, d) in enumerate(sorted(zip(M.sym, M.date))):
        if idx % N != K - 1: continue
        p = os.path.join(RAW, f'{sym}_{d}.json')
        if ok_file(p): continue
        cd = code(sym)
        if not cd: json.dump({'ok': False, 'reason': 'no BSE scrip code for symbol'}, open(p, 'w')); miss += 1; continue
        i = di[d]; a = days[max(0, i - 5)].replace('-', ''); b = days[min(len(days) - 1, i + 1)].replace('-', '')
        rows, ok, why = [], True, None
        for page in range(1, 6):
            j = get(f'https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/w?pageno={page}&strCat=-1&strPrevDate={a}&strScrip={cd}&strSearch=P&strToDate={b}&strType=C&subcategory=-1')
            time.sleep(0.6)
            if not j['ok']: ok, why = False, j['reason']; break
            t = j['json'].get('Table', []); rows += t
            tot = (j['json'].get('Table1') or [{}])[0].get('ROWCNT', 0)
            if len(rows) >= tot or not t: break
        json.dump({'ok': ok, 'scrip': cd, 'from': a, 'to': b, 'rows': rows, **({'reason': why} if why else {})}, open(p, 'w')); n += 1
        if n % 100 == 0: log('bse', n, sym, d, len(rows))
    log('done bse', n, 'no-code', miss)
if __name__ == '__main__': main()
