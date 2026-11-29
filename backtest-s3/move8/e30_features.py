"""E30 step 1 — daily stock features 2021-08 .. 2026-11 (frozen in reports/s3/E30-PREREG.md). Public files only, 0 Dhan.
cash bhav (bt-data/bhav-equity): ret, volume, delivery %; F&O bhav: futures OI (all expiries), ATM IV (BS, r 6.5 %).
  python backtest-s3/move8/e30_features.py   -> data-s3/move8/e30_features.parquet"""
import datetime as dt, glob, gzip, os, zipfile
import numpy as np, pandas as pd
from math import erf
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'move8'); R = 0.065
def fo_path(d):
    for p in (os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'fo', str(d.year), f"fo{d:%d}{d.strftime('%b').upper()}{d.year}bhav.csv.zip"),
              os.path.join(ROOT, 'data-s3', 'lake', 'raw', 'fo', str(d.year), f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"),
              os.path.join(ROOT, 'data-s3', 'bigmove12', 'raw', 'fo', f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"),
              os.path.join(ROOT, 'data-s3', 'e13-store-v2', 'bhav', f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip")):
        if os.path.exists(p): return p
    return None
def load_fo(p):
    z = zipfile.ZipFile(p); f = pd.read_csv(z.open(z.namelist()[0]), low_memory=False)
    if 'INSTRUMENT' in f.columns:
        f['INSTRUMENT'] = f.INSTRUMENT.str.strip()
        fut = f[f.INSTRUMENT == 'FUTSTK'].groupby(f.SYMBOL.str.strip()).OPEN_INT.sum()
        o = f[f.INSTRUMENT == 'OPTSTK']
        opt = pd.DataFrame({'sym': o.SYMBOL.str.strip(), 'exp': pd.to_datetime(o.EXPIRY_DT.str.strip(), format='%d-%b-%Y'), 'k': o.STRIKE_PR.astype(float),
                            'typ': o.OPTION_TYP.str.strip(), 'close': o.CLOSE.astype(float), 'contracts': o.CONTRACTS})
    else:
        fut = f[f.FinInstrmTp == 'STF'].groupby('TckrSymb').OpnIntrst.sum()
        o = f[f.FinInstrmTp == 'STO']
        opt = pd.DataFrame({'sym': o.TckrSymb, 'exp': pd.to_datetime(o.XpryDt), 'k': o.StrkPric.astype(float), 'typ': o.OptnTp, 'close': o.ClsPric.astype(float), 'contracts': o.TtlTradgVol})
    return fut, opt
def ncdf(x): return 0.5 * (1 + np.vectorize(erf)(x / np.sqrt(2)))
def bs(S, K, T, s, call):
    d1 = (np.log(S / K) + (R + 0.5 * s * s) * T) / (s * np.sqrt(T)); d2 = d1 - s * np.sqrt(T)
    return np.where(call, S * ncdf(d1) - K * np.exp(-R * T) * ncdf(d2), K * np.exp(-R * T) * ncdf(-d2) - S * ncdf(-d1))
def iv(S, K, T, P, call):
    lo, hi = np.full(len(S), 0.01), np.full(len(S), 3.0)
    for _ in range(40):
        mid = (lo + hi) / 2; v = bs(S, K, T, mid, call); hi = np.where(v > P, mid, hi); lo = np.where(v > P, lo, mid)
    out = (lo + hi) / 2
    intrinsic = np.where(call, np.maximum(S - K * np.exp(-R * T), 0), np.maximum(K * np.exp(-R * T) - S, 0))
    return np.where((P > intrinsic) & (out > 0.011) & (out < 2.99), out, np.nan)
def main():
    files = sorted(glob.glob(os.path.join(ROOT, 'bt-data', 'bhav-equity', 'eq-*.csv.gz')))
    rows = []
    for fp in files:
        d = dt.date(int(fp[-15:-11]), int(fp[-11:-9]), int(fp[-9:-7]))
        if d < dt.date(2021, 8, 1): continue
        cm = pd.read_csv(fp, usecols=['sym', 'close', 'prevClose', 'vol', 'delivPct'])
        p = fo_path(d); fut, opt = (None, None) if not p else load_fo(p)
        cm['ret'] = (cm.close / cm.prevClose - 1) * 100; cm['date'] = d.isoformat()
        cm['futOi'] = cm.sym.map(fut) if fut is not None else np.nan
        cm['iv'] = np.nan
        if opt is not None and len(opt):
            opt = opt[(opt.exp - pd.Timestamp(d)).dt.days >= 3]
            ne = opt.groupby('sym').exp.min(); opt = opt[opt.exp == opt.sym.map(ne)]
            spot = cm.set_index('sym').close; opt = opt[opt.sym.isin(spot.index)].copy(); opt['S'] = opt.sym.map(spot)
            opt['dist'] = (opt.k - opt.S).abs(); atm = opt.loc[opt.groupby('sym').dist.idxmin(), ['sym', 'k']]
            a = opt.merge(atm, on=['sym', 'k']); a = a[(a.close > 0.5) & (a.contracts > 0)]
            if len(a):
                T = ((a.exp - pd.Timestamp(d)).dt.days / 365).values
                a['iv'] = iv(a.S.values, a.k.values, T, a.close.values, (a.typ == 'CE').values)
                cm['iv'] = cm.sym.map(a.groupby('sym').iv.mean() * 100)
        rows.append(cm[['date', 'sym', 'ret', 'vol', 'delivPct', 'futOi', 'iv', 'close']])
    F = pd.concat(rows); F.to_parquet(os.path.join(D, 'e30_features.parquet'), index=False)
    print(len(F), F.date.nunique(), F.sym.nunique(), 'iv coverage', round(F.iv.notna().mean(), 3), 'oi coverage', round(F.futOi.notna().mean(), 3))
if __name__ == '__main__': main()
