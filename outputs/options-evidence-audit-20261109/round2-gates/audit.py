"""Read frozen research and source files only; write only this isolated output directory.
No application imports, credentials, network, broker calls, paper-state mutations or P&L.
"""
from pathlib import Path
from collections import Counter
from decimal import Decimal, ROUND_HALF_UP
import csv, hashlib, json, sys

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
BASE = HERE.parent
assert ROOT.name == 'Expiry-Friday-5x'

def read(p):
    return json.loads(p.read_text(encoding='utf-8-sig'))

def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

sources = [
    BASE / 'raw-provenance/run-001/observations.json',
    BASE / 'raw-provenance/run-001/selected-horizon-pairs.json',
    BASE / 'raw-provenance/run-001/report.json',
    BASE / 'master-provenance/run-001/paired-witnesses.json',
] + [ROOT / f for f in [
    'stock-paper-engine.js', 'stock-paper-market.js', 'liquidity-gate.js',
    'execution-config.js', 'fo-eligibility.js', 'collect-depth-oi-iv.js',
    'tick-archive.js', 'data-paths.js', 'public/js/stock-paper.js',
    'config/option-system.json', 'data/config-overrides.json', 'paper-gate.js', 'risk-module.js',
]] + [ROOT / 'data/fo-eligibility' / (d + '.json') for d in ['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06']]
before = {str(p.relative_to(ROOT)): sha(p) for p in sources}
obs = read(sources[0]); selected = read(sources[1]); witnesses = read(sources[3])
ids = {o['signalId'] for o in obs}
assert len(ids) == len(obs) == 69 and len(selected) == 112
selected_keys = {(x['signalId'], x['horizonMinutes']) for x in selected}
pairs = [x for x in witnesses if (x['signalId'],x['horizonMinutes']) in selected_keys]
assert len(pairs) == 112 and len(selected_keys) == 112
unique = {}
for x in pairs:
    assert x['inCurrentPaperWindow'] and x['entryOneLotWithin25000']
    if x['signalId'] in unique:
        assert unique[x['signalId']]['entry'] == x['entry']
        assert unique[x['signalId']]['lot'] == x['lot']
    else:
        unique[x['signalId']] = x
assert set(unique) == ids
assert all(not x['rawPacketRecovered'] and not x['depthTimeRecovered'] and not x['connectionIdentityRecovered'] for x in obs)

# We intentionally do not inspect process environment or print capital/account amounts.
cfg = read(ROOT / 'config/option-system.json')
assert cfg['gates']['max_spread_pct'] == 2.5
overrides = read(ROOT / 'data/config-overrides.json')
relevant = {'EXEC_MIN_TOP_QTY_MULTIPLE','EXEC_MAX_REL_SPREAD','EXEC_MIN_PREMIUM','EXEC_MAX_QUOTE_AGE_MS','EXEC_LIQUIDITY_BAND_STEPS'}
assert not relevant.intersection(overrides), 'Relevant on-disk override now exists; re-evaluate scenario.'
ex = (ROOT/'execution-config.js').read_text(encoding='utf-8')
assert 'EXEC_MIN_TOP_QTY_MULTIPLE: 2,' in ex
assert 'EXEC_MAX_REL_SPREAD: 0.06,' in ex
assert 'EXEC_MIN_PREMIUM: 1.0,' in ex

rows = []
for sid,x in sorted(unique.items()):
    e=x['entry']; bid=Decimal(str(e['bid'])); ask=Decimal(str(e['ask']))
    mid=(bid+ask)/2
    # Mirrors liquidity-gate snapshot's toFixed(5) relative-spread rounding.
    rel=((ask-bid)/mid).quantize(Decimal('.00001'), rounding=ROUND_HALF_UP)
    lot=int(x['lot']); day=x['day']
    eligibility=read(ROOT/'data/fo-eligibility'/(day+'.json'))
    recorded=eligibility['symbols'][x['symbol']]
    assert recorded['lot']==lot and recorded['lotMonth']=='NOV-26'
    assert x['logicalKey'].split('|')[1].startswith('2026-11-')
    assert eligibility['banDate']==day and eligibility['banDateMatchesDay'] is True
    assert x['symbol'] not in eligibility['banned']
    row={
        'signalId':sid,'day':day,'symbol':x['symbol'],'logicalKey':x['logicalKey'],
        'lot':lot,'scenarioLots':1,'entryTarget':x['entryTarget'],
        'receiptAt':e['r'],'normalizedLastTradeAt':e['t'],
        'bid':e['bid'],'ask':e['ask'],'bidQty':e['bidQty'],'askQty':e['askQty'],
        'requiredAskQty':2*lot,'relativeSpread':float(rel),
        'positiveUncrossedBook':bool(bid>0 and ask>=bid),
        'spreadPass':bool(rel<=Decimal('.025')),
        'askQtyPass':e['askQty']>=2*lot,'midPremiumPass':bool(mid>=1),
        'depthTimestampStatus':'UNKNOWN','connectionStatus':'UNKNOWN',
        'historicalAuthoritativeIdentityStatus':'UNVERIFIED_NORMALIZED_MASTER_HYPOTHESIS',
        'historicalRiskStatus':'NOT_EVALUABLE_NO_ORDER_SEQUENCE_AND_GATE_STATE',
        'datedNseLotMatches':True,'lotMonth':recorded['lotMonth'],
        'source':e['source'],'sourceLine':e['line'],
        'certifiedFill':False,
    }
    row['threeScalarFiltersPass']=row['spreadPass'] and row['askQtyPass'] and row['midPremiumPass']
    rows.append(row)

