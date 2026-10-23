"""Export every raw large-move day, preserving unknown news and adjustment status."""
import argparse
import csv
import hashlib
import json
from pathlib import Path


def export(study_path, cases_path, destination, breadth_path=None, contexts_path=None):
    study = json.loads(study_path.read_text(encoding='utf-8'))
    cases = json.loads(cases_path.read_text(encoding='utf-8'))
    breadth = json.loads(breadth_path.read_text(encoding='utf-8'))['dates'] if breadth_path else {}
    contexts = {r['date']: r for r in (json.loads(line) for line in contexts_path.read_text(encoding='utf-8-sig').splitlines() if line.strip())} if contexts_path else {}
    linked = {}
    for case in cases.get('cases', []):
        for reaction in case.get('reactionEvidence', []):
            if reaction.get('historicalEligibility') == 'DATED_OPTION_ROWS_PRESENT':
                linked.setdefault((reaction['symbol'], reaction['date']), []).append(case)
    rows = []
    for move in study['moveCensus']['rows']:
        context = linked.get((move['symbol'], move['date']), [])
        common = {key: move.get(key) for key in ('symbol', 'date', 'rawCloseReturnPct',
                  'previousClose', 'currentClose', 'previousCloseMismatch', 'corporateActionStatus', 'source_id')}
        market = breadth.get(move['date'], {})
        common.update(marketComparableStocks=market.get('comparableStocks'),
                      marketRawDownAtLeast5=market.get('downAtLeast5'),
                      marketRawUpAtLeast5=market.get('upAtLeast5'),
                      macroContext=contexts.get(move['date'], {}).get('title'),
                      macroContextSource=contexts.get(move['date'], {}).get('sourceUrl'),
                      macroInterpretation='COINCIDENT_CONTEXT_ONLY; RAW_COUNTS_NOT_INDEX_RETURN')
        common.update(caseIds=json.dumps([c['caseGroupId'] for c in context]),
                      newsStatus='REVIEWED_CONTEXT_ASSOCIATION_ONLY' if context else 'UNKNOWN_NOT_PROOF_OF_NO_NEWS',
                      sourceLinks=json.dumps(sorted({url for c in context for s in c.get('stages', []) for url in s.get('sources', [])})),
                      sourceTimeline=json.dumps([dict(caseId=c['caseGroupId'], date=s.get('date'),
                          status=s.get('status'), sources=s.get('sources', [])) for c in context for s in c.get('stages', [])]),
                      sourceTimingUse='RETROSPECTIVE_CONTEXT_INCLUDING_LATER_DEVELOPMENTS; NOT_SIGNAL_INPUT',
                      selection='OUTCOME_CONDITIONED_RAW_ABS_RETURN_GE_5; NOT_PREDICTIVE_VALIDATION')
        for lag in ('2', '3', '5'):
            signal = move.get('lags', {}).get(lag, {})
            spikes = [c for c in signal.get('contracts', []) if c.get('status') == 'SPIKE']
            rows.append(dict(common, lag=lag, signalDate=signal.get('date'),
                             signalStatus=signal.get('status', 'MISSING'),
                             primaryComparable=signal.get('primaryComparable', True),
                             spikeContractCount=len(spikes),
                             exactSpikeContracts=json.dumps([dict(expiry=c.get('expiry'), strike=c.get('strike'),
                                 oiChangePct=c.get('oiChangePct'), volumeRatio=c.get('volumeRatio')) for c in spikes])))
    destination.mkdir(parents=True, exist_ok=True)
    with (destination/'all-large-moves.csv').open('w', newline='', encoding='utf-8-sig') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]) if rows else ['symbol', 'date', 'lag'])
        writer.writeheader()
        writer.writerows(rows)
    assert len(rows) == 3 * study['moveCensus']['count']
    manifest = dict(stockDays=study['moveCensus']['count'], lagRows=len(rows),
                    distinctSymbols=len({r['symbol'] for r in rows}),
                    reviewedContextStockDays=len({(r['symbol'], r['date']) for r in rows if r['caseIds'] != '[]'}),
                    unmatchedMeaning='UNKNOWN; NO AUTOMATIC CAUSAL ATTRIBUTION',
                    sourceHashes={str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in (study_path, cases_path, breadth_path, contexts_path) if p})
    (destination/'large-moves-manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    print(json.dumps(manifest))


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--study', required=True, type=Path)
    p.add_argument('--cases', required=True, type=Path)
    p.add_argument('--out', required=True, type=Path)
    p.add_argument('--breadth', type=Path)
    p.add_argument('--contexts', type=Path)
    a = p.parse_args()
    export(a.study, a.cases, a.out, a.breadth, a.contexts)
