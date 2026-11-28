"""Offline preparation only. No network/auth/application imports or runtime changes."""
from pathlib import Path
import ast,csv,hashlib,json
from datetime import datetime,timezone

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]
MASTER=ROOT/'data/dhan/api-scrip-master-detailed.csv'
CASES=HERE.parent/'round1-g2/run-001/five-cases.csv'
SDK=Path('C:/Users/Admin/AppData/Local/Programs/Python/Python314/Lib/site-packages/dhanhq/_historical_data.py')
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
before={str(p):sha(p) for p in [MASTER,CASES,SDK]}
with CASES.open(encoding='utf-8-sig') as f:cases=list(csv.DictReader(f))
assert len(cases)==5
lookup={(x['symbol'],x['expiry'],float(x['strike']),x['side']):x for x in cases}
matches={x['logicalKey']:[] for x in cases}
with MASTER.open(encoding='utf-8-sig') as f:
    for row in csv.DictReader(f):
        if (row['EXCH_ID'],row['SEGMENT'],row['INSTRUMENT'])!=('NSE','D','OPTSTK'):continue
        try:k=(row['UNDERLYING_SYMBOL'],row['SM_EXPIRY_DATE'],float(row['STRIKE_PRICE']),row['OPTION_TYPE'])
        except ValueError:continue
        if k in lookup:matches[lookup[k]['logicalKey']].append(row)
prepared=[]
for c in cases:
    found=matches[c['logicalKey']];assert len(found)==1
    m=found[0];assert float(m['LOT_SIZE'])==int(c['lot'])
    prepared.append({
      'signalId':c['signalId'],'day':c['day'],'logicalKey':c['logicalKey'],
      'decisionAt':c['decisionAt'],'priorDiagnosticEntryAt':c['entryAt'],
      'matchingMasterRows':len(found),
      'contract':{'symbol':c['symbol'],'securityId':m['SECURITY_ID'],'exchangeSegment':'NSE_FNO',
       'instrument':'OPTSTK','expiry':m['SM_EXPIRY_DATE'],'strike':float(m['STRIKE_PRICE']),
       'optionType':m['OPTION_TYPE'],'lot':int(float(m['LOT_SIZE'])),'rawMasterTickSize':m['TICK_SIZE']},
      'historicalIdentityStatus':'NOT_CERTIFIED_CURRENT_HELD_MASTER_POSTDATES_SIGNAL',
      'requestPreparedNotSent':{'method':'POST','url':'https://api.dhan.co/v2/charts/intraday',
       'body':{'securityId':m['SECURITY_ID'],'exchangeSegment':'NSE_FNO','instrument':'OPTSTK',
        'interval':1,'oi':True,'fromDate':c['day']+' 09:15:00','toDate':c['day']+' 15:30:00'}},
      'dateBoundaryPolicy':'Unverified endpoint end-bound inclusivity and bar-label semantics. Preserve all returned rows; classify timestamps explicitly rather than silently trimming.',
      'retrievalStatus':'NOT_ATTEMPTED',
    })
tree=ast.parse(SDK.read_text(encoding='utf-8'))
method=next(x for x in ast.walk(tree) if isinstance(x,ast.FunctionDef) and x.name=='intraday_minute_data')
assert [x.arg for x in method.args.args]==['self','security_id','exchange_segment','instrument_type','from_date','to_date','interval','oi']
after={str(p):sha(p) for p in [MASTER,CASES,SDK]};assert before==after
plan={
 'status':'OFFLINE_ROUTE_AND_REQUEST_PREPARATION_ONLY','preparedAt':datetime.now(timezone.utc).isoformat(),
 'providerRequests':0,'accountRequests':0,'orders':0,'botChanges':False,'newCredentials':False,
 'preexistingFiveCaseSelection':'Round 1 preselected distinct-day/symbol cases; not selected by option returns',
 'exactCurrentMasterMatches':5,
 'master':{'path':str(MASTER.relative_to(ROOT)),'sha256':sha(MASTER),
  'mtimeUtc':datetime.fromtimestamp(MASTER.stat().st_mtime,timezone.utc).isoformat(),
  'mtimeIsNotProviderReceipt':True,'historicalAsOfProof':False},
 'sdk':{'method':'intraday_minute_data(self, security_id, exchange_segment, instrument_type, from_date, to_date, interval=1, oi=False)',
  'inspection':'AST only; no import, credential read or SDK instance','sha256':sha(SDK),
  'docstringConflict':'Installed 2.3.0 docstring says last five trading days; current public v2 docs say five years for active instruments. No client-side five-day check; provider availability remains untested.'},
 'cases':prepared,
 'boundedExecutionProposal':'When within authorized scope, one smoke request first; only if valid, the remaining four preselected cases. No retries on authentication, budget or refusal errors; preserve original responses and counts. No bulk fetch yet.',
 'existingPathRequirement':'Use the already-reviewed stored-auth-only, no-mint, budgeted/paced data pathway; active endpoint would need an explicitly reviewed allowlist change in an isolated research process only, not the bot.',
 'identityNextStep':'Match contract to dated official NSE MII contract master or original NSE UDiFF bhavcopy evidence; verify historical listing, expiry/strike/side, corporate-action adjustments and dated lot/tick. Do not back-project current master as an as-of decision input.',
 'analysisLimit':'OHLCV/OI candles have no historical bid/ask/depth. Can support separately labelled fixed-contract modeled-fill research, not certified executable fills or automatic strategy validation.',
 'publicSources':[
  'https://dhanhq.co/docs/v2/historical-data/',
  'https://dhanhq.co/docs/v2/instruments/',
  'https://dhanhq.co/docs/v2/annexure/',
  'https://dhanhq.co/docs/v2/expired-options-data/',
  'https://dhan.co/support/platforms/dhanhq-api/how-does-the-dhanhq-data-api-subscription-work/',
  'https://nsearchives.nseindia.com/content/circulars/MSD60315.pdf',
  'https://www.nseindia.com/all-reports-derivatives'
 ],
 'sourceHashesUnchanged':True,
}
HERE.mkdir(parents=True,exist_ok=True)
(HERE/'prepared-requests.json').write_text(json.dumps(plan,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'status':plan['status'],'exactCurrentMasterMatches':len(prepared),
 'masterSha256':sha(MASTER),'providerRequests':0,'sourcesUnchanged':True,
 'contracts':[{'logicalKey':x['logicalKey'],'securityId':x['contract']['securityId']} for x in prepared]},indent=2))
