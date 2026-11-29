"""E28 run — frozen in reports/s3/E28-PREREG.md (c73257bf4). Offline (held Dhan rolling-ATM 1-min + NSE bhav + panel).
  python backtest-s3/move8/e28_run.py -> reports/s3/E28-RESULT.md + data-s3/move8/e28_trades.csv"""
import datetime as dt, gzip, json, os, random, sys
import numpy as np, pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
import dhan_results as R
D = R.D; ROOT = R.ROOT; IST = dt.timedelta(hours=5, minutes=30)
BUILD_TO, COST, SEED, RUNS = '2024-05-31', 1.0, 2801, 1000
def series(f, day):
    j = R.load(f)
    if not j or not j.get('bars'): return None
    ix = [i for i, t in enumerate(j['t']) if (dt.datetime.utcfromtimestamp(t) + IST).date().isoformat() == day]
    if not ix: return None
    return {'hm': [(dt.datetime.utcfromtimestamp(j['t'][i]) + IST).strftime('%H:%M') for i in ix], **{k: [j[k][i] for i in ix] for k in ('o', 'c', 'spot', 'strike')}}
def at(s, hm, le=False):
    if le: return max((i for i, x in enumerate(s['hm']) if x <= hm), default=None)
    return next((i for i, x in enumerate(s['hm']) if x >= hm), None)
def pf(xs):
    w = sum(x for x in xs if x > 0); l = -sum(x for x in xs if x < 0)
    return (w / l) if l > 0 else None
