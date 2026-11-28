import json,random,math
D=json.load(open(__import__('os').environ.get('BT_DIR','./bt')+'/feat_rows.json'));R=D['rows'];RA=D['rand']
def pf(rs):
    g=sum(r for r in rs if r>0);l=-sum(r for r in rs if r<0);return g/l if l else 9
def p95(n):
    random.seed(n);v=sorted(pf(random.sample(RA,min(n,len(RA)))) for _ in range(300));return v[285]
def ci_low_win(rs):
    n=len(rs);p=sum(r>0 for r in rs)/n;z=1.96
    return (p+z*z/(2*n)-z*math.sqrt(p*(1-p)/n+z*z/(4*n*n)))/(1+z*z/n)
F={
 'base 9/21':lambda x:True,
 'RVOL>=1.5':lambda x:(x['rv'] or 0)>=1.5,
 'RVOL>=2':lambda x:(x['rv'] or 0)>=2,
 'RVOL>=3':lambda x:(x['rv'] or 0)>=3,
 'ATR expand>=1.3':lambda x:(x['atrx'] or 0)>=1.3,
 'ATR expand>=1.6':lambda x:(x['atrx'] or 0)>=1.6,
 'squeeze (BW<20%ile)':lambda x:x['sq'] is not None and x['sq']<0.2,
 'day range>=0.8 dATR':lambda x:x['rng']>=0.8,
 'move side>=0.5 dATR':lambda x:x['mov']>=0.5,
 'gap>=0.5 dATR':lambda x:x['gap']>=0.5,
 'VWAP side':lambda x:x['vwap'],
 'NIFTY agrees':lambda x:x['nifty'] is True,
 'EMA50 side':lambda x:x['e50'],
 'before 11:30':lambda x:x['hm']<1130,
 'C: RVOL2+ATRx1.3':lambda x:(x['rv'] or 0)>=2 and (x['atrx'] or 0)>=1.3,
 'C: RVOL2+VWAP+NIFTY':lambda x:(x['rv'] or 0)>=2 and x['vwap'] and x['nifty'] is True,
 'C: RVOL2+move0.5':lambda x:(x['rv'] or 0)>=2 and x['mov']>=0.5,
 'C: RVOL2+ATRx1.3+<11:30':lambda x:(x['rv'] or 0)>=2 and (x['atrx'] or 0)>=1.3 and x['hm']<1130,
 'C: RVOL2+EMA50+<11:30':lambda x:(x['rv'] or 0)>=2 and x['e50'] and x['hm']<1130,
 'C: RVOL2+VWAP+NIFTY+<11:30':lambda x:(x['rv'] or 0)>=2 and x['vwap'] and x['nifty'] is True and x['hm']<1130,
 'C: move0.5+NIFTY+VWAP':lambda x:x['mov']>=0.5 and x['nifty'] is True and x['vwap'],
}
for name,fn in F.items():
    t=[x for x in R if fn(x)];rs=[x['r'] for x in t]
    if len(rs)<50: print(name,len(rs),'too few');continue
    a=[x['r'] for x in t if not x['half']];b=[x['r'] for x in t if x['half']]
    print(f"{name:30s} n={len(rs):6d} win={100*sum(r>0 for r in rs)/len(rs):5.1f} avgR={sum(rs)/len(rs):+.3f} PF={pf(rs):.2f} h1={pf(a):.2f} h2={pf(b):.2f} p95={p95(len(rs)):.2f} days={len(set(x['d'] for x in t))}")
