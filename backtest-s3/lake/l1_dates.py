#!/usr/bin/env python
"""
backtest-s3/lake/l1_dates.py — rows per date for every L1 table under data-s3/lake/parquet (read-only, 0 network).
Used by backtest-s3/lake/quality.js (T252). Prints one JSON object: { "<table>": { "<YYYY-MM-DD>": rows, ... }, ... }.

  python backtest-s3/lake/l1_dates.py [--root data-s3/lake/parquet]
"""
import argparse, glob, json, os
import duckdb

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
L1 = {'cash_daily', 'fut_daily', 'opt_daily', 'participant_oi', 'ban_list', 'index_daily'}

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--root', default=os.path.join(ROOT, 'data-s3', 'lake', 'parquet'))
    a = ap.parse_args(); out = {}
    for d in sorted(glob.glob(os.path.join(a.root, '*'))):
        if os.path.basename(d) not in L1: continue          # L2 tables (corp_actions has no `date`) are not coverage inputs
        files = glob.glob(os.path.join(d, '**', '*.parquet'), recursive=True)
        if not files: continue
        q = "SELECT CAST(date AS VARCHAR) AS d, count(*) FROM read_parquet(?, hive_partitioning=false) GROUP BY 1 ORDER BY 1"
        out[os.path.basename(d)] = {r[0][:10]: int(r[1]) for r in duckdb.execute(q, [[f.replace('\\', '/') for f in files]]).fetchall()}
    print(json.dumps(out))
