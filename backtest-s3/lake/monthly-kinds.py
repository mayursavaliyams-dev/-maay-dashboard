#!/usr/bin/env python
"""backtest-s3/lake/monthly-kinds.py — the MONTH-level expiry kind per index instrument, from the L2 table
expiry_calendar (T251). 0 Dhan calls, read-only.

Prints JSON: {"NIFTY": {"2024-03": "weekly", "2025-07": "monthly", ...}, ...}

The kind rule (build_l2.py expiry_calendar, MEASURED against the raw NSE archives):
  - a calendar month that lists exactly ONE FUTURE → that month is 'monthly' (the single monthly of the month);
  - otherwise the LAST-LISTED expiry of the month is the monthly and the others are 'weekly'
    (BANKNIFTY 2024-01: weekly Wed 01-31 falls after the monthly Thu 01-25).
  Month kind = 'weekly' iff the month has ≥ 1 weekly-kind row, else 'monthly'.

Why this table and not the raw bhavcopy (D.expiries): the bhavcopy records each expiry only on its own expiry
day, so a weekly month lists 4–5 dates there and a monthly month 1 — the month-level kind cannot be read from
it. Measured 2026-10-22: NIFTY 2024-03 lists 03-07/14/21/28 (weekly); FINNIFTY 2024-03 lists 03-26 only
(monthly); from 2025-06 NIFTY is weekly all year while FINNIFTY / MIDCPNIFTY are monthly all year.

The builder's pre-2016 years carry short non-YYYY-MM expiry strings ('12-05-3'), so only 20xx keys come out
of the 20xx row groups (same rule e5opt-plan.js applies when it caches the map).

Usage:  python backtest-s3/lake/monthly-kinds.py [--table expiry_calendar] [--symbols NIFTY,BANKNIFTY,FINNIFTY,MIDCPNIFTY]
Selftest:  python backtest-s3/lake/monthly-kinds.py --selftest   (synthetic month; exit 0 = rule passes)
"""
import argparse
import json
import os
import sys

try:
    import duckdb
except ImportError:                                   # pragma: no cover
    print(json.dumps({'error': 'duckdb not installed (pip install duckdb)'}))
    sys.exit(2)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
LAKE = os.path.join(ROOT, 'data-s3', 'lake')
INDEX4 = ('NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY')


def kinds(con, pattern, syms, table='expiry_calendar'):
    """the month kind map {SYM: {ym: 'weekly'|'monthly'}} — the single source = the L2 `kind` column."""
    sql = f"""
        SELECT sym, substr(expiry::VARCHAR, 1, 7) AS ym,
               bool_or(kind = 'weekly') AS wk
        FROM read_parquet('{pattern.replace('\\', '/')}')
        WHERE sym IN ({', '.join(repr(s) for s in syms)})
        GROUP BY sym, ym
        ORDER BY sym, ym
    """
    res = {}
    for sym, ym, wk in con.sql(sql).fetchall():
        if not (len(ym) == 7 and ym.startswith('20')):    # drop the L2 builder's old-horizon '12-05-3'-style keys
            continue
        res.setdefault(sym, {})[ym] = 'weekly' if wk else 'monthly'
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--table', default='expiry_calendar')
    ap.add_argument('--symbols', default=','.join(INDEX4))
    ap.add_argument('--selftest', action='store_true')
    args = ap.parse_args()
    if args.selftest:
        selftest(); sys.exit(0)
    syms = [s.strip() for s in args.symbols.split(',') if s.strip()]
    dirpath = os.path.join(LAKE, 'parquet', args.table)
    if not os.path.isdir(dirpath):
        print(json.dumps({'error': f'no lake table {args.table} — build the lake first (T251)'}))
        sys.exit(2)
    pat = os.path.join(dirpath, '*', 'part.parquet').replace('\\', '/')
    con = duckdb.connect()
    print(json.dumps(kinds(con, pat, syms)))


def selftest():
    """one synthetic 'weekly' month (4 weekly-kind rows) + one 'monthly' month (2 rows, none weekly) + one
    old-horizon '12-05-3' row → expect {2024-03: weekly, 2024-04: monthly, 2024-05: monthly, short key dropped}."""
    import tempfile
    con = duckdb.connect()
    tmp = tempfile.mktemp(suffix='.parquet')
    con.sql(
        "COPY (SELECT * FROM (VALUES "
        "('NIFTY', '2024-03-07', 'weekly'), "
        "('NIFTY', '2024-03-14', 'weekly'), "
        "('NIFTY', '2024-03-21', 'weekly'), "
        "('NIFTY', '2024-03-28', 'weekly'), "
        "('NIFTY', '2024-03-28', 'monthly'), "
        "('NIFTY', '2024-04-25', 'monthly'), "
        "('NIFTY', '2024-05-28', 'monthly'), "
        "('NIFTY', '12-05-3', 'monthly') "
        ") AS t(sym, expiry, kind)) TO '" + tmp.replace('\\', '/') + "' WITH (FORMAT PARQUET)"
    )
    res = kinds(con, tmp.replace('\\', '/'), ['NIFTY'])
    assert res == {'NIFTY': {'2024-03': 'weekly', '2024-04': 'monthly', '2024-05': 'monthly'}}, res
    print('monthly-kinds selftest: 1/1 passed')


if __name__ == '__main__':
    main()
