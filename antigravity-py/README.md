# Antigravity-Py

Python (FastAPI) port of the Antigravity options bot. **Paper-first.** The Node bot
keeps running; this is a parallel greenfield build per `../MASTER_PROMPT_PYTHON.md`.

## What's built (Phase 1)
- `app/analytics/black_scholes.py` — greeks, IV solver, **breakeven PoP** — a faithful
  port of `option-analyzer.js` (same normal-CDF approximation → PoP values match the
  Node dashboard). Pure stdlib, fully tested.
- `app/charges.py` — Indian F&O charges + slippage (always netted out of P&L).
- `app/connectors/` — `MarketConnector` ABC + async `UpstoxConnector` (httpx).
  `place_order` is a stub in paper mode.
- `app/engines/strangle_engine.py` — premium-selling engine skeleton (the validated edge).
- `app/main.py` — FastAPI: `/api/health`, `/api/options/analytics`, `/api/options/greeks`,
  `/api/strangle/status`, `/api/strangle/enable`. Global crash-guard → `data/crash.log`.
- `app/backtest/` — **edge validation on real 600-day NSE bhavcopy** (exact Node parity):
  - `strangle.py` cost-sweep: 129 trades, 91% win, +₹4.41L @ 0 slip; survives 3% slippage (+₹3.14L)
  - `regime.py` IV/VRP filter: proves the engine's IV-percentile gate is data-justified —
    IV-pct>50% lifts net-per-trade ₹3,155 → ₹5,457 (+73%) vs no filter
  - Parity locked by tests. Run: `python -m app.backtest.strangle` / `.regime`.

## Run
```bash
cd antigravity-py
python -m venv .venv && . .venv/Scripts/activate   # Windows; use .venv/bin/activate on *nix
pip install -r requirements.txt
cp .env.example .env        # add UPSTOX_ACCESS_TOKEN for live data (optional)
uvicorn app.main:app --port 8000 --reload
```
- Offline (no token): `GET /api/options/greeks?S=24050&K=24100&sigma=0.14&kind=CE` works.
- With token: `GET /api/options/analytics?inst=NIFTY` returns the live chain + PoP + PCR.

## Test
```bash
pytest -q
```

## Roadmap (next phases, per the master prompt)
1. ✅ **Backtest** — DONE. Real 600-day bhavcopy; matches the Node leaderboard exactly
   (SHORT_STRANGLE 91% win), parity locked by tests.
2. ✅ **Strangle engine** — DONE. IV-percentile ladder (skip<50 / strangle 50-80 /
   tail-safe condor ≥80), per-leg 2x stop, 50% take-profit, weekly re-entry, paper
   `on_tick`. Pure decision helpers (regime/select_legs/manage) unit-tested (9 tests).
3. ✅ **Sizing** — DONE. `sizing/position_sizer.py` (margin-bound, fractional-Kelly,
   IV-scaled) and `sizing/vix_kelly.py` (volatility targeting), both exact ports of
   the Node sizers with `instruments/registry.py` as the contract-metadata source.
   Parity locked by 29 tests. A condor on an instrument with no verified lot size
   **refuses** rather than guessing: that number decides how many lots get traded.
4. ✅ **Serve the existing dashboard** — DONE. `public/` is mounted with
   `StaticFiles`, last and at the root, so it cannot swallow `/api/*`. No frontend
   rewrite. Verified: `/dashboard.html` returns 205,186 bytes from this app.
5. ✅ **Operational loop** — DONE. `session.py` (market clock, 15:15–15:25
   square-off window, daily-loss kill-switch) and `scheduler.py` (APScheduler, with
   an asyncio fallback so the loop is never silently absent). The kill-switch has
   **three** states: an unevaluable one BLOCKS exactly as a breached one does.
   `overrides.py` applies `config-overrides.json` LAST, ahead of the environment.
6. **Not built, and deliberately**: the live order path. `place_order` remains a
   stub that raises. It needs explicit authorization, a margin pre-check and the
   kill-switch wired to it — see the hard rules in `../MASTER_PROMPT_PYTHON.md`.

**Known gaps**, so nobody reads more into this than is there: the IV percentile fed
to the regime ladder is currently a hardcoded `60.0`; there is no exchange holiday
calendar, so a holiday reads as a quiet weekday (every response says so); and there
is no Redis cache. See `../docs/166-THE-PYTHON-PRODUCT-WHERE-IT-STANDS.md` for the
measured gap against the Node bot — 4% of its routes, 5% of its code.

## Safety
`TRADE_MODE=paper` by default · selling is the edge (directional buying has none) ·
charges + slippage always modelled · never place real orders without explicit opt-in.
