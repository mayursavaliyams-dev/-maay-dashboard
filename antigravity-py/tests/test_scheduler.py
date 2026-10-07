"""
The operational loop's decisions, tested without a clock.

`decide()` is pure, so every branch is reachable at any time of day. The one
that matters most is the third state of the kill-switch: when it cannot be
evaluated, the tick must BLOCK, not run. A layer whose own blind spot lets
trading continue is worse than no layer.

Run: pytest tests/test_scheduler.py -q
"""
from __future__ import annotations

import asyncio
from datetime import datetime

import pytest

from app import scheduler as SC
from app.session import IST


def at(day: str, hh: int, mm: int) -> datetime:
    y, m, d = (int(x) for x in day.split("-"))
    return datetime(y, m, d, hh, mm, tzinfo=IST)


OK = dict(realised_pnl_today=-1000, capital=100000, max_daily_loss_pct=5)


# ── decide() ─────────────────────────────────────────────────────────────────
def test_weekend_holds():
    d = SC.decide(at("2026-09-19", 11, 0), **OK)
    assert d.action == "HOLD" and d.reason == "NOT_A_TRADING_DAY"


def test_outside_hours_holds():
    assert SC.decide(at("2026-09-14", 8, 0), **OK).reason == "OUTSIDE_MARKET_HOURS"
    assert SC.decide(at("2026-09-14", 16, 0), **OK).reason == "OUTSIDE_MARKET_HOURS"


def test_open_and_within_budget_runs():
    d = SC.decide(at("2026-09-14", 10, 0), **OK)
    assert d.action == "RUN" and d.reason == "OK" and d.may_open_new is True


def test_late_session_runs_but_opens_nothing_new():
    d = SC.decide(at("2026-09-14", 15, 5), **OK)
    assert d.action == "RUN" and d.may_open_new is False


def test_breached_budget_holds():
    d = SC.decide(at("2026-09-14", 10, 0), realised_pnl_today=-6000,
                  capital=100000, max_daily_loss_pct=5)
    assert d.action == "HOLD" and d.reason == "DAY_LOSS_LIMIT"
    assert d.kill["breached"] is True


def test_an_unevaluable_kill_switch_blocks_exactly_like_a_breached_one():
    """The whole point. 'I cannot tell' must never read as 'carry on'."""
    d = SC.decide(at("2026-09-14", 10, 0), realised_pnl_today=None,
                  capital=100000, max_daily_loss_pct=5)
    assert d.action == "HOLD"
    assert d.reason == "KILL_SWITCH_UNEVALUABLE"
    assert d.kill["breached"] is None
    assert "not a passed limit" in d.detail


def test_square_off_fires_even_when_the_budget_is_already_breached():
    """
    A breached budget stops OPENING. It is never a reason to leave a short
    option position on overnight.
    """
    d = SC.decide(at("2026-09-14", 15, 20), realised_pnl_today=-99999,
                  capital=100000, max_daily_loss_pct=5)
    assert d.action == "SQUARE_OFF"


def test_square_off_fires_even_when_the_kill_switch_is_unevaluable():
    d = SC.decide(at("2026-09-14", 15, 20), realised_pnl_today=None,
                  capital=None, max_daily_loss_pct=5)
    assert d.action == "SQUARE_OFF"


# ── the loop ─────────────────────────────────────────────────────────────────
def _sched(now, on_tick=None, on_square_off=None, **kw):
    calls = {"tick": 0, "flat": 0}

    def _tick(_d):
        calls["tick"] += 1
        return "ticked"

    def _flat():
        calls["flat"] += 1
        return "flattened"

    s = SC.Scheduler(
        on_tick=on_tick or _tick,
        on_square_off=on_square_off or _flat,
        pnl_today=kw.get("pnl", -1000),
        capital=kw.get("capital", 100000),
        max_daily_loss_pct=kw.get("pct", 5),
        now=lambda: now,
    )
    return s, calls


def test_tick_runs_the_engine_when_open():
    s, calls = _sched(at("2026-09-14", 10, 0))
    rec = asyncio.run(s.tick_once())
    assert rec["action"] == "RUN" and rec["result"] == "ticked" and calls["tick"] == 1


def test_square_off_happens_once_per_day():
    s, calls = _sched(at("2026-09-14", 15, 20))
    first = asyncio.run(s.tick_once())
    second = asyncio.run(s.tick_once())
    assert first["action"] == "SQUARE_OFF" and calls["flat"] == 1
    assert second["reason"] == "ALREADY_SQUARED_OFF", "flattening twice is not idempotent in a real book"
    assert calls["flat"] == 1
    assert s.status()["squaredOffOn"] == ["2026-09-14"]


def test_a_failing_tick_is_recorded_and_does_not_kill_the_loop():
    def boom(_d):
        raise RuntimeError("engine exploded")

    s, _ = _sched(at("2026-09-14", 10, 0), on_tick=boom)
    rec = asyncio.run(s.tick_once())
    assert "RuntimeError: engine exploded" in rec["error"]
    nxt = asyncio.run(s.tick_once())
    assert nxt["n"] == 2, "the next tick still runs — a dead scheduler leaves positions open overnight"


def test_a_failing_input_does_not_crash_the_tick_and_blocks_instead():
    def bad_pnl():
        raise RuntimeError("ledger unreadable")

    s = SC.Scheduler(on_tick=lambda d: "ticked", on_square_off=lambda: "flat",
                     pnl_today=bad_pnl, capital=100000, max_daily_loss_pct=5,
                     now=lambda: at("2026-09-14", 10, 0))
    rec = asyncio.run(s.tick_once())
    assert rec["action"] == "HOLD" and rec["reason"] == "KILL_SWITCH_UNEVALUABLE"


def test_status_states_the_blocking_rule():
    s, _ = _sched(at("2026-09-14", 10, 0))
    assert "widest hole" in s.status()["rule"]
    assert s.status()["running"] is False and s.status()["ticks"] == 0
