"""Fast source-level raw move queue, independently of the option extraction.

Not adjusted returns or a backtest. Provider previous close can also be raw.
"""
import argparse
import csv
import gzip
import json
import math
from pathlib import Path


def positive(text):
    try:
        value = float(text)
        return value if math.isfinite(value) and value > 0 else None
    except (TypeError, ValueError):
        return None


def audit(source, out, actions_path=None):
    previous = {}
    moves, errors, sessions = [], [], []
    breadth = {}
    count = 0
    for path in sorted(source.glob('eq-*.csv.gz')):
        compact = path.name[3:11]
        date = f'{compact[:4]}-{compact[4:6]}-{compact[6:8]}'
        if not '2021-10-19' <= date <= '2026-10-19':
            continue
        sessions.append(date)
        current = {}
        day_counts = dict(observedStocks=0, comparableStocks=0, upAtLeast5=0, downAtLeast5=0)
        with gzip.open(path, 'rt', encoding='utf-8-sig', newline='') as stream:
            for row in csv.DictReader(stream):
                symbol = row.get('sym')
                close = positive(row.get('close'))
                if row.get('date') != date or not symbol or close is None or symbol in current:
                    errors.append(dict(file=path.name, symbol=symbol, reason='ROW_DATE_IDENTITY_PRICE_OR_DUPLICATE'))
                    continue
                current[symbol] = close
                if date < '2021-10-20':
                    continue
                count += 1
                day_counts['observedStocks'] += 1
                prior = previous.get(symbol)
                if prior is None:
                    continue
                day_counts['comparableStocks'] += 1
                change = (close/prior-1)*100
                if abs(change) < 5:
                    continue
                day_counts['upAtLeast5' if change > 0 else 'downAtLeast5'] += 1
                provider = positive(row.get('prevClose'))
                moves.append(dict(symbol=symbol, date=date, rawCloseReturnPct=change,
                                  previousObservedSession=sessions[-2] if len(sessions) > 1 else None,
                                  previousClose=prior, close=close, providerPreviousClose=provider,
                                  previousCloseMismatch=abs(provider/prior-1) > .001 if provider else None,
                                  corporateActionStatus='UNREVIEWED', newsStatus='UNKNOWN',
                                  status='RAW_MOVE_CANDIDATE_NOT_ADJUSTED', source=str(path)))
        previous = current
        if date >= '2021-10-20':
            breadth[date] = day_counts
    for row in moves:
        cohort = breadth[row['date']]
        row['sameDayBreadth'] = dict(cohort, basis='RAW_OBSERVED_FO_STOCKS_NOT_INDEX_RETURN',
                                   inference='Concurrent stock moves are context; do not establish a common cause')
    moves.sort(key=lambda row: (-abs(row['rawCloseReturnPct']), row['symbol'], row['date']))
    out.mkdir(parents=True, exist_ok=True)
    with (out/'price-investigation-queue.jsonl').open('w', encoding='utf-8') as stream:
        for row in moves:
            stream.write(json.dumps(row, allow_nan=False)+'\n')
    summary = dict(scope='2021-10-20..2026-10-19', observedSessions=len(sessions),
                   stockRows=count, rawMoveCandidates=len(moves),
                   symbolsWithCandidates=len({r['symbol'] for r in moves}), errors=errors,
                   calendar='OBSERVED_NOT_VERIFIED', completeBacktest=False,
                   limitation='Raw prices include corporate actions; not causal or predictive results.')
    (out/'price-audit.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')
    (out/'daily-raw-breadth.json').write_text(json.dumps(breadth, indent=2), encoding='utf-8')
    if actions_path:
        actions = [json.loads(line) for line in actions_path.read_text(encoding='utf-8-sig').splitlines() if line.strip()]
        checks = []
        for action in actions:
            row = next((r for r in moves if (r['symbol'], r['date']) ==
                        (action['symbol'], action['effectiveDate'])), None)
            factor = positive(action.get('priceNormalizationFactor'))
            if row and factor and action.get('sourceUrl'):
                checks.append(dict(symbol=row['symbol'], date=row['date'],
                                   rawPct=row['rawCloseReturnPct'],
                                   splitNormalizedPct=(row['close']*factor/row['previousClose']-1)*100,
                                   sourceUrl=action['sourceUrl'],
                                   status='SINGLE_DAY_OFFICIAL_FACTOR_ONLY_NOT_TOTAL_RETURN',
                                   limitation='Reviewed factor only; other simultaneous actions may remain unreviewed'))
        (out/'corporate-action-price-checks.json').write_text(json.dumps(checks, indent=2), encoding='utf-8')
    print(json.dumps(summary))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--corporate-actions', type=Path)
    args = parser.parse_args()
    audit(args.source, args.out, args.corporate_actions)
