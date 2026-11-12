"""Independent minute-grid rescan and source/mapping checks. No bot imports."""
import collections,csv,datetime,gzip,hashlib,importlib.util,json,math,pathlib,re,sys
H=pathlib.Path(__file__).resolve().parent;R=H.parents[2];O=H/(sys.argv[1]if len(sys.argv)>1 else'run-001');N=0
def check(ok,label):
 global N
 N+=1
 if not ok:raise AssertionError(label)
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def rows(p):
 with open(p,encoding='utf-8-sig',newline='')as f:return list(csv.DictReader(f))
def ms(s):return int(datetime.datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()*1000)
def norm(s,e,k,t):return f'{s}|{e}|{float(k):g}|{t.lower()}'
def sha(p):
 h=hashlib.sha256()
 with open(p,'rb')as f:
  while b:=f.read(4*1024*1024):h.update(b)
 return h.hexdigest()
rep=read(O/'report.json');p=read(H/'protocol.json');original=rows(R/p['frozenSignals']);ss=rows(O/'signals.csv');hs=rows(O/'horizons.csv');w=read(O/'paired-witnesses.json');ci=read(O/'candidate-identities.json')
check(len(ss)==len(original)==12662,'Original signal count');check(len(hs)==len(ss)*2,'Horizon count');check(len({x['signalId']for x in ss})==len(ss),'unique IDs')
for s in rep['sources']:
 check(sha(s['path'])==s['sha256'],'Source hash '+s['path']);check(pathlib.Path(s['path']).stat().st_mtime_ns==s['mtimeNs'],'Source mtime '+s['path'])
