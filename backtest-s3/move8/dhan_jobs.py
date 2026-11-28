"""move8 - job list for the Dhan event fetch: one row per event (symbol, T) with the sessions T-1..T+5 (from the NSE panel).
--set news = the C1-C5 news table rows; --set all = every >= 8% F&O move. Only events inside Dhan's 5-year window."""
import json, os, sys
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'move8')
which = sys.argv[sys.argv.index('--set') + 1] if '--set' in sys.argv else 'news'
since = '2021-11-29'
days = sorted(pd.read_parquet(os.path.join(D, 'panel2012.parquet')).date.unique()); di = {d: i for i, d in enumerate(days)}
if which == 'news':
    T = pd.read_csv(os.path.join(D, 'news8_table.csv'), encoding='utf-8-sig'); ev = list(zip(T['શેર'], T['તારીખ'], T['ચાલ %']))
else:
    M = pd.read_csv(os.path.join(D, 'moves8.csv'), encoding='utf-8-sig'); M = M[M.tech.isna()]; ev = list(zip(M.symbol, M.date, M.movePct))
jobs = []
for sym, d, pct in ev:
    if d < since or d not in di: continue
    i = di[d]; jobs.append({'sym': sym, 'T': d, 'movePct': pct, 'prev': days[i - 1], 'after': days[i + 1:i + 6]})
json.dump(jobs, open(os.path.join(D, f'dhan-jobs-{which}.json'), 'w'), indent=0)
print(which, len(jobs), 'events; est calls', len(jobs) * (1 + 2 * 6))
