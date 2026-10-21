#!/usr/bin/env python
"""
backtest-s3/d1-lift.py — T253 D1 DISCOVERY cells (STRATEGY-S3-D1.md §4 + addendum R7/R9) on the table written by
d1-build.py. 0 network. Writes data-s3/d1/discovery-cells.json (every cell, frozen quintile edges, confirm list) —
the Gujarati result file reports/s3/d1-discovery-<date>.md is written from it; the confirmation run reads the
edges + confirm list from it and never recomputes them.

  python backtest-s3/d1-lift.py --discovery       (adds one trials-ledger row: tested cells = trials)
  python backtest-s3/d1-lift.py --confirmation    (frozen list only → data-s3/d1/confirmation-cells.json +
                                                   reports/s3/d1-discovery-<date>.json in the docs/261 §2 shape)
  python backtest-s3/d1-lift.py --selftest

Method (frozen): p0 = label share over non-NULL label stock-days; cell = (feature, bucket, label) on rows with the
label non-NULL; lift = rate ÷ p0; Wilson 95 % CI of the rate ÷ p0 = lift CI; two-sided exact binomial test vs p0;
Benjamini–Hochberg q = 0.05 over every TESTED cell (bucket ≠ NULL and n ≥ 300); confirm list = BH-significant,
lift > 1, ranked by lift CI low (ties → larger n), ≤ 2 cells per feature, ≤ 10 cells. Regimes (VIX band, NIFTY vs
its daily EMA 200 on d−1) are descriptive only.
"""
import argparse, hashlib, json, os, subprocess, sys, time
import numpy as np
import pandas as pd
from scipy.stats import binomtest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
D1 = os.path.join(ROOT, 'data-s3', 'd1')
SPEC = os.path.join(ROOT, 'STRATEGY-S3-D1.md')
LABELS = ['BIG', 'BIG_UP', 'BIG_DOWN', 'GAP3', 'GAP3_UP', 'GAP3_DOWN', 'OPT2X', 'OPT2X_CE', 'OPT2X_PE']
DIRECTION = {'BIG_UP': '+', 'GAP3_UP': '+', 'OPT2X_CE': '+', 'BIG_DOWN': '−', 'GAP3_DOWN': '−', 'OPT2X_PE': '−',
             'BIG': '±', 'GAP3': '±', 'OPT2X': '±'}
QUINT = ['vol_ratio', 'deliv_pct', 'deliv_chg', 'turnover_ratio', 'fut_oi_chg_pct', 'pcr_oi', 'pcr_oi_chg', 'ce_wall_dist',
         'pe_wall_dist', 'straddle_pct', 'atr_contraction', 'bb_width_pctile', 'dist_52w_high', 'dist_52w_low',
         'vix_chg', 'nifty_ret']
YESNO = ['nr4', 'nr7', 'inside_day', 'above_ema20', 'above_ema50', 'above_ema200', 'results_near', 'in_ban', 'expiry_week']
MIN_N, Q_FDR, MAX_CONFIRM, MAX_PER_FEATURE = 300, 0.05, 10, 2
BOOT_N, BOOT_SEED = 1000, 20261015


def quint_edges(x):
    x = pd.to_numeric(pd.Series(x), errors='coerce').dropna()
    return [float(v) for v in np.quantile(x.to_numpy(), [0.2, 0.4, 0.6, 0.8])] if len(x) else []


def quint_bucket(x, edges):
    """Q1 ≤ e1 < Q2 ≤ e2 … Q5 > e4; equal edges merge (the merged bucket keeps the first name)."""
    x = pd.to_numeric(pd.Series(x), errors='coerce').to_numpy(float)
    out = np.full(len(x), 'NULL', object)
    e = np.asarray(list(edges), float)
    ok = ~np.isnan(x)
    k = np.searchsorted(e, x[ok], side='left')                      # first edge ≥ v = the bucket index
    for j in range(len(e) - 1, 0, -1):                              # merged edges → first bucket name
        if e[j - 1] == e[j]: k[k == j] = j - 1
    out[ok] = np.array([f'Q{i + 1}' for i in range(len(e) + 1)], object)[k]
    return out


