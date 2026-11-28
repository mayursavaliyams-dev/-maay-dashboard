"""Bounded offline coverage of frozen held-cache symbol-days; no bot imports/network.

Presence joins use symbol/CE/monthly-nearest scope, returned strike, exact timestamp.
No price-continuity matching, prices/returns for selection, filling, or interpolation.
"""
from pathlib import Path
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta
import csv, gzip, hashlib, json, math

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
IST = timezone(timedelta(hours=5, minutes=30))
MANIFEST = HERE / 'selection-manifest.json'
EXPECTED_MANIFEST_HASH = '54696d00e02e40b0e4b1fd23e35f2a2bf5b36eeaf4000b06bd3ec89f0aaedf6f'
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
assert sha(MANIFEST) == EXPECTED_MANIFEST_HASH
manifest = json.loads(MANIFEST.read_text(encoding='utf-8'))
fields = ('o', 'h', 'l', 'c', 'v', 'oi', 'iv', 'spot')
all_rows, all_sources, all_duplicates, cases = [], [], [], []

def aggregate(rows):
    ans = {'distinctObservedStrikeCases': len(rows),
           'presentLabels': sum(r['minutesPresent'] for r in rows),
           'possibleLabels': len(rows) * 375}
    ans['labelCoveragePct'] = 100 * ans['presentLabels'] / ans['possibleLabels'] if rows else None
    for h in (9, 18):
        n = sum(r[f'full{h}'] for r in rows)
        d = sum(r[f'allGridStarts{h}'] for r in rows)
        e = sum(r[f'entryPresentStarts{h}'] for r in rows)
        ans[str(h)] = {'full': n, 'allGridStarts': d, 'allGridCoveragePct': 100*n/d if d else None,
                       'entryPresentStarts': e, 'conditionalCoveragePct': 100*n/e if e else None}
    return ans

for selected in manifest['selected']:
    symbol, day = selected['symbol'], selected['date']
    start = int(datetime.fromisoformat(day + 'T09:15:00+05:30').timestamp())
    grid = list(range(start, start + 375 * 60, 60))
    grid_set = set(grid)
    pairs = defaultdict(list)
    outside = Counter()
    by_strike = defaultdict(set)
    sources = []
    identity = set()
    invalid_rows = 0
    for offset, rel in selected['files'].items():
        path = ROOT / rel
        source = {'symbol': symbol, 'date': day, 'offset': int(offset), 'path': rel,
                  'expectedSha256': selected['sourceHashesBeforeParsing'][rel], 'missing': not path.is_file()}
        if not path.is_file():
            source['validScope'] = False
            source['error'] = 'MISSING_FILE'
            sources.append(source)
            continue
        source['sha256'] = sha(path)
        assert source['sha256'] == source['expectedSha256'], 'Source changed after freeze: ' + rel
        try:
            x = json.loads(gzip.decompress(path.read_bytes()))
        except Exception as exc:
            source.update(validScope=False, error=type(exc).__name__)
            sources.append(source)
            continue
        req = x.get('request', {})
        source.update(status=x.get('status'), fetchedAt=x.get('fetchedAt'), source=x.get('source'),
                      expiryIdentity=x.get('expiryIdentity'), request=req,
                      cacheReportedDroppedOutsideWindow=x.get('droppedOutsideWindow'))
        valid = (req.get('symbol') == symbol and req.get('type') == 'CE'
                 and req.get('from') == req.get('to') == day and req.get('offset') == int(offset)
                 and req.get('kind') == 'rolling-option' and req.get('interval') == 1
                 and x.get('interval') == 1 and x.get('timestampUnit') == 'seconds'
                 and x.get('expiryIdentity') == 'ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY')
        source['validScope'] = valid
        if not valid:
            source['error'] = 'INVALID_REQUEST_OR_SCOPE'
            sources.append(source)
            continue
        identity.add(req.get('securityId'))
        ts, strikes = x.get('t', []), x.get('strike', [])
        source['rows'] = len(ts)
        if len(ts) != len(strikes):
            source.update(validScope=False, error='TIMESTAMP_STRIKE_LENGTH_MISMATCH')
            sources.append(source)
            continue
        source['arrayLengthIssues'] = {k: len(x[k]) for k in fields if k in x and len(x[k]) != len(ts)}
        source['regularRows'] = 0
        source['invalidRows'] = 0
        source_outside = Counter()
        for i, (t, strike) in enumerate(zip(ts, strikes)):
            if not (isinstance(t, int) and not isinstance(t, bool)
                    and isinstance(strike, (int, float)) and not isinstance(strike, bool)
                    and math.isfinite(strike) and strike > 0):
                source['invalidRows'] += 1
                invalid_rows += 1
                continue
            if t not in grid_set:
                local = datetime.fromtimestamp(t, IST)
                label = ('otherDate' if local.date().isoformat() != day else
                         'atOrAfter1530' if local.hour * 60 + local.minute >= 930 else
                         'before0915' if local.hour * 60 + local.minute < 555 else 'otherOffGrid')
                source_outside[label] += 1
                outside[label] += 1
                continue
            source['regularRows'] += 1
            by_strike[strike].add(t)
            values = {k: x[k][i] if k in x and i < len(x[k]) else None for k in fields}
            pairs[(strike, t)].append({'offset': int(offset), 'row': i, 'values': values})
        source['excludedRows'] = dict(source_outside)
        sources.append(source)
    assert len(identity) <= 1, 'Security ID scope changed within selected case'
    rows = []
    for strike, present in sorted(by_strike.items()):
        row = {'symbol': symbol, 'date': day, 'strike': strike, 'minutesPresent': len(present),
               'gridMinutes': 375, 'coveragePct': 100 * len(present) / 375,
               'firstIST': datetime.fromtimestamp(min(present), IST).isoformat(),
               'lastIST': datetime.fromtimestamp(max(present), IST).isoformat()}
        for h in (9, 18):
            starts = grid[:-h]
            entries = sum(t in present for t in starts)
            full = sum(all(t + j*60 in present for j in range(h + 1)) for t in starts)
            row.update({f'full{h}': full, f'allGridStarts{h}': len(starts),
                        f'allGridCoveragePct{h}': 100 * full / len(starts),
                        f'entryPresentStarts{h}': entries,
                        f'conditionalCoveragePct{h}': 100 * full / entries if entries else None})
        rows.append(row)
    duplicates = []
    for (strike, t), observations in sorted(pairs.items()):
        if len(observations) <= 1:
            continue
        differing = [k for k in fields if len({json.dumps(o['values'][k], sort_keys=True) for o in observations}) > 1]
        duplicates.append({'symbol': symbol, 'date': day, 'strike': strike, 'timestamp': t,
                           'timestampIST': datetime.fromtimestamp(t, IST).isoformat(),
                           'extraRows': len(observations) - 1, 'conflictingFields': differing,
                           'observations': observations})
    case = {'symbol': symbol, 'date': day, 'securityIds': sorted(identity),
            'type': 'CE', 'expiryIdentity': 'ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY',
            'regularGrid': {'startInclusiveIST': day + 'T09:15:00+05:30', 'endExclusiveIST': day + 'T15:30:00+05:30', 'labels': 375},
            'missingFiles': [s['path'] for s in sources if s['missing']],
            'invalidFiles': [s['path'] for s in sources if not s['validScope']],
            'statusCounts': dict(Counter(s.get('status', 'MISSING_OR_INVALID') for s in sources)),
            'invalidRows': invalid_rows, 'excludedRows': dict(outside),
            'regularRows': sum(s.get('regularRows', 0) for s in sources),
            'duplicateKeys': len(duplicates), 'duplicateExtraRows': sum(x['extraRows'] for x in duplicates),
            'conflictingKeys': sum(bool(x['conflictingFields']) for x in duplicates),
            'sources': sources, 'strikeTable': rows, 'aggregate': aggregate(rows)}
    cases.append(case)
    all_rows.extend(rows)
    all_sources.extend(sources)
    all_duplicates.extend(duplicates)
    print(json.dumps({'symbol': symbol, 'date': day, 'aggregate': case['aggregate'],
                      'duplicateKeys': case['duplicateKeys'], 'conflictingKeys': case['conflictingKeys']}))

