"""
The market clock, the square-off window, the kill-switch, and config precedence.

Every one of these is a decision that will be made while nobody is watching, so
each is a pure function here and each is tested against a FIXED timestamp rather
than the wall clock. A scheduler test that waits for 15:15 is a test that runs
once a day.

Run: pytest tests/test_session_and_overrides.py -q
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

import pytest

from app import session as S
from app.overrides import Overrides, DEFAULTS

IST = S.IST

# 2026-09-14 is a Monday; 09-19 a Saturday. Fixed, so the suite does not depend
# on the day it happens to run.
def at(day: str, hh: int, mm: int) -> datetime:
    y, m, d = (int(x) for x in day.split("-"))
    return datetime(y, m, d, hh, mm, tzinfo=IST)


# ── the clock ────────────────────────────────────────────────────────────────
def test_weekend_is_closed():
    st = S.market_state(at("2026-09-19", 11, 0))
    assert st.phase == "CLOSED" and st.trading_day is False
    assert st.in_hours is False and st.may_open_new is False


def test_phases_across_a_trading_day():
    assert S.market_state(at("2026-09-14", 8, 0)).phase == "PRE_OPEN"
    assert S.market_state(at("2026-09-14", 9, 15)).phase == "OPEN"
    assert S.market_state(at("2026-09-14", 10, 0)).phase == "OPEN"
    assert S.market_state(at("2026-09-14", 15, 20)).phase == "SQUARE_OFF"
    assert S.market_state(at("2026-09-14", 15, 30)).phase == "POST_CLOSE"
    assert S.market_state(at("2026-09-14", 16, 0)).phase == "POST_CLOSE"


def test_in_hours_covers_the_square_off_window():
    assert S.market_state(at("2026-09-14", 10, 0)).in_hours is True
    assert S.market_state(at("2026-09-14", 15, 20)).in_hours is True, "still in hours while flattening"
    assert S.market_state(at("2026-09-14", 15, 35)).in_hours is False


def test_no_new_entry_in_the_last_half_hour():
    """Opening at 15:05 what must be closed by 15:25 is not a trade, it is a fee."""
    assert S.market_state(at("2026-09-14", 14, 59)).may_open_new is True
    assert S.market_state(at("2026-09-14", 15, 0)).may_open_new is False
    assert S.market_state(at("2026-09-14", 15, 20)).may_open_new is False


def test_a_holiday_is_closed_but_only_when_the_list_is_known():
    d = at("2026-09-14", 11, 0)
    assert S.market_state(d).phase == "OPEN", "with no holiday list a weekday reads as open"
    assert S.market_state(d).holidays_known is False
    assert S.market_state(d).as_dict()["note"] is not None, "and it SAYS the list is missing"
    st = S.market_state(d, holidays={"2026-09-14"})
    assert st.phase == "CLOSED" and st.holidays_known is True
    assert st.as_dict()["note"] is None


def test_a_naive_timestamp_is_refused_not_assumed():
    with pytest.raises(ValueError):
        S.market_state(datetime(2026, 9, 14, 11, 0))


def test_a_non_ist_timestamp_is_converted_not_rejected():
    utc = datetime(2026, 9, 14, 5, 30, tzinfo=timezone.utc)   # 11:00 IST
    assert S.market_state(utc).phase == "OPEN"
    assert S.market_state(utc).minutes == 11 * 60


# ── square-off ───────────────────────────────────────────────────────────────
def test_square_off_is_a_window_not_an_instant():
    assert S.square_off_due(at("2026-09-14", 15, 14))["due"] is False
    assert S.square_off_due(at("2026-09-14", 15, 15))["due"] is True
    assert S.square_off_due(at("2026-09-14", 15, 25))["due"] is True
    assert S.square_off_due(at("2026-09-14", 15, 26))["due"] is False, "past the window, do not fire at 15:29"
    assert S.square_off_due(at("2026-09-19", 15, 20))["due"] is False, "not on a Saturday"


# ── the kill-switch ──────────────────────────────────────────────────────────
def test_kill_switch_breaches_at_the_budget():
    r = S.kill_switch(-6000, 100000, 5)
    assert r["breached"] is True and r["reason"] == "DAY_LOSS_LIMIT"
    assert r["lossBudget"] == 5000 and r["lossSoFar"] == 6000


def test_kill_switch_at_exactly_the_budget_breaches():
    assert S.kill_switch(-5000, 100000, 5)["breached"] is True, "at the limit IS the limit"


def test_kill_switch_within_budget_and_in_profit():
    assert S.kill_switch(-4000, 100000, 5)["breached"] is False
    p = S.kill_switch(+10000, 100000, 5)
    assert p["breached"] is False and p["lossSoFar"] == 0, "a profit is not a small loss"


@pytest.mark.parametrize("pnl,cap,pct", [
    (None, 100000, 5),      # no P&L
    (-6000, None, 5),       # no capital
    (-6000, 0, 5),          # zero capital
    (-6000, 100000, None),  # no limit
    (-6000, 100000, 0),     # a zero limit is not a limit
    ("n/a", 100000, 5),     # unparseable
])
def test_kill_switch_returns_none_when_it_cannot_evaluate(pnl, cap, pct):
    """
    None is a THIRD answer. Reporting 'not breached' when the P&L is unknown is
    the reading that keeps trading, which is the one failure this must not have.
    """
    r = S.kill_switch(pnl, cap, pct)
    assert r["breached"] is None and r["reason"] == "UNEVALUABLE"
    assert r["breached"] is not False


def test_kill_switch_measures_realised_only():
    assert "REALISED only" in S.kill_switch(-1, 100000, 5)["measures"]


# ── config precedence ────────────────────────────────────────────────────────
def _write(tmp_path, obj):
    f = tmp_path / "config-overrides.json"
    f.write_text(json.dumps(obj), encoding="utf-8")
    return f


def test_the_file_wins_over_the_environment(tmp_path):
    """
    The reverse of the usual order, deliberately: a deploy or a stale .env must
    not silently re-enable an engine somebody switched off.
    """
    f = _write(tmp_path, {"STRANGLE_ENGINE_ENABLED": False})
    o = Overrides(file=f, env={"STRANGLE_ENGINE_ENABLED": "true"})
    r = o.resolve("STRANGLE_ENGINE_ENABLED")
    assert r["value"] is False and r["source"] == "config-overrides.json"


def test_the_environment_wins_over_the_default(tmp_path):
    o = Overrides(file=tmp_path / "absent.json", env={"STRANGLE_CAPITAL": "250000"})
    r = o.resolve("STRANGLE_CAPITAL")
    assert r["value"] == 250000.0 and r["source"] == "environment"


def test_the_default_is_the_last_resort(tmp_path):
    o = Overrides(file=tmp_path / "absent.json", env={})
    r = o.resolve("MAX_DAILY_LOSS_PERCENT")
    assert r["value"] == DEFAULTS["MAX_DAILY_LOSS_PERCENT"] and r["source"] == "built-in default"


def test_an_absent_file_is_normal_and_a_corrupt_one_is_not(tmp_path):
    absent = Overrides(file=tmp_path / "absent.json", env={})
    assert absent.status()["fileExists"] is False
    assert absent.status()["fileReadable"] is True, "absent is not unreadable"
    assert absent.file_error is None

    bad = tmp_path / "config-overrides.json"
    bad.write_text("{nope", encoding="utf-8")
    broken = Overrides(file=bad, env={})
    st = broken.status()
    assert st["fileReadable"] is False and st["fileError"]
    assert "not an empty one" in st["note"], "an unreadable file must not read as an empty one"
    assert broken.get("STRANGLE_ENGINE_ENABLED") is DEFAULTS["STRANGLE_ENGINE_ENABLED"]


def test_an_unparseable_value_is_refused_and_named(tmp_path):
    f = _write(tmp_path, {"MAX_DAILY_LOSS_PERCENT": "five percent"})
    o = Overrides(file=f, env={})
    r = o.resolve("MAX_DAILY_LOSS_PERCENT")
    assert r["value"] == DEFAULTS["MAX_DAILY_LOSS_PERCENT"]
    assert r["source"] == "built-in default"
    assert "will not coerce" in r["refused"], "a limit that will not parse must be reported, not silently dropped"
    assert o.status()["refused"], "and it must appear in the status"


@pytest.mark.parametrize("raw,want", [
    (True, True), ("true", True), ("1", True), ("yes", True), ("on", True),
    (False, False), ("false", False), ("0", False), ("no", False), ("off", False),
])
def test_boolean_coercion(tmp_path, raw, want):
    f = _write(tmp_path, {"STRANGLE_ENGINE_ENABLED": raw})
    assert Overrides(file=f, env={}).get("STRANGLE_ENGINE_ENABLED") is want


def test_an_ambiguous_boolean_is_refused_not_guessed(tmp_path):
    f = _write(tmp_path, {"STRANGLE_ENGINE_ENABLED": "maybe"})
    o = Overrides(file=f, env={})
    r = o.resolve("STRANGLE_ENGINE_ENABLED")
    assert r["value"] is DEFAULTS["STRANGLE_ENGINE_ENABLED"] and r["refused"]


def test_status_states_the_precedence_and_the_reason(tmp_path):
    st = Overrides(file=tmp_path / "absent.json", env={}).status()
    assert st["precedence"] == ["config-overrides.json", "environment", "built-in default"]
    assert "switched off" in st["why"]
    assert {r["key"] for r in st["values"]} == set(DEFAULTS)
