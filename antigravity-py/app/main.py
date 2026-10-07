"""
Antigravity-Py — FastAPI app. Paper-first index-options bot.

Mirrors the Node bot's REST surface so the existing dashboard can talk to it
unchanged. Build order: connector -> analytics -> backtest -> engine -> live.
"""
from __future__ import annotations

import logging
import math
import os
import time
import traceback
from datetime import datetime, timezone, timedelta

from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import settings
from .connectors.upstox import UpstoxConnector
from .engines.strangle_engine import (StrangleEngine, _ltp_at as se_ltp_at,
                                      cost_to_close as se_cost_to_close)
from .analytics import black_scholes as bs
from .instruments import registry
from .sizing import position_sizer, vix_kelly
from .overrides import Overrides
from .scheduler import Scheduler
from . import session as market_session

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("antigravity-py")

app = FastAPI(title="Antigravity-Py", version="0.1.0")

_token = getattr(settings, "upstox_access_token", "") if settings else os.getenv("UPSTOX_ACCESS_TOKEN", "")
_cache_ms = getattr(settings, "chain_cache_ms", 2500) if settings else 2500
connector = UpstoxConnector(_token, chain_cache_ms=_cache_ms)
engine = StrangleEngine(
    capital=getattr(settings, "strangle_capital", 700000) if settings else 700000,
    force_condor=getattr(settings, "strangle_force_condor", True) if settings else True,
)

IST = timezone(timedelta(hours=5, minutes=30))
STEP = {"NIFTY": 50, "BANKNIFTY": 100, "SENSEX": 100}


# ---------------- crash guard ----------------
_crash_log = os.path.join(os.path.dirname(__file__), "..", "data", "crash.log")
_recent: list[float] = []


@app.exception_handler(Exception)
async def crash_guard(request, exc):
    ts = datetime.now(IST).isoformat()
    msg = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    log.error("[CRASH-GUARD] %s\n%s", ts, msg)
    try:
        os.makedirs(os.path.dirname(_crash_log), exist_ok=True)
        with open(_crash_log, "a") as f:
            f.write(f"[{ts}] {request.url.path}\n{msg}\n\n")
    except Exception:
        pass
    return JSONResponse(status_code=500, content={"error": "internal", "detail": str(exc)})


# ── configuration, applied LAST ──────────────────────────────────────────────
# The overrides file beats the environment, which beats the built-in default.
# That order is deliberate and is the reverse of the usual one: a deploy or a
# stale .env must not silently re-enable an engine somebody switched off.
overrides = Overrides()


def _pnl_today() -> float | None:
    """Today's REALISED paper P&L, or None when it cannot be determined."""
    try:
        today = datetime.now(IST).date().isoformat()
        total = 0.0
        for t in engine.closed_trades:
            exit_at = str(t.get("exit") or "")
            if exit_at[:10] == today:
                total += float(t.get("pnl") or 0)
        return total
    except Exception as e:                                  # noqa: BLE001
        # None, not 0. "I cannot read the ledger" must not read as "no loss".
        log.warning("could not compute today's P&L: %s", e)
        return None


async def _engine_tick(decision):
    """One paper tick. Needs a live chain; says so plainly when it has none."""
    if not engine.enabled:
        return {"skipped": "engine disabled"}
    if not _token:
        return {"skipped": "no broker token — the engine cannot tick without an option chain, "
                           "and a tick against invented prices would be worse than none"}
    try:
        chain = await connector.get_option_chain("NIFTY")
    except Exception as e:                                  # noqa: BLE001
        return {"skipped": f"chain unavailable: {type(e).__name__}: {e}"}
    rows = [{"strike": s.strike, "ce": {"ltp": s.ce.ltp}, "pe": {"ltp": s.pe.ltp}} for s in chain.strikes]
    return {"events": engine.on_tick(rows, chain.spot, chain.expiry, 60.0,
                                     datetime.now(IST).isoformat())}


async def _square_off():
    """
    Flatten paper positions before the close.

    With no chain there is no price to close against. Rather than mark positions
    out at their entry premium — which would book a fabricated P&L — the
    positions are left open and the refusal is recorded.
    """
    if not engine.open_positions:
        return {"closed": 0, "note": "nothing was open"}
    if not _token:
        return {"closed": 0, "refused": "no broker token, so no closing price exists. Positions "
                                        "are left OPEN and this is recorded — booking them at entry "
                                        "would be a fabricated P&L."}
    try:
        chain = await connector.get_option_chain("NIFTY")
    except Exception as e:                                  # noqa: BLE001
        return {"closed": 0, "refused": f"chain unavailable at square-off: {type(e).__name__}: {e}"}
    rows = [{"strike": s.strike, "ce": {"ltp": s.ce.ltp}, "pe": {"ltp": s.pe.ltp}} for s in chain.strikes]
    price_of = lambda kind, strike: se_ltp_at(rows, strike, kind)   # noqa: E731
    closed = []
    for pos in list(engine.open_positions):
        ctc = se_cost_to_close(pos["legs"], price_of)
        pnl = round((pos["credit"] - ctc) * pos["qty"])
        rec = {**pos, "exit": datetime.now(IST).isoformat(), "reason": "EOD_SQUARE_OFF",
               "ctc": round(ctc, 2), "pnl": pnl}
        engine.closed_trades.append(rec)
        engine.capital += pnl
        closed.append(rec)
    engine.open_positions = []
    engine._save()
    return {"closed": len(closed), "trades": closed}


