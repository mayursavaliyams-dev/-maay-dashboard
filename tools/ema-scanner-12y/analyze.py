import json,pandas as pd,numpy as np
J=json.load(open('trades.json')); t=pd.DataFrame(J['trades']); t['year']=t.day.str[:4]
rng=np.random.default_rng(7)
def st(s):
    s=s.dropna()
    if not len(s): return dict(n=0)
    pos=s[s>0].sum(); neg=-s[s<0].sum()
    bs=[rng.choice(s.values,len(s)).mean() for _ in range(1000)]
    return dict(n=len(s),avg=round(s.mean(),2),median=round(s.median(),2),hit=round((s>0).mean()*100,1),pf=round(pos/neg,2) if neg else None,
                ci=(round(np.percentile(bs,2.5),2),round(np.percentile(bs,97.5),2)),rs_per_10k=round(s.sum()*100))
R={'meta':{k:J[k] for k in ['cost','skips','openAtEnd','days','nDays']}}
for v,name in [('A','cross-to-cross/expiry'),('B','max 5 days'),('C','SL30/TGT60')]:
    R[v]={'name':name,'all':st(t[v+'_net']),'filtered':st(t[t.filtered][v+'_net']),'gross_all':st(t[v+'_gross']),
          'CE':st(t[t.leg=='CE'][v+'_net']),'PE':st(t[t.leg=='PE'][v+'_net']),
          'years':{y:{'all':st(g[v+'_net']),'filtered':st(g[g.filtered][v+'_net'])} for y,g in t.groupby('year')}}
R['underlying']={'all':st(t.underlyingPct),'filtered':st(t[t.filtered].underlyingPct)}
json.dump(R,open('analysis.json','w'),indent=1,default=str)
print(J['meta'] if 'meta' in J else R['meta'])
for v in 'ABC':
    print(v,R[v]['name']); print('  all ',R[v]['all']); print('  filt',R[v]['filtered']); print('  gross all',R[v]['gross_all'])
print('underlying',R['underlying'])