def bucket(feature, x, edges=None):
    s = pd.Series(x)
    if feature in QUINT: return quint_bucket(s, edges)
    if feature in YESNO:
        return np.array(['NULL' if pd.isna(v) else ('yes' if bool(v) else 'no') for v in s], object)
    if feature == 'oi_quadrant':
        return np.array(['NULL' if pd.isna(v) else str(v) for v in s], object)
    if feature == 'vix_level':
        return np.array(['NULL' if pd.isna(v) else ('<13' if v < 13 else ('13-20' if v <= 20 else '>20')) for v in s], object)
    if feature == 'gap_count20':
        return np.array(['NULL' if pd.isna(v) else ('0' if v == 0 else ('1' if v == 1 else '2+')) for v in s], object)
    raise ValueError(feature)


def wilson(h, n, z=1.959963984540054):
    if n == 0: return (np.nan, np.nan)
    p = h / n; d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d; m = z * np.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (c - m, c + m)


def bh(pvals, q=Q_FDR):
    """Benjamini–Hochberg: boolean 'significant' per p (step-up)."""
    p = np.asarray(pvals, float); m = len(p)
    if m == 0: return np.array([], bool)
    o = np.argsort(p, kind='mergesort'); thr = q * np.arange(1, m + 1) / m
    ok = p[o] <= thr
    sig = np.zeros(m, bool)
    if ok.any(): sig[o[:np.max(np.nonzero(ok)[0]) + 1]] = True
    return sig


def confirm_list(cells):
    c = [x for x in cells if x['tested'] and x['bh_sig'] and x['lift'] > 1]
    c.sort(key=lambda x: (-x['lift_ci'][0], -x['n']))
    out, per = [], {}
    for x in c:
        if per.get(x['feature'], 0) >= MAX_PER_FEATURE: continue
        out.append(x); per[x['feature']] = per.get(x['feature'], 0) + 1
        if len(out) >= MAX_CONFIRM: break
    return out


def cells_for(df, features, edges):
    cells = []
    bk = {f: bucket(f, df[f], edges.get(f)) for f in features}     # one bucket pass per feature
    for lab in LABELS:
        y = df[lab]
        m = y.notna().to_numpy()
        yy = y[m].astype(bool).to_numpy()
        p0 = yy.mean() if len(yy) else np.nan
        for f in features:
            b = bk[f][m]
            for name in sorted(set(b)):
                sel = b == name; n = int(sel.sum()); h = int(yy[sel].sum())
                rate = h / n if n else np.nan
                lo, hi = wilson(h, n)
                tested = name != 'NULL' and n >= MIN_N
                pv = binomtest(h, n, p0).pvalue if (tested and 0 < p0 < 1) else None
                cells.append({'feature': f, 'bucket': name, 'label': lab, 'n': n, 'hits': h, 'rate': rate, 'p0': p0,
                              'lift': rate / p0 if p0 else np.nan, 'lift_ci': [lo / p0, hi / p0] if p0 else [np.nan, np.nan],
                              'p': pv, 'tested': tested, 'direction': DIRECTION[lab] if (p0 and rate / p0 > 1) else '·'})
    t = [i for i, c in enumerate(cells) if c['tested'] and c['p'] is not None]
    sig = bh([cells[i]['p'] for i in t])
    for c in cells: c['bh_sig'] = False
    for i, s in zip(t, sig): cells[i]['bh_sig'] = bool(s)
    return cells


def nifty_regime(dates_d1):
    """NIFTY close(d−1) vs its daily EMA 200 (SMA seed) — descriptive regime only."""
    import duckdb
    p = os.path.join(ROOT, 'data-s3', 'lake', 'parquet', 'index_daily', 'part.parquet').replace('\\', '/')
    n = duckdb.connect().execute(f"SELECT date, close FROM read_parquet('{p}') WHERE sym = 'NIFTY' ORDER BY date").df()
    c = n.close.to_numpy(float); e = np.full(len(c), np.nan)
    if len(c) >= 200:
        e[199] = c[:200].mean(); k = 2 / 201
        for i in range(200, len(c)): e[i] = e[i - 1] + k * (c[i] - e[i - 1])
    reg = {str(d)[:10]: (None if np.isnan(ee) else ('above' if cc > ee else 'below')) for d, cc, ee in zip(n.date, c, e)}
    out = [reg.get(str(d)[:10]) for d in dates_d1]
    if not any(out): raise SystemExit('NIFTY regime: no d-1 date matched the index table')
    return out


