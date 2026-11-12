"""Independent cohort/journal/depth-witness checks. No second full tick rescan."""
import base64,collections,gzip,hashlib,json,pathlib,sys
H=pathlib.Path(__file__).resolve().parent;R=H.parents[2];O=H/(sys.argv[1]if len(sys.argv)>1 else'run-001');N=0
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def check(x,msg):
 global N
 N+=1
 if not x:raise AssertionError(msg)
def sha(p):
 h=hashlib.sha256()
 with open(p,'rb')as f:
  while b:=f.read(4*1024*1024):h.update(b)
 return h.hexdigest()
p=read(H/'protocol.json');r=read(O/'report.json');obs=read(O/'observations.json');prior=read(R/p['witnesses']);selected=[x for x in prior if x['inCurrentPaperWindow']and x['entryOneLotWithin25000']];sids={x['signalId']for x in selected}
check(len(selected)==112 and len(sids)==69,'original selected cohort');check({o['signalId']for o in obs}==sids,'complete observation set');check(len(obs)==69,'no duplicate observations')
for o in obs:
 ws=[x for x in selected if x['signalId']==o['signalId']]
 check(o['lastTarget']==max(x['exitTarget']for x in ws),'window end');check(o['entryTarget']==ws[0]['entryTarget'],'entry target');check(o['id']==ws[0]['id']and o['logicalKey']==ws[0]['logicalKey'],'identity unchanged');check(o['matchingIntactNormalizedTickRows']>0,'positive normalized tick evidence');check(not any(o[k]for k in['rawPacketRecovered','depthTimeRecovered','connectionIdentityRecovered']),'not promoted to recovered provenance')
for src in r['sources']:check(sha(src['path'])==src['sha256'],'source hash unchanged '+src['path'])
proof={x.lower()for x in p['proofFields']}
def names(x):
 if isinstance(x,dict):
  for k,v in x.items():
   yield k.lower();yield from names(v)
 elif isinstance(x,list):
  for v in x:yield from names(v)
j_sources=collections.Counter();j_kinds=collections.Counter();j_rows=0;payloads=0;bodyhashes=set();repeats=[]
for fr in r['journal']:
 rows=0
 with open(R/fr['file'],'rb')as f:
  for line in f:
   rows+=1;check(line.endswith(b'\n'),'journal newline');a=json.loads(line)
   if a.get('_hdr'):continue
   j_sources[a['source']]+=1;j_kinds[a['kind']]+=1
   check(not proof.intersection(names({k:v for k,v in a.items()if k!='body'})),'journal envelope lacks proof fields')
   if a.get('kind')=='repeat':repeats.append(a['sha256'])
   if a.get('body')is not None:
    raw=base64.b64decode(a['body'])if a.get('enc')=='base64'else a['body'].encode();payloads+=1;bodyhashes.add(hashlib.sha256(raw).hexdigest());obj=json.loads(raw)
    check(a['enc']=='utf8','not binary market frame');check(not proof.intersection(names(obj)),'journal body lacks proof fields')
    if a.get('meta',{}).get('sha256'):check(hashlib.sha256(raw).hexdigest()==a['meta']['sha256'],'recorded body hash')
 check(rows==fr['newlineRecords'],'journal row total');j_rows+=rows
check(dict(j_sources)==r['journalSources'],'journal source counts');check(dict(j_kinds)==r['journalKinds'],'journal kind counts');check(all(h in bodyhashes for h in repeats),'repeat bodies accounted for');check(payloads==1406 and j_rows==2860,'body and envelope count')
refs=collections.defaultdict(dict)
for w in selected:
 for q in[w['entry'],w['exit']]:refs[q['source']][q['line']]=(w['id'],q)
depthrows=0
for rel,rows in refs.items():
 seen=set()
 with gzip.open(R/rel,'rb')as f:
  for no,line in enumerate(f,1):
   if no not in rows:continue
   a=json.loads(line);i,q=rows[no];seen.add(no)
   check(a['id']==i and a['r']==q['r']and a['t']==q['t'],'depth raw ID and times');check(a['b'][0][:2]==[q['bid'],q['bidQty']]and a['a'][0][:2]==[q['ask'],q['askQty']],'depth raw book');check(not proof.intersection(names(a)),'depth proof fields absent');depthrows+=1
 check(seen==set(rows),'all depth source witnesses found')
check(depthrows==167,'unique depth source rows');check(sum(x['candidateWindowRows']for x in r['ticks'])==49539,'candidate raw tick count');check(all(not x['proofFieldOccurrences']for x in r['ticks']),'selected tick proof absent');check(sum(x['newlineRecords']for x in r['ticks'])==43555334,'raw stream count');check(sum(x['integrity']=='COMPLETE'for x in r['ticks'])==17,'intact gzip count')
check(not r['derivedProofFields']and not r['journalProofFields']and not r['depthWitnessProofFields'],'other proof fields absent');check(r['certifiedTrades']==0 and r['netWinRate']is None,'no unsupported net claim')
for src in r['sources']:check(sha(src['path'])==src['sha256'],'source stability after verification')
result={'status':'PASS','assertions':N,'independentJournalFiles':len(r['journal']),'independentJournalRecords':j_rows,'independentJsonBodies':payloads,'independentDepthSourceRows':depthrows,'sourceHashesMatched':len(r['sources']),'limitations':['Not a second full 43,555,334-row normalized tick scan.','Derived mirror files not independently rescanned; their parse/field findings are main-audit results.','Historical packet/depth/connection fields cannot be reconstructed by tests.'],'verificationScriptSha256':sha(__file__)}
(O/'verification.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8');print(json.dumps(result,indent=2))
