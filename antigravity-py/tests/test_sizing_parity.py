"""
Sizing parity — the Python sizers must reproduce the Node sizers exactly.

Every assertion here mirrors one in the Node suite (`test/position-sizer.test.js`
and `test/vix-kelly-sizer.test.js`). Two implementations of one sizing rule can
drift silently, and the drift would not show up as an error: it would show up as
a different number of lots, which looks like a decision rather than a bug.

Run: pytest tests/test_sizing_parity.py -q
"""
from __future__ import annotations

import os

import pytest

from app.instruments import registry
from app.sizing import position_sizer as S
from app.sizing import vix_kelly as V

STATS = {"win_rate": 0.9, "avg_win": 2900, "avg_loss": -3500}


def condor(**kw):
    base = {"structure": "CONDOR", "max_loss_per_unit": 175, "iv_pct": 0.5, **STATS}
    base.update(kw)
    return S.recommend(**base)


# ── the registry is what makes the sizer fail closed ─────────────────────────
def test_registry_lots_are_broker_verified():
    assert registry.lot_size("NIFTY") == 65
    assert registry.lot_size("BANKNIFTY") == 30
    assert registry.lot_size("SENSEX") == 20


def test_registry_refuses_instruments_that_ship_disabled():
    # The metadata exists; the permission does not. Both answers are None, which
    # is the point: a catalogued instrument is not an approved one.
    assert registry.lot_size("FINNIFTY") is None
    assert registry.lot_size("MIDCPNIFTY") is None
    assert registry.lot_size("NIFTYNEXT50") is None
    assert registry.record("FINNIFTY").lot_size == 60   # the data is still there
    assert registry.record("MIDCPNIFTY").strike_interval == 25


def test_trading_enabled_is_an_explicit_opt_in():
    env = {"FINNIFTY_TRADING_ENABLED": "true"}
    assert registry.is_trading_enabled("FINNIFTY", env) is True
    assert registry.lot_size("FINNIFTY", env) == 60
    assert registry.is_trading_enabled("FINNIFTY", {"FINNIFTY_TRADING_ENABLED": "yes"}) is False


# ── DEFAULTS ─────────────────────────────────────────────────────────────────
def test_defaults_match_node():
    D = S.DEFAULTS
    assert "lotSize" not in D, "no global lot size: it is resolved per instrument"
    assert D["marginPerLotStrangle"] == 130000
    assert D["condorMarginBuffer"] == 1.15 and D["marginUtilCap"] == 0.6
    assert D["kellyFraction"] == 0.5 and D["ivScaleFloor"] == 0.4 and D["maxLots"] == 25


# ── Kelly ────────────────────────────────────────────────────────────────────
def test_kelly_clamps_at_both_ends():
    assert S.kelly(0.5, 100, -100) == 0, "a 50/50 bet at 1:1 has zero edge"
    assert S.kelly(0.1, 100, -100) == 0, "a negative edge clamps to 0, never a short bet"
    assert S.kelly(1, 100, -100) == 1, "a certain win clamps to 1, never above"
    assert S.kelly(0.9, 5000, 0) > 0, "a zero average loss must not divide by zero"
    assert S.kelly(0.9, -2900, -3500) >= 0, "a negative avgWin cannot produce a negative fraction"


# ── the machinery, on correct margins ────────────────────────────────────────
def test_nifty_condor_at_one_lakh():
    r = condor(inst="NIFTY", capital=100000)
    assert r["lotSize"] == 65 and r["lotSource"] == "instrument-registry"
    assert r["maxLotsByMargin"] == 4, "Rs 60,000 / Rs 13,081 = 4 lots affordable"
    assert r["fullKellyPct"] == 78 and r["fracKellyPct"] == 39
    assert r["ivScalePct"] == 70 and r["riskFractionPct"] == 27
    assert r["recommendedLots"] == 1
    assert r["marginSource"] == "derived: maxLoss x lotSize x buffer"


def test_sensex_condor_hits_the_margin_floor():
    r = condor(inst="SENSEX", capital=1000000)
    assert r["lotSize"] == 20
    assert r["marginPerLot"] == 12000, "lot 20 floors at Rs 12,000, not Rs 15,094"
    n = condor(inst="NIFTY", capital=1000000)
    assert n["marginPerLot"] != r["marginPerLot"], "two instruments must not share one margin"


