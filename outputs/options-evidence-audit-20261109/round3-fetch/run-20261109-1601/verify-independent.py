"""Independent offline verification of the completed 12-request run. No network I/O."""
from pathlib import Path
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta
import csv, gzip, hashlib, json, math

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
IST = timezone(timedelta(hours=5, minutes=30))
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
checks = 0
def check(ok, label):
    global checks
    checks += 1
    if not ok: raise AssertionError(label)
def read(name): return json.loads((HERE/name).read_text(encoding='utf-8'))
plan = read('plan-copy.json'); run = read('result.json'); qa = read('execution-QA.json')
attempts = [json.loads(line) for line in (HERE/'network-attempts.jsonl').read_text().splitlines()]
responses = [json.loads(line) for line in (HERE/'network-outcomes.jsonl').read_text().splitlines()]
check(sha(HERE/'plan-copy.json') == sha(HERE.parent/'plan.json') == run['planSha256'], 'Frozen plan unchanged')
check(len(attempts) == len(responses) == len(run['results']) == 12, 'Twelve attempts/responses/cases')
check(run['status'] == 'COMPLETED' and run['notSent'] == run['notCompleted'] == 0, 'Completed, no pending transport')
check([x['sequence'] for x in attempts] == list(range(1,13)), 'No duplicate or reordered requests')
check(all(x['status'] == 200 for x in responses), 'All twelve HTTP 200')
starts = [datetime.fromisoformat(x['startedAt'].replace('Z','+00:00')) for x in attempts]
minimum_gap_ms = min((b-a).total_seconds()*1000 for a,b in zip(starts,starts[1:]))
check(minimum_gap_ms >= 2500, 'Pacing retained')
check(all(16 <= t.astimezone(IST).hour or t.astimezone(IST).hour < 8 for t in starts), 'All calls within research window')
by_strike = defaultdict(set); pair_counts = Counter(); q7_rows = []; q8_rows = []
q7_raw = q7_same_day = q7_regular = q7_matches = q7_regular_matches = 0
q7_excluded = Counter(); mismatches = []
field_map = {'open':'o','high':'h','low':'l','close':'c','volume':'v','oi':'oi','iv':'iv','spot':'spot','strike':'strike'}
qa_hashes = {x['file']:x['sha256'] for x in qa['responseFiles']}
source_hashes = {}
for req, outcome in zip(plan['requests'],run['results']):
    check(req['sequence'] == outcome['sequence'], 'Approved sequence')
    check(req['body'] == outcome['requestBody'], 'Exact approved request body')
    check(req['key'] == outcome['key'] and req['question'] == outcome['question'], 'Case identity')
    p = HERE/outcome['responseFile']; data = json.loads(p.read_text())
    source_hashes[str(p.relative_to(ROOT))] = sha(p)
    check(sha(p) == qa_hashes[p.name], 'Sanitized response unchanged')
    start = int(datetime.fromisoformat(req['day']+'T09:15:00+05:30').timestamp())
    grid = list(range(start,start+375*60,60)); grid_set = set(grid)
    if req['question'] == 'Q7':
        arrays = data['data']['ce']
        check(set(arrays) == {'timestamp',*field_map}, 'Rolling numeric schema')
        cache_path = ROOT/req['cacheFile']; cache = json.loads(gzip.decompress(cache_path.read_bytes()))
        source_hashes[str(cache_path.relative_to(ROOT))] = sha(cache_path)
        check(sha(cache_path) == req['cachedSha256'], 'Frozen cache unchanged')
        cache_indexes = {t:i for i,t in enumerate(cache['t'])}
        counts = Counter(); seen = set()
        for i,t in enumerate(arrays['timestamp']):
            counts['raw'] += 1; q7_raw += 1
            check(t not in seen, 'Unique timestamp within rolling offset'); seen.add(t)
            local = datetime.fromtimestamp(t,IST)
            if local.date().isoformat() != req['day']:
                counts['otherDate'] += 1; q7_excluded['otherDate'] += 1; continue
            counts['sameDay'] += 1; q7_same_day += 1
            check(t in cache_indexes, 'Requested-day timestamp exists in cache')
            row_matches = True
            for fresh_key, cache_key in field_map.items():
                value = arrays[fresh_key][i]
                check(isinstance(value,(int,float)) and math.isfinite(value), 'Finite market number')
                match = value == cache[cache_key][cache_indexes[t]]
                row_matches &= match
                check(match, 'Exact cache field equality')
            if row_matches: counts['exactMatches'] += 1; q7_matches += 1
            else: mismatches.append([req['offset'],t])
            if t in grid_set:
                counts['regular'] += 1; q7_regular += 1
                if row_matches: q7_regular_matches += 1
                strike = arrays['strike'][i]
                check(strike>0,'Positive returned strike')
                by_strike[strike].add(t); pair_counts[(strike,t)] += 1
            else:
                counts['postCutoff'] += 1; q7_excluded['atOrAfter1530'] += 1
                check(local.hour == 15 and 30 <= local.minute <= 39, 'Known post-cutoff range')
        for key in arrays: check(len(arrays[key]) == len(arrays['timestamp']), 'Equal rolling array lengths')
        q7_rows.append({'offset':req['offset'],'httpStatus':outcome['httpStatus'],**dict(counts)})
    else:
        arrays = data
        check(set(arrays) == {'timestamp','open','high','low','close','volume','open_interest'}, 'Intraday numeric schema')
        timestamps = arrays['timestamp']; times = set(timestamps)
        check(len(times) == len(timestamps), 'Unique intraday timestamps')
        check(timestamps == sorted(timestamps), 'Monotone intraday timestamps')
        check(all(b-a == 60 for a,b in zip(timestamps,timestamps[1:])), 'One-minute interior spacing')
        for key,values in arrays.items():
            check(len(values) == len(timestamps), 'Equal intraday array lengths')
            check(all(isinstance(v,(int,float)) and math.isfinite(v) for v in values), 'Finite intraday numeric arrays')
        missing = [datetime.fromtimestamp(t,IST).strftime('%H:%M') for t in grid if t not in times]
        check(missing == ['09:15'], 'Only declared-grid missing label')
        check(times <= grid_set, 'No out-of-grid or other-day intraday rows')
        invalid_ohlc = sum(not(0 < arrays['low'][i] <= min(arrays['open'][i],arrays['close'][i]) <= max(arrays['open'][i],arrays['close'][i]) <= arrays['high'][i]) for i in range(len(timestamps)))
        q8_rows.append({'symbol':req['symbol'],'day':req['day'],'logicalKey':req['logicalKey'],
                       'securityId':req['body']['securityId'],'sent':1,'httpResponses':1,'httpStatus':200,
                       'rawBars':len(timestamps),'uniqueRegularBars':len(times),'declaredGridLabels':375,
                       'firstIST':datetime.fromtimestamp(min(times),IST).isoformat(),
                       'lastIST':datetime.fromtimestamp(max(times),IST).isoformat(),
                       'missingGridLabels':missing,'interiorMissingLabels':0,'duplicateTimestamps':0,
                       'requestFrom':req['body']['fromDate'],'requestTo':req['body']['toDate'],
                       'invalidOhlcRows':invalid_ohlc,
                       'zeroVolumeBars':sum(v==0 for v in arrays['volume'])})

