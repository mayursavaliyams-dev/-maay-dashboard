"""move8 - legacy NSE F&O bhavcopy for dates the lake lacks (2012-01 .. 2014-08), public archive -> data-s3/lake/raw/fo/<YYYY>/.
Dates = cash sessions in lake cash_daily / 2012 cm zips. Missing = logged."""
import glob, json, os, time
import pandas as pd, requests
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36'}
days = set()
for y in (2013, 2014): days |= set(pd.read_parquet(os.path.join(ROOT, 'data-s3', 'lake', 'parquet', 'cash_daily', f'year={y}')).date.astype(str).str[:10])
days |= set(pd.read_parquet(os.path.join(ROOT, 'data-s3', 'lake', 'parquet', 'fo_membership', 'year=2012')).date.astype(str).str[:10])
miss, got = {}, 0
for d in sorted(x for x in days if x < '2014-09-01'):
    t = pd.Timestamp(d); mon = t.strftime('%b').upper(); name = f"fo{t:%d}{mon}{t:%Y}bhav.csv.zip"
    out = os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'fo', f'{t:%Y}'); os.makedirs(out, exist_ok=True); p = os.path.join(out, name)
    if os.path.exists(p) and os.path.getsize(p) > 1000: continue
    r = requests.get(f"https://nsearchives.nseindia.com/content/historical/DERIVATIVES/{t:%Y}/{mon}/{name}", headers=UA, timeout=30)
    if r.status_code == 200 and len(r.content) > 1000: open(p, 'wb').write(r.content); got += 1
    else: miss[d] = f'HTTP_{r.status_code}'
    time.sleep(0.3)
json.dump(miss, open(os.path.join(ROOT, 'data-s3', 'move8', 'fo-gap-missing.json'), 'w')); print('fetched', got, 'missing', len(miss))
