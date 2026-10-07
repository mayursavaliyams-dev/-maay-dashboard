import json, gzip, os, glob, datetime as dt, collections, sys
COST=float(os.environ.get('COST_PCT','2.5'))/100   # round-trip spread+charges, fraction of entry premium (assumption)
MIN_DAYS_LEFT=7; MAXHOLD=5; SL=0.30; TGT=0.60
sig=json.load(open('signals.json'))['signals']
by_entry=collections.defaultdict(list)
for s in sig: by_entry[s['nextOpenDay']].append(s)
files=sorted(glob.glob('bhav/*.json.gz')); days=[os.path.basename(f)[:10] for f in files]
open_pos=[]; trades=[]; skips=collections.Counter()
prev=None; prev_idx={}
def load(f):
    j=json.load(gzip.open(f,'rt')); idx={}
    for o in j['opt']: idx[(o[0],o[1],o[2],o[3])]=o
    by=collections.defaultdict(list)
    for o in j['opt']: by[(o[0],o[1],o[3])].append(o)
    return j,idx,by
for f,day in zip(files,days):
    j,idx,by=load(f)
    still=[]
    for p in open_pos:
        o=idx.get((p['symbol'],p['expiry'],p['strike'],p['type']))
        traded = o is not None and o[4]>0 and o[9]>0
        # variant C: SL/TGT on today's range (skip entry day's own open already used)
        if o is not None and p['C'] is None and traded and day>p['entryDay']:
            lo,hi=o[6],o[5]
            if lo<=p['entry']*(1-SL): p['C']=(-SL,'SL',day)
            elif hi>=p['entry']*(1+TGT): p['C']=(TGT,'TGT',day)
        # NOTE: bhavcopy SETTLE for an option on its expiry day is the UNDERLYING's final
        # settlement, not the option's value — so it is never used as an option price.
        # An untraded day falls back to the option's CLOSE (last traded, may be stale; marked).
        def px_open():
            if o is None: return None,'MISSING'
            if o[4]>0 and o[9]>0: return o[4],'OPEN'
            return (o[7] if o[7]>0 else None),'STALE_CLOSE'
        def px_close():
            if o is None: return None,'MISSING'
            if o[7]>0 and o[9]>0: return o[7],'CLOSE'
            return (o[7] if o[7]>0 else None),'STALE_CLOSE'
        def intrinsic():
            f=j['fut'].get(p['symbol'])
            if not f: return None
            S=f[2] if f[0]==p['expiry'] else f[1]     # final settlement when the future expires today
            return max(0.0, S-p['strike']) if p['type']=='CE' else max(0.0, p['strike']-S)
        done=False
        p['held']+=1 if day>p['entryDay'] else 0
        if p['B'] is None and p['held']>=MAXHOLD:
            px,how=px_close(); p['B']=((px/p['entry']-1) if px is not None else None,'MAXHOLD5/'+how,day)
        if p['exitDay'] is not None and day>=p['exitDay'] and p['A'] is None:
            px,how=px_open(); p['A']=((px/p['entry']-1) if px is not None else None,'REVERSE/'+how,day)
        if day>=p['expiry']:
            px,how=px_close()
            if day==p['expiry'] and o is not None:   # contract unchanged (a split/bonus re-strikes it and the key disappears)
                iv=intrinsic()
                if iv is not None: px,how=iv,'INTRINSIC'
            r=(px/p['entry']-1) if px is not None else None
            for k in 'AB':
                if p[k] is None: p[k]=(r,'EXPIRY/'+how,day)
        if p['A'] is not None and p['B'] is not None:
            if p['C'] is None: p['C']=p['A']
            trades.append(p); done=True
        if not done: still.append(p)
    open_pos=still
    # entries
    for s in by_entry.get(day,[]):
        if prev is None or s['symbol'] not in prev['fut']: skips['no F&O / no future on signal day']+=1; continue
        fclose=prev['fut'][s['symbol']][1]
        t='CE' if s['leg']=='CE' else 'PE'
        exps=sorted({k[1] for k in by if k[0]==s['symbol'] and k[2]==t})
        exps=[e for e in exps if (dt.date.fromisoformat(e)-dt.date.fromisoformat(day)).days>=MIN_DAYS_LEFT]
        if not exps: skips['no expiry with 7+ days']+=1; continue
        e=exps[0]; rows=by[(s['symbol'],e,t)]
        k=min(rows,key=lambda o:abs(o[2]-fclose))
        if not (k[4]>0 and k[9]>0): skips['ATM contract not traded at entry']+=1; continue
        pk=prev_idx.get((k[0],k[1],k[2],k[3]))
        if not pk or not (pk[7]>0) or not (0.5<=k[4]/pk[7]<=2) or k[4]<0.002*fclose:
            skips['entry print not confirmed by previous close (bad/stale print)']+=1; continue
        open_pos.append({**s,'type':t,'expiry':e,'strike':k[2],'entry':k[4],'entryDay':day,'fut':fclose,'held':0,'A':None,'B':None,'C':None,'fmt':j['fmt']})
    prev=j; prev_idx=idx
print('trades',len(trades),'still open',len(open_pos),'skips',dict(skips))
out=[]
for p in trades:
    row={k:p[k] for k in ['symbol','day','dir','leg','filtered','adxOk','trendOk','stOk','entryDay','expiry','strike','entry','fut','underlyingPct','fmt']}
    for k in 'ABC':
        r,why,d=p[k]; row[k+'_gross']=None if r is None else round(r*100,3); row[k+'_net']=None if r is None else round((r-COST)*100,3); row[k+'_why']=why; row[k+'_day']=d
    out.append(row)
json.dump({'cost':COST,'trades':out,'skips':dict(skips),'openAtEnd':len(open_pos),'days':[days[0],days[-1]],'nDays':len(days)},open('trades.json','w'))
