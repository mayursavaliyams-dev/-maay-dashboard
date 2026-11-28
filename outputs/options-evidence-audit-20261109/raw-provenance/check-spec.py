"""Synthetic semantics checks, NOT a recorder implementation or bot integration."""
import hashlib,json,math,pathlib,struct
HERE=pathlib.Path(__file__).resolve().parent
count=0
def check(v,msg):
 global count
 count+=1
 if not v:raise AssertionError(msg)
def usable(book,now,epoch):
 return bool(book and book['epoch']==epoch and 0<=now-book['receipt']<=5000 and 0<book['bid']<=book['ask']and book['bidQty']>=book['lot']and book['askQty']>=book['lot'])
def project(book,code,receipt,epoch,payload=None):
 # Illustrative isolated consumer rule; no imports from application or I/O.
 if code in['DISCONNECT','RECONNECT']:return None
 if code!=8:return book
 if not payload or payload.get('length',0)<162:return None
 vals=[payload.get(k)for k in['bid','ask','bidQty','askQty']]
 if not all(type(x)in[int,float]and math.isfinite(x)for x in vals):return None
 return {'receipt':receipt,'epoch':epoch,'lot':10,**{k:payload[k]for k in['bid','ask','bidQty','askQty']},'providerBookTime':None}
full={'length':162,'bid':100.,'ask':100.05,'bidQty':20,'askQty':20}
b=project(None,8,10000,'epoch-A',full)
check(usable(b,10000,'epoch-A'),'fresh FULL')
check(usable(b,15000,'epoch-A'),'exact 5s boundary')
check(not usable(b,15001,'epoch-A'),'stale by one millisecond')
check(not usable(b,9999,'epoch-A'),'future receipt')
check(not usable(b,10001,'epoch-B'),'old connection')
for code in[2,4,5,6,99]:
 after=project(b,code,16000,'epoch-A',full)
 check(after==b and after['receipt']==10000,'non-FULL must not refresh book')
 check(not usable(after,16000,'epoch-A'),'new price receipt cannot hide old book')
for ev in['DISCONNECT','RECONNECT']:check(project(b,ev,10100,'epoch-B')is None,'connection invalidation')
check(project(b,8,10100,'epoch-A',{**full,'length':161})is None,'truncated FULL')
for field,value in[('bid',float('nan')),('ask',float('inf')),('bidQty',True)]:check(project(b,8,10100,'epoch-A',{**full,field:value})is None,'invalid scalar')
for patch in[{'bid':101.},{'bid':0.},{'bidQty':9},{'askQty':9}]:check(not usable(project(b,8,11000,'epoch-A',{**full,**patch}),11000,'epoch-A'),'unusable book')
b2=project(b,8,16000,'epoch-A',full);check(usable(b2,16000,'epoch-A')and b2['receipt']==16000,'new FULL refreshes');check(b2['providerBookTime']is None,'unknown provider book time stays null')
check(project(None,8,17000,'epoch-B',full)['epoch']=='epoch-B','new epoch fresh FULL')
# Raw buffer copy must survive later mutation; original LTT retained separately.
frame=bytearray(162);frame[0]=8;struct.pack_into('<H',frame,1,162);struct.pack_into('<I',frame,4,12345);struct.pack_into('<I',frame,14,1793592000)
copy=bytes(frame);hash0=hashlib.sha256(copy).hexdigest();frame[0]=2
check(copy[0]==8 and hashlib.sha256(copy).hexdigest()==hash0,'immutable copy');check(struct.unpack_from('<I',copy,14)[0]==1793592000,'preserve raw last-trade value')
check(struct.unpack_from('<H',copy,1)[0]==len(copy),'packet length matches');check(struct.unpack_from('<I',copy,4)[0]==12345,'segment-scoped numeric ID not altered')
identity1=('NSE_FNO',12345,'2026-11-23',100,'CE');identity2=('NSE_FNO',12345,'2026-12-28',100,'CE');check(identity1!=identity2,'same ID not same contract')
check(int('9007199254740993')==9007199254740993,'monotonic integer string precision')
result={'status':'PASS','syntheticAssertions':count,'scope':'Illustrative receipt/packet/connection rules only, not production capture or complete acceptance plan.','noLiveImportsOrProviderCalls':True}
(HERE/'synthetic-checks.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8');print(json.dumps(result))
