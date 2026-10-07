"""
Locks the Python strangle backtest to the Node-validated numbers.

WHY THIS FILE NOW NAMES A WINDOW
--------------------------------
It used to call `load_days()` with no bounds and assert 129 trades / Rs 441,104.
That passed while `bt-data/bhav/` held exactly the 600 files the Node result was
generated from. The archive has since grown to 2,959 files (2014-09-01 ..
2026-09-01), so "every file on disk" silently became a different, twelve-year
experiment: 446 trades and Rs 90.8 lakh. The assertions then failed, and the
failure looked like a maths drift when it was a DATASET drift.

The fix is not to update the numbers — that would be bending the test to the
code. It is to say which 600 days the measurement describes, which the Node
result file recorded all along:

    result-strangle-costs.json -> { "days": 600, "range": ["2024-01-08", "2026-06-17"] }

A measurement that does not name its window cannot be checked later, and this
suite is the thing that checks it. The full-archive figure is kept below as its
own, separate measurement, because it is a real result about a different period
and deleting it would hide that the edge is period-dependent.

Skips when the bhavcopy isn't present (it is large and gitignored).
"""
from __future__ import annotations

import json
import os

import pytest

from app.backtest.bhav import BHAV, load_days
from app.backtest.strangle import run_strangle, round_trip_charges

_HAS_DATA = os.path.isdir(BHAV) and len([f for f in os.listdir(BHAV) if f.endswith(".csv")]) > 100

# The window the Node numbers were generated over, taken from the result file
# that carries them. Any change to these two dates changes what is being
# measured, so they are named here rather than implied by a directory listing.
WINDOW_START = "2024-01-08"
WINDOW_END = "2026-06-17"
WINDOW_DAYS = 600

_RESULT_JSON = os.path.join(os.path.dirname(__file__), "..", "data", "bt-strangle-costs.json")


def _window_days():
    return load_days(start=WINDOW_START, end=WINDOW_END)


@pytest.mark.skipif(not _HAS_DATA, reason="bhavcopy data not present")
def test_the_window_matches_the_node_result_file():
    """The dates above must be the ones the Node result actually used."""
    with open(_RESULT_JSON, encoding="utf-8") as f:
        j = json.load(f)
    assert j["range"] == [WINDOW_START, WINDOW_END], "this suite and the Node result disagree about the window"
    assert j["days"] == WINDOW_DAYS
    assert len(_window_days()) == WINDOW_DAYS, "the archive no longer yields the 600 days the result was built on"


@pytest.mark.skipif(not _HAS_DATA, reason="bhavcopy data not present")
def test_strangle_matches_node_validated():
    r = run_strangle(_window_days(), 0.0)
    # Exact Node result-strangle-costs.json @ slip 0
    assert r["trades"] == 129
    assert r["winPct"] == 91
    assert r["net"] == 441104
    assert r["final"] == 541104
    assert r["maxDDpct"] == 5.9


@pytest.mark.skipif(not _HAS_DATA, reason="bhavcopy data not present")
def test_edge_survives_3pct_slippage():
    r = run_strangle(_window_days(), 0.03)
    assert r["net"] > 0           # still profitable net of heavy slippage
    assert r["net"] == 314069     # exact Node parity


@pytest.mark.skipif(not _HAS_DATA, reason="bhavcopy data not present")
def test_regime_filter_matches_node_and_iv_gate_helps():
    from app.backtest.regime import evaluate
    res = evaluate(_window_days())
    assert res["posVrpPct"] == 87
    by_name = {r["name"]: r for r in res["results"]}
    base = by_name["NO FILTER (baseline)"]
    iv50 = by_name["IV percentile > 50%"]
    # exact Node parity
    assert base["trades"] == 129 and base["net"] == 407051 and base["netPerTrade"] == 3155
    assert iv50["net"] == 627586 and iv50["netPerTrade"] == 5457
    # the engine's IV-percentile gate is data-justified: better net per trade
    assert iv50["netPerTrade"] > base["netPerTrade"]


# ── the loader must survive a malformed file ─────────────────────────────────
@pytest.mark.skipif(not _HAS_DATA, reason="bhavcopy data not present")
def test_a_file_with_no_underlying_is_skipped_not_fatal():
    """
    MEASURED 2026-09-16: 10 of 2,959 bhavcopy files carry an empty underlying
    column on EVERY row. Reading it from row 0 alone raised ValueError out of
    load_day and took down the whole sweep — one bad file stopping twelve years
    of data. Those days are now skipped, and the rest load.
    """
    all_days = load_days()
    assert len(all_days) > 2900, "the full archive must load despite the malformed files"
    assert all(d["underlying"] > 0 for d in all_days), "a skipped day must never appear with a spot of 0"


@pytest.mark.skipif(not _HAS_DATA, reason="bhavcopy data not present")
def test_the_window_is_a_strict_subset_of_the_archive():
    """The archive is far larger than the measured window, and that is the point."""
    assert len(load_days()) > len(_window_days()) * 4


# ── the full archive: a different period, reported rather than hidden ────────
@pytest.mark.skipif(not _HAS_DATA, reason="bhavcopy data not present")
def test_full_archive_is_also_profitable_but_is_not_the_pinned_result():
    """
    Twelve years rather than 600 days. This is NOT the validated number and must
    never be substituted for it: it covers regimes the strategy was never tested
    against, at a resolution (daily bhavcopy) that flatters a seller. It is
    asserted only loosely — direction, not magnitude — so that a catastrophic
    regression still fails while normal data growth does not.
    """
    r = run_strangle(load_days(), 0.0)
    assert r["trades"] > 400
    assert r["net"] > 0
    assert r["winPct"] >= 80


def test_charges_match_node_formula():
    # entry(buy) 100, exit(sell) 120, qty 75 — mirror of charges.js roundTripCharges
    c = round_trip_charges(100, 120, 75)
    buy, sell = 100 * 75, 120 * 75
    expected = round(
        40 + sell * 0.001 + (buy + sell) * 0.0003503 + (buy + sell) * 0.000001
        + buy * 0.00003 + (40 + (buy + sell) * 0.0003503 + (buy + sell) * 0.000001) * 0.18, 2)
    assert c == expected
