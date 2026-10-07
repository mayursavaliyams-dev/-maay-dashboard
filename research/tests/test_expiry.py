"""expiry.py reproduces loadExpiryData() / seriesOf() from bt-expiry-buy-vs-sell.js."""
import json

from research.expiry import C, load_expiry_data, series_of

from .conftest import needs_bhav, needs_node, run_node


def row(date='2024-01-04', typ='IDO', symbol='NIFTY', expiry='2024-01-04', strike='21700', right='CE',
        o='50', c='10', undr='21650', vol='100'):
    cols = [''] * 29
    cols[C['date']], cols[C['type']], cols[C['symbol']] = date, typ, symbol
    cols[C['expiry']], cols[C['strike']], cols[C['right']] = expiry, strike, right
    cols[C['open']], cols[C['close']], cols[C['undr']], cols[C['vol']] = o, c, undr, vol
    return ','.join(cols)


def write(tmp_path, name, lines, nl='\n'):
    (tmp_path / name).write_bytes(nl.join(lines).encode('utf-8'))


def test_only_nifty_index_options(tmp_path):
    write(tmp_path, 'nifty-20240104.csv', [
        row(),
        row(symbol='BANKNIFTY', undr='47000'),
        row(typ='STO', undr='999'),
    ])
    d = load_expiry_data(tmp_path)['2024-01-04']
    assert len(d.settling) == 1
    assert d.underlying == 21650.0


def test_settling_is_expiry_equal_to_date(tmp_path):
    write(tmp_path, 'nifty-20240104.csv', [row(expiry='2024-01-04'), row(expiry='2024-01-11', strike='21800')])
    d = load_expiry_data(tmp_path)['2024-01-04']
    assert [r[C['strike']] for r in d.settling] == ['21700']


def test_underlying_last_positive_value_wins_and_blank_is_ignored(tmp_path):
    write(tmp_path, 'nifty-20240104.csv', [row(undr='21600'), row(undr=''), row(undr='21650'), row(undr='0')])
    assert load_expiry_data(tmp_path)['2024-01-04'].underlying == 21650.0


def test_no_underlying_is_none(tmp_path):
    write(tmp_path, 'nifty-20240104.csv', [row(undr=''), row(undr='0')])
    assert load_expiry_data(tmp_path)['2024-01-04'].underlying is None


def test_crlf_and_blank_lines(tmp_path):
    write(tmp_path, 'nifty-20240104.csv', [row(), '', row(strike='21800')], nl='\r\n')
    assert len(load_expiry_data(tmp_path)['2024-01-04'].settling) == 2


def test_file_without_nifty_rows_is_absent(tmp_path):
    write(tmp_path, 'nifty-20240104.csv', [row(symbol='BANKNIFTY')])
    assert load_expiry_data(tmp_path) == {}


def test_find_returns_first_match():
    from research.expiry import ExpiryDay
    d = ExpiryDay(21650.0, [row(c='10').split(','), row(c='99').split(',')])
    assert d.find(21700, 'CE')[C['close']] == '10'
    assert d.find(21700, 'PE') is None


def test_series_of():
    exps = ['2024-01-04', '2024-01-11', '2024-01-25', '2024-02-01']
    assert series_of('2024-01-11', exps) == 'weekly'
    assert series_of('2024-01-25', exps) == 'monthly'
    assert series_of('2024-02-01', exps) == 'monthly'


@needs_node
@needs_bhav
def test_full_archive_matches_node():
    code = """
const {loadExpiryData, seriesOf} = require('./bt-expiry-buy-vs-sell.js');
const m = loadExpiryData(); const dates = [...m.keys()].sort();
let su = 0, nu = 0, ns = 0; const exp = [];
for (const d of dates) { const v = m.get(d); if (v.underlying !== null) { su += v.underlying; nu++; }
  ns += v.settling.length; if (v.settling.length) exp.push(d); }
console.log(JSON.stringify({ dates: dates.length, first: dates[0], last: dates[dates.length - 1],
  withUnderlying: nu, sumUnderlying: su, settlingRows: ns, expiries: exp.length,
  monthly: exp.filter((d) => seriesOf(d, exp) === 'monthly').length }));
"""
    node = json.loads(run_node(code, timeout=300))
    m = load_expiry_data()
    dates = sorted(m)
    su, nu, ns, exp = 0, 0, 0, []
    for d in dates:
        v = m[d]
        if v.underlying is not None:
            su += v.underlying
            nu += 1
        ns += len(v.settling)
        if v.settling:
            exp.append(d)
    py = {'dates': len(dates), 'first': dates[0], 'last': dates[-1], 'withUnderlying': nu,
          'sumUnderlying': su, 'settlingRows': ns, 'expiries': len(exp),
          'monthly': sum(1 for d in exp if series_of(d, exp) == 'monthly')}
    assert py == node
