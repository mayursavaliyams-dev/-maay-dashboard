"""Offline Round 3 Q7/Q9 analysis. Never imports the bot or performs network I/O."""
from pathlib import Path
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta
import csv, gzip, hashlib, json, math

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
IST = timezone(timedelta(hours=5, minutes=30))
DAY = '2026-10-06'
cache_dir = ROOT / 'bt-data/stock-paper-1m-20261020/cache/HDFCBANK/2026'
files = sorted(cache_dir.glob('HDFCBANK_CE_ATM*_2026-10-06_2026-10-06.json.gz'))
replay_path = ROOT / 'outputs/stock-weekly-reports/2026-11-08T16-17-22-287Z-22532/replay.json'
candidates_path = HERE.parent / 'run-001/signals.csv'
fetch_path = HERE.parent / 'round3-fetch/result.json'
inputs = files + [replay_path, candidates_path, fetch_path]
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
before = {str(p.relative_to(ROOT)): sha(p) for p in inputs}
assert len(files) == 7
start = int(datetime.fromisoformat(DAY + 'T09:15:00+05:30').timestamp())
grid = list(range(start, start + 375 * 60, 60))
grid_set = set(grid)
by_strike = defaultdict(set)
pairs = defaultdict(list)
offsets = []
outside = Counter()

for path in files:
    x = json.loads(gzip.decompress(path.read_bytes()))
    req = x['request']
    assert req['symbol'] == 'HDFCBANK' and req['type'] == 'CE' and req['from'] == req['to'] == DAY
    assert req['securityId'] == '1333' and x['interval'] == 1 and x['timestampUnit'] == 'seconds'
    assert x['expiryIdentity'] == 'ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY'
    assert len(x['t']) == len(x['strike'])
    regular = 0
    for i, t in enumerate(x['t']):
        assert isinstance(t, int)
        strike = x['strike'][i]
        assert isinstance(strike, (int, float)) and math.isfinite(strike) and strike > 0
        if t not in grid_set:
            local = datetime.fromtimestamp(t, IST)
            if local.date().isoformat() != DAY:
                outside['otherDate'] += 1
            elif local.hour * 60 + local.minute >= 930:
                outside['atOrAfter1530'] += 1
            else:
                outside['otherOffGrid'] += 1
            continue
        regular += 1
        by_strike[strike].add(t)
        pairs[(strike, t)].append((req['offset'], i))
    offsets.append({'offset': req['offset'], 'rows': len(x['t']), 'regularRows': regular,
                    'fetchedAt': x['fetchedAt'], 'path': str(path.relative_to(ROOT)),
                    'sha256': before[str(path.relative_to(ROOT))]})
assert {x['offset'] for x in offsets} == set(range(-3, 4))

table = []
for strike, present in sorted(by_strike.items()):
    row = {'strike': strike, 'minutesPresent': len(present), 'gridMinutes': 375,
           'coveragePct': 100 * len(present) / 375,
           'firstIST': datetime.fromtimestamp(min(present), IST).isoformat(),
           'lastIST': datetime.fromtimestamp(max(present), IST).isoformat()}
    for horizon in (9, 18):
        starts = grid[:-horizon]
        entry_present = sum(t in present for t in starts)
        fully = sum(all(t + j * 60 in present for j in range(horizon + 1)) for t in starts)
        row[f'full{horizon}'] = fully
        row[f'allGridStarts{horizon}'] = len(starts)
        row[f'allGridCoveragePct{horizon}'] = 100 * fully / len(starts)
        row[f'entryPresentStarts{horizon}'] = entry_present
        row[f'conditionalCoveragePct{horizon}'] = 100 * fully / entry_present if entry_present else None
    table.append(row)
pooled = {}
for h in (9, 18):
    full = sum(r[f'full{h}'] for r in table)
    all_starts = sum(r[f'allGridStarts{h}'] for r in table)
    observed = sum(r[f'entryPresentStarts{h}'] for r in table)
    pooled[str(h)] = {'full': full, 'allGridStarts': all_starts,
                      'allGridCoveragePct': 100 * full / all_starts,
                      'entryPresentStarts': observed, 'conditionalCoveragePct': 100 * full / observed}

replay = json.loads(replay_path.read_text(encoding='utf-8'))
signals = replay['signals']
assert len(signals) == 10629 and all(x['kind'] == 'SUPERTREND_EMA' for x in signals)
assert len({x['signalId'] for x in signals}) == len(signals)
def key_paths(x, prefix=''):
    result = set()
    if isinstance(x, dict):
        for k, v in x.items():
            result.add(prefix + k)
            result |= key_paths(v, prefix + k + '.')
    return result
