"""
vix_kelly — VIX-target fractional-Kelly position sizing.

A faithful port of the Node bot's `vix-kelly-sizer.js`. Parity is the point: the
Node module is unit-tested against numbers this file must reproduce exactly, so
`tests/test_vix_kelly_parity.py` carries the same assertions.

WHY THIS SHAPE

India VIX is validated for EXPOSURE LIMITS and position sizing, not for
direction. Volatility targeting keeps risk roughly constant across regimes: size
DOWN when VIX is high (moves are bigger, tails fatter) and UP, capped, when it
is calm. Combined with fractional Kelly (survival before growth) that is the
documented professional default.

    volScale = clamp(vixBaseline / vix, 0.4, 1.5)
    lots     = clamp(round(baseLots x halfKelly x volScale x extraScale))

TWO JAVASCRIPT BEHAVIOURS THAT ARE PRESERVED DELIBERATELY

1. `Number(x) || default` treats 0 as absent. In the Node original,
   `sizeLots({capital: 0})` sizes against the 700000 default rather than against
   zero. That is surprising, and changing it here would silently break parity
   with a module that is already trading on paper. It is reproduced, and named.

2. `Math.round` rounds half AWAY from zero (0.5 -> 1). Python's built-in
   `round` is banker's rounding (0.5 -> 0), which would differ on exact halves.
   `_js_round` below is the JS rule.

Pure functions. No I/O, no clock, no network.
"""
from __future__ import annotations

import math

__all__ = ["half_kelly", "vol_target_scale", "size_lots"]

DEFAULT_VIX_BASELINE = 14.0      # long-run India VIX
VOL_SCALE_MIN = 0.4
VOL_SCALE_MAX = 1.5
KELLY_CAP = 0.5                  # half-Kelly, never more
MIN_PAYOFF = 0.05                # floor so a zero payoff cannot divide by zero
DEFAULT_CAPITAL = 700000.0
DEFAULT_RISK_PCT = 0.05
DEFAULT_WIN_RATE = 0.84          # the selling edge, as measured by the Node backtest
DEFAULT_PAYOFF = 0.86
DEFAULT_MAX_LOTS = 10


def _clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def _js_round(x: float, digits: int = 0) -> float:
    """Math.round: half away from zero, unlike Python's banker's rounding."""
    p = 10 ** digits
    v = x * p
    r = math.floor(v + 0.5) if v >= 0 else math.ceil(v - 0.5)
    return r / p if digits else float(r)


def _num_or(value, default: float) -> float:
    """`Number(value) || default` — note that 0, NaN and None all yield default."""
    try:
        n = float(value)
    except (TypeError, ValueError):
        return float(default)
    if n == 0 or math.isnan(n):
        return float(default)
    return n


def half_kelly(win_rate, payoff) -> float:
    """
    Half-Kelly fraction from win rate p and payoff b (avgWin / avgLoss).

    f* = p - (1 - p) / b, halved, clamped to [0, 0.5]. A negative edge clamps to
    zero, which means "do not bet" — it must never read as a small positive size.
    """
    try:
        p = _clamp(float(win_rate), 0.0, 1.0)
    except (TypeError, ValueError):
        p = 0.0
    if math.isnan(p):
        p = 0.0
    try:
        b = max(float(payoff), MIN_PAYOFF)
    except (TypeError, ValueError):
        b = MIN_PAYOFF
    if math.isnan(b):
        b = MIN_PAYOFF
    return _clamp((p - (1.0 - p) / b) * 0.5, 0.0, KELLY_CAP)


def vol_target_scale(vix, baseline: float = DEFAULT_VIX_BASELINE,
                     minimum: float = VOL_SCALE_MIN, maximum: float = VOL_SCALE_MAX) -> float:
    """
    Volatility-target multiplier from India VIX.

    At baseline VIX the scale is 1x; at twice baseline it is 0.5x. A missing or
    non-positive VIX returns a NEUTRAL 1x rather than zero: the caller has no VIX,
    which is not the same as the market being calm, and sizing to zero on a
    missing input would be an outage dressed up as a risk decision.
    """
    try:
        v = float(vix)
    except (TypeError, ValueError):
        return 1.0
    if not (v > 0) or not (baseline > 0):
        return 1.0
    return _js_round(_clamp(baseline / v, minimum, maximum), 3)


def size_lots(capital=None, risk_pct=None, per_lot_risk=None, win_rate=None,
              payoff=None, vix=None, vix_baseline=None, extra_scale=None,
              max_lots=None) -> dict:
    """
    Vol-targeted fractional-Kelly lot sizing.

    per_lot_risk is the WORST-CASE rupee loss for one lot, for example the condor
    wing width times the lot size. Sizing against premium instead would understate
    the risk of the naked leg, which is the tail this whole ladder exists to cap.

    Returns every intermediate number, not just the answer, so a size can be
    argued with: lots, volScale, kellyFraction, extraScale, riskBudget, baseLots.
    """
    cap = _num_or(capital, DEFAULT_CAPITAL)
    rpct = _num_or(risk_pct, DEFAULT_RISK_PCT)
    per_lot = max(1.0, _num_or(per_lot_risk, 1.0))

    risk_budget = cap * rpct
    base_lots = math.floor(risk_budget / per_lot)

    kelly = half_kelly(DEFAULT_WIN_RATE if win_rate is None else win_rate,
                       DEFAULT_PAYOFF if payoff is None else payoff)
    scale = vol_target_scale(vix, DEFAULT_VIX_BASELINE if vix_baseline is None else vix_baseline)
    extra = 1.0 if extra_scale is None else float(extra_scale)

    raw = base_lots * kelly * scale * extra
    floor_lots = 1 if base_lots > 0 else 0
    cap_lots = _num_or(max_lots, DEFAULT_MAX_LOTS)
    lots = int(_clamp(max(floor_lots, _js_round(raw)), floor_lots, cap_lots))

    return {
        "lots": lots,
        "volScale": scale,
        "kellyFraction": _js_round(kelly, 3),
        "extraScale": extra,
        "riskBudget": int(_js_round(risk_budget)),
        "baseLots": base_lots,
        "perLotRisk": per_lot,
        "note": "vol-targeted half-Kelly. A missing VIX gives a neutral 1x scale, "
                "never zero lots — no VIX is not the same as a calm market.",
    }
