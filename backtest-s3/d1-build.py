#!/usr/bin/env python
"""
backtest-s3/d1-build.py — T253 D1 stock-day table: labels (STRATEGY-S3-D1.md §2 + addendum R4–R7) and features
(§3 + R1–R3, R8) for ONE period, from the data lake only (L1 + L2, DuckDB + pandas). 0 network. No lift, no test,
no label rate is computed here — that is the next step (d1-lift), run on this file.

  python backtest-s3/d1-build.py --period discovery      → data-s3/d1/stock_days-discovery.parquet + .json (counts)
  python backtest-s3/d1-build.py --selftest              (synthetic checks; exit 0 = every check passed)

R10: the confirmation period is refused until reports/s3/d1-discovery-*.md exists (edges + confirm list frozen).
Price data is loaded only up to the period's last day (discovery never reads a 2020 price). The session calendar
(dates only) is read for all years: F26 needs d+3 sessions.
Float edge (as h2-float-edge.js): ratios are rounded to 10 decimals before a ≥ 2 % / 3 % / 25 % comparison, so an
exact 3 % gap counts.
"""
import argparse, glob, hashlib, json, os, sys, time
import numpy as np
import pandas as pd
import duckdb

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
LAKE = os.path.join(ROOT, 'data-s3', 'lake', 'parquet')
OUT = os.path.join(ROOT, 'data-s3', 'd1')
SPEC = os.path.join(ROOT, 'STRATEGY-S3-D1.md')
PERIODS = {'discovery': ('2012-01-01', '2019-12-31'), 'confirmation': ('2020-01-01', '2026-10-14')}
LABELS = ['BIG', 'BIG_UP', 'BIG_DOWN', 'GAP3', 'GAP3_UP', 'GAP3_DOWN', 'OPT2X', 'OPT2X_CE', 'OPT2X_PE']
FEATURES = ['vol_ratio', 'deliv_pct', 'deliv_chg', 'turnover_ratio', 'fut_oi_chg_pct', 'oi_quadrant', 'pcr_oi',
            'pcr_oi_chg', 'ce_wall_dist', 'pe_wall_dist', 'straddle_pct', 'nr4', 'nr7', 'inside_day', 'atr_contraction',
            'bb_width_pctile', 'gap_count20', 'dist_52w_high', 'dist_52w_low', 'above_ema20', 'above_ema50',
            'above_ema200', 'vix_level', 'vix_chg', 'nifty_ret', 'results_near', 'in_ban', 'expiry_week']


def r10(x):
    return np.round(x, 10)


def fwd(p):
    return p.replace('\\', '/')


def pq_list(table, years):
    out = []
    for y in years:
        p = os.path.join(LAKE, table, f'year={y}', 'part.parquet')
        if os.path.exists(p): out.append(fwd(p))
    return out


# ---------- pure window maths (one segment; value at i = known after row i closes) ----------

def segments(pos):
    """pos = session index of each row of one stock (sorted). New segment when a session is skipped (R2)."""
    pos = np.asarray(pos)
    brk = np.r_[True, pos[1:] != pos[:-1] + 1]
    return np.cumsum(brk) - 1


def wilder_atr(tr, n=14):
    a = np.full(len(tr), np.nan)
    if len(tr) > n:
        a[n] = np.mean(tr[1:n + 1])
        for i in range(n + 1, len(tr)): a[i] = (a[i - 1] * (n - 1) + tr[i]) / n
    return a


def ema(c, n):
    e = np.full(len(c), np.nan)
    if len(c) >= n:
        e[n - 1] = np.mean(c[:n]); k = 2.0 / (n + 1)
        for i in range(n, len(c)): e[i] = e[i - 1] + k * (c[i] - e[i - 1])
    return e


def prior_mean(x, k=20):
    """mean of x[i-k .. i-1]; NaN unless all k present."""
    return pd.Series(x).shift(1).rolling(k, min_periods=k).mean().to_numpy()


def div(a, b):
    a = np.asarray(a, float); b = np.asarray(b, float)
    with np.errstate(divide='ignore', invalid='ignore'):
        r = a / b
    r[~np.isfinite(r)] = np.nan
    return r


