"""E26 run — frozen in reports/s3/E26-PREREG.md (037439e6e). Offline on the fetched Dhan 1-min files + F&O bhav.
  python backtest-s3/map1y/e26_run.py   -> reports/s3/E26-RESULT.md + data-s3/map1y/e26_trades.csv"""
import datetime as dt, gzip, json, os, random, sys
import numpy as np, pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
import build as B
ROOT = B.ROOT; D = B.D; IST = dt.timedelta(hours=5, minutes=30)
BUILD_TO, DECIDE_FROM = '2026-05-22', '2026-05-25'; COST = 0.02; SEED = 2601; RUNS = 1000
def load(f):
    try: return json.loads(gzip.decompress(open(f, 'rb').read()))
    except Exception: return None
def bars(j, day):
    if not j or not j.get('bars'): return None
    ix = [i for i, t in enumerate(j['t']) if (dt.datetime.utcfromtimestamp(t) + IST).date().isoformat() == day]
    if not ix: return None
    o = {k: [j[k][i] for i in ix] for k in ('o', 'c', 'strike') if j.get(k)}
    o['hm'] = [(dt.datetime.utcfromtimestamp(j['t'][i]) + IST).strftime('%H:%M') for i in ix]
    return o
def at(b, hm):
    return next((i for i, x in enumerate(b['hm']) if x >= hm), None)
def first5(b):
    i0 = at(b, '09:15'); i4 = max((i for i, x in enumerate(b['hm']) if x <= '09:19'), default=None)
    return (b['o'][i0], b['c'][i4]) if i0 is not None and i4 is not None and i4 > i0 else (None, None)
_day = {}
def bhav_close(day, sym, k, typ):
    if day not in _day: _day[day] = B.load_day(day)
    x = _day[day]; x = x[(x.TckrSymb == sym) & (x.StrkPric == float(k)) & (x.OptnTp == typ) & (x.XpryDt >= day)]
    return None if x.empty else float(x[x.XpryDt == x.XpryDt.min()].ClsPric.iloc[0])
def pf(xs):
    w = sum(x for x in xs if x > 0); l = -sum(x for x in xs if x < 0)
    return (w / l) if l > 0 else (float('inf') if w > 0 else None)
