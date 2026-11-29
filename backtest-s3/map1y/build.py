"""map1y - 1-year DAILY mapping: underlying % move -> ATM CALL % and ATM PUT % (same contract, close vs previous close),
for every NSE F&O stock, NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY (NSE FO bhav) and SENSEX (BSE FO bhav). Public files only.
ATM = strike nearest the PREVIOUS day's underlying close, nearest expiry >= that day (weekly where it exists). DTE = sessions
to expiry. Option % needs previous close >= Rs 1 and >0 contracts today. Missing = row dropped with a counted reason.
  python backtest-s3/map1y/build.py fetch   (BSE FO bhav for the window; NSE FO already held in data-s3/bigmove12/raw/fo)
  python backtest-s3/map1y/build.py build   -> data-s3/map1y/daily.parquet + summary tables
"""
import datetime as dt, glob, io, json, os, sys, time, zipfile
import numpy as np, pandas as pd, requests
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'map1y'); os.makedirs(os.path.join(D, 'raw', 'bse_fo'), exist_ok=True)
NSE_FO = os.path.join(ROOT, 'data-s3', 'bigmove12', 'raw', 'fo')
FROM, TO = '2025-11-21', '2026-11-27'          # one prior session so 2025-11-24 has a previous day
INDEX = {'NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'}
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', 'Referer': 'https://www.bseindia.com/'}

def nse_days():
    out = []
    for f in sorted(glob.glob(os.path.join(NSE_FO, 'BhavCopy_NSE_FO_0_0_0_*_F_0000.csv.zip'))):
        d = os.path.basename(f)[22:30]; iso = f'{d[:4]}-{d[4:6]}-{d[6:]}'
        if FROM <= iso <= TO: out.append(iso)
    return out

def fetch():
    miss = {}
    for iso in nse_days():
        p = os.path.join(D, 'raw', 'bse_fo', f"BhavCopy_BSE_FO_0_0_0_{iso.replace('-', '')}_F_0000.CSV")
        if os.path.exists(p) and os.path.getsize(p) > 1000: continue
        r = requests.get(f"https://www.bseindia.com/download/Bhavcopy/Derivative/{os.path.basename(p)}", headers=UA, timeout=30)
        if r.status_code == 200 and len(r.content) > 1000: open(p, 'wb').write(r.content)
        else: miss[iso] = f'HTTP_{r.status_code}'
        time.sleep(0.4)
    json.dump(miss, open(os.path.join(D, 'raw', 'bse_fo', 'missing.json'), 'w')); print('BSE FO missing', len(miss), list(miss)[:5])

COLS = ['TckrSymb', 'FinInstrmTp', 'XpryDt', 'StrkPric', 'OptnTp', 'ClsPric', 'HghPric', 'LwPric', 'PrvsClsgPric', 'UndrlygPric', 'TtlTradgVol']
def load_day(iso):
    parts = []
    z = zipfile.ZipFile(os.path.join(NSE_FO, f"BhavCopy_NSE_FO_0_0_0_{iso.replace('-', '')}_F_0000.csv.zip"))
    f = pd.read_csv(z.open(z.namelist()[0]), usecols=COLS, low_memory=False)
    parts.append(f[f.FinInstrmTp.isin(['STO', 'IDO']) & ((f.FinInstrmTp == 'STO') | f.TckrSymb.isin(INDEX))])
    b = os.path.join(D, 'raw', 'bse_fo', f"BhavCopy_BSE_FO_0_0_0_{iso.replace('-', '')}_F_0000.CSV")
    if os.path.exists(b):
        g = pd.read_csv(b, usecols=COLS, low_memory=False); g = g[(g.FinInstrmTp == 'IDO') & (g.TckrSymb == 'SENSEX')]
        parts.append(g)
    x = pd.concat(parts); x['day'] = iso
    return x