def flag(cond, valid):
    out = np.where(cond, 1.0, 0.0)
    out[~valid] = np.nan
    return out


def window_values(o, h, l, c, v, dp, to):
    """R3 for one segment → dict of arrays (value at i uses rows ≤ i)."""
    n = len(c); idx = np.arange(n)
    pc = np.r_[np.nan, c[:-1]]
    tr = np.fmax(h - l, np.fmax(np.abs(h - pc), np.abs(l - pc))); tr[0] = np.nan
    atr = wilder_atr(tr)
    rng = h - l
    S = lambda x: pd.Series(x)
    w = {'atr14': atr}
    w['vol_ratio'] = div(v, prior_mean(v))
    w['deliv_pct'] = dp
    w['deliv_chg'] = dp - prior_mean(dp)
    w['turnover_ratio'] = div(to, prior_mean(to))
    w['nr4'] = flag(rng <= S(rng).rolling(4, min_periods=4).min().to_numpy(), idx >= 3)
    w['nr7'] = flag(rng <= S(rng).rolling(7, min_periods=7).min().to_numpy(), idx >= 6)
    ph = np.r_[np.nan, h[:-1]]; pl = np.r_[np.nan, l[:-1]]
    w['inside_day'] = flag((h <= ph) & (l >= pl), idx >= 1)
    w['atr_contraction'] = div(S(tr).rolling(5, min_periods=5).mean().to_numpy(), S(tr).rolling(20, min_periods=20).mean().to_numpy())
    bbw = div(4 * S(c).rolling(20, min_periods=20).std(ddof=0).to_numpy(), S(c).rolling(20, min_periods=20).mean().to_numpy())
    pct = np.full(n, np.nan)
    if n >= 120:
        W = np.lib.stride_tricks.sliding_window_view(bbw, 120)
        p = (W <= W[:, -1:]).mean(axis=1); p[np.isnan(W).any(axis=1)] = np.nan
        pct[119:] = p
    w['bb_width_pctile'] = pct
    gap = r10(div(o, pc) - 1)
    gf = np.where(np.abs(gap) >= 0.02, 1.0, 0.0); gf[np.isnan(gap)] = np.nan
    w['gap_count20'] = S(gf).rolling(20, min_periods=20).sum().to_numpy()
    w['dist_52w_high'] = div(c, S(h).rolling(252, min_periods=252).max().to_numpy()) - 1
    w['dist_52w_low'] = div(c, S(l).rolling(252, min_periods=252).min().to_numpy()) - 1
    for N in (20, 50, 200):
        e = ema(c, N)
        w[f'above_ema{N}'] = flag(c > e, ~np.isnan(e))
    return w


def labels_row(o, h, l, c, c1, atr1):
    """§2 + R4/R5 for one stock-day; c1 / atr1 = adjusted close / ATR14 of d−1. → dict (None = NULL)."""
    out = {k: None for k in LABELS if not k.startswith('OPT2X')}
    if c1 is None or not np.isfinite(c1) or c1 <= 0: return out, 'no_prev'
    if abs(r10(c / c1 - 1)) >= 0.25: return out, 'unexplained_25'
    gap = r10(o / c1 - 1)
    out['GAP3_UP'] = bool(gap >= 0.03); out['GAP3_DOWN'] = bool(gap <= -0.03); out['GAP3'] = out['GAP3_UP'] or out['GAP3_DOWN']
    if atr1 is not None and np.isfinite(atr1) and atr1 > 0:
        rng = h - l; pos = (c - l) / rng if rng > 0 else None
        wide = rng >= 2.5 * atr1 and pos is not None
        out['BIG_UP'] = bool(c - c1 >= 2.0 * atr1 or (wide and pos >= 0.8))
        out['BIG_DOWN'] = bool(c - c1 <= -2.0 * atr1 or (wide and pos <= 0.2))
        out['BIG'] = out['BIG_UP'] or out['BIG_DOWN']
    return out, None


# ---------- option SQL (R6, R8 F9/F10); sd = (sym, d, d1, c_raw1, e1), opt = opt_daily rows ----------

