"""Recover official full-chain NSE UDiFF archives, without mutating study databases."""
import argparse,csv,datetime as dt,hashlib,io,json,os,shutil,time,urllib.request,zipfile
from pathlib import Path

def filename(day):return 'BhavCopy_NSE_FO_0_0_0_'+day.replace('-','')+'_F_0000.csv.zip'
def url(day):return 'https://nsearchives.nseindia.com/content/fo/'+filename(day)
def save(path,data):
 tmp=path.with_suffix(path.suffix+'.tmp');tmp.write_text(json.dumps(data,indent=2),encoding='utf-8');os.replace(tmp,path)
def validate(data,day):
 with zipfile.ZipFile(io.BytesIO(data)) as z:
  names=[n for n in z.namelist() if n.lower().endswith('.csv')]
  if len(names)!=1:raise ValueError('Expected exactly one CSV')
  with z.open(names[0]) as f:
   rows=csv.DictReader(io.TextIOWrapper(f,encoding='utf-8-sig'))
   required={'TradDt','FinInstrmTp','TckrSymb','XpryDt','StrkPric','OptnTp','ClsPric','OpnIntrst','TtlTradgVol'}
   if not required.issubset(rows.fieldnames or []):raise ValueError('UDiFF required columns missing')
   counts={'CE':0,'PE':0};symbols=set();keys=set();total=0
   for r in rows:
    total+=1
    if r['TradDt']!=day:raise ValueError('Row trading date differs from requested date')
    if r['FinInstrmTp']!='STO':continue
    if r['OptnTp'] not in counts:raise ValueError('Invalid stock option type')
    if not r['TckrSymb'] or not (0<float(r['StrkPric'])<float('inf')):raise ValueError('Invalid stock identity/strike')
    if dt.date.fromisoformat(r['XpryDt'])<dt.date.fromisoformat(day):raise ValueError('Expired stock option row')
    for k in ['ClsPric','OpnIntrst','TtlTradgVol']:
     v=float(r[k])
     if not (0<=v<float('inf')):raise ValueError('Negative/nonfinite market value')
    key=(r['TckrSymb'],r['XpryDt'],float(r['StrkPric']),r['OptnTp'])
    if key in keys:raise ValueError('Duplicate exact stock option identity')
    keys.add(key);symbols.add(r['TckrSymb']);counts[r['OptnTp']]+=1
   if not symbols or not all(counts.values()):raise ValueError('Missing stock CE/PE coverage')
 return {'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest(),'total_rows':total,'option_rows':sum(counts.values()),'types':counts,'symbols':len(symbols),'date':day}

def collect(root,out,calendar,start,end,max_downloads=None,fetch=None,sleep=time.sleep):
 out.mkdir(parents=True,exist_ok=True);archive=out/'archives';archive.mkdir(exist_ok=True)
 cal=json.loads(calendar.read_text());days=[d for d in cal['session_dates'] if start<=d<=end]
 if cal.get('unresolved_gaps'):raise ValueError('Calendar has unresolved gaps')
 plan={'schema':'stock-event-archive-v1','start':start,'end':end,'days':days,'calendar_sha256':hashlib.sha256(calendar.read_bytes()).hexdigest(),'source':'NSE official UDiFF','scope':'full stock-option chain; no index ingestion','gap_seconds':1}
 planfile=out/'plan.json'
 if planfile.exists():
  old=json.loads(planfile.read_text())
  if old['days']!=days or old['start']!=start or old['end']!=end:raise ValueError('Output plan differs; choose a new directory')
 else:save(planfile,plan)
 local={p.name:p for p in (root/'data-s3/lake/raw/fo').rglob('BhavCopy*.csv.zip')}
 state={'status':'RUNNING','pid':os.getpid(),'total':len(days),'completed':0,'downloaded_this_run':0,'reused_this_run':0,'last_date':None,'errors':[]}
 last_request=0.0
 def status():state['updated_at']=dt.datetime.now(dt.timezone.utc).isoformat();save(out/'status.json',state)
 if fetch is None:
  def fetch(address):
   req=urllib.request.Request(address,headers={'User-Agent':'Mozilla/5.0','Accept':'application/zip,*/*'})
   with urllib.request.urlopen(req,timeout=40) as response:return response.read()
 for day in days:
  state['last_date']=day;status()
  if (out/'STOP').exists():state['status']='STOPPED_BY_MARKER';status();return state
  if shutil.disk_usage(out).free<20*1024**3:state['status']='WAIT_DISK_RESERVE';status();return state
  f=archive/filename(day);meta=f.with_suffix('.json')
  try:
   if f.exists():
    info=validate(f.read_bytes(),day)
    if meta.exists():
     old=json.loads(meta.read_text())
     if old.get('sha256')!=info['sha256']:raise ValueError('Recovered archive hash changed')
     info={**old,**info}
    else:info.update({'url':url(day),'source':'existing_recovery_archive'})
    info['validated_at']=dt.datetime.now(dt.timezone.utc).isoformat();save(meta,info);state['reused_this_run']+=1
   elif filename(day) in local:
    data=local[filename(day)].read_bytes();info=validate(data,day);tmp=f.with_suffix('.download');tmp.write_bytes(data);os.replace(tmp,f);info.update({'url':url(day),'source':'existing_local_raw','local_path':str(local[filename(day)])});save(meta,info);state['reused_this_run']+=1
   else:
    if max_downloads is not None and state['downloaded_this_run']>=max_downloads:state['status']='BOUNDED_LIMIT';status();return state
    delay=max(0,1-(time.monotonic()-last_request));sleep(delay);last_request=time.monotonic();data=fetch(url(day));info=validate(data,day)
    tmp=f.with_suffix('.download');tmp.write_bytes(data);os.replace(tmp,f);info.update({'url':url(day),'source':'downloaded_official','retrieved_at':dt.datetime.now(dt.timezone.utc).isoformat()});save(meta,info);state['downloaded_this_run']+=1
   state['completed']+=1;status()
   if state['completed']%20==0:print(json.dumps(state),flush=True)
  except Exception as e:
   state['status']='STOPPED_ERROR';state['errors'].append({'date':day,'url':url(day),'type':type(e).__name__,'message':str(e)});status();print(json.dumps(state),flush=True);return state
 state['status']='COMPLETE';status();print(json.dumps(state),flush=True);return state

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--calendar',type=Path,required=True);p.add_argument('--from',dest='start',default='2024-07-15');p.add_argument('--to',dest='end',default='2026-10-19');p.add_argument('--max-downloads',type=int)
 a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
 import msvcrt
 with (a.out/'collector.lock').open('a+b') as lock:
  lock.seek(0);lock.write(b'1');lock.flush();lock.seek(0);msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
  result=collect(a.root.resolve(),a.out.resolve(),a.calendar.resolve(),a.start,a.end,a.max_downloads)
  if result['status']=='STOPPED_ERROR':raise SystemExit(2)
