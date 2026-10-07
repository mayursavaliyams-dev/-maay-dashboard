"""NSE bhavcopy loader — the Python twin of `loadDay()` and `leg()` in bt-lib.js.

One parser, two languages, identical answers. test_bhav.py checks real files
against the Node loader, so a disagreement is caught rather than discovered in a
backtest result.

What a loaded day means, copied from bt-lib.js and worth knowing before using it:

* `underlying` is column 20 — the underlying's CLOSING level that day. It is not
  available at the open. Two earlier Node backtests were invalidated by treating
  it as if it were (docs/REVIEW-selling-edge-invalidated.md). Whether a strategy
  may see it is the strategy's decision; this loader only names it.
* `lot` is column 28, the contract size that actually traded — or None when the
  file leaves it blank, which is every file before 2025. Never a guessed 75.
* An option row is kept only when its OPEN is above 0 and its strike above 0.
* `near_exp` is the earliest expiry on or after the trade date.
"""
from __future__ import annotations

import math
import os
import re
from dataclasses import dataclass
from pathlib import Path

from .jsnum import js_num

REPO = Path(__file__).resolve().parents[1]
BHAV_DIR = REPO / 'bt-data' / 'bhav'

# String.prototype.trim also removes the byte-order mark; str.strip() does not.
_TRIM = re.compile(r'^[\s﻿]+|[\s﻿]+$')


@dataclass(frozen=True)
class Opt:
    xpry: str | None
    strike: float
    type: str | None
    o: float
    h: float
    l: float
    c: float
    oi: float


class Day:
    __slots__ = ('date', 'underlying', 'lot', 'near_exp', 'opts', '_index')

    def __init__(self, date, underlying, lot, near_exp, opts):
        self.date = date
        self.underlying = underlying
        self.lot = lot
        self.near_exp = near_exp
        self.opts = opts
        self._index = None

    @property
    def underlying_close(self):
        return self.underlying

    def __repr__(self):
        return (f'Day({self.date!r}, underlying={self.underlying}, lot={self.lot}, '
                f'near_exp={self.near_exp!r}, opts={len(self.opts)})')


def _col(row, i):
    # rows[k][i] is `undefined` in JS when the row is short.
    return row[i] if i < len(row) else None


def list_bhav_files(bhav_dir=BHAV_DIR):
    """The NIFTY files, in the same order Node reads them."""
    return sorted(f for f in os.listdir(bhav_dir) if f.startswith('nifty-') and f.endswith('.csv'))


def load_day(path):
    """Parse one bhavcopy file. Returns None when it holds no usable option row."""
    text = Path(path).read_text(encoding='utf-8', errors='replace')
    lines = [ln for ln in _TRIM.sub('', text).split('\n') if ln]
    if not lines:
        return None
    rows = [ln.split(',') for ln in lines]

    first = rows[0]
    date = _col(first, 0)
    underlying = js_num(_col(first, 20))
    raw_lot = js_num(_col(first, 28))
    lot = raw_lot if math.isfinite(raw_lot) and raw_lot > 0 else None

    opts = []
    for r in rows:
        o = Opt(
            xpry=_col(r, 9),
            strike=js_num(_col(r, 11)),
            type=_col(r, 12),
            o=js_num(_col(r, 14)),
            h=js_num(_col(r, 15)),
            l=js_num(_col(r, 16)),
            c=js_num(_col(r, 17)),
            oi=js_num(_col(r, 22)),
        )
        if o.o > 0 and o.strike > 0:
            opts.append(o)
    if not opts:
        return None

    exps = sorted({o.xpry for o in opts if o.xpry is not None and date is not None and o.xpry >= date})
    near_exp = exps[0] if exps else None
    return Day(date, underlying, lot, near_exp, opts)


def leg(day, typ, strike):
    """The FIRST row in file order with this type and strike on the near expiry.

    Array.find returns the first match; a dict built with setdefault keeps the
    first occurrence, so duplicates resolve the same way in both languages.
    """
    idx = day._index
    if idx is None:
        idx = {}
        for o in day.opts:
            if o.xpry == day.near_exp:
                idx.setdefault((o.type, o.strike), o)
        day._index = idx
    return idx.get((typ, strike))
