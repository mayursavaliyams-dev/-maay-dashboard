"""Read-only source audit; writes only a new run directory beneath this file."""
import base64,bisect,collections,csv,datetime,gzip,hashlib,json,pathlib,re,sys
H=pathlib.Path(__file__).resolve().parent;R=H.parents[2]
def read(p):return json.loads(pathlib.Path(p).read_text(encoding='utf-8-sig'))
def sha(p):
 h=hashlib.sha256()
 with open(p,'rb')as f:
  while b:=f.read(4*1024*1024):h.update(b)
 return h.hexdigest()
def write(p,x):p.write_text(json.dumps(x,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
def main(run):
 if not re.fullmatch(r'run-[a-zA-Z0-9_-]+',run):raise ValueError('Need new run-* directory')
 out=H/run
 if out.exists():raise ValueError('Refuse overwrite')
 p=read(H/'protocol.json');prior=read(R/p['priorReport']);allw=read(R/p['witnesses']);w=[x for x in allw if x['inCurrentPaperWindow']and x['entryOneLotWithin25000']];obs={}
 for x in w:
  o=obs.setdefault(x['signalId'],{'signalId':x['signalId'],'day':x['day'],'symbol':x['symbol'],'logicalKey':x['logicalKey'],'id':x['id'],'entryTarget':x['entryTarget'],'lastTarget':x['exitTarget'],'horizons':[],'matchingIntactNormalizedTickRows':0,'matchingExcludedTickRows':0,'rawPacketRecovered':False,'depthTimeRecovered':False,'connectionIdentityRecovered':False})
  o['lastTarget']=max(o['lastTarget'],x['exitTarget']);o['horizons'].append(x['horizonMinutes'])
 assert len(obs)==p['expectedDistinctObservations'];days=sorted({x['day']for x in w});need=collections.defaultdict(dict)
 for x in w:
  for q in[x['entry'],x['exit']]:need[q['source']][q['line']]=q
 tickfiles=[fp for d in days for fp in sorted((R/'data/ticks'/d).glob('NSE_FNO-*.jsonl.gz'))]
 journalfiles=[fp for d in days for fp in sorted((R/'data/raw-journal/L0_journal/warehouse-capture'/d).glob('*.jsonl'))]
 mirrorfiles=[]
 for folder in['L0_mirror','L0_raw']:
  base=R/'data/warehouse'/folder
  mirrorfiles.extend(fp for fp in sorted(base.rglob('*'))if fp.is_file()and any(d in str(fp.relative_to(base))for d in days))
 code=[R/x for x in['dhan-tick-feed.js','tick-archive.js','collect-depth-oi-iv.js','raw-journal.js','warehouse-capture.js','option-warehouse.js','stock-paper-market.js']]
 sourcefiles=[H/'protocol.json',pathlib.Path(__file__),R/p['witnesses'],R/p['priorReport']]+code+tickfiles+journalfiles+mirrorfiles+[R/f for f in need]
 sourcefiles=list(dict.fromkeys(sourcefiles));sources=[{'path':str(fp),'bytes':fp.stat().st_size,'sha256':sha(fp)}for fp in sourcefiles]
 priorhash={s['path']:s['sha256']for s in prior['sources']}
 for s in sources:
  if s['path']in priorhash and s['sha256']!=priorhash[s['path']]:raise RuntimeError('Prior source drift '+s['path'])
 fields=set(x.lower()for x in p['proofFields']);idnames={'id','securityid','security_id','instrumentid','instrument_id','token'}
 def inspect(x,targetids,found,idhits):
  if isinstance(x,dict):
   for k,v in x.items():
    if k.lower()in fields:found[k]+=1
    if k.lower()in idnames and str(v)in targetids:idhits[k]+=1
    inspect(v,targetids,found,idhits)
  elif isinstance(x,list):
   for v in x:inspect(v,targetids,found,idhits)
 journal=[];bodyhash=set();repeats=[];schema=collections.Counter();errors=0
 targetids={str(x['id'])for x in obs.values()}
 for fp in journalfiles:
  sources_c=collections.Counter();kinds=collections.Counter();proof=collections.Counter();idhits=collections.Counter();n=0;bad=0;binary=0;bodyfail=0;incomplete=0;payloads=0
  with open(fp,'rb')as f:
   for no,line in enumerate(f,1):
    n+=1
    if not line.endswith(b'\n'):incomplete+=1
    try:a=json.loads(line)
    except(ValueError,TypeError):bad+=1;continue
    if a.get('_hdr'):continue
    sources_c[str(a.get('source'))]+=1;kinds[str(a.get('kind'))]+=1;schema['|'.join(sorted(a))]+=1
    inspect({k:v for k,v in a.items()if k!='body'},targetids,proof,idhits)
    if a.get('kind')=='repeat':repeats.append(a.get('sha256'));continue
    if a.get('body')is None:continue
    try:
     raw=base64.b64decode(a['body'],validate=True)if a.get('enc')=='base64'else a['body'].encode('utf-8');binary+=a.get('enc')=='base64';bodyhash.add(hashlib.sha256(raw).hexdigest());b=json.loads(raw);payloads+=1;inspect(b,targetids,proof,idhits)
    except(ValueError,TypeError):bodyfail+=1
  entry={'file':str(fp.relative_to(R)),'newlineRecords':n,'sources':dict(sources_c),'kinds':dict(kinds),'proofFieldOccurrences':dict(proof),'targetIdFieldOccurrences':dict(idhits),'base64Bodies':binary,'decodedJsonBodies':payloads,'bodyDecodeFailures':bodyfail,'invalidJsonLines':bad,'unterminatedLines':incomplete};journal.append(entry)
 print(json.dumps({'stage':'journals','files':len(journal),'lines':sum(x['newlineRecords']for x in journal),'sources':dict(sum((collections.Counter(x['sources'])for x in journal),collections.Counter()))}),flush=True)
 mirrors=[]
 for fp in mirrorfiles:
  if fp.suffix=='.sha256':continue
  proof=collections.Counter();idhits=collections.Counter();failed=0;records=0;tops=set()
  try:
   if fp.suffix=='.jsonl':
    with open(fp,'rb')as f:
     for line in f:
      try:a=json.loads(line);records+=1;inspect(a,targetids,proof,idhits);tops.update(a.keys()if isinstance(a,dict)else[])
      except(ValueError,TypeError):failed+=1
   else:
    a=read(fp);records=1;inspect(a,targetids,proof,idhits);tops.update(a.keys()if isinstance(a,dict)else[])
  except(ValueError,TypeError):failed+=1
  mirrors.append({'file':str(fp.relative_to(R)),'records':records,'topKeys':sorted(tops)[:35],'proofFieldOccurrences':dict(proof),'targetIdFieldOccurrences':dict(idhits),'parseFailures':failed})
 # Check exact held depth witnesses against unchanged source bytes.
 depth=[]
 for rel,refs in need.items():
  found={};schema_c=collections.Counter();proof=collections.Counter()
  with gzip.open(R/rel,'rb')as f:
   for no,line in enumerate(f,1):
    if no in refs:
     a=json.loads(line);q=refs[no];assert a['r']==q['r']and a['b'][0][0]==q['bid']and a['a'][0][0]==q['ask'];found[no]=True;schema_c['|'.join(sorted(a))]+=1;inspect(a,targetids,proof,collections.Counter())
    if len(found)==len(refs):break
  assert len(found)==len(refs)
  depth.append({'file':rel,'uniqueSourceRows':len(found),'schemas':dict(schema_c),'proofFieldOccurrences':dict(proof),'integrity':'PREVIOUS_FULL_SCAN_COMPLETE_AND_HASH_UNCHANGED'})
 # Full stream traversal, JSON/schema inspection only for candidate ID/time windows.
 idx=collections.defaultdict(list)
 for o in obs.values():idx[(o['day'],o['id'])].append(o)
 tickreports=[];ire=re.compile(rb'"id":(\d+)');rre=re.compile(rb'"r":(\d+)')
 for fp in tickfiles:
  n=selected=bad=0;error=None;schemas=collections.Counter();proof=collections.Counter();counts=collections.Counter();first=None;last=None
  try:
   with gzip.open(fp,'rb')as f:
    for no,line in enumerate(f,1):
     n+=1;im=ire.search(line)
     if not im:continue
     i=int(im.group(1));os=idx.get((fp.parent.name,i))
     if not os:continue
     rm=rre.search(line)
     if not rm:continue
     receipt=int(rm.group(1));matches=[o for o in os if o['entryTarget']-5000<=receipt<=o['lastTarget']]
     if not matches:continue
     selected+=1
     try:a=json.loads(line)
     except(ValueError,TypeError):bad+=1;continue
     schemas['|'.join(sorted(a))]+=1;inspect(a,targetids,proof,collections.Counter());first=min(first or receipt,receipt);last=max(last or receipt,receipt)
     for o in matches:counts[o['signalId']]+=1
  except(EOFError,gzip.BadGzipFile,OSError)as e:error=type(e).__name__+': '+str(e)
  for sid,c in counts.items():obs[sid]['matchingExcludedTickRows'if error else'matchingIntactNormalizedTickRows']+=c
  fr={'file':str(fp.relative_to(R)),'newlineRecords':n,'candidateWindowRows':selected,'invalidSelectedRows':bad,'schemas':dict(schemas),'proofFieldOccurrences':dict(proof),'firstSelectedReceipt':first,'lastSelectedReceipt':last,'integrity':'EXCLUDED_TRUNCATED_OR_INVALID'if error else'COMPLETE','error':error};tickreports.append(fr);print(json.dumps({'stage':'ticks','file':fr['file'],'rows':n,'candidateRows':selected,'integrity':fr['integrity']}),flush=True)
 for s in sources:
  if sha(s['path'])!=s['sha256']:raise RuntimeError('Source changed '+s['path'])
 totals=lambda rows,key:dict(sum((collections.Counter(x.get(key,{}))for x in rows),collections.Counter()))
 result={'status':'RAW_PACKET_DEPTH_PROVENANCE_NOT_RECOVERED_IN_SCOPED_SOURCES','distinctObservations':len(obs),'horizonPairs':len(w),'days':days,'sourceHashesUnchanged':len(sources),'sources':sources,'journal':journal,'journalSources':totals(journal,'sources'),'journalKinds':totals(journal,'kinds'),'journalProofFields':totals(journal,'proofFieldOccurrences'),'journalTargetIdFieldOccurrences':totals(journal,'targetIdFieldOccurrences'),'unresolvedRepeatReferencesWithinSelectedDays':sum(x not in bodyhash for x in repeats),'mirrorAndDerived':mirrors,'derivedProofFields':totals(mirrors,'proofFieldOccurrences'),'derivedTargetIdFieldOccurrences':totals(mirrors,'targetIdFieldOccurrences'),'depthWitnessFiles':depth,'depthWitnessProofFields':totals(depth,'proofFieldOccurrences'),'ticks':tickreports,'selectedTickProofFields':totals(tickreports,'proofFieldOccurrences'),'observationsWithIntactNormalizedTickRows':sum(x['matchingIntactNormalizedTickRows']>0 for x in obs.values()),'rawPacketRecovered':0,'depthTimeRecovered':0,'connectionIdentityRecovered':0,'certifiedTrades':0,'netWinRate':None,'limitations':['This is a scoped market-data audit, not an exhaustive computer search.','Normalized tick JSON schema checked only for candidate ID/time windows; all selected gzip streams traversed for integrity.','Journal repeat references unresolved inside selected days were not treated as recovered payloads.','Numeric target ID mentions are not exact-contract identity proof.','No provider book-update timestamp is documented in the Dhan v2 FULL packet layout.','No production module, account API or live bot operation was invoked.']}
 out.mkdir();write(out/'report.json',result);write(out/'observations.json',list(obs.values()));write(out/'selected-horizon-pairs.json',[{k:v for k,v in x.items()if k not in['entry','exit']}for x in w])
 print(json.dumps({'stage':'done','observations':len(obs),'journalProof':result['journalProofFields'],'derivedProof':result['derivedProofFields'],'tickProof':result['selectedTickProofFields'],'depthProof':result['depthWitnessProofFields'],'ticksWithIntactRows':result['observationsWithIntactNormalizedTickRows'],'hashes':len(sources)},indent=2),flush=True)
if __name__=='__main__':main(sys.argv[1]if len(sys.argv)>1 else'run-001')
