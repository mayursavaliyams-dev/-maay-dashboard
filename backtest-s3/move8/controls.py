"""move8 NEGATIVE CONTROLS - every OVERNIGHT critical NSE filing (2021-11-29 .. 2026-11-23) for F&O stocks, whether or not a
big move followed. Same filters as the news table: classifier v2 critical categories (no results / routine / unclear),
filed after 15:30 or before 09:15 or on a non-trading day; no results filing T-5..T+1; no corporate-action ex-date on T;
one event per (symbol, T). Source = NSE only (BSE not fetched for all symbol-years).
  python backtest-s3/move8/controls.py build    -> data-s3/move8/controls_events.csv + dhan-jobs-ctrl.json (T only, CE/PE entry at 09:15)
  python backtest-s3/move8/controls.py result   -> data-s3/move8/controls_result.csv/.json (needs the Dhan files)"""
import datetime as dt, glob, json, os, sys
import pandas as pd
sys.path.insert(0, os.path.dirname(__file__))
from classify import classify
import dhan_results as R
ROOT = R.ROOT; D = R.D
CRIT = ['governance', 'regulator', 'court', 'M&A', 'order', 'operations', 'fund raise', 'rating', 'management', 'clarification']
FROM, TO = '2021-11-29', '2026-11-23'

def ts_of(a):
    for k in ('exchdisstime', 'an_dt'):
        t = R_parse(a.get(k))
        if t: return t
    return None
def R_parse(s):
    for f in ('%d-%b-%Y %H:%M:%S', '%Y-%m-%d %H:%M:%S'):
        try: return dt.datetime.strptime(str(s), f)
        except ValueError: pass
    return None

def build():
    P = pd.read_parquet(os.path.join(D, 'panel2012.parquet'))
    days = sorted(P.date.unique()); dset = set(days)
    inpanel = set(zip(P.sym, P.date)); ret = dict(zip(zip(P.sym, P.date), P.ret))
    ca = set()
    for f in glob.glob(os.path.join(D, 'raw', 'ca', '*.json')):
        j = json.load(open(f))
        for r in j.get('rows', []) if j.get('ok') else []:
            try: ca.add((r['symbol'], dt.datetime.strptime(r['exDate'], '%d-%b-%Y').date().isoformat()))
            except Exception: pass
    results = {}; ev = {}
    for f in glob.glob(os.path.join(D, 'raw', 'ann', '*.json')):
        j = json.load(open(f)); sym = j['symbol']
        if j['year'] < 2021 or not j.get('ok'): continue
        for a in j['rows']:
            t = ts_of(a)
            if not t: continue
            cat = classify(a.get('desc') or '', a.get('attchmntText') or '')
            d = t.date().isoformat()
            if cat == 'results': results.setdefault(sym, set()).add(d); continue
            if cat not in CRIT: continue
            hm = t.hour * 100 + t.minute
            if d in dset and 915 <= hm <= 1530: continue          # during the session -> not overnight
            if d in dset and hm < 915: T = d
            else: T = next((x for x in days if x > d), None)
            if not T or T < FROM or T > TO or (sym, T) not in inpanel: continue
            key = (sym, T)
            if key not in ev or t < ev[key]['ts']:
                ev[key] = {'symbol': sym, 'T': T, 'ts': t, 'cat': cat, 'text': (a.get('attchmntText') or a.get('desc') or '')[:200]}
    di = {d: i for i, d in enumerate(days)}; rows = []
    for (sym, T), e in ev.items():
        i = di[T]; win = set(days[max(0, i - 5): i + 2])
        if results.get(sym, set()) & win: continue
        if (sym, T) in ca: continue
        rows.append({**e, 'ts': e['ts'].strftime('%Y-%m-%d %H:%M'), 'movePct': round(float(ret[(sym, T)]), 2), 'prev': days[i - 1], 'after': days[i + 1:i + 2]})
    E = pd.DataFrame(rows).sort_values(['T', 'symbol'])
    E.drop(columns=['prev', 'after']).to_csv(os.path.join(D, 'controls_events.csv'), index=False, encoding='utf-8-sig')
    jobs = [{'sym': r['symbol'], 'T': r['T'], 'movePct': r['movePct'], 'prev': r['prev'], 'after': r['after'], 'optOnly': True} for r in rows]
    json.dump(jobs, open(os.path.join(D, 'dhan-jobs-ctrl.json'), 'w'))
    a = E.movePct.abs()
    print(len(E), 'events;', 'move>=8%', int((a >= 8).sum()), '4-8%', int(((a >= 4) & (a < 8)).sum()), '<4%', int((a < 4).sum()), '; est Dhan calls', len(E) * 2)
    print(E.cat.value_counts().to_dict())

