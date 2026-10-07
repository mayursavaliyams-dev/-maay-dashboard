"""
overrides — `data/config-overrides.json`, applied LAST.

WHY LAST, AND WHY THAT IS THE WHOLE POINT

Engine on/off state is an operational decision made by a person, usually in a
hurry, usually to stop something. If the environment could override it, then a
deploy, a restarted shell or a stale `.env` would silently re-enable an engine
somebody had deliberately switched off. So the precedence is:

    config-overrides.json   >   environment   >   built-in default

which is the reverse of the usual order, deliberately. The specification states
it plainly: "a `config-overrides.json` applied LAST at startup so env can't
override engine on/off state across restarts."

WHAT IT REFUSES TO DO

An unreadable overrides file is NOT an empty overrides file. Returning `{}` for
a corrupt file would silently hand control back to the environment — exactly the
failure this module exists to prevent — so the error is recorded, every value
falls back with its provenance named, and `status()` reports the file as
unreadable rather than as absent.

Every resolved value carries WHERE it came from. A limit that changed and nobody
noticed is the same as no limit.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

__all__ = ["Overrides", "DEFAULTS"]

# Built-in defaults. Paper-safe: the seller is on, every directional auto is off.
DEFAULTS: dict[str, object] = {
    "PY_TRADE_MODE": "paper",
    "STRANGLE_ENGINE_ENABLED": True,
    "STRANGLE_FORCE_CONDOR": True,
    "STRANGLE_CAPITAL": 700000.0,
    "NIFTY_DIRECTIONAL_AUTO": False,
    "SENSEX_DIRECTIONAL_AUTO": False,
    "MAX_DAILY_LOSS_PERCENT": 5.0,
    "CAPITAL_TOTAL": 100000.0,
}

_TRUE = {"true", "1", "yes", "on"}
_FALSE = {"false", "0", "no", "off"}


def _coerce(raw, default):
    """
    Coerce a value to the TYPE of its default, or refuse it.

    A limit that will not parse is not a limit: NaN compared with anything is
    false, so a mistyped threshold does not merely fail to bind, it disables the
    check it belongs to. Returning `None` here means "refused", and the caller
    falls back to the default and says so.
    """
    if raw is None:
        return None
    if isinstance(default, bool):
        if isinstance(raw, bool):
            return raw
        s = str(raw).strip().lower()
        if s in _TRUE:
            return True
        if s in _FALSE:
            return False
        return None
    if isinstance(default, float):
        try:
            v = float(raw)
        except (TypeError, ValueError):
            return None
        return v if v == v and abs(v) != float("inf") else None
    if isinstance(default, int):
        try:
            return int(float(raw))
        except (TypeError, ValueError):
            return None
    s = str(raw).strip()
    return s or None


class Overrides:
    """Resolved configuration, with the provenance of every value."""

    def __init__(self, file: str | os.PathLike | None = None, env: dict | None = None,
                 defaults: dict | None = None):
        here = Path(__file__).resolve().parent
        self.file = Path(file) if file else (here.parent / "data" / "config-overrides.json")
        self._env = os.environ if env is None else env
        self._defaults = dict(DEFAULTS if defaults is None else defaults)
        self.file_error: str | None = None
        self.file_values: dict = {}
        self._load()

    def _load(self) -> None:
        try:
            with open(self.file, encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                self.file_error = f"{self.file} does not contain a JSON object"
                return
            self.file_values = data
        except FileNotFoundError:
            # Absent is a normal, honest state: nothing has been overridden.
            self.file_values = {}
        except (json.JSONDecodeError, OSError) as e:
            # Unreadable is NOT absent. Record it; do not pretend it was empty.
            self.file_error = f"{type(e).__name__}: {e}"
            self.file_values = {}

    # ── resolution ───────────────────────────────────────────────────────────
    def resolve(self, key: str) -> dict:
        """
        One key, its value, and where the value came from.

        Order: overrides file, then environment, then the built-in default. A
        value present but unparseable is REFUSED and reported, never silently
        coerced into something that would disable a check.
        """
        default = self._defaults.get(key)
        refused = None

        if key in self.file_values:
            v = _coerce(self.file_values[key], default)
            if v is not None:
                return {"key": key, "value": v, "source": "config-overrides.json", "refused": None}
            refused = f"config-overrides.json carried {self.file_values[key]!r}, which will not coerce to {type(default).__name__}"

        raw_env = self._env.get(key)
        if raw_env is not None and raw_env != "":
            v = _coerce(raw_env, default)
            if v is not None:
                return {"key": key, "value": v, "source": "environment", "refused": refused}
            refused = (refused + "; " if refused else "") + \
                f"environment carried {raw_env!r}, which will not coerce to {type(default).__name__}"

        return {"key": key, "value": default, "source": "built-in default", "refused": refused}

    def get(self, key: str):
        return self.resolve(key)["value"]

    def all(self) -> dict:
        return {k: self.get(k) for k in self._defaults}

    def status(self) -> dict:
        rows = [self.resolve(k) for k in self._defaults]
        return {
            "file": str(self.file),
            "fileExists": self.file.exists(),
            "fileReadable": self.file_error is None,
            "fileError": self.file_error,
            "precedence": ["config-overrides.json", "environment", "built-in default"],
            "why": "the file wins so that a deploy or a stale .env cannot silently re-enable "
                   "an engine someone deliberately switched off",
            "values": rows,
            "refused": [r for r in rows if r["refused"]],
            "note": "an UNREADABLE file is not an empty one — fileReadable:false means every value "
                    "below fell through to the environment or a default, and that is reported, not hidden",
        }