def build():
    days = nse_days(); rows = []; drop = {'noPrevDay': 0, 'noATM': 0, 'optPrev<1': 0, 'noVolume': 0}
    prevU = {}
    for i, iso in enumerate(days):
        x = load_day(iso)
        U = x.groupby('TckrSymb').UndrlygPric.median().to_dict()
        if i == 0: prevU = U; continue
        for sym, g in x.groupby('TckrSymb'):
            u0, u1 = prevU.get(sym), U.get(sym)
            if not u0 or not u1 or u0 != u0: drop['noPrevDay'] += 1; continue
            exps = sorted(e for e in g.XpryDt.unique() if e >= iso)
            if not exps: drop['noATM'] += 1; continue
            e = exps[0]; ge = g[g.XpryDt == e]
            ks = np.sort(ge.StrkPric.unique()); k = ks[int(np.argmin(np.abs(ks - u0)))]
            rec = {'day': iso, 'symbol': sym, 'kind': 'INDEX' if sym in INDEX else 'STOCK', 'expiry': e, 'dte': sum(1 for d in days if iso < d <= e),
                   'atmStrike': float(k), 'uPrev': float(u0), 'uClose': float(u1), 'uPct': round((u1 / u0 - 1) * 100, 3)}
            ok = True
            for typ in ('CE', 'PE'):
                r = ge[(ge.StrkPric == k) & (ge.OptnTp == typ)]
                if r.empty: ok = False; drop['noATM'] += 1; break
                r = r.iloc[0]
                if not (r.PrvsClsgPric >= 1): ok = False; drop['optPrev<1'] += 1; break
                if not (r.TtlTradgVol > 0): ok = False; drop['noVolume'] += 1; break
                rec[f'{typ}prev'] = float(r.PrvsClsgPric); rec[f'{typ}close'] = float(r.ClsPric)
                rec[f'{typ}pct'] = round((r.ClsPric / r.PrvsClsgPric - 1) * 100, 2)
                rec[f'{typ}highPct'] = round((r.HghPric / r.PrvsClsgPric - 1) * 100, 2) if r.HghPric > 0 else None
            if ok: rows.append(rec)
        prevU = U
    R = pd.DataFrame(rows); R.to_parquet(os.path.join(D, 'daily.parquet'), index=False); R.to_csv(os.path.join(D, 'daily.csv'), index=False)
    print('rows', len(R), 'stocks', R[R.kind == 'STOCK'].symbol.nunique(), 'index', sorted(R[R.kind == 'INDEX'].symbol.unique()), 'days', R.day.nunique(), 'dropped', drop)
    summarize(R)

def md(t):
    f = lambda v: f'{v:.1f}' if isinstance(v, float) else str(v)
    return '\n'.join(['| ' + ' | '.join(t.columns) + ' |', '|' + '---|' * len(t.columns)] + ['| ' + ' | '.join(f(v) for v in r) + ' |' for r in t.itertuples(index=False)])

def summarize(R):
    def dteb(d): return '0 (expiry દિવસ)' if d == 0 else '1-2' if d <= 2 else '3-7' if d <= 7 else '8+'
    R = R.copy(); R['dteB'] = R.dte.map(dteb)
    sb = [-100, -4, -2, -1, -0.5, 0.5, 1, 2, 4, 100]; ib = [-100, -2, -1, -0.5, -0.25, 0.25, 0.5, 1, 2, 100]
    out = {}
    for kind, bins, keys in [('STOCK', sb, ['ALL']), ('INDEX', ib, sorted(R[R.kind == 'INDEX'].symbol.unique()))]:
        for key in keys:
            g = R[(R.kind == kind) & ((R.symbol == key) | (key == 'ALL'))].copy()
            g['uB'] = pd.cut(g.uPct, bins).astype(str)
            t = g.groupby(['uB', 'dteB'], observed=True).agg(n=('uPct', 'size'), CE=('CEpct', 'median'), PE=('PEpct', 'median'), CEhigh=('CEhighPct', 'median'), PEhigh=('PEhighPct', 'median')).reset_index()
            out[f'{kind}:{key}'] = t
    with open(os.path.join(D, 'summary.md'), 'w', encoding='utf8') as fh:
        for k, t in out.items(): fh.write(f'## {k}\n\n' + md(t) + '\n\n')
    print('summary written', list(out))

if __name__ == '__main__': {'fetch': fetch, 'build': build}[(sys.argv[1:] or ['build'])[0]]()