OPT2X_SQL = """
WITH e AS (SELECT sd.sym, sd.d, min(o.expiry) AS E FROM {sd} sd JOIN {opt} o ON o.sym = sd.sym AND o.date = sd.d1 AND o.expiry > sd.d GROUP BY ALL),
k AS (SELECT sd.sym, sd.d, e.E, o.type, o.strike, o.close AS close1, o.contracts AS ct1,
             row_number() OVER (PARTITION BY sd.sym, sd.d, o.type ORDER BY abs(o.strike - sd.c_raw1), o.strike) AS rn
      FROM {sd} sd JOIN e ON e.sym = sd.sym AND e.d = sd.d
      JOIN {opt} o ON o.sym = sd.sym AND o.date = sd.d1 AND o.expiry = e.E)
SELECT k.sym, k.d, k.type, k.E, k.strike, k.close1, k.ct1, h.high AS high_d, h.contracts AS ct_d
FROM k LEFT JOIN {opt} h ON h.sym = k.sym AND h.date = k.d AND h.expiry = k.E AND h.strike = k.strike AND h.type = k.type
WHERE k.rn = 1"""

WALL_SQL = """
WITH w AS (SELECT sd.sym, sd.d, o.type, o.strike,
                  row_number() OVER (PARTITION BY sd.sym, sd.d, o.type ORDER BY o.oi DESC, o.strike) AS rn
           FROM {sd} sd JOIN {opt} o ON o.sym = sd.sym AND o.date = sd.d1 AND o.expiry = sd.e1 AND o.oi > 0
           AND ((o.type = 'CE' AND o.strike > sd.c_raw1) OR (o.type = 'PE' AND o.strike < sd.c_raw1)))
SELECT sym, d, max(CASE WHEN type = 'CE' THEN strike END) AS ce_wall, max(CASE WHEN type = 'PE' THEN strike END) AS pe_wall
FROM w WHERE rn = 1 GROUP BY sym, d"""


def opt2x_from(rows):
    """rows of OPT2X_SQL for one type → value: None (NULL, not traded on d−1) / True / False."""
    if rows is None: return None
    ct1, close1, high_d, ct_d = rows
    if not (ct1 and ct1 > 0 and close1 and close1 > 0): return None
    return bool(ct_d is not None and ct_d > 0 and high_d is not None and high_d >= 2 * close1)


# ---------- build ----------

