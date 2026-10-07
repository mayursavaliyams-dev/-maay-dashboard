"""NIFTY expiry-day data — port of loadExpiryData() and seriesOf() in bt-expiry-buy-vs-sell.js.

This is a DIFFERENT reading of the bhavcopy from bhav.py, on purpose, because the
Node expiry backtests use it:

* only rows with instrument type IDO and symbol NIFTY
* `settling` = the contracts whose expiry IS that day
* `underlying` = the last positive value of column 20 in the file, or None

The strike for an expiry-day trade must come from the PREVIOUS session's
underlying. This loader only supplies it; the strategy is responsible for not
reading the same day's close.
"""
from __future__ import annotations

import math
import os
import re

from .bhav import BHAV_DIR
from .jsnum import js_num

# Column positions in the NSE UDiFF bhavcopy, as named in bt-expiry-buy-vs-sell.js.
C = {'date': 0, 'type': 4, 'symbol': 7, 'expiry': 9, 'strike': 11, 'right': 12,
     'open': 14, 'high': 15, 'low': 16, 'close': 17, 'undr': 20, 'settle': 21,
     'oi': 22, 'vol': 24, 'lot': 28}
STEP = 50

_NEWLINE = re.compile(r'\r?\n')


def _col(row, i):
    return row[i] if i < len(row) else None


class ExpiryDay:
    __slots__ = ('underlying', 'settling', '_index')

    def __init__(self, underlying, settling):
        self.underlying = underlying
        self.settling = settling
        self._index = None

    def find(self, strike, right):
        """The FIRST settling row with this strike and right — Array.find semantics."""
        idx = self._index
        if idx is None:
            idx = {}
            for c in self.settling:
                idx.setdefault((_col(c, C['right']), js_num(_col(c, C['strike']))), c)
            self._index = idx
        return idx.get((right, strike))

    def __repr__(self):
        return f'ExpiryDay(underlying={self.underlying}, settling={len(self.settling)})'


def load_expiry_data(bhav_dir=BHAV_DIR):
    """date → ExpiryDay, for every file holding at least one NIFTY IDO row."""
    files = sorted(f for f in os.listdir(bhav_dir) if f.endswith('.csv'))
    by_date = {}
    for f in files:
        txt = (bhav_dir / f).read_text(encoding='utf-8', errors='replace')
        date = None
        underlying = None
        settling = []
        for line in _NEWLINE.split(txt):
            if not line:
                continue
            c = line.split(',')
            if _col(c, C['type']) != 'IDO' or _col(c, C['symbol']) != 'NIFTY':
                continue
            date = c[C['date']]
            u = js_num(_col(c, C['undr']))
            if math.isfinite(u) and u > 0:
                underlying = u
            if _col(c, C['expiry']) == _col(c, C['date']):
                settling.append(c)
        if date:
            by_date[date] = ExpiryDay(underlying, settling)
    return by_date


def series_of(date, all_expiries):
    """MONTHLY when no later expiry exists in the same calendar month, else WEEKLY.

    Classified from the data, not a weekday rule, because the expiry weekday itself
    has changed over the years.
    """
    month = date[:7]
    later = any(e[:7] == month and e > date for e in all_expiries)
    return 'weekly' if later else 'monthly'
