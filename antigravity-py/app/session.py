"""
session — the market clock, the square-off window, and the daily-loss kill-switch.

Every decision in this module is a PURE FUNCTION of a timestamp and some numbers.
The scheduler that calls them on a timer lives in `scheduler.py`; nothing here
reads a clock of its own, so all of it is testable without waiting for 15:15.

THE THREE RULES THE SPECIFICATION ASKS FOR

1. Trade only inside market hours (09:15-15:30 IST, weekdays).
2. Square off automatically between 15:15 and 15:25 IST — before the close, not
   at it, because a market order at 15:29 on an illiquid strike is how a good
   day becomes a bad one.
3. A DAILY-LOSS KILL-SWITCH, not merely an end-of-day exit. The specification
   calls this out separately and it is right to: squaring off at 15:15 does
   nothing about a position that has already lost more than the day's budget by
   11:00. The kill-switch stops new entries the moment the loss is breached.

WHY `None` APPEARS SO OFTEN BELOW

"I cannot tell" is a third answer beside yes and no. A kill-switch that cannot
read the day's profit and loss must not report "not breached" — that is the
reading that keeps trading. It reports that it could not evaluate, and the
caller is expected to treat that as a stop.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

__all__ = [
    "IST", "MarketState", "market_state", "is_trading_day",
    "square_off_due", "kill_switch",
    "OPEN_MIN", "CLOSE_MIN", "SQUARE_OFF_FROM_MIN", "SQUARE_OFF_TO_MIN",
]

IST = timezone(timedelta(hours=5, minutes=30))

OPEN_MIN = 9 * 60 + 15            # 09:15
CLOSE_MIN = 15 * 60 + 30          # 15:30
SQUARE_OFF_FROM_MIN = 15 * 60 + 15  # 15:15
SQUARE_OFF_TO_MIN = 15 * 60 + 25    # 15:25
NO_NEW_ENTRY_MIN = 15 * 60         # 15:00 — do not open what must be closed in 15 minutes


def _ist(now: datetime | None = None) -> datetime:
    if now is None:
        return datetime.now(IST)
    if now.tzinfo is None:
        raise ValueError("a naive datetime has no timezone; pass an aware one, or None for now")
    return now.astimezone(IST)


def _minutes(d: datetime) -> int:
    return d.hour * 60 + d.minute


def is_trading_day(now: datetime | None = None, holidays: set[str] | None = None) -> bool:
    """
    Weekday, and not a listed holiday.

    Exchange holidays are NOT known to this module. An empty holiday set means
    every weekday counts as a trading day, which is why `market_state` reports
    `holidays_known: False` — a quiet day would otherwise be indistinguishable
    from a day the exchange was shut.
    """
    d = _ist(now)
    if d.weekday() >= 5:
        return False
    return d.date().isoformat() not in (holidays or set())


@dataclass(frozen=True)
class MarketState:
    at: str
    day: str
    minutes: int
    trading_day: bool
    phase: str            # CLOSED | PRE_OPEN | OPEN | SQUARE_OFF | POST_CLOSE
    in_hours: bool
    may_open_new: bool
    holidays_known: bool

    def as_dict(self) -> dict:
        return {
            "at": self.at, "day": self.day, "minutesIST": self.minutes,
            "tradingDay": self.trading_day, "phase": self.phase,
            "inMarketHours": self.in_hours, "mayOpenNew": self.may_open_new,
            "holidaysKnown": self.holidays_known,
            "note": None if self.holidays_known else
                    "no exchange holiday list is loaded, so a holiday reads as a normal weekday",
        }


def market_state(now: datetime | None = None, holidays: set[str] | None = None) -> MarketState:
    d = _ist(now)
    m = _minutes(d)
    trading = is_trading_day(d, holidays)

    if not trading:
        phase = "CLOSED"
    elif m < OPEN_MIN:
        phase = "PRE_OPEN"
    elif m >= CLOSE_MIN:
        phase = "POST_CLOSE"
    elif m >= SQUARE_OFF_FROM_MIN:
        phase = "SQUARE_OFF"
    else:
        phase = "OPEN"

    in_hours = phase in ("OPEN", "SQUARE_OFF")
    return MarketState(
        at=d.isoformat(), day=d.date().isoformat(), minutes=m, trading_day=trading,
        phase=phase, in_hours=in_hours,
        may_open_new=(phase == "OPEN" and m < NO_NEW_ENTRY_MIN),
        holidays_known=bool(holidays),
    )


def square_off_due(now: datetime | None = None, holidays: set[str] | None = None) -> dict:
    """
    Is it time to flatten paper positions?

    True only inside 15:15-15:25 IST on a trading day. Deliberately a WINDOW and
    not an instant: a scheduler that ticks every minute must still fire if one
    tick is missed, and firing at 15:29 is worse than not firing at all.
    """
    st = market_state(now, holidays)
    due = st.trading_day and SQUARE_OFF_FROM_MIN <= st.minutes <= SQUARE_OFF_TO_MIN
    return {
        "due": due,
        "phase": st.phase,
        "windowIST": "15:15-15:25",
        "why": "a market order at 15:29 on an illiquid strike is how a good day becomes a bad one",
        "state": st.as_dict(),
    }


def kill_switch(realised_pnl_today, start_of_day_capital, max_daily_loss_pct: float) -> dict:
    """
    Has today's realised loss breached the day's budget?

    Returns `breached: None` when it cannot be evaluated — a missing P&L, a
    missing or non-positive capital. That is NOT "not breached". A caller that
    reads an unevaluable kill-switch as a green light has removed the only limit
    standing between a bad morning and a worse afternoon, so the honest answer is
    that the question could not be answered.

    Only REALISED loss counts. Unrealised loss on an open short option position
    is a number that moves with the quote and would trip the switch on a spike
    that reverts; squaring off is what turns it into a fact.
    """
    def _num(v):
        try:
            f = float(v)
        except (TypeError, ValueError):
            return None
        return f if f == f and abs(f) != float("inf") else None

    pnl = _num(realised_pnl_today)
    cap = _num(start_of_day_capital)
    pct = _num(max_daily_loss_pct)

    if pnl is None:
        return {"breached": None, "reason": "UNEVALUABLE",
                "detail": "today's realised P&L is unknown — this is NOT 'no loss', and trading should stop until it is known",
                "lossBudget": None, "lossSoFar": None}
    if cap is None or cap <= 0:
        return {"breached": None, "reason": "UNEVALUABLE",
                "detail": "start-of-day capital is unknown or non-positive, so there is no budget to measure the loss against",
                "lossBudget": None, "lossSoFar": None}
    if pct is None or pct <= 0:
        return {"breached": None, "reason": "UNEVALUABLE",
                "detail": f"the daily loss limit is {max_daily_loss_pct!r}, which is not a usable percentage",
                "lossBudget": None, "lossSoFar": None}

    budget = cap * pct / 100.0
    loss = -pnl if pnl < 0 else 0.0
    breached = loss >= budget
    return {
        "breached": breached,
        "reason": "DAY_LOSS_LIMIT" if breached else "WITHIN_BUDGET",
        "detail": (f"realised loss {loss:.0f} has reached the day's budget of {budget:.0f} "
                   f"({pct:.2f}% of {cap:.0f}) — no new entries"
                   if breached else
                   f"realised loss {loss:.0f} against a budget of {budget:.0f} ({pct:.2f}% of {cap:.0f})"),
        "lossBudget": round(budget, 2),
        "lossSoFar": round(loss, 2),
        "measures": "REALISED only; unrealised marks move with the quote and would trip on a spike that reverts",
    }
