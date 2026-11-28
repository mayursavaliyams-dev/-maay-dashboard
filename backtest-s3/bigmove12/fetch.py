"""bigmove12 STEP 1 - NSE public archives only (no Dhan, no keys). Raw files -> data-s3/bigmove12/raw/<kind>/.
Kinds: cm = sec_bhavdata_full_DDMMYYYY.csv, idx = ind_close_all_DDMMYYYY.csv, fo = BhavCopy_NSE_FO_0_0_0_YYYYMMDD_F_0000.csv.zip
FO zips already held in data-s3/lake/raw/fo or data-s3/e13-store-v2/bhav are COPIED (never moved). Missing day -> logged with reason.
  python backtest-s3/bigmove12/fetch.py [--from 2025-10-20] [--to 2026-12-01]"""
import argparse, datetime as dt, json, os, shutil, sys, time
import requests
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'data-s3', 'bigmove12', 'raw')
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Accept': '*/*'}
BASE = 'https://nsearchives.nseindia.com'
def urls(d):
    return {'cm': (f"{BASE}/products/content/sec_bhavdata_full_{d:%d%m%Y}.csv", f"sec_bhavdata_full_{d:%d%m%Y}.csv"),
            'idx': (f"{BASE}/content/indices/ind_close_all_{d:%d%m%Y}.csv", f"ind_close_all_{d:%d%m%Y}.csv"),
            'fo': (f"{BASE}/content/fo/BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip", f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip")}
def held_fo(name, d):
    for p in (os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'fo', str(d.year), name), os.path.join(ROOT, 'data-s3', 'e13-store-v2', 'bhav', name)):
        if os.path.exists(p) and os.path.getsize(p) > 1000: return p
    return None
def holidays(s):
    """NSE trading holiday master (CM segment). Returns {iso: description} or None if unreachable."""
    try:
        s.get('https://www.nseindia.com/resources/exchange-communication-holidays', headers=UA, timeout=20)
        r = s.get('https://www.nseindia.com/api/holiday-master?type=trading', headers={**UA, 'Referer': 'https://www.nseindia.com/resources/exchange-communication-holidays'}, timeout=20)
        j = r.json(); out = {}
        for row in j.get('CM', []) + j.get('FO', []):
            d = dt.datetime.strptime(row['tradingDate'], '%d-%b-%Y').date().isoformat(); out[d] = row.get('description', '')
        return out
    except Exception as e:
        print('holiday master unreachable:', str(e)[:80]); return None
def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--from', dest='f', default='2025-10-20'); ap.add_argument('--to', default='2026-12-01'); a = ap.parse_args()
    s = requests.Session(); hol = holidays(s); hol_prev = {}
    hp = os.path.join(OUT, 'holidays.json')
    if hol is None and os.path.exists(hp): hol = json.load(open(hp))
    os.makedirs(OUT, exist_ok=True)
    if hol: json.dump(hol, open(hp, 'w'), indent=1)
    today = (dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=5, minutes=30)).date()
    d, end = dt.date.fromisoformat(a.f), dt.date.fromisoformat(a.to)
    lp = os.path.join(ROOT, 'data-s3', 'bigmove12', 'fetch-log.json')
    log = json.load(open(lp)) if os.path.exists(lp) else {'days': {}}   # merged: a partial re-run never drops earlier days
    log.update({'updatedAt': dt.datetime.now().isoformat(timespec='seconds'), 'lastRun': [a.f, a.to]})
    calls = 0
    while d <= end:
        iso = d.isoformat()
        row = {}
        if d > today: log['days'][iso] = {'status': 'FUTURE', 'reason': 'after data end (not yet published)'}; d += dt.timedelta(days=1); continue
        weekend = d.weekday() >= 5   # special sessions (e.g. Budget Sunday 2026-02-01, Muhurat) are kept when NSE published files
        for kind, (u, name) in sorted(urls(d).items(), key=lambda kv: kv[0] != 'fo'):
            if weekend and kind != 'fo' and row.get('fo', '').startswith('MISSING'): row[kind] = 'SKIPPED (weekend, no FO file)'; continue
            dst = os.path.join(OUT, kind, name); os.makedirs(os.path.dirname(dst), exist_ok=True)
            if os.path.exists(dst) and os.path.getsize(dst) > 1000: row[kind] = 'HAVE'; continue
            if kind == 'fo':
                h = held_fo(name, d)
                if h: shutil.copyfile(h, dst); row[kind] = 'COPIED'; continue
            try:
                r = s.get(u, headers=UA, timeout=30); calls += 1; time.sleep(0.35)
                if r.status_code == 200 and len(r.content) > 1000: open(dst, 'wb').write(r.content); row[kind] = 'FETCHED'
                else: row[kind] = f'MISSING HTTP_{r.status_code}'
            except Exception as e: row[kind] = 'MISSING ' + str(e)[:60]
        if weekend and row.get('fo', '').startswith('MISSING'): log['days'][iso] = {'status': 'WEEKEND'}; d += dt.timedelta(days=1); continue
        st = 'OK' if all(not v.startswith(('MISSING', 'SKIPPED')) for v in row.values()) else ('HOLIDAY' if hol and iso in hol else 'PARTIAL' if any(not v.startswith('MISSING') for v in row.values()) else 'MISSING')
        log['days'][iso] = {'status': st, **row, **({'holiday': hol[iso]} if hol and iso in hol else {})}
        d += dt.timedelta(days=1)
    log['httpCalls'] = calls
    json.dump(log, open(os.path.join(ROOT, 'data-s3', 'bigmove12', 'fetch-log.json'), 'w'), indent=1)
    from collections import Counter
    print(json.dumps({'calls': calls, 'status': Counter(v['status'] for v in log['days'].values()), 'holidaysKnown': bool(hol)}))
if __name__ == '__main__': main()
