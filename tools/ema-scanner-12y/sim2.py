"""Stock-option variants on the same daily EMA 9/21 signals and the same NSE bhavcopy.
Uniform exit for every variant: first of (a) next open after the opposite cross,
(b) close of the 5th trading day held, (c) expiry at intrinsic value.
Costs: COST_PCT of each leg's premium, round trip (assumption; bhavcopy has no bid/ask)."""
import json, gzip, glob, os, collections, datetime as dt
COST=0.025; MAXHOLD=5
sig=json.load(open('signals.json'))['signals']
by_entry=collections.defaultdict(list)
for s in sig: by_entry[s['nextOpenDay']].append(s)
files=sorted(glob.glob('bhav/*.json.gz'))
# variant: (name, expiry_rank_min_days, legs[(side +1 buy/-1 sell, 'same'|'opp' type, strike offset in steps toward ITM(+)/OTM(-))], kind)
VARS=[
 ('ATM buy',            7,  [(+1,'same',0)],                'debit'),
 ('1 ITM buy',          7,  [(+1,'same',1)],                'debit'),
 ('2 ITM buy',          7,  [(+1,'same',2)],                'debit'),
 ('ATM buy, next month',25, [(+1,'same',0)],                'debit'),
 ('Debit spread ATM/1 OTM', 7, [(+1,'same',0),(-1,'same',-1)], 'debit'),
 ('Credit spread (sell ATM opp, buy 1 OTM opp)', 7, [(-1,'opp',0),(+1,'opp',-1)], 'credit'),
 ('Sell ATM opposite (naked)', 7, [(-1,'opp',0)],            'naked'),
 ('BASELINE sell ATM PE on every signal', 7, [(-1,'PE',0)],  'naked'),
 ('BASELINE sell ATM CE on every signal', 7, [(-1,'CE',0)],  'naked'),
]
def load(f):
    j=json.load(gzip.open(f,'rt')); idx={}; by=collections.defaultdict(list)
    for o in j['opt']: idx[(o[0],o[1],o[2],o[3])]=o; by[(o[0],o[1],o[3])].append(o)
    return j,idx,by
openp=[]; trades=[]; skips=collections.Counter(); prev=None; prev_idx={}
for f in files:
    day=os.path.basename(f)[:10]; j,idx,by=load(f)
    still=[]
    for p in openp:
        rows=[idx.get((p['symbol'],p['expiry'],L['strike'],L['type'])) for L in p['legs']]
        if day>p['entryDay']: p['held']+=1
        why=None; pxs=None
        if day>=p['expiry']:
            if day==p['expiry'] and all(r is not None for r in rows):
                fu=j['fut'].get(p['symbol']); S=fu[2] if fu and fu[0]==p['expiry'] else (fu[1] if fu else None)
                if S is not None: pxs=[max(0,S-L['strike']) if L['type']=='CE' else max(0,L['strike']-S) for L in p['legs']]; why='EXPIRY'
            if why is None: why='MISSING'
        elif p['exitDay'] and day>=p['exitDay']:
            if all(r is not None and r[7]>0 for r in rows): pxs=[r[4] if (r[4]>0 and r[9]>0) else r[7] for r in rows]; why='REVERSE'
            else: why='MISSING'
        elif p['held']>=MAXHOLD:
            if all(r is not None and r[7]>0 for r in rows): pxs=[r[7] for r in rows]; why='MAXHOLD5'
            else: why='MISSING'
        if why is None: still.append(p); continue
        rec={k:p[k] for k in ['variant','symbol','day','leg','filtered','entryDay','expiry','kind','fut','base']}; rec['exit']=why; rec['exitDay']=day
        if pxs is None: rec['ret']=None
        else:
            pnl=sum(L['side']*(x-L['entry']) for L,x in zip(p['legs'],pxs))       # per share
            if len(p['legs'])==2:
                # a two-leg vertical cannot lose more than its max risk nor gain more than width-risk;
                # a stale price on one leg (bhavcopy close of an untraded strike) can break that, so clip
                width=abs(p['legs'][0]['strike']-p['legs'][1]['strike']); lo,hi=-p['base'],width-p['base']
                rec['clipped']=bool(pnl<lo-1e-9 or pnl>hi+1e-9); pnl=min(max(pnl,lo),hi)
            cost=COST*sum(L['entry'] for L in p['legs'])
            base=p['base']
            rec['ret']=round((pnl-cost)/base*100,3); rec['gross']=round(pnl/base*100,3)
            rec['retSpot']=round((pnl-cost)/p['fut']*100,4); rec['grossSpot']=round(pnl/p['fut']*100,4)
        trades.append(rec)
    openp=still
    for s in by_entry.get(day,[]):
        if prev is None or s['symbol'] not in prev['fut']: skips['no F&O']+=1; continue
        fc=prev['fut'][s['symbol']][1]; same='CE' if s['leg']=='CE' else 'PE'; opp='PE' if same=='CE' else 'CE'
        for name,mind,legs,kind in VARS:
            t0=legs[0][1]; typ0=same if t0=='same' else opp if t0=='opp' else t0
            exps=sorted({k[1] for k in by if k[0]==s['symbol'] and k[2]==typ0 and (dt.date.fromisoformat(k[1])-dt.date.fromisoformat(day)).days>=mind})
            if not exps: skips[name+': no expiry']+=1; continue
            e=exps[0]; built=[]; ok=True
            for side,tt,off in legs:
                typ=same if tt=='same' else opp if tt=='opp' else tt
                rows=sorted(by.get((s['symbol'],e,typ),[]),key=lambda o:o[2]); ks=[o[2] for o in rows]
                if not ks: ok=False; break
                a=min(range(len(ks)),key=lambda i:abs(ks[i]-fc))
                # ITM for CE = lower strike; for PE = higher strike. off>0 → ITM, off<0 → OTM
                step=-off if typ=='CE' else off
                i=a+step
                if i<0 or i>=len(ks): ok=False; break
                r=rows[i]; pk=prev_idx.get((r[0],r[1],r[2],r[3]))
                if not (r[4]>0 and r[9]>0 and pk and pk[7]>0 and 0.5<=r[4]/pk[7]<=2 and r[4]>=0.001*fc): ok=False; break
                built.append({'side':side,'type':typ,'strike':r[2],'entry':r[4]})
            if not ok: skips[name+': leg not traded/unconfirmed']+=1; continue
            net=sum(L['side']*L['entry'] for L in built)     # >0 debit paid, <0 credit received
            if kind=='debit':
                if net<=0: skips[name+': bad debit']+=1; continue
                base=net
            elif kind=='credit':
                width=abs(built[0]['strike']-built[1]['strike']); credit=-net
                if credit<=0 or width<=credit: skips[name+': bad credit']+=1; continue
                base=width-credit                              # max risk
            else: base=-net                                    # premium received (margin is far larger)
            openp.append({'variant':name,'kind':kind,'fut':fc,**{k:s[k] for k in ['symbol','day','leg','filtered','exitDay']},'entryDay':day,'expiry':e,'legs':built,'base':base,'held':0})
    prev=j; prev_idx=idx
json.dump({'trades':trades,'skips':dict(skips),'open':len(openp)},open('variants.json','w'))
print('done',len(trades),dict(skips))
