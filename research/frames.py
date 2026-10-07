"""pandas views of the backtest data, for analysis the Node scripts make awkward.

Two rules carried over from the rest of the project:

* NULL IS NOT ZERO. A missing underlying close, lot, or index value becomes NaN /
  <NA>, never 0. bhav.py keeps JavaScript's `'' → 0` so it can match Node; this
  module is where that 0 is turned back into "missing" before anyone averages it.
* NOTHING IS DROPPED SILENTLY, AND "DROPPED" IS NEVER MERGED WITH "NOTED".
  `df.attrs['problems']` lists files that produced NO row, with the reason.
  `df.attrs['warnings']` lists rows that were KEPT but carry something a reader
  must know. One list for both would make "fewer rows than expected" unanswerable.
"""
from __future__ import annotations

import math
import os
import re

import pandas as pd

from .bhav import BHAV_DIR, REPO, list_bhav_files, load_day

INDEX_DIR = REPO / 'bt-data' / 'index'
NIFTY_INDEX_NAMES = ('Nifty 50', 'CNX Nifty')

BHAV_COLUMNS = ['date', 'expiry', 'strike', 'type', 'open', 'high', 'low', 'close', 'oi',
                'underlying_close', 'lot', 'is_near_expiry']


def _file_date(name):
    d = name[len('nifty-'):len('nifty-') + 8]
    return f'{d[:4]}-{d[4:6]}-{d[6:]}'


def bhav_frame(start=None, end=None, near_only=False, bhav_dir=BHAV_DIR):
    """Every kept option row, one row per strike/type/expiry per day.

    Built from bhav.load_day so the filters are the same ones the Node backtests use.
    start / end are 'YYYY-MM-DD' strings, inclusive.
    """
    recs = []
    problems = []
    warnings = []
    for f in list_bhav_files(bhav_dir):
        iso = _file_date(f)
        if start and iso < start:
            continue
        if end and iso > end:
            continue
        try:
            day = load_day(bhav_dir / f)
        except Exception as e:  # recorded, not swallowed
            problems.append((f, f'unreadable: {e}'))
            continue
        if day is None:
            problems.append((f, 'no option row with open > 0 and strike > 0'))
            continue
        underlying = day.underlying if day.underlying > 0 else math.nan
        if math.isnan(underlying):
            warnings.append((f, 'underlying close missing (column 20 is 0 or blank) — kept as NaN'))
        for o in day.opts:
            near = o.xpry == day.near_exp
            if near_only and not near:
                continue
            recs.append((day.date, o.xpry, o.strike, o.type, o.o, o.h, o.l, o.c, o.oi,
                         underlying, day.lot, near))

    df = pd.DataFrame.from_records(recs, columns=BHAV_COLUMNS)
    if len(df):
        df['date'] = pd.to_datetime(df['date'], format='%Y-%m-%d', errors='coerce')
        df['expiry'] = pd.to_datetime(df['expiry'], format='%Y-%m-%d', errors='coerce')
        df['lot'] = df['lot'].astype('Int64')
    df.attrs['problems'] = problems
    df.attrs['warnings'] = warnings
    return df


_INDEX_RENAME = {
    'index name': 'name',
    'index date': 'date',
    'open index value': 'open',
    'high index value': 'high',
    'low index value': 'low',
    'closing index value': 'close',
    'points change': 'points_change',
    'change(%)': 'change_pct',
    'volume': 'volume',
    'turnover (rs. cr.)': 'turnover_cr',
    'p/e': 'pe',
    'p/b': 'pb',
    'div yield': 'div_yield',
}


def _filename_date(name):
    stem = name[:8]
    if len(stem) == 8 and stem.isdigit():
        try:
            return pd.Timestamp(year=int(stem[:4]), month=int(stem[4:6]), day=int(stem[6:]))
        except ValueError:
            return pd.NaT
    return pd.NaT


def _day_first(text):
    m = re.fullmatch(r'\s*(\d{1,2})[-/](\d{1,2})[-/](\d{4})\s*', str(text))
    if not m:
        return pd.NaT
    try:
        return pd.Timestamp(year=int(m.group(3)), month=int(m.group(2)), day=int(m.group(1)))
    except ValueError:
        return pd.NaT


def index_frame(names=NIFTY_INDEX_NAMES, index_dir=INDEX_DIR):
    """One row per trading day for the NIFTY index, from the NSE daily index files.

    THE DATE COMES FROM THE FILENAME. Measured 2026-09-14: 2,244 files write the
    date day-first with dashes and 47 with slashes, but three — 20230406, 20230410
    and 20230411 — write it MONTH-first ("04-10-2023" in the file for 10 April).
    Parsed day-first, 10 April became 4 October and put a close of 17,624.05 on a
    day whose real close was 19,436.1. The field is still read, and any file whose
    field disagrees with its name is listed in df.attrs['warnings'].

    Every CSV file ends up either as exactly one row or in df.attrs['problems'].
    A value of '-' or anything unparseable becomes NaN.
    """
    wanted = {n.lower() for n in names}
    parts = []
    problems = []
    warnings = []
    files = sorted(f for f in os.listdir(index_dir) if f.endswith('.csv'))
    for f in files:
        try:
            raw = pd.read_csv(index_dir / f, dtype=str)
        except Exception as e:
            problems.append((f, f'unreadable: {e}'))
            continue
        raw.columns = [str(c).strip().lower() for c in raw.columns]
        if 'index name' not in raw.columns:
            problems.append((f, 'no "Index Name" column'))
            continue
        hit = raw[raw['index name'].astype(str).str.strip().str.lower().isin(wanted)]
        if len(hit) != 1:
            problems.append((f, f'{len(hit)} rows matched {sorted(names)}'))
            continue

        file_date = _filename_date(f)
        field = hit['index date'].iloc[0] if 'index date' in hit.columns else None
        field_date = _day_first(field)
        if pd.isna(file_date):
            if pd.isna(field_date):
                problems.append((f, f'no date: the filename is not YYYYMMDD and the field reads {field!r}'))
                continue
            warnings.append((f, f'filename is not YYYYMMDD; date taken from the field {field!r}'))
            date = field_date
        else:
            date = file_date
            if pd.isna(field_date) or field_date != file_date:
                warnings.append((f, f'date field reads {field!r}, the filename says {file_date.date()} '
                                    '— the filename is used'))

        row = hit.rename(columns=_INDEX_RENAME).assign(file=f, date_field=field)
        row['date'] = date
        parts.append(row)

    df = pd.concat(parts, ignore_index=True) if parts else pd.DataFrame()
    if len(df):
        df['date'] = pd.to_datetime(df['date'])
        for c in ('open', 'high', 'low', 'close', 'points_change', 'change_pct', 'volume',
                  'turnover_cr', 'pe', 'pb', 'div_yield'):
            if c in df.columns:
                df[c] = pd.to_numeric(df[c].astype(str).str.strip().str.replace(',', ''), errors='coerce')
        dup = df['date'].duplicated(keep=False)
        for f, d in df.loc[dup, ['file', 'date']].itertuples(index=False):
            warnings.append((f, f'date {d.date()} appears in more than one file'))
    df.attrs['problems'] = problems
    df.attrs['warnings'] = warnings
    df.attrs['files_seen'] = len(files)
    return df
