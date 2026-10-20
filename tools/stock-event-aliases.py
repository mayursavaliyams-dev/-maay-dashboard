"""Date-bounded news query hints from official rename files, never contract stitching."""
import csv
import datetime as dt
import json
from pathlib import Path
import argparse
import sqlite3


def rows(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return [{k: v.strip() for k, v in row.items()} for row in csv.DictReader(stream)]


def iso(value):
    return dt.datetime.strptime(value, '%d-%b-%Y').date().isoformat()


def prior(value):
    return (dt.date.fromisoformat(value)-dt.timedelta(days=1)).isoformat()


def build(folder):
    symbol_rows = rows(folder/'nse-symbolchange.csv')
    name_rows = rows(folder/'nse-namechange.csv')
    db = sqlite3.connect((folder/'event-data.sqlite').resolve().as_uri()+'?mode=ro', uri=True)
    symbols = [row[0] for row in db.execute('SELECT DISTINCT symbol FROM options')]
    db.close()
    plan, excluded = [], []
    for symbol in symbols:
        component = {symbol}
        while True:
            new = {r[k] for r in symbol_rows for k in ('OLD SYMBOL', 'NEW SYMBOL')
                   if r['OLD SYMBOL'] in component or r['NEW SYMBOL'] in component}
            if new <= component:
                break
            component |= new
        incoming = [r for r in symbol_rows if r['NEW SYMBOL'] == symbol]
        outgoing = [r for r in symbol_rows if r['OLD SYMBOL'] == symbol]
        if len(incoming) > 1 or len(outgoing) > 1:
            excluded.append(dict(symbol=symbol, reason='AMBIGUOUS_OR_REUSED_SYMBOL'))
            continue
        start = max('2021-10-20', iso(incoming[0]['EFFECTIVE DATE']) if incoming else '2021-10-20')
        end = min('2026-10-19', prior(iso(outgoing[0]['EFFECTIVE DATE'])) if outgoing else '2026-10-19')
        changes = sorted([r for r in name_rows if r['SYMBOL'] in component],
                         key=lambda r: iso(r['EFFECTIVE DATE']))
        if not changes:
            excluded.append(dict(symbol=symbol, reason='NO_OFFICIAL_NAME_HISTORY_IN_THIS_FILE'))
            continue
        if len({r['EFFECTIVE DATE'] for r in changes}) != len(changes):
            excluded.append(dict(symbol=symbol, reason='AMBIGUOUS_NAME_DATE'))
            continue
        periods = [('1900-01-01', prior(iso(changes[0]['EFFECTIVE DATE'])),
                    changes[0]['OLD NAME OF THE COMPANY'], changes[0]['EFFECTIVE DATE'])]
        for i, row in enumerate(changes):
            periods.append((iso(row['EFFECTIVE DATE']),
                            prior(iso(changes[i+1]['EFFECTIVE DATE'])) if i+1 < len(changes) else '2099-12-31',
                            row['NEW NAME OF THE COMPANY'], row['EFFECTIVE DATE']))
        for left, right, name, effective in periods:
            left, right = max(start, left), min(end, right)
            if left <= right:
                plan.append(dict(symbol=symbol, queryName=name, validFrom=left, validTo=right,
                                 sourceFile='nse-namechange.csv+nse-symbolchange.csv',
                                 effectiveDate=iso(effective),
                                 use='NEWS_QUERY_HINT_ONLY', attributionVerified=False,
                                 contractStitching=False))
    (folder/'historical-news-query-plan.json').write_text(json.dumps(plan, indent=2), encoding='utf-8')
    (folder/'historical-news-query-plan-gaps.json').write_text(json.dumps(excluded, indent=2), encoding='utf-8')
    print(json.dumps(dict(queryHints=len(plan), symbols=len({r['symbol'] for r in plan}), gaps=len(excluded))))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--folder', type=Path, required=True)
    build(parser.parse_args().folder)
