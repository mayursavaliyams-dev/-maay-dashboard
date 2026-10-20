"""Offline historical F&O event-study extraction. Source inputs are never modified."""
import argparse, csv, datetime as dt, gzip, hashlib, io, json, math, re, sqlite3, zipfile
from pathlib import Path
from functools import lru_cache

FIELDS = 'date symbol expiry strike option_type open high low close settle oi change_oi volume lot underlying underlying_source source_id coverage'.split()

def number(v):
    try:
        n=float(v)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError): return None

@lru_cache(maxsize=4096)
def date(v):
    for fmt in ('%Y-%m-%d','%d-%b-%Y','%d%b%Y'):
        try: return dt.datetime.strptime(str(v).strip(),fmt).date().isoformat()
        except ValueError: pass
    return None

def rows(path):
    if path.suffix=='.zip':
        with zipfile.ZipFile(path) as z:
            files=[n for n in z.namelist() if n.lower().endswith('.csv')]
            if len(files)!=1: raise ValueError('Expected one CSV member')
            with z.open(files[0]) as f: yield from csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig'))
    else:
        with gzip.open(path,'rt',encoding='utf-8-sig',newline='') as f: yield from csv.DictReader(f)

def option(r, day, source_id, raw=False):
    if raw:
        legacy='INSTRUMENT' in r
        if r.get('INSTRUMENT' if legacy else 'FinInstrmTp') != ('OPTSTK' if legacy else 'STO'): return None
        names=['SYMBOL','EXPIRY_DT','STRIKE_PR','OPTION_TYP','OPEN','HIGH','LOW','CLOSE','SETTLE_PR','OPEN_INT','CHG_IN_OI','CONTRACTS'] if legacy else ['TckrSymb','XpryDt','StrkPric','OptnTp','OpnPric','HghPric','LwPric','ClsPric','SttlmPric','OpnIntrst','ChngInOpnIntrst','TtlTradgVol']
        vals=[r.get(k) for k in names]
        sym,expiry,strike,typ=vals[:4]
        nums=[number(v) for v in vals[4:]]
        raw_date=r.get('TIMESTAMP' if legacy else 'TradDt')
        row_day=date(raw_date) if raw_date else day
        return (row_day,sym,date(expiry),number(strike),typ,*nums,number(r.get('NewBrdLotQty')),number(r.get('UndrlygPric')),'udiff' if not legacy else None,source_id,'FULL_RAW_FO')
    if r.get('type') not in ('CE','PE'): return None
    return (r.get('date'),r.get('sym'),date(r.get('expiry')),number(r.get('strike')),r.get('type'),*[number(r.get(k)) for k in ['open','high','low','close','settle','oi','chgOi','vol','lot','under']],r.get('underSrc'),source_id,'FILTERED_NEAR2_BAND10')

def valid(r, day):
    return r and r[0]==day and r[1] and r[2] and r[2]>=day and r[3] is not None and r[3]>0 and r[4] in ('CE','PE') and all(r[i] is None or r[i]>=0 for i in [5,6,7,8,9,10,12,13,14])

def raw_day(p):
    m=re.search(r'fo(\d{2}[A-Z]{3}\d{4})bhav',p.name,re.I)
    if m:return date(m[1])
    m=re.search(r'_(\d{8})_F_',p.name)
    return dt.datetime.strptime(m[1],'%Y%m%d').date().isoformat() if m else None

def connect(path):
    c=sqlite3.connect(path)
    c.executescript('''PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS options(date TEXT,symbol TEXT,expiry TEXT,strike REAL,option_type TEXT,open REAL,high REAL,low REAL,close REAL,settle REAL,oi REAL,change_oi REAL,volume REAL,lot REAL,underlying REAL,underlying_source TEXT,source_id INTEGER,coverage TEXT,PRIMARY KEY(date,symbol,expiry,strike,option_type)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS stocks(date TEXT,symbol TEXT,open REAL,high REAL,low REAL,close REAL,prev_close REAL,volume REAL,source_id INTEGER,PRIMARY KEY(date,symbol)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS sources(id INTEGER PRIMARY KEY,path TEXT UNIQUE,sha256 TEXT,bytes INTEGER,kind TEXT);
    CREATE TABLE IF NOT EXISTS sessions(date TEXT PRIMARY KEY,has_options INTEGER,has_stocks INTEGER,option_scope TEXT);
    CREATE TABLE IF NOT EXISTS issues(date TEXT,kind TEXT,identity TEXT,details TEXT);
    CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT);
    ''')
    return c