unchanged = {s['path']: sha(ROOT / s['path']) == s['sha256'] for s in all_sources if 'sha256' in s}
assert all(unchanged.values()) and sha(MANIFEST) == EXPECTED_MANIFEST_HASH
result = {
    'analysisCompletedAtUTC': datetime.now(timezone.utc).isoformat(),
    'cohortFrozenAtUTC': manifest['frozenAtUTC'], 'manifestSha256': EXPECTED_MANIFEST_HASH,
    'environment': 'DP545', 'cacheSymbolDirectories': manifest['symbolDirectories'],
    'cacheSymbolsWithCompleteDateAfterOct6': manifest['symbolsWithAnyEligibleFileDateAfterOct6'],
    'distinctSymbols': len(cases), 'distinctDates': len({c['date'] for c in cases}),
    'cases': cases, 'pooled': aggregate(all_rows),
    'missingFiles': [s['path'] for s in all_sources if s['missing']],
    'duplicateKeys': len(all_duplicates),
    'duplicateExtraRows': sum(x['extraRows'] for x in all_duplicates),
    'conflictingKeys': sum(bool(x['conflictingFields']) for x in all_duplicates),
    'sourceHashesUnchanged': unchanged,
    'limitations': [
        'Small nonrandom filename-selected convenience sample; not representative of the full cache, stock universe, strategy entries or live trading.',
        'Earlier four-symbol inventory was stale; this frozen cohort uses the declared rule on the current 148-directory inventory. None of these four symbols is earlier Q7 HDFCBANK. Five symbol-days when discussed alongside Q7 still do not constitute independent or random evidence.',
        'Strikes enter the denominator if observed at least once on the regular grid. Never-observed strikes cannot be enumerated and are not assigned fabricated zero coverage.',
        'Pooled all-grid estimate weights every observed-strike/start equally, not every stock-day equally. Conditional rate pools entry-present starts; it removes starts with missing entry observations.',
        '9/18 elapsed-minute holds require all 10/19 labels including entry and terminal, leaving 366/357 regular-grid starts per observed strike. Presence does not prove valid fills, liquidity or executable prices.',
        'Matching uses returned strike and exact timestamp only within fixed symbol/CE/monthly-nearest scope. No price continuity, filling, interpolation, offset stitching as identity, return-based selection or contract-expiry inference.',
        'Cache identity is ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY. No blanket G2, exact-expiry validation, executable replay or option P&L claim follows.',
        'No provider/network/auth calls, live bot modules, bot/config/source edits, orders, restart or schedule changes; only isolated offline output artifacts.'
    ]}