def discovery():
    t0 = time.time()
    df = pd.read_parquet(os.path.join(D1, 'stock_days-discovery.parquet'))
    features = QUINT + YESNO + ['oi_quadrant', 'vix_level', 'gap_count20']
    edges = {f: quint_edges(df[f]) for f in QUINT}
    cells = cells_for(df, features, edges)
    conf = confirm_list(cells)
    df['vix_band'] = bucket('vix_level', df['vix_level'])
    df['nifty_ema200'] = nifty_regime(df['d1'])
    regimes = []
    for rcol in ('vix_band', 'nifty_ema200'):
        for rv in sorted(set(x for x in df[rcol] if isinstance(x, str) and x != 'NULL')):
            sub = df[df[rcol] == rv]
            for c in cells_for(sub, sorted(set(x['feature'] for x in conf)), edges):
                if any(c['feature'] == x['feature'] and c['bucket'] == x['bucket'] and c['label'] == x['label'] for x in conf):
                    regimes.append({'regime': rcol, 'value': rv, **{k: c[k] for k in ('feature', 'bucket', 'label', 'n', 'hits', 'rate', 'p0', 'lift', 'lift_ci')}})
    tested = sum(1 for c in cells if c['tested'])
    out = {'study': 'D1 discovery', 'window': ['2012-01-01', '2019-12-31'],
           'spec_sha1': hashlib.sha1(open(SPEC, 'rb').read()).hexdigest(),
           'table_sha1': hashlib.sha1(open(os.path.join(D1, 'stock_days-discovery.parquet'), 'rb').read()).hexdigest(),
           'stock_days': len(df), 'edges': edges, 'cells': cells, 'tested': tested,
           'bh_significant': sum(1 for c in cells if c['bh_sig']), 'confirm_list': conf, 'regimes': regimes,
           'seconds': round(time.time() - t0, 1)}
    f = os.path.join(D1, 'discovery-cells.json')
    json.dump(out, open(f + '.tmp', 'w'), indent=1, default=lambda v: None if (isinstance(v, float) and np.isnan(v)) else float(v))
    os.replace(f + '.tmp', f)
    js = ("require('./backtest-s3/trials.js').add({study:'D1 discovery',run:'d1-discovery-" + time.strftime('%Y-%m-%d') +
          "',rows:" + str(tested) + ",note:'every tested (feature,bucket,label) cell, BH q 0.05, window 2012-2019'})")
    subprocess.run(['node', '-e', js], cwd=ROOT, check=True)
    print(json.dumps({k: out[k] for k in ('stock_days', 'tested', 'bh_significant', 'seconds')}), 'confirm', len(conf))


def clean(v):
    """JSON-safe: NaN / inf → null (a JS reader cannot parse NaN), numpy → plain."""
    if isinstance(v, dict): return {k: clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)): return [clean(x) for x in v]
    if isinstance(v, (bool, np.bool_)): return bool(v)
    if isinstance(v, (int, np.integer)): return int(v)
    if isinstance(v, (float, np.floating)): return None if not np.isfinite(v) else float(v)
    return v


def use_of(ci_lo, lift):
    """§4 Use as: FILTER = CI low > 1 and lift ≥ 1.5; CONTEXT = CI low > 1 and lift < 1.5; DROP = CI low ≤ 1."""
    if ci_lo is None or not np.isfinite(ci_lo) or ci_lo <= 1: return 'DROP'
    return 'FILTER' if lift >= 1.5 else 'CONTEXT'