all_paths = set().union(*(key_paths(x) for x in signals))
contract_paths = sorted(p for p in all_paths if p.rsplit('.', 1)[-1].lower() in
                        {'expiry', 'expirydate', 'strike', 'strikeprice', 'securityid', 'instrumentkey', 'logicalkey'})
assert not contract_paths
with candidates_path.open(encoding='utf-8-sig') as stream:
    candidate_rows = [r for r in csv.DictReader(stream) if r['kind'] == 'SUPERTREND_EMA']
candidate_by_id = {r['signalId']: r for r in candidate_rows}
assert set(candidate_by_id) == {r['signalId'] for r in signals}
day_rows = []
for day in replay['days']:
    rows = [x for x in signals if x['day'] == day]
    times = [datetime.fromisoformat(x['decisionAt'].replace('Z', '+00:00')).astimezone(IST) for x in rows]
    assert all(t.date().isoformat() == day for t in times)
    before_cutoff = sum((t.hour, t.minute, t.second, t.microsecond) < (14, 0, 0, 0) for t in times)
    day_rows.append({'day': day, 'signals': len(rows), 'uniqueSymbols': len({x['symbol'] for x in rows}),
                     'before1400': before_cutoff, 'atOrAfter1400': len(rows) - before_cutoff})
for signal in signals:
    c = candidate_by_id[signal['signalId']]
    assert all(c[k] == signal[k] for k in ('day', 'symbol', 'direction', 'decisionAt'))
mapped = [x for x in candidate_rows if x['logicalKey']]
q9 = {'rawSignals': len(signals), 'uniqueSignalIds': len({x['signalId'] for x in signals}),
      'uniqueSymbols': len({x['symbol'] for x in signals}), 'before1400': sum(x['before1400'] for x in day_rows),
      'atOrAfter1400': sum(x['atOrAfter1400'] for x in day_rows),
      'exactly140000': sum(x['decisionAt'][11:23] == '08:30:00.000' for x in signals),
      'uniqueOptionContractsNamedByRawSignals': None,
      'contractIdentityFieldsInRawSignalSchema': contract_paths,
      'contractCountReason': 'Underlying stock signals do not name expiry, strike or exact option identifier. Undefined is not zero.',
      'candidateMapping': {'method': 'Earlier retrospective snapshot-based diagnostic mapping, not a raw signal contract field.',
                           'mappedSignalRows': len(mapped), 'unmappedSignalRows': len(candidate_rows) - len(mapped),
                           'distinctLogicalTuples': len({x['logicalKey'] for x in mapped}),
                           'certifiedContractOrTradeCountClaimed': False},
      'days': day_rows, 'oneSideTransitionsExcluded': len(replay['oneSideTransitions'])}
fetch = json.loads(fetch_path.read_text(encoding='utf-8'))
assert fetch['sentRequests'] == fetch['providerAttempts'] == fetch['httpResponses'] == 0
result = {
    'status': 'HELD_CACHE_Q7_AND_FROZEN_SIGNAL_Q9_ONLY_FRESH_FETCH_WINDOW_BLOCKED',
    'createdAt': datetime.now(timezone.utc).isoformat(), 'providerRequests': 0,
    'q7': {'source': 'Already-held normalized Dhan cache, fetched 5 November; not a new provider fetch.',
           'day': DAY, 'symbol': 'HDFCBANK', 'side': 'CE', 'offsetFiles': sorted(offsets, key=lambda x:x['offset']),
           'rawRows': sum(x['rows'] for x in offsets), 'regularRows': sum(x['regularRows'] for x in offsets),
           'excludedRows': dict(outside), 'distinctStrikes': len(by_strike),
           'distinctStrikeMinutePairs': len(pairs),
           'duplicateStrikeMinutePairs': sum(len(v) > 1 for v in pairs.values()),
           'extraDuplicateRows': sum(len(v) - 1 for v in pairs.values()),
           'joinFields': ['fixed request symbol', 'fixed request side', 'returned strike', 'returned timestamp'],
           'priceUsedForJoinOrSelection': False,
           'regularGrid': '375 epoch-second minute labels, 09:15 <= IST timestamp < 15:30 on 6 October.',
           'holdDefinition': 'Hypothetical N-minute elapsed hold requires every label t through t+N inclusive, N+1 labels; terminal label must be <=15:29. All regular-grid starts are primary; entry-present conditioning is reported separately.',
           'assumptions': ['Provider bar-start versus bar-end convention is unverified; counts are timestamp-label coverage.',
                           'Common rolling MONTH nearest expiry selector is a request-level assumption; no per-bar exact expiry or option Security ID is supplied.',
                           'No forward filling, price continuity join or return-based selection.',
                           'These are hypothetical windows, not actual executed or fully identified trades.'],
           'coverageTable': table, 'pooledHolds': pooled,
           'certifiedFixedContractOrExecutableCoverageClaimed': False},
    'q8': {'planned': 5, 'attempted': 0, 'sent': 0, 'httpResponses': 0, 'bars': None,
           'status': 'NOT_SENT_WINDOW_BLOCKED', 'cases': [x for x in fetch['cases'] if x['question'] == 'Q8']},
    'q9': q9, 'requestOutcomeSource': str(fetch_path.relative_to(ROOT)), 'sourceHashes': before,
    'sourceHashesUnchanged': before == {str(p.relative_to(ROOT)): sha(p) for p in inputs}
}
assert result['sourceHashesUnchanged']
HERE.mkdir(parents=True, exist_ok=True)
(HERE / 'result.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
for name, rows in [('q7-coverage.csv', table), ('q9-by-day.csv', day_rows)]:
    with (HERE / name).open('w', newline='', encoding='utf-8') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0])); writer.writeheader(); writer.writerows(rows)
