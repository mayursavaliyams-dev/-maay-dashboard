import warnings;warnings.filterwarnings("ignore")
import json,glob,random,sys,datetime as D,math
from collections import defaultdict

COST=0.0006;SLM=3
def load(f):
    r=json.load(open(f))['chart']['result'][0];q=r['indicators']['quote'][0];out=[]
    for i,t in enumerate(r['timestamp']):
        o,h,l,c,v=q['open'][i],q['high'][i],q['low'][i],q['close'][i],q['volume'][i]
        if None in (o,h,l,c): continue
        d=D.datetime.utcfromtimestamp(t+19800);hm=d.hour*100+d.minute
        if 915<=hm<=1525: out.append((d.date(),hm,o,h,l,c,v or 0))
    return out
def ema(xs,n):
    a=2/(n+1);v=None;o=[]
    for x in xs: v=x if v is None else a*x+(1-a)*v;o.append(v)
    return o
def atr(b,n=14):
    o=[];v=None;pc=None
    for x in b:
        h,l,c=x[3],x[4],x[5];tr=h-l if pc is None else max(h-l,abs(h-pc),abs(l-pc));pc=c
        v=tr if v is None else (v*(n-1)+tr)/n;o.append(v)
    return o
# NIFTY: per (date,hm) close, and day open
nb=load(__import__('os').environ.get('BT_DIR','./bt')+'/idx/NIFTY.json');NC={(x[0],x[1]):x[5] for x in nb};NO={}
for x in nb: NO.setdefault(x[0],x[2])
def trade(b,c,e9,e21,A,i,s):
    j=i+1
    if j>=len(b) or b[j][0]!=b[i][0]: return None
    en=b[j][2];risk=A[i]*SLM
    sl=en-s*risk;tg=en+s*2*risk;ex=None;mfe=0
    for k in range(j,len(b)):
        if b[k][0]!=b[j][0]: ex=c[k-1];break
        h,l=b[k][3],b[k][4]
        if (s==1 and l<=sl) or (s==-1 and h>=sl): ex=sl;break
        if (s==1 and h>=tg) or (s==-1 and l<=tg): ex=tg;break
        if b[k][1]>=1515: ex=c[k];break
        if k>j and s*(e9[k]-e21[k])<0: ex=c[k];break
    if ex is None: ex=c[-1]
    return (s*(ex-en)-COST*en)/risk
rows=[];rand=[]
for f in sorted(glob.glob(__import__('os').environ.get('BT_DIR','./bt')+'/raw/*.json')):
    b=load(f)
    if len(b)<2000: continue
    c=[x[5] for x in b];e9=ema(c,9);e21=ema(c,21);e50=ema(c,50);A=atr(b)
    days=sorted(set(x[0] for x in b));mid=days[len(days)//2]
    # daily ranges, day open, prev close
    dh=defaultdict(float);dl=defaultdict(lambda:1e18);do={};dc={}
    for x in b:
        dh[x[0]]=max(dh[x[0]],x[3]);dl[x[0]]=min(dl[x[0]],x[4]);do.setdefault(x[0],x[2]);dc[x[0]]=x[5]
    datr={}
    for k,d in enumerate(days):
        if k>=14: datr[d]=sum(dh[z]-dl[z] for z in days[k-14:k])/14
    hist=defaultdict(list);RV=[None]*len(b);ATRX=[None]*len(b);ahist=defaultdict(list)
    for i,x in enumerate(b):
        hs=hist[x[1]][-20:]
        if len(hs)>=10 and sum(hs)>0: RV[i]=x[6]/(sum(hs)/len(hs))
        hist[x[1]].append(x[6])
        ah=ahist[x[1]][-20:]
        if len(ah)>=10: ATRX[i]=A[i]/(sum(ah)/len(ah))
        ahist[x[1]].append(A[i])
    # session vwap, day hi/lo so far
    vw=[None]*len(b);hi=[0]*len(b);lo=[0]*len(b);pv=vv=0;cur=None
    for i,x in enumerate(b):
        if x[0]!=cur: cur=x[0];pv=vv=0;H=x[3];L=x[4]
        tp=(x[3]+x[4]+x[5])/3;pv+=tp*x[6];vv+=x[6];vw[i]=pv/vv if vv else None
        H=max(H,x[3]);L=min(L,x[4]);hi[i]=H;lo[i]=L
    # bollinger width percentile (squeeze)
    BW=[None]*len(b)
    for i in range(20,len(b)):
        w=c[i-20:i];m=sum(w)/20;sd=math.sqrt(sum((z-m)**2 for z in w)/20);BW[i]=sd/m
    for i in range(120,len(b)-1):
        x=b[i];d=x[0]
        if d not in datr or not(930<=x[1]<=1445): continue
        up=e9[i-1]<=e21[i-1] and e9[i]>e21[i];dn=e9[i-1]>=e21[i-1] and e9[i]<e21[i]
        if not(up or dn):
            if random.random()<0.01:
                s=random.choice([1,-1]);r=trade(b,c,e9,e21,A,i,s)
                if r is not None: rand.append(r)
            continue
        s=1 if up else -1;r=trade(b,c,e9,e21,A,i,s)
        if r is None: continue
        k=days.index(d);pclose=dc[days[k-1]]
        nc=NC.get((d,x[1]));nifty=None if nc is None else (1 if nc>NO[d] else -1)
        bwp=None
        if BW[i] is not None:
            past=[z for z in BW[i-100:i] if z is not None];bwp=sum(z<BW[i-1] for z in past)/len(past)
        rows.append(dict(r=r,s=s,half=d>=mid,d=str(d),hm=x[1],sym=f[4:-5],
          rv=RV[i],atrx=ATRX[i],e50=s*(c[i]-e50[i])>0,
          vwap=vw[i] is not None and s*(c[i]-vw[i])>0,
          rng=(hi[i]-lo[i])/datr[d],                  # day range so far / daily ATR
          mov=s*(c[i]-do[d])/datr[d],                 # move from open in trade side / daily ATR
          gap=abs(do[d]-pclose)/datr[d],
          nifty=None if nifty is None else nifty==s,
          sq=bwp))
json.dump(dict(rows=rows,rand=rand),open(__import__('os').environ.get('BT_DIR','./bt')+'/feat_rows.json','w'))
print(len(rows),len(rand))
