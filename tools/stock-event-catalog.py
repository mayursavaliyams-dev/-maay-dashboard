"""Split a large diagnostic study into readable per-symbol reports."""
import argparse
import collections
import importlib.util
import json
from pathlib import Path
import re
import sqlite3


def summarize(events):
    result = {}
    for lag in ('2', '3', '5'):
        counts = collections.Counter()
        for event in events:
            signal = event.get('lags', {}).get(lag, {})
            key = signal.get('status', 'MISSING') if signal.get('primaryComparable', True) else 'EXCLUDED_SPECIAL_SESSION'
            counts[key] += 1
        result[lag] = dict(counts, denominatorEvents=len(events))
    return result


def build(source, destination, audit, database):
    spec = importlib.util.spec_from_file_location('stock_report', Path(__file__).with_name('stock-event-report.py'))
    renderer = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(renderer)
    study = json.loads(source.read_text(encoding='utf-8-sig'))
    db = sqlite3.connect(database.resolve().as_uri()+'?mode=ro', uri=True)
    eligible = set(db.execute('SELECT symbol,date FROM stocks'))
    eligible.update(db.execute('SELECT DISTINCT symbol,date FROM options'))
    db.close()
    input_events = study.get('events', [])
    selected = [r for r in input_events if (r['event']['symbol'], r.get('reactionSession')) in eligible]
    selected_ids = {r['event'].get('id') for r in selected}
    excluded = [dict(symbol=r['event']['symbol'], eventId=r['event'].get('id'),
                     eventDate=r['event'].get('eventDate'), reactionSession=r.get('reactionSession'),
                     reason='NO_DATED_FO_MEMBERSHIP_EVIDENCE_OR_UNKNOWN_REACTION_SESSION')
                for r in input_events if (r['event']['symbol'], r.get('reactionSession')) not in eligible]
    grouped = collections.defaultdict(list)
    controls = collections.defaultdict(list)
    moves = collections.defaultdict(list)
    for row in selected:
        grouped[row['event']['symbol']].append(row)
    for row in study.get('controls', []):
        if row['event'].get('matchedEventId') in selected_ids and (row['event']['symbol'], row.get('reactionSession')) in eligible:
            controls[row['event']['symbol']].append(row)
    for row in study.get('moveCensus', {}).get('rows', []):
        moves[row['symbol']].append(row)
    destination.mkdir(parents=True, exist_ok=True)
    lines = ['# Stock પ્રમાણે event અભ્યાસ', '',
             '**પ્રાથમિક diagnostic અહેવાલ.** Calendar, news attribution અને corporate actionsની મર્યાદા દરેક reportમાં વાંચવી. આ validated prediction નથી.',
             '', '| Stock | Event groups | વિગત |', '|---|---:|---|']
    seen, exported = set(), 0
    report_symbols = sorted(set(grouped) | set(moves))
    for symbol in report_symbols:
        slug = re.sub(r'[^A-Za-z0-9_-]', '_', symbol)
        if not slug or slug.lower() in seen:
            raise ValueError('Unsafe/colliding symbol filename')
        seen.add(slug.lower())
        events = grouped[symbol]
        partial = dict(studyClass=study.get('studyClass'), events=events, controls=controls[symbol],
                       summary=summarize(events), controlSummary=summarize(controls[symbol]),
                       calendarAudit=study.get('calendarAudit'),
                       calendarEvidence=study.get('calendarEvidence'),
                       moveCensus=dict(count=len(moves[symbol]), rows=moves[symbol]))
        renderer.render(partial, destination/slug, audit)
        lines.append(f'| {symbol.replace("|", "/")} | {len(events)} | [Report]({slug}/report-gu.md) · [CSV]({slug}/event-lags.csv) |')
        exported += len(events)
    lines += ['', '**આગળનું પગલું:** source અને સુધારેલા dataset સાથે પરિણામ ચકાસવા.', '']
    (destination/'index-gu.md').write_text('\n'.join(lines), encoding='utf-8')
    manifest = dict(source=str(source), symbols=len(report_symbols), symbolsWithEvents=sum(bool(grouped[s]) for s in report_symbols), exportedEvents=exported,
                    expectedEvents=len(selected), inputEvents=len(input_events), excludedEvents=len(excluded),
                    eligibilityBasis='Dated historical option or F&O-filtered cash records; no inference that excluded symbols never qualified',
                    studyClass=study.get('studyClass'),
                    countUnit='DISTINCT_SYMBOLS_NOT_UNIQUE_COMPANIES', final=False)
    assert exported == manifest['expectedEvents']
    (destination/'catalog-manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    (destination/'scope-exclusions.json').write_text(json.dumps(excluded, indent=2), encoding='utf-8')
    print(json.dumps(manifest))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--calendar-audit', type=Path)
    parser.add_argument('--db', type=Path, required=True, help='Historical dated F&O universe, never a current stock list')
    args = parser.parse_args()
    audit = json.loads(args.calendar_audit.read_text(encoding='utf-8-sig')) if args.calendar_audit else None
    build(args.input, args.out, audit, args.db)
