"""Freeze the bounded Round 4 cohort by filenames only, before cache parsing.

No bot imports or network access. Refuses to overwrite the frozen manifest.
"""
from pathlib import Path
from collections import defaultdict
from datetime import datetime, timezone, date
import hashlib, json, re

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
CACHE = ROOT / 'bt-data/stock-paper-1m-20261020/cache'
EXPECTED = set(range(-3, 4))
START_AFTER = '2026-10-06'
inventory = []
for sym in sorted(p for p in CACHE.iterdir() if p.is_dir()):
    days = defaultdict(dict)
    for p in sym.glob('2026/*_CE_ATM*.json.gz'):
        m = re.fullmatch(re.escape(sym.name) + r'_CE_ATM([+-][123])?_(2026-\d\d-\d\d)_\2\.json\.gz', p.name)
        if m and m[2] > START_AFTER:
            days[m[2]][int(m[1] or 0)] = p
    inventory.append({'symbol': sym.name, 'dates': [
        {'date': d, 'weekday': date.fromisoformat(d).weekday(),
         'offsetsPresent': sorted(v), 'missingOffsets': sorted(EXPECTED - set(v)),
         'files': {str(k): str(p.relative_to(ROOT)) for k, p in sorted(v.items())}}
        for d, v in sorted(days.items())]})

selected = []
after = START_AFTER
for item in inventory:
    candidates = [d for d in item['dates'] if not d['missingOffsets'] and d['weekday'] < 5 and d['date'] > after]
    if not candidates:
        continue
    d = candidates[0]
    selected.append({'symbol': item['symbol'], 'date': d['date'], 'files': d['files'],
                     'missingFiles': [],
                     'sourceHashesBeforeParsing': {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest()
                                                   for p in d['files'].values()}})
    after = d['date']
    if len(selected) == 4:
        break

assert [(s['symbol'], s['date']) for s in selected] == [
    ('360ONE', '2026-10-07'), ('ABB', '2026-10-08'), ('ABCAPITAL', '2026-10-09'), ('ADANIENSOL', '2026-10-12')]
payload = {
    'frozenAtUTC': datetime.now(timezone.utc).isoformat(),
    'selectionMethod': 'Alphabetically sorted cached symbol directories; assign earliest later successive weekday dates after 2026-10-06 having all seven single-day CE ATM offsets -3..+3 by filename. Stop after four distinct symbols and distinct dates. No content, coverage or returns inspection before freezing. Empty/invalid selected files remain results; no substitution.',
    'calendarScope': 'Selected dates are the prescribed successive October 7/8/9/12 2026 session dates. Weekends excluded by weekday only; no new exchange-calendar request or global holiday inference.',
    'sourceRoot': str(CACHE),
    'symbolDirectories': len(inventory),
    'symbolsWithAnyEligibleFileDateAfterOct6': sum(any(not d['missingOffsets'] for d in x['dates']) for x in inventory),
    'declaredMaxSymbolDays': 4,
    'selected': selected,
    'inventoryByFilenameOnly': inventory,
    'oldInventoryCorrection': 'Earlier expectation of only ADANIENT, BAJAJ-AUTO, HDFCBANK and INFY was stale. No restriction to those names is imposed. Current selected cohort does not repeat earlier Q7 HDFCBANK.',
}
with (HERE / 'selection-manifest.json').open('x', encoding='utf-8') as f:
    json.dump(payload, f, indent=2)
print(json.dumps({k: payload[k] for k in ('frozenAtUTC', 'symbolDirectories', 'symbolsWithAnyEligibleFileDateAfterOct6')}))
print(json.dumps([(x['symbol'], x['date']) for x in selected]))
print('manifestSha256=' + hashlib.sha256((HERE / 'selection-manifest.json').read_bytes()).hexdigest())