def test_condor_margin_floor():
    assert condor(inst="NIFTY", capital=1000000, max_loss_per_unit=1)["marginPerLot"] == 12000


# ── IV scaling ───────────────────────────────────────────────────────────────
def test_iv_scale_is_linear_to_the_floor_and_clamped():
    at = lambda iv: condor(inst="NIFTY", capital=5000000, iv_pct=iv)  # noqa: E731
    assert at(0)["ivScalePct"] == 100 and at(1)["ivScalePct"] == 40 and at(0.5)["ivScalePct"] == 70
    assert at(-5)["ivScalePct"] == 100 and at(99)["ivScalePct"] == 40, "ivPct is clamped to [0,1]"


def test_missing_iv_defaults_to_the_middle_not_the_calmest():
    r = S.recommend(structure="CONDOR", inst="NIFTY", capital=5000000, max_loss_per_unit=175, **STATS)
    assert r["ivScalePct"] == 70, "a missing ivPct is 0.5, not 0 — no information must not size UP"


def test_higher_iv_gives_strictly_fewer_lots_below_the_cap():
    small = lambda iv: condor(inst="NIFTY", capital=500000, iv_pct=iv)  # noqa: E731
    assert small(1)["recommendedLots"] < small(0)["recommendedLots"]


# ── caps, and the no-edge path ───────────────────────────────────────────────
def test_lots_are_capped_and_never_exceed_margin():
    r = condor(inst="NIFTY", capital=100000000, win_rate=0.95, avg_win=5000, avg_loss=-1000, iv_pct=0)
    assert r["recommendedLots"] == 25
    assert r["recommendedLots"] <= r["maxLotsByMargin"]


def test_negative_edge_trades_nothing():
    z = condor(inst="NIFTY", capital=5000000, win_rate=0.3, avg_win=100, avg_loss=-100)
    assert z["fracKellyPct"] == 0 and z["recommendedLots"] == 0, "the min-lot floor must not fire"


# ── STRANGLE: no lot needed, but the margin is a NIFTY figure and says so ────
def test_strangle_margin_and_its_provenance():
    r = S.recommend(inst="NIFTY", capital=100000, structure="STRANGLE", iv_pct=0.5, **STATS)
    assert r["marginPerLot"] == 130000
    assert "global default" in r["marginSource"] and "NIFTY" in r["marginSource"]
    assert r["maxLotsByMargin"] == 0 and r["recommendedLots"] == 0
    assert "cannot fund 1 STRANGLE lot" in r["reason"] and "use a CONDOR" in r["reason"]


def test_strangle_needs_no_lot_size():
    r = S.recommend(capital=100000, structure="STRANGLE", iv_pct=0.5, **STATS)
    assert r["recommendedLots"] == 0 and r["marginPerLot"] == 130000
    assert r["lotSize"] is None, "it reports no lot rather than pretending to have one"


def test_per_instrument_margin_override(monkeypatch):
    monkeypatch.setenv("SIZER_STRANGLE_MARGIN_SENSEX", "90000")
    sx = S.recommend(inst="SENSEX", capital=1000000, structure="STRANGLE", iv_pct=0.5, **STATS)
    assert sx["marginPerLot"] == 90000
    assert sx["marginSource"] == "env:SIZER_STRANGLE_MARGIN_SENSEX"
    nf = S.recommend(inst="NIFTY", capital=1000000, structure="STRANGLE", iv_pct=0.5, **STATS)
    assert nf["marginPerLot"] == 130000, "an override must not leak to another instrument"


# ── refusals ─────────────────────────────────────────────────────────────────
def test_condor_without_an_instrument_refuses():
    r = S.recommend(structure="CONDOR", capital=1000000, max_loss_per_unit=175, **STATS)
    assert r["recommendedLots"] == 0 and r["marginPerLot"] is None
    assert "No instrument supplied" in r["reason"]


def test_condor_on_a_disabled_instrument_refuses_and_says_how_to_opt_in():
    r = condor(inst="FINNIFTY", capital=1000000)
    assert r["recommendedLots"] == 0
    assert "FINNIFTY_TRADING_ENABLED=true" in r["reason"]
    assert r["lotSize"] is None and r["lotSource"] is None, "no lot is fabricated for a refusal"


