"""Descriptive matched-pair comparison; no independence or predictive claim."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path


def compare(study):
    events = {r['event']['id']: r for r in study['events']}
    if len(events) != len(study['events']):
        raise ValueError('Duplicate event IDs make pairing ambiguous')
    controls = {}
    for row in study['controls']:
        key = row['event'].get('matchedEventId')
        if key not in events or key in controls:
            raise ValueError('Unknown or duplicate matched event')
        if row['event']['symbol'] != events[key]['event']['symbol']:
            raise ValueError('Matched control has different symbol')
        controls[key] = row
    results = {}
    for lag in ('2', '3', '5'):
        counts, excluded = Counter(), Counter()
        anchors = Counter()
        for key, event in events.items():
            control = controls.get(key)
            if control is None:
                excluded['NO_CONTROL'] += 1
                continue
            left, right = event.get('lags', {}).get(lag, {}), control.get('lags', {}).get(lag, {})
            if not left.get('primaryComparable', True) or not right.get('primaryComparable', True):
                excluded['SPECIAL_SESSION'] += 1
                continue
            if left.get('status') not in ('SPIKE', 'NO_SPIKE') or right.get('status') not in ('SPIKE', 'NO_SPIKE'):
                excluded['MISSING'] += 1
                continue
            counts[left['status'] + '__' + right['status']] += 1
            anchors[(control['event']['symbol'], control.get('reactionSession'))] += 1
        n = sum(counts.values())
        event_only = counts['SPIKE__NO_SPIKE']
        control_only = counts['NO_SPIKE__SPIKE']
        results[lag] = dict(pairedEvaluable=n, excluded=dict(excluded), table=dict(counts),
            eventOnlySpike=event_only, controlOnlySpike=control_only,
            pairedSpikeRateDifferencePp=100*(event_only-control_only)/n if n else None,
            repeatedControlUses=sum(v-1 for v in anchors.values()),
            repeatedControlDates=sum(v>1 for v in anchors.values()))
        assert n+sum(excluded.values()) == len(events)
    return dict(events=len(events), lags=results,
        interpretation='DESCRIPTIVE_PAIRED_COMPARISON; CORRELATED_STOCK_DATES_AND_MULTIPLE_CONTRACTS; NO_P_VALUE_OR_ACCURACY',
        controlLimit='Incomplete event ledger cannot prove controls had no events')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--input', required=True, type=Path)
    p.add_argument('--out', required=True, type=Path)
    a = p.parse_args()
    raw = a.input.read_bytes()
    result = compare(json.loads(raw))
    result['inputSha256'] = hashlib.sha256(raw).hexdigest()
    result['inputPath'] = str(a.input)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(result))
