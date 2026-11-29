"""E30 run — frozen in reports/s3/E30-PREREG.md (938af0f7d). Offline.
  python backtest-s3/move8/e30_run.py -> reports/s3/E30-RESULT.md + data-s3/move8/e30_windows.parquet"""
import glob, json, math, os, random, sys
import numpy as np, pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
from classify import classify
import datetime as dt
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')); D = os.path.join(ROOT, 'data-s3', 'move8')
SEED, RUNS = 3001, 1000
CRIT = {'governance', 'regulator', 'court', 'M&A', 'order', 'operations', 'fund raise', 'rating', 'management', 'clarification'}
def rz(s, base):
    """robust z of s against the rolling 60 values of `base` that END 5 sessions earlier (baseline never overlaps the window)"""
    b = base.shift(5).rolling(60, min_periods=40)
    med = b.median(); mad = b.apply(lambda x: np.median(np.abs(x - np.median(x))), raw=True) * 1.4826
    return (s - med) / mad.replace(0, np.nan)
def main():
    F = pd.read_parquet(os.path.join(D, 'e30_features.parquet')).sort_values(['sym', 'date'])
    out = []
    for sym, g in F.groupby('sym'):
        g = g.reset_index(drop=True)
        r5 = g.ret.rolling(5).sum(); abs5 = r5.abs()
        oi5 = g.futOi / g.futOi.shift(5) - 1; iv5 = g.iv - g.iv.shift(5)
        volz = rz(np.log(g.vol.clip(lower=1)), np.log(g.vol.clip(lower=1))); delz = rz(g.delivPct, g.delivPct)
        w = pd.DataFrame({'sym': sym, 'date': g.date, 'r5': r5, 'CUMRET': rz(abs5, abs5), 'RVOL': volz.rolling(5).mean(), 'DELIV': delz.rolling(5).mean(),
                          'OI': rz(oi5, oi5), 'oi5': oi5 * 100, 'IV': rz(iv5, iv5), 'iv5': iv5, 'retNext': g.ret.shift(-1), 'dateNext': g.date.shift(-1)})
        out.append(w)
    W = pd.concat(out)          # one row per window ENDING at `date` (= T-1); retNext = T-day move
    # events and quiet windows
    E = pd.read_csv(os.path.join(D, 'controls_events.csv'), encoding='utf-8-sig')[['symbol', 'T', 'cat']]
    busy = {}
    for f in glob.glob(os.path.join(D, 'raw', 'ann', '*.json')):
        j = json.load(open(f))
        if j['year'] < 2021 or not j.get('ok'): continue
        for a in j['rows']:
            c = classify(a.get('desc') or '', a.get('attchmntText') or '')
            if c in CRIT or c == 'results':
                s = str(a.get('an_dt') or '')[:11]
                try: busy.setdefault(j['symbol'], set()).add(dt.datetime.strptime(s, '%d-%b-%Y').date().isoformat())
                except ValueError: pass
    days = sorted(W.date.unique()); di = {d: i for i, d in enumerate(days)}
    near = {}
    for sym, ds in busy.items():
        idx = sorted(di[d] for d in ds if d in di); near[sym] = np.array(idx)
    W['i'] = W.date.map(di)
    def quiet(r):
        a = near.get(r.sym); return a is None or len(a) == 0 or np.min(np.abs(a - (r.i + 1))) > 10
    W = W.dropna(subset=['dateNext'])
    W['event'] = False
    ev = W.merge(E.rename(columns={'symbol': 'sym', 'T': 'dateNext'}), on=['sym', 'dateNext'], how='inner'); ev['event'] = True
    Q = W[W.date >= '2021-11-01'].copy(); Q = Q[[quiet(r) for r in Q.itertuples()]]
    ev.to_parquet(os.path.join(D, 'e30_events.parquet'), index=False)
    stats = ['CUMRET', 'RVOL', 'OI', 'IV', 'DELIV']; rng = random.Random(SEED)
    qby = {s: g for s, g in Q.groupby('sym')}; res = {'events': len(ev), 'quietWindows': len(Q)}
    q1 = {}
    for st in stats:
        e = ev[st].dropna(); qq = Q[st].dropna()
        # matched random baseline: for each event draw one quiet window of the same stock
        syms = ev.loc[ev[st].notna(), 'sym'].tolist(); pools = {s: qby[s][st].dropna().values for s in set(syms) if s in qby}
        meds = []
        for _ in range(300 if st != 'CUMRET' else 300):
            draw = [rng.choice(pools[s]) for s in syms if s in pools and len(pools[s])]
            meds.append(float(np.median(draw)))
        meds.sort()
        q1[st] = {'eventMedian': round(float(e.median()), 3), 'quietMedian': round(float(qq.median()), 3), 'eventShareZ2': round(100 * float((e >= 2).mean()), 1),
                  'quietShareZ2': round(100 * float((qq >= 2).mean()), 1), 'matchedP95': round(meds[int(0.95 * len(meds))], 3), 'footprint': bool(e.median() > meds[int(0.95 * len(meds))]), 'n': int(len(e))}
    res['Q1'] = q1
    # Q2
    e2 = ev.dropna(subset=['retNext']).copy(); flag = (e2.OI >= 2) | (e2.IV >= 2) | (e2.RVOL >= 2)
    q2 = {}
    for th in (4, 8):
        big = e2.retNext.abs() >= th; a = big[flag].mean(); b = big[~flag].mean()
        bs = []
        idx_f, idx_n = np.where(flag)[0], np.where(~flag)[0]
        for _ in range(1000):
            sf = big.values[np.random.default_rng(rng.randrange(1 << 30)).choice(idx_f, len(idx_f))].mean(); sn = big.values[np.random.default_rng(rng.randrange(1 << 30)).choice(idx_n, len(idx_n))].mean()
            bs.append(sf / sn if sn > 0 else np.nan)
        bs = np.sort(np.array(bs)[~np.isnan(bs)])
        q2[f'>={th}%'] = {'withSignal': int(flag.sum()), 'withoutSignal': int((~flag).sum()), 'rateWith': round(100 * float(a), 2), 'rateWithout': round(100 * float(b), 2),
                         'riskRatio': round(float(a / b), 2) if b > 0 else None, 'ci95': [round(float(bs[int(0.025 * len(bs))]), 2), round(float(bs[int(0.975 * len(bs))]), 2)]}
    res['Q2'] = q2
    # Q3
    b4 = e2[(e2.retNext.abs() >= 4) & e2.r5.notna() & (e2.r5 != 0)]
    same = (np.sign(b4.r5) == np.sign(b4.retNext)); n = len(b4); k = int(same.sum()); z = (k - n / 2) / math.sqrt(n / 4) if n else 0
    oiu = b4[(b4.oi5 > 0)]; lb = oiu[np.sign(oiu.r5) == np.sign(oiu.retNext)]
    res['Q3'] = {'n': n, 'sameSidePct': round(100 * k / n, 1) if n else None, 'z': round(z, 2), 'withOIBuildup_n': int(len(oiu)), 'withOIBuildup_sameSidePct': round(100 * len(lb) / len(oiu), 1) if len(oiu) else None}
    # descriptive: pre-window of events that became >= 8 % vs not
    big8 = e2.retNext.abs() >= 8
    res['desc'] = {st: {'big8Median': round(float(e2.loc[big8, st].median()), 3), 'otherMedian': round(float(e2.loc[~big8, st].median()), 3), 'big8N': int(big8.sum())} for st in stats}
    res['byCat'] = {c: {'n': int(len(g)), 'OImedian': round(float(g.OI.median()), 2), 'IVmedian': round(float(g.IV.median()), 2), 'RVOLmedian': round(float(g.RVOL.median()), 2)} for c, g in ev.groupby('cat')}
    json.dump(res, open(os.path.join(D, 'e30_result.json'), 'w'), indent=1, default=str)
    print(json.dumps(res, indent=1, default=str)[:6000])
if __name__ == '__main__': main()
