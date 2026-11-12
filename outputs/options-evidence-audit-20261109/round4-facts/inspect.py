"""Bounded read-only Q11/Q15 inspection, without bot imports or provider calls."""
from pathlib import Path
from collections import Counter
from datetime import datetime, timezone
import hashlib, json

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
captures = {}
def read(path):
    raw = path.read_bytes()
    captures[str(path.relative_to(ROOT))] = {'sha256': hashlib.sha256(raw).hexdigest(), 'bytes': len(raw)}
    return raw.decode('utf-8-sig')

replay_paths = sorted((ROOT / 'outputs/stock-weekly-reports').glob('*/replay.json'))
assert len(replay_paths) == 2
replay_summaries = []
selected = None
for p in replay_paths:
    x = json.loads(read(p))
    signals = x['signals']
    replay_summaries.append({'path':str(p.relative_to(ROOT)), 'days': x['days'], 'signalCount':len(signals),
                             'earliestDecisionAt':min(r['decisionAt'] for r in signals),
                             'latestDecisionAt':max(r['decisionAt'] for r in signals)})
    if p.parent.name == '2026-11-08T16-17-22-287Z-22532': selected = signals
assert selected is not None and len(selected) == 10629
direction = Counter(r.get('direction', 'MISSING') for r in selected)
side = Counter(r.get('studySide', 'MISSING') for r in selected)
cross = Counter((r.get('direction'),r.get('studySide')) for r in selected)
assert direction == {'UP':6053, 'DOWN':4576}
assert cross == {('UP','CALL'):6053, ('DOWN','PUT'):4576}
assert all(r['snapshot']['direction'] == r['direction'] for r in selected)
replay_hashes = [captures[str(p.relative_to(ROOT))]['sha256'] for p in replay_paths]
assert len(set(replay_hashes)) == 1

live_paths = [ROOT / ('data/' + name) for name in ('stock-paper-supertrend-alerts.json',
    'stock-paper-supertrend-alerts.json.bak', 'alerts-inbox.json', 'alerts-inbox.json.bak',
    'alerts-inbox.json.pre-fixture-cleanup.bak')]
live_summaries, safe_rows = [], []
for p in live_paths:
    x = json.loads(read(p))
    if isinstance(x, dict) and isinstance(x.get('ids'),dict):
        ids = [v for v in x['ids'].values() if isinstance(v,str) and v.startswith('stock-paper-supertrend-ema:')]
        dates = sorted(set(v.split(':')[2] for v in ids))
        live_summaries.append({'path':str(p.relative_to(ROOT)), 'type':'current-day dedupe ledger',
                              'day':x.get('day'), 'ids':len(ids), 'dates':dates,
                              'completeHistory':False})
        safe_rows.extend({'source':str(p.relative_to(ROOT)), 'id':v, 'kind':'stock-paper-supertrend-ema'} for v in ids)
    elif isinstance(x,list):
        kept = [r for r in x if isinstance(r,dict) and r.get('kind') == 'stock-paper-supertrend-ema']
        dates = sorted(set(r['id'].split(':')[2] for r in kept))
        times = sorted(r['at'] for r in kept if isinstance(r.get('at'),str))
        live_summaries.append({'path':str(p.relative_to(ROOT)), 'type':'retained inbox',
                              'allRows':len(x), 'matchingRows':len(kept), 'dates':dates,
                              'earliestStoredAt':times[0] if times else None,
                              'latestStoredAt':times[-1] if times else None,
                              'completeHistory':False})
        safe_rows.extend({'source':str(p.relative_to(ROOT)), 'id':r['id'], 'at':r.get('at'), 'kind':r['kind']} for r in kept)

scope = sorted((ROOT/'data/stock-moments').glob('*.jsonl')) + sorted((ROOT/'data/alerts-engine').glob('alerts-*.jsonl'))
scope += sorted((ROOT/'data/stock-reports').glob('spr_*.json'))
scope += [ROOT/'data/signals.json',ROOT/'data/confirmed-signals.json']
needles = ['stock-paper-supertrend-ema','SUPERTREND_EMA','supertrendEma','supertrend-ema-v1']
scanned = []
for p in scope:
    text = read(p)
    scanned.append({'path':str(p.relative_to(ROOT)), 'identifierMatches':{n:text.count(n) for n in needles}})
assert len(scanned) == 31 and not any(sum(x['identifierMatches'].values()) for x in scanned)
for name in ['stock-paper-alerts.js','alerts.js','liquidity-gate.js','stock-paper-engine.js']:
    read(ROOT/name)

found_dates = sorted({day for s in replay_summaries for day in s['days']} | {day for s in live_summaries for day in s['dates']})
result = {
    'status':'VERIFIED_WITH_BOUNDED_DISCOVERY_SCOPE', 'capturedAtUtc':datetime.now(timezone.utc).isoformat(),
    'providerRequests':0, 'botChanges':False,
    'q11':{'signalCount':len(selected),'field':'direction','counts':dict(direction),'studySideCounts':dict(side),
           'consistentUpCall':cross[('UP','CALL')],'consistentDownPut':cross[('DOWN','PUT')],
           'missingOrOtherDirection':0,'snapshotDirectionMismatches':0,
           'timing':'These are frozen replay decisions, not independently captured live receipt events.'},
    'q15':{'observedDates':found_dates,'observedEarliest':found_dates[0],'observedLatest':found_dates[-1],
           'frozenReplays':replay_summaries,'frozenReplaysByteIdentical':True,
           'liveDefaultPathSnapshots':live_summaries,'additionalIdentifierScan':scanned,
           'earliestEverSignalDate':None,'completeHistoricalCohortBeyondNov2To6':False,
           'limits':['Search is limited to named default persistence files, two weekly replays and 31 specified related files.',
                     'Current inbox may include index observations; Nov9 stock events are present, but this is not a reconstructed full stock-only day.',
                     'Inbox retention can drop oldest rows; its at field is local storage/send timing and not raw exchange receipt time.',
                     'The per-symbol ledger resets on a new day and is not a historical event log.',
                     'No searches of credentials, personal session logs, external accounts or all repository archives were performed.',
                     'No absence claim about earlier history outside this bounded scope; no 20-day or three-expiry validated cohort demonstrated.']},
    'liquidityFormula':{
        'relativeSpread':'Number(((ask - bid) / ((ask + bid) / 2)).toFixed(5))',
        'comparison':'relativeSpread <= min(execution.EXEC_MAX_REL_SPREAD, finite config.gates.max_spread_pct / 100)',
        'fallback':'If max_spread_pct is unavailable, use execution.EXEC_MAX_REL_SPREAD.',
        'evidence':['liquidity-gate.js snapshot() and check()','stock-paper-engine.js inspect()'],
        'distinction':'Midpoint denominator, not ask; a proposed 3% of ask policy is a changed research rule.',
        'runtimeOverridesAttested':False},
    'sourceCaptures':captures,
}
result['sourceChangesAfterRead'] = [name for name,meta in captures.items()
    if hashlib.sha256((ROOT/name).read_bytes()).hexdigest() != meta['sha256']]
HERE.mkdir(parents=True,exist_ok=True)
(HERE/'result.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
(HERE/'safe-live-identifiers.json').write_text(json.dumps(safe_rows,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'q11':result['q11'],'observedDates':found_dates,'sameReplayHashes':True,
                  'scannedAdditionalFiles':len(scanned),'sourceChangesAfterRead':result['sourceChangesAfterRead']},indent=2))
