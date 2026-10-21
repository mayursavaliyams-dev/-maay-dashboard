#!/usr/bin/env python
"""
backtest-s3/d1-parity.py — T253 parity check: the 10 D1 confirm-list cells re-computed straight from the data
lake with code written from STRATEGY-S3-D1.md v1 + addendum A1 only (d1-build.py / d1-lift.py are NOT imported):
  F26 results_near = yes -> BIG, BIG_DOWN · F27 in_ban = yes -> GAP3, GAP3_DOWN · F17 gap_count20 = 2+ -> GAP3_UP ·
  F23 vix_level > 20 -> GAP3_UP · F11 straddle_pct Q5 -> GAP3, GAP3_UP (quintile edges re-computed, R9) ·
  F28 expiry_week = yes -> OPT2X, OPT2X_PE (R6 strike match on opt_daily)
Compares universe size, exclusions, label / feature non-NULL counts, base-rate hits, edges and the cell n / hits with
data-s3/d1/stock_days-<period>.json and data-s3/d1/{discovery,confirmation}-cells.json, both periods; for the
confirmation period also the date-cluster bootstrap (§4: 1,000 draws of whole dates, cell AND base rate per draw)
CI bounds (tolerance 0.05) and the FILTER / CONTEXT / DROP verdict (must be equal).
(Not re-done: straddle_pct is read as stored in opt_summary; its ATM rule and the expiry_calendar monthly rule are
not re-derived.)

Not a new trial: same cells, same data, same frozen rules -> nothing is added to the trials ledger.
0 network, read-only on the lake.

  python backtest-s3/d1-parity.py              -> reports/s3/d1-parity-<today>.json (+ a printed table); exit 0 = all match
  python backtest-s3/d1-parity.py --selftest   (synthetic Wilder ATR / label / gap / window checks; exit 0 = all passed)
"""
import argparse, datetime, glob, hashlib, json, os, sys, time
import numpy as np
import duckdb

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
LAKE = os.path.join(ROOT, 'data-s3', 'lake', 'parquet')
D1 = os.path.join(ROOT, 'data-s3', 'd1')
SPEC = os.path.join(ROOT, 'STRATEGY-S3-D1.md')
PERIODS = {'discovery': ('2012-01-01', '2019-12-31'), 'confirmation': ('2020-01-01', '2026-10-14')}
LABELS = ['BIG', 'BIG_DOWN', 'GAP3', 'GAP3_UP', 'GAP3_DOWN']
CELLS = [('results_near', 'yes', 'BIG'), ('results_near', 'yes', 'BIG_DOWN'), ('in_ban', 'yes', 'GAP3'),
         ('in_ban', 'yes', 'GAP3_DOWN'), ('gap_count20', '2+', 'GAP3_UP'), ('vix_level', '>20', 'GAP3_UP')]
FEATS = ['results_near', 'in_ban', 'gap_count20', 'vix_level', 'straddle_pct']
Q5_CELLS = [('straddle_pct', 'Q5', 'GAP3'), ('straddle_pct', 'Q5', 'GAP3_UP')]  # edges re-computed here (R9), then Q5 = > e4
OPT_CELLS = [('expiry_week', 'yes', 'OPT2X'), ('expiry_week', 'yes', 'OPT2X_PE')]
OPT_LABELS = ['OPT2X', 'OPT2X_CE', 'OPT2X_PE']


def files(table):
    return '[' + ', '.join("'" + p.replace('\\', '/') + "'" for p in sorted(glob.glob(os.path.join(LAKE, table, 'year=*', 'part.parquet')))) + ']'


def atr_wilder(h, l, c):
    """One segment. tr[k] from k = 1; atr[k] known after row k closes: mean of tr[1..14] at k = 14, then Wilder (R3)."""
    n = len(c)
    atr = [float('nan')] * n
    tr = [float('nan')] * n
    for k in range(1, n):
        tr[k] = max(h[k] - l[k], abs(h[k] - c[k - 1]), abs(l[k] - c[k - 1]))
    if n > 14:
        atr[14] = sum(tr[1:15]) / 14.0
        for k in range(15, n):
            atr[k] = (atr[k - 1] * 13.0 + tr[k]) / 14.0
    return atr


