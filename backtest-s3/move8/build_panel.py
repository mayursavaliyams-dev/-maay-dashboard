"""move8 - one daily F&O-stock panel 2012-01 .. 2026-11 (date, sym, close, prevClose, ret).
2012: NSE legacy cash bhavcopy zips; 2013-01..2014-08: S3 lake cash_daily (same NSE files); 2014-09 on: bt-data/bhav-equity.
F&O membership 2012-2014-08 = FUTSTK symbols of that day's legacy F&O bhavcopy. prevClose = NSE published (exchange-adjusted)."""
import glob, os, zipfile
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
fr = []   # F&O membership = FUTSTK symbols in that day's legacy F&O bhavcopy (lake fo_membership has a 2013-08..2014-08 gap)
for y in (2012, 2013, 2014):
    for f in glob.glob(os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'fo', str(y), 'fo*bhav.csv.zip')):
        z = zipfile.ZipFile(f); c = pd.read_csv(z.open(z.namelist()[0]), usecols=['INSTRUMENT', 'SYMBOL', 'TIMESTAMP'])
        c = c[c.INSTRUMENT.str.strip() == 'FUTSTK']
        if len(c): fr.append(pd.DataFrame({'date': pd.to_datetime(os.path.basename(f)[2:11], format='%d%b%Y').strftime('%Y-%m-%d'), 'sym': c.SYMBOL.str.strip().unique()}))
fo = pd.concat(fr).drop_duplicates()
rows = []
for f in sorted(glob.glob(os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'cm', '2012', '*.zip'))):
    z = zipfile.ZipFile(f); c = pd.read_csv(z.open(z.namelist()[0])); c.columns = [x.strip() for x in c.columns]
    c = c[c.SERIES.str.strip() == 'EQ']; c['date'] = pd.to_datetime(c.TIMESTAMP.str.strip(), format='%d-%b-%Y').dt.strftime('%Y-%m-%d')
    rows.append(c.rename(columns={'SYMBOL': 'sym', 'CLOSE': 'close', 'PREVCLOSE': 'prevClose', 'TOTTRDQTY': 'vol'})[['date', 'sym', 'close', 'prevClose', 'vol']])
a = pd.concat(rows)
b = pd.concat([pd.read_parquet(os.path.join(ROOT, 'data-s3', 'lake', 'parquet', 'cash_daily', f'year={y}')) for y in (2013, 2014)])
b = b[b.series == 'EQ']; b['date'] = b.date.astype(str).str[:10]
b = b.rename(columns={'prev_close': 'prevClose', 'volume': 'vol'})[['date', 'sym', 'close', 'prevClose', 'vol']]
old = pd.concat([a, b]); old = old[old.date < '2014-09-01'].merge(fo, on=['date', 'sym'])
new = pd.read_parquet(os.path.join(ROOT, 'data-s3', 'bigmove12', 'eq12y.parquet'))[['date', 'sym', 'close', 'prevClose', 'vol']]
P = pd.concat([old, new]).drop_duplicates(['date', 'sym']).sort_values(['date', 'sym'])
P['ret'] = (P.close / P.prevClose - 1) * 100
P.to_parquet(os.path.join(ROOT, 'data-s3', 'move8', 'panel2012.parquet'), index=False)
m = P[P.ret.abs() >= 8]
print(len(P), P.date.min(), P.date.max(), P.date.nunique(), 'moves>=8', len(m), m.groupby(m.date.str[:4]).size().to_dict())
