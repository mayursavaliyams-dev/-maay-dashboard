"""move8 - NSE legacy cash bhavcopy for 2012 (cmDDMONYYYYbhav.csv.zip, public archive) -> data-s3/lake/raw/cm/2012/.
Dates = F&O sessions from data-s3/lake fo_membership. Missing = logged, never filled."""
import os, time, json
import pandas as pd, requests
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'cm', '2012'); os.makedirs(OUT, exist_ok=True)
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36'}
days = sorted(pd.read_parquet(os.path.join(ROOT, 'data-s3', 'lake', 'parquet', 'fo_membership', 'year=2012')).date.astype(str).str[:10].unique())
miss = {}
for d in days:
    t = pd.Timestamp(d); name = f"cm{t:%d}{t.strftime('%b').upper()}{t:%Y}bhav.csv.zip"; p = os.path.join(OUT, name)
    if os.path.exists(p) and os.path.getsize(p) > 1000: continue
    r = requests.get(f"https://nsearchives.nseindia.com/content/historical/EQUITIES/{t:%Y}/{t.strftime('%b').upper()}/{name}", headers=UA, timeout=30)
    if r.status_code == 200 and len(r.content) > 1000: open(p, 'wb').write(r.content)
    else: miss[d] = f'HTTP_{r.status_code}'
    time.sleep(0.3)
json.dump(miss, open(os.path.join(OUT, 'missing.json'), 'w')); print(len(days), 'missing', len(miss))
