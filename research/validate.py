"""Statistical validation — port of bt-validate.js and bt-report.js.

Every research result in this package should be reported through `report()`, not
as a bare win rate. It states what one observation is, how many configurations
were tried, and whether the result survives the Deflated Sharpe Ratio (Bailey &
López de Prado, SSRN 2460551) — the standard the Node backtests already use.

test_validate.py compares every function here against the Node original.

What none of this detects, said every time the footer is printed: look-ahead.
PSR and DSR defend against luck, fat tails and searching. A strategy that already
knows the answer passes all of them.
"""
from __future__ import annotations

import math
from decimal import ROUND_HALF_UP, Decimal

from .jsnum import js_to_fixed

_MISSING = object()


def _sum(xs):
    # Array.reduce order, not Python's compensated sum().
    s = 0
    for x in xs:
        s += x
    return s


# ── normal CDF (Abramowitz–Stegun) and inverse CDF (Acklam) ────────────────────

def norm_cdf(x):
    t = 1 / (1 + 0.2316419 * abs(x))
    d = 0.3989422804014327 * math.exp(-x * x / 2)
    p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
    return 1 - p if x >= 0 else p


_A = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
      1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00]
_B = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
      6.680131188771972e+01, -1.328068155288572e+01]
_C = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
      -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00]
_D = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00,
      3.754408661907416e+00]


def norm_inv(p):
    if p <= 0:
        return -math.inf
    if p >= 1:
        return math.inf
    pl = 0.02425
    ph = 1 - pl
    a, b, c, d = _A, _B, _C, _D
    if p < pl:
        q = math.sqrt(-2 * math.log(p))
        return ((((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
                / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1))
    if p > ph:
        q = math.sqrt(-2 * math.log(1 - p))
        return (-(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
                / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1))
    q = p - 0.5
    r = q * q
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
            / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1))


# ── moments ────────────────────────────────────────────────────────────────────

def mean(a):
    return _sum(a) / (len(a) or 1)


def std(a, sample=True):
    if len(a) < 2:
        return 0
    m = mean(a)
    v = 0
    for x in a:
        v += (x - m) ** 2
    return math.sqrt(v / (len(a) - (1 if sample else 0)))


def skewness(a):
    n = len(a)
    if n < 3:
        return 0
    m = mean(a)
    s = std(a, False)
    if s == 0:
        return 0
    t = 0
    for x in a:
        t += ((x - m) / s) ** 3
    return t / n


def kurtosis(a):
    """Raw kurtosis: a normal distribution is 3."""
    n = len(a)
    if n < 4:
        return 3
    m = mean(a)
    s = std(a, False)
    if s == 0:
        return 3
    t = 0
    for x in a:
        t += ((x - m) / s) ** 4
    return t / n


def sharpe(rets):
    """Per-period Sharpe, not annualised."""
    s = std(rets, True)
    return 0 if s == 0 else mean(rets) / s


# ── Probabilistic and Deflated Sharpe ──────────────────────────────────────────

def probabilistic_sharpe(rets, sr_benchmark=0):
    n = len(rets)
    if n < 4:
        return {'psr': None, 'sr': sharpe(rets), 'n': n}
    sr = sharpe(rets)
    g = skewness(rets)
    k = kurtosis(rets)
    inner = 1 - g * sr + ((k - 1) / 4) * sr * sr
    denom = math.sqrt(inner) if inner >= 0 else math.nan      # Math.sqrt(negative) is NaN
    d = denom if (denom and not math.isnan(denom)) else 1e-9  # `denom || 1e-9`: NaN is falsy in JS
    z = (sr - sr_benchmark) * math.sqrt(n - 1) / d
    return {'psr': js_to_fixed(norm_cdf(z), 4), 'sr': js_to_fixed(sr, 4),
            'skew': js_to_fixed(g, 3), 'kurt': js_to_fixed(k, 3), 'n': n}