def big_labels(o, h, l, c, c1, atr1):
    """(BIG_UP, BIG_DOWN) or (None, None) when ATR14(d-1) is unknown. Spec §2 + R5."""
    if atr1 != atr1:
        return None, None
    rng = h - l
    cp = (c - l) / rng if rng > 0 else None
    up = (c - c1) >= 2.0 * atr1 or (cp is not None and rng >= 2.5 * atr1 and cp >= 0.8)
    dn = (c - c1) <= -2.0 * atr1 or (cp is not None and rng >= 2.5 * atr1 and cp <= 0.2)
    return bool(up), bool(dn)


def gap(o, c1):
    return round(o / c1 - 1.0, 10)                              # float edge: an exact 2 % / 3 % gap counts


def gap_count20(o, c, k, start):
    """F17 for row k (= day d) of a segment starting at `start`: gaps >= 2 % on rows d-20 .. d-1, each against its own
    previous close -> needs rows d-21 .. d-1 in the segment, else NULL (R2 / R3)."""
    if k - start < 21:
        return None
    return sum(1 for j in range(k - 20, k) if abs(gap(o[j], c[j - 1])) >= 0.02)


def vix_bucket(v):
    if v is None:
        return None
    return '<13' if v < 13 else ('>20' if v > 20 else '13-20')


def window_bounds(sess, i):
    """F26 window: sessions d-3 ... d+3; beyond the last session, calendar days (R8)."""
    lo = sess[i - 3] if i >= 3 else None
    last = len(sess) - 1
    if i + 3 <= last:
        hi = sess[i + 3]
    else:
        hi = (datetime.date.fromisoformat(sess[last]) + datetime.timedelta(days=i + 3 - last)).isoformat()
    return lo, hi


def tally(bd, key, d, v):
    """per-date [n, hits] for the confirmation date-cluster bootstrap."""
    t = bd.setdefault((key, d), [0, 0])
    t[0] += 1
    t[1] += bool(v)


def opt2x_value(ct1, close1, high_d, ct_d):
    """R6 for the chosen contract: not traded on d-1 -> NULL; no row / no trade on d -> False; else high(d) >= 2 x close(d-1)."""
    if ct1 is None or close1 is None or not (ct1 > 0 and close1 > 0):
        return None
    if high_d is None or ct_d is None or not ct_d > 0:
        return False
    return bool(high_d >= 2.0 * close1)


# R6: expiry = nearest listed on d-1 with E > d; strike nearest the RAW close(d-1), ties -> lower; then that contract on d
OPT2X_PARITY_SQL = """
WITH s AS (SELECT * FROM pr WHERE d BETWEEN '{a}' AND '{b}'),
e AS (SELECT s.sym, s.d, min(o.expiry) AS ex FROM s JOIN oy o ON o.sym = s.sym AND o.date = s.d1 AND o.expiry > s.d GROUP BY 1, 2),
c AS (SELECT s.sym, s.d, e.ex, o.type, o.strike, o.close AS close1, o.contracts AS ct1,
             row_number() OVER (PARTITION BY s.sym, s.d, o.type ORDER BY abs(o.strike - s.c_raw), o.strike) AS rn
      FROM s JOIN e ON e.sym = s.sym AND e.d = s.d JOIN oy o ON o.sym = s.sym AND o.date = s.d1 AND o.expiry = e.ex)
SELECT c.sym, c.d, c.type, c.close1, c.ct1, t.high AS high_d, t.contracts AS ct_d
FROM c LEFT JOIN oy t ON t.sym = c.sym AND t.date = c.d AND t.expiry = c.ex AND t.strike = c.strike AND t.type = c.type
WHERE c.rn = 1"""