def test_cfg_lot_size_is_an_explicit_escape_hatch():
    r = condor(inst="NIFTY", capital=1000000, cfg={"lotSize": 20})
    assert r["lotSize"] == 20 and r["lotSource"] == "cfg.lotSize"
    r2 = condor(capital=1000000, cfg={"lotSize": 50})
    assert r2["lotSource"] == "cfg.lotSize", "cfg.lotSize alone is enough — no inst required"


# ── shape ────────────────────────────────────────────────────────────────────
def test_output_shape_and_degenerate_inputs():
    r = condor(inst="NIFTY", capital=100000)
    for k in ("recommendedLots", "maxLotsByMargin", "marginPerLot", "fullKellyPct",
              "fracKellyPct", "ivScalePct", "riskFractionPct", "structure", "reason",
              "inst", "lotSize", "lotSource", "marginSource"):
        assert k in r, f"missing field {k}"
    assert isinstance(r["recommendedLots"], int) and r["recommendedLots"] >= 0
    assert S.recommend()["recommendedLots"] == 0, "recommend() must not throw"
    assert S.recommend(capital=0, structure="STRANGLE")["recommendedLots"] == 0
    assert condor(inst="NIFTY", capital=0)["recommendedLots"] == 0


def test_zero_drift_between_sizer_and_registry():
    for i in ("NIFTY", "BANKNIFTY", "SENSEX"):
        assert condor(inst=i, capital=1000000)["lotSize"] == registry.lot_size(i)


def test_no_hardcoded_lot_literal_in_the_sizer():
    import pathlib, re
    src = pathlib.Path(S.__file__).read_text(encoding="utf-8")
    code = re.sub(r'"""[\s\S]*?"""', "", src)
    code = "\n".join(ln for ln in code.split("\n") if not ln.strip().startswith("#"))
    assert not re.search(r"lot_size\s*=\s*\d+", code), "no lot size literal may survive in code"
    assert "from ..instruments import registry" in src


# ── VIX-targeted Kelly ───────────────────────────────────────────────────────
def test_vol_target_scale():
    assert V.vol_target_scale(14, 14) == pytest.approx(1, abs=1e-6)
    assert V.vol_target_scale(28, 14) == pytest.approx(0.5, abs=1e-6)
    assert V.vol_target_scale(7, 14) <= 1.5, "very low VIX is capped"
    assert V.vol_target_scale(60, 14) >= 0.4, "very high VIX is floored"


def test_missing_vix_is_neutral_not_zero():
    # No VIX is not the same as a calm market, and it is not the same as danger.
    assert V.vol_target_scale(0, 14) == 1
    assert V.vol_target_scale(None, 14) == 1


def test_half_kelly_bounds():
    assert V.half_kelly(0.5, 1) == 0, "no edge -> 0"
    k = V.half_kelly(0.84, 0.86)
    assert 0 < k <= 0.5, "the selling edge is positive and capped at half Kelly"


def test_size_lots_shrinks_as_vix_rises():
    base = dict(capital=700000, risk_pct=0.05, per_lot_risk=5000, vix_baseline=14, max_lots=20)
    calm = V.size_lots(vix=12, **base)
    stormy = V.size_lots(vix=28, **base)
    assert calm["lots"] >= stormy["lots"]
    assert stormy["volScale"] < calm["volScale"]
    assert calm["lots"] >= 1
    assert calm["riskBudget"] == 35000, "risk budget = capital x riskPct"


def test_extra_scale_reduces():
    full = V.size_lots(capital=700000, risk_pct=0.05, per_lot_risk=3000, vix=14, extra_scale=1, max_lots=50)
    red = V.size_lots(capital=700000, risk_pct=0.05, per_lot_risk=3000, vix=14, extra_scale=0.5, max_lots=50)
    assert red["lots"] <= full["lots"] and red["extraScale"] == 0.5


def test_cap_and_unaffordable():
    capped = V.size_lots(capital=100000000, risk_pct=0.5, per_lot_risk=1000, vix=14, max_lots=8)
    assert capped["lots"] == 8
    broke = V.size_lots(capital=5000, risk_pct=0.01, per_lot_risk=50000, vix=14)
    assert broke["lots"] == 0 and broke["baseLots"] == 0, "cannot afford a lot -> 0, honestly"


def test_size_lots_without_vix_still_sizes():
    r = V.size_lots(capital=700000, risk_pct=0.05, per_lot_risk=5000)
    assert r["volScale"] == 1 and r["lots"] >= 1