check(q7_matches == q7_same_day == 2694,'All requested-day Q7 rows exact match')
check(q7_regular_matches == q7_regular == 2624,'All regular Q7 rows exact match')
check(q7_raw == 5386 and q7_excluded == {'otherDate':2692,'atOrAfter1530':70},'Q7 exclusions reconcile')
check(all(v==1 for v in pair_counts.values()),'No duplicate strike-minute pairs')
start = int(datetime.fromisoformat('2026-10-06T09:15:00+05:30').timestamp())
grid = list(range(start,start+375*60,60)); table = []
for strike,present in sorted(by_strike.items()):
    row = {'strike':strike,'minutes':len(present),'grid':375}
    for n in [9,18]:
        full = sum(all(t+k*60 in present for k in range(n+1)) for t in grid[:-n])
        entry = sum(t in present for t in grid[:-n])
        row.update({f'full{n}':full,f'allStarts{n}':375-n,f'entryStarts{n}':entry})
    table.append(row)
previous = json.loads((HERE.parents[1]/'round3-analysis/result.json').read_text())
for row,old in zip(table,previous['q7']['coverageTable']):
    check((row['strike'],row['minutes']) == (old['strike'],old['minutesPresent']),'Fresh fixed-strike coverage matches prior cache')
    for n in [9,18]: check((row[f'full{n}'],row[f'allStarts{n}'],row[f'entryStarts{n}']) == (old[f'full{n}'],old[f'allGridStarts{n}'],old[f'entryPresentStarts{n}']),'Fresh hold counts match cached diagnostic')