def opt2x_cells(con, opt_rows, out):
    """OPT2X / OPT2X_CE / OPT2X_PE labels + F28 expiry_week on the label-valid stock-days, year by year (opt_daily is big)."""
    import pandas as pd
    pr = pd.DataFrame(opt_rows, columns=['sym', 'd', 'd1', 'period'])
    con.register('pr0', pr)
    con.execute(f"""CREATE OR REPLACE TEMP TABLE pr AS SELECT p.*, r.close AS c_raw FROM pr0 p
        LEFT JOIN (SELECT CAST(date AS VARCHAR) AS date, sym, close FROM read_parquet({files('cash_daily')})) r ON r.sym = p.sym AND r.date = p.d1""")
    dup = con.execute("SELECT count(*) - (SELECT count(*) FROM pr0) FROM pr").fetchone()[0]
    exd = set(con.execute(f"SELECT sym, ex_date FROM read_parquet('{os.path.join(LAKE, 'corp_actions', 'part.parquet').replace(chr(92), '/')}') WHERE verified").fetchall())
    ew = dict(((s, d), bool(y)) for s, d, y in con.execute(f"""
        SELECT p.sym, p.d, yearweek(min(CAST(e.expiry AS DATE))) = yearweek(CAST(p.d AS DATE))
        FROM pr p JOIN read_parquet({files('expiry_calendar')}) e ON e.sym = p.sym AND CAST(e.date AS VARCHAR) = p.d
          AND e.kind = 'monthly' AND e.expiry >= p.d GROUP BY p.sym, p.d""").fetchall())
    val = {}
    years = sorted({d[:4] for d in pr['d']})
    for y in years:
        fl = [x for x in (os.path.join(LAKE, 'opt_daily', f'year={int(y) - 1}', 'part.parquet'),
                          os.path.join(LAKE, 'opt_daily', f'year={y}', 'part.parquet')) if os.path.exists(x)]
        lst = '[' + ', '.join("'" + x.replace('\\', '/') + "'" for x in fl) + ']'
        con.execute(f"""CREATE OR REPLACE TEMP TABLE oy AS SELECT CAST(date AS VARCHAR) AS date, sym, CAST(expiry AS VARCHAR) AS expiry,
            strike, type, high, close, contracts FROM read_parquet({lst})
            WHERE instrument = 'OPTSTK' AND date >= '{int(y) - 1}-12-01' AND date <= '{y}-12-31'
              AND sym IN (SELECT DISTINCT sym FROM pr WHERE d BETWEEN '{y}-01-01' AND '{y}-12-31')""")
        for sym, d, t, close1, ct1, high_d, ct_d in con.execute(OPT2X_PARITY_SQL.format(a=f'{y}-01-01', b=f'{y}-12-31')).fetchall():
            nn = lambda v: None if v is None or v != v else v
            val[(sym, d, t)] = opt2x_value(nn(ct1), nn(close1), nn(high_d), nn(ct_d))
    for p in PERIODS:
        out[p]['label_non_null'].update({'OPT2X': 0, 'OPT2X_CE': 0, 'OPT2X_PE': 0})
        out[p]['hits'].update({'OPT2X': 0, 'OPT2X_CE': 0, 'OPT2X_PE': 0})
        out[p]['feature_non_null']['expiry_week (label-valid rows)'] = 0
        out[p]['cells'].update({'expiry_week=yes->OPT2X': [0, 0], 'expiry_week=yes->OPT2X_PE': [0, 0]})
    for sym, d, d1, p in opt_rows:
        ce, pe = val.get((sym, d, 'CE')), val.get((sym, d, 'PE'))
        if (sym, d) in exd:                                     # VERIFIED ex-date on d: strikes re-priced
            ce = pe = None
        o2 = None if ce is None and pe is None else bool(ce or pe)
        st = out[p]
        for k, v in (('OPT2X', o2), ('OPT2X_CE', ce), ('OPT2X_PE', pe)):
            if v is not None:
                st['label_non_null'][k] += 1
                st['hits'][k] += v
                if p == 'confirmation':
                    tally(st['bd'], 'base:' + k, d, v)
        w = ew.get((sym, d))
        st['feature_non_null']['expiry_week (label-valid rows)'] += w is not None
        if w:
            for k, v in (('expiry_week=yes->OPT2X', o2), ('expiry_week=yes->OPT2X_PE', pe)):
                if v is not None:
                    st['cells'][k][0] += 1
                    st['cells'][k][1] += v
                    if p == 'confirmation':
                        tally(st['bd'], k, d, v)
    out['_opt2x_meta'] = {'cash_daily_join_extra_rows': dup, 'types': sorted({k[2] for k in val})}


