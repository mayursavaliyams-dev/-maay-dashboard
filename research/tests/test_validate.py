"""validate.py must give what bt-validate.js and bt-report.js give."""
import json
import math
import random

import pytest

from research import validate as V

from .conftest import needs_node, run_node

TOL = 1e-9


def _series():
    rng = random.Random(7)
    short_premium = [abs(rng.gauss(4, 2)) for _ in range(55)] + [-60.0, -85.0, -40.0, -120.0, -33.0]
    rng.shuffle(short_premium)
    return {
        'mixed': [0.5, -1.2, 2.3, 0.1, -0.4, 1.8, -2.5, 0.9, 0.0, 1.1, -0.7, 0.3],
        'short_premium': short_premium,
        'zero_var': [1.0] * 6,
        'n3': [1.0, 2.0, 4.0],
        'n4': [1.0, -1.0, 2.0, 0.5],
        'random500': [rng.gauss(0.2, 3.0) for _ in range(500)],
    }


def _clean(x):
    """JSON has no Infinity or NaN; JSON.stringify writes null for both."""
    if isinstance(x, float) and not math.isfinite(x):
        return None
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_clean(v) for v in x]
    return x


def _same(a, b, where):
    if isinstance(a, dict):
        for k, v in a.items():
            assert k in b, f'{where}: python lacks key {k!r}'
            _same(v, b[k], f'{where}.{k}')
        return
    if isinstance(a, list):
        assert isinstance(b, list) and len(a) == len(b), f'{where}: {a} vs {b}'
        for i, (x, y) in enumerate(zip(a, b)):
            _same(x, y, f'{where}[{i}]')
        return
    if isinstance(a, (int, float)) and not isinstance(a, bool) and isinstance(b, (int, float)):
        assert abs(a - b) <= TOL * max(1.0, abs(a)), f'{where}: node {a!r} vs python {b!r}'
        return
    assert a == b, f'{where}: node {a!r} vs python {b!r}'


@needs_node
def test_every_function_matches_node():
    series = _series()
    xs = [-40, -3, -1.5, -0.5, 0, 0.3, 1, 2.5, 8]
    ps = [0, 1e-12, 0.001, 0.02425, 0.1, 0.5, 0.9, 0.97575, 0.999, 1 - 1e-12, 1]
    emax = [[n, v] for n in (1, 2, 5, 10, 100) for v in (0.04, 1e-3, 0)]
    code = f"""
const V = require('./bt-validate.js'); const R = require('./bt-report.js');
const S = {json.dumps(series)}; const xs = {json.dumps(xs)}; const ps = {json.dumps(ps)};
const emax = {json.dumps(emax)};
const out = {{ cdf: xs.map(V.normCdf), cdfInf: [V.normCdf(Infinity), V.normCdf(-Infinity)],
  inv: ps.map(V.normInv), emax: emax.map(([n, v]) => V.expectedMaxSharpe(n, v)), series: {{}} }};
for (const [name, s] of Object.entries(S)) {{
  out.series[name] = {{
    mean: V.mean(s), stdS: V.std(s, true), stdP: V.std(s, false), skew: V.skewness(s), kurt: V.kurtosis(s),
    sharpe: V.sharpe(s), psr0: V.probabilisticSharpe(s, 0), psr1: V.probabilisticSharpe(s, 0.1),
    dsr: [1, 2, 5, 10, 25, 50].map((k) => V.deflatedSharpe(s, k)), t: R.tstat(s),
    report4: R.report({{ label: name, returns: s, unit: 'x', nTrials: 4, log: () => {{}} }}),
    reportNull: R.report({{ label: name, returns: s, unit: 'x', nTrials: null, log: () => {{}} }}),
  }};
}}
console.log(JSON.stringify(out));
"""
    node = json.loads(run_node(code, timeout=300))

    _same(node['cdf'], _clean([V.norm_cdf(x) for x in xs]), 'normCdf')
    _same(node['cdfInf'], _clean([V.norm_cdf(math.inf), V.norm_cdf(-math.inf)]), 'normCdf(±inf)')
    _same(node['inv'], _clean([V.norm_inv(p) for p in ps]), 'normInv')
    _same(node['emax'], _clean([V.expected_max_sharpe(n, v) for n, v in emax]), 'expectedMaxSharpe')

    for name, s in series.items():
        js = node['series'][name]
        py = _clean({
            'mean': V.mean(s), 'stdS': V.std(s, True), 'stdP': V.std(s, False),
            'skew': V.skewness(s), 'kurt': V.kurtosis(s), 'sharpe': V.sharpe(s),
            'psr0': V.probabilistic_sharpe(s, 0), 'psr1': V.probabilistic_sharpe(s, 0.1),
            'dsr': [V.deflated_sharpe(s, k) for k in (1, 2, 5, 10, 25, 50)], 't': V.tstat(s),
            'report4': V.report(label=name, returns=s, unit='x', n_trials=4, log=lambda *_: None),
            'reportNull': V.report(label=name, returns=s, unit='x', n_trials=None, log=lambda *_: None),
        })
        _same(js, py, name)


def test_report_refuses_without_trials_or_unit():
    with pytest.raises(TypeError):
        V.report(label='x', returns=[1, 2, 3, 4], unit='day')
    with pytest.raises(TypeError):
        V.report(label='x', returns=[1, 2, 3, 4], unit='', n_trials=1)


def test_unknown_trials_gives_no_verdict():
    out = V.report(label='x', returns=[1.0, -0.5, 2.0, 0.3, 0.8], unit='day', n_trials=None,
                   log=lambda *_: None)
    assert out['dsr'] is None and out['verdict'].startswith('UNKNOWN')


def test_more_trials_never_raises_the_bar_less():
    e1, e10, e100 = (V.expected_max_sharpe(n, 0.04) for n in (1, 10, 100))
    assert e1 < e10 < e100


def test_nan_denominator_follows_js_or():
    # A skew/kurtosis combination that makes the PSR radicand negative. JS takes
    # Math.sqrt → NaN → `NaN || 1e-9`; Python's math.sqrt would raise instead.
    rets = [10.0, 10.0, 10.0, -30.0, 10.0, 10.0]
    assert V.probabilistic_sharpe(rets, 0)['psr'] is not None
