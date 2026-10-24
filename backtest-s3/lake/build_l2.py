#!/usr/bin/env python
"""
backtest-s3/lake/build_l2.py — DATA LAKE L2 derived tables (data-s3/lake/DATA-LAKE.md §4), rebuilt from L1 only with
DuckDB, one part.parquet per year (written to .tmp, then renamed → a killed build never leaves a half file). 0 network.

  python backtest-s3/lake/build_l2.py [--tables fo_membership,expiry_calendar,fut_summary,opt_summary] [--years 2012,2013]
  python backtest-s3/lake/build_l2.py --tables corp_actions   (after node backtest-s3/lake/corp-actions-lake.js; one file)
  python backtest-s3/lake/build_l2.py --selftest        (tiny synthetic lake in a temp dir; exit 0 = every check passed)

Readings fixed here (stated, not guessed):
  - fo_membership: a stock is in F&O on a day it has a FUTSTK row. lot / lot_src = the NEAR future's (lots of far
    months can differ in a lot-change month). in_ban NULL when that day's raw ban file is absent (archive 404), never false.
  - expiry_calendar (per date, sym, calendar month of the expiry): exactly ONE future listed in that month → that
    future's expiry is 'monthly', every other expiry of the month 'weekly' (BANKNIFTY 2024-01: weekly Wed 01-31 falls
    AFTER the monthly Thu 01-25); otherwise (no future = beyond the futures horizon, or several = FINNIFTY's weekly
    futures 2021-01 → 2021-10, measured) the month's LAST listed expiry is 'monthly', the others 'weekly'.
    (Replaces DATA-LAKE.md v1's ">= 3 expiries in the month" reading, which calls a horizon month with 1–2 listed
    weeklies monthly.)
  - opt_summary uses the NEAREST option expiry of the day (on an expiry day = that day). ATM = the strike nearest the
    reference close (ties → lower strike); reference = cash_daily close (stocks, raw — same basis as the raw strikes)
    or index_daily close (indices, Dhan); no reference → ATM / straddle NULL. A leg counts only if it traded that day
    (contracts > 0). max-OI strike ties → lower strike.
"""
import argparse, glob, os, shutil, sys, tempfile
import duckdb

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
LAKE = os.path.join(ROOT, 'data-s3', 'lake')
TABLES = ['fo_membership', 'expiry_calendar', 'fut_summary', 'opt_summary', 'cash_adjusted']   # cash_adjusted needs corp_actions first


def pq(lake, table, year=None):
    p = os.path.join(lake, 'parquet', table, f'year={year}', 'part.parquet') if year is not None else os.path.join(lake, 'parquet', table, 'part.parquet')
    return p.replace('\\', '/') if os.path.exists(p) else None


def ban_days(lake, year):
    out = []
    for f in glob.glob(os.path.join(lake, 'raw', 'ban', str(year), '*.csv')):
        b = os.path.basename(f)[-12:-4]                      # fo_secban_DDMMYYYY.csv
        out.append(f'{b[4:8]}-{b[2:4]}-{b[0:2]}')
    return sorted(out)