def boot_draws(dates, n_draw=BOOT_N, seed=BOOT_SEED):
    """Date-cluster bootstrap: per draw, how many times each date is taken (whole dates resampled with replacement)."""
    u, inv = np.unique(np.asarray(dates), return_inverse=True)
    rng = np.random.default_rng(seed)
    pick = rng.integers(0, len(u), size=(n_draw, len(u)))
    w = np.zeros((n_draw, len(u)), np.int32)
    for i in range(n_draw): w[i] = np.bincount(pick[i], minlength=len(u))
    return inv, w


def boot_lift(inv, w, in_cell, hit, lab_ok):
    """Lift per draw = (cell hits ÷ cell n) ÷ (label hits ÷ label n), all counted on the resampled dates."""
    D = w.shape[1]
    def per_date(mask): return np.bincount(inv[mask], minlength=D).astype(float)
    nc, hc = per_date(lab_ok & in_cell), per_date(lab_ok & in_cell & hit)
    nl, hl = per_date(lab_ok), per_date(lab_ok & hit)
    with np.errstate(divide='ignore', invalid='ignore'):
        lift = ((w @ hc) / (w @ nc)) / ((w @ hl) / (w @ nl))
    return lift[np.isfinite(lift)]


def per_year(df, f, bname, lab, edges):
    b = bucket(f, df[f], edges.get(f)); y = df[lab]; m = y.notna().to_numpy(); yy = y.fillna(False).astype(bool).to_numpy()
    yr = df['d'].str[:4].to_numpy(); out = []
    for Y in sorted(set(yr)):
        s = (yr == Y) & m; c = s & (b == bname)
        n, h = int(c.sum()), int((c & yy).sum()); p0 = (s & yy).sum() / s.sum() if s.sum() else np.nan
        lo, hi = wilson(h, n)
        out.append({'year': int(Y), 'n': n, 'hits': h, 'lift': (h / n / p0) if (n and p0) else None,
                    'ci': [lo / p0, hi / p0] if (n and p0) else [None, None]})
    return out


FEATURE_NO = {f: f'F{i}' for i, f in enumerate(['vol_ratio', 'deliv_pct', 'deliv_chg', 'turnover_ratio', 'fut_oi_chg_pct',
              'oi_quadrant', 'pcr_oi', 'pcr_oi_chg', 'ce_wall_dist', 'pe_wall_dist', 'straddle_pct', 'nr4', 'nr7', 'inside_day',
              'atr_contraction', 'bb_width_pctile', 'gap_count20', 'dist_52w_high', 'dist_52w_low', 'above_ema20', 'above_ema50',
              'above_ema200', 'vix_level', 'vix_chg', 'nifty_ret', 'results_near', 'in_ban', 'expiry_week'], start=1)}


