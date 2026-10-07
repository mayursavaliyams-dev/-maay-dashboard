"""
sizing.position_sizer — margin-aware, fractional-Kelly, IV-scaled lot sizing.

A faithful port of the Node bot's `position-sizer.js`, down to the numbers its
test suite pins. `tests/test_position_sizer_parity.py` carries the same
assertions, so a drift between the two implementations fails loudly.

TWO REALITIES THE EARLY BACKTESTS IGNORED

1. MARGIN. A naked NIFTY short strangle needs roughly Rs 1.3 lakh per lot of
   SPAN plus exposure margin, so a Rs 1 lakh account cannot hold even one lot.
   A defined-risk iron condor needs about its own max loss, roughly Rs 13-20k
   per lot. "5% of capital as premium" was fantasy; real sizing is margin-bound.

2. KELLY. Full Kelly maximises log growth and is far too aggressive for an
   undefined-risk seller. Use a FRACTION of it, and scale down further when IV
   is high, because that is when the moves that break a naked seller happen.

WHAT IT REFUSES TO DO

A condor's margin is `max_loss x lot_size x buffer`. Without a verified lot size
that number is fabricated, and it decides how many lots the engine trades. So an
unknown or trading-disabled instrument yields a REFUSAL carrying the reason, not
a guess. The lot comes from the Instrument Registry; there is no fallback.

SPAN margin is deliberately NOT in the registry. It is an exchange risk
parameter that changes daily, not broker contract metadata. It lives here, and
the result reports `marginSource` so a NIFTY-calibrated default applied to
another instrument is visible rather than hidden.
"""
from __future__ import annotations

import math
import os

from ..instruments import registry

__all__ = ["recommend", "kelly", "DEFAULTS"]


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    if raw is None or raw == "":
        return default
    try:
        v = float(raw)
    except (TypeError, ValueError):
        return default
    return v if math.isfinite(v) else default


def _env_int(name: str, default: int) -> int:
    return int(_env_float(name, float(default)))


# Read once at import, exactly as the Node module does.
DEFAULTS = {
    "marginPerLotStrangle": _env_float("SIZER_STRANGLE_MARGIN", 130000.0),  # Rs/lot SPAN+exposure (NIFTY)
    "condorMarginBuffer": 1.15,                                             # condor margin ~ maxLoss x buffer
    "marginUtilCap": _env_float("SIZER_MARGIN_UTIL", 0.6),                  # use <= 60% of capital as margin
    "kellyFraction": _env_float("SIZER_KELLY_FRACTION", 0.5),               # half-Kelly
    "ivScaleFloor": _env_float("SIZER_IV_SCALE_FLOOR", 0.4),                # at max IV, size -> 40%
    "maxLots": _env_int("SIZER_MAX_LOTS", 25),
    # No lotSize here, deliberately. It is resolved per instrument, from the registry.
}


def _js_round(x: float) -> int:
    """Math.round / toFixed(0): half away from zero, not Python's banker's rounding."""
    return math.floor(x + 0.5) if x >= 0 else math.ceil(x - 0.5)


def kelly(win_rate: float, avg_win: float, avg_loss: float) -> float:
    """
    Full-Kelly fraction for a bet with win probability W, average win and average loss.

        R  = |avgWin| / max(1, |avgLoss|)
        f* = W - (1 - W) / R,  clamped to [0, 1]

    The clamp is the safety: a negative edge gives a negative f*, which means
    "do not bet". It must never be read as a small positive size, and it must
    never become a short.
    """
    r = abs(float(avg_win)) / max(1.0, abs(float(avg_loss)))
    f = float(win_rate) - (1.0 - float(win_rate)) / r
    return max(0.0, min(1.0, f))


def _resolve_lot(inst, cfg: dict) -> tuple[int | None, str | None]:
    """Contract size for this call. cfg['lotSize'] is the explicit escape hatch."""
    raw = cfg.get("lotSize")
    if raw is not None:
        try:
            n = float(raw)
        except (TypeError, ValueError):
            n = 0.0
        if n > 0:
            return int(n), "cfg.lotSize"
    lot = registry.lot_size(inst)
    if lot:
        return lot, "instrument-registry"
    return None, None


def _strangle_margin(inst, cfg: dict) -> tuple[float, str]:
    """SPAN+exposure per strangle lot. Per-instrument env override, else the NIFTY default."""
    if inst:
        key = f"SIZER_STRANGLE_MARGIN_{str(inst).upper()}"
        raw = os.environ.get(key)
        if raw is not None and raw != "":
            try:
                n = float(raw)
            except (TypeError, ValueError):
                n = 0.0
            if math.isfinite(n) and n > 0:
                return n, f"env:{key}"
    return float(cfg["marginPerLotStrangle"]), "global default (calibrated for NIFTY)"


