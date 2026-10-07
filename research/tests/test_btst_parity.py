"""THE CONTRACT: the Python port reproduces bt-btst-otm-grid.js exactly.

Both run over the full 2,959-file bhavcopy archive. Counts must be identical and
money totals equal to the sixth decimal. Until this passes, research/btst_otm_grid.py
is a draft, not a measurement.
"""
import json
import subprocess

import pytest

from research import btst_otm_grid as grid

from .conftest import NODE, REPO, needs_bhav, needs_node

pytestmark = [needs_node, needs_bhav]


def node_json(*args):
    # encoding='utf-8': Node writes UTF-8; text=True would decode it with cp1252 on Windows.
    out = subprocess.run([NODE, 'bt-btst-otm-grid.js', '--json', *args], cwd=REPO,
                         capture_output=True, encoding='utf-8', timeout=900, check=True)
    return json.loads(out.stdout.strip().splitlines()[-1])


def assert_same(js, py):
    assert py['files'] == js['files']
    assert py['usableDays'] == js['usableDays']
    assert py['withLotDays'] == js['withLotDays']
    assert py['skips'] == js['skips']
    assert py['firstDate'] == js['firstDate'] and py['lastDate'] == js['lastDate']
    for block in ('all', 'withLot', 'byDte2pct'):
        assert set(py[block]) == set(js[block]), block
        for k, a in js[block].items():
            b = py[block][k]
            assert (b['n'], b['wins']) == (a['n'], a['wins']), f'{block}[{k}]'
            assert b['totalNet'] == pytest.approx(a['totalNet'], abs=1e-6), f'{block}[{k}] totalNet'
            assert b['totalCost'] == pytest.approx(a['totalCost'], abs=1e-6), f'{block}[{k}] totalCost'


def test_default_run_matches_node():
    assert_same(node_json(), grid.run())


def test_exit_at_next_close_matches_node():
    assert_same(node_json('--exit=close'), grid.run(exit='close'))
