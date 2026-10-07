"""
Make `app` importable no matter where pytest is started from.

Without this, `pytest -q` run from the REPOSITORY ROOT collected
`antigravity-py/tests/*` with `antigravity-py` absent from sys.path and every
module failed at `from app... import ...`. Run from inside the directory it
worked. A suite whose result depends on the caller's working directory is a
suite that will be reported green by one person and broken by the next.
"""
from __future__ import annotations

import pathlib
import sys

_HERE = pathlib.Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))
