"""
scheduler — the only thing in this app that watches a clock.

Everything it decides is decided in `session.py`, which is pure. This file adds
the timer and nothing else, so the rules can be tested at 15:15 without waiting
until 15:15.

WHAT IT DOES, IN ORDER, ON EVERY TICK

    1. read the market state
    2. evaluate the daily-loss kill-switch
    3. if it is square-off time, flatten (paper) and stop
    4. otherwise, if the market is open AND the kill-switch is clear, tick the engine
    5. record what happened, including the reason for doing nothing

THE RULE THAT MATTERS MOST

A kill-switch that cannot be evaluated BLOCKS. `session.kill_switch` returns
`None` when it cannot read the day's P&L or the capital, and this scheduler
treats `None` exactly as it treats `True`. The alternative is that the layer's
own blind spot becomes the widest hole in it: an engine that keeps trading
because nobody could work out whether it had already lost the day's budget.

PAPER ONLY. `square_off` calls a callable the caller supplies. Nothing here
reaches a broker, and the connector's `place_order` is a stub that raises.
"""
from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import datetime

from . import session as S

log = logging.getLogger("antigravity-py.scheduler")

__all__ = ["TickDecision", "decide", "Scheduler"]


@dataclass(frozen=True)
class TickDecision:
    action: str          # SQUARE_OFF | RUN | HOLD
    reason: str
    detail: str
    phase: str
    kill: dict
    may_open_new: bool

    def as_dict(self) -> dict:
        return {
            "action": self.action, "reason": self.reason, "detail": self.detail,
            "phase": self.phase, "mayOpenNew": self.may_open_new, "killSwitch": self.kill,
        }


def decide(now: datetime | None, realised_pnl_today, capital, max_daily_loss_pct,
           holidays: set[str] | None = None) -> TickDecision:
    """
    What this tick should do. Pure: no clock, no I/O, no engine.

    Ordered so that squaring off happens even when the kill-switch has already
    fired — a breached budget is a reason to stop OPENING, never a reason to
    leave a position on overnight.
    """
    st = S.market_state(now, holidays)
    kill = S.kill_switch(realised_pnl_today, capital, max_daily_loss_pct)

    if not st.trading_day:
        return TickDecision("HOLD", "NOT_A_TRADING_DAY", f"{st.day} is not a trading day",
                            st.phase, kill, False)

    if S.square_off_due(now, holidays)["due"]:
        return TickDecision("SQUARE_OFF", "SQUARE_OFF_WINDOW",
                            "15:15-15:25 IST: flatten paper positions before the close",
                            st.phase, kill, False)

    if not st.in_hours:
        return TickDecision("HOLD", "OUTSIDE_MARKET_HOURS",
                            f"phase {st.phase}; the engine ticks only between 09:15 and 15:30 IST",
                            st.phase, kill, False)

    if kill["breached"] is None:
        # Unevaluable blocks. See the module docstring.
        return TickDecision("HOLD", "KILL_SWITCH_UNEVALUABLE",
                            f"{kill['detail']} — blocking, because an unevaluable limit is not a passed limit",
                            st.phase, kill, False)

    if kill["breached"]:
        return TickDecision("HOLD", "DAY_LOSS_LIMIT", kill["detail"], st.phase, kill, False)

    return TickDecision("RUN", "OK", "market open and within the day's loss budget",
                        st.phase, kill, st.may_open_new)


class Scheduler:
    """
    Wraps APScheduler, or falls back to a plain asyncio loop when APScheduler is
    not installed. The fallback exists so that the operational loop is never
    silently absent: a missing dependency must degrade loudly, not disable the
    only thing that squares off positions.
    """

    def __init__(self, on_tick, on_square_off, pnl_today, capital, max_daily_loss_pct,
                 interval_seconds: int = 60, holidays: set[str] | None = None,
                 now=None):
        self.on_tick = on_tick
        self.on_square_off = on_square_off
        self._pnl_today = pnl_today
        self._capital = capital
        self._max_daily_loss_pct = max_daily_loss_pct
        self.interval = max(5, int(interval_seconds))
        self.holidays = holidays or set()
        self._now = now
        self._sched = None
        self._task: asyncio.Task | None = None
        self.running = False
        self.ticks = 0
        self.last: dict | None = None
        self.history: list[dict] = []
        self.squared_off_on: set[str] = set()
        self.backend = "not started"

    def _call(self, fn):
        try:
            return fn() if callable(fn) else fn
        except Exception as e:                      # noqa: BLE001
            log.warning("scheduler input failed: %s", e)
            return None

    async def tick_once(self) -> dict:
        now = self._now() if callable(self._now) else None
        d = decide(now, self._call(self._pnl_today), self._call(self._capital),
                   self._call(self._max_daily_loss_pct), self.holidays)
        self.ticks += 1
        rec = {"n": self.ticks, **d.as_dict()}

        try:
            if d.action == "SQUARE_OFF":
                day = S.market_state(now, self.holidays).day
                if day in self.squared_off_on:
                    rec["action"] = "HOLD"
                    rec["reason"] = "ALREADY_SQUARED_OFF"
                    rec["detail"] = f"positions were already flattened on {day}"
                else:
                    out = self.on_square_off()
                    if asyncio.iscoroutine(out):
                        out = await out
                    self.squared_off_on.add(day)
                    rec["result"] = out
            elif d.action == "RUN":
                out = self.on_tick(d)
                if asyncio.iscoroutine(out):
                    out = await out
                rec["result"] = out
        except Exception as e:                      # noqa: BLE001
            # A failing tick must not kill the loop; the next one may succeed,
            # and a dead scheduler is how positions are left open overnight.
            log.exception("tick failed")
            rec["error"] = f"{type(e).__name__}: {e}"

        self.last = rec
        self.history.append(rec)
        del self.history[:-200]
        return rec

    async def _loop(self):
        while self.running:
            await self.tick_once()
            await asyncio.sleep(self.interval)

    def start(self) -> dict:
        if self.running:
            return self.status()
        self.running = True
        try:
            from apscheduler.schedulers.asyncio import AsyncIOScheduler
            self._sched = AsyncIOScheduler(timezone="Asia/Kolkata")
            self._sched.add_job(self.tick_once, "interval", seconds=self.interval,
                                id="market-tick", max_instances=1, coalesce=True)
            self._sched.start()
            self.backend = "apscheduler"
        except Exception as e:                      # noqa: BLE001
            log.warning("APScheduler unavailable (%s) — falling back to an asyncio loop", e)
            self.backend = f"asyncio fallback ({type(e).__name__})"
            self._task = asyncio.ensure_future(self._loop())
        log.info("scheduler started: %s, every %ss", self.backend, self.interval)
        return self.status()

    def shutdown(self) -> dict:
        self.running = False
        if self._sched is not None:
            try:
                self._sched.shutdown(wait=False)
            except Exception:                       # noqa: BLE001
                pass
            self._sched = None
        if self._task is not None:
            self._task.cancel()
            self._task = None
        return self.status()

    def status(self) -> dict:
        return {
            "running": self.running,
            "backend": self.backend,
            "intervalSeconds": self.interval,
            "ticks": self.ticks,
            "squaredOffOn": sorted(self.squared_off_on),
            "holidaysKnown": bool(self.holidays),
            "last": self.last,
            "rule": "an UNEVALUABLE kill-switch blocks exactly as a breached one does — "
                    "the layer's own blind spot must not become the widest hole in it",
        }
