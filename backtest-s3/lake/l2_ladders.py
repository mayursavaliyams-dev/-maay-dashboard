#!/usr/bin/env python
"""
backtest-s3/lake/l2_ladders.py — input for backtest-s3/lake/corp-actions-lake.js (L2 corp_actions): every F&O stock-day
whose RAW close moved >= --min (default 15 %) from its previous own close (<= 5 calendar days back), with the stock's
option ladder (expiry, strike, type, oi) on the previous opt_daily session and on that day. JSON on stdout. Read-only.

  python backtest-s3/lake/l2_ladders.py [--min 0.15]
"""
import argparse, json, os, sys
import duckdb

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PQ = os.path.join(ROOT, 'data-s3', 'lake', 'parquet').replace('\\', '/')
P = lambda t: f"read_parquet('{PQ}/{t}/*/part.parquet', hive_partitioning=1)"


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--min', type=float, default=0.15); a = ap.parse_args()
    c = duckdb.connect()
    cand = c.execute(f"""WITH s AS (SELECT x.date, x.sym, x.close, lag(x.close) OVER (PARTITION BY x.sym ORDER BY x.date) pc, lag(x.date) OVER (PARTITION BY x.sym ORDER BY x.date) pd
                                    FROM {P('cash_daily')} x JOIN {P('fo_membership')} m ON m.date = x.date AND m.sym = x.sym)
        SELECT date, sym, pd, round(close / pc, 4) FROM s WHERE pc > 0 AND abs(close / pc - 1) >= {a.min} AND date_diff('day', pd::DATE, date::DATE) <= 5 ORDER BY date, sym""").fetchall()
    c.execute('CREATE TEMP TABLE cand (date VARCHAR, sym VARCHAR)'); c.executemany('INSERT INTO cand VALUES (?, ?)', [(d, s) for d, s, _, _ in cand])
    # previous opt_daily session of that stock (a mock / missing day never counts: it has no rows)
    prev = dict(((d, s), p) for d, s, p in c.execute(f"""SELECT cand.date, cand.sym, (SELECT max(o.date) FROM {P('opt_daily')} o WHERE o.sym = cand.sym AND o.date < cand.date
                                                         AND o.year BETWEEN (substr(cand.date, 1, 4)::INT - 1) AND (substr(cand.date, 1, 4)::INT + 1)) FROM cand""").fetchall())
    want = {(d, s) for d, s, _, _ in cand} | {(p, s) for (d, s), p in prev.items() if p}
    c.execute('CREATE TEMP TABLE want (date VARCHAR, sym VARCHAR)'); c.executemany('INSERT INTO want VALUES (?, ?)', list(want))
    lad = {}
    for d, s, e, k, t, oi in c.execute(f"SELECT o.date, o.sym, o.expiry, o.strike, o.type, o.oi FROM {P('opt_daily')} o JOIN want USING (date, sym)").fetchall():
        lad.setdefault((d, s), []).append({'expiry': e, 'strike': k, 'type': t, 'oi': oi or 0})
    out = [{'sym': s, 'exDate': d, 'prevCash': pd, 'prevOpt': prev.get((d, s)), 'gapRatio': r,
            'before': lad.get((prev.get((d, s)), s), []), 'ex': lad.get((d, s), [])} for d, s, pd, r in cand]
    sys.stdout.reconfigure(encoding='utf-8'); print(json.dumps({'min': a.min, 'rows': out}))


if __name__ == '__main__':
    main()
