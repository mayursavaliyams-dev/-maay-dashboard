"""THE CONTRACT: research/condor.py reproduces bt-condor-clean.js, validation included."""
import json
import math
import subprocess

import pytest

from research import condor
from research.expiry import C, ExpiryDay

from .conftest import NODE, REPO, needs_bhav, needs_node

TOL = 1e-9


def _row(strike, right, o, c, vol='100'):
    cols = [''] * 29
    cols[C['date']], cols[C['type']], cols[C['symbol']] = '2024-01-04', 'IDO', 'NIFTY'
    cols[C['expiry']], cols[C['strike']], cols[C['right']] = '2024-01-04', str(strike), right
    cols[C['open']], cols[C['close']], cols[C['vol']] = o, c, vol
    return cols


def test_price_one_arithmetic():
    # atm 20000 → off = round(20000 × 1.5% / 50) × 50 = 300; wings 200 further out
    day = ExpiryDay(20000.0, [
        _row(20300, 'CE', '40', '10'), _row(19700, 'PE', '35', '8'),
        _row(20500, 'CE', '12', '2'), _row(19500, 'PE', '10', '1'),
    ])
    naked = condor.price_one(day, 20000, wings=False)
    assert naked['perUnit'] == (40 - 10) + (35 - 8) and naked['credit'] == 75
    wings = condor.price_one(day, 20000, wings=True)
    assert wings['perUnit'] == 57 + (2 - 12) + (1 - 10)
    assert wings['credit'] == 75 - 22 and wings['capped'] == condor.WING_PTS - 53


def test_blank_close_is_missing_not_zero():
    day = ExpiryDay(20000.0, [_row(20300, 'CE', '40', ''), _row(19700, 'PE', '35', '8')])
    assert condor.price_one(day, 20000, wings=False) is None


def test_untraded_contract_is_not_priced():
    day = ExpiryDay(20000.0, [_row(20300, 'CE', '40', '10', vol='0'), _row(19700, 'PE', '35', '8')])
    assert condor.price_one(day, 20000, wings=False) is None


def _same(a, b, where):
    if isinstance(a, dict):
        assert isinstance(b, dict), f'{where}: {b!r}'
        for k, v in a.items():
            assert k in b, f'{where}: python lacks {k!r}'
            _same(v, b[k], f'{where}.{k}')
        return
    if isinstance(a, list):
        assert isinstance(b, list) and len(a) == len(b), f'{where}: {a} vs {b}'
        for i, (x, y) in enumerate(zip(a, b)):
            _same(x, y, f'{where}[{i}]')
        return
    if isinstance(a, float) or isinstance(b, float):
        assert a is not None and b is not None and math.isfinite(b), f'{where}: node {a!r} vs python {b!r}'
        assert abs(a - b) <= TOL * max(1.0, abs(a)), f'{where}: node {a!r} vs python {b!r}'
        return
    assert a == b, f'{where}: node {a!r} vs python {b!r}'


@needs_node
@needs_bhav
def test_full_run_matches_node():
    # encoding='utf-8': Node writes UTF-8; text=True would decode it with cp1252 on Windows.
    out = subprocess.run([NODE, 'bt-condor-clean.js', '--json'], cwd=REPO, capture_output=True,
                         encoding='utf-8', timeout=600, check=True)
    node = json.loads(out.stdout.strip().splitlines()[-1])
    py = json.loads(json.dumps(condor.summary(condor.run())))
    _same(node, py, 'condor')
