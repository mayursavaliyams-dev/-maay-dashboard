#!/usr/bin/env python
"""
backtest-s3/lake/l2_checks.py — DATA LAKE A3 checks beyond coverage (DATA-LAKE.md §5) for quality.js: prints ONE JSON
object on stdout. Read-only on data-s3/lake/parquet, 0 network.

  seam          legacy → UDiFF (last legacy session vs first UDiFF session 2024-07-08): FUTSTK symbols on both days,
                rows per table, lot inferred (legacy) vs lot stated (UDiFF) on the same symbols, near-future close move.
  survivorship  FUTSTK symbols per year, symbols that LEFT F&O (last F&O day before the lake's last day) — kept, never
                dropped.
  outliers      F&O stock-days (cash_daily ∩ fo_membership) with |close ÷ previous own close − 1| ≥ 25 %, RAW prices.
                Flagged only, never "fixed"; explained = NULL until L2 corp_actions exists (verified splits / bonuses).
"""
import json, os, sys
import duckdb

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
PQ = os.path.join(ROOT, 'data-s3', 'lake', 'parquet').replace('\\', '/')
SEAM = '2024-07-08'
P = lambda t: f"read_parquet('{PQ}/{t}/*/part.parquet', hive_partitioning=1)"


def main():
    c = duckdb.connect(); out = {}
    last_legacy = c.execute(f"SELECT max(date) FROM {P('fut_daily')} WHERE date < '{SEAM}'").fetchone()[0]
    a, b = last_legacy, SEAM
    syms = c.execute(f"""SELECT count(*) FILTER (WHERE d1 AND d2), count(*) FILTER (WHERE d1 AND NOT d2), count(*) FILTER (WHERE d2 AND NOT d1) FROM
        (SELECT sym, bool_or(date = '{a}') d1, bool_or(date = '{b}') d2 FROM {P('fut_daily')} WHERE date IN ('{a}', '{b}') AND instrument = 'FUTSTK' GROUP BY sym)""").fetchone()
    rows = {t: dict(c.execute(f"SELECT date, count(*) FROM {P(t)} WHERE date IN ('{a}', '{b}') GROUP BY date").fetchall()) for t in ('fut_daily', 'opt_daily')}
    lot = c.execute(f"""SELECT count(*), count(*) FILTER (WHERE x.lot = y.lot), list(x.sym || ' ' || x.lot || '→' || y.lot) FILTER (WHERE x.lot <> y.lot)
        FROM {P('fo_membership')} x JOIN {P('fo_membership')} y ON x.sym = y.sym AND x.date = '{a}' AND y.date = '{b}'""").fetchone()
    mv = c.execute(f"""SELECT round(median(abs(y.near_close / x.near_close - 1)) * 100, 3), round(max(abs(y.near_close / x.near_close - 1)) * 100, 2)
        FROM {P('fut_summary')} x JOIN {P('fut_summary')} y ON x.sym = y.sym AND x.date = '{a}' AND y.date = '{b}' AND x.near_expiry = y.near_expiry""").fetchone()
    out['seam'] = {'legacyLast': a, 'udiffFirst': b, 'futstkBoth': syms[0], 'futstkOnlyLegacy': syms[1], 'futstkOnlyUdiff': syms[2],
                   'rows': {t: {a: v.get(a), b: v.get(b)} for t, v in rows.items()},
                   'lotCompared': lot[0], 'lotSame': lot[1], 'lotDiffer': (lot[2] or [])[:20],
                   'nearFutCloseMovePct': {'median': mv[0], 'max': mv[1]}}
    lastday = c.execute(f"SELECT max(date) FROM {P('fo_membership')}").fetchone()[0]
    per_year = dict(c.execute(f"SELECT year, count(DISTINCT sym) FROM {P('fo_membership')} GROUP BY year ORDER BY year").fetchall())
    left = c.execute(f"SELECT sym, min(date), max(date) FROM {P('fo_membership')} GROUP BY sym HAVING max(date) < '{lastday}' ORDER BY max(date)").fetchall()
    total = c.execute(f"SELECT count(DISTINCT sym) FROM {P('fo_membership')}").fetchone()[0]
    out['survivorship'] = {'lastDay': lastday, 'symbolsEver': total, 'symbolsPerYear': {str(k): v for k, v in per_year.items()},
                           'left': len(left), 'stillIn': total - len(left), 'leftSample': [{'sym': s, 'from': f, 'to': t} for s, f, t in left[-10:]]}
    s = f"""WITH s AS (SELECT x.date, x.sym, x.close, lag(x.close) OVER (PARTITION BY x.sym ORDER BY x.date) pc, lag(x.date) OVER (PARTITION BY x.sym ORDER BY x.date) pd
                       FROM {P('cash_daily')} x JOIN {P('fo_membership')} m ON m.date = x.date AND m.sym = x.sym)"""
    o = c.execute(s + """ SELECT date, sym, pd, pc, close, round((close / pc - 1) * 100, 2) r FROM s
        WHERE pc > 0 AND abs(close / pc - 1) >= 0.25 AND date_diff('day', pd::DATE, date::DATE) <= 5 ORDER BY date""").fetchall()
    gap = c.execute(s + " SELECT count(*) FROM s WHERE pc > 0 AND abs(close / pc - 1) >= 0.25 AND date_diff('day', pd::DATE, date::DATE) > 5").fetchone()[0]
    n = c.execute(f"SELECT count(*) FROM {P('cash_daily')} x JOIN {P('fo_membership')} m ON m.date = x.date AND m.sym = x.sym").fetchone()[0]
    ca = os.path.join(PQ, 'corp_actions', 'part.parquet')
    ver = {(d, s): (v, f) for s, d, v, f in c.execute(f"SELECT sym, ex_date, verdict, factor FROM read_parquet('{ca}')").fetchall()} if os.path.exists(ca) else None
    rows = [{'date': d, 'sym': s, 'prevDate': p, 'prev': pc, 'close': cl, 'retPct': r,
             'corpAction': (ver.get((d, s)) or (None,))[0] if ver is not None else None, 'factor': (ver.get((d, s)) or (None, None))[1] if ver is not None else None} for d, s, p, pc, cl, r in o]
    explained = sum(1 for x in rows if x['corpAction'] == 'VERIFIED') if ver is not None else None
    out['outliers'] = {'rule': '|close / previous own close - 1| >= 25 %, F&O stock-days, raw prices, previous close <= 5 calendar days back',
                       'stockDays': n, 'flagged': len(o), 'notComparedGap': gap,
                       'down': sum(1 for r in o if r[5] < 0), 'up': sum(1 for r in o if r[5] > 0), 'explained': explained,
                       'explainedWhy': 'a VERIFIED L2 corp_actions row that day (option re-pricing)' if ver is not None else 'L2 corp_actions (verified by option re-pricing) not built yet',
                       'unexplainedDown': sum(1 for x in rows if x['retPct'] < 0 and x['corpAction'] != 'VERIFIED') if ver is not None else None,
                       'rows': rows}
    if ver is not None and os.path.isdir(os.path.join(PQ, 'cash_adjusted')):
        # adjustment check: the ex-date open inside the previous session's range (± 10 %), raw vs adjusted prices
        r = c.execute(f"""WITH ca AS (SELECT sym, ex_date FROM read_parquet('{ca}') WHERE verified),
            j AS (SELECT r.date, r.sym, r.open, a.open AS aopen, lag(r.low) OVER w rl, lag(r.high) OVER w rh, lag(a.low) OVER w al, lag(a.high) OVER w ah, lag(r.date) OVER w pd
                  FROM {P('cash_daily')} r JOIN {P('cash_adjusted')} a ON a.date = r.date AND a.sym = r.sym WINDOW w AS (PARTITION BY r.sym ORDER BY r.date))
            SELECT count(*), count(*) FILTER (WHERE j.open BETWEEN rl * 0.9 AND rh * 1.1), count(*) FILTER (WHERE j.aopen BETWEEN al * 0.9 AND ah * 1.1)
            FROM j JOIN ca ON ca.sym = j.sym AND ca.ex_date = j.date WHERE j.pd IS NOT NULL""").fetchone()
        out['adjustmentCheck'] = {'rule': 'ex-date open inside [previous low x 0.9, previous high x 1.1]', 'actions': r[0], 'insideRaw': r[1], 'insideAdjusted': r[2]}
    if ver is not None:
        out['corpActions'] = {'rule': 'raw close moved >= 15 %; option ladder re-priced by the factor with OI carried (corp-actions.js judge)', 'candidates': len(ver),
                              'counts': dict(c.execute(f"SELECT verdict, count(*) FROM read_parquet('{ca}') GROUP BY 1 ORDER BY 2 DESC").fetchall()),
                              'factors': {str(f): k for f, k in c.execute(f"SELECT factor, count(*) FROM read_parquet('{ca}') WHERE verified GROUP BY 1 ORDER BY 2 DESC").fetchall()}}
    sys.stdout.reconfigure(encoding='utf-8'); print(json.dumps(out, default=str))


if __name__ == '__main__':
    main()
