"""E27 run — frozen in reports/s3/E27-PREREG.md. E26 H1 rule on 220 F&O stocks, held 1-min cache (data-s3/e14/m1), 0 Dhan.
  python backtest-s3/map1y/e27_run.py   -> reports/s3/E27-RESULT.md + data-s3/map1y/e27_trades.csv"""
import datetime as dt, glob, gzip, json, os, random
import numpy as np, pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
M1 = os.path.join(ROOT, 'data-s3', 'e14', 'm1'); OUT = os.path.join(ROOT, 'data-s3', 'map1y')
FROM, TO, BUILD_TO, DECIDE_FROM = '2025-11-24', '2026-11-23', '2026-05-22', '2026-05-25'
COST, SEED, RUNS, IST = 0.06, 2701, 1000, 330 * 60
import sys
SENS = '--sens' in sys.argv   # data sensitivity (not the frozen run): many held days end at 15:14, so use the last 15:00-15:14 close as exit
def ban(day):
    d = dt.date.fromisoformat(day); p = os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'ban', str(d.year), f'fo_secban_{d:%d%m%Y}.csv')
    if not os.path.exists(p): return None
    return {l.split(',')[1].strip().upper() for l in open(p).read().splitlines()[1:] if ',' in l}
def pf(xs):
    w = sum(x for x in xs if x > 0); l = -sum(x for x in xs if x < 0)
    return (w / l) if l > 0 else None
def main():
    rows = []; skip = {'noBar0915': 0, 'gap>20': 0, 'banned': 0, 'noExit': 0}; bans = {}
    for sd in sorted(glob.glob(os.path.join(M1, '*'))):
        sym = os.path.basename(sd); seen = {}
        for f in glob.glob(os.path.join(sd, '*.json.gz')):
            try: j = json.loads(gzip.decompress(open(f, 'rb').read()))
            except Exception: continue
            for t, o, c in zip(j['t'], j['o'], j['c']): seen[t] = (o, c)
        byday = {}
        for t in sorted(seen):
            x = dt.datetime.utcfromtimestamp(t + IST); byday.setdefault(x.date().isoformat(), []).append((x.strftime('%H:%M'), *seen[t]))
        days = sorted(byday); prev_close = None
        for d in days:
            bars = byday[d]; last = bars[-1][2]
            if FROM <= d <= TO:
                b = {hm: (o, c) for hm, o, c in bars}
                if '09:15' not in b or '09:19' not in b or '09:20' not in b: skip['noBar0915'] += 1
                elif prev_close and abs(b['09:15'][0] / prev_close - 1) > 0.20: skip['gap>20'] += 1
                else:
                    if d not in bans: bans[d] = ban(d)
                    if bans[d] and sym in bans[d]: skip['banned'] += 1
                    else:
                        r5 = (b['09:19'][1] / b['09:15'][0] - 1) * 100; side = 1 if r5 >= 0.10 else -1 if r5 <= -0.10 else 0
                        ex = next((o for hm, o, c in bars if hm >= '15:15'), None)
                        if ex is None and SENS: ex = next((c for hm, o, c in reversed(bars) if '15:00' <= hm < '15:15'), None)   # sensitivity: last close 15:00-15:14
                        if side and ex is None: skip['noExit'] += 1
                        elif side: rows.append({'symbol': sym, 'day': d, 'r5': round(r5, 3), 'side': side, 'net': round(side * (ex / b['09:20'][0] - 1) * 100 - COST, 4)})
            prev_close = last
    X = pd.DataFrame(rows); X.to_csv(os.path.join(OUT, 'e27_trades.csv'), index=False)
    rng = random.Random(SEED); res = {}
    for part, g in (('BUILD', X[X.day <= BUILD_TO]), ('DECIDE', X[X.day >= DECIDE_FROM])):
        net = g.net.tolist(); dayp = g.groupby('day').net.mean().tolist()
        r = {'n': len(net), 'pf': pf(net), 'win': 100 * np.mean([v > 0 for v in net]), 'avgNet': float(np.mean(net)), 'dayPF': pf(dayp), 'days': len(dayp)}
        if part == 'DECIDE':
            raw = (g.net + COST) * g.side   # unsigned underlying move
            pfs = sorted((pf([(1 if rng.random() < 0.5 else -1) * u - COST for u in raw]) or 0) for _ in range(RUNS)); r['randomP95'] = pfs[int(0.95 * RUNS)]
            m = g.groupby(g.day.str[:7]).net.sum(); r['monthsPos'] = float((m > 0).mean())
            fails = [k for k, ok in (('PF<1.3', (r['pf'] or 0) >= 1.3), ('n<100', r['n'] >= 100), ('not>random p95', (r['pf'] or 0) > r['randomP95']), ('months<70%', r['monthsPos'] >= 0.7)) if not ok]
            r['gateFails'] = fails; r['verdict'] = 'PROMISING' if not fails else 'NO EDGE'
        res[part] = r
    f = lambda v: '—' if v is None else (f'{v:.3f}' if isinstance(v, float) else str(v))
    L = ['# E27 RESULT — E26 H1 (first-5-min sign, ±0.10 %) on F&O stocks', '', f'PREREG `reports/s3/E27-PREREG.md` (b3495e12d). Held 1-min cache, 0 Dhan. Trades {len(X)}, skipped {skip}. 09:20 open -> 15:15 open, cost 0.06 %.', '',
         '| part | n | PF | win % | avg net % | day-level PF (days) | random p95 | months+ | verdict |', '|---|---|---|---|---|---|---|---|---|']
    for k, r in res.items():
        L.append(f"| {k} | {r['n']} | {f(r['pf'])} | {f(r['win'])} | {f(r['avgNet'])} | {f(r['dayPF'])} ({r['days']}) | {f(r.get('randomP95'))} | {f(r.get('monthsPos'))} | {r.get('verdict', '(reference)')}{' — ' + ', '.join(r['gateFails']) if r.get('gateFails') else ''} |")
    open(os.path.join(ROOT, 'reports', 's3', 'E27-RESULT.md'), 'w', encoding='utf8').write('\n'.join(L) + '\n')
    json.dump(res, open(os.path.join(OUT, 'e27_result.json'), 'w'), indent=1, default=str)
    print(json.dumps(res, default=str, indent=1))
if __name__ == '__main__': main()