SQL = {
    'fo_membership': """
WITH r AS (SELECT date, sym, expiry, lot, lot_src, row_number() OVER (PARTITION BY date, sym ORDER BY expiry) rn
           FROM read_parquet('{fut}') WHERE instrument = 'FUTSTK'),
     b AS (SELECT DISTINCT date, sym FROM {ban})
SELECT r1.date, r1.sym, true AS in_fo, r1.lot, r1.lot_src, r1.expiry AS near_expiry, r2.expiry AS next_expiry,
       CASE WHEN r1.date IN (SELECT d FROM bandays) THEN b.sym IS NOT NULL END AS in_ban,
       'fut_daily+ban_list' AS src
FROM r r1 LEFT JOIN r r2 ON r2.date = r1.date AND r2.sym = r1.sym AND r2.rn = 2
LEFT JOIN b ON b.date = r1.date AND b.sym = r1.sym
WHERE r1.rn = 1 ORDER BY r1.date, r1.sym""",
    'expiry_calendar': """
WITH e AS (SELECT DISTINCT date, sym, expiry, true AS f, false AS o FROM read_parquet('{fut}')
           UNION ALL SELECT DISTINCT date, sym, expiry, false, true FROM read_parquet('{opt}')),
     g AS (SELECT date, sym, expiry, bool_or(f) AS has_fut, bool_or(o) AS has_opt FROM e GROUP BY ALL),
     m AS (SELECT *, count(*) OVER w AS expiries_in_month, count(*) FILTER (WHERE has_fut) OVER w AS futs_in_month,
                  max(expiry) OVER w AS last_in_month
           FROM g WINDOW w AS (PARTITION BY date, sym, substr(expiry, 1, 7)))
SELECT date, sym, expiry, has_fut, has_opt, expiries_in_month, futs_in_month,
       CASE WHEN futs_in_month = 1 THEN (CASE WHEN has_fut THEN 'monthly' ELSE 'weekly' END)
            WHEN expiry = last_in_month THEN 'monthly' ELSE 'weekly' END AS kind,
       'fut_daily+opt_daily' AS src
FROM m ORDER BY date, sym, expiry""",
    'fut_summary': """
WITH r AS (SELECT *, row_number() OVER (PARTITION BY date, sym ORDER BY expiry) rn FROM read_parquet('{fut}'))
SELECT date, sym, any_value(instrument) AS instrument,
       max(CASE WHEN rn = 1 THEN expiry END) AS near_expiry, max(CASE WHEN rn = 1 THEN close END) AS near_close,
       max(CASE WHEN rn = 2 THEN expiry END) AS next_expiry, max(CASE WHEN rn = 2 THEN close END) AS next_close,
       sum(oi) AS oi_sum, sum(chg_oi) AS chg_oi_sum,
       CASE WHEN sum(oi) - sum(chg_oi) > 0 THEN round(100.0 * sum(chg_oi) / (sum(oi) - sum(chg_oi)), 3) END AS oi_chg_pct,
       sum(contracts) AS contracts_sum, count(*) AS expiries, 'fut_daily' AS src
FROM r GROUP BY date, sym ORDER BY date, sym""",
    'opt_summary': """
WITH ne AS (SELECT date, sym, min(expiry) AS expiry FROM read_parquet('{opt}') GROUP BY ALL),
     o AS (SELECT x.* FROM read_parquet('{opt}') x JOIN ne USING (date, sym, expiry)),
     agg AS (SELECT date, sym, expiry, any_value(instrument) AS instrument,
                    sum(oi) FILTER (WHERE type = 'PE') AS pe_oi, sum(oi) FILTER (WHERE type = 'CE') AS ce_oi,
                    sum(contracts) FILTER (WHERE type = 'PE') AS pe_vol, sum(contracts) FILTER (WHERE type = 'CE') AS ce_vol
             FROM o GROUP BY ALL),
     mx AS (SELECT date, sym, type, strike, row_number() OVER (PARTITION BY date, sym, type ORDER BY oi DESC NULLS LAST, strike) rn
            FROM o WHERE oi IS NOT NULL),
     ref AS ({ref}),
     st AS (SELECT date, sym, strike, max(CASE WHEN type = 'CE' AND contracts > 0 THEN close END) AS ce,
                   max(CASE WHEN type = 'PE' AND contracts > 0 THEN close END) AS pe
            FROM o GROUP BY ALL),
     atm AS (SELECT st.*, ref.ref, ref.ref_src,
                    row_number() OVER (PARTITION BY st.date, st.sym ORDER BY abs(st.strike - ref.ref), st.strike) rn
             FROM st JOIN ref USING (date, sym))
SELECT agg.date, agg.sym, agg.instrument, agg.expiry,
       CASE WHEN ce_oi > 0 THEN round(pe_oi / ce_oi, 4) END AS pcr_oi,
       CASE WHEN ce_vol > 0 THEN round(pe_vol / ce_vol, 4) END AS pcr_vol,
       mce.strike AS max_oi_ce_strike, mpe.strike AS max_oi_pe_strike,
       atm.ref AS ref_close, atm.ref_src, atm.strike AS atm_strike,
       atm.ce + atm.pe AS atm_straddle_close,
       CASE WHEN atm.ref > 0 THEN round(100.0 * (atm.ce + atm.pe) / atm.ref, 4) END AS straddle_pct,
       'opt_daily+' || coalesce(atm.ref_src, 'no-ref') AS src
FROM agg
LEFT JOIN mx mce ON mce.date = agg.date AND mce.sym = agg.sym AND mce.type = 'CE' AND mce.rn = 1
LEFT JOIN mx mpe ON mpe.date = agg.date AND mpe.sym = agg.sym AND mpe.type = 'PE' AND mpe.rn = 1
LEFT JOIN atm ON atm.date = agg.date AND atm.sym = agg.sym AND atm.rn = 1
ORDER BY agg.date, agg.sym""",
    'cash_adjusted': """
WITH ca AS (SELECT sym, ex_date, factor FROM read_parquet('{ca}') WHERE verified AND factor > 0),
     x AS (SELECT c.date, c.sym, c.open, c.high, c.low, c.close, c.volume, c.deliv_qty, c.deliv_pct, c.src,
                  coalesce((SELECT exp(sum(ln(ca.factor))) FROM ca WHERE ca.sym = c.sym AND ca.ex_date > c.date), 1.0) AS adj,
                  coalesce(c.src LIKE 'cm%', false) AS is_cm
           FROM read_parquet('{cash}') c)
SELECT date, sym,
       CASE WHEN is_cm THEN round(open * adj, 4) END AS open,
       CASE WHEN is_cm THEN round(high * adj, 4) END AS high,
       CASE WHEN is_cm THEN round(low * adj, 4) END AS low,
       round(close * adj, 4) AS close,
       CASE WHEN is_cm AND adj > 0 THEN round(volume / adj) END AS volume,
       CASE WHEN is_cm THEN round(adj, 6) END AS adj_factor,
       CASE WHEN is_cm AND deliv_qty IS NOT NULL AND adj > 0 THEN round(deliv_qty / adj, 1) END AS deliv_qty,
       CASE WHEN deliv_pct IS NOT NULL AND adj > 0 THEN round(deliv_pct / adj, 4) END AS deliv_pct,
       src
FROM x ORDER BY date, sym""",
}


