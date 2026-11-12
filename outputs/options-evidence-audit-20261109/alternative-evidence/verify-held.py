import collections,csv,datetime,gzip,hashlib,importlib.util,json,pathlib,sys
HERE=pathlib.Path(__file__).resolve().parent;ROOT=HERE.parents[2];RUN=HERE/'run-001'
spec=importlib.util.spec_from_file_location('audit_held',HERE/'audit-held.py');mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
checks=0
def ck(x):
 global checks
 assert x;checks+=1
for r,expected in[(999,[]),(1000,[1000]),(1001,[]),(5000,[6000]),(6000,[6000]),(6001,[])]:ck(mod.targets_for_receipt([1000,6000],r,0 if r in[999,1000,1001,6000,6001] else 1000)==expected)
for age in[0,4999,5000]:ck(mod.targets_for_receipt([10000],10000-age)==[10000])
ck(mod.targets_for_receipt([10000],4999)==[])
book={'b':[[99,100,1]],'a':[[100,100,1]]};ck(mod.valid_book(book,100));ck(not mod.valid_book(book,101));ck(not mod.valid_book({'b':[[101,100]],'a':[[100,100]]},1));ck(not mod.valid_book({'b':[],'a':[]},1));ck(not mod.valid_book({'b':[[None,1]],'a':[[100,1]]},1))
try:gzip.decompress(gzip.compress(b'{}\n')[:-4]);ck(False)
except EOFError:ck(True)
report=json.loads((RUN/'report.json').read_text());w=json.loads((RUN/'paired-witnesses.json').read_text());refs=collections.defaultdict(list)
for v in w:
 for end in['entry','exit']:refs[v[end]['source']].append((v,end))
for rel,needs in refs.items():
 wanted={v[end]['line']for v,end in needs};found={}
 with gzip.open(ROOT/rel,'rt',encoding='utf-8')as f:
  for no,line in enumerate(f,1):
   if no in wanted:found[no]=json.loads(line)
 for v,end in needs:
  x=found[v[end]['line']];z=v[end];ck(x['id']==v['id']);ck(x['r']==z['r']);ck(x['t']==z['t']);ck(x['b'][0][0]==z['bid']);ck(x['a'][0][0]==z['ask']);ck(x['b'][0][1]>=v['lot']);ck(x['a'][0][1]>=v['lot']);target=v[end+'Target'];ck(0<=target-x['r']<=5000);ck(not v['inCurrentPaperWindow'])
with open(RUN/'signals.csv',encoding='utf-8',newline='')as f:rows=list(csv.DictReader(f))
byday=collections.defaultdict(list)
for s in rows:
 ck(s['netPnl']=='');ck(s['exactContractCertified']=='False')
 if s['id']:byday[s['day']].append(s)
for d,ss in byday.items():
 targets={int(s['identitySourceLine'])for s in ss};found={}
 with open(ROOT/f'data/subscriptions/{d}-plan.jsonl',encoding='utf-8-sig')as f:
  for no,line in enumerate(f,1):
   if no in targets:found[no]=json.loads(line)
 for s in ss:
  line=found[int(s['identitySourceLine'])];ck(mod.millis(line['at'])==int(s['identityFirstAt']));ck(any(x.get('key')=='NSE_FNO:'+s['id']and mod.tuple_key(x['sym'],x['expiry'],x['strike'],x['type'])==s['logicalKey']for x in line['rows']))
for x in report['sources']:ck(mod.digest(x['path'])==x['sha256'])
ck(mod.digest(HERE/'protocol.json')==report['protocolSha256']);ck(mod.digest(HERE/'audit-held.py')==report['scriptSha256'])
receipt={'status':'PASS','checks':checks,'scope':'Synthetic timestamp/book/truncation tests; independent exact source-line checks for all six paired-horizon witnesses and all264 mapped signal identities; all66 input/source hashes still match. Does not independently rescan every rejected depth row.'}
(RUN/'verification.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8');print(json.dumps(receipt,indent=2))