scheduler = Scheduler(
    on_tick=_engine_tick,
    on_square_off=_square_off,
    pnl_today=_pnl_today,
    capital=lambda: engine.capital,
    max_daily_loss_pct=lambda: overrides.get("MAX_DAILY_LOSS_PERCENT"),
    interval_seconds=int(os.getenv("PY_TICK_SECONDS", "60")),
)


@app.on_event("startup")
async def _startup():
    await connector.connect()
    # Applied LAST: whatever the environment said, the overrides file decides
    # whether an engine is on.
    engine.enabled = bool(overrides.get("STRANGLE_ENGINE_ENABLED"))
    engine.force_condor = bool(overrides.get("STRANGLE_FORCE_CONDOR"))
    if overrides.file_error:
        log.warning("config-overrides.json is UNREADABLE (%s) — every value fell through to the "
                    "environment or a default. This is not an empty file.", overrides.file_error)
    log.info("connector connected=%s mode=%s strangle=%s",
             await connector.is_connected(),
             overrides.get("PY_TRADE_MODE"), engine.enabled)
    if os.getenv("PY_SCHEDULER", "1") != "0":
        scheduler.start()


@app.on_event("shutdown")
async def _shutdown():
    scheduler.shutdown()


# ---------------- helpers ----------------
def _years_to_expiry(expiry: str) -> float:
    try:
        exp = datetime.fromisoformat(f"{expiry}T15:30:00+05:30")
        secs = (exp - datetime.now(IST)).total_seconds()
        return max(secs / (365 * 24 * 3600), 0.5 / 365)
    except Exception:
        return 7 / 365


def _enrich_pop(leg, S: float, K: float, T: float, kind: str) -> float:
    """Broker PoP if present, else Black-Scholes breakeven PoP."""
    if leg.pop and leg.pop > 0:
        return round(leg.pop, 1)
    ltp = leg.ltp
    if ltp <= 0.5 or S <= 0:
        return 0.0
    sigma = (leg.iv / 100.0) if leg.iv and leg.iv > 0 else bs.implied_vol(S, K, T, ltp, kind)
    return round(bs.pop_buyer(S, K, T, sigma, ltp, kind), 1)


# ---------------- routes ----------------
@app.get("/api/health")
async def health():
    return {
        "ok": True,
        "mode": getattr(settings, "trade_mode", "paper") if settings else "paper",
        "connector": connector.name,
        "connected": await connector.is_connected(),
        "hasToken": bool(_token),
        "time": datetime.now(IST).isoformat(),
    }


@app.get("/api/options/greeks")
async def greeks(S: float, K: float, sigma: float = 0.14, kind: str = "CE", dte: float = 2):
    """Offline-capable greeks + PoP for a single strike (no broker needed)."""
    T = max(dte, 0.5) / 365
    g = bs.greeks(S, K, T, sigma, kind)
    g["price"] = round(bs.bs_price(S, K, T, bs.RISK_FREE, sigma, kind), 2)
    g["pop"] = round(bs.pop_buyer(S, K, T, sigma, g["price"], kind), 1)
    return g


@app.get("/api/options/analytics")
async def analytics(inst: str = Query("NIFTY")):
    inst = inst.upper()
    chain = await connector.get_option_chain(inst)
    T = _years_to_expiry(chain.expiry)
    step = STEP.get(inst, 50)
    atm = chain.atm or (round(chain.spot / step) * step if chain.spot else 0)
    rows = []
    tot_ce_oi = tot_pe_oi = 0
    for s in chain.strikes:
        ce_pop = _enrich_pop(s.ce, chain.spot, s.strike, T, "CE")
        pe_pop = _enrich_pop(s.pe, chain.spot, s.strike, T, "PE")
        tot_ce_oi += s.ce.oi
        tot_pe_oi += s.pe.oi
        rows.append({
            "strike": s.strike,
            "isATM": s.strike == atm,
            "ce": {"ltp": s.ce.ltp, "oi": s.ce.oi, "changeOI": s.ce.change_oi,
                   "volume": s.ce.volume, "iv": s.ce.iv, "delta": s.ce.delta, "pop": ce_pop},
            "pe": {"ltp": s.pe.ltp, "oi": s.pe.oi, "changeOI": s.pe.change_oi,
                   "volume": s.pe.volume, "iv": s.pe.iv, "delta": s.pe.delta, "pop": pe_pop},
        })
    pcr = round(tot_pe_oi / tot_ce_oi, 3) if tot_ce_oi else 1.0
    bias = "BULLISH" if pcr > 1.2 else "BEARISH" if pcr < 0.8 else "SIDEWAYS"
    return {
        "spotPrice": chain.spot, "atmStrike": atm, "expiry": chain.expiry,
        "optionChain": rows, "dataSource": f"{inst}/{chain.source}",
        "pcr": {"pcr": pcr, "interpretation": {"bias": bias}},
    }


