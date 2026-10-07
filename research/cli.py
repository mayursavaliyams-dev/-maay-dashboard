"""Small helpers for the command-line entry points."""
from __future__ import annotations

import sys


def safe_stdout():
    """Replace characters the output stream cannot encode, instead of crashing.

    Measured 2026-09-14: `python -m research.condor > out.txt` exited 1 with
    UnicodeEncodeError on the ✓ in the Deflated-Sharpe ladder. On Windows a
    redirected or piped stdout uses the locale code page (cp1252), which has no ✓.
    A real console uses UTF-8 and was unaffected — which is why it passed by hand.

    The encoding is deliberately left alone; only the error handler changes, so a
    stream that CAN show the character still does.
    """
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors='replace')
        except (AttributeError, ValueError):
            pass
