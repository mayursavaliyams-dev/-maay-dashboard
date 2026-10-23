"""Raw equal-count F&O stock breadth; not an index return or causal attribution."""
import argparse
import csv
import json
from pathlib import Path
import sqlite3


def build(database, calendar_path, context_path, out):
    calendar = json.loads(calendar_path.read_text(encoding='utf-8-sig'))
    sessions = calendar['session_dates']
    contexts = {r['date']: r for r in (json.loads(s) for s in context_path.read_text(encoding='utf-8-sig').splitlines() if s.strip())}
    db = sqlite3.connect(database.resolve().as_uri()+'?mode=ro', uri=True)
    bars = {(date, symbol): (close, source) for date, symbol, close, source in db.execute('SELECT date,symbol,close,source_id FROM stocks')}
    db.close()
    by_date = {}
    for (date, symbol), bar in bars.items():
        by_date.setdefault(date, {})[symbol] = bar
    breadth, context_rows = {}, []
    for i, date in enumerate(sessions):
        if not '2021-10-20' <= date <= '2026-10-19':
            continue
        current = by_date.get(date, {})
        previous = by_date.get(sessions[i-1], {}) if i else {}
        counts = dict(observedStocks=len(current), comparableStocks=0, missingPreviousClose=0,
                      upAtLeast5=0, downAtLeast5=0)
        for symbol, (close, source) in current.items():
            prior = previous.get(symbol)
            if not prior or not prior[0] or prior[0] <= 0 or not close or close <= 0:
                counts['missingPreviousClose'] += 1
                continue
            change = 100*(close/prior[0]-1)
            counts['comparableStocks'] += 1
            counts['upAtLeast5'] += change >= 5-1e-9
            counts['downAtLeast5'] += change <= -5+1e-9
            if date in contexts:
                context_rows.append(dict(date=date, symbol=symbol, rawReturnPct=change,
                    source_id=source, previousSourceId=prior[1], contextTitle=contexts[date]['title'],
                    contextSource=contexts[date]['sourceUrl'], causalClaim=False,
                    interpretation='RAW_UNADJUSTED; CONTEMPORANEOUS_CONTEXT_NOT_COMPANY_CAUSE'))
        breadth[date] = counts
    out.mkdir(parents=True, exist_ok=True)
    result = dict(scope='HISTORICAL_FO_CASH_UNIVERSE; RAW_UNADJUSTED_EQUAL_COUNTS',
                  notIndexReturn=True, causalClaim=False, dates=breadth,
                  comparableStockDays=sum(x['comparableStocks'] for x in breadth.values()),
                  rawLargeMoveDays=sum(x['upAtLeast5']+x['downAtLeast5'] for x in breadth.values()))
    (out/'breadth.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    with (out/'macro-context-stock-days.csv').open('w', newline='', encoding='utf-8-sig') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(context_rows[0]) if context_rows else ['date','symbol'])
        writer.writeheader(); writer.writerows(context_rows)
    print(json.dumps({k:v for k,v in result.items() if k != 'dates'}))


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    for key in ('db','calendar','contexts','out'):
        p.add_argument('--'+key, type=Path, required=True)
    a = p.parse_args()
    build(a.db,a.calendar,a.contexts,a.out)