def confirmation():
    """§4 confirmation on 2020-01-01 → 2026-10-14: ONLY the frozen confirm list, ONLY the frozen edges (read, never recomputed)."""
    t0 = time.time()
    disc = json.load(open(os.path.join(D1, 'discovery-cells.json'), encoding='utf8'))
    edges, conf = disc['edges'], disc['confirm_list']
    df = pd.read_parquet(os.path.join(D1, 'stock_days-confirmation.parquet'))
    ddf = pd.read_parquet(os.path.join(D1, 'stock_days-discovery.parquet'))
    inv, w = boot_draws(df['d'])
    rows = []
    for c in conf:
        f, bname, lab = c['feature'], c['bucket'], c['label']
        b = bucket(f, df[f], edges.get(f)); y = df[lab]
        lab_ok = y.notna().to_numpy(); hit = y.fillna(False).astype(bool).to_numpy(); in_cell = b == bname
        n, h = int((lab_ok & in_cell).sum()), int((lab_ok & in_cell & hit).sum())
        p0 = (lab_ok & hit).sum() / lab_ok.sum()
        lift = h / n / p0 if n else np.nan
        lo, hi = wilson(h, n)
        bl = boot_lift(inv, w, in_cell, hit, lab_ok)
        bci = [float(np.percentile(bl, 2.5)), float(np.percentile(bl, 97.5))] if len(bl) else [np.nan, np.nan]
        vc = df.loc[lab_ok & in_cell & hit, 'd'].value_counts()         # descriptive: are the hits a few market-wide dates?
        conc = {'hit_dates': int(vc.size), 'cell_dates': int(df.loc[in_cell, 'd'].nunique()),
                'top5_share': float(vc.head(5).sum() / h) if h else None, 'top5': list(vc.head(5).index)}
        rows.append({'feature': f, 'bucket': bname, 'label': lab, 'direction': DIRECTION[lab],
                     'disc': {k: c[k] for k in ('n', 'hits', 'rate', 'p0', 'lift', 'lift_ci')},
                     'n': n, 'hits': h, 'rate': h / n if n else None, 'p0': p0, 'lift': lift,
                     'lift_ci_boot': bci, 'boot_draws_used': int(len(bl)), 'lift_ci_wilson': [lo / p0, hi / p0],
                     'use': use_of(bci[0], lift), 'concentration': conc,
                     'years': per_year(ddf, f, bname, lab, edges) + per_year(df, f, bname, lab, edges)})
    out = {'study': 'D1 confirmation', 'window': ['2020-01-01', '2026-10-14'], 'spec_sha1': hashlib.sha1(open(SPEC, 'rb').read()).hexdigest(),
           'discovery_sha1': hashlib.sha1(open(os.path.join(D1, 'discovery-cells.json'), 'rb').read()).hexdigest(),
           'table_sha1': hashlib.sha1(open(os.path.join(D1, 'stock_days-confirmation.parquet'), 'rb').read()).hexdigest(),
           'stock_days': len(df), 'dates': int(w.shape[1]), 'bootstrap': {'draws': BOOT_N, 'seed': BOOT_SEED, 'unit': 'date'},
           'rows': rows, 'seconds': round(time.time() - t0, 1)}
    f = os.path.join(D1, 'confirmation-cells.json')
    json.dump(clean(out), open(f + '.tmp', 'w', encoding='utf8'), indent=1, ensure_ascii=False)
    os.replace(f + '.tmp', f)
    js = ("require('./backtest-s3/trials.js').add({study:'D1 confirmation',run:'d1-confirm-" + time.strftime('%Y-%m-%d') +
          "',rows:" + str(len(rows)) + ",note:'frozen confirm list, date-cluster bootstrap 1000 seed 20261015, window 2020-01-01..2026-10-14'})")
    subprocess.run(['node', '-e', js], cwd=ROOT, check=True)
    print(json.dumps({'stock_days': len(df), 'dates': int(w.shape[1]), 'seconds': out['seconds']}))
    for r in rows:
        print(r['feature'], r['bucket'], r['label'], 'n', r['n'], 'lift', round(r['lift'], 3), 'boot', [round(x, 3) for x in r['lift_ci_boot']], r['use'])
    api_json(disc, out)


