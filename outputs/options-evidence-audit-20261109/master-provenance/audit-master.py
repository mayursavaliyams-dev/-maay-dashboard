"""Offline evidence diagnostic. Standard library only. Never imports bot modules."""
import bisect,collections,csv,datetime,gzip,hashlib,json,math,pathlib,re,sys
HERE=pathlib.Path(__file__).resolve().parent
ROOT=HERE.parents[2]
def read(p):return json.loads(pathlib.Path(p).read_text(encoding='utf-8-sig'))
def ms(s):return int(datetime.datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()*1000)
def key(sym,ex,k,side):return f'{sym}|{ex}|{float(k):g}|{side.lower()}'
def digest(p):
 h=hashlib.sha256()
 with open(p,'rb')as f:
  while b:=f.read(4*1024*1024):h.update(b)
 return h.hexdigest()
def write(p,x):p.write_text(json.dumps(x,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
def csvwrite(p,rows):
 with open(p,'x',encoding='utf-8',newline='')as f:
  w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
def valid(x,lot):
 try:
  b,a=x['b'][0],x['a'][0]
  return all(isinstance(v,(int,float))and not isinstance(v,bool)and math.isfinite(v)for v in[b[0],b[1],a[0],a[1]])and 0<b[0]<=a[0]and b[1]>=lot and a[1]>=lot
 except(KeyError,IndexError,TypeError):return False
def targets(points,r):return points[bisect.bisect_left(points,r):bisect.bisect_right(points,r+5000)]
def main(name):
 if not re.fullmatch(r'run-[a-zA-Z0-9_-]+',name):raise ValueError('Need new run-* directory')
 out=HERE/name
 if out.exists():raise ValueError('Refuse overwrite')
 protocol=read(HERE/'protocol.json');days=protocol['days']
 with open(ROOT/protocol['frozenSignals'],encoding='utf-8-sig',newline='')as f:signals=list(csv.DictReader(f))
 files=[HERE/'protocol.json',pathlib.Path(__file__),ROOT/protocol['frozenSignals'],ROOT/'upstox-candles.js',ROOT/'dhan-contracts.js',ROOT/'collect-depth-oi-iv.js',ROOT/'dhan-tick-feed.js',ROOT/'tick-archive.js',ROOT/'data/dhan/api-scrip-master-detailed.csv',ROOT/'backups/codex-pool-ipc-20261108/evidence-final/catalog-receipt.json']
 maps={};plans={};provenance=[];lots={};depth_files=[];inventory=[]
 for d in days:
  pp=ROOT/f'data/subscriptions/{d}-plan.jsonl';lp=ROOT/f'data/fo-eligibility/{d}.json';files +=[pp,lp];lots[d]=read(lp)['symbols'];ids={};pstats=collections.Counter()
  with open(pp,encoding='utf-8-sig')as f:
   for line_no,line in enumerate(f,1):
    x=json.loads(line);at=ms(x['at'])
    if not ms(d+'T00:00:00+05:30')<=at<ms(d+'T00:00:00+05:30')+86400000:continue
    pstats['lines']+=1;pstats['truncated']+=x.get('n',0)>len(x.get('rows',[]))
    for ix,r in enumerate(x.get('rows',[])):
     if not str(r.get('key','')).startswith('NSE_FNO:'):continue
     try:i=int(r['key'].split(':')[1]);k=key(r['sym'],r['expiry'],r['strike'],r['type'])
     except(KeyError,TypeError,ValueError):continue
     item=ids.setdefault(i,{})
     if k not in item or at<item[k]['at']:item[k]={'at':at,'line':line_no,'row':ix,'dry':x.get('dry')}
  plans[d]=ids
  up=ROOT/f'data/upstox/upstox-instruments-{d}.json'
  if not up.exists():provenance.append({'day':d,'sameDayMap':False,'planStats':dict(pstats)});continue
  files.append(up);raw=read(up);bykey={};byid={};malformed=0
  for orig,v in raw.get('opt',{}).items():
   if not isinstance(v,str)or not v.startswith('NSE_FO|'):continue
   try:
    s,e,st,side=orig.split('|');k=key(s,e,st,side);i=int(v.split('|')[1])
   except(TypeError,ValueError):malformed+=1;continue
   bykey.setdefault(k,set()).add(i);byid.setdefault(i,set()).add(k)
  mtime=up.stat().st_mtime_ns//1000000
  maps[d]={'bykey':bykey,'byid':byid,'mtime':mtime,'dayMatches':raw.get('day')==d}
  agree=conflict=absent=0
  for i,ks in ids.items():
   if i not in byid:absent+=1
   elif set(ks)==byid[i]:agree+=1
   else:conflict+=1
  provenance.append({'day':d,'sameDayMap':True,'declaredDay':raw.get('day'),'topLevelFields':sorted(raw),'mtimeMs':mtime,'mtimeUtc':datetime.datetime.fromtimestamp(mtime/1000,datetime.timezone.utc).isoformat(),'rawFetchReceiptPresent':False,'rawExchangeTokenPresent':False,'lotTickPresent':False,'nseOptionTupleCount':len(bykey),'numericIds':len(byid),'ambiguousTupleCount':sum(len(x)>1 for x in bykey.values()),'ambiguousIdCount':sum(len(x)>1 for x in byid.values()),'malformedEntries':malformed,'planIdAgreement':agree,'planIdConflict':conflict,'planIdAbsentFromMap':absent,'planStats':dict(pstats)})
  depth_files+=sorted((ROOT/'data/ticks'/d).glob('depth-NSE_FNO-*.jsonl.gz'))
 files+=depth_files
 # Current Dhan master is comparison only, never an as-of identity source.
 current={}
 with open(ROOT/'data/dhan/api-scrip-master-detailed.csv',encoding='utf-8-sig',newline='')as f:
  for r in csv.DictReader(f):
   if r.get('EXCH_ID')!='NSE'or r.get('SEGMENT')!='D'or r.get('INSTRUMENT')not in['OPTSTK','OPTIDX']:continue
   try:i=int(r['SECURITY_ID']);k=key(r['UNDERLYING_SYMBOL'],r['SM_EXPIRY_DATE'][:10],r['STRIKE_PRICE'],r['OPTION_TYPE'])
   except(KeyError,ValueError,TypeError):continue
   current.setdefault(i,set()).add(k)
 for p in provenance:
  if not p['sameDayMap']:continue
  c=collections.Counter()
  for i,ks in maps[p['day']]['byid'].items():
   c['absent'if i not in current else'agree'if ks==current[i]else'conflict']+=1
  p['POSTDATED_CurrentDhanComparison']=dict(c)
 # Bounded filename inventory, not an assertion that every personal folder was searched.
 for base in [ROOT/'data/upstox',ROOT/'data/dhan',ROOT/'backups']:
  for p in base.rglob('*'):
   if p.is_file()and re.search(r'upstox-instruments|scrip-master|catalog-receipt',p.name):inventory.append({'path':str(p.relative_to(ROOT)),'bytes':p.stat().st_size,'mtimeMs':p.stat().st_mtime_ns//1000000})
 sources=[{'path':str(p),'bytes':p.stat().st_size,'mtimeNs':p.stat().st_mtime_ns,'sha256':digest(p)}for p in files]
 assigned=[];counts=collections.Counter();query={};qlot={};candidate_identity=[]
 for s in signals:
  d=s['day'];logical=s['logicalKey'];m=maps.get(d);decision=ms(s['decisionAt']);reason=None;i=None;prior=False;ev=None
  if not logical:reason='NO_ORIGINAL_LOGICAL_TUPLE'
  elif not m:reason='NO_SAME_DAY_NORMALIZED_MASTER'
  elif not m['dayMatches']:reason='MASTER_DECLARED_DAY_MISMATCH'
  elif logical not in m['bykey']:reason='TUPLE_NOT_IN_SAME_DAY_MASTER'
  elif len(m['bykey'][logical])!=1:reason='AMBIGUOUS_NORMALIZED_TUPLE'
  else:
   i=next(iter(m['bykey'][logical]));ps=plans[d].get(i,{})
   if m['byid'][i]!={logical}:reason='AMBIGUOUS_NORMALIZED_ID'
   elif ps and set(ps)!={logical}:reason='WHOLE_DAY_PLAN_CONTRADICTION'
   elif m['mtime']>decision:reason='FILE_MTIME_AFTER_DECISION'
   else:
    ev=ps.get(logical);prior=bool(ev and ev['at']<=decision)
    if prior:reason='ALREADY_ASOF_LOCAL_PLAN_CANDIDATE'
  lot=int(s['lot'])if s['lot']else None
  if not reason and (not lot or lots[d].get(s['symbol'],{}).get('lot')!=lot):reason='DATED_LOT_MISMATCH_OR_MISSING'
  eligible=reason is None
  counts[reason or 'MASTER_ONLY_HYPOTHESIS_CANDIDATE']+=1
  a={'signalId':s['signalId'],'kind':s['kind'],'day':d,'symbol':s['symbol'],'logicalKey':logical,'decisionAt':s['decisionAt'],'entryAt':s['entryAt'],'id':i,'lot':lot,'inCurrentPaperWindow':s['inCurrentPaperWindow']=='true','masterMtimeMs':m['mtime']if m else None,'localPlanWitnessBeforeDecision':prior,'localPlanFirstAt':ev['at']if ev else None,'eligibleHypothesis':eligible,'exclusion':reason,'exactContractCertified':False,'netPnl':None}
  assigned.append(a)
  if eligible:
   entry=ms(s['entryAt']);qk=(d,i);query.setdefault(qk,set()).update(entry+j*60000 for j in range(19));qlot[qk]=max(qlot.get(qk,0),lot)
   candidate_identity.append({'signalId':s['signalId'],'day':d,'logicalKey':logical,'id':i,'masterSource':f'data/upstox/upstox-instruments-{d}.json','masterMtimeMs':m['mtime'],'decisionMs':decision,'laterOrAbsentPlanWitness':ev,'identityStatus':'EXCHANGE_ID_HYPOTHESIS_ONLY'})
 for k in query:query[k]=sorted(query[k])
 print(json.dumps({'stage':'provenance','counts':dict(counts),'dayProvenance':provenance,'queryIds':len(query),'queryPoints':sum(map(len,query.values()))}),flush=True)
 best={};file_reports=[];ire=re.compile(rb'"id":(\d+)');rre=re.compile(rb'"r":(\d+)')
 for fp in depth_files:
  d=fp.parent.name;per={};n=selected=valid_n=0;error=None;dquery={i:v for(day,i),v in query.items()if day==d}
  try:
   with gzip.open(fp,'rb')as f:
    for no,line in enumerate(f,1):
     n+=1;im=ire.search(line)
     if not im:continue
     i=int(im.group(1));pts=dquery.get(i)
     if not pts:continue
     rm=rre.search(line)
     if not rm:continue
     r=int(rm.group(1));ts=targets(pts,r)
     if not ts:continue
     selected+=1
     try:x=json.loads(line)
     except(ValueError,TypeError):continue
     if x.get('id')!=i or x.get('r')!=r or not valid(x,qlot[(d,i)]):continue
     valid_n+=1;t=x.get('t');lag=r-t if isinstance(t,(int,float))and math.isfinite(t)else None
     v={'r':r,'t':t,'bid':x['b'][0][0],'ask':x['a'][0][0],'bidQty':x['b'][0][1],'askQty':x['a'][0][1],'source':str(fp.relative_to(ROOT)),'line':no,'normalizedTradeLagMs':lag}
     for target in ts:
      k=(d,i,target)
      if k not in per or r>per[k]['r']:per[k]=v
  except(EOFError,gzip.BadGzipFile,OSError)as e:error=type(e).__name__+': '+str(e)
  if not error:
   for k,v in per.items():
    if k not in best or v['r']>best[k]['r']:best[k]=v
  fr={'source':str(fp.relative_to(ROOT)),'newlineRecords':n,'selectedWindowRows':selected,'validSelectedBooks':valid_n,'candidatePoints':len(per),'integrity':'EXCLUDED_TRUNCATED_OR_INVALID'if error else'COMPLETE','error':error};file_reports.append(fr)
  print(json.dumps({'stage':'depth',**fr}),flush=True)
 horizons=[];witness=[];summary=collections.defaultdict(collections.Counter)
 for a in assigned:
  entry=ms(a['entryAt']);d,i=a['day'],a['id'];eq=best.get((d,i,entry))if a['eligibleHypothesis']else None
  a['entryReceiptWithin5s']=bool(eq);a['entryOneLotWithin25000']=bool(eq and eq['ask']*a['lot']<=25000)
  for h in[9,18]:
   xq=best.get((d,i,entry+h*60000))if a['eligibleHypothesis']else None
   path=[best.get((d,i,entry+j*60000))for j in range(h+1)]if a['eligibleHypothesis']else[]
   paired=bool(eq and xq);full=sum(bool(q)for q in path)==h+1;cap=a['entryOneLotWithin25000'];strict=bool(paired and all(q['normalizedTradeLagMs']is not None and 0<=q['normalizedTradeLagMs']<60000 for q in[eq,xq]))
   row={'signalId':a['signalId'],'day':d,'symbol':a['symbol'],'kind':a['kind'],'logicalKey':a['logicalKey'],'id':i,'horizonMinutes':h,'masterOnlyHypothesis':a['eligibleHypothesis'],'inCurrentPaperWindow':a['inCurrentPaperWindow'],'pairedReceipt5s':paired,'pairWithNormalizedTradeLagUnder60s':strict,'minuteCheckpoints':sum(bool(q)for q in path),'requiredCheckpoints':h+1,'allMinuteCheckpoints':full,'entryOneLotWithin25000':cap,'certifiedTrade':False,'netPnl':None,'exclusion':a['exclusion']or'UNCERTIFIED_MASTER_ID_TIME_AND_DEPTH_TIME;NO_FILL_COST_VALIDATION'};horizons.append(row)
   for b in['ALL',a['kind'],d+'|'+a['kind']]:
    c=summary[(b,h)];c['observations']+=1;c['masterOnlyCandidates']+=a['eligibleHypothesis'];c['pairedReceipt5s']+=paired;c['pairedTradeLagUnder60s']+=strict;c['allMinuteCheckpoints']+=full;c['pairedInPaperWindow']+=paired and a['inCurrentPaperWindow'];c['pairedInPaperWindowAndCapital']+=paired and a['inCurrentPaperWindow']and cap;c['fullPathInPaperWindowAndCapital']+=full and a['inCurrentPaperWindow']and cap
   if paired:witness.append({'signalId':a['signalId'],'day':d,'symbol':a['symbol'],'kind':a['kind'],'logicalKey':a['logicalKey'],'id':i,'lot':a['lot'],'horizonMinutes':h,'entryTarget':entry,'exitTarget':entry+h*60000,'entry':eq,'exit':xq,'allMinuteCheckpoints':full,'inCurrentPaperWindow':a['inCurrentPaperWindow'],'entryOneLotWithin25000':cap,'certifiedTrade':False})
 for s in sources:
  if digest(s['path'])!=s['sha256']or pathlib.Path(s['path']).stat().st_mtime_ns!=s['mtimeNs']:raise RuntimeError('Source drift: '+s['path'])
 final=[{'bucket':b,'horizonMinutes':h,**dict(c),'certifiedTrades':0,'netWinRate':None}for(b,h),c in sorted(summary.items())]
 report={'status':protocol['scenario'],'mappingCounts':dict(counts),'provenance':provenance,'boundedMasterInventory':inventory,'depthFileStats':file_reports,'summary':final,'sources':sources,'sourceHashesAndMtimesUnchanged':len(sources),'certifiedTrades':0,'netWinRate':None,'noBotChange':True,'caveats':protocol['caveats']}
 out.mkdir();write(out/'report.json',report);write(out/'paired-witnesses.json',witness);write(out/'candidate-identities.json',candidate_identity);csvwrite(out/'signals.csv',assigned);csvwrite(out/'horizons.csv',horizons)
 print(json.dumps({'stage':'done','out':str(out),'summary':[x for x in final if x['bucket']in['ALL','SUPERTREND_EMA','ONE_SIDE_TRANSITION']],'distinctPairedSignals':len({w['signalId']for w in witness}),'sourceHashesAndMtimesUnchanged':len(sources)},indent=2),flush=True)
if __name__=='__main__':main(sys.argv[1]if len(sys.argv)>1 else'run-001')
