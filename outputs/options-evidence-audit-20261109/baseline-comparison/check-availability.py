"""Offline comparability check. Does not manufacture trade outcomes or bootstrap inputs."""
from pathlib import Path
from collections import Counter
from datetime import datetime, timezone, timedelta
import csv,gzip,hashlib,json

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]
BASE=HERE.parent
inputs=[BASE/'run-001/signals.csv',BASE/'round2-gates/report.json',
        ROOT/'outputs/dhan-october-cache-audit-20261109/plan.json',HERE/'source-work-log-2.json']
hashes={str(p.relative_to(ROOT)):hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs}
with inputs[0].open(encoding='utf-8-sig') as f:signals=list(csv.DictReader(f))
st=[x for x in signals if x['kind']=='SUPERTREND_EMA']
days=sorted({x['day'] for x in st})
assert len(st)==10629 and len(days)==5
day_rows=[{'day':d,'supertrendEmaObservations':sum(x['day']==d for x in st),
  'diagnosticEntryWindowObservations':sum(x['day']==d and x['inCurrentPaperWindow']=='true' for x in st),
  'distinctSymbols':len({x['symbol'] for x in st if x['day']==d}),
  'optionNetOutcomeRows':sum(x['day']==d and x['netPnl']!='' for x in st)} for d in days]
assert all(x['optionNetOutcomeRows']==0 for x in day_rows)
plan=json.loads(inputs[2].read_text(encoding='utf-8'))
daily=[x for x in plan['allFiles'] if x['request']['kind']=='rolling-option' and x['request']['from']==x['request']['to']]
assert len(daily)==784
option_days=Counter();window_overlap=0;cache_inputs=[]
ist=timezone(timedelta(hours=5,minutes=30))
for x in daily:
    file=ROOT/x['file'];h=hashlib.sha256(file.read_bytes()).hexdigest()
    assert h==x['sha256'],'Cache changed since prior inventory'
    cache_inputs.append({'path':x['file'],'sha256':h})
    with gzip.open(file,'rt',encoding='utf-8') as f:cache=json.load(f)
    for t in cache.get('t',[]):
        d=datetime.fromtimestamp(t,ist).strftime('%Y-%m-%d')
        option_days[d]+=1
        if d in days:window_overlap+=1
assert window_overlap==0
bhav=[]
for d in days:
    file=ROOT/'bt-data/bhav'/('nifty-'+d.replace('-','')+'.csv')
    with file.open(encoding='utf-8-sig') as f:r=list(csv.reader(f))
    symbols=Counter(x[7] for x in r)
    assert set(symbols)=={'NIFTY'}
    bhav.append({'day':d,'rows':len(r),'symbols':dict(symbols)})
    hashes[str(file.relative_to(ROOT))]=hashlib.sha256(file.read_bytes()).hexdigest()
for p in inputs:
    assert hashes[str(p.relative_to(ROOT))]==hashlib.sha256(p.read_bytes()).hexdigest()
gate=json.loads(inputs[1].read_text())
report={
 'status':'NOT_ESTIMABLE_NO_COMPARABLE_MATCHED_TRADE_OUTCOMES',
 'baselineClaimStatus':'CLAUDE_REPORTED_NOT_INDEPENDENTLY_REPRODUCED',
 'baselineReportedCalendarRange':['2026-08-04','2026-11-06'],
 'baselineReportedTradingDays':66,'baselineReportedContractDays':25334,
 'baselineReported2pctSpread':{'winPctBounds':[37.2,38.5],'meanNetPremiumPctBounds':[-3.45,-2.27]},
 'signalFamily':'SUPERTREND_EMA_INFO_ONLY',
 'signalDays':days,'signalObservations':len(st),
 'distinctSymbolDays':len({(x['day'],x['symbol']) for x in st}),
 'diagnosticEntryWindowObservations':sum(x['inCurrentPaperWindow']=='true' for x in st),
 'separateOneSideTransitions':sum(x['kind']=='ONE_SIDE_TRANSITION' for x in signals),
 'calendarDaysWithinBaselineRange':len(days),
 'availableComparableSignalNetOutcomes':0,
 'candidate69CertifiedFills':gate['certifiedFills'],
 'inspectedDailyOptionFiles':len(daily),'actualCachedOptionBars':sum(option_days.values()),
 'actualCachedOptionDays':dict(sorted(option_days.items())),
 'cachedOptionBarsOnSignalDays':window_overlap,
 'localNovemberBhavcopyScope':bhav,
 'matchedOutcomePairs':0,
 'meanNetReturnDifferencePct':None,'netWinRateDifferencePercentagePoints':None,
 'dayClusteredBootstrap':{'status':'NOT_RUN_MISSING_VALID_COMPARISON_INPUTS','confidenceInterval':None,
  'reason':'Neither matched baseline row-level results nor complete comparable signal-option outcomes are available. No synthetic outcome pairs created.'},
 'requiredInputs':['original base_rate.py and baseline contract-day results','fixed-contract post-decision minute paths on matching dates','frozen comparable entry/exit, cost, size, missing-data and control-selection policy'],
 'scopeLimits':['No alpha inferred from daily-open returns selected by a later signal','No NIFTY substitute for stock options','No underlying markout substituted for option net P&L','Five day clusters would remain exploratory even after outcomes become available'],
 'sources':hashes,'cacheSourceHashes':cache_inputs,
 'providerRequests':0,'orders':0,'botChanges':False,
}
(HERE/'availability.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
with (HERE/'signal-day-counts.csv').open('w',encoding='utf-8',newline='') as f:
    w=csv.DictWriter(f,fieldnames=list(day_rows[0]));w.writeheader();w.writerows(day_rows)
print(json.dumps({k:report[k] for k in ['status','signalObservations','distinctSymbolDays','diagnosticEntryWindowObservations','availableComparableSignalNetOutcomes','actualCachedOptionBars','actualCachedOptionDays','cachedOptionBarsOnSignalDays','matchedOutcomePairs','dayClusteredBootstrap']},indent=2))