def main():
    jobs = json.load(open(os.path.join(D, 'dhan-index-jobs-all.json'))); rows = []; skip = {}
    for j in jobs:
        sym, T = j['sym'], j['T']; d = os.path.join(D, 'dhan', sym, T)
        ib = bars(load(os.path.join(d, 'IDX.json.gz')), T); cb = bars(load(os.path.join(d, 'CE.json.gz')), T); pb = bars(load(os.path.join(d, 'PE.json.gz')), T)
        if not (ib and cb and pb): skip['noData'] = skip.get('noData', 0) + 1; continue
        (i_o, i_c), (c_o, c_c), (p_o, p_c) = first5(ib), first5(cb), first5(pb)
        e, x = at(ib, '09:20'), at(ib, '15:15')
        if None in (i_o, c_o, p_o, e, x) or not (c_o > 0 and p_o > 0): skip['noBars'] = skip.get('noBars', 0) + 1; continue
        r5 = (i_c / i_o - 1) * 100; flow = ((c_c / c_o) - (p_c / p_o)) * 100
        h1 = 1 if r5 >= 0.10 else -1 if r5 <= -0.10 else 0
        h2 = 1 if flow >= 10 else -1 if flow <= -10 else 0
        h3 = h1 if h1 != 0 and h1 == h2 else 0
        under = (ib['o'][x] / ib['o'][e] - 1) * 100
        rec = {'symbol': sym, 'day': T, 'r5': round(r5, 3), 'flow': round(flow, 1), 'H1': h1, 'H2': h2, 'H3': h3, 'underPct': round(under, 3)}
        for typ, ob in (('CE', cb), ('PE', pb)):
            k = at(ob, '09:20'); c = bhav_close(T, sym, ob['strike'][k], typ) if k is not None else None
            rec[f'opt{typ}'] = round((c / ob['o'][k] - 1) * 100, 1) if c is not None and ob['o'][k] else None
        rows.append(rec)
    X = pd.DataFrame(rows); X.to_csv(os.path.join(D, 'e26_trades.csv'), index=False)
    rng = random.Random(SEED); out = {}
    for h in ('H1', 'H2', 'H3'):
        for part, sel in (('BUILD', X.day <= BUILD_TO), ('DECIDE', X.day >= DECIDE_FROM)):
            g = X[sel & (X[h] != 0)]
            net = (g[h] * g.underPct - COST).tolist(); n = len(net)
            opt = [(r.optCE if r[h] > 0 else r.optPE) for _, r in g.iterrows()]; opt = [o for o in opt if o is not None and o == o]
            res = {'n': n, 'pf': pf(net), 'win': round(100 * np.mean([v > 0 for v in net]), 1) if n else None, 'avgNet': round(float(np.mean(net)), 3) if n else None,
                   'optMedian': round(float(np.median(opt)), 1) if opt else None, 'optMean': round(float(np.mean(opt)), 1) if opt else None}
            if part == 'DECIDE' and n:
                base = g.underPct.tolist(); pfs = sorted(pf([(1 if rng.random() < 0.5 else -1) * u - COST for u in base]) or 0 for _ in range(RUNS))
                res['randomP95'] = round(pfs[int(0.95 * RUNS)], 3)
                m = g.assign(net=net).groupby(g.day.str[:7]).net.sum(); res['monthsPos'] = round(float((m > 0).mean()), 2)
                res['perIndex'] = {s: {'n': int(len(v)), 'pf': (round(pf((v[h] * v.underPct - COST).tolist()), 2) if pf((v[h] * v.underPct - COST).tolist()) not in (None, float('inf')) else None)} for s, v in g.groupby('symbol')}
                fails = [x for x, ok in (('PF<1.3', (res['pf'] or 0) >= 1.3), ('n<100', n >= 100), ('not>random p95', (res['pf'] or 0) > res['randomP95']), ('months<70%', res['monthsPos'] >= 0.7)) if not ok]
                res['gateFails'] = fails; res['verdict'] = 'PROMISING' if not fails else 'NO EDGE'
            out[f'{h}-{part}'] = res
    json.dump({'skips': skip, 'days': len(X), 'results': out}, open(os.path.join(D, 'e26_result.json'), 'w'), indent=1, default=str)
    f = lambda v: '—' if v is None else (f'{v:.2f}' if isinstance(v, float) else str(v))
    L = ['# E26 RESULT — index direction at 09:20 (first 5 min price / ATM CE-PE flow)', '', f'PREREG `reports/s3/E26-PREREG.md` (037439e6e). {len(X)} index-days usable, skipped {skip}. Underlying 09:20 → 15:15, cost 0.02 %. Option = side ATM bought 09:20, exit bhav close (not gated).', '',
         '| H | part | n | PF | win % | avg net % | random p95 | months+ | option median % | option mean % | verdict |', '|---|---|---|---|---|---|---|---|---|---|---|']
    for k, r in out.items():
        h, part = k.split('-')
        L.append(f"| {h} | {part} | {r['n']} | {f(r['pf'])} | {f(r['win'])} | {f(r['avgNet'])} | {f(r.get('randomP95'))} | {f(r.get('monthsPos'))} | {f(r['optMedian'])} | {f(r['optMean'])} | {r.get('verdict', '(BUILD, not gated)')}{' — ' + ', '.join(r['gateFails']) if r.get('gateFails') else ''} |")
    L += ['', 'Per index (DECIDE, PF): ' + '; '.join(f"{k}: {json.dumps(r.get('perIndex'))}" for k, r in out.items() if r.get('perIndex'))]
    open(os.path.join(ROOT, 'reports', 's3', 'E26-RESULT.md'), 'w', encoding='utf8').write('\n'.join(L)); print('\n'.join(L))
if __name__ == '__main__': main()