maps={};plans={};lots={}
for d in p['days']:
 ids={};lots[d]=read(R/f'data/fo-eligibility/{d}.json')['symbols']
 with open(R/f'data/subscriptions/{d}-plan.jsonl',encoding='utf-8-sig')as f:
  for line in f:
   a=json.loads(line);at=ms(a['at'])
   if datetime.datetime.fromtimestamp(at/1000,datetime.timezone(datetime.timedelta(hours=5,minutes=30))).date().isoformat()!=d:continue
   for x in a.get('rows',[]):
    if not str(x.get('key','')).startswith('NSE_FNO:'):continue
    try:i=int(x['key'].split(':')[1]);k=norm(x['sym'],x['expiry'],x['strike'],x['type'])
    except(KeyError,ValueError,TypeError):continue
    q=ids.setdefault(i,{})
    q[k]=min(at,q.get(k,at))
 plans[d]=ids;fp=R/f'data/upstox/upstox-instruments-{d}.json'
 if fp.exists():
  raw=read(fp);kmap=collections.defaultdict(set);imap=collections.defaultdict(set)
  for k,v in raw['opt'].items():
   if not v.startswith('NSE_FO|'):continue
   s,e,st,t=k.split('|');nk=norm(s,e,st,t);i=int(v.split('|')[1]);kmap[nk].add(i);imap[i].add(nk)
  maps[d]=(raw['day'],fp.stat().st_mtime_ns//1000000,kmap,imap)
expected={};queries={};reason_counts=collections.Counter();idlot={}
for s,actual in zip(original,ss):
 d=s['day'];k=s['logicalKey'];reason='';i=None
 if not k:reason='NO_ORIGINAL_LOGICAL_TUPLE'
 elif d not in maps:reason='NO_SAME_DAY_NORMALIZED_MASTER'
 else:
  declared,mt,km,im=maps[d]
  if declared!=d:reason='MASTER_DECLARED_DAY_MISMATCH'
  elif k not in km:reason='TUPLE_NOT_IN_SAME_DAY_MASTER'
  elif len(km[k])!=1:reason='AMBIGUOUS_NORMALIZED_TUPLE'
  else:
   i=list(km[k])[0];pk=plans[d].get(i,{})
   if im[i]!={k}:reason='AMBIGUOUS_NORMALIZED_ID'
   elif pk and set(pk)!={k}:reason='WHOLE_DAY_PLAN_CONTRADICTION'
   elif mt>ms(s['decisionAt']):reason='FILE_MTIME_AFTER_DECISION'
   elif k in pk and pk[k]<=ms(s['decisionAt']):reason='ALREADY_ASOF_LOCAL_PLAN_CANDIDATE'
 lot=int(s['lot'])if s['lot']else None
 if not reason and(not lot or lots[d].get(s['symbol'],{}).get('lot')!=lot):reason='DATED_LOT_MISMATCH_OR_MISSING'
 good=not reason;reason_counts[reason or'MASTER_ONLY_HYPOTHESIS_CANDIDATE']+=1
 check(actual['signalId']==s['signalId']and actual['logicalKey']==k,'frozen signal identity');check(actual['exclusion']==reason and (actual['eligibleHypothesis']=='True')==good,'independent mapping classification')
 check(actual['exactContractCertified']=='False'and not actual['netPnl'],'no certification or P&L')
 if good:
  start=ms(s['entryAt']);queries.setdefault((d,i),set()).update(range(start,start+19*60000,60000));idlot[(d,i)]=lot
 expected[s['signalId']]=(s,i,good)
check(dict(reason_counts)==rep['mappingCounts'],'mapping counts');check(len(ci)==reason_counts['MASTER_ONLY_HYPOTHESIS_CANDIDATE'],'candidate evidence count')
# Different query implementation: minute-grid rounding, not audit's binary search.
best={};regex=re.compile(rb'"(?:id|r)":(\d+)');ire=re.compile(rb'"id":(\d+)');rre=re.compile(rb'"r":(\d+)');scanned=0
for fr in rep['depthFileStats']:
 fp=R/fr['source'];day=fp.parent.name;per={};num=0;error=False
 try:
  with gzip.open(fp,'rb')as f:
   for no,line in enumerate(f,1):
    num+=1;im=ire.search(line)
    if not im:continue
    i=int(im.group(1));points=queries.get((day,i))
    if points is None:continue
    rm=rre.search(line)
    if not rm:continue
    receipt=int(rm.group(1));target=((receipt+59999)//60000)*60000
    if target not in points or target-receipt>5000:continue
    x=json.loads(line);bid=x.get('b',[]);ask=x.get('a',[])
    if not bid or not ask or len(bid[0])<2 or len(ask[0])<2:continue
    bp,bq=bid[0][:2];ap,aq=ask[0][:2]
    if not all(type(v)in(int,float)and math.isfinite(v)for v in[bp,bq,ap,aq]):continue
    if not(0<bp<=ap and bq>=idlot[(day,i)]and aq>=idlot[(day,i)]):continue
    key=(day,i,target);v=(receipt,fr['source'],no,bp,ap,bq,aq,x.get('t'))
    if key not in per or receipt>per[key][0]:per[key]=v
 except(EOFError,gzip.BadGzipFile,OSError):error=True
 check(num==fr['newlineRecords'],'independent newline count');check(error==(fr['integrity']!='COMPLETE'),'independent gzip integrity')
 if not error:
  for k,v in per.items():
   if k not in best or v[0]>best[k][0]:best[k]=v
 scanned+=num
 print(json.dumps({'verifiedFile':fr['source'],'rows':num,'intact':not error}),flush=True)
for row in hs:
 s,i,good=expected[row['signalId']];start=ms(s['entryAt']);day=s['day'];h=int(row['horizonMinutes']);q=[best.get((day,i,start+j*60000))for j in range(h+1)]if good else[];eq=q[0]if q else None;xq=q[-1]if q else None;pair=bool(eq and xq);full=sum(bool(v)for v in q)==h+1;cap=bool(eq and eq[4]*int(s['lot'])<=25000)
 check(pair==(row['pairedReceipt5s']=='True'),'pair independent rescan');check(full==(row['allMinuteCheckpoints']=='True')and sum(bool(v)for v in q)==int(row['minuteCheckpoints']),'path independent rescan');check(cap==(row['entryOneLotWithin25000']=='True'),'capital independent calculation');check(row['certifiedTrade']=='False'and not row['netPnl'],'no false P&L')
for v in w:
 for label,target in[('entry',v['entryTarget']),('exit',v['exitTarget'])]:
  q=v[label];b=best[(v['day'],v['id'],target)]
  check(b==(q['r'],q['source'],q['line'],q['bid'],q['ask'],q['bidQty'],q['askQty'],q['t']),'exact optimal source witness')
# Test scanner boundaries with synthetic data only.
spec=importlib.util.spec_from_file_location('offline_master_audit',H/'audit-master.py');mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
for r,want in[(9999,[]),(10000,[15000]),(14999,[15000]),(15000,[15000]),(15001,[]),(70000,[75000]),(75001,[])]:check(mod.targets([15000,75000],r)==want,'5s boundary')
for b,a,bq,aq,want in[(1,2,10,10,True),(2,1,10,10,False),(0,2,10,10,False),(1,2,9,10,False),(1,2,10,9,False),(1,2,10,11,True),(True,2,10,10,False),(float('nan'),2,10,10,False)]:check(mod.valid({'b':[[b,bq]],'a':[[a,aq]]},10)==want,'book validation')
old=rows(H.parent/'alternative-evidence/run-001/signals.csv');old_good={s['signalId']for s in old if not s['exclusion']};new_good={s['signalId']for s in ss if s['eligibleHypothesis']=='True'}
check(not old_good&new_good,'No double counted old local-plan candidates')
for src in rep['sources']:check(sha(src['path'])==src['sha256']and pathlib.Path(src['path']).stat().st_mtime_ns==src['mtimeNs'],'source stable after independent rescan')
result={'status':'PASS','assertions':N,'independentlyRescannedNewlineRecords':scanned,'depthFiles':len(rep['depthFileStats']),'mappingRowsChecked':len(ss),'horizonRowsChecked':len(hs),'exactEndpointWitnessesChecked':len(w)*2,'sourceHashesAndMtimesMatched':len(rep['sources']),'noOverlapWithPriorCandidateSignals':True,'verificationScriptSha256':sha(__file__),'limits':['Filtered selected JSON rows validated, not every rejected raw line schema.','Two offline code implementations cannot establish missing provider identity or quote-time provenance.','No production test suite, bot or trading route invoked.']}
(O/'verification.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8');print(json.dumps(result,indent=2),flush=True)