check(len(table)==8 and len(q8_rows)==5,'All eight observed strikes and five active cases')
protected_drift = [x['file'] for x in run['hashPreservation'] if not x['unchanged']]
verification = {
    'status':'PASS','checksPassed':checks,'verifiedAt':datetime.now(timezone.utc).isoformat(),
    'providerRequestsByVerifier':0,'providerRun':{'sent':12,'returned':12,'http200':12,'retries':0,
        'startedAt':run['startedAt'],'finishedAt':run['finishedAt'],'minimumGapMs':minimum_gap_ms},
    'q7':{'offsets':q7_rows,'rawRows':q7_raw,'requestedDayRows':q7_same_day,'regularRows':q7_regular,
           'excludedRows':dict(q7_excluded),'exactCacheRows':q7_matches,'exactRegularCacheRows':q7_regular_matches,
           'comparedFields':list(field_map),'mismatches':mismatches,'duplicateStrikeMinuteKeys':0,
           'strikeCoverage':table,'pooledHolds':previous['q7']['pooledHolds']},
    'q8':{'cases':q8_rows,'rawBars':sum(x['rawBars'] for x in q8_rows),'uniqueRegularBars':sum(x['uniqueRegularBars'] for x in q8_rows)},
    'q9Unchanged':previous['q9'],
    'sourceHashes':source_hashes,'protectedFilesChangedConcurrently':protected_drift,
    'limits':['The Q8 common absent 09:15 label is relative to the declared grid; endpoint boundary and bar-label semantics are not established.',
              'No extra boundary-probe requests, P&L calculations or trades were made.',
              'Q7 only joins within the fixed request symbol/side/monthly-nearest series; no per-bar exact expiry or option Security ID.',
              'Q8 uses exact approved IDs with verified current master mappings, not historical decision-time contract certification.',
              'Historical candles lack executable bid/ask depth.',
              'server.js and backfill status changed concurrently; full repository immutability is not claimed. The research task wrote neither.']}
for p,h in source_hashes.items(): check(sha(ROOT/p)==h,'Evidence unchanged during independent verification')
verification['checksPassed']=checks
(HERE/'independent-verification.json').write_text(json.dumps(verification,indent=2)+'\n',encoding='utf-8')
for name, rows in [('q7-fresh-coverage.csv',table),('q8-counts.csv',q8_rows)]:
    with (HERE/name).open('w',newline='',encoding='utf-8') as stream:
        writer=csv.DictWriter(stream,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
lines=['# 16:00 authorized read-only follow-up', '',
       'Executed 9 November 2026, 16:05:01–16:05:29 IST. Twelve requests sent and twelve HTTP 200 responses; no retries. Q13 is the same five active-contract Q8 requests, not five extra calls. The other seven calls complete the separately authorized Q7 offset fetch.', '',
       '## Q13 / Q8 counts', '', '| Sample day | Contract (23 November expiry) | Sent / returned | Unique regular bars |', '|---|---|---:|---:|']
for x in q8_rows: lines.append(f"| {x['day']} | {x['logicalKey']} | 1 / 1 | {x['uniqueRegularBars']} |")
lines += ['', 'Total: 1,870 bars. Each response has consecutive labels 09:16–15:29 IST, no duplicates or interior timestamp gaps. Each request used 09:15:00 to 15:30:00. Relative to the declared 375-label grid, 09:15 is absent. This is not proof of lost market data: request inclusivity and bar-start/end semantics remain unverified. No extra probe was sent.', '',
          '## Fresh Q7 check', '', '5,386 raw rows = 2,694 on 6 October + 2,692 on 7 October excluded by date. The 6 October rows comprise 2,624 regular-grid rows and 70 labels at 15:30–15:39. All 2,694 same-day rows match the held cache on timestamp and nine market fields exactly. No duplicate strike-minute keys.', '',
          '| Strike | Minutes / 375 | Full 9m / 366 starts | Full 18m / 357 starts |', '|---:|---:|---:|---:|']
for x in table: lines.append(f"| {x['strike']} | {x['minutes']} | {x['full9']} | {x['full18']} |")
lines += ['', 'A 9-minute elapsed hold requires ten consecutive timestamp labels; 18 minutes requires nineteen, including both endpoints. Pooled all-grid coverage is 2,552/2,928 = 87.1585% and 2,484/2,856 = 86.9748%. Conditioning on entry already present changes denominators to 2,561 and 2,498, giving 99.6486% and 99.4396%. These reproduce the held-cache diagnostic; no blanket G2, exact-expiry or executable-fill certification follows.', '',
          '## Q9 remains unchanged', '', '10,629 raw signals, 217 unique symbols, 7,894 decisions before 14:00 IST and 2,735 at/after. Raw option-contract count is undefined because the signals do not contain strike/expiry/option ID. The separate 2,150 inferred tuples remain diagnostic candidates.', '',
          '## Provenance and scope', '', 'Frozen request payloads were unchanged. The updated current master still mapped all five requested IDs to the approved tuple and lot. This does not certify historical as-of identity. All 844 cache files within the previously protected four-stock scope and the gateway/auth/rate/budget sources remained unchanged during execution. server.js and backfill status changed concurrently; this task wrote neither, and full repository immutability is not claimed.', '',
          'No orders, bot/settings changes, credential refresh/mint, extra provider calls, guard changes or P&L calculations. Normal shared API-counter/ledger recording was retained. Reproduce this offline verification with verify-independent.py.', '']
(HERE/'INDEPENDENT-REPORT.md').write_text('\n'.join(lines),encoding='utf-8')
print(json.dumps({'status':'PASS','checksPassed':checks,'q7Raw':q7_raw,'q7ExactMatches':q7_matches,
                  'q8Total':verification['q8']['uniqueRegularBars'],'missingQ8Labels':['09:15'],
                  'concurrentSourceDrift':protected_drift,'verifierProviderRequests':0},indent=2))