def recommend(capital: float = 0, structure: str = "STRANGLE", inst=None,
              max_loss_per_unit=None, win_rate=None, avg_win=None, avg_loss=None,
              iv_pct=None, cfg: dict | None = None) -> dict:
    """
    How many lots to actually trade, with every number that produced the answer.

    iv_pct is 0..1. A missing one defaults to 0.5, not 0: assuming the calmest
    possible regime would size UP on no information.
    """
    c = {**DEFAULTS, **(cfg or {})}
    structure = (structure or "STRANGLE").upper()
    inst_u = str(inst).upper() if inst else None

    lot, lot_source = _resolve_lot(inst_u, c)
    strangle_margin, margin_source = _strangle_margin(inst_u, c)

    if structure == "CONDOR" and not lot:
        return {
            "recommendedLots": 0, "maxLotsByMargin": 0, "marginPerLot": None,
            "fullKellyPct": 0, "fracKellyPct": 0, "ivScalePct": 0, "riskFractionPct": 0,
            "structure": structure, "inst": inst_u, "lotSize": None, "lotSource": None,
            "marginSource": None,
            "reason": (
                f"No verified contract size for {inst_u}: the Instrument Registry does not know it, "
                f"or it ships tradingEnabled:false. Condor margin depends on the lot size, so no "
                f"recommendation is possible. Set {inst_u}_TRADING_ENABLED=true to opt in."
                if inst_u else
                "No instrument supplied. Condor margin depends on the lot size, so no recommendation "
                "is possible. Pass `inst` (or cfg['lotSize'])."
            ),
        }

    if structure == "CONDOR":
        mlpu = 175.0 if max_loss_per_unit is None else float(max_loss_per_unit)
        margin_per_lot = max(12000.0, mlpu * lot * c["condorMarginBuffer"])
    else:
        margin_per_lot = strangle_margin

    affordable = (float(capital) or 0.0) * c["marginUtilCap"]
    max_lots_by_margin = math.floor(affordable / margin_per_lot)

    full_kelly = kelly(0.9 if win_rate is None else win_rate,
                       2900 if avg_win is None else avg_win,
                       -3500 if avg_loss is None else avg_loss)
    frac_kelly = max(0.0, min(1.0, full_kelly * c["kellyFraction"]))
    ivp = 0.5 if not isinstance(iv_pct, (int, float)) or isinstance(iv_pct, bool) else max(0.0, min(1.0, float(iv_pct)))
    iv_scale = 1.0 - (1.0 - c["ivScaleFloor"]) * ivp
    risk_fraction = frac_kelly * iv_scale

    # Floor: if a lot is affordable AND the edge is positive, trade at least one.
    # Fractional-Kelly rounding must not zero out a small but positive-expectancy book.
    min_lot = 1 if (max_lots_by_margin >= 1 and frac_kelly > 0) else 0
    lots = max(min_lot, math.floor(max_lots_by_margin * risk_fraction))
    lots = min(lots, int(c["maxLots"]), max_lots_by_margin)

    if max_lots_by_margin < 1:
        reason = (f"capital Rs {round(float(capital))} cannot fund 1 {structure} lot "
                  f"(margin ~Rs {round(margin_per_lot)}/lot @ {round(c['marginUtilCap'] * 100)}% util)")
        reason += " — use a CONDOR (far lower margin) or add capital." if structure == "STRANGLE" else "."
    else:
        reason = (f"{max_lots_by_margin} lot(s) affordable; half-Kelly {frac_kelly * 100:.0f}% x "
                  f"IV-scale {iv_scale * 100:.0f}% = {risk_fraction * 100:.0f}% -> {lots} lot(s).")

    return {
        "recommendedLots": lots,
        "maxLotsByMargin": max_lots_by_margin,
        "marginPerLot": round(margin_per_lot),
        "fullKellyPct": _js_round(full_kelly * 100),
        "fracKellyPct": _js_round(frac_kelly * 100),
        "ivScalePct": _js_round(iv_scale * 100),
        "riskFractionPct": _js_round(risk_fraction * 100),
        "structure": structure,
        "reason": reason,
        # Provenance: every sizing decision says where its numbers came from.
        "inst": inst_u,
        "lotSize": lot,
        "lotSource": lot_source,
        "marginSource": ("derived: maxLoss x lotSize x buffer" if structure == "CONDOR" else margin_source),
    }
