"""JavaScript number semantics, reproduced where a port depends on them.

A Python port of a Node script only matches the Node numbers if the small,
easily-missed rules match too. Each helper here names the JS behaviour it copies.
"""
from __future__ import annotations

import math
from decimal import ROUND_HALF_UP, Decimal


def js_num(s):
    """Unary plus on a CSV field: `+r[14]`.

    '' → 0 (JS turns an empty string into 0), undefined → NaN, surrounding
    whitespace is ignored, anything unparseable → NaN. Python's float() also
    accepts '1_000', 'inf' and 'nan', which JS does not, so those are refused.
    """
    if s is None:
        return math.nan
    t = s.strip()
    if t == '':
        return 0.0
    if '_' in t:
        return math.nan
    low = t.lower().lstrip('+-')
    if low in ('inf', 'nan', 'infinity') and t.lstrip('+-') != 'Infinity':
        return math.nan
    try:
        return float(t)
    except ValueError:
        return math.nan


def js_round(x):
    """Math.round: halves go UP (toward +∞). Python's round() goes to even."""
    if not math.isfinite(x):
        return x
    return math.floor(x + 0.5)


def js_to_fixed(x, digits):
    """`+x.toFixed(digits)` for a finite number.

    JS rounds the exact binary value half away from zero; Decimal(x) is that exact
    value, so ROUND_HALF_UP on it gives the same digits. NaN and ±Infinity pass
    through, as they do in JS.
    """
    if not isinstance(x, (int, float)) or not math.isfinite(x):
        return x
    q = Decimal(1).scaleb(-digits)
    return float(Decimal(x).quantize(q, rounding=ROUND_HALF_UP))


def js_key(x):
    """String(x) for a number used as an object key: 2 → '2', 1.5 → '1.5'."""
    if isinstance(x, float) and x.is_integer():
        return str(int(x))
    return str(x)
