import bisect,collections,csv,datetime,gzip,hashlib,json,math,pathlib,re,sys,time
HERE=pathlib.Path(__file__).resolve().parent
ROOT=HERE.parents[2]
DAYS=['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06']
def jread(p):return json.loads(pathlib.Path(p).read_text(encoding='utf-8-sig'))
def digest(p):
 h=hashlib.sha256()
 with open(p,'rb') as f:
  while b:=f.read(4*1024*1024):h.update(b)
 return h.hexdigest()
def millis(s):return int(datetime.datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()*1000)
def dayms(d):return millis(d+'T00:00:00+05:30')
def tuple_key(sym,expiry,strike,side):return f'{sym}|{expiry}|{float(strike):g}|{side.lower()}'
def targets_for_receipt(points,r,age=5000):
 i=bisect.bisect_left(points,r);return points[i:bisect.bisect_right(points,r+age)]
def valid_book(x,lot):
 try:
  b,a=x['b'][0],x['a'][0]
  return all(isinstance(v,(int,float)) and not isinstance(v,bool) and math.isfinite(v) for v in [b[0],b[1],a[0],a[1]]) and 0<b[0]<=a[0] and b[1]>=lot and a[1]>=lot
 except (KeyError,IndexError,TypeError):return False
def same_day(t,day):return isinstance(t,(int,float)) and math.isfinite(t) and dayms(day)<=t<dayms(day)+86400000
def csvwrite(p,rows):
 if not rows:return
 with open(p,'x',encoding='utf-8',newline='') as f:
  w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