def run():
    t0 = time.time()
    con = duckdb.connect()
    con.execute(f"SET threads = {int(os.environ.get('S3_DUCKDB_THREADS', '4'))}")
    sess = [r[0] for r in con.execute(f"SELECT DISTINCT CAST(date AS VARCHAR) FROM read_parquet({files('cash_adjusted')}) ORDER BY 1").fetchall()]
    spos = {d: i for i, d in enumerate(sess)}
    cash = con.execute(f"SELECT sym, CAST(date AS VARCHAR) AS date, open, high, low, close FROM read_parquet({files('cash_adjusted')}) "
                       f"WHERE date <= '{PERIODS['confirmation'][1]}' ORDER BY sym, date").df()
    fo = con.execute(f"SELECT sym, CAST(date AS VARCHAR) AS date, in_ban FROM read_parquet({files('fo_membership')}) "
                     f"WHERE date BETWEEN '{PERIODS['discovery'][0]}' AND '{PERIODS['confirmation'][1]}'").fetchall()
    fo_ban = {}
    for sym, d, b in fo:
        fo_ban[(sym, d)] = None if b is None else bool(b)
    idx = os.path.join(LAKE, 'index_daily', 'part.parquet').replace('\\', '/')
    vix = dict(con.execute(f"SELECT CAST(date AS VARCHAR), close FROM read_parquet('{idx}') WHERE sym = 'INDIAVIX'").fetchall())
    strad = {(s, d): v for d, s, v in con.execute(f"SELECT CAST(date AS VARCHAR), sym, straddle_pct FROM read_parquet({files('opt_summary')}) "
                                                  "WHERE instrument = 'OPTSTK' AND straddle_pct IS NOT NULL").fetchall()}
    disc_strad = []                                             # R9: every non-NULL discovery stock-day, pooled
    opt_rows = []                                               # label-valid stock-days for OPT2X / F28 (after the loop)

    bm = [m for m in json.load(open(os.path.join(ROOT, 'bt-data', 'board-meetings.json'), encoding='utf8'))
          if m.get('isResults') and m.get('announcedAt')]
    tz = {}
    by_sym = {}
    for m in bm:
        k = m['announcedAt'][19:] or 'none'
        tz[k] = tz.get(k, 0) + 1
        by_sym.setdefault(m['sym'], []).append((m['meetingDate'], m['announcedAt'][:16]))

    def blank():
        return {'stock_days': 0, 'no_prev': 0, 'unexplained_25': 0, 'results_near_on_r4_rows': 0,
                'label_non_null': {x: 0 for x in LABELS}, 'hits': {x: 0 for x in LABELS},
                'feature_non_null': {x: 0 for x in FEATS}, 'cells': {f'{f}={b}->{lab}': [0, 0] for f, b, lab in CELLS},
                'strad_rows': [], 'bd': {}}
    out = {p: blank() for p in PERIODS}

    def period_of(d):
        for p, (a, b) in PERIODS.items():
            if a <= d <= b:
                return p
        return None

    for sym, g in cash.groupby('sym', sort=False):
        d = g['date'].tolist(); o = g['open'].tolist(); h = g['high'].tolist(); l = g['low'].tolist(); c = g['close'].tolist()
        pos = [spos[x] for x in d]
        meets = by_sym.get(sym, [])
        start = 0
        while start < len(d):                                   # one segment = rows on consecutive sessions (R2)
            end = start + 1
            while end < len(d) and pos[end] == pos[end - 1] + 1:
                end += 1
            atr = atr_wilder(h[start:end], l[start:end], c[start:end])
            for k in range(start, end):
                p = period_of(d[k])
                if p is None or (sym, d[k]) not in fo_ban:
                    continue
                st = out[p]
                st['stock_days'] += 1
                if k == start:                                  # no row on d-1 -> label + every feature NULL
                    st['no_prev'] += 1
                    continue
                c1 = c[k - 1]
                f = {'in_ban': fo_ban[(sym, d[k])], 'gap_count20': gap_count20(o, c, k, start),
                     'vix_level': vix_bucket(vix.get(sess[pos[k] - 1])), 'results_near': None,
                     'straddle_pct': strad.get((sym, sess[pos[k] - 1]))}
                if p == 'discovery' and f['straddle_pct'] is not None:
                    disc_strad.append(f['straddle_pct'])
                if d[k] >= '2014-09-01':
                    lo, hi = window_bounds(sess, pos[k])
                    cut = d[k] + 'T09:15'
                    f['results_near'] = any(lo <= md <= hi and ann < cut for md, ann in meets)
                for x in FEATS:                                 # R4: features are not filtered
                    st['feature_non_null'][x] += f[x] is not None
                if abs(round(c[k] / c1 - 1.0, 10)) >= 0.25:     # R4: every label NULL
                    st['unexplained_25'] += 1
                    st['results_near_on_r4_rows'] += f['results_near'] is not None
                    continue
                up, dn = big_labels(o[k], h[k], l[k], c[k], c1, atr[k - 1 - start])
                gp = gap(o[k], c1)
                lab = {'GAP3': abs(gp) >= 0.03, 'GAP3_UP': gp >= 0.03, 'GAP3_DOWN': gp <= -0.03,
                       'BIG': None if up is None else (up or dn), 'BIG_DOWN': dn}
                for x in LABELS:
                    if lab[x] is not None:
                        st['label_non_null'][x] += 1
                        st['hits'][x] += lab[x]
                        if p == 'confirmation':
                            tally(st['bd'], 'base:' + x, d[k], lab[x])
                if f['straddle_pct'] is not None:
                    st['strad_rows'].append((f['straddle_pct'], lab['GAP3'], lab['GAP3_UP'], d[k]))
                opt_rows.append((sym, d[k], sess[pos[k] - 1], p))
                bucket = {'results_near': None if f['results_near'] is None else ('yes' if f['results_near'] else 'no'),
                          'in_ban': None if f['in_ban'] is None else ('yes' if f['in_ban'] else 'no'),
                          'gap_count20': None if f['gap_count20'] is None else ('2+' if f['gap_count20'] >= 2 else str(f['gap_count20'])),
                          'vix_level': f['vix_level']}
                for fe, b, lb in CELLS:
                    if bucket[fe] == b and lab[lb] is not None:
                        cell = st['cells'][f'{fe}={b}->{lb}']
                        cell[0] += 1
                        cell[1] += lab[lb]
                        if p == 'confirmation':
                            tally(st['bd'], f'{fe}={b}->{lb}', d[k], lab[lb])
            start = end

    # the published numbers (d1-build counts + d1-lift cells)
    disc = json.load(open(os.path.join(D1, 'discovery-cells.json'), encoding='utf8'))
    conf = json.load(open(os.path.join(D1, 'confirmation-cells.json'), encoding='utf8'))
    src = {'discovery': {(x['feature'], x['bucket'], x['label']): (x['n'], x['hits'], x['p0']) for x in disc['cells']},
           'confirmation': {(x['feature'], x['bucket'], x['label']): (x['n'], x['hits'], x['p0']) for x in conf['rows']}}
    rows, findings = [], []
    edges = [float(v) for v in np.quantile(np.asarray(disc_strad), [0.2, 0.4, 0.6, 0.8])]   # R9, continuous quantiles
    for j, (mine, pub) in enumerate(zip(edges, disc['edges']['straddle_pct'])):
        rows.append({'period': 'discovery', 'item': f'edge straddle_pct e{j + 1}', 'parity': round(mine, 9),
                     'published': round(pub, 9), 'match': abs(mine - pub) < 1e-9})
    for p in PERIODS:
        q5 = [(g3, g3u) for v, g3, g3u, _ in out[p]['strad_rows'] if v > edges[3]]
        if p == 'confirmation':
            for v, g3, g3u, dd in out[p]['strad_rows']:
                if v > edges[3]:
                    tally(out[p]['bd'], 'straddle_pct=Q5->GAP3', dd, g3)
                    tally(out[p]['bd'], 'straddle_pct=Q5->GAP3_UP', dd, g3u)
        out[p]['cells']['straddle_pct=Q5->GAP3'] = [len(q5), sum(1 for g3, _ in q5 if g3)]
        out[p]['cells']['straddle_pct=Q5->GAP3_UP'] = [len(q5), sum(1 for _, g3u in q5 if g3u)]
        del out[p]['strad_rows']
    opt2x_cells(con, opt_rows, out)
    for p in PERIODS:
        sd = json.load(open(os.path.join(D1, f'stock_days-{p}.json'), encoding='utf8'))
        s = out[p]
        def cmp(item, mine, pub):
            rows.append({'period': p, 'item': item, 'parity': mine, 'published': pub, 'match': mine == pub})
        cmp('stock_days', s['stock_days'], sd['stock_days'])
        cmp('no_prev', s['no_prev'], sd['excluded']['no_prev'])
        cmp('unexplained_25', s['unexplained_25'], sd['excluded']['unexplained_25'])
        for x in LABELS + OPT_LABELS:
            cmp(f'label_non_null {x}', s['label_non_null'][x], sd['label_non_null'][x])
        for x in FEATS:
            mine = s['feature_non_null'][x]
            if x == 'results_near':                             # d1-build leaves F26 NULL on the R4 rows (see findings)
                mine -= s['results_near_on_r4_rows']
            cmp(f'feature_non_null {x}' + (' (R4 rows excluded)' if x == 'results_near' else ''), mine, sd['feature_non_null'][x])
        for fe, b, lb in CELLS + Q5_CELLS + OPT_CELLS:
            n, hits, p0 = src[p][(fe, b, lb)]
            mn, mh = s['cells'][f'{fe}={b}->{lb}']
            cmp(f'cell {fe}={b}->{lb} n', mn, n)
            cmp(f'cell {fe}={b}->{lb} hits', mh, hits)
            cmp(f'base hits {lb} (p0 x non-NULL)', s['hits'][lb], round(p0 * sd['label_non_null'][lb]))
        if s['results_near_on_r4_rows']:
            findings.append(f"{p}: F26 results_near is NULL in d1-build on the {s['results_near_on_r4_rows']} R4 (unexplained_25) rows; "
                            "A1 R4 says features are not filtered. Every label is NULL on those rows, so no cell n / hits / lift changes (0 effect).")
    lifts = {p: {f'{fe}={b}->{lb}': (out[p]['cells'][f'{fe}={b}->{lb}'][1] / out[p]['cells'][f'{fe}={b}->{lb}'][0]) /
                 (out[p]['hits'][lb] / out[p]['label_non_null'][lb]) for fe, b, lb in CELLS + Q5_CELLS + OPT_CELLS} for p in PERIODS}
    # date-cluster bootstrap (§4) re-implemented: resample whole confirmation dates, cell rate AND base rate per draw.
    # Same generator + seed as d1-lift (PCG64 20261015; 1,000 row-wise draws = its one (1000, n) call, same stream)
    # -> measured 10-21: bounds equal exactly. The 0.05 tolerance only matters if the draw order changes; the Use
    # verdict must be equal. So this checks the date grouping + per-draw cell / base arithmetic, not the RNG.
    bd = out['confirmation']['bd']
    dates = sorted({d for _, d in bd})
    ix = {d: i for i, d in enumerate(dates)}
    rng = np.random.default_rng(20261015)
    W = np.stack([np.bincount(rng.integers(0, len(dates), len(dates)), minlength=len(dates)) for _ in range(1000)]).astype(float)
    def vec(key):
        n, h = np.zeros(len(dates)), np.zeros(len(dates))
        for (k, d), (a, b) in bd.items():
            if k == key:
                n[ix[d]] += a; h[ix[d]] += b
        return n, h
    rows.append({'period': 'confirmation', 'item': 'bootstrap dates', 'parity': len(dates), 'published': conf['dates'], 'match': len(dates) == conf['dates']})
    pub_rows = {(x['feature'], x['bucket'], x['label']): x for x in conf['rows']}
    boot = {}
    for fe, b, lb in CELLS + Q5_CELLS + OPT_CELLS:
        nc, hc = vec(f'{fe}={b}->{lb}'); nb, hb = vec('base:' + lb)
        with np.errstate(divide='ignore', invalid='ignore'):
            lift = (W @ hc / (W @ nc)) / (W @ hb / (W @ nb))
        lo, hi = (float(np.nanpercentile(lift, q)) for q in (2.5, 97.5))
        pt = lifts['confirmation'][f'{fe}={b}->{lb}']
        use = 'FILTER' if lo > 1 and pt >= 1.5 else ('CONTEXT' if lo > 1 else 'DROP')
        pr_ = pub_rows[(fe, b, lb)]
        boot[f'{fe}={b}->{lb}'] = {'ci': [round(lo, 4), round(hi, 4)], 'published_ci': [round(v, 4) for v in pr_['lift_ci_boot']], 'use': use}
        for nm, mine, pub in (('lo', lo, pr_['lift_ci_boot'][0]), ('hi', hi, pr_['lift_ci_boot'][1])):
            rows.append({'period': 'confirmation', 'item': f'boot CI {nm} {fe}={b}->{lb} (tol 0.05)', 'parity': round(mine, 3),
                         'published': round(pub, 3), 'match': abs(mine - pub) <= 0.05})
        rows.append({'period': 'confirmation', 'item': f'use {fe}={b}->{lb}', 'parity': use, 'published': pr_['use'], 'match': use == pr_['use']})
    all_match = all(r['match'] for r in rows)
    res = {'study': 'T253 D1 parity (independent re-computation, not a trial)',
           'cells': [f'{fe}={b}->{lb}' for fe, b, lb in CELLS + Q5_CELLS + OPT_CELLS],
           'spec_sha1': hashlib.sha1(open(SPEC, 'rb').read()).hexdigest(), 'windows': PERIODS,
           'inputs': ['data-s3/lake/parquet/cash_adjusted', 'data-s3/lake/parquet/fo_membership', 'data-s3/lake/parquet/index_daily (INDIAVIX)',
                      'data-s3/lake/parquet/opt_summary (straddle_pct value as stored; its ATM rule is not re-derived)',
                      'bt-data/board-meetings.json'],
           'not_checked': ['straddle_pct value itself (opt_summary ATM rule, L2 build_l2.py)', 'expiry_week monthly-expiry rule (expiry_calendar, L2)'],
           'opt2x_meta': out['_opt2x_meta'], 'expiry_week_non_null_label_valid': {p: out[p]['feature_non_null']['expiry_week (label-valid rows)'] for p in PERIODS},
           'announcedAt_offsets': tz, 'all_match': all_match, 'findings': findings, 'rows': rows, 'lift_parity': lifts,
           'bootstrap_parity': {'draws': 1000, 'seed': 20261015, 'rng': 'numpy default_rng (own stream)', 'cells': boot},
           'seconds': round(time.time() - t0, 1)}
    f = os.path.join(ROOT, 'reports', 's3', f'd1-parity-{datetime.date.today().isoformat()}.json')
    with open(f + '.tmp', 'w', encoding='utf8') as fh:
        json.dump(res, fh, indent=1, ensure_ascii=False)
    os.replace(f + '.tmp', f)
    for r in rows:
        print(f"{r['period']:<13} {r['item']:<52} parity {r['parity']:>8}  published {str(r['published']):>8}  {'OK' if r['match'] else 'DIFF'}")
    for x in findings:
        print('FINDING', x)
    print('lift parity', json.dumps(lifts))
    print('announcedAt offsets', tz, '| all_match', all_match, '|', res['seconds'], 's ->', f)
    return 0 if all_match else 1