(HERE / 'result.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
(HERE / 'duplicates.json').write_text(json.dumps(all_duplicates, indent=2), encoding='utf-8')
with (HERE / 'strike-coverage.csv').open('w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=list(all_rows[0]) if all_rows else ['symbol', 'date', 'strike'])
    w.writeheader(); w.writerows(all_rows)
source_fields = ['symbol', 'date', 'offset', 'path', 'status', 'fetchedAt', 'source', 'expiryIdentity', 'rows', 'regularRows', 'missing', 'validScope', 'sha256']
with (HERE / 'source-files.csv').open('w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=source_fields, extrasaction='ignore')
    w.writeheader(); w.writerows(all_sources)

def fmt(x):
    return 'NA' if x is None else f'{x:.4f}%'
def ratio(a, h, conditional=False):
    x = a[str(h)]
    den = 'entryPresentStarts' if conditional else 'allGridStarts'
    pct = 'conditionalCoveragePct' if conditional else 'allGridCoveragePct'
    return f"{x['full']}/{x[den]} ({fmt(x[pct])})"
lines = ['# Round 4 Q14: bounded offline held-cache coverage', '',
         'Scope: four symbol-days frozen by filenames before parsing cache contents. No provider calls or returns computation.', '',
         f"Frozen {manifest['frozenAtUTC']}; manifest SHA-256 {EXPECTED_MANIFEST_HASH}.",
         'Current inventory: 148 symbol directories; 146 have at least one complete seven-offset single-day CE filename set after 2026-10-06. This replaces the stale four-symbol inventory assumption.', '',
         '## Per-case and pooled held-strike coverage', '',
         '| Case | Observed strikes | Labels present/possible | Full 9m / all-grid starts | Full 9m / entry-present starts | Full 18m / all-grid starts | Full 18m / entry-present starts |',
         '|---|---:|---:|---:|---:|---:|---:|']
for name, a in [(c['symbol'] + ' ' + c['date'], c['aggregate']) for c in cases] + [('Pooled', result['pooled'])]:
    lines.append(f"| {name} | {a['distinctObservedStrikeCases']} | {a['presentLabels']}/{a['possibleLabels']} ({fmt(a['labelCoveragePct'])}) | {ratio(a,9)} | {ratio(a,9,True)} | {ratio(a,18)} | {ratio(a,18,True)} |")
lines += ['', '## Every returned strike: regular-grid presence', '', '| Symbol | Date | Returned strike | Present/375 | Percent |', '|---|---|---:|---:|---:|']
for r in all_rows:
    lines.append(f"| {r['symbol']} | {r['date']} | {r['strike']} | {r['minutesPresent']}/375 | {fmt(r['coveragePct'])} |")
lines += ['', '## Provenance and anomalies', '', f"Selected files: {len(all_sources)}; missing: {len(result['missingFiles'])}; invalid scope: {sum(not s['validScope'] for s in all_sources)}; duplicate keys: {result['duplicateKeys']}; extra duplicate rows: {result['duplicateExtraRows']}; conflicting keys: {result['conflictingKeys']}.", '', '| Case | Statuses | Excluded rows | Source fetchedAt range (UTC) |', '|---|---|---|---|']
for c in cases:
    ats = sorted(s['fetchedAt'] for s in c['sources'] if s.get('fetchedAt'))
    lines.append(f"| {c['symbol']} {c['date']} | {json.dumps(c['statusCounts'])} | {json.dumps(c['excludedRows'])} | {ats[0] if ats else 'NA'} to {ats[-1] if ats else 'NA'} |")
lines += ['', 'Exact per-file fetchedAt, hashes and counts: source-files.csv and result.json. All 28 source hashes match the pre-parsing manifest after analysis. The cache field droppedOutsideWindow belongs to the original collector and is separately preserved, not added to this analysis\'s off-grid exclusions.', '', '## Interpretation and restrictions', '']
lines += ['- ' + x for x in result['limitations']]
lines += ['', '## Reproduce', '', 'From this folder run: python analyze.py, then node verify.js. freeze_selection.py is the original pre-parsing selection step and intentionally refuses to overwrite the existing manifest.', '']
(HERE / 'REPORT.md').write_text('\n'.join(lines), encoding='utf-8')
print(json.dumps({'pooled': result['pooled'], 'missingFiles': len(result['missingFiles']), 'duplicates': result['duplicateKeys'], 'conflicts': result['conflictingKeys']}))