def build(period):
    a, b = PERIODS[period]
    if period == 'confirmation' and not glob.glob(os.path.join(ROOT, 'reports', 's3', 'd1-discovery-*.md')):
        sys.exit('R10: confirmation refused — the discovery result file (edges + confirm list) is not written yet')
    t0 = time.time()
    con = duckdb.connect()
    if os.environ.get('S3_DUCKDB_THREADS'):                          # low CPU in market hours (never slow the bot)
        con.execute(f"SET threads = {int(os.environ['S3_DUCKDB_THREADS'])}")
    y0, y1 = 2012, int(b[:4])
    years = list(range(y0, y1 + 1))
    sess = [r[0] for r in con.execute(f"SELECT DISTINCT date FROM read_parquet({pq_list('cash_adjusted', range(2012, 2027))}) ORDER BY 1").fetchall()]
    spos = {d: i for i, d in enumerate(sess)}
    fo = con.execute(f"SELECT date, sym, in_ban FROM read_parquet({pq_list('fo_membership', years)}) WHERE date BETWEEN '{a}' AND '{b}'").df()
    syms = sorted(fo['sym'].unique())
    con.register('symlist', pd.DataFrame({'sym': syms}))
    cash = con.execute(f"""
        SELECT a.date, a.sym, a.open, a.high, a.low, a.close, a.volume, r.close AS close_raw, r.deliv_pct, r.turnover
        FROM read_parquet({pq_list('cash_adjusted', years)}) a
        JOIN read_parquet({pq_list('cash_daily', years)}) r ON r.date = a.date AND r.sym = a.sym
        WHERE a.date <= '{b}' AND a.sym IN (SELECT sym FROM symlist) ORDER BY a.sym, a.date""").df()
    cash['pos'] = cash['date'].map(spos)
    counts = {'period': period, 'window': [a, b], 'spec_sha1': hashlib.sha1(open(SPEC, 'rb').read()).hexdigest(),
              'stocks': len(syms), 'cash_rows': len(cash)}

    rows = []
    fo_key = set(zip(fo['date'], fo['sym']))
    for sym, g in cash.groupby('sym', sort=False):
        g = g.reset_index(drop=True)
        seg = segments(g['pos'].to_numpy())
        for s in np.unique(seg):
            q = g[seg == s].reset_index(drop=True)
            A = {k: q[k].to_numpy(float) for k in ('open', 'high', 'low', 'close', 'volume', 'deliv_pct', 'turnover')}
            w = window_values(A['open'], A['high'], A['low'], A['close'], A['volume'], A['deliv_pct'], A['turnover'])
            for j in range(len(q)):
                d = q.at[j, 'date']
                if d < a or (d, sym) not in fo_key: continue
                r = {'sym': sym, 'd': d}
                if j == 0:
                    r['excl'] = 'no_prev'; rows.append(r); continue
                lab, excl = labels_row(A['open'][j], A['high'][j], A['low'][j], A['close'][j], A['close'][j - 1], w['atr14'][j - 1])
                r.update(lab); r['excl'] = excl
                r['d1'] = q.at[j - 1, 'date']; r['d2'] = q.at[j - 2, 'date'] if j >= 2 else None
                r['c_adj1'] = A['close'][j - 1]; r['c_adj2'] = A['close'][j - 2] if j >= 2 else np.nan
                r['c_raw1'] = q.at[j - 1, 'close_raw']; r['atr1'] = w['atr14'][j - 1]
                for k in w:
                    if k != 'atr14': r[k] = w[k][j - 1]
                rows.append(r)
    sd = pd.DataFrame(rows)
    counts['stock_days'] = len(sd)
    counts['excluded'] = sd['excl'].value_counts(dropna=True).to_dict()
    ok = sd['excl'].isna()

    # market context F23–F25 (index_daily, Dhan)
    idx = con.execute(f"SELECT sym, date, close FROM read_parquet('{fwd(os.path.join(LAKE, 'index_daily', 'part.parquet'))}') WHERE sym IN ('INDIAVIX', 'NIFTY') AND date <= '{b}'").df()
    vix = dict(zip(idx[idx.sym == 'INDIAVIX'].date, idx[idx.sym == 'INDIAVIX'].close))
    nif = dict(zip(idx[idx.sym == 'NIFTY'].date, idx[idx.sym == 'NIFTY'].close))
    sd['vix_level'] = sd['d1'].map(vix)
    sd['vix_chg'] = r10(sd['d1'].map(vix) / sd['d2'].map(vix) - 1)
    sd['nifty_ret'] = r10(sd['d1'].map(nif) / sd['d2'].map(nif) - 1)

    # F&O tables: fut_summary (F5/F6), opt_summary (F7/F8/F11), corp actions (R6/R8 ex-date rules)
    fs = con.execute(f"SELECT date, sym, oi_sum FROM read_parquet({pq_list('fut_summary', years)}) WHERE instrument = 'FUTSTK' AND date <= '{b}'").df()
    oi = dict(zip(zip(fs.date, fs.sym), fs.oi_sum))
    os_ = con.execute(f"SELECT date, sym, expiry, pcr_oi, straddle_pct FROM read_parquet({pq_list('opt_summary', years)}) WHERE instrument = 'OPTSTK' AND date <= '{b}'").df()
    pcr = dict(zip(zip(os_.date, os_.sym), zip(os_.pcr_oi, os_.expiry, os_.straddle_pct)))
    ca = con.execute(f"SELECT sym, ex_date FROM read_parquet('{fwd(os.path.join(LAKE, 'corp_actions', 'part.parquet'))}') WHERE verified").df()
    exd = set(zip(ca.ex_date, ca.sym))
    k1 = list(zip(sd['d1'], sd['sym'])); k2 = list(zip(sd['d2'], sd['sym']))
    o1 = np.array([oi.get(k, np.nan) for k in k1], float); o2 = np.array([oi.get(k, np.nan) for k in k2], float)
    f5 = r10(div(o1, o2) - 1); f5[[k in exd for k in k1]] = np.nan
    sd['fut_oi_chg_pct'] = f5
    sc = np.sign(sd['c_adj1'] - sd['c_adj2']).to_numpy(); so = np.sign(f5)
    quad = np.full(len(sd), None, object)
    quad[(sc > 0) & (so > 0)] = 'LONG_BUILD'; quad[(sc > 0) & (so < 0)] = 'SHORT_COVER'
    quad[(sc < 0) & (so > 0)] = 'SHORT_BUILD'; quad[(sc < 0) & (so < 0)] = 'LONG_UNWIND'
    sd['oi_quadrant'] = quad
    p1 = [pcr.get(k) for k in k1]; p2 = [pcr.get(k) for k in k2]
    sd['pcr_oi'] = [x[0] if x else np.nan for x in p1]
    sd['e1'] = [x[1] if x else None for x in p1]
    sd['straddle_pct'] = [x[2] if x else np.nan for x in p1]
    sd['pcr_oi_chg'] = [x[0] - y[0] if (x and y and x[1] == y[1]) else np.nan for x, y in zip(p1, p2)]
    sd['in_ban'] = [None if pd.isna(v) else bool(v) for v in pd.Series(list(zip(sd['d'], sd['sym']))).map(dict(zip(zip(fo.date, fo.sym), fo.in_ban)))]

    # F28 expiry_week, F26 results_near (DuckDB)
    con.register('sdk', sd.loc[ok, ['sym', 'd']])
    ew = con.execute(f"""SELECT k.sym, k.d, yearweek(CAST(min(e.expiry) AS DATE)) = yearweek(CAST(k.d AS DATE)) AS ew
        FROM sdk k JOIN read_parquet({pq_list('expiry_calendar', years)}) e ON e.sym = k.sym AND e.date = k.d AND e.kind = 'monthly' AND e.expiry >= k.d
        GROUP BY k.sym, k.d""").df()
    sd = sd.merge(ew.rename(columns={'ew': 'expiry_week'}), on=['sym', 'd'], how='left')
    bm = pd.DataFrame([m for m in json.load(open(os.path.join(ROOT, 'bt-data', 'board-meetings.json'), encoding='utf8')) if m.get('isResults') and m.get('announcedAt')])
    win = []
    for d in sd['d']:
        p = spos.get(d); lo = sess[max(p - 3, 0)]
        hi = sess[p + 3] if p + 3 < len(sess) else (pd.Timestamp(sess[-1]) + pd.Timedelta(days=p + 3 - len(sess) + 1)).strftime('%Y-%m-%d')
        win.append((lo, hi))
    sd['w_lo'] = [x[0] for x in win]; sd['w_hi'] = [x[1] for x in win]
    con.register('sdw', sd.loc[ok, ['sym', 'd', 'w_lo', 'w_hi']]); con.register('bm', bm[['sym', 'meetingDate', 'announcedAt']])
    rn = con.execute("""SELECT w.sym, w.d, count(b.sym) > 0 AS results_near FROM sdw w LEFT JOIN bm b ON b.sym = w.sym
        AND b.meetingDate BETWEEN w.w_lo AND w.w_hi AND substr(b.announcedAt, 1, 16) < w.d || 'T09:15' GROUP BY w.sym, w.d""").df()
    sd = sd.merge(rn, on=['sym', 'd'], how='left')
    sd['results_near'] = sd['results_near'].astype(object)
    sd.loc[sd['d'] < '2014-09-01', 'results_near'] = None
    counts['results_meetings_used'] = len(bm)

    # R6 OPT2X + F9/F10 per year (opt_daily of the year and the year before)
    o2x, walls = [], []
    for y in years:
        cur = sd[ok & (sd['d'].str[:4] == str(y))][['sym', 'd', 'd1', 'c_raw1', 'e1']]
        if cur.empty: continue
        con.register('sdy', cur)
        files = pq_list('opt_daily', [y - 1, y])
        con.execute(f"CREATE OR REPLACE TEMP TABLE opty AS SELECT date, sym, expiry, strike, type, high, close, contracts, oi FROM read_parquet({files}) WHERE instrument = 'OPTSTK' AND date BETWEEN '{cur.d1.min()}' AND '{cur.d.max()}' AND sym IN (SELECT DISTINCT sym FROM sdy)")
        o2x.append(con.execute(OPT2X_SQL.format(sd='sdy', opt='opty')).df())
        walls.append(con.execute(WALL_SQL.format(sd='sdy', opt='opty')).df())
        print(f'  options {y}: {len(cur)} stock-days, {time.time() - t0:.0f} s', flush=True)
    ox = pd.concat(o2x) if o2x else pd.DataFrame(columns=['sym', 'd', 'type', 'ct1', 'close1', 'high_d', 'ct_d'])
    look = {(r.sym, r.d, r.type): (r.ct1, r.close1, r.high_d, r.ct_d) for r in ox.itertuples()}
    for t in ('CE', 'PE'):
        sd[f'OPT2X_{t}'] = [None if not pd.isna(e) else opt2x_from(look.get((s, d, t)))   # excl is NaN after a merge, not None
                            for s, d, e in zip(sd['sym'], sd['d'], sd['excl'])]
    sd[['OPT2X_CE', 'OPT2X_PE']] = sd[['OPT2X_CE', 'OPT2X_PE']].astype(object)
    sd.loc[[k in exd for k in zip(sd['d'], sd['sym'])], ['OPT2X_CE', 'OPT2X_PE']] = None
    ce, pe = sd['OPT2X_CE'], sd['OPT2X_PE']
    sd['OPT2X'] = [None if (x is None and y is None) else bool(x or y) for x, y in zip(ce, pe)]
    wl = pd.concat(walls) if walls else pd.DataFrame(columns=['sym', 'd', 'ce_wall', 'pe_wall'])
    sd = sd.merge(wl, on=['sym', 'd'], how='left')
    unit = div(sd['atr1'], sd['c_adj1'])
    sd['ce_wall_dist'] = div(div(sd['ce_wall'] - sd['c_raw1'], sd['c_raw1']), unit)
    sd['pe_wall_dist'] = div(div(sd['c_raw1'] - sd['pe_wall'], sd['c_raw1']), unit)

    # NULL everything on excluded rows (R2 / R4 keep labels NULL; features NULL only for no_prev)
    sd[FEATURES] = sd[FEATURES].astype(object)                  # bool columns cannot take a NULL
    sd.loc[sd['excl'] == 'no_prev', FEATURES] = None
    keep = ['sym', 'd', 'excl', 'd1', 'c_adj1', 'c_raw1', 'atr1'] + LABELS + FEATURES
    sd = sd[keep]
    counts['label_non_null'] = {k: int(sd[k].notna().sum()) for k in LABELS}
    counts['feature_non_null'] = {k: int(sd[k].notna().sum()) for k in FEATURES}
    counts['seconds'] = round(time.time() - t0, 1)
    os.makedirs(OUT, exist_ok=True)
    f = os.path.join(OUT, f'stock_days-{period}.parquet')
    for k in LABELS + ['in_ban', 'results_near', 'expiry_week']:
        sd[k] = sd[k].astype('boolean')
    sd['oi_quadrant'] = sd['oi_quadrant'].astype('string')
    for k in FEATURES:
        if k not in ('in_ban', 'results_near', 'expiry_week', 'oi_quadrant'): sd[k] = pd.to_numeric(sd[k], errors='coerce')
    sd.to_parquet(f + '.tmp', index=False); os.replace(f + '.tmp', f)
    # Erratum D2 (2026-10-24, STRATEGY-S3-D1 §erratum): the 10-21 frozen check was a SHA-1 of this parquet's BYTES — a valid check only
    # while the lake parquet inputs keep their exact bytes (the 10-24 12:1x push-gate rewrite broke that:
    # c31d397f… / b82a2e92… → b8f259e8… / 894402a1…, every MEASURED count field identical). Byte SHA-1 of a
    # pyarrow output file is not stable across a lake rewrite / zstd change, and the parquet stays untracked
    # (106b2633 "parquet stays local"). The reproducibility check is therefore the COUNT fields + the cells
    # files (d1-lift output, tracked): the SHA-1 of this table's COUNTS (spec + all count fields, excluding the
    # wall-clock seconds) is written into the counts JSON as table_sha1 (the value d1-lift publishes unchanged).
    cfile = os.path.join(OUT, f'stock_days-{period}.json')
    ccounts = {k: counts[k] for k in counts if k != 'seconds'}
    # Fingerprint = SHA-1 of json.dumps(ccounts, sort_keys=True, default=str) — canonical (independent of
    # key order). test/s3/d1-build.test.js re-derives the SAME value by running this exact one-liner
    # against the committed counts JSON (no lake read; seconds is the only wall-clock field excluded):
    #   python -c "import json,hashlib; o=json.load(open('<stock_days-<period>.json>'));
    #               o.pop('table_sha1',None); o.pop('seconds',None);
    #               print(hashlib.sha1(json.dumps(o,sort_keys=True,default=str).encode()).hexdigest())"
    # The 01:2x cross-check that a JS JSON.stringify re-hash matches this form FAILED (numpy int64
    # default=str vs JSON.stringify diverge) → the canonical Python form, re-derived via Python, is the
    # byte-stable one.
    counts['table_sha1'] = hashlib.sha1(json.dumps(ccounts, sort_keys=True, default=str).encode()).hexdigest()
    json.dump(counts, open(cfile, 'w'), indent=1, default=str)
    print(json.dumps({k: counts[k] for k in ('period', 'window', 'stocks', 'stock_days', 'excluded', 'table_sha1', 'seconds')}, default=str))