def build(table, year, lake=LAKE, con=None):
    con = con or duckdb.connect()
    fut, opt = pq(lake, 'fut_daily', year), pq(lake, 'opt_daily', year)
    if table in ('fo_membership', 'fut_summary') and not fut: return None
    if table == 'opt_summary' and not opt: return None
    if table == 'expiry_calendar' and not (fut and opt): return None
    if table == 'fo_membership':
        ban = pq(lake, 'ban_list', year)
        con.execute('CREATE OR REPLACE TEMP TABLE bandays (d VARCHAR)')
        days = ban_days(lake, year)
        if days: con.executemany('INSERT INTO bandays VALUES (?)', [(d,) for d in days])
        sql = SQL[table].format(fut=fut, ban=f"read_parquet('{ban}')" if ban else '(SELECT NULL::VARCHAR AS date, NULL::VARCHAR AS sym WHERE false)')
    elif table == 'cash_adjusted':
        cash, ca = pq(lake, 'cash_daily', year), pq(lake, 'corp_actions')
        if not (cash and ca): return None
        sql = SQL[table].format(cash=cash, ca=ca)
    elif table == 'opt_summary':
        parts = []
        cash, idx = pq(lake, 'cash_daily', year), pq(lake, 'index_daily')
        if cash: parts.append(f"SELECT date, sym, close AS ref, 'cash_daily' AS ref_src FROM read_parquet('{cash}') WHERE close IS NOT NULL")
        if idx: parts.append(f"SELECT date, sym, close, 'index_daily' FROM read_parquet('{idx}') WHERE close IS NOT NULL AND substr(date, 1, 4) = '{year}'")
        ref = ' UNION ALL '.join(parts) if parts else 'SELECT NULL::VARCHAR AS date, NULL::VARCHAR AS sym, NULL::DOUBLE AS ref, NULL::VARCHAR AS ref_src WHERE false'
        sql = SQL[table].format(opt=opt, ref=ref)
    else:
        sql = SQL[table].format(fut=fut, opt=opt)
    d = os.path.join(lake, 'parquet', table, f'year={year}'); os.makedirs(d, exist_ok=True)
    tmp = os.path.join(d, 'part.parquet.tmp').replace('\\', '/')
    con.execute(f"COPY ({sql}) TO '{tmp}' (FORMAT parquet, COMPRESSION zstd)")
    os.replace(tmp, os.path.join(d, 'part.parquet'))
    return con.execute(f"SELECT count(*) FROM read_parquet('{os.path.join(d, 'part.parquet')}')".replace('\\', '/')).fetchone()[0]


