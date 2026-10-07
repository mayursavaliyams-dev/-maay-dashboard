import requests, zipfile, io, csv, json, gzip, os, datetime as dt, sys, time
from concurrent.futures import ThreadPoolExecutor
CACHE='bhav'; os.makedirs(CACHE,exist_ok=True)
H={'User-Agent':'Mozilla/5.0','Referer':'https://www.nseindia.com/','Accept':'*/*'}
MON=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC']
S=requests.Session(); S.headers.update(H)
def get(url):
    for k in range(3):
        try:
            r=S.get(url,timeout=40)
            if r.status_code==404: return None
            if r.status_code==200 and r.content[:2]==b'PK': return r.content
        except Exception: pass
        time.sleep(1+k*2)
    return 'ERR'
def parse(day, raw, udiff):
    z=zipfile.ZipFile(io.BytesIO(raw)); txt=z.read(z.namelist()[0]).decode('utf-8','ignore')
    rd=csv.DictReader(io.StringIO(txt))
    fut={}; opts=[]
    def iso(e):
        return e if udiff else dt.datetime.strptime(e.strip(),'%d-%b-%Y').strftime('%Y-%m-%d')
    rows=[]
    for r in rd:
        if udiff:
            tp=r['FinInstrmTp']; sym=r['TckrSymb']
            if tp=='STF': rows.append(('F',sym,r['XpryDt'],0,'',r['OpnPric'],r['HghPric'],r['LwPric'],r['ClsPric'],r['SttlmPric'],r['TtlTradgVol'],r.get('NewBrdLotQty')))
            elif tp=='STO': rows.append(('O',sym,r['XpryDt'],r['StrkPric'],r['OptnTp'],r['OpnPric'],r['HghPric'],r['LwPric'],r['ClsPric'],r['SttlmPric'],r['TtlTradgVol'],r.get('NewBrdLotQty')))
        else:
            ins=r.get('INSTRUMENT','').strip()
            if ins=='FUTSTK': rows.append(('F',r['SYMBOL'].strip(),iso(r['EXPIRY_DT']),0,'',r['OPEN'],r['HIGH'],r['LOW'],r['CLOSE'],r['SETTLE_PR'],r['CONTRACTS'],None))
            elif ins=='OPTSTK': rows.append(('O',r['SYMBOL'].strip(),iso(r['EXPIRY_DT']),r['STRIKE_PR'],r['OPTION_TYP'].strip(),r['OPEN'],r['HIGH'],r['LOW'],r['CLOSE'],r['SETTLE_PR'],r['CONTRACTS'],None))
    for k,sym,exp,st,ot,o,h,l,c,s,v,lot in rows:
        if k=='F':
            if sym not in fut or exp<fut[sym][0]: fut[sym]=[exp,float(c),float(s)]
    exps={}
    for k,sym,exp,*_ in rows:
        if k=='O': exps.setdefault(sym,set()).add(exp)
    near={s:sorted(e)[:3] for s,e in exps.items()}
    for k,sym,exp,st,ot,o,h,l,c,s,v,lot in rows:
        if k!='O' or sym not in fut or exp not in near[sym]: continue
        st=float(st); f=fut[sym][1]
        if abs(st-f)/f>0.15: continue
        opts.append([sym,exp,st,ot,float(o),float(h),float(l),float(c),float(s),float(v or 0),int(float(lot)) if lot else None])
    return {'day':day,'fmt':'udiff' if udiff else 'legacy','fut':fut,'opt':opts}
def one(d):
    f=f'{CACHE}/{d}.json.gz'
    if os.path.exists(f): return d,'cached'
    y,m,dd=d.split('-'); ds=dt.date(int(y),int(m),int(dd))
    u=f'https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_{y}{m}{dd}_F_0000.csv.zip'
    l=f'https://nsearchives.nseindia.com/content/historical/DERIVATIVES/{y}/{MON[ds.month-1]}/fo{dd}{MON[ds.month-1]}{y}bhav.csv.zip'
    order=[(u,True),(l,False)] if ds>=dt.date(2024,7,1) else [(l,False),(u,True)]
    for url,ud in order:
        raw=get(url)
        if raw=='ERR': return d,'ERR'
        if raw is None: continue
        try: j=parse(d,raw,ud)
        except Exception as e: return d,'PARSE '+str(e)[:60]
        with gzip.open(f,'wt') as fh: json.dump(j,fh)
        return d,f"ok {len(j['fut'])}f {len(j['opt'])}o"
    open(f'{CACHE}/{d}.holiday','w').close(); return d,'holiday'
a=dt.date.fromisoformat(sys.argv[1]); b=dt.date.fromisoformat(sys.argv[2])
days=[]; x=a
while x<=b:
    if x.weekday()<5 and not os.path.exists(f'{CACHE}/{x}.holiday'): days.append(str(x))
    x+=dt.timedelta(days=1)
res={}
with ThreadPoolExecutor(3) as ex:
    for i,(d,s) in enumerate(ex.map(one,days)):
        res[s.split()[0]]=res.get(s.split()[0],0)+1
        if i%200==0: print(i,len(days),d,s,flush=True)
print(res)