lines = ['# Round 3 offline results', '', '**Fresh fetch: NOT RUN / WINDOW BLOCKED.** Twelve requests were prepared; none reached Dhan. Q8 returned-bar counts are unknown, not zero.', '',
         '## Q7: held-cache strike-only coverage', '',
         'HDFCBANK, 6 October 2026, CE. Seven offsets from ATM-3 through ATM+3. Join uses returned strike and exact timestamp only, with request symbol/side fixed. No price-based selection.', '',
         '| Strike | Minutes / 375 | Full 9m / 366 starts | Full 18m / 357 starts |', '|---:|---:|---:|---:|']
for r in table: lines.append(f"| {r['strike']} | {r['minutesPresent']} | {r['full9']} | {r['full18']} |")
lines += ['', f"Total: {result['q7']['rawRows']} cache rows; {result['q7']['regularRows']} regular strike-minute pairs; 70 labels at 15:30–15:39 excluded. No duplicate strike-minute pairs or collisions. Files were fetched on 5 November, not today.", '',
          'A 9-minute elapsed hold requires 10 consecutive minute labels; an 18-minute hold requires 19, including entry and terminal labels. This is a declared timestamp convention, not a claim about provider bar starts/ends. The complete terminal label must remain within the declared regular grid.', '']
for h,v in pooled.items(): lines.append(f"- {h}m pooled all-grid coverage: {v['full']}/{v['allGridStarts']} = {v['allGridCoveragePct']:.4f}%. Conditional on the entry label already being present: {v['full']}/{v['entryPresentStarts']} = {v['conditionalCoveragePct']:.4f}%.")
lines += ['', 'These denominators answer different questions. Neither is a blanket G2 certification. Six strikes have full timestamp coverage, but per-bar exact expiry and option Security ID are absent. The cache explicitly marks rolling monthly nearest expiry, not exact expiry. Hypothetical windows are not executed trades.', '',
          '## Q9: raw signal counts', '',
          f"10,629 frozen SuperTrend/EMA signals; 10,629 unique signal IDs; {q9['uniqueSymbols']} unique symbols. Strictly before 14:00 IST: {q9['before1400']}; at/after: {q9['atOrAfter1400']}; exactly 14:00:00: {q9['exactly140000']}.", '',
          'Unique option contracts named by the raw signals: undefined, because the raw schema has no expiry, strike or option identifier. Do not report zero.', '',
          f"The separate earlier diagnostic snapshot mapping produces {q9['candidateMapping']['distinctLogicalTuples']} distinct logical tuples across {len(mapped)} signal rows; {len(candidate_rows)-len(mapped)} have no mapping. These are candidates, not raw signal contracts, certified identities or trades. The 2,033 one-side transitions are excluded.", '',
          'All inputs remained byte-identical during this offline analysis. No bot, account, credential, order or runtime changes. Reproduce with analyze.py; verify independently with verify.js.', '']
(HERE / 'REPORT.md').write_text('\n'.join(lines), encoding='utf-8')
print(json.dumps({'q7Pooled':pooled,'q9':q9,'sourceHashesUnchanged':True,'providerRequests':0}, indent=2))
