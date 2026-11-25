"""bigmove12 STEP 1b - raw NSE files -> parquet (data-s3/bigmove12/*.parquet). Offline.
A session = a weekday whose FO zip AND index file exist AND whose cm file DATE1 equals the day
(on holidays the archive answers with another day's cm file; that is rejected and logged)."""
import glob, io, json, os, zipfile, datetime as dt
import pandas as pd
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = os.path.join(ROOT, 'data-s3', 'bigmove12'); RAW = os.path.join(D, 'raw')
def main():
    log = json.load(open(os.path.join(D, 'fetch-log.json')))
    sessions, rejected = [], {}
    cm, idx, fut, opt = [], [], [], []
    for iso, v in sorted(log['days'].items()):
        d = dt.date.fromisoformat(iso)
        fo_p = os.path.join(RAW, 'fo', f"BhavCopy_NSE_FO_0_0_0_{d:%Y%m%d}_F_0000.csv.zip")
        cm_p = os.path.join(RAW, 'cm', f"sec_bhavdata_full_{d:%d%m%Y}.csv"); ix_p = os.path.join(RAW, 'idx', f"ind_close_all_{d:%d%m%Y}.csv")
        if v['status'] in ('FUTURE', 'WEEKEND'): rejected[iso] = v.get('reason', 'weekend, no NSE session file'); continue
        if not (os.path.exists(fo_p) and os.path.exists(ix_p) and os.path.exists(cm_p)):
            rejected[iso] = v.get('holiday') or 'NSE archive has no FO/index file (holiday or not yet published)'; continue
        c = pd.read_csv(cm_p, skipinitialspace=True); c.columns = [x.strip() for x in c.columns]
        c['SERIES'] = c['SERIES'].astype(str).str.strip(); c['DATE1'] = c['DATE1'].astype(str).str.strip()
        if pd.to_datetime(c['DATE1'].iloc[0], format='%d-%b-%Y').date() != d: rejected[iso] = 'cm file carries another date'; continue
        sessions.append(iso)
        c = c[c.SERIES.isin(['EQ', 'BE', 'BZ'])].copy(); c['day'] = iso
        for k in ['PREV_CLOSE', 'OPEN_PRICE', 'HIGH_PRICE', 'LOW_PRICE', 'CLOSE_PRICE', 'AVG_PRICE', 'TTL_TRD_QNTY', 'DELIV_QTY', 'DELIV_PER']:
            c[k] = pd.to_numeric(c[k], errors='coerce')
        cm.append(c[['day', 'SYMBOL', 'SERIES', 'PREV_CLOSE', 'OPEN_PRICE', 'HIGH_PRICE', 'LOW_PRICE', 'CLOSE_PRICE', 'AVG_PRICE', 'TTL_TRD_QNTY', 'DELIV_QTY', 'DELIV_PER']])
        x = pd.read_csv(ix_p); x = x[x['Index Name'].isin(['Nifty 50', 'India VIX'])]
        for _, r in x.iterrows(): idx.append({'day': iso, 'index': r['Index Name'], 'close': pd.to_numeric(r['Closing Index Value'], errors='coerce'), 'chgPct': pd.to_numeric(r['Change(%)'], errors='coerce')})
        z = zipfile.ZipFile(fo_p); f = pd.read_csv(z.open(z.namelist()[0]), low_memory=False)
        f = f[f.FinInstrmTp.isin(['STF', 'STO'])].copy(); f['day'] = iso
        cols = ['day', 'TckrSymb', 'XpryDt', 'StrkPric', 'OptnTp', 'ClsPric', 'PrvsClsgPric', 'UndrlygPric', 'OpnIntrst', 'ChngInOpnIntrst', 'TtlTradgVol', 'NewBrdLotQty']
        fut.append(f[f.FinInstrmTp == 'STF'][cols].drop(columns=['StrkPric', 'OptnTp']))
        o = f[(f.FinInstrmTp == 'STO')][cols]
        o = o[(o.StrkPric - o.UndrlygPric).abs() <= 0.25 * o.UndrlygPric]   # keep strikes within 25% of spot (ATM+-3 always inside)
        opt.append(o)
    pd.concat(cm).to_parquet(os.path.join(D, 'cm.parquet'), index=False)
    pd.DataFrame(idx).to_parquet(os.path.join(D, 'index.parquet'), index=False)
    pd.concat(fut).to_parquet(os.path.join(D, 'fo_fut.parquet'), index=False)
    pd.concat(opt).to_parquet(os.path.join(D, 'fo_opt.parquet'), index=False)
    json.dump({'sessions': sessions, 'rejected': rejected}, open(os.path.join(D, 'sessions.json'), 'w'), indent=1)
    print(json.dumps({'sessions': len(sessions), 'first': sessions[0], 'last': sessions[-1], 'rejected': len(rejected)}))
if __name__ == '__main__': main()
