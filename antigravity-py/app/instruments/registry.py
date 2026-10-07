"""
instruments.registry — the single source of truth for contract metadata.

A faithful port of the Node bot's `instrument-registry.js`. Every number here is
broker-verified, not inferred, and the file records where it came from.

WHY A REGISTRY AT ALL

Lot size, strike interval and tick size were once inlined at a dozen call sites.
`Math.round(spot / 50) * 50` is correct for NIFTY, wrong for MIDCPNIFTY (whose
strikes step by 25), and a condor's margin is `maxLoss x lotSize x buffer` — so a
wrong lot size does not merely mislabel a row, it silently mis-sizes the book.
One verified table, and callers that refuse rather than guess.

TWO RULES THAT MATTER MORE THAN THE VALUES

1. DATA IS NOT PERMISSION. An instrument present in this catalogue is not
   thereby approved for trading. `trading_enabled` ships false for anything not
   deliberately opted into, and the trading-surface accessors return None for it
   — the same answer they give for an instrument nobody has ever heard of.
   Opt in explicitly with `<INST>_TRADING_ENABLED=true`.

2. NONE IS THE ANSWER, NOT A FALLBACK. `lot_size()` returns None for an unknown
   or disabled instrument. A default of 75 was the original defect: it produced a
   rupee figure wearing a currency symbol for an instrument the system had never
   verified.

VERIFIED 2026-07-09 from Upstox GET /v2/option/contract (the broker contract
master). `contract_count` is how many contracts that response carried, which is
the evidence that one distinct lot value was observed rather than assumed.
"""
from __future__ import annotations

import os
from dataclasses import dataclass

__all__ = [
    "Instrument", "INSTRUMENTS", "VERIFIED_AT", "VERIFICATION_SOURCE",
    "record", "is_trading_enabled", "lot_size", "step", "strike_interval",
    "tick_size", "segment", "exchange", "expiry_type", "expiry_dow", "known",
]

VERIFICATION_SOURCE = "Upstox GET /v2/option/contract (broker contract master)"
VERIFIED_AT = "2026-07-09"


@dataclass(frozen=True)
class Instrument:
    inst: str
    exchange: str
    segment: str
    broker_segment: str
    lot_size: int
    tick_raw: int
    tick_size: float
    strike_interval: int
    expiry_type: str
    expiry_dow: int          # 0=Mon .. 6=Sun, the weekday its contracts expire on
    trading_enabled: bool
    underlying_key: str
    contract_count: int
    last_verified_at: str = VERIFIED_AT
    verification_source: str = VERIFICATION_SOURCE


INSTRUMENTS: dict[str, Instrument] = {
    "NIFTY": Instrument(
        inst="NIFTY", exchange="NSE", segment="NSE_FNO", broker_segment="NSE_FO",
        lot_size=65, tick_raw=5, tick_size=0.05, strike_interval=50,
        expiry_type="WEEKLY_AND_MONTHLY", expiry_dow=2, trading_enabled=True,
        underlying_key="NSE_INDEX|Nifty 50", contract_count=1672),
    "BANKNIFTY": Instrument(
        inst="BANKNIFTY", exchange="NSE", segment="NSE_FNO", broker_segment="NSE_FO",
        lot_size=30, tick_raw=5, tick_size=0.05, strike_interval=100,
        expiry_type="MONTHLY", expiry_dow=2, trading_enabled=True,
        underlying_key="NSE_INDEX|Nifty Bank", contract_count=1014),
    "SENSEX": Instrument(
        inst="SENSEX", exchange="BSE", segment="BSE_FNO", broker_segment="BSE_FO",
        lot_size=20, tick_raw=5, tick_size=0.05, strike_interval=100,
        expiry_type="WEEKLY_AND_MONTHLY", expiry_dow=4, trading_enabled=True,
        underlying_key="BSE_INDEX|SENSEX", contract_count=3054),

    # ── Catalogued but INERT. tradingEnabled ships false: verified metadata, no
    #    permission. Opt in with <INST>_TRADING_ENABLED=true. ──────────────────
    "FINNIFTY": Instrument(
        inst="FINNIFTY", exchange="NSE", segment="NSE_FNO", broker_segment="NSE_FO",
        lot_size=60, tick_raw=5, tick_size=0.05, strike_interval=50,
        expiry_type="MONTHLY", expiry_dow=2, trading_enabled=False,
        underlying_key="NSE_INDEX|Nifty Fin Service", contract_count=488),
    "MIDCPNIFTY": Instrument(
        # strike_interval is 25, not 50 or 100. Every inlined round(spot/50)*50
        # mis-rounds this instrument, which is why the interval lives here.
        inst="MIDCPNIFTY", exchange="NSE", segment="NSE_FNO", broker_segment="NSE_FO",
        lot_size=120, tick_raw=5, tick_size=0.05, strike_interval=25,
        expiry_type="MONTHLY", expiry_dow=2, trading_enabled=False,
        underlying_key="NSE_INDEX|NIFTY MID SELECT", contract_count=792),
    "BANKEX": Instrument(
        inst="BANKEX", exchange="BSE", segment="BSE_FNO", broker_segment="BSE_FO",
        lot_size=30, tick_raw=5, tick_size=0.05, strike_interval=100,
        expiry_type="MONTHLY", expiry_dow=4, trading_enabled=False,
        underlying_key="BSE_INDEX|BANKEX", contract_count=980),
}

