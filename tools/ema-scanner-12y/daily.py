import yfinance as yf, json, csv, math
rows=list(csv.reader(open('/tmp/fo.csv')))
syms=[r[1].strip() for r in rows[1:] if len(r)>1 and r[1].strip()]
stocks=[s for s in syms if s not in ('NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY','NIFTYNXT50','NIFTYFPI','Symbol')]
out={}
for i in range(0,len(stocks),50):
    ch=stocks[i:i+50]; tk=[s+'.NS' for s in ch]
    df=yf.download(tk,start='2013-06-01',end='2026-09-26',interval='1d',group_by='ticker',progress=False,auto_adjust=False,threads=True)
    for s,t in zip(ch,tk):
        try: d=df[t].dropna(subset=['Close'])
        except Exception: continue
        out[s]=[[ix.strftime('%Y-%m-%d'),float(r['Open']),float(r['High']),float(r['Low']),float(r['Close']),None if math.isnan(r['Volume']) else float(r['Volume'])] for ix,r in d.iterrows()]
json.dump(out,open('daily.json','w'))
import collections
first=collections.Counter(v[0][0][:4] for v in out.values() if v)
print(len(out),'symbols; first-year counts',sorted(first.items()))