def selftest():
    res = []
    def ok(name, cond): res.append((name, bool(cond)))
    # Wilder ATR: constant range 2, no gaps -> TR 2 everywhere, ATR 2 from row 14; NULL before
    h = [11.0] * 20; l = [9.0] * 20; c = [10.0] * 20
    a = atr_wilder(h, l, c)
    ok('atr NULL before row 14', all(x != x for x in a[:14]))
    ok('atr row 14 = mean of tr[1..14]', abs(a[14] - 2.0) < 1e-12)
    h2 = h[:]; h2[15] = 25.0                                   # one wide bar: TR 16 at row 15
    ok('wilder step (2*13 + 16) / 14', abs(atr_wilder(h2, l, c)[15] - (2.0 * 13 + 16.0) / 14) < 1e-12)
    a3 = atr_wilder([10.5] + [20.0] * 14, [9.5] + [19.0] * 14, [10.0] + [19.5] * 14)   # gap: TR(1) = |20 - 10| = 10
    ok('true range uses the previous close on a gap', abs(a3[14] - (10.0 + 13 * 1.0) / 14) < 1e-12)
    # labels
    ok('BIG_UP by close move', big_labels(100, 106, 99, 105, 100, 2.5) == (True, False))
    ok('exact 2.0 x ATR counts', big_labels(100, 105, 99, 105, 100, 2.5)[0] is True)
    ok('BIG_DOWN by range + bottom 20 %', big_labels(100, 104, 96, 96.5, 99, 3.0) == (False, True))
    ok('range rule needs close in top 20 %', big_labels(100, 104, 96, 101, 100, 3.0) == (False, False))
    ok('high = low -> range rule false', big_labels(100, 100, 100, 100, 100, 0.0001) == (False, False))
    ok('ATR NULL -> label NULL', big_labels(100, 101, 99, 100, 100, float('nan')) == (None, None))
    ok('exact 3 % gap counts (float edge)', abs(gap(103.0, 100.0)) >= 0.03 and abs(gap(1.03 * 7.1, 7.1)) >= 0.03)
    # F17: needs rows d-21 .. d-1
    o = [100.0] * 30; cc = [100.0] * 30; o[25] = 102.0; o[28] = 97.9
    ok('gap_count20 NULL with 20 rows before d', gap_count20(o, cc, 20, 0) is None)
    ok('gap_count20 with 21 rows before d', gap_count20(o, cc, 21, 0) == 0)
    ok('gap_count20 counts 2 % exactly + a 2.1 % down gap', gap_count20(o, cc, 29, 0) == 2)
    ok('gap_count20 window ends at d-1', gap_count20(o, cc, 28, 0) == 1)
    ok('vix buckets', [vix_bucket(x) for x in (12.99, 13, 20, 20.01, None)] == ['<13', '13-20', '13-20', '>20', None])
    # R6 contract value
    ok('OPT2X not traded on d-1 -> NULL', opt2x_value(0, 5.0, 20.0, 3) is None and opt2x_value(4, 0.0, 20.0, 3) is None)
    ok('OPT2X no row on d -> False', opt2x_value(4, 5.0, None, None) is False)
    ok('OPT2X no trade on d -> False', opt2x_value(4, 5.0, 12.0, 0) is False)
    ok('OPT2X exactly 2x counts', opt2x_value(4, 5.0, 10.0, 1) is True and opt2x_value(4, 5.0, 9.99, 1) is False)
    # F26 window
    s = ['2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04', '2024-01-05', '2024-01-08', '2024-01-09']
    ok('window d-3 .. d+3 in sessions', window_bounds(s, 3) == ('2024-01-01', '2024-01-09'))
    ok('window beyond last session = calendar days', window_bounds(s, 5) == ('2024-01-03', '2024-01-11'))
    ok('window start before 3 sessions -> lo None', window_bounds(s, 2)[0] is None)
    # bootstrap per-date tally
    bd = {}
    for d, v in (('2024-01-01', True), ('2024-01-01', False), ('2024-01-02', 1)):
        tally(bd, 'k', d, v)
    ok('tally per (key, date) = [n, hits]', bd == {('k', '2024-01-01'): [2, 1], ('k', '2024-01-02'): [1, 1]})
    passed = sum(1 for _, v in res if v)
    for n, v in res:
        if not v:
            print('FAIL', n)
    print(f'd1-parity selftest: {passed}/{len(res)} passed')
    return 0 if passed == len(res) else 1


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    sys.exit(selftest() if a.selftest else run())