def main():
    E = pd.read_csv(os.path.join(D, 'controls_result.csv'), encoding='utf-8-sig'); E = E[E.status == 'OK']
    P = pd.read_parquet(os.path.join(D, 'panel2012.parquet')).set_index(['date', 'sym']).prevClose
    jobs = {(j['sym'], j['T']): j for j in json.load(open(os.path.join(D, 'dhan-jobs-ctrl.json')))}
    rows = []; skip = {'noSeries': 0, 'noBars': 0, 'premium<1': 0}
    for r in E.itertuples():
        sym, T = r.symbol, r.T; d = os.path.join(D, 'dhan', sym, T)
        ce, pe = series(os.path.join(d, f'CE_{T}.json.gz'), T), series(os.path.join(d, f'PE_{T}.json.gz'), T)
        if not ce or not pe: skip['noSeries'] += 1; continue
        i0, i4, e = at(ce, '09:15'), at(ce, '09:19', le=True), at(ce, '09:20')
        pc = P.get((T, sym))
        if None in (i0, i4, e) or not pc or not ce['spot'][i0]: skip['noBars'] += 1; continue
        gap = (ce['spot'][i0] / pc - 1) * 100; r5 = (ce['spot'][i4] / ce['spot'][i0] - 1) * 100
        sgn = lambda v, th: 1 if v >= th else -1 if v <= -th else 0
        hA = sgn(gap, 2) if sgn(gap, 2) != 0 and sgn(gap, 2) == sgn(r5, 0.5) else 0
        hB, hC = sgn(gap, 2), sgn(r5, 0.5)
        res = {'symbol': sym, 'T': T, 'cat': r.cat, 'gap': round(gap, 2), 'r5': round(r5, 2), 'HA': hA, 'HB': hB, 'HC': hC, 'movePct': r.movePct}
        for side, s, typ in ((1, ce, 'CE'), (-1, pe, 'PE')):
            k = at(s, '09:20'); px = s['o'][k] if k is not None else None
            exp = R.nearest_exp(sym, T, s['strike'][k], typ) if k is not None else None
            c0 = R.contract_close(sym, T, s['strike'][k], typ, exp)[0] if exp else None
            a = jobs.get((sym, T), {}).get('after') or []
            c1 = R.contract_close(sym, a[0], s['strike'][k], typ, exp)[0] if exp and a else None
            res[f'{typ}px'] = px; res[f'{typ}T'] = None if (px is None or px < 1 or c0 is None) else round((c0 / px - 1) * 100 - COST, 2)
            res[f'{typ}T1'] = None if (px is None or px < 1 or c1 is None) else round((c1 / px - 1) * 100 - COST, 2)
        res['stock0920toClose'] = round((ce['spot'][-1] / ce['spot'][e] - 1) * 100, 2)
        rows.append(res)
    X = pd.DataFrame(rows); X.to_csv(os.path.join(D, 'e28_trades.csv'), index=False)
    rng = random.Random(SEED); out = {}
    for h in ('HA', 'HB', 'HC'):
        g0 = X[X[h] != 0].copy()
        g0['net'] = np.where(g0[h] > 0, g0.CET, g0.PET); g0['net1'] = np.where(g0[h] > 0, g0.CET1, g0.PET1)
        drop = int(g0.net.isna().sum()); g0 = g0[g0.net.notna()]
        for part, g in (('BUILD', g0[g0['T'] <= BUILD_TO]), ('DECIDE', g0[g0['T'] > BUILD_TO])):
            net = g.net.tolist()
            r_ = {'n': len(net), 'pf': pf(net), 'win': round(100 * float(np.mean([v > 0 for v in net])), 1) if net else None, 'median': round(float(np.median(net)), 1) if net else None,
                  'mean': round(float(np.mean(net)), 1) if net else None, 'medianT1': round(float(g.net1.dropna().median()), 1) if g.net1.notna().any() else None,
                  'days': int(g['T'].nunique()), 'move8': int((g.movePct.abs() >= 8).sum()), 'droppedPremium<1orNoClose': drop if part == 'DECIDE' else None}
            if part == 'DECIDE' and net:
                alt = np.where(g[h] > 0, g.PET, g.CET)   # the other side, for the random-side control
                pairs = [(a, b) for a, b in zip(g.net, alt) if b == b]
                pfs = sorted((pf([a if rng.random() < 0.5 else b for a, b in pairs]) or 0) for _ in range(RUNS)); r_['randomP95'] = round(pfs[int(0.95 * RUNS)], 3)
                m = g.groupby(g['T'].str[:7]).net.sum(); r_['monthsPos'] = round(float((m > 0).mean()), 2)
                b = out.get(f'{h}-BUILD', {}).get('pf') or 0
                fails = [x for x, ok in (('PF<1.3', (r_['pf'] or 0) >= 1.3), ('n<100', r_['n'] >= 100), ('not>random p95', (r_['pf'] or 0) > r_['randomP95']),
                                         ('months<70%', r_['monthsPos'] >= 0.7), ('BUILD PF<1.1', b >= 1.1)) if not ok]
                r_['gateFails'] = fails; r_['verdict'] = 'PROMISING' if not fails else 'NO EDGE'
            out[f'{h}-{part}'] = r_
    f = lambda v: '—' if v is None else (f'{v:.2f}' if isinstance(v, float) else str(v))
    L = ['# E28 RESULT — big-day picker among overnight critical news (side ATM option 09:20 → bhav close, cost 1 %)', '',
         f'PREREG `reports/s3/E28-PREREG.md` (c73257bf4). Events usable {len(X)} of {len(E)}; skipped {skip}. 0 new Dhan calls.', '',
         '| H | part | n | days | PF | win % | median % | mean % | median T+1 % | ≥8% days in set | random p95 | months+ | verdict |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|']
    names = {'HA': 'H-A gap≥2% + first5≥0.5% same side', 'HB': 'H-B gap≥2%', 'HC': 'H-C first5≥0.5%'}
    for k, r_ in out.items():
        h, part = k.split('-')
        L.append(f"| {names[h]} | {part} | {r_['n']} | {r_['days']} | {f(r_['pf'])} | {f(r_['win'])} | {f(r_['median'])} | {f(r_['mean'])} | {f(r_['medianT1'])} | {r_['move8']} | {f(r_.get('randomP95'))} | {f(r_.get('monthsPos'))} | {r_.get('verdict', '(BUILD)')}{' — ' + ', '.join(r_['gateFails']) if r_.get('gateFails') else ''} |")
    open(os.path.join(ROOT, 'reports', 's3', 'E28-RESULT.md'), 'w', encoding='utf8').write('\n'.join(L) + '\n')
    json.dump(out, open(os.path.join(D, 'e28_result.json'), 'w'), indent=1, default=str)
    print('\n'.join(L[4:]).encode('ascii', 'replace').decode())
if __name__ == '__main__': main()