def api_json(disc, confo):
    """reports/s3/d1-discovery-<date>.json in the docs/261 §2 shape (every tested discovery cell + its status / use)."""
    by = {(r['feature'], r['bucket'], r['label']): r for r in confo['rows']}
    inlist = {(c['feature'], c['bucket'], c['label']) for c in disc['confirm_list']}
    rows = []
    for c in disc['cells']:
        if not c['tested']: continue
        k = (c['feature'], c['bucket'], c['label']); r = by.get(k)
        if r: status = 'CONFIRMED' if (r['lift_ci_boot'][0] is not None and r['lift_ci_boot'][0] > 1) else 'FAILED_CONFIRM'
        else: status = 'DISCOVERY_ONLY' if c['bh_sig'] else 'NOT_SIGNIFICANT'
        rows.append({'feature': c['feature'], 'featureNo': FEATURE_NO[c['feature']], 'bucket': c['bucket'], 'label': c['label'],
                     'direction': c['direction'], 'n': c['n'], 'baseRate': c['p0'], 'liftDiscovery': c['lift'],
                     'liftDiscoveryCi': c['lift_ci'], 'bhSignificant': c['bh_sig'], 'inConfirmList': k in inlist,
                     'liftConfirm': r['lift'] if r else None, 'liftConfirmCi': r['lift_ci_boot'] if r else None,
                     'liftConfirmCiWilson': r['lift_ci_wilson'] if r else None, 'nConfirm': r['n'] if r else None,
                     'status': status, 'use': r['use'] if r else None, 'years': r['years'] if r else None})
    order = {'CONFIRMED': 0, 'FAILED_CONFIRM': 1, 'DISCOVERY_ONLY': 2, 'NOT_SIGNIFICANT': 3}
    rows.sort(key=lambda x: (order[x['status']], -(x['liftDiscoveryCi'][0] or 0)))
    day = time.strftime('%Y-%m-%d')
    out = {'ok': True, 'asOf': time.strftime('%Y-%m-%dT%H:%M:%S+05:30'), 'stale': False, 'staleWhy': None,
           'protocol': 'STRATEGY-S3-D1 v1 + addendum A1', 'specSha1': confo['spec_sha1'], 'runDate': day,
           'discovery': '2012-2019', 'confirm': '2020-2026', 'confirmWindow': confo['window'],
           'ciMethod': 'liftConfirmCi = date-cluster bootstrap 95 % (1,000 draws, seed 20261015); liftDiscoveryCi = Wilson 95 %',
           'scope': 'NSE F&O stocks only; INFO_ONLY research, not a signal', 'rows': rows}
    f = os.path.join(ROOT, 'reports', 's3', f'd1-discovery-{day}.json')
    json.dump(clean(out), open(f + '.tmp', 'w', encoding='utf8'), indent=1, ensure_ascii=False)
    os.replace(f + '.tmp', f)
    print('wrote', os.path.relpath(f, ROOT), len(rows), 'rows')


