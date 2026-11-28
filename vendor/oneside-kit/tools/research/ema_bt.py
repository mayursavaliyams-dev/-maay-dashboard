import warnings;warnings.filterwarnings("ignore")
import json,glob,random,math,datetime as D,sys
COST=float(sys.argv[2]); SLM=float(sys.argv[3])
def load(f):
    r=json.load(open(f))['chart']['result'][0];q=r['indicators']['quote'][0]
    out=[]
    for i,t in enumerate(r['timestamp']):
        o,h,l,c,vv=q['open'][i],q['high'][i],q['low'][i],q['close'][i],q['volume'][i]
        if None in (o,h,l,c): continue
        d=D.datetime.utcfromtimestamp(t+19800)
        hm=d.hour*100+d.minute
        if hm<915 or hm>1525: continue
        out.append((d.date(),hm,o,h,l,c,vv or 0))
    return out
def ema(xs,n):
    a=2/(n+1);v=None;o=[]
    for x in xs: v=x if v is None else a*x+(1-a)*v; o.append(v)
    return o
def atr(b,n=14):
    o=[];v=None;pc=None
    for (_,_,_,h,l,c,_v) in b:
        tr=h-l if pc is None else max(h-l,abs(h-pc),abs(l-pc));pc=c
        v=tr if v is None else (v*(n-1)+tr)/n;o.append(v)
    return o
VARS=['V0 9/21','V1 +EMA50','V2 +EMA200','V3 9>21>50>200','V4 +50 slope','V5 V1+RVOL>=2','V6 V1+RVOL>=2+before 11:30','V7 V0+RVOL>=2']
def ok(v,side,i,c,e50,e200,e9,e21):
    s=1 if side=='L' else -1
    if v==0: return True
    if v==1: return s*(c[i]-e50[i])>0
    if v==2: return s*(c[i]-e200[i])>0
    if v==3: return s*(e9[i]-e21[i])>0 and s*(e21[i]-e50[i])>0 and s*(e50[i]-e200[i])>0
    if v==4: return s*(c[i]-e50[i])>0 and s*(e50[i]-e50[i-6])>0
def run_trade(b,c,e9,e21,A,i,s):
    # signal on close of bar i -> enter next open
    j=i+1
    if j>=len(b) or b[j][0]!=b[i][0]: return None
    en=b[j][2];risk=A[i]*SLM if A[i] else None;
    if not risk or risk<=0: return None
    sl=en-s*risk;tg=en+s*2*risk
    for k in range(j,len(b)):
        if b[k][0]!=b[j][0]: k-=1;ex=c[k];break
        h,l=b[k][3],b[k][4]
        if s==1 and l<=sl: ex=sl;break
        if s==-1 and h>=sl: ex=sl;break
        if s==1 and h>=tg: ex=tg;break
        if s==-1 and l<=tg: ex=tg;break
        if b[k][1]>=1515: ex=c[k];break
        if k>j and s*(e9[k]-e21[k])<0: ex=c[k];break
    else: ex=c[-1]
    r=(s*(ex-en)-COST*en)/risk
    return r
trades={v:[] for v in range(8)};cands=[]
for f in sorted(glob.glob(sys.argv[1]+'/*.json')):
    b=load(f)
    if len(b)<2000: continue
    c=[x[5] for x in b];e9=ema(c,9);e21=ema(c,21);e50=ema(c,50);e200=ema(c,200);A=atr(b)
    from collections import defaultdict
    hist=defaultdict(list);RV=[None]*len(b)
    for i,x in enumerate(b):
        hs=hist[x[1]][-20:]
        if len(hs)>=10 and sum(hs)>0: RV[i]=x[6]/(sum(hs)/len(hs))
        hist[x[1]].append(x[6])
    days=sorted(set(x[0] for x in b));start=days[5];mid=days[len(days)//2]
    for i in range(1,len(b)-1):
        if b[i][0]<start: continue
        hm=b[i][1]
        if hm<930 or hm>1445: continue
        cands.append((f,i))
        up=e9[i-1]<=e21[i-1] and e9[i]>e21[i];dn=e9[i-1]>=e21[i-1] and e9[i]<e21[i]
        if not(up or dn): continue
        s=1 if up else -1;side='L' if up else 'S'
        r=run_trade(b,c,e9,e21,A,i,s)
        if r is None: continue
        rv=RV[i]
        for v in range(8):
            if v==5 and not(ok(1,side,i,c,e50,e200,e9,e21) and rv and rv>=2): continue
            if v==6 and not(ok(1,side,i,c,e50,e200,e9,e21) and rv and rv>=2 and b[i][1]<1130): continue
            if v==7 and not(rv and rv>=2): continue
            if v>=5 or ok(v,side,i,c,e50,e200,e9,e21): trades[v].append((r,b[i][0]>=mid,b[i][0]))
    # random baseline pool: store per-file trades at random bars
    random.seed(hash(f)%1000)
    pool=[]
    for _ in range(60):
        i=random.randint(1,len(b)-2)
        if b[i][0]<start or not(930<=b[i][1]<=1445): continue
        s=random.choice([1,-1]);r=run_trade(b,c,e9,e21,A,i,s)
        if r is not None: pool.append(r)
    trades.setdefault('rand',[]).extend(pool)
def pf(rs):
    g=sum(r for r in rs if r>0);l=-sum(r for r in rs if r<0);return g/l if l else float('inf')
def mdd(rs):
    p=m=d=0
    for r in rs: p+=r;m=max(m,p);d=max(d,m-p)
    return d
rand=trades['rand'];random.seed(1)
res=[]
for v in range(8):
    t=trades[v];rs=[x[0] for x in t]
    if not rs: continue
    n=len(rs);rp=sorted(pf(random.sample(rand,min(n,len(rand)))) for _ in range(300))
    p95=rp[int(.95*len(rp))]
    a=[x[0] for x in t if not x[1]];bb=[x[0] for x in t if x[1]]
    res.append(dict(v=VARS[v],n=n,win=round(100*sum(r>0 for r in rs)/n,1),avgR=round(sum(rs)/n,3),pf=round(pf(rs),2),
      pf_first=round(pf(a),2),pf_last=round(pf(bb),2),mddR=round(mdd(sorted(t,key=lambda x:x[2]) and [x[0] for x in sorted(t,key=lambda x:x[2])]),1),
      rand_p95=round(p95,2),beats=pf(rs)>p95,perday=round(n/len(set(x[2] for x in t)),1)))
print(json.dumps(dict(randPF=round(pf(rand),2),randN=len(rand),res=res),indent=1))
