import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
if str(REPO) not in sys.path:
    sys.path.insert(0, str(REPO))

NODE = shutil.which('node')
BHAV_DIR = REPO / 'bt-data' / 'bhav'


def run_node(code, timeout=120):
    """Run a snippet of Node from the repository root and return stdout."""
    # encoding='utf-8', not text=True: on Windows text=True decodes with the locale
    # code page (cp1252 here), which turns Node's UTF-8 em dash into 'â€"' and made
    # an identical verdict string look different. Found 2026-09-14.
    out = subprocess.run([NODE, '-e', code], cwd=REPO, capture_output=True, encoding='utf-8',
                         timeout=timeout, check=True)
    return out.stdout


needs_node = pytest.mark.skipif(NODE is None, reason='node is not on PATH — parity cannot be checked')
needs_bhav = pytest.mark.skipif(not BHAV_DIR.is_dir(), reason='bt-data/bhav is absent (it is git-ignored)')