VERIFIED_LOT_SIZE = {k: v.lot_size for k, v in INSTRUMENTS.items()}
VERIFIED_STEP = {k: v.strike_interval for k, v in INSTRUMENTS.items()}


def _key(inst) -> str:
    return str(inst or "").strip().upper()


def record(inst) -> Instrument | None:
    """The catalogue entry, whether or not it may be traded. Data, not permission."""
    return INSTRUMENTS.get(_key(inst))


def known(inst) -> bool:
    return _key(inst) in INSTRUMENTS


_warned_enable: set[str] = set()


def is_trading_enabled(inst, env=None) -> bool:
    """
    May this instrument be traded?

    The catalogue default stands unless `<INST>_TRADING_ENABLED` is set. Enabling
    something that ships disabled warns once, naming the lot and step being
    switched on, because that is the moment a wrong contract size would start
    costing money.
    """
    e = os.environ if env is None else env
    rec = record(inst)
    if rec is None:
        return False
    raw = e.get(f"{rec.inst}_TRADING_ENABLED")
    if raw is None or raw == "":
        return rec.trading_enabled
    on = str(raw).strip().lower() == "true"
    if on and not rec.trading_enabled and rec.inst not in _warned_enable:
        _warned_enable.add(rec.inst)
        print(f"[instrument-registry] {rec.inst}_TRADING_ENABLED=true — enabling an instrument "
              f"that ships disabled. lot={rec.lot_size} step={rec.strike_interval} "
              f"(verified {rec.last_verified_at}).")
    return on


def _tradable(inst, env=None) -> Instrument | None:
    """The record, but only if the instrument may actually be traded."""
    return record(inst) if is_trading_enabled(inst, env) else None


_warned_lot: set[str] = set()


def _env_lot(inst: str, env=None) -> int | None:
    """`<INST>_LOT_SIZE` override. Warns once when it diverges from the verified value."""
    e = os.environ if env is None else env
    raw = e.get(f"{inst}_LOT_SIZE")
    if raw is None or raw == "":
        return None
    try:
        n = float(raw)
    except (TypeError, ValueError):
        return None
    if not (n > 0):
        return None
    if n != VERIFIED_LOT_SIZE.get(inst) and inst not in _warned_lot:
        _warned_lot.add(inst)
        print(f"[instrument-registry] {inst}_LOT_SIZE={int(n)} overrides the broker-verified "
              f"{VERIFIED_LOT_SIZE.get(inst)} ({VERIFIED_AT}). Using the override — confirm this "
              f"is a real contract revision.")
    return int(n)


# ── trading surface: None for unknown OR not-enabled ─────────────────────────

def lot_size(inst, env=None) -> int | None:
    """Units per lot. None when unknown or not trading-enabled — never a default."""
    rec = _tradable(inst, env)
    if rec is None:
        return None
    return _env_lot(rec.inst, env) or rec.lot_size


def step(inst, env=None) -> int | None:
    rec = _tradable(inst, env)
    return rec.strike_interval if rec else None


def strike_interval(inst, env=None) -> int | None:
    return step(inst, env)


def tick_size(inst, env=None) -> float | None:
    rec = _tradable(inst, env)
    return rec.tick_size if rec else None


def segment(inst, env=None) -> str | None:
    rec = _tradable(inst, env)
    return rec.segment if rec else None


def exchange(inst, env=None) -> str | None:
    rec = _tradable(inst, env)
    return rec.exchange if rec else None


def expiry_type(inst, env=None) -> str | None:
    rec = _tradable(inst, env)
    return rec.expiry_type if rec else None


def expiry_dow(inst, env=None) -> int | None:
    rec = _tradable(inst, env)
    return rec.expiry_dow if rec else None