def build_corp_actions(lake=LAKE):
    """data-s3/lake/l2/corp_actions.json (backtest-s3/lake/corp-actions-lake.js) → parquet/corp_actions/part.parquet"""
    import json, pyarrow as pa, pyarrow.parquet as pqw
    src = os.path.join(lake, 'l2', 'corp_actions.json')
    if not os.path.exists(src): return None
    rows = json.load(open(src, encoding='utf-8'))['rows']
    d = os.path.join(lake, 'parquet', 'corp_actions'); os.makedirs(d, exist_ok=True)
    pqw.write_table(pa.Table.from_pylist(rows), os.path.join(d, 'part.parquet.tmp'), compression='zstd')
    os.replace(os.path.join(d, 'part.parquet.tmp'), os.path.join(d, 'part.parquet'))
    return len(rows)


def selftest():
    import pyarrow as pa, pyarrow.parquet as pqw, pandas as pd
    na = lambda v: v is None or bool(pd.isna(v))
    lake = tempfile.mkdtemp(prefix='s3-l2-')
    try:
        def put(table, cols, year=2024):
            d = os.path.join(lake, 'parquet', table, f'year={year}') if year else os.path.join(lake, 'parquet', table)
            os.makedirs(d, exist_ok=True); pqw.write_table(pa.table(cols), os.path.join(d, 'part.parquet'))
        D1, D2 = '2024-01-01', '2024-01-02'
        put('fut_daily', {'date': [D1, D1, D1, D2, D1, D1, D1, D1, D1], 'sym': ['ABC', 'ABC', 'ABC', 'ABC', 'NIFTY', 'BNK', 'FIN', 'FIN', 'FIN'],
                          'instrument': ['FUTSTK'] * 4 + ['FUTIDX'] * 5,
                          'expiry': ['2024-01-25', '2024-02-29', '2024-03-28', '2024-01-25', '2024-01-25', '2024-01-25', '2024-01-09', '2024-01-16', '2024-01-30'],
                          'close': [101.0, 102.0, 103.0, 99.0, 21000.0, 47000.0, 20000.0, 20010.0, 20020.0],
                          'oi': [1000.0, 200.0, 50.0, 1100.0, 9.0, 1.0, 1.0, 1.0, 1.0], 'chg_oi': [100.0, 50.0, 50.0, 100.0, 1.0, 0.0, 0.0, 0.0, 0.0],
                          'contracts': [10.0, 2.0, 1.0, 9.0, 5.0, 1.0, 1.0, 1.0, 1.0], 'lot': [500, 400, 400, 500, 50, 15, 40, 40, 40], 'lot_src': ['inferred'] * 9})
        put('opt_daily', {'date': [D1] * 16, 'sym': ['ABC'] * 8 + ['NIFTY'] * 5 + ['BNK'] * 3, 'instrument': ['OPTSTK'] * 8 + ['OPTIDX'] * 8,
                          'expiry': ['2024-01-25'] * 6 + ['2024-02-29'] * 2 + ['2024-01-04', '2024-01-11', '2024-01-18', '2024-01-25', '2024-06-27'] + ['2024-01-17', '2024-01-25', '2024-01-31'],
                          'strike': [95.0, 95.0, 100.0, 100.0, 105.0, 105.0, 100.0, 100.0] + [21000.0] * 5 + [47000.0] * 3,
                          'type': ['CE', 'PE', 'CE', 'PE', 'CE', 'PE', 'CE', 'PE'] + ['CE'] * 8,
                          'close': [7.0, 1.0, 3.0, 2.5, 1.0, 5.0, 6.0, 4.0, 50.0, 80.0, 90.0, 120.0, 900.0, 300.0, 400.0, 500.0],
                          'oi': [10.0, 300.0, 400.0, 200.0, 400.0, 20.0, 5.0, 5.0] + [1.0] * 8,
                          'contracts': [1.0, 2.0, 5.0, 0.0, 3.0, 1.0, 1.0, 1.0] + [1.0] * 8})
        put('cash_daily', {'date': [D1, D2, D1], 'sym': ['ABC', 'ABC', 'XYZ'], 'open': [100.0, 50.0, 10.0], 'high': [102.0, 51.0, 10.0], 'low': [99.0, 49.0, 10.0],
                           'close': [101.0, 50.0, 10.0], 'volume': [1000.0, 2100.0, 5.0],
                           'deliv_qty': [400.0, 800.0, None], 'deliv_pct': [40.0, 80.0, None],
                           'src': ['cm01JAN2024bhav.csv.zip', 'bt-data/bhav-equity/eq-20240102.csv.gz', 'bt-data/bhav-equity/eq-20240101.csv.gz']})
        put('corp_actions', {'sym': ['ABC', 'XYZ'], 'ex_date': [D2, D2], 'factor': [0.5, 0.2], 'verified': [True, False]}, year=None)
        put('ban_list', {'date': [D1], 'sym': ['ABC']})
        os.makedirs(os.path.join(lake, 'raw', 'ban', '2024'), exist_ok=True)
        open(os.path.join(lake, 'raw', 'ban', '2024', 'fo_secban_01012024.csv'), 'w').write('x\n1,ABC\n')   # 2024-01-02: no ban file
        con = duckdb.connect(); n = 0
        def ok(c, m):
            nonlocal n; n += 1
            if not c: print('  FAIL', m); sys.exit(1)
            print('  ok', m)
        for t in TABLES: build(t, 2024, lake, con)
        rd = lambda t: con.execute(f"SELECT * FROM read_parquet('{pq(lake, t, 2024)}')").fetchdf()
        m = rd('fo_membership')
        ok(len(m) == 2 and set(m.sym) == {'ABC'}, 'fo_membership: one row per stock-day, FUTSTK only (NIFTY out)')
        a = m[m.date == D1].iloc[0]
        ok(a.lot == 500 and a.near_expiry == '2024-01-25' and a.next_expiry == '2024-02-29', 'lot + near/next expiry from the NEAR future')
        ok(bool(a.in_ban) is True and na(m[m.date == D2].iloc[0].in_ban), 'in_ban true from ban_list; NULL (not false) when the ban file is absent')
        e = rd('expiry_calendar')
        k = dict(zip(zip(e.sym, e.expiry), e.kind))
        ok(k[('NIFTY', '2024-01-25')] == 'monthly' and k[('NIFTY', '2024-01-04')] == 'weekly' and k[('NIFTY', '2024-01-18')] == 'weekly', 'NIFTY: future expiry = monthly, the other January expiries = weekly')
        ok(k[('ABC', '2024-02-29')] == 'monthly' and k[('ABC', '2024-03-28')] == 'monthly', 'stock expiries with a future = monthly')
        ok(k[('BNK', '2024-01-25')] == 'monthly' and k[('BNK', '2024-01-31')] == 'weekly' and k[('BNK', '2024-01-17')] == 'weekly', 'one future in the month: a weekly AFTER the monthly stays weekly (BANKNIFTY 2024-01-31)')
        ok(k[('FIN', '2024-01-30')] == 'monthly' and k[('FIN', '2024-01-09')] == 'weekly' and k[('FIN', '2024-01-16')] == 'weekly', 'weekly futures (FINNIFTY 2021): the month\'s last expiry = monthly')
        ok(k[('NIFTY', '2024-06-27')] == 'monthly', 'beyond the futures horizon: the month\'s last listed expiry = monthly')
        f = rd('fut_summary'); r = f[(f.sym == 'ABC') & (f.date == D1)].iloc[0]
        ok(r.near_close == 101.0 and r.next_close == 102.0 and r.oi_sum == 1250.0 and r.chg_oi_sum == 200.0 and abs(r.oi_chg_pct - 19.048) < 1e-9, 'fut_summary: near/next close, OI summed, oi_chg_pct = 200 / 1050')
        o = rd('opt_summary'); s = o[o.sym == 'ABC'].iloc[0]
        ok(s.expiry == '2024-01-25' and abs(s.pcr_oi - 520 / 810) < 1e-4 and abs(s.pcr_vol - 3 / 9) < 1e-4, 'opt_summary: nearest expiry only; PCR OI / volume = puts ÷ calls')
        ok(s.max_oi_ce_strike == 100.0 and s.max_oi_pe_strike == 95.0, 'max-OI strikes; CE tie 100 / 105 → lower strike')
        ok(s.atm_strike == 100.0 and s.ref_src == 'cash_daily' and na(s.atm_straddle_close) and na(s.straddle_pct), 'ATM 100 nearest 101; PE leg did not trade → straddle NULL')
        x = o[o.sym == 'NIFTY'].iloc[0]
        ok(x.expiry == '2024-01-04' and na(x.atm_strike) and x.src == 'opt_daily+no-ref', 'index with no reference close → ATM NULL, never guessed')
        ca = rd('cash_adjusted'); g = lambda s, d: ca[(ca.sym == s) & (ca.date == d)].iloc[0]
        ok(g('ABC', D1).close == 50.5 and g('ABC', D1).volume == 2000 and g('ABC', D1).adj_factor == 0.5, 'cash_adjusted: before a VERIFIED 0.5 action, prices × 0.5 and volume ÷ 0.5')
        ok(na(g('ABC', D2).open) and na(g('ABC', D2).high) and na(g('ABC', D2).low), 'post-seam bhav-equity row: O/H/L NULL, never guessed')
        ok(g('ABC', D2).close == 50.0 and na(g('ABC', D2).adj_factor) and na(g('ABC', D2).volume), 'on / after the ex-date: close unchanged, cm-only fields NULL')
        ok(g('XYZ', D1).close == 10.0 and na(g('XYZ', D1).adj_factor) and na(g('XYZ', D1).deliv_pct),
           'an action that is NOT verified never adjusts (close raw; deliv columns, being scaled by the unknown factor, are NULL — never guessed)')
        ok(g('ABC', D1).deliv_qty == 800.0 and abs(g('ABC', D1).deliv_pct - 80.0) < 1e-9, 'cm-era deliv columns scaled by the same factor (400/0.5, 40/0.5)')
        print(f'lake-l2 selftest: {n}/{n} passed')
    finally:
        shutil.rmtree(lake, ignore_errors=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('--tables', default=','.join(TABLES)); ap.add_argument('--years', default=','.join(str(y) for y in range(2012, 2027))); ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')    # Windows console is cp1252
    if a.selftest: selftest(); sys.exit(0)
    con = duckdb.connect(); T = a.tables.split(',')
    if 'corp_actions' in T: print('corp_actions', build_corp_actions(), flush=True); T = [t for t in T if t != 'corp_actions']
    for y in [int(v) for v in a.years.split(',')] if T else []:
        print(y, {t: build(t, y, LAKE, con) for t in T}, flush=True)