def result():
    jobs = json.load(open(os.path.join(D, 'dhan-jobs-ctrl.json'))); E = pd.read_csv(os.path.join(D, 'controls_events.csv'), encoding='utf-8-sig')
    meta = {(r.symbol, r.T): r for r in E.itertuples()}
    out = []
    for j in jobs:
        sym, T = j['sym'], j['T']; d = os.path.join(D, 'dhan', sym, T); m = meta[(sym, T)]
        rec = {'symbol': sym, 'T': T, 'cat': m.cat, 'ts': m.ts, 'movePct': j['movePct'], 'text': m.text}
        opt = {}
        for typ in ('CE', 'PE'):
            ob = R.day_bars(R.load(os.path.join(d, f'{typ}_{T}.json.gz')), T)
            if not ob: opt = None; break
            k_, px = ob['strike'][0], ob['o'][0]
            exp = R.nearest_exp(sym, T, k_, typ)
            c0 = R.contract_close(sym, T, k_, typ, exp)[0] if exp else None
            c1 = R.contract_close(sym, j['after'][0], k_, typ, exp)[0] if exp and j['after'] else None
            opt[typ] = (px, c0, c1)
        if not opt: rec['status'] = 'Dhan option ડેટા નથી'; out.append(rec); continue
        (ce0, ceT, ce1), (pe0, peT, pe1) = opt['CE'], opt['PE']
        rec['status'] = 'OK'; rec['entryCE'], rec['entryPE'] = ce0, pe0
        rec['bothRetT'] = round(((ceT + peT) / (ce0 + pe0) - 1) * 100, 1) if ceT is not None and peT is not None and ce0 + pe0 > 0 else None
        rec['bothRetT1'] = round(((ce1 + pe1) / (ce0 + pe0) - 1) * 100, 1) if ce1 is not None and pe1 is not None and ce0 + pe0 > 0 else None
        out.append(rec)
    O = pd.DataFrame(out); O.to_csv(os.path.join(D, 'controls_result.csv'), index=False, encoding='utf-8-sig')
    ok = O[(O.status == 'OK') & O.bothRetT.notna()].copy(); a = ok.movePct.abs()
    ok['bucket'] = pd.cut(a, [0, 2, 4, 8, 1000], right=False, labels=['<2%', '2-4%', '4-8%', '>=8%'])
    g = ok.groupby('bucket', observed=True).bothRetT.agg(['count', 'median', 'mean'])
    S = {'events': len(O), 'ok': len(ok), 'all': {'n': len(ok), 'medianBothT': round(float(ok.bothRetT.median()), 1), 'meanBothT': round(float(ok.bothRetT.mean()), 1),
         'pctPos': round(100 * float((ok.bothRetT > 0).mean()), 1), 'medianBothT1': round(float(ok.bothRetT1.median()), 1) if ok.bothRetT1.notna().any() else None},
         'byMove': {str(k): {'n': int(r['count']), 'median': round(float(r['median']), 1), 'mean': round(float(r['mean']), 1)} for k, r in g.iterrows()},
         'byCat': {k: {'n': int(len(v)), 'median': round(float(v.bothRetT.median()), 1), 'move8': int((v.movePct.abs() >= 8).sum())} for k, v in ok.groupby('cat')}}
    json.dump(S, open(os.path.join(D, 'controls_result.json'), 'w', encoding='utf8'), indent=1, ensure_ascii=False); print(json.dumps(S, ensure_ascii=False, indent=1))
if __name__ == '__main__': (build if (sys.argv[1:] or ['build'])[0] == 'build' else result)()
