"""The CLIs must not crash when their output is redirected on Windows."""
import io
import sys

import pytest

from research.cli import safe_stdout


def test_cp1252_stream_without_the_helper_really_crashes():
    stream = io.TextIOWrapper(io.BytesIO(), encoding='cp1252')
    with pytest.raises(UnicodeEncodeError):
        stream.write('1:1.00✓')
        stream.flush()


def test_safe_stdout_replaces_instead_of_crashing(monkeypatch):
    buf = io.BytesIO()
    stream = io.TextIOWrapper(buf, encoding='cp1252')
    monkeypatch.setattr(sys, 'stdout', stream)
    safe_stdout()
    print('1:1.00✓  2:0.52·')
    stream.flush()
    out = buf.getvalue().decode('cp1252')
    assert out.startswith('1:1.00?'), 'the unencodable tick becomes ?, the line is still written'
    assert '·' in out, 'a character the code page CAN encode is left alone'


def test_safe_stdout_tolerates_a_stream_without_reconfigure(monkeypatch):
    monkeypatch.setattr(sys, 'stdout', io.StringIO())
    safe_stdout()
