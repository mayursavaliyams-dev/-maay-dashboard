"""Independent offline checks of the prepared payloads and their source evidence."""
from pathlib import Path
from datetime import datetime, timezone
import ast, csv, hashlib, json

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
plan = json.loads((HERE / 'prepared-requests.json').read_text(encoding='utf-8'))
checks = []
def check(name, condition):
    checks.append({'check': name, 'passed': bool(condition)})
    if not condition:
        raise AssertionError(name)

master = ROOT / plan['master']['path']
source_hash = hashlib.sha256(master.read_bytes()).hexdigest()
with master.open(encoding='utf-8-sig') as stream:
    rows = list(csv.DictReader(stream))
with (HERE.parent / 'round1-g2/run-001/five-cases.csv').open(encoding='utf-8-sig') as stream:
    originals = {row['signalId']: row for row in csv.DictReader(stream)}
check('Master bytes match plan hash', source_hash == plan['master']['sha256'])
check('Five preselected cases, no extras or duplicates', len(plan['cases']) == 5 and {c['signalId'] for c in plan['cases']} == set(originals))
check('No provider, account or order requests represented', (plan['providerRequests'], plan['accountRequests'], plan['orders']) == (0, 0, 0))
check('No bot or credential changes represented', plan['botChanges'] is False and plan['newCredentials'] is False)
check('Historical as-of identity is not claimed', plan['master']['historicalAsOfProof'] is False)
for case in plan['cases']:
    label = case['contract']['symbol']
    original = originals[case['signalId']]
    contract = case['contract']
    matching = [r for r in rows if r['EXCH_ID'] == 'NSE' and r['SEGMENT'] == 'D' and r['INSTRUMENT'] == 'OPTSTK'
                and r['UNDERLYING_SYMBOL'] == contract['symbol'] and r['SM_EXPIRY_DATE'] == contract['expiry']
                and float(r['STRIKE_PRICE']) == contract['strike'] and r['OPTION_TYPE'] == contract['optionType']]
    check(label + ': unique exact master tuple', len(matching) == 1)
    check(label + ': correct option Security ID', matching[0]['SECURITY_ID'] == contract['securityId'])
    check(label + ': original selected day and contract preserved', case['day'] == original['day'] and case['logicalKey'] == original['logicalKey'])
    check(label + ': original decision timestamp preserved', case['decisionAt'] == original['decisionAt'])
    check(label + ': lot agrees with both inputs', contract['lot'] == int(original['lot']) == int(float(matching[0]['LOT_SIZE'])))
    req = case['requestPreparedNotSent']
    check(label + ': fixed-contract route only', req['method'] == 'POST' and req['url'] == 'https://api.dhan.co/v2/charts/intraday')
    check(label + ': expected body without secrets', req['body'] == {
        'securityId': contract['securityId'], 'exchangeSegment': 'NSE_FNO', 'instrument': 'OPTSTK',
        'interval': 1, 'oi': True, 'fromDate': case['day'] + ' 09:15:00', 'toDate': case['day'] + ' 15:30:00'})
    check(label + ': retrieval not claimed', case['retrievalStatus'] == 'NOT_ATTEMPTED')
    check(label + ': later master not presented as decision-time evidence',
          datetime.fromisoformat(plan['master']['mtimeUtc']) > datetime.fromisoformat(case['decisionAt'].replace('Z', '+00:00'))
          and case['historicalIdentityStatus'] == 'NOT_CERTIFIED_CURRENT_HELD_MASTER_POSTDATES_SIGNAL')

tree = ast.parse((HERE / 'prepare-plan.py').read_text(encoding='utf-8'))
imports = set()
for node in ast.walk(tree):
    if isinstance(node, ast.Import):
        imports.update(x.name for x in node.names)
    elif isinstance(node, ast.ImportFrom):
        imports.add(node.module)
check('Preparation script uses only listed standard-library modules', imports == {'pathlib', 'ast', 'csv', 'hashlib', 'json', 'datetime'})
check('Master unchanged during independent verification', hashlib.sha256(master.read_bytes()).hexdigest() == source_hash)
report = {
    'status': 'PASS', 'verifiedAt': datetime.now(timezone.utc).isoformat(),
    'checksPassed': len(checks), 'checks': checks,
    'scope': 'Offline payload/source checks only; not provider access, historical identity, coverage, fills or P&L validation.',
    'providerRequests': 0,
    'artifactHashes': {name: hashlib.sha256((HERE / name).read_bytes()).hexdigest()
                       for name in ('prepare-plan.py', 'prepared-requests.json', 'ROUTE.md', 'verify-plan.py')},
}
(HERE / 'verification.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps({k: report[k] for k in ('status', 'checksPassed', 'scope', 'providerRequests')}, indent=2))