def source(c,p,kind):
    b=p.read_bytes(); h=hashlib.sha256(b).hexdigest()
    old=c.execute('SELECT id,sha256 FROM sources WHERE path=?',(str(p),)).fetchone()
    if old:
        if old[1]!=h: raise ValueError('Source changed: '+str(p))
        return old[0]
    return c.execute('INSERT INTO sources(path,sha256,bytes,kind) VALUES(?,?,?,?)',(str(p),h,len(b),kind)).lastrowid

def extract(root,out,start,end,limit=None,additional_raw_dirs=None):
    out.mkdir(parents=True,exist_ok=True); c=connect(out/'event-data.sqlite')
    additional_raw_dirs=list(additional_raw_dirs or [])
    request_obj={'root':str(root),'from':start,'to':end}
    if additional_raw_dirs: request_obj['additional_raw_dirs']=[str(p) for p in additional_raw_dirs]
    request=json.dumps(request_obj,sort_keys=True)
    old=c.execute("SELECT value FROM metadata WHERE key='request'").fetchone()
    if old and old[0]!=request:
        c.close()
        raise ValueError('Output belongs to a different source/date request')
    if not old and additional_raw_dirs and c.execute('SELECT 1 FROM sessions LIMIT 1').fetchone():
        c.close()
        raise ValueError('Additional raw inputs require a new version directory for an existing unversioned database')
    c.execute("INSERT OR IGNORE INTO metadata VALUES('request',?)",(request,));c.commit()
    raw={raw_day(p):p for p in (root/'data-s3/lake/raw/fo').rglob('*.zip') if raw_day(p)}
    overridden={}
    for directory in additional_raw_dirs:
        if not directory.is_dir():
            c.close()
            raise ValueError('Additional raw directory missing: '+str(directory))
        for p in sorted(directory.rglob('*.zip')):
            day=raw_day(p)
            if not day: continue
            if day in raw: overridden.setdefault(day,[]).append(raw[day])
            raw[day]=p
    caches={p.name[4:8]+'-'+p.name[8:10]+'-'+p.name[10:12]:p for p in (root/'bt-data/bhav-stocks').glob('stk-*.csv.gz')}
    eq={p.name[3:7]+'-'+p.name[7:9]+'-'+p.name[9:11]:p for p in (root/'bt-data/bhav-equity').glob('eq-*.csv.gz')}
    days=sorted(d for d in raw.keys()|caches.keys()|eq.keys() if start<=d<=end)
    if limit: days=days[:limit]
    for n,day in enumerate(days):
        if c.execute('SELECT 1 FROM sessions WHERE date=?',(day,)).fetchone(): continue
        issues=[]; opts={}; scope=None
        for previous in overridden.get(day,[]):
            sid=source(c,previous,'raw_fo_overridden')
            issues.append((day,'RAW_SOURCE_OVERRIDE',str(previous),json.dumps({'selected':str(raw[day]),'previous_source_id':sid})))
        for p,israw in [(raw.get(day),True),(caches.get(day),False)]:
            if p is None:continue
            sid=source(c,p,'raw_fo' if israw else 'filtered_options')
            for r in rows(p):
                v=option(r,day,sid,israw)
                if v is None:continue
                if not valid(v,day): issues.append((day,'INVALID_OPTION',str(v[:5]),json.dumps(v)));continue
                key=v[:5]
                if key in opts:
                    old=opts[key]
                    mismatch={FIELDS[i]:[old[i],v[i]] for i in range(5,13) if old[i]!=v[i]}
                    if mismatch:issues.append((day,'VALUE_MISMATCH',json.dumps(key),json.dumps(mismatch)))
                    elif old[16]==sid:issues.append((day,'DUPLICATE_IDENTICAL',json.dumps(key),str(p)))
                    # Preserve raw data priority; cache only enriches explicit reference metadata.
                    if old[14] is None and v[14] is not None: opts[key]=old[:13]+(v[13],v[14],v[15])+old[16:]
                else: opts[key]=v
            if israw:scope='FULL_RAW_FO'
            elif scope is None:scope='FILTERED_NEAR2_BAND10'
        c.executemany('INSERT INTO options VALUES('+','.join('?' for _ in FIELDS)+')',opts.values())
        stocks={}
        if day in eq:
            p=eq[day];sid=source(c,p,'filtered_cash_equity')
            for r in rows(p):
                v=(r.get('date'),r.get('sym'),*[number(r.get(k)) for k in ['open','high','low','close','prevClose','vol']],sid)
                if v[0]!=day or not v[1] or v[5] is None or v[5]<=0:
                    issues.append((day,'INVALID_STOCK',str(v[:2]),json.dumps(v)));continue
                if v[:2] in stocks:issues.append((day,'DUPLICATE_STOCK',str(v[:2]),json.dumps(v)))
                else:stocks[v[:2]]=v
            c.executemany('INSERT INTO stocks VALUES(?,?,?,?,?,?,?,?,?)',stocks.values())
        c.executemany('INSERT INTO issues VALUES(?,?,?,?)',issues)
        c.execute('INSERT INTO sessions VALUES(?,?,?,?)',(day,int(bool(opts)),int(bool(stocks)),scope));c.commit()
        if n%20==0: print(json.dumps({'day':day,'processed':n+1,'days':len(days),'options':len(opts),'issues':len(issues)}),flush=True)
    c.execute("INSERT OR REPLACE INTO metadata VALUES('units',?)",(json.dumps({'oi':'underlying shares','volume':'contracts','stock_volume':'shares','price':'INR','calendar':'OBSERVED_ONLY','adjustment':'UNADJUSTED; corporate actions must be checked','universe':'historical OPTSTK; not current constituents'}),))
    c.commit()
    summary={'from':start,'to':end,'calendar':'OBSERVED_ONLY','counts':{},'yearly':[],'missing_weekdays_not_verified_holidays':[]}
    for table in ['options','stocks','sessions','sources','issues']:summary['counts'][table]=c.execute('SELECT count(*) FROM '+table).fetchone()[0]
    summary['counts']['symbols']=c.execute('SELECT count(DISTINCT symbol) FROM options').fetchone()[0]
    summary['yearly']=[dict(zip(['year','days','rows','symbols','scope'],r)) for r in c.execute('SELECT substr(date,1,4),count(DISTINCT date),count(*),count(DISTINCT symbol),coverage FROM options GROUP BY substr(date,1,4),coverage')]
    have={r[0] for r in c.execute('SELECT date FROM sessions')};d=dt.date.fromisoformat(start)
    while d.isoformat()<=end:
        if d.weekday()<5 and d.isoformat() not in have:summary['missing_weekdays_not_verified_holidays'].append(d.isoformat())
        d+=dt.timedelta(days=1)
    summary['issues_by_kind']=dict(c.execute('SELECT kind,count(*) FROM issues GROUP BY kind'))
    (out/'data-coverage.json').write_text(json.dumps(summary,indent=2),encoding='utf-8')
    c.execute('PRAGMA wal_checkpoint(TRUNCATE)'); c.close();print(json.dumps(summary),flush=True)
    return summary

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--from',dest='start',default='2021-10-20');p.add_argument('--to',dest='end',default='2026-10-19');p.add_argument('--limit-days',type=int);p.add_argument('--additional-raw-dir',type=Path,action='append',default=[])
    a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
    import msvcrt
    with (a.out/'extract.lock').open('a+b') as lock:
        lock.seek(0);lock.write(b'1');lock.flush();lock.seek(0)
        msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        extract(a.root.resolve(),a.out.resolve(),a.start,a.end,a.limit_days,[p.resolve() for p in a.additional_raw_dir])