def selftest():
    res = []
    def ok(name, cond): res.append((name, bool(cond)))
    e = quint_edges(np.arange(1, 101))
    ok('quintile edges 20/40/60/80 % (continuous)', [round(v, 2) for v in e] == [20.8, 40.6, 60.4, 80.2])
    b = quint_bucket([1, 20.8, 20.9, 100, np.nan], e)
    ok('Q1 ≤ e1 < Q2 … Q5 > e4, NaN → NULL', list(b) == ['Q1', 'Q1', 'Q2', 'Q5', 'NULL'])
    b = quint_bucket([0, 0, 1, 2], [0, 0, 0, 1])
    ok('equal edges merge into the first bucket name', list(b) == ['Q1', 'Q1', 'Q4', 'Q5'])
    def ref_bucket(v, e):                                           # the plain per-value rule (R9)
        if np.isnan(v): return 'NULL'
        k = next((j for j in range(len(e)) if v <= e[j]), len(e))
        while 0 < k < len(e) and e[k - 1] == e[k]: k -= 1
        return f'Q{k + 1}'
    rv = np.round(np.random.default_rng(7).normal(size=3000), 1); rv[::17] = np.nan
    ee = [-0.5, 0.0, 0.0, 0.7]
    ok('vectorised buckets = the per-value rule (3,000 values, ties + NaN)', list(quint_bucket(rv, ee)) == [ref_bucket(v, ee) for v in rv])
    ok('vix bands', list(bucket('vix_level', [12.9, 13, 20, 20.1, None])) == ['<13', '13-20', '13-20', '>20', 'NULL'])
    ok('gap_count20 buckets', list(bucket('gap_count20', [0, 1, 2, 5, np.nan])) == ['0', '1', '2+', '2+', 'NULL'])
    lo, hi = wilson(10, 100)
    ok('Wilson 10/100 = [0.0552, 0.1744]', abs(lo - 0.0552) < 1e-4 and abs(hi - 0.1744) < 1e-4)
    ok('BH step-up', list(bh([0.01, 0.04, 0.03, 0.2], 0.05)) == [True, False, False, False] and list(bh([0.01, 0.02, 0.03, 0.04], 0.05)) == [True] * 4)
    cells = [{'feature': f, 'bucket': bk, 'label': 'BIG', 'n': n, 'lift': l, 'lift_ci': [lo_, 0], 'tested': True, 'bh_sig': s}
             for f, bk, n, l, lo_, s in [('a', 'Q5', 900, 2, 1.5, True), ('a', 'Q4', 900, 1.8, 1.4, True), ('a', 'Q3', 900, 1.7, 1.3, True),
                                          ('b', 'yes', 500, 1.6, 1.4, True), ('c', 'Q1', 400, 0.5, 0.4, True), ('d', 'Q1', 800, 3, 2, False)]]
    cl = confirm_list(cells)
    ok('confirm list: BH-significant, lift > 1, ≤ 2 per feature, ranked by CI low then n', [(x['feature'], x['bucket']) for x in cl] == [('a', 'Q5'), ('a', 'Q4'), ('b', 'yes')])
    rng = np.random.default_rng(1)
    df = pd.DataFrame({'x': rng.normal(size=4000)})
    df['nr4'] = df['x'] > 1.0
    for lab in LABELS: df[lab] = (rng.random(4000) < 0.1).astype(object)       # object: a label may be NULL
    df.loc[df['nr4'], 'BIG'] = rng.random(int(df['nr4'].sum())) < 0.4          # planted effect
    df.loc[:9, 'BIG'] = None
    cells = cells_for(df, ['nr4'], {})
    yes = next(c for c in cells if c['label'] == 'BIG' and c['bucket'] == 'yes')
    ok('planted nr4 → BIG effect found and BH-significant', yes['lift'] > 2.5 and yes['bh_sig'] and yes['direction'] == '±')
    ok('label NULL rows not counted', sum(c['n'] for c in cells if c['label'] == 'BIG') == 3990)
    null_free = all(c['bucket'] != 'NULL' or not c['tested'] for c in cells)
    ok('NULL bucket never tested', null_free)
    ok('use: FILTER / CONTEXT / DROP (§4)', [use_of(1.2, 1.6), use_of(1.01, 1.4), use_of(1.0, 3), use_of(None, 2), use_of(0.8, 1.6)] == ['FILTER', 'CONTEXT', 'DROP', 'DROP', 'DROP'])
    ok('clean: NaN / inf → null, numpy → plain', clean({'a': np.float64('nan'), 'b': [np.int64(3), np.inf], 'c': np.bool_(True)}) == {'a': None, 'b': [3, None], 'c': True})
    dates = np.repeat([f'd{i:03d}' for i in range(300)], 40)                       # 300 dates × 40 stocks
    g = np.random.default_rng(3); cell = g.random(len(dates)) < 0.2
    base = g.random(len(dates)) < 0.05
    planted = base | (cell & (g.random(len(dates)) < 0.10))                          # cell rate ≈ 3× outside
    inv, w = boot_draws(dates, 200, 11)
    ok('bootstrap weights: every draw takes 300 whole dates', w.shape == (200, 300) and (w.sum(1) == 300).all())
    inv2, w2 = boot_draws(dates, 200, 11)
    ok('bootstrap is deterministic for one seed', (w == w2).all())
    lab_ok = np.ones(len(dates), bool)
    bl = boot_lift(inv, w, cell, planted, lab_ok)
    ok('planted cell → bootstrap CI low > 1', np.percentile(bl, 2.5) > 1.3)
    bl0 = boot_lift(inv, w, cell, base, lab_ok)
    ok('no effect → bootstrap CI covers 1', np.percentile(bl0, 2.5) < 1 < np.percentile(bl0, 97.5))
    full = np.ones((1, 300), np.int32)
    l1 = boot_lift(inv, full, cell, planted, lab_ok)[0]
    ok('weights all 1 = the plain lift', abs(l1 - (planted[cell].mean() / planted.mean())) < 1e-12)
    passed = sum(1 for _, c in res if c)
    for name, c in res:
        if not c: print('FAIL', name)
    print(f'd1-lift selftest: {passed}/{len(res)} passed')
    return passed == len(res)


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--discovery', action='store_true')
    ap.add_argument('--confirmation', action='store_true')
    ap.add_argument('--selftest', action='store_true')
    o = ap.parse_args()
    if o.selftest: sys.exit(0 if selftest() else 1)
    if o.discovery: discovery(); sys.exit(0)
    if o.confirmation: confirmation(); sys.exit(0)
    sys.exit('give --discovery, --confirmation or --selftest')
