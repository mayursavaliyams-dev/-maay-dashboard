"""Held-cache availability smoke check, not a trade backtest or provider fetch."""
import ast,collections,csv,datetime,gzip,hashlib,importlib.util,importlib.metadata,json,pathlib,sys
H=pathlib.Path(__file__).resolve().parent;R=H.parents[2];O=H/'run-001'
if O.exists():raise ValueError('Refuse overwrite')
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def ms(s):return int(datetime.datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()*1000)
p=read(H/'protocol.json');base=R/'bt-data/stock-paper-1m-20261020';original=R/'outputs/options-evidence-audit-20261109/run-001/signals.csv'
with open(original,encoding='utf-8-sig',newline='')as f:signals=list(csv.DictReader(f))
sources=[original,H/'protocol.json',pathlib.Path(__file__),R/'research/spec.yaml',base/'plan-summary.json',base/'manifest.json']
sources += [R/x for x in ['stock-paper-engine.js','stock-paper-market.js','stock-paper-movement.js','stock-paper-alerts.js','config/option-system.json','config/ema-scanner.json','execution-config.js','liquidity-gate.js','option-config.js','alerts-engine.js','tools/stock-paper-backfill.js']]
results=[];inventory=[]
for day,symbol in p['pairs']:
 s=sorted((x for x in signals if x['day']==day and x['symbol']==symbol and x['kind']=='SUPERTREND_EMA'and x['inCurrentPaperWindow']=='true'and x['logicalKey']),key=lambda x:(x['decisionAt'],x['signalId']))[0]
 fs=sorted((base/'cache'/symbol).rglob('*.json.gz'));before={str(f):sha(f)for f in fs};dated=[];matching=[];dates=[];bad=[];end=ms(s['entryAt'])+18*60000
 for fp in fs:
  try:
   with gzip.open(fp,'rt',encoding='utf-8-sig')as f:x=json.load(f)
   req=x.get('request',{});dates.extend([req.get('from'),req.get('to')]);ts=x.get('t',[]);minute_hits=sum(ms(s['entryAt'])<=t*1000<=end for t in ts if isinstance(t,(int,float)))
   if req.get('kind')!='stock'and req.get('type')==s['side']and minute_hits:matching.append({'file':str(fp.relative_to(R)),'minuteHits':minute_hits,'expiryIdentity':x.get('expiryIdentity'),'strike':x.get('strike')})
   if req.get('from','9999')<=day<=req.get('to','0000'):dated.append(str(fp.relative_to(R)))
  except(Exception)as e:bad.append({'file':str(fp.relative_to(R)),'error':type(e).__name__})
 for fp in fs:
  if sha(fp)!=before[str(fp)]:raise RuntimeError('Cache changed during read')
 sources+=fs;ds=[d for d in dates if d]
 inventory.append({'symbol':symbol,'cacheFiles':len(fs),'requestMinDay':min(ds)if ds else None,'requestMaxDay':max(ds)if ds else None,'filesClaimingSignalDate':len(dated),'filesWithMatchingOptionWindowRows':len(matching),'parseFailures':bad})
 results.append({k:s[k]for k in ['signalId','symbol','day','decisionAt','entryAt','expiry','strike','side','logicalKey','lot']}|{'cacheFilesInspected':len(fs),'matchingDatedOptionBarFiles':len(matching),'g2NineMinute':'NOT_EVALUABLE_NO_DATED_OPTION_BARS'if not matching else'REQUIRES_CONSTANT_STRIKE_AND_EXPIRY_CHECK','g2EighteenMinute':'NOT_EVALUABLE_NO_DATED_OPTION_BARS'if not matching else'REQUIRES_CONSTANT_STRIKE_AND_EXPIRY_CHECK','actualFullHoldG2':'NOT_RUN_HOLD_RULE_NOT_FROZEN','optionPnl':None})
sdkpath=pathlib.Path(importlib.util.find_spec('dhanhq').origin).parent/'_historical_data.py';text=sdkpath.read_text(encoding='utf-8');node=next(n for n in ast.walk(ast.parse(text))if isinstance(n,ast.FunctionDef)and n.name=='expired_options_data');sources.append(sdkpath)
signature='expired_options_data('+ast.unparse(node.args)+')';meta=[{'file':str(f),'bytes':f.stat().st_size,'sha256':sha(f)}for f in dict.fromkeys(sources)]
report={'status':'G2_BLOCKED_NO_MATCHING_DATED_BARS_AND_NO_FROZEN_ACTUAL_HOLD','specCreated':'research/spec.yaml','g1Status':'EXTRACTION_COMPLETE_AUTOMATIC_STRATEGY_UNRESOLVED','cases':results,'cacheInventory':inventory,'evaluatedFullHoldCases':0,'g2PassRate':None,'g2ThresholdDecision':'NOT_AVAILABLE','providerCalls':0,'sdkVersion':importlib.metadata.version('dhanhq'),'sdkSignature':signature,'sdkSignatureMethod':'AST read only; no authentication/import instantiation','sources':meta,'limitations':['Selected five observations are actual frozen historical signals, not actual trades.','9/18 minutes are diagnostic horizons, not the manual engine holding rule.','No new Dhan provider fetch was attempted. Matching requested-period bars are not held.','All chosen logical contracts have November 23 expiry; as of this audit they are not yet expired. Expired-data availability for these contracts was not probed or asserted.','Existing cached rolling data does not certify an exact expiry.','On-disk source/config is not proof of currently loaded runtime or historical source versions.']}
O.mkdir();(O/'report.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
with open(O/'five-cases.csv','w',newline='',encoding='utf-8')as f:
 w=csv.DictWriter(f,fieldnames=list(results[0]));w.writeheader();w.writerows(results)
print(json.dumps({k:report[k]for k in ['status','specCreated','cases','cacheInventory','evaluatedFullHoldCases','g2PassRate','providerCalls','sdkVersion','sdkSignature']},indent=2))