def expected_max_sharpe(n_trials, trial_sharpe_var):
    """E[max SR] across N null trials: sqrt(V)·[(1−γ)Φ⁻¹(1−1/N) + γΦ⁻¹(1−1/(N·e))]."""
    N = max(1, n_trials)
    gamma = 0.5772156649
    # One trial is no selection: E[max] of a single null draw is 0 (bt-validate.js has the same guard).
    if N <= 1:
        return 0
    v = math.sqrt(max(trial_sharpe_var, 1e-12))
    return v * ((1 - gamma) * norm_inv(1 - 1 / N) + gamma * norm_inv(1 - 1 / (N * math.e)))


def deflated_sharpe(rets, n_trials=1, trial_sharpe_var=None):
    n = len(rets)
    if n < 4:
        return {'dsr': None, 'reason': 'need >=4 trades'}
    sr = sharpe(rets)
    v = trial_sharpe_var if trial_sharpe_var is not None else (1 + 0.5 * sr * sr) / (n - 1)
    sr_star = expected_max_sharpe(n_trials, v)
    psr = probabilistic_sharpe(rets, sr_star)['psr']
    verdict = ('n/a' if psr is None else 'PASS (edge real @95%)' if psr >= 0.95
               else 'WEAK (90-95%)' if psr >= 0.90 else 'FAIL (likely overfit)')
    return {'dsr': psr, 'sr': js_to_fixed(sr, 4), 'srBenchmark': js_to_fixed(sr_star, 4),
            'nTrials': n_trials, 'n': n, 'verdict': verdict}


def tstat(a):
    n = len(a)
    if n < 3:
        return None
    m = _sum(a) / n
    ss = 0
    for v in a:
        ss += (v - m) ** 2
    sd = math.sqrt(ss / (n - 1))
    return None if sd == 0 else m / (sd / math.sqrt(n))


# ── the footer ─────────────────────────────────────────────────────────────────

def _fx(x, digits):
    """x.toFixed(digits) as a string, for printing."""
    if not isinstance(x, (int, float)) or not math.isfinite(x):
        return str(x)
    return str(Decimal(x).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP))


LADDER = (1, 2, 5, 10, 25, 50)


