"""bhav.py reproduces bt-lib.js: on crafted edge cases, and on real files against Node."""
import json
import math

import pytest

from research.bhav import BHAV_DIR, leg, list_bhav_files, load_day

from .conftest import needs_bhav, needs_node, run_node


def row(date='2024-01-02', expiry='2024-01-04', strike='21500', typ='CE', o='10', h='12', l='9',
        c='11', underlying='21600', oi='1000', lot=''):
    cols = [''] * 34
    cols[0], cols[9], cols[11], cols[12] = date, expiry, strike, typ
    cols[14], cols[15], cols[16], cols[17] = o, h, l, c
    cols[20], cols[22], cols[28] = underlying, oi, lot
    return ','.join(cols)


def write(tmp_path, lines, name='nifty-20240102.csv', newline='\n'):
    p = tmp_path / name
    p.write_bytes(newline.join(lines).encode('utf-8'))
    return p


def test_open_and_strike_filters(tmp_path):
    d = load_day(write(tmp_path, [
        row(strike='21500'),
        row(strike='21600', o='0'),        # open 0 → dropped
        row(strike='0'),                    # strike 0 → dropped
        row(strike='21700', o=''),          # blank open → 0 → dropped
    ]))
    assert [o.strike for o in d.opts] == [21500.0]


def test_near_expiry_ignores_past_expiries(tmp_path):
    d = load_day(write(tmp_path, [
        row(expiry='2023-12-28'),
        row(expiry='2024-01-11'),
        row(expiry='2024-01-04'),
    ]))
    assert d.near_exp == '2024-01-04'


def test_lot_blank_is_none_not_a_guess(tmp_path):
    assert load_day(write(tmp_path, [row(lot='')])).lot is None
    assert load_day(write(tmp_path, [row(lot='65')], name='nifty-20240103.csv')).lot == 65.0


def test_blank_underlying_is_zero_like_node(tmp_path):
    # JS `+''` is 0. The grid backtest's quality gate then refuses the day; frames.py
    # turns it into NaN. The loader itself must not decide.
    assert load_day(write(tmp_path, [row(underlying='')])).underlying == 0.0


def test_leg_returns_first_match_in_file_order(tmp_path):
    d = load_day(write(tmp_path, [row(c='11'), row(c='99')]))
    assert leg(d, 'CE', 21500).c == 11.0
    assert leg(d, 'CE', 21500.0).c == 11.0
    assert leg(d, 'PE', 21500) is None


def test_crlf_and_bom_and_blank_lines(tmp_path):
    p = tmp_path / 'nifty-20240102.csv'
    p.write_bytes(('﻿' + row() + '\r\n\r\n' + row(strike='21600') + '\r\n').encode('utf-8'))
    d = load_day(p)
    assert d.date == '2024-01-02'
    assert [o.strike for o in d.opts] == [21500.0, 21600.0]


def test_empty_file_is_none(tmp_path):
    assert load_day(write(tmp_path, ['   '])) is None


@needs_node
@needs_bhav
def test_real_files_match_node_loader():
    files = list_bhav_files()
    # first, last, and 2014-12-15 — one of the days whose underlying column is 0
    picks = [files[0], files[-1]] + [f for f in files if f == 'nifty-20141215.csv']
    code = ("const {loadDay,leg}=require('./bt-lib.js');const path=require('path');"
            f"const fs={json.dumps(picks)};"
            "console.log(JSON.stringify(fs.map(f=>{const d=loadDay(path.join('bt-data/bhav',f));"
            "if(!d)return null;let s=0;for(const o of d.opts)s+=o.c;"
            "const n=d.opts.find(o=>o.xpry===d.nearExp);"
            "return {date:d.date,underlying:d.underlying,lot:d.lot,nearExp:d.nearExp,n:d.opts.length,sumC:s,"
            "firstNear:n?{t:n.type,k:n.strike,c:n.c,found:(leg(d,n.type,n.strike)||{}).c}:null};})));")
    node = json.loads(run_node(code))
    for f, expected in zip(picks, node):
        d = load_day(BHAV_DIR / f)
        if expected is None:
            assert d is None, f
            continue
        s = 0
        for o in d.opts:
            s += o.c
        first = next((o for o in d.opts if o.xpry == d.near_exp), None)
        assert d.date == expected['date'], f
        assert d.underlying == expected['underlying'], f
        assert d.lot == expected['lot'], f
        assert d.near_exp == expected['nearExp'], f
        assert len(d.opts) == expected['n'], f
        assert s == expected['sumC'], f
        if first is not None:
            assert leg(d, first.type, first.strike).c == expected['firstNear']['found'], f