counts={k:{'pass':sum(x[k] for x in rows),'fail':sum(not x[k] for x in rows),'unknown':0} for k in ['positiveUncrossedBook','spreadPass','askQtyPass','midPremiumPass','threeScalarFiltersPass']}
assert counts['askQtyPass']=={'pass':29,'fail':40,'unknown':0}
assert counts['spreadPass']['fail']==counts['midPremiumPass']['fail']==0
lots=[{'day':d,'fetchedAt':read(ROOT/'data/fo-eligibility'/(d+'.json'))['fetchedAt'],
       'source':read(ROOT/'data/fo-eligibility'/(d+'.json'))['source']['lots'],
       'monthColumn':'NOV-26'} for d in ['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06']]
after={str(p.relative_to(ROOT)):sha(p) for p in sources}
assert before==after, 'Source changed during audit'
report={
    'status':'OFFLINE_PARTIAL_GATE_DIAGNOSTIC_NOT_EXECUTION_RECONSTRUCTION',
    'uniqueCandidateObservations':len(rows),'deduplicatedHorizonPairs':len(pairs),
    'scenario':'One lot; current on-disk defaults and max-spread setting, not historical runtime attestation',
    'counts':counts,
    'askQuantityFailuresByDay':dict(Counter(x['day'] for x in rows if not x['askQtyPass'])),
    'unverified69':['depth-specific local receive time','feed connection epoch','historical authoritative exact contract master/lot/tick identity','complete historical shared risk state and order sequence','historical runtime overrides','ATM/strike-step context for liquidity band'],
    'certifiedFills':0,'netWinRate':None,
    'fullGateRejectionCount':None,
    'missingEvidenceFailClosedCount':69,
    'failureCountsOverlap':True,
    'onePositionPerUnderlying':{'onDiskConfig':cfg['risk']['one_position_per_underlying'],
      'codePath':'stock-paper-engine.js153 -> paper-gate.js133 -> risk-module.js316 (paper scope)',
      'historicalRiskGateStateEvaluated':False},
    'datedLotSources':lots,
    'lotSourceDistinction':'Research used dated NSE fo_mktlots.csv snapshots, current-month NOV-26. Manual paper engine resolves exact contract lot from Dhan authoritative master lot_size; NSE membership/ban snapshot does not replace that exact-contract identity gate.',
    'budgetFormulaOnly':{'units':'caller supplied positive integer lots × authoritative contract lot',
      'effectivePremiumCap':'min(source-code hard cap, configured capital_per_trade)',
      'intentCheck':'caller maxAsk or limitPrice × lots × contract lot <= effectivePremiumCap',
      'fillCheck':'qualifying current ask × lots × contract lot <= effectivePremiumCap',
      'automaticLotSizer':False,'stopBasedAccountRiskSizer':False},
    'paperPersistence':{
      'defaultStateFileExists':(ROOT/'data/stock-paper/state.json').exists(),
      'actualRuntimePathAttested':False,
      'requestAt':'requests[id].at is local processing timestamp and replaced on result commit; not separate HTTP ingress/send/receive times',
      'orderTimes':['createdAt','updatedAt'],
      'fillIntent':['price (ask)','depthAt','at (local processing)','slPct','targetPct'],
      'position':['exact contract','lots','qty','entryPrice','entryCost','openedAt','stopPrice','targetPrice','gateId'],
      'closedPosition':['exitPrice (bid)','exitDepthAt','closedAt','exitReason','gross pnl'],
      'notPersistedPerDecision':['separate request send time','response/receive time','both bid and ask','both bid and ask quantities','connection identifier','packet/source sequence','LTP and last-traded time','all successful/failed gate measurements','immutable event for every inspection/tick decision'],
      'notes':'Inspected source schema, not proof that these 69 were paper orders. Market adapter uses cached WS, not per-decision REST fetch. Default paper state absent; alternate runtime path not read or inferred.'},
    'sources':before,'sourceHashesUnchanged':True,
    'verificationScope':'Recomputed per-entry arithmetic, dedup, selected-pair cohort, dated lot/ban facts and source hashes. Reused previously independently checked exact archived source witnesses; no full tick/journal rescan this round.',
    'providerCalls':0,'orders':0,'botChanges':False,
}
HERE.mkdir(parents=True,exist_ok=True)
(HERE/'report.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf-8')
with (HERE/'candidate-gates.csv').open('w',newline='',encoding='utf-8') as f:
    w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
(HERE/'source-hashes.json').write_text(json.dumps(before,indent=2)+'\n',encoding='utf-8')
sys.stdout.reconfigure(encoding='utf-8')
print(json.dumps({k:report[k] for k in ['status','uniqueCandidateObservations','counts','askQuantityFailuresByDay','certifiedFills','fullGateRejectionCount','missingEvidenceFailClosedCount','sourceHashesUnchanged','providerCalls']},indent=2))
