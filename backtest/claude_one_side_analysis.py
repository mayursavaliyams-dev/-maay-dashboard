"""Analysis of tools/one-side-12m-validate.js output (Claude, 2026-11-15).
Pre-registered rule (fixed 2026-11-13 by tools/one-side-study.js on 2026-10-13..10-30, BEFORE this data was replayed):
   ONE_SIDE_TRANSITION and fromOpenPct > 1.82 and movePct > 0.76 and minutesFromOpen <= 69
Clean out-of-sample = days before 2026-10-13 (the rule never saw them). The 2026-10-13..11-13 window is shown apart.
Unit = the FIRST qualifying signal per stock-day (no double counting). Outcome = stock move from the next-minute open
to the 15:14 bar, signed by the signal (eod), minus 0.08% round-trip cost. Variant: 1% stop (if mae <= -1 -> -1)."""
import json, glob, os, sys, math, random
import pandas as pd, numpy as np
D = sys.argv[1]; OUT = sys.argv[2]; os.makedirs(OUT, exist_ok=True)
COST = 0.08
ev, days = [], []
for f in sorted(glob.glob(os.path.join(D, '*.json'))):
    if os.path.basename(f).startswith('_'): continue
    j = json.load(open(f))
    ev += j['events']
    for d, s in j['dayStat'].items(): days.append(dict(sym=j['sym'], day=d, **s))
E = pd.DataFrame(ev); S = pd.DataFrame(days)
S['absNet'] = S.netPct.abs(); S['big'] = (S.absNet >= 4) & (S.absNet <= 20); S['big2'] = S.absNet >= 2
E = E[E.kind == 'ONE_SIDE_TRANSITION'].copy()
E['period'] = np.where(E.day < '2026-10-13', 'OOS (Jan-12 Oct 2026)', 'rule window (13 Oct-13 Nov)')
S['period'] = np.where(S.day < '2026-10-13', 'OOS (Jan-12 Oct 2026)', 'rule window (13 Oct-13 Nov)')
E = E.dropna(subset=['eod'])
E['net'] = E.eod - COST
E['netStop1'] = np.where(E.mae <= -1, -1.0, E.eod) - COST
E['bigDay'] = (E.dayNetSigned >= 4) & (E.dayNetSigned <= 20)
E['big2Day'] = E.dayNetSigned >= 2
E['rule'] = (E.fromOpenPct > 1.82) & (E.movePct > 0.76) & (E.minutesFromOpen <= 69)
first = lambda x: x.sort_values('decisionIst').groupby(['sym', 'day']).head(1)
def boot(v, n=4000):
    v = np.asarray(v); random.seed(1); m = [np.mean(v[np.random.randint(0, len(v), len(v))]) for _ in range(n)]
    return round(np.percentile(m, 2.5), 3), round(np.percentile(m, 97.5), 3)
def row(name, x):
    if len(x) == 0: return dict(group=name, n=0)
    np.random.seed(1); lo, hi = boot(x.net.values) if len(x) >= 5 else (None, None)
    t = x.net.mean() / (x.net.std(ddof=1) / math.sqrt(len(x))) if len(x) > 2 and x.net.std() > 0 else None
    return dict(group=name, n=len(x), stockDays=x[['sym', 'day']].drop_duplicates().shape[0], rightPct=round(100 * (x.eod > 0).mean(), 1),
                meanEod=round(x.eod.mean(), 3), meanNet=round(x.net.mean(), 3), ci95=f'{lo}..{hi}', tStat=round(t, 2) if t else None,
                meanNetStop1=round(x.netStop1.mean(), 3), bigDayPct=round(100 * x.bigDay.mean(), 1), big2Pct=round(100 * x.big2Day.mean(), 1),
                medMFE=round(x.mfe.median(), 2), medMAE=round(x.mae.median(), 2))
rows = []
for per in ['OOS (Jan-12 Oct 2026)', 'rule window (13 Oct-13 Nov)']:
    e = E[E.period == per]
    rows.append(row(f'{per} | ALL one-side (first per stock-day)', first(e)))
    r = first(e[e.rule])
    rows.append(row(f'{per} | RULE (first per stock-day)', r))
    rows.append(row(f'{per} | RULE UP', r[r.direction == 'UP']))
    rows.append(row(f'{per} | RULE DOWN', r[r.direction == 'DOWN']))
    rows.append(row(f'{per} | NOT rule, before 10:24', first(e[(~e.rule) & (e.minutesFromOpen <= 69)])))
