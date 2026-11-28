import json,random,statistics as st,datetime as D
B={};S=[]
for line in open((__import__('os').environ.get('BT_DIR','./bt'))+'/os/all.jsonl'):
    x=json.loads(line)
    if x['kind']=='BARS': B[(x['sym'],x['d'])]=(x['datr'],x['b'])
    else: S.append(x)
# nifty 5m open/close by time
nq=json.load(open((__import__('os').environ.get('BT_DIR','./bt'))+'/idx/NIFTY.json'))['chart']['result'][0];NC={};NO={}
for t,o,c in zip(nq['timestamp'],nq['indicators']['quote'][0]['open'],nq['indicators']['quote'][0]['close']):
    if c is None: continue
    d=D.datetime.utcfromtimestamp(t+19800);NO.setdefault(str(d.date()),o);NC[t*1000]=c
def nifty_ok(x):
    t=x['t']-(x['t']%300000)-300000
    c=NC.get(t);o=NO.get(x['d'])
    return None if c is None or o is None else (c>o)==(x['dir']>0)
def sim(x,mode):
    datr,b=B[(x['sym'],x['d'])];i=x['i']+1
    if not datr or i>=len(b): return None
    en=b[i][1];u=0.5*datr;s=x['dir'];cost=0.0006*en/u
    sl=en-s*u;tg=en+s*u
    for k in range(i,len(b)):
        t,o,h,l,c=b[k];hm=int(D.datetime.utcfromtimestamp(t/1000+19800).strftime('%H%M'))
        if (s>0 and l<=sl) or (s<0 and h>=sl): return -1-cost
        if mode=='sym' and ((s>0 and h>=tg) or (s<0 and l<=tg)): return 1-cost
        if hm>=1515: return s*(c-en)/u-cost
    return s*(b[-1][4]-en)/u-cost
def pf(r):
    g=sum(v for v in r if v>0);l=-sum(v for v in r if v<0);return g/l if l else 9
dates=sorted(set(x['d'] for x in S));mid=dates[len(dates)//2]
rand=[x for x in S if x['kind']=='RAND']
R={m:[sim(x,m) for x in rand] for m in ('sym','trend')}
for m in R: R[m]=[v for v in R[m] if v is not None]
def p95(m,n):
    random.seed(n);v=sorted(pf(random.sample(R[m],min(n,len(R[m])))) for _ in range(300));return v[285]
groups={
 'EMA 9/21 5m':lambda x:x['kind']=='EMA',
 'EMA + NIFTY':lambda x:x['kind']=='EMA' and nifty_ok(x),
 'ONE-SIDE STARTING':lambda x:x['kind']=='STARTING',
 'STARTING + NIFTY':lambda x:x['kind']=='STARTING' and nifty_ok(x),
 'STARTING + RVOL>=1.5':lambda x:x['kind']=='STARTING' and (x.get('rv') or 0)>=1.5,
 'STARTING score>=7':lambda x:x['kind']=='STARTING' and (x.get('score') or 0)>=7,
 'ONE-SIDE RUNNING':lambda x:x['kind']=='RUNNING',
 'RUNNING + NIFTY':lambda x:x['kind']=='RUNNING' and nifty_ok(x),
 'RANDOM':lambda x:x['kind']=='RAND',
}
out={}
for name,fn in groups.items():
    t=[x for x in S if fn(x)];row={'n':len(t),'perDay':round(len(t)/len(dates),1)}
    for m in ('sym','trend'):
        rs=[(sim(x,m),x['d']>=mid) for x in t];rs=[r for r in rs if r[0] is not None];v=[r[0] for r in rs]
        row[m]=dict(win=round(100*sum(a>0 for a in v)/len(v),1),avgR=round(sum(v)/len(v),3),pf=round(pf(v),2),
            h1=round(pf([a for a,h in rs if not h]),2),h2=round(pf([a for a,h in rs if h]),2),p95=round(p95(m,len(v)),2))
    out[name]=row
    print(f"{name:22s} n={row['n']:5d}/day={row['perDay']:6.1f} | 1:1 win={row['sym']['win']:5.1f} PF={row['sym']['pf']:.2f} h={row['sym']['h1']:.2f}/{row['sym']['h2']:.2f} p95={row['sym']['p95']:.2f} | trend PF={row['trend']['pf']:.2f} h={row['trend']['h1']:.2f}/{row['trend']['h2']:.2f} avgR={row['trend']['avgR']:+.3f} p95={row['trend']['p95']:.2f}")
# earliness: first STARTING vs first EMA same sym/day/dir
fs={};fe={}
for x in S:
    k=(x['sym'],x['d'],x['dir'])
    if x['kind']=='STARTING': fs[k]=min(fs.get(k,9e15),x['t'])
    if x['kind']=='EMA': fe[k]=min(fe.get(k,9e15),x['t'])
both=[(fe[k]-fs[k])/60000 for k in fs if k in fe]
print('pairs',len(both),'median minutes STARTING earlier than EMA',st.median(both),'STARTING first %',round(100*sum(v>0 for v in both)/len(both),1))
print('days',len(dates),dates[0],dates[-1])
json.dump(out,open((__import__('os').environ.get('BT_DIR','./bt'))+'/os/result.json','w'),indent=1)