def main(name):
 if not re.fullmatch(r'run-[a-zA-Z0-9_-]+',name):raise ValueError('New run-* name required')
 out=HERE/name
 if out.exists():raise ValueError('Refuse overwrite')
 p=jread(HERE/'protocol.json')
 with open(ROOT/p['frozenSignals'],encoding='utf-8-sig',newline='')as f:signals=list(csv.DictReader(f))
 paths=[ROOT/p['frozenSignals'],HERE/'protocol.json',pathlib.Path(__file__),ROOT/'tick-archive.js',ROOT/'collect-depth-oi-iv.js',ROOT/'dhan-tick-feed.js',ROOT/'subscription-manager.js']
 depth_files={d:sorted((ROOT/'data/ticks'/d).glob('depth-NSE_FNO-*.jsonl.gz'))for d in DAYS}
 for d in DAYS:
  paths += [ROOT/f'data/subscriptions/{d}-plan.jsonl',ROOT/f'data/fo-eligibility/{d}.json',ROOT/f'data/ticks/{d}/depth-manifest.json']+depth_files[d]
  u=ROOT/f'data/upstox/upstox-instruments-{d}.json'
  if u.exists():paths.append(u)
 sources=[{'path':str(x),'bytes':x.stat().st_size,'sha256':digest(x)}for x in paths]
 print(json.dumps({'stage':'hashed','files':len(sources),'depthFiles':sum(map(len,depth_files.values())),'depthCompressedBytes':sum(x.stat().st_size for fs in depth_files.values()for x in fs)}),flush=True)
 mappings={};plan_stats=[];upstox={};quarantine=[]
 for d in DAYS:
  upath=ROOT/f'data/upstox/upstox-instruments-{d}.json';u={}
  if upath.exists():
   for k,v in jread(upath).get('opt',{}).items():
    if isinstance(v,str)and v.startswith('NSE_FO|'):
     try: sym,exp,st,side=k.split('|');u.setdefault(int(v.split('|')[1]),set()).add(tuple_key(sym,exp,st,side))
     except(ValueError,TypeError):continue
  upstox[d]=u;ids={};lines=0;truncated=0
  with open(ROOT/f'data/subscriptions/{d}-plan.jsonl',encoding='utf-8-sig')as f:
   for no,line in enumerate(f,1):
    rec=json.loads(line);lines+=1;at=millis(rec['at'])
    if not same_day(at,d):continue
    if rec.get('n',0)>len(rec.get('rows',[])):truncated+=1
    for ix,r in enumerate(rec.get('rows',[])):
     if not str(r.get('key','')).startswith('NSE_FNO:'):continue
     try:id=int(r['key'].split(':')[1]);key=tuple_key(r['sym'],r['expiry'],r['strike'],r['type'])
     except(KeyError,ValueError,TypeError):continue
     if id not in ids:ids[id]={'keys':set(),'evidence':{}}
     ids[id]['keys'].add(key);old=ids[id]['evidence'].get(key)
     if old is None or at<old['firstAt']:ids[id]['evidence'][key]={'firstAt':at,'line':no,'rowIndex':ix,'dry':rec.get('dry'),'kind':rec.get('kind')}
  nconf=0
  for id,m in ids.items():
   keys=m['keys'];conflict=len(keys)!=1 or (id in u and not keys.issubset(u[id]));nconf+=conflict
   for key,ev in m['evidence'].items():
    item={'day':d,'id':id,'key':key,**ev,'sameDayPlanConflict':len(keys)!=1,'sameDayComparison':'CONFLICT'if id in u and key not in u[id]else'AGREES'if id in u else'ID_ABSENT'if upath.exists()else'NO_SAME_DAY_SNAPSHOT','quarantined':conflict,'source':f'data/subscriptions/{d}-plan.jsonl'}
    mappings.setdefault((d,key),[]).append(item)
    if conflict:quarantine.append(item)
  plan_stats.append({'day':d,'planLines':lines,'truncatedPlanRows':truncated,'distinctNseFnoIds':len(ids),'conflictedIds':nconf,'sameDayUpstoxSnapshot':upath.exists()})
 queries={};assigned=[];counts=collections.Counter();querylots={}
 for s in signals:
  decision=millis(s['decisionAt']);key=s['logicalKey'];candidates=[m for m in mappings.get((s['day'],key),[])if m['firstAt']<=decision]
  good=[m for m in candidates if not m['quarantined']]
  unique={m['id']:m for m in good}
  reason='NO_ORIGINAL_LOGICAL_TUPLE'if not key else'DATED_ID_CONFLICT'if candidates and not good else'NO_ASOF_DATED_ID'if not good else'AMBIGUOUS_DATED_IDS'if len(unique)>1 else None
  m=next(iter(unique.values()))if reason is None else None
  lot=int(s['lot'])if s['lot'] else None
  if not lot and reason is None:reason='DATED_LOT_MISSING';m=None
  counts[reason or 'LOCAL_ID_CANDIDATE']+=1
  a={'signalId':s['signalId'],'kind':s['kind'],'day':s['day'],'symbol':s['symbol'],'logicalKey':key,'entryMs':millis(s['entryAt']),'entryAt':s['entryAt'],'lot':lot,'inCurrentPaperWindow':s['inCurrentPaperWindow']=='true','id':m['id']if m else None,'identityStatus':m['sameDayComparison']if m else None,'identityFirstAt':m['firstAt']if m else None,'identitySourceLine':m['line']if m else None,'exclusion':reason}
  assigned.append(a)
  if m:
   qkey=(s['day'],m['id']);pts=queries.setdefault(qkey,set());pts.update(a['entryMs']+i*60000 for i in range(19));querylots[qkey]=max(querylots.get(qkey,0),lot)
 for k in queries:queries[k]=sorted(queries[k])
 print(json.dumps({'stage':'mapped','counts':counts,'queryIds':len(queries),'queryPoints':sum(map(len,queries.values())),'planStats':plan_stats}),flush=True)
 best={},
 best={};partial={};file_reports=[];id_re=re.compile(rb'"id":(\d+)');r_re=re.compile(rb'"r":(\d+)')
 for d in DAYS:
  dids={id:queries[(d,id)]for day,id in queries if day==d};start,end=dayms(d),dayms(d)+86400000
  for fp in depth_files[d]:
   per={};rows=0;candidateLines=0;validRows=0;invalidSelected=0;error=None;lastR=None;firstR=None
   try:
    with gzip.open(fp,'rb')as f:
     for no,line in enumerate(f,1):
      rows+=1;mi=id_re.search(line)
      if not mi:continue
      id=int(mi.group(1));points=dids.get(id)
      if points is None:continue
      mr=r_re.search(line)
      if not mr:continue
      r=int(mr.group(1))
      if not start<=r<end:continue
      targets=targets_for_receipt(points,r)
      if not targets:continue
      candidateLines+=1
      try:x=json.loads(line)
      except (ValueError,TypeError):invalidSelected+=1;continue
      if x.get('id')!=id or x.get('r')!=r or not valid_book(x,querylots[(d,id)]):invalidSelected+=1;continue
      validRows+=1;lastR=max(lastR or r,r);firstR=min(firstR or r,r);t=x.get('t');lag=r-t if isinstance(t,(int,float))and math.isfinite(t)else None
      v={'r':r,'t':t,'bid':x['b'][0][0],'ask':x['a'][0][0],'bidQty':x['b'][0][1],'askQty':x['a'][0][1],'source':str(fp.relative_to(ROOT)),'line':no,'lastTradeLagMs':lag,'strictTradeClock':same_day(t,d)and lag is not None and 0<=lag<60000}
      for target in targets:
       k=(d,id,target);old=per.get(k)
       if old is None or r>old['r']:per[k]=v
   except (EOFError,gzip.BadGzipFile,OSError)as e:error=type(e).__name__+': '+str(e)
   dst=partial if error else best
   for k,v in per.items():
    old=dst.get(k)
    if old is None or v['r']>old['r']:dst[k]=v
   fr={'day':d,'file':str(fp.relative_to(ROOT)),'rows':rows,'candidateWindowLines':candidateLines,'validBookRows':validRows,'invalidSelectedRows':invalidSelected,'candidateQueryPoints':len(per),'gzipIntegrity':'TRUNCATED_OR_INVALID'if error else'COMPLETE','error':error,'firstSelectedReceipt':firstR,'lastSelectedReceipt':lastR}
   file_reports.append(fr);print(json.dumps({'stage':'depth','file':fr['file'],'rows':rows,'points':len(per),'integrity':fr['gzipIntegrity']}),flush=True)
 sigrows=[];hrows=[];witnesses=[];summary=collections.defaultdict(collections.Counter)
 for a in assigned:
  d,id,entry=a['day'],a['id'],a['entryMs'];entryq=best.get((d,id,entry))if id else None
  ea=(entry-entryq['r'])/1000 if entryq else None
  sr={k:v for k,v in a.items()if k!='entryMs'};sr.update({'entryReceipt5s':bool(entryq),'entryAgeSeconds':ea,'entrySource':entryq['source']if entryq else None,'entrySourceLine':entryq['line']if entryq else None,'exactContractCertified':False,'netPnl':None})
  sigrows.append(sr)
  for h in[9,18]:
   exit=entry+h*60000;exitq=best.get((d,id,exit))if id else None;pathq=[best.get((d,id,entry+i*60000))for i in range(h+1)]if id else[]
   paired=bool(entryq and exitq);strict=paired and entryq['strictTradeClock']and exitq['strictTradeClock'];pathcount=sum(bool(q)for q in pathq);full=pathcount==h+1
   pc=bool(id and (best.get((d,id,entry))or partial.get((d,id,entry)))and(best.get((d,id,exit))or partial.get((d,id,exit))))
   row={'signalId':a['signalId'],'kind':a['kind'],'day':d,'symbol':a['symbol'],'logicalKey':a['logicalKey'],'id':id,'lot':a['lot'],'horizonMinutes':h,'inCurrentPaperWindow':a['inCurrentPaperWindow'],'identityStatus':a['identityStatus'],'entryReceipt5s':bool(entryq),'exitReceipt5s':bool(exitq),'pairedReceipt5s':paired,'pairedWithNormalizedTradeLagUnder60s':strict,'freshMinuteCheckpoints':pathcount,'requiredCheckpoints':h+1,'allMinuteCheckpoints':full,'pairIfTruncatedPrefixesIncluded':pc,'certifiedTrade':False,'netPnl':None,'blockers':a['exclusion']or'LOCAL_DRY_PLAN_IDENTITY_ONLY;DEPTH_SPECIFIC_TIME_CONNECTION_UNKNOWN;TICK_ADJUSTMENT_UNVERIFIED;FILL_AND_COSTS_UNVERIFIED'}
   hrows.append(row)
   for bucket in['ALL',a['kind'],d+'|'+a['kind']]:
    c=summary[(bucket,h)];c['signals']+=1;c['localIdCandidate']+=bool(id);c['pairedReceipt5s']+=paired;c['pairedStrictTradeClock']+=strict;c['allMinuteCheckpoints']+=full;c['pairedInPaperWindow']+=paired and a['inCurrentPaperWindow'];c['fullPathInPaperWindow']+=full and a['inCurrentPaperWindow'];c['pairIncludingQuarantinedPrefix']+=pc
   if paired:
    witnesses.append({'signalId':a['signalId'],'horizonMinutes':h,'day':d,'symbol':a['symbol'],'logicalKey':a['logicalKey'],'id':id,'lot':a['lot'],'entryTarget':entry,'exitTarget':exit,'entry':entryq,'exit':exitq,'identityStatus':a['identityStatus'],'identityFirstAt':a['identityFirstAt'],'identitySourceLine':a['identitySourceLine'],'inCurrentPaperWindow':a['inCurrentPaperWindow'],'certified':False})
 changed=[]
 for m in sources:
  if digest(m['path'])!=m['sha256']:changed.append(m['path'])
 if changed:raise RuntimeError('Source drift; refuse publication: '+str(changed))
 final_summary=[{'bucket':b,'minutes':h,**dict(c),'certifiedTrades':0,'netWinRate':None}for(b,h),c in sorted(summary.items())]
 report={'version':p['version'],'status':'PARTIAL_LOCAL_DEPTH_CANDIDATES_NOT_CERTIFIED_TRADES','signals':len(signals),'mappingCounts':dict(counts),'planStats':plan_stats,'conflictQuarantine':quarantine,'depthFileStats':file_reports,'summary':final_summary,'pairSymbols':sorted(set(w['symbol']for w in witnesses)),'inputHashesUnchanged':len(sources),'sources':sources,'protocolSha256':digest(HERE/'protocol.json'),'scriptSha256':digest(pathlib.Path(__file__)),'certifiedTrades':0,'netWinRate':None,'limitations':p['caveats'],'preservedBot':True}
 out.mkdir();(out/'report.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8');(out/'paired-witnesses.json').write_text(json.dumps(witnesses,indent=2)+'\n',encoding='utf-8');csvwrite(out/'signals.csv',sigrows);csvwrite(out/'horizons.csv',hrows)
 (out/'mapping-evidence.json').write_text(json.dumps([m for vals in mappings.values()for m in vals],indent=2)+'\n',encoding='utf-8')
 print(json.dumps({'stage':'done','out':str(out),'mappingCounts':dict(counts),'summary':[x for x in final_summary if x['bucket']in['ALL','SUPERTREND_EMA','ONE_SIDE_TRANSITION']],'pairSymbols':report['pairSymbols'],'completeFiles':sum(x['gzipIntegrity']=='COMPLETE'for x in file_reports),'quarantinedFiles':sum(x['gzipIntegrity']!='COMPLETE'for x in file_reports),'hashesMatched':len(sources)},indent=2),flush=True)
if __name__=='__main__':main(sys.argv[1]if len(sys.argv)>1 else'run-001')