@app.get("/api/strangle/status")
async def strangle_status():
    return engine.status()


@app.post("/api/strangle/enable")
async def strangle_enable(on: bool = True):
    engine.enabled = on
    return {"enabled": engine.enabled}


@app.get("/api/sizing/recommend")
async def sizing_recommend(capital: float = 700000, structure: str = "CONDOR",
                           inst: str = "NIFTY", maxLossPerUnit: float = 175,
                           ivPct: float = 0.5, winRate: float = 0.9,
                           avgWin: float = 2900, avgLoss: float = -3500):
    """
    How many lots to actually trade, and every number that produced the answer.

    Margin-bound first, then fractional Kelly, then scaled down as IV rises. An
    unknown or trading-disabled instrument gets a refusal carrying the reason,
    not a guess: a condor's margin is maxLoss x lotSize x buffer, so a fabricated
    lot size would silently mis-size the book.
    """
    return position_sizer.recommend(
        capital=capital, structure=structure, inst=inst,
        max_loss_per_unit=maxLossPerUnit, iv_pct=ivPct,
        win_rate=winRate, avg_win=avgWin, avg_loss=avgLoss)


@app.get("/api/sizing/vix")
async def sizing_vix(capital: float = 700000, riskPct: float = 0.05,
                     perLotRisk: float = 5000, vix: float | None = None,
                     vixBaseline: float = 14, extraScale: float = 1,
                     maxLots: int = 10):
    """
    Volatility-targeted half-Kelly sizing. A MISSING VIX returns a neutral 1x
    scale, never zero lots: no VIX is not the same as a calm market.
    """
    return vix_kelly.size_lots(
        capital=capital, risk_pct=riskPct, per_lot_risk=perLotRisk, vix=vix,
        vix_baseline=vixBaseline, extra_scale=extraScale, max_lots=maxLots)


@app.get("/api/instruments")
async def instruments():
    """
    The contract facts, and the permission gate beside them. `tradable` is not
    the same as `known`: an instrument can be fully catalogued and still barred
    from trading until someone opts in explicitly.
    """
    rows = []
    for key, rec in registry.INSTRUMENTS.items():
        rows.append({
            "inst": rec.inst, "exchange": rec.exchange, "segment": rec.segment,
            "lotSize": rec.lot_size, "strikeInterval": rec.strike_interval,
            "tickSize": rec.tick_size, "expiryType": rec.expiry_type,
            "shipsEnabled": rec.trading_enabled,
            "tradable": registry.is_trading_enabled(key),
            "lotIfTradable": registry.lot_size(key),
            "contractCount": rec.contract_count,
        })
    return {
        "verifiedAt": registry.VERIFIED_AT,
        "source": registry.VERIFICATION_SOURCE,
        "instruments": rows,
        "note": "lotIfTradable is null for anything not opted in. Data in this table is "
                "not permission to trade it; set <INST>_TRADING_ENABLED=true for that.",
    }


@app.get("/api/session")
async def session_state():
    """
    The market clock, the square-off window and the kill-switch, right now.

    `killSwitch.breached` has THREE values. `null` means it could not be
    evaluated, which is not the same as `false`, and the scheduler treats it
    exactly as it treats `true`.
    """
    st = market_session.market_state()
    return {
        "ok": True,
        "state": st.as_dict(),
        "squareOff": market_session.square_off_due(),
        "killSwitch": market_session.kill_switch(
            _pnl_today(), engine.capital, overrides.get("MAX_DAILY_LOSS_PERCENT")),
        "realisedPnlToday": _pnl_today(),
    }


@app.get("/api/config")
async def config_state():
    """
    Every setting, its value, and WHERE that value came from.

    The overrides file beats the environment on purpose, so that a deploy or a
    stale .env cannot re-enable an engine somebody switched off. This app reads
    its OWN overrides file, not the Node bot's: one file arming two deployables
    is the coupling PY_TRADE_MODE exists to prevent.
    """
    return {"ok": True, **overrides.status()}


@app.get("/api/scheduler")
async def scheduler_state():
    return {"ok": True, **scheduler.status()}


@app.post("/api/scheduler/tick")
async def scheduler_tick():
    """Force one tick now. Paper only — it can open or close nothing real."""
    return {"ok": True, "tick": await scheduler.tick_once()}


# ── the dashboard ────────────────────────────────────────────────────────────
# Mounted LAST and at the root, exactly as the Node bot serves `public/` with
# express.static. It must come after every API route: a catch-all mount placed
# earlier would swallow /api/* and answer an unmatched endpoint with HTML, which
# a caller would read as "the route exists and returned nothing".
_PUBLIC = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "public"))
if os.path.isdir(_PUBLIC):
    app.mount("/", StaticFiles(directory=_PUBLIC, html=True), name="public")
    log.info("serving dashboard from %s", _PUBLIC)
else:
    log.warning("public/ not found at %s — API only, no dashboard", _PUBLIC)
