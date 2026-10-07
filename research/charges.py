"""Port of charges.js — Indian index-options round-trip transaction costs.

Same rates, same environment variables, same order of operations, and the same
two-decimal rounding as `roundTripCharges()` in charges.js. research/tests/
test_charges.py compares the two directly.

All rates apply to PREMIUM TURNOVER (price × quantity), which is how option
charges work in India — not to the strike's notional value.
"""
from __future__ import annotations

import math
import os

from .jsnum import js_to_fixed


def _env_num(name, default):
    # parseFloat(process.env.X || default): an unset or empty variable uses the default.
    raw = os.environ.get(name)
    if raw is None or raw == '':
        return float(default)
    try:
        return float(raw)
    except ValueError:
        return math.nan


BROKERAGE_PER_ORDER = _env_num('CHARGE_BROKERAGE_PER_ORDER', 20)
STT_SELL_PCT = _env_num('CHARGE_STT_SELL_PCT', 0.1) / 100
EXCH_TXN_PCT = _env_num('CHARGE_EXCH_TXN_PCT', 0.03503) / 100
SEBI_PCT = _env_num('CHARGE_SEBI_PCT', 0.0001) / 100
STAMP_BUY_PCT = _env_num('CHARGE_STAMP_BUY_PCT', 0.003) / 100
GST_PCT = _env_num('CHARGE_GST_PCT', 18) / 100


def _max0(x):
    # Math.max(0, x): NaN stays NaN. Python's max(0, nan) would return 0.
    if isinstance(x, float) and math.isnan(x):
        return math.nan
    return x if x > 0 else 0


def round_trip_charges(entry_price, exit_price, quantity):
    """One BUY leg plus one SELL leg on a long option position.

    exit_price=None uses entry_price, as the pre-trade estimate in charges.js does.
    Returns {'total': float, 'breakdown': {...}}.
    """
    buy_turnover = _max0(entry_price) * quantity
    sell_turnover = _max0(entry_price if exit_price is None else exit_price) * quantity

    brokerage = BROKERAGE_PER_ORDER * 2
    stt = sell_turnover * STT_SELL_PCT
    exch_txn = (buy_turnover + sell_turnover) * EXCH_TXN_PCT
    sebi = (buy_turnover + sell_turnover) * SEBI_PCT
    stamp = buy_turnover * STAMP_BUY_PCT
    gst = (brokerage + exch_txn + sebi) * GST_PCT

    total = brokerage + stt + exch_txn + sebi + stamp + gst
    return {
        'total': js_to_fixed(total, 2),
        'breakdown': {
            'brokerage': js_to_fixed(brokerage, 2),
            'stt': js_to_fixed(stt, 2),
            'exchTxn': js_to_fixed(exch_txn, 2),
            'sebi': js_to_fixed(sebi, 4),
            'stamp': js_to_fixed(stamp, 2),
            'gst': js_to_fixed(gst, 2),
        },
    }