T = pd.DataFrame(rows); T.to_csv(os.path.join(OUT, 'one_side_rule_test.csv'), index=False)
pd.set_option('display.width', 250); print(T.to_string(index=False))
# base rates
print('\nBASE RATES (stock-days):')
for per, g in S.groupby('period'): print(per, 'stock-days', len(g), '| 4-20% days', int(g.big.sum()), f'({100*g.big.mean():.2f}%)', '| >=2% days', int(g.big2.sum()), f'({100*g.big2.mean():.1f}%)')
# capture of >=2% and big days by the rule (OOS)
o = E[(E.period.str.startswith('OOS')) & E.rule]
cap = o.sort_values('decisionIst').groupby(['sym', 'day']).head(1)
for lbl, col in (('>=2% days', 'big2'), ('4-20% days', 'big')):
    bd = S[(S.period.str.startswith('OOS')) & S[col]]
    sign = np.sign(bd.netPct)
    m = bd.merge(cap[['sym', 'day', 'direction', 'decisionIst', 'fromOpenPct', 'eod']], on=['sym', 'day'], how='left')
    right = m[((m.direction == 'UP') & (m.netPct > 0)) | ((m.direction == 'DOWN') & (m.netPct < 0))]
    print(f'OOS capture of {lbl}: {len(right)}/{len(bd)} caught in the right direction', '| median time', sorted(right.decisionIst.str[11:16])[len(right)//2] if len(right) else '-',
          '| median fromOpen at signal', round(right.fromOpenPct.median(), 2) if len(right) else '-', '| median left to 15:14', round(right.eod.median(), 2) if len(right) else '-')
# monthly stability of the rule
r = first(E[E.rule]); r['month'] = r.day.str[:7]
M = r.groupby('month').agg(n=('net', 'size'), rightPct=('eod', lambda v: round(100 * (v > 0).mean(), 1)), meanNet=('net', lambda v: round(v.mean(), 3)), sumNet=('net', lambda v: round(v.sum(), 2))).reset_index()
M.to_csv(os.path.join(OUT, 'one_side_rule_by_month.csv'), index=False); print('\nBY MONTH (rule):'); print(M.to_string(index=False))
# per stock
P = r[r.period.str.startswith('OOS')].groupby('sym').agg(n=('net', 'size'), meanNet=('net', lambda v: round(v.mean(), 3)), rightPct=('eod', lambda v: round(100 * (v > 0).mean(), 1))).reset_index().sort_values('meanNet')
P.to_csv(os.path.join(OUT, 'one_side_rule_by_stock.csv'), index=False); print('\nBY STOCK OOS (rule):'); print(P.to_string(index=False))
r.to_csv(os.path.join(OUT, 'one_side_rule_signals.csv'), index=False)

# ---- learn / test search (learn Jan-Jun 2026, test Jul-12 Oct 2026, read once) ----
import itertools
o = E[E.period.str.startswith('OOS')].copy()
L, Tt = o[o.day < '2026-07-01'], o[o.day >= '2026-07-01']
grid = []
for mx, fo_lo, fo_hi, rv, gp in itertools.product([30, 45, 69], [0.3, 0.6, 1.0], [1.2, 1.82, 3.0], [None, 1.5, 2.0, 3.0], [None, 0.0, 0.5]):
    if fo_lo >= fo_hi: continue
    def sel(x):
        m = (x.minutesFromOpen <= mx) & (x.fromOpenPct >= fo_lo) & (x.fromOpenPct < fo_hi)
        if rv is not None: m &= x.relVol >= rv
        if gp is not None: m &= x.gapPct >= gp
        return first(x[m])
    a = sel(L)
    if len(a) < 40: continue
    grid.append(dict(maxMin=mx, fromOpen=f'{fo_lo}-{fo_hi}', relVol=rv, gap=gp, learnN=len(a), learnNet=round(a.net.mean(), 3), learnRight=round(100*(a.eod>0).mean(),1), _sel=sel))
G = sorted(grid, key=lambda g: -g['learnNet'])
best = G[0]; t = best['_sel'](Tt)
print('\nLEARN/TEST search: combos tried with n>=40 on learn:', len(G))
print('top-5 on LEARN:'); [print({k: v for k, v in g.items() if k != '_sel'}) for g in G[:5]]
print('BEST read once on TEST (Jul-12 Oct):', dict(n=len(t), meanNet=round(t.net.mean(), 3) if len(t) else None, rightPct=round(100*(t.eod>0).mean(),1) if len(t) else None, big2Pct=round(100*t.big2Day.mean(),1) if len(t) else None))
pd.DataFrame([{k: v for k, v in g.items() if k != '_sel'} for g in G]).to_csv(os.path.join(OUT, 'one_side_learn_grid.csv'), index=False)
print('INFO ONLY (reading more than one combo on TEST is snooping):')
for g in G[:3]:
    t = g['_sel'](Tt); print({k: v for k, v in g.items() if k in ('maxMin', 'fromOpen', 'relVol', 'gap')}, 'TEST n', len(t), 'meanNet', round(t.net.mean(), 3) if len(t) else None, 'right%', round(100*(t.eod>0).mean(),1) if len(t) else None)