def report(*, label, returns, unit, n_trials=_MISSING, notes=(), log=print):
    """Validate one return series and print the honest footer.

    returns   ONE number per INDEPENDENT observation
    unit      what one element is: 'day', 'expiry', 'trade'
    n_trials  how many configurations were tried. Required; None means unknown and
              refuses a verdict. There is no default, because a default of 1 is the
              most flattering value it can take.
    """
    if not isinstance(returns, (list, tuple)):
        raise TypeError('report: `returns` must be a list')
    if not isinstance(unit, str) or not unit:
        raise TypeError("report: `unit` is required — say what ONE element of `returns` is "
                        "('day', 'expiry', 'trade').")
    if n_trials is _MISSING:
        raise TypeError('report: `n_trials` is required — the number of configurations tried. '
                        'Pass None if it is genuinely unknown.')

    returns = list(returns)
    n = len(returns)
    out = {'label': label, 'unit': unit, 'n': n, 'nTrials': n_trials, 'sharpe': None, 't': None,
           'psr': None, 'dsr': None, 'verdict': None}

    log(f'\n  -- validation: {label} --')
    log(f'  unit of observation : 1 {unit}   (n = {n})')

    if n < 4:
        out['verdict'] = 'UNEVALUABLE'
        log(f'  n = {n} — too few observations to say anything. UNEVALUABLE.')
        for x in notes:
            log(f'  note: {x}')
        return out

    out['sharpe'] = sharpe(returns)
    out['t'] = tstat(returns)
    sk, ku = skewness(returns), kurtosis(returns)
    out.update(mean=mean(returns), sd=std(returns, True), skew=sk, kurt=ku)

    log(f'  mean / sd           : {_fx(out["mean"], 3)} / {_fx(out["sd"], 3)}')
    log(f'  Sharpe (per {unit})   : {_fx(out["sharpe"], 3)}')
    log(f'  t                   : {"n/a" if out["t"] is None else _fx(out["t"], 2)}')
    log(f'  skew / kurtosis     : {_fx(sk, 2)} / {_fx(ku, 2)}')

    out['psr'] = probabilistic_sharpe(returns, 0)['psr']
    log(f'  PSR (SR > 0)        : {"n/a" if out["psr"] is None else _fx(out["psr"], 4)}   '
        '(corrects for n, skew and fat tails — NOT for selection)')

    if n_trials is None:
        out['verdict'] = 'UNKNOWN — trials not disclosed'
        log('  Deflated Sharpe     : NOT COMPUTED — n_trials is unknown.')
        log('  VERDICT: UNKNOWN. A backtest that cannot say how many configurations were')
        log('           tried carries no evidential weight, however good the numbers look.')
    else:
        d = deflated_sharpe(returns, n_trials)
        out['dsr'] = d.get('dsr')
        if out['dsr'] is None:
            out['verdict'] = 'UNEVALUABLE'
            log(f'  Deflated Sharpe     : UNEVALUABLE — {d.get("reason", "no reason given")}')
        else:
            passed = out['dsr'] >= 0.95
            out['verdict'] = 'SURVIVES DSR @95%' if passed else 'FAILS DSR @95% — likely overfit'
            log(f'  Deflated Sharpe     : {_fx(out["dsr"], 4)}   ({n_trials} trial{"" if n_trials == 1 else "s"} declared)')
            log(f'  VERDICT: {out["verdict"]}')

            ladder = []
            for k in LADDER:
                v = deflated_sharpe(returns, k).get('dsr')
                if v is not None and math.isfinite(v):
                    ladder.append((k, v))
            out['ladder'] = [v for _, v in ladder]
            if ladder:
                log('  sensitivity to the declared trial count — where the verdict flips:')
                log('    ' + '  '.join(f'{k}:{_fx(v, 2)}{"✓" if v >= 0.95 else "·"}' for k, v in ladder))
                flip = next((x for x in ladder if x[1] < 0.95), None)
                last_pass = next((x for x in reversed(ladder) if x[1] >= 0.95), None)
                if flip and last_pass:
                    log(f'    passes up to {last_pass[0]} declared trials, fails from {flip[0]}. Declared: {n_trials}.')

            # Same mean, sd and n, but symmetric: 200 seeded draws, the MEDIAN reported.
            draws = 200
            seed = 20260908

            def rnd():
                nonlocal seed
                seed = (seed * 1664525 + 1013904223) % 4294967296   # `>>> 0`
                return seed / 4294967296

            m, sd = mean(returns), std(returns, True)
            sym_dsrs = []
            for _ in range(draws):
                sym = []
                for _ in range(n):
                    u = max(1e-9, rnd())
                    v = rnd()
                    sym.append(m + sd * math.sqrt(-2 * math.log(u)) * math.cos(2 * math.pi * v))
                x = deflated_sharpe(sym, n_trials).get('dsr')
                if x is not None and math.isfinite(x):
                    sym_dsrs.append(x)
            if len(sym_dsrs) >= 20:
                sym_dsrs.sort()

                def q(f):
                    return sym_dsrs[min(len(sym_dsrs) - 1, math.floor(f * len(sym_dsrs)))]

                med, lo, hi = q(0.5), q(0.10), q(0.90)
                out['symmetricDsrMedian'] = med
                log(f'  same mean/sd/n but SYMMETRIC : DSR median {_fx(med, 4)}  '
                    f'[p10 {_fx(lo, 4)} – p90 {_fx(hi, 4)}, {len(sym_dsrs)} draws]')
                if lo < 0.95 <= hi:
                    log("    that spread STRADDLES the 0.95 threshold, so the shape's effect cannot be")
                    log('    called decisive either way from this comparison alone.')
                elif med >= 0.95 and out['dsr'] < 0.95:
                    log(f'    a symmetric series would PASS (median {_fx(med, 4)}) while this one fails at '
                        f'{_fx(out["dsr"], 4)} — the return SHAPE is what costs it.')
                elif med < 0.95 and out['dsr'] < 0.95:
                    log(f'    a symmetric series would ALSO fail (median {_fx(med, 4)}) —')
                    log('    the Sharpe is simply too low for this many declared trials, shape aside.')

    for x in notes:
        log(f'  note: {x}')
    log('  DSR and PSR assume the strategy could have been traded as written.')
    log('  NEITHER detects look-ahead.')
    return out