# ---------- selftest ----------

def selftest():
    res = []
    def ok(name, cond): res.append((name, bool(cond)))
    ok('segments break on a skipped session', list(segments([0, 1, 2, 4, 5, 7])) == [0, 0, 0, 1, 1, 2])
    tr = np.r_[np.nan, np.full(20, 2.0)]
    a = wilder_atr(tr)
    ok('ATR14 NULL before 14 TRs', np.isnan(a[13]) and a[14] == 2.0)
    tr2 = tr.copy(); tr2[15] = 16.0
    ok('ATR14 Wilder step (2×13 + 16) ÷ 14 = 3', abs(wilder_atr(tr2)[15] - 3.0) < 1e-12)
    e = ema(np.array([1., 2., 3., 4., 5.]), 3)
    ok('EMA seeded with SMA, NULL before N', np.isnan(e[1]) and e[2] == 2.0 and e[3] == 3.0 and e[4] == 4.0)
    n = 30
    o = np.full(n, 100.); h = np.full(n, 101.); l = np.full(n, 99.); c = np.full(n, 100.)
    v = np.full(n, 100.); v[21] = 300.; dp = np.full(n, 40.); to = np.full(n, 1e6)
    h[24] = 100.5; l[24] = 99.5                                   # narrow + inside day at row 24
    o[25] = 102.                                                    # a 2 % gap at row 25 (exact → counts)
    w = window_values(o, h, l, c, v, dp, to)
    ok('vol_ratio = v ÷ mean of the 20 prior rows', w['vol_ratio'][21] == 3.0 and np.isnan(w['vol_ratio'][19]))
    ok('deliv_chg 0 on flat delivery, NULL before 20 prior rows', w['deliv_chg'][20] == 0 and np.isnan(w['deliv_chg'][19]))
    ok('nr4 / nr7 / inside_day on row 24 (≤ / ≥ → a flat day is inside too), not on row 25', w['nr4'][24] == 1 and w['nr7'][24] == 1 and w['inside_day'][24] == 1 and w['inside_day'][23] == 1 and w['inside_day'][25] == 0 and w['nr4'][25] == 0)
    ok('nr4 NULL before 4 rows', np.isnan(w['nr4'][2]) and w['nr4'][3] == 1)
    ok('exact 2 % gap counted (float edge)', w['gap_count20'][25] == 1 and np.isnan(w['gap_count20'][19]))
    ok('bb pctile / 52w / ema200 NULL on a short segment', np.isnan(w['bb_width_pctile']).all() and np.isnan(w['dist_52w_high']).all() and np.isnan(w['above_ema200']).all())
    ok('above_ema20 is 0 on a flat close (not strictly above)', w['above_ema20'][25] == 0 and np.isnan(w['above_ema20'][18]))
    lab, x = labels_row(100, 103, 100, 102.5, 100, 1.0)
    ok('BIG_UP by close and range, not BIG_DOWN', x is None and lab['BIG_UP'] and not lab['BIG_DOWN'] and lab['BIG'])
    lab, x = labels_row(100, 103, 100, 100.5, 100, 1.0)
    ok('BIG_DOWN by wide range + close in bottom 20 %', lab['BIG_DOWN'] and not lab['BIG_UP'])
    lab, x = labels_row(103, 103, 103, 103, 100, 2.0)
    ok('exact 3 % gap = GAP3_UP; zero range → range rule false', lab['GAP3_UP'] and lab['GAP3'] and not lab['BIG_UP'])
    lab, x = labels_row(126, 126, 125, 126, 100, 1.0)
    ok('≥ 25 % unexplained move → labels NULL', x == 'unexplained_25' and lab['BIG'] is None and lab['GAP3'] is None)
    lab, x = labels_row(100, 101, 99, 100, 100, np.nan)
    ok('ATR NULL → BIG NULL, GAP3 still measured', lab['BIG'] is None and lab['GAP3'] is False)
    con = duckdb.connect()
    sdf = pd.DataFrame({'sym': ['X'], 'd': ['2015-01-02'], 'd1': ['2015-01-01'], 'c_raw1': [105.0], 'e1': ['2015-01-02']})
    opt = pd.DataFrame([
        # d−1 rows: expiry 2015-01-02 (= d, not allowed for OPT2X) and 2015-01-29 (nearest > d)
        ('2015-01-01', 'X', '2015-01-02', 100., 'CE', 0, 9., 9., 1, 500), ('2015-01-01', 'X', '2015-01-02', 110., 'CE', 0, 1., 1., 1, 900),
        ('2015-01-01', 'X', '2015-01-02', 120., 'CE', 0, 1., 1., 1, 900), ('2015-01-01', 'X', '2015-01-02', 100., 'PE', 0, 1., 1., 1, 700),
        ('2015-01-01', 'X', '2015-01-29', 100., 'CE', 0, 8., 8., 5, 10), ('2015-01-01', 'X', '2015-01-29', 110., 'CE', 0, 3., 3., 5, 10),
        ('2015-01-01', 'X', '2015-01-29', 100., 'PE', 0, 2., 2., 0, 10), ('2015-01-01', 'X', '2015-01-29', 110., 'PE', 0, 6., 6., 4, 10),
        # d rows
        ('2015-01-02', 'X', '2015-01-29', 100., 'CE', 0, 16., 15., 7, 10), ('2015-01-02', 'X', '2015-01-29', 110., 'CE', 0, 7., 5., 7, 10),
    ], columns=['date', 'sym', 'expiry', 'strike', 'type', 'open', 'high', 'close', 'contracts', 'oi'])
    con.register('sdt', sdf); con.register('optt', opt)
    r = con.execute(OPT2X_SQL.format(sd='sdt', opt='optt')).df()
    ce = r[r.type == 'CE'].iloc[0]; pe = r[r.type == 'PE'].iloc[0]
    ok('OPT2X expiry = nearest after d, strike tie (|100−105| = |110−105|) → lower', ce.E == '2015-01-29' and ce.strike == 100. and pe.strike == 100.)
    ok('OPT2X CE hit: high(d) 16 ≥ 2 × 8', opt2x_from((ce.ct1, ce.close1, ce.high_d, ce.ct_d)) is True)
    ok('OPT2X PE not traded on d−1 → NULL', opt2x_from((pe.ct1, pe.close1, pe.high_d, pe.ct_d)) is None)
    ok('OPT2X no row on d → false', opt2x_from((5, 3.0, None, None)) is False)
    wl = con.execute(WALL_SQL.format(sd='sdt', opt='optt')).df().iloc[0]
    ok('walls: max-OI CE above raw close (tie → lower 110), PE below close', wl.ce_wall == 110. and wl.pe_wall == 100.)
    passed = sum(1 for _, c in res if c)
    for name, c in res:
        if not c: print('FAIL', name)
    print(f'd1-build selftest: {passed}/{len(res)} passed')
    return passed == len(res)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--period', choices=list(PERIODS))
    ap.add_argument('--selftest', action='store_true')
    o = ap.parse_args()
    if o.selftest: sys.exit(0 if selftest() else 1)
    if not o.period: sys.exit('give --period discovery|confirmation or --selftest')
    build(o.period)
