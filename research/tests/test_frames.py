"""frames.py: null stays null, and nothing is dropped without a reason."""
import math

import pandas as pd
import pytest

from research.bhav import REPO
from research.frames import INDEX_DIR, bhav_frame, index_frame

from .conftest import needs_bhav

needs_index = pytest.mark.skipif(not INDEX_DIR.is_dir(), reason='bt-data/index is absent')


@needs_bhav
def test_missing_underlying_is_nan_not_zero_and_is_reported():
    df = bhav_frame(start='2014-12-15', end='2014-12-15')
    assert len(df), 'the 2014-12-15 file should still yield option rows'
    assert df['underlying_close'].isna().all(), 'a missing close must be NaN, never 0'
    assert any('underlying close missing' in why for _, why in df.attrs['warnings'])
    assert not any('underlying close missing' in why for _, why in df.attrs['problems']), (
        'a KEPT row is a warning; problems is only for files that produced nothing')


@needs_bhav
def test_lot_is_nullable_integer():
    early = bhav_frame(start='2014-09-01', end='2014-09-01')
    late = bhav_frame(start='2026-09-01', end='2026-09-01')
    assert str(early['lot'].dtype) == 'Int64' and early['lot'].isna().all()
    assert late['lot'].notna().all() and (late['lot'] > 0).all()


@needs_bhav
def test_near_only_keeps_one_expiry_per_day():
    df = bhav_frame(start='2026-08-24', end='2026-09-01', near_only=True)
    assert len(df)
    assert (df.groupby('date')['expiry'].nunique() == 1).all()


@needs_index
def test_every_index_file_is_a_row_or_a_reported_problem():
    df = index_frame()
    assert len(df) + len(df.attrs['problems']) == df.attrs['files_seen']


@needs_index
@needs_bhav
def test_index_close_agrees_with_bhav_on_a_known_day():
    idx = index_frame()
    day = idx[idx['date'] == pd.Timestamp('2014-09-01')]
    assert len(day) == 1
    assert day['close'].iloc[0] == pytest.approx(8027.7)
    bhav = bhav_frame(start='2014-09-01', end='2014-09-01')
    assert bhav['underlying_close'].iloc[0] == pytest.approx(day['close'].iloc[0])


@needs_index
def test_index_date_is_the_filename_date():
    """Regression, 2026-09-14. Three files write the date month-first. Parsed
    day-first, 2023-04-10 became 2023-10-04 and put a close of 17,624.05 on a day
    whose real close was 19,436.1."""
    df = index_frame()
    expected = pd.to_datetime(df['file'].str[:8], format='%Y%m%d')
    assert (df['date'] == expected).all()
    assert not df['date'].duplicated().any()

    apr10 = df[df['date'] == pd.Timestamp('2023-04-10')]
    oct04 = df[df['date'] == pd.Timestamp('2023-10-04')]
    assert len(apr10) == 1 and apr10['close'].iloc[0] == pytest.approx(17624.05)
    assert len(oct04) == 1 and oct04['close'].iloc[0] == pytest.approx(19436.1)
    assert any(f == '20230410.csv' and 'filename is used' in why for f, why in df.attrs['warnings']),         'the disagreement is kept AND reported, not silently corrected'


@needs_index
@needs_bhav
def test_index_close_equals_bhav_underlying_on_every_shared_day():
    from research.bhav import BHAV_DIR, list_bhav_files, load_day
    und = {}
    for f in list_bhav_files():
        d = load_day(BHAV_DIR / f)
        if d is not None and d.underlying > 0:
            und[pd.Timestamp(d.date)] = d.underlying
    idx = index_frame().set_index('date')['close']
    shared = [(t, idx[t], und[t]) for t in idx.index if t in und]
    assert len(shared) > 2000
    off = [(t.date(), a, b) for t, a, b in shared if abs(a - b) >= 0.005]
    assert not off, f'{len(off)} shared days disagree, e.g. {off[:5]}'
